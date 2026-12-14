-- Onboarding data integrity: atomic workspace provisioning, single-transaction
-- step persistence + progress updates, idempotent completion + audit deduplication.

-- ---------------------------------------------------------------------------
-- 1. Personal workspace uniqueness constraint & trigger hardening
-- ---------------------------------------------------------------------------

alter table public.workspaces
  add column if not exists is_personal boolean not null default false;

-- Backfill earliest owned workspace per creator as personal if none is marked yet.
with ranked as (
  select
    w.id,
    row_number() over (partition by w.created_by order by w.created_at asc, w.id asc) as rn
  from public.workspaces w
  where w.created_by is not null
    and not exists (
      select 1
      from public.workspaces existing_personal
      where existing_personal.created_by = w.created_by
        and existing_personal.is_personal
    )
)
update public.workspaces w
set is_personal = true
from ranked r
where w.id = r.id
  and r.rn = 1;

-- Guarantee at most one personal workspace can ever exist per creator.
create unique index if not exists workspaces_personal_owner_uidx
  on public.workspaces (created_by)
  where is_personal and created_by is not null;

-- Protect is_personal from non-privileged direct updates alongside id/created_by.
create or replace function private.guard_workspaces_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if private.is_privileged_db_role() then
    return new;
  end if;

  if new.id is distinct from old.id
    or new.created_by is distinct from old.created_by
    or new.is_personal is distinct from old.is_personal
  then
    raise exception 'Workspace immutable fields cannot be modified.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function private.guard_workspaces_write() from public, anon, authenticated;

-- Re-affirm handle_new_user idempotency and personal workspace flag.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid;
  v_name text;
begin
  v_name := coalesce(
    nullif(split_part(new.email, '@', 1), ''),
    'My Workspace'
  );

  insert into public.workspaces (name, created_by, is_personal)
  values (v_name, new.id, true)
  on conflict (created_by) where is_personal and created_by is not null
  do nothing
  returning id into v_workspace_id;

  if v_workspace_id is null then
    select w.id
    into v_workspace_id
    from public.workspaces w
    where w.created_by = new.id
      and w.is_personal
    order by w.created_at asc, w.id asc
    limit 1;
  end if;

  if v_workspace_id is not null then
    insert into public.workspace_members (workspace_id, user_id, role)
    values (v_workspace_id, new.id, 'owner')
    on conflict (workspace_id, user_id) do nothing;
  end if;

  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Prevent duplicate onboarding.completed audit records
-- ---------------------------------------------------------------------------

with ranked as (
  select
    id,
    row_number() over (partition by company_id order by created_at asc, id asc) as rn
  from public.audit_logs
  where action = 'onboarding.completed'
    and company_id is not null
)
delete from public.audit_logs
where id in (select id from ranked where rn > 1);

create unique index if not exists audit_logs_onboarding_completed_uidx
  on public.audit_logs (company_id)
  where action = 'onboarding.completed' and company_id is not null;

-- ---------------------------------------------------------------------------
-- 3. Helpers & atomic onboarding RPCs (service_role only)
-- ---------------------------------------------------------------------------

create or replace function private.jsonb_text_array(p_value jsonb)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    (
      select pg_catalog.array_agg(elem)
      from pg_catalog.jsonb_array_elements_text(coalesce(p_value, '[]'::jsonb)) as elem
    ),
    '{}'::text[]
  );
$$;

revoke all on function private.jsonb_text_array(jsonb) from public, anon, authenticated;
grant execute on function private.jsonb_text_array(jsonb) to service_role;

create or replace function public.ensure_user_workspace(p_user_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_workspace_id uuid;
  v_role text;
  v_workspace_name text;
begin
  if p_user_id is null then
    raise exception 'VALIDATION_FAILED: User id is required.'
      using errcode = 'P0001';
  end if;

  -- Serialize first-login provisioning per user across concurrent requests.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 1001));

  select wm.workspace_id, wm.role, coalesce(w.name, 'Workspace')
  into v_workspace_id, v_role, v_workspace_name
  from public.workspace_members wm
  join public.workspaces w on w.id = wm.workspace_id
  where wm.user_id = p_user_id
  order by wm.created_at asc, wm.workspace_id asc
  limit 1;

  if found then
    return pg_catalog.jsonb_build_object(
      'workspaceId', v_workspace_id,
      'role', v_role,
      'workspaceName', v_workspace_name
    );
  end if;

  insert into public.workspaces (name, created_by, is_personal)
  values ('My Workspace', p_user_id, true)
  on conflict (created_by) where is_personal and created_by is not null
  do nothing
  returning id, name into v_workspace_id, v_workspace_name;

  if v_workspace_id is null then
    select w.id, coalesce(w.name, 'My Workspace')
    into v_workspace_id, v_workspace_name
    from public.workspaces w
    where w.created_by = p_user_id
      and w.is_personal
    order by w.created_at asc, w.id asc
    limit 1;
  end if;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_workspace_id, p_user_id, 'owner')
  on conflict (workspace_id, user_id) do nothing;

  select wm.role
  into v_role
  from public.workspace_members wm
  where wm.workspace_id = v_workspace_id
    and wm.user_id = p_user_id;

  return pg_catalog.jsonb_build_object(
    'workspaceId', v_workspace_id,
    'role', coalesce(v_role, 'owner'),
    'workspaceName', coalesce(v_workspace_name, 'My Workspace')
  );
end;
$$;

revoke all on function public.ensure_user_workspace(uuid) from public, anon, authenticated;
grant execute on function public.ensure_user_workspace(uuid) to service_role;

create or replace function private.build_onboarding_payload(
  p_workspace_id uuid,
  p_role text,
  p_workspace_name text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_company public.companies%rowtype;
  v_context public.company_context%rowtype;
  v_has_company boolean := false;
  v_has_context boolean := false;
begin
  select *
  into v_company
  from public.companies c
  where c.workspace_id = p_workspace_id
  order by c.created_at asc, c.id asc
  limit 1;

  v_has_company := found;

  if v_has_company then
    select *
    into v_context
    from public.company_context cc
    where cc.company_id = v_company.id;
    v_has_context := found;
  end if;

  return pg_catalog.jsonb_build_object(
    'workspaceId', p_workspace_id,
    'workspaceRole', p_role,
    'workspaceName', p_workspace_name,
    'company', case when v_has_company then pg_catalog.to_jsonb(v_company) else null end,
    'context', case when v_has_context then pg_catalog.to_jsonb(v_context) else null end
  );
end;
$$;

revoke all on function private.build_onboarding_payload(uuid, text, text) from public, anon, authenticated;
grant execute on function private.build_onboarding_payload(uuid, text, text) to service_role;

create or replace function public.load_onboarding_state(p_user_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_membership jsonb;
begin
  v_membership := public.ensure_user_workspace(p_user_id);
  return private.build_onboarding_payload(
    (v_membership ->> 'workspaceId')::uuid,
    v_membership ->> 'role',
    v_membership ->> 'workspaceName'
  );
end;
$$;

revoke all on function public.load_onboarding_state(uuid) from public, anon, authenticated;
grant execute on function public.load_onboarding_state(uuid) to service_role;

create or replace function public.save_onboarding_step(
  p_user_id uuid,
  p_step integer,
  p_data jsonb,
  p_present_keys text[],
  p_expected_updated_at timestamptz default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_membership jsonb;
  v_workspace_id uuid;
  v_role text;
  v_workspace_name text;
  v_company public.companies%rowtype;
  v_has_company boolean := false;
  v_context public.company_context%rowtype;
  v_has_context boolean := false;
  v_keys text[] := coalesce(p_present_keys, '{}'::text[]);
  v_data jsonb := coalesce(p_data, '{}'::jsonb);

  v_name text;
  v_website_url text;
  v_description text;
  v_industry text;
  v_stage text;
  v_company_id uuid;
  v_step_complete boolean := false;
  v_next_step integer;
  v_next_status text;

  v_what_build text;
  v_problem_solved text;
  v_core_features text[];
  v_customer_benefits text[];
  v_differentiation text;

  v_target_industries text[];
  v_company_sizes text[];
  v_geographic_markets text[];
  v_buyer_roles text[];
  v_decision_makers text[];
  v_customer_pain_points text[];
  v_purchase_triggers text[];

  v_positioning text;
  v_competitors text[];
  v_marketing_objectives text[];
  v_acquisition_channels text[];
  v_business_goals text[];

  v_linkedin_url text;
  v_x_url text;
begin
  if p_step is null or p_step < 1 or p_step > 5 then
    raise exception 'VALIDATION_FAILED: Step must be an integer between 1 and 5.'
      using errcode = 'P0001';
  end if;

  v_membership := public.ensure_user_workspace(p_user_id);
  v_workspace_id := (v_membership ->> 'workspaceId')::uuid;
  v_role := v_membership ->> 'role';
  v_workspace_name := v_membership ->> 'workspaceName';

  if v_role = 'viewer' then
    raise exception 'FORBIDDEN: Your workspace role is read-only and cannot modify company context.'
      using errcode = '42501';
  end if;

  -- Lock the tenant root workspace row so concurrent step saves and initial
  -- company creation serialize cleanly without partial or stale overwrites.
  perform 1
  from public.workspaces w
  where w.id = v_workspace_id
  for update;

  select *
  into v_company
  from public.companies c
  where c.workspace_id = v_workspace_id
  order by c.created_at asc, c.id asc
  limit 1;
  v_has_company := found;

  if v_has_company and p_expected_updated_at is not null
    and pg_catalog.date_trunc('milliseconds', v_company.updated_at)
      is distinct from pg_catalog.date_trunc('milliseconds', p_expected_updated_at)
  then
    raise exception 'CONFLICT: Onboarding state was updated concurrently. Reload and retry.'
      using errcode = 'P0001';
  end if;

  if p_step = 1 then
    v_name := case
      when 'name' = any(v_keys) then nullif(v_data ->> 'name', '')
      when v_has_company then v_company.name
      else null
    end;
    if v_name is null or pg_catalog.btrim(v_name) = '' then
      raise exception 'VALIDATION_FAILED: Company name is required.'
        using errcode = 'P0001';
    end if;

    v_website_url := case
      when 'websiteUrl' = any(v_keys) then v_data ->> 'websiteUrl'
      when v_has_company then v_company.website_url
      else null
    end;
    v_description := case
      when 'description' = any(v_keys) then v_data ->> 'description'
      when v_has_company then v_company.description
      else null
    end;
    v_industry := case
      when 'industry' = any(v_keys) then v_data ->> 'industry'
      when v_has_company then v_company.industry
      else null
    end;
    v_stage := case
      when 'stage' = any(v_keys) then v_data ->> 'stage'
      when v_has_company then v_company.stage
      else null
    end;

    v_step_complete :=
      v_name is not null and pg_catalog.btrim(v_name) <> ''
      and v_website_url is not null and pg_catalog.btrim(v_website_url) <> ''
      and v_industry is not null and pg_catalog.btrim(v_industry) <> ''
      and v_stage is not null and pg_catalog.btrim(v_stage) <> '';

    v_next_step := case
      when v_step_complete then least(5, greatest(coalesce(v_company.current_step, 1), 2))
      else greatest(coalesce(v_company.current_step, 1), 1)
    end;
    v_next_status := case
      when coalesce(v_company.onboarding_status, 'not_started') = 'completed' then 'completed'
      else 'in_progress'
    end;

    if v_has_company then
      update public.companies
      set name = v_name,
          website_url = v_website_url,
          description = v_description,
          industry = v_industry,
          stage = v_stage,
          current_step = v_next_step,
          onboarding_status = v_next_status
      where id = v_company.id
        and workspace_id = v_workspace_id
      returning id into v_company_id;
    else
      insert into public.companies (
        workspace_id,
        name,
        website_url,
        description,
        industry,
        stage,
        current_step,
        onboarding_status
      )
      values (
        v_workspace_id,
        v_name,
        v_website_url,
        v_description,
        v_industry,
        v_stage,
        v_next_step,
        v_next_status
      )
      returning id into v_company_id;
    end if;

    insert into public.company_context (company_id)
    values (v_company_id)
    on conflict (company_id) do nothing;

    return private.build_onboarding_payload(v_workspace_id, v_role, v_workspace_name);
  end if;

  if not v_has_company then
    raise exception 'COMPANY_NOT_FOUND: Save your company identity (step 1) before completing later steps.'
      using errcode = 'P0002';
  end if;

  select *
  into v_context
  from public.company_context cc
  where cc.company_id = v_company.id
  for update;
  v_has_context := found;

  if p_step = 2 then
    v_what_build := case
      when 'whatBuild' = any(v_keys) then v_data ->> 'whatBuild'
      when v_has_context then v_context.what_build
      else null
    end;
    v_problem_solved := case
      when 'problemSolved' = any(v_keys) then v_data ->> 'problemSolved'
      when v_has_context then v_context.problem_solved
      else null
    end;
    v_core_features := case
      when 'coreFeatures' = any(v_keys) then private.jsonb_text_array(v_data -> 'coreFeatures')
      when v_has_context then v_context.core_features
      else '{}'::text[]
    end;
    v_customer_benefits := case
      when 'customerBenefits' = any(v_keys) then private.jsonb_text_array(v_data -> 'customerBenefits')
      when v_has_context then v_context.customer_benefits
      else '{}'::text[]
    end;
    v_differentiation := case
      when 'differentiation' = any(v_keys) then v_data ->> 'differentiation'
      when v_has_context then v_context.differentiation
      else null
    end;

    insert into public.company_context (
      company_id,
      what_build,
      problem_solved,
      core_features,
      customer_benefits,
      differentiation
    )
    values (
      v_company.id,
      v_what_build,
      v_problem_solved,
      v_core_features,
      v_customer_benefits,
      v_differentiation
    )
    on conflict (company_id) do update
    set what_build = excluded.what_build,
        problem_solved = excluded.problem_solved,
        core_features = excluded.core_features,
        customer_benefits = excluded.customer_benefits,
        differentiation = excluded.differentiation;

    v_step_complete :=
      v_what_build is not null and pg_catalog.btrim(v_what_build) <> ''
      and v_problem_solved is not null and pg_catalog.btrim(v_problem_solved) <> '';
  elsif p_step = 3 then
    v_target_industries := case
      when 'targetIndustries' = any(v_keys) then private.jsonb_text_array(v_data -> 'targetIndustries')
      when v_has_context then v_context.target_industries
      else '{}'::text[]
    end;
    v_company_sizes := case
      when 'companySizes' = any(v_keys) then private.jsonb_text_array(v_data -> 'companySizes')
      when v_has_context then v_context.company_sizes
      else '{}'::text[]
    end;
    v_geographic_markets := case
      when 'geographicMarkets' = any(v_keys) then private.jsonb_text_array(v_data -> 'geographicMarkets')
      when v_has_context then v_context.geographic_markets
      else '{}'::text[]
    end;
    v_buyer_roles := case
      when 'buyerRoles' = any(v_keys) then private.jsonb_text_array(v_data -> 'buyerRoles')
      when v_has_context then v_context.buyer_roles
      else '{}'::text[]
    end;
    v_decision_makers := case
      when 'decisionMakers' = any(v_keys) then private.jsonb_text_array(v_data -> 'decisionMakers')
      when v_has_context then v_context.decision_makers
      else '{}'::text[]
    end;
    v_customer_pain_points := case
      when 'customerPainPoints' = any(v_keys) then private.jsonb_text_array(v_data -> 'customerPainPoints')
      when v_has_context then v_context.customer_pain_points
      else '{}'::text[]
    end;
    v_purchase_triggers := case
      when 'purchaseTriggers' = any(v_keys) then private.jsonb_text_array(v_data -> 'purchaseTriggers')
      when v_has_context then v_context.purchase_triggers
      else '{}'::text[]
    end;

    insert into public.company_context (
      company_id,
      target_industries,
      company_sizes,
      geographic_markets,
      buyer_roles,
      decision_makers,
      customer_pain_points,
      purchase_triggers
    )
    values (
      v_company.id,
      v_target_industries,
      v_company_sizes,
      v_geographic_markets,
      v_buyer_roles,
      v_decision_makers,
      v_customer_pain_points,
      v_purchase_triggers
    )
    on conflict (company_id) do update
    set target_industries = excluded.target_industries,
        company_sizes = excluded.company_sizes,
        geographic_markets = excluded.geographic_markets,
        buyer_roles = excluded.buyer_roles,
        decision_makers = excluded.decision_makers,
        customer_pain_points = excluded.customer_pain_points,
        purchase_triggers = excluded.purchase_triggers;

    v_step_complete :=
      coalesce(pg_catalog.array_length(v_target_industries, 1), 0) >= 1
      and coalesce(pg_catalog.array_length(v_buyer_roles, 1), 0) >= 1
      and coalesce(pg_catalog.array_length(v_customer_pain_points, 1), 0) >= 1;
  elsif p_step = 4 then
    v_positioning := case
      when 'positioning' = any(v_keys) then v_data ->> 'positioning'
      when v_has_context then v_context.positioning
      else null
    end;
    v_competitors := case
      when 'competitors' = any(v_keys) then private.jsonb_text_array(v_data -> 'competitors')
      when v_has_context then v_context.competitors
      else '{}'::text[]
    end;
    v_marketing_objectives := case
      when 'marketingObjectives' = any(v_keys) then private.jsonb_text_array(v_data -> 'marketingObjectives')
      when v_has_context then v_context.marketing_objectives
      else '{}'::text[]
    end;
    v_acquisition_channels := case
      when 'acquisitionChannels' = any(v_keys) then private.jsonb_text_array(v_data -> 'acquisitionChannels')
      when v_has_context then v_context.acquisition_channels
      else '{}'::text[]
    end;
    v_business_goals := case
      when 'businessGoals' = any(v_keys) then private.jsonb_text_array(v_data -> 'businessGoals')
      when v_has_context then v_context.business_goals
      else '{}'::text[]
    end;

    insert into public.company_context (
      company_id,
      positioning,
      competitors,
      marketing_objectives,
      acquisition_channels,
      business_goals
    )
    values (
      v_company.id,
      v_positioning,
      v_competitors,
      v_marketing_objectives,
      v_acquisition_channels,
      v_business_goals
    )
    on conflict (company_id) do update
    set positioning = excluded.positioning,
        competitors = excluded.competitors,
        marketing_objectives = excluded.marketing_objectives,
        acquisition_channels = excluded.acquisition_channels,
        business_goals = excluded.business_goals;

    v_step_complete :=
      v_positioning is not null and pg_catalog.btrim(v_positioning) <> ''
      and coalesce(pg_catalog.array_length(v_marketing_objectives, 1), 0) >= 1;
  elsif p_step = 5 then
    v_linkedin_url := case
      when 'linkedinUrl' = any(v_keys) then v_data ->> 'linkedinUrl'
      when v_has_context then v_context.linkedin_url
      else null
    end;
    v_x_url := case
      when 'xUrl' = any(v_keys) then v_data ->> 'xUrl'
      when v_has_context then v_context.x_url
      else null
    end;

    insert into public.company_context (
      company_id,
      linkedin_url,
      x_url
    )
    values (
      v_company.id,
      v_linkedin_url,
      v_x_url
    )
    on conflict (company_id) do update
    set linkedin_url = excluded.linkedin_url,
        x_url = excluded.x_url;

    v_step_complete := true;
  end if;

  v_next_step := case
    when v_step_complete then least(5, greatest(v_company.current_step, p_step + 1))
    else greatest(v_company.current_step, p_step)
  end;
  v_next_status := case
    when v_company.onboarding_status = 'completed' then 'completed'
    else 'in_progress'
  end;

  update public.companies
  set current_step = v_next_step,
      onboarding_status = v_next_status
  where id = v_company.id
    and workspace_id = v_workspace_id;

  return private.build_onboarding_payload(v_workspace_id, v_role, v_workspace_name);
end;
$$;

revoke all on function public.save_onboarding_step(uuid, integer, jsonb, text[], timestamptz) from public, anon, authenticated;
grant execute on function public.save_onboarding_step(uuid, integer, jsonb, text[], timestamptz) to service_role;

create or replace function public.complete_onboarding(p_user_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_membership jsonb;
  v_workspace_id uuid;
  v_role text;
  v_workspace_name text;
  v_company public.companies%rowtype;
  v_context public.company_context%rowtype;
  v_has_context boolean := false;
begin
  v_membership := public.ensure_user_workspace(p_user_id);
  v_workspace_id := (v_membership ->> 'workspaceId')::uuid;
  v_role := v_membership ->> 'role';
  v_workspace_name := v_membership ->> 'workspaceName';

  if v_role = 'viewer' then
    raise exception 'FORBIDDEN: Your workspace role is read-only and cannot complete onboarding.'
      using errcode = '42501';
  end if;

  perform 1
  from public.workspaces w
  where w.id = v_workspace_id
  for update;

  select *
  into v_company
  from public.companies c
  where c.workspace_id = v_workspace_id
  order by c.created_at asc, c.id asc
  limit 1;

  if not found then
    raise exception 'COMPANY_NOT_FOUND: No company exists yet. Complete step 1 first.'
      using errcode = 'P0002';
  end if;

  if v_company.profile_initialized then
    return private.build_onboarding_payload(v_workspace_id, v_role, v_workspace_name);
  end if;

  select *
  into v_context
  from public.company_context cc
  where cc.company_id = v_company.id
  for update;
  v_has_context := found;

  if v_company.name is null or pg_catalog.btrim(v_company.name) = ''
    or v_company.website_url is null or pg_catalog.btrim(v_company.website_url) = ''
    or v_company.industry is null or pg_catalog.btrim(v_company.industry) = ''
    or v_company.stage is null or pg_catalog.btrim(v_company.stage) = ''
    or not v_has_context
    or v_context.what_build is null or pg_catalog.btrim(v_context.what_build) = ''
    or v_context.problem_solved is null or pg_catalog.btrim(v_context.problem_solved) = ''
    or coalesce(pg_catalog.array_length(v_context.target_industries, 1), 0) < 1
    or coalesce(pg_catalog.array_length(v_context.buyer_roles, 1), 0) < 1
    or coalesce(pg_catalog.array_length(v_context.customer_pain_points, 1), 0) < 1
    or v_context.positioning is null or pg_catalog.btrim(v_context.positioning) = ''
    or coalesce(pg_catalog.array_length(v_context.marketing_objectives, 1), 0) < 1
  then
    raise exception 'ONBOARDING_INCOMPLETE: Onboarding is incomplete. Resolve the highlighted fields and try again.'
      using errcode = 'P0001';
  end if;

  update public.companies
  set onboarding_status = 'completed',
      profile_initialized = true,
      initialized_at = coalesce(initialized_at, pg_catalog.now()),
      current_step = 5
  where id = v_company.id
    and workspace_id = v_workspace_id
    and not profile_initialized;

  if found then
    insert into public.audit_logs (
      workspace_id,
      company_id,
      actor_user_id,
      action,
      metadata
    )
    values (
      v_workspace_id,
      v_company.id,
      p_user_id,
      'onboarding.completed',
      '{"steps": 5}'::jsonb
    )
    on conflict (company_id) where action = 'onboarding.completed' and company_id is not null
    do nothing;
  end if;

  return private.build_onboarding_payload(v_workspace_id, v_role, v_workspace_name);
end;
$$;

revoke all on function public.complete_onboarding(uuid) from public, anon, authenticated;
grant execute on function public.complete_onboarding(uuid) to service_role;
