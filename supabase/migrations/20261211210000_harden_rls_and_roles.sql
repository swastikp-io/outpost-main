-- Phase 1 Security Remediation: Eliminate workspace role self-promotion and
-- enforce role-aware RLS + server-only write boundaries across all 22 tables.
--
-- Forward-only migration: safe on both fresh databases and existing databases
-- (idempotent policy drops/recreates, safe pre-constraint cleanup, and no edits
-- to previously deployed migrations).
--
-- Permission model for `authenticated` direct PostgREST access:
--   viewer : SELECT only across workspace-owned business tables.
--   member : SELECT + ordinary writes (draft/pending content, unverified/user_approved
--            memory, company_context, projects/experiments/variants/metrics/channels,
--            suggestion status updates). Cannot approve content, verify memory,
--            delete records, modify companies' lifecycle, or mutate memberships.
--   admin  : SELECT + ordinary writes + approve/verify + authorized management
--            (create companies, delete content/memory/suggestions/analytics records).
--            Cannot delete the company tenant record itself or rename workspaces.
--   owner  : Full workspace-scoped authorization, including deleting companies and
--            renaming workspaces.
--
-- Revoked from `authenticated` (trusted `service_role` / `apps/api` backend only):
--   - `oauth_clients`, `oauth_authorization_codes`, `oauth_tokens` (all access revoked)
--   - `workspace_members` (INSERT/UPDATE/DELETE revoked + trigger guard: no self-promotion)
--   - `workspaces` (INSERT/DELETE revoked; owner-only UPDATE)
--   - `audit_logs`, `content_versions` (append-only; INSERT/UPDATE/DELETE revoked)
--   - `workflow_runs`, `workflow_tasks`, `workflow_outcomes` (INSERT/UPDATE/DELETE revoked)
--   - `experiment_results`, `metric_snapshots` (computed/append-only; INSERT/UPDATE/DELETE revoked)

-- ---------------------------------------------------------------------------
-- 1. Non-exposed `private` schema and role authorization helpers
-- ---------------------------------------------------------------------------

create schema if not exists private;

revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

-- Returns true only when executing as a trusted database/service role.
create or replace function private.is_privileged_db_role()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select
    current_user in ('service_role', 'postgres', 'supabase_admin', 'supabase_auth_admin')
    or exists (
      select 1
      from pg_catalog.pg_roles r
      where r.rolname = current_user
        and (r.rolsuper or r.rolbypassrls)
    );
$$;

revoke all on function private.is_privileged_db_role() from public, anon;
grant execute on function private.is_privileged_db_role() to authenticated, service_role;

-- Role-aware workspace authorization helper.
-- SECURITY DEFINER avoids recursive RLS evaluation on `public.workspace_members`,
-- lives in non-exposed schema `private` (unreachable from PostgREST RPC),
-- binds strictly to `(select auth.uid())`, and restricts EXECUTE from PUBLIC/anon.
create or replace function private.is_workspace_role(
  p_workspace_id uuid,
  p_roles text[]
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    p_workspace_id is not null
    and p_roles is not null
    and (select auth.uid()) is not null
    and exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = p_workspace_id
        and wm.user_id = (select auth.uid())
        and wm.role = any (p_roles)
    );
$$;

revoke all on function private.is_workspace_role(uuid, text[]) from public, anon;
grant execute on function private.is_workspace_role(uuid, text[]) to authenticated, service_role;

-- Role-aware company authorization helper for tables keyed only by `company_id`.
create or replace function private.is_company_role(
  p_company_id uuid,
  p_roles text[]
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    p_company_id is not null
    and p_roles is not null
    and (select auth.uid()) is not null
    and exists (
      select 1
      from public.companies c
      join public.workspace_members wm on wm.workspace_id = c.workspace_id
      where c.id = p_company_id
        and wm.user_id = (select auth.uid())
        and wm.role = any (p_roles)
    );
$$;

revoke all on function private.is_company_role(uuid, text[]) from public, anon;
grant execute on function private.is_company_role(uuid, text[]) to authenticated, service_role;

-- SECURITY INVOKER helper: relies on `companies` RLS, so it cannot be used as a
-- cross-tenant existence oracle.
create or replace function private.company_belongs_to_workspace(
  p_company_id uuid,
  p_workspace_id uuid
)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select
    p_company_id is not null
    and p_workspace_id is not null
    and exists (
      select 1
      from public.companies c
      where c.id = p_company_id
        and c.workspace_id = p_workspace_id
    );
$$;

revoke all on function private.company_belongs_to_workspace(uuid, uuid) from public, anon;
grant execute on function private.company_belongs_to_workspace(uuid, uuid) to authenticated, service_role;

-- Harden existing Phase 2 helpers and trigger functions.
create or replace function public.is_workspace_member(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    p_workspace_id is not null
    and (select auth.uid()) is not null
    and exists (
      select 1
      from public.workspace_members wm
      where wm.workspace_id = p_workspace_id
        and wm.user_id = (select auth.uid())
    );
$$;

create or replace function public.is_company_member(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    p_company_id is not null
    and (select auth.uid()) is not null
    and exists (
      select 1
      from public.companies c
      where c.id = p_company_id
        and public.is_workspace_member(c.workspace_id)
    );
$$;

revoke all on function public.is_workspace_member(uuid) from public, anon;
grant execute on function public.is_workspace_member(uuid) to authenticated, service_role;

revoke all on function public.is_company_member(uuid) from public, anon;
grant execute on function public.is_company_member(uuid) to authenticated, service_role;

revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Revoke all `public` and `anon` table privileges across all 22 tables
-- ---------------------------------------------------------------------------

revoke all on table
  public.workspaces,
  public.workspace_members,
  public.companies,
  public.company_context,
  public.audit_logs,
  public.approved_content,
  public.content_versions,
  public.oauth_clients,
  public.oauth_authorization_codes,
  public.oauth_tokens,
  public.company_memory,
  public.workflow_runs,
  public.workflow_tasks,
  public.suggestions,
  public.marketing_projects,
  public.marketing_experiments,
  public.experiment_variants,
  public.experiment_results,
  public.marketing_metrics,
  public.metric_snapshots,
  public.channel_performance,
  public.workflow_outcomes
from public, anon, authenticated;

grant all privileges on table
  public.workspaces,
  public.workspace_members,
  public.companies,
  public.company_context,
  public.audit_logs,
  public.approved_content,
  public.content_versions,
  public.oauth_clients,
  public.oauth_authorization_codes,
  public.oauth_tokens,
  public.company_memory,
  public.workflow_runs,
  public.workflow_tasks,
  public.suggestions,
  public.marketing_projects,
  public.marketing_experiments,
  public.experiment_variants,
  public.experiment_results,
  public.marketing_metrics,
  public.metric_snapshots,
  public.channel_performance,
  public.workflow_outcomes
to service_role;
-- Re-assert RLS enabled on all 22 tables.
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.companies enable row level security;
alter table public.company_context enable row level security;
alter table public.audit_logs enable row level security;
alter table public.approved_content enable row level security;
alter table public.content_versions enable row level security;
alter table public.oauth_clients enable row level security;
alter table public.oauth_authorization_codes enable row level security;
alter table public.oauth_tokens enable row level security;
alter table public.company_memory enable row level security;
alter table public.workflow_runs enable row level security;
alter table public.workflow_tasks enable row level security;
alter table public.suggestions enable row level security;
alter table public.marketing_projects enable row level security;
alter table public.marketing_experiments enable row level security;
alter table public.experiment_variants enable row level security;
alter table public.experiment_results enable row level security;
alter table public.marketing_metrics enable row level security;
alter table public.metric_snapshots enable row level security;
alter table public.channel_performance enable row level security;
alter table public.workflow_outcomes enable row level security;

-- ---------------------------------------------------------------------------
-- 3. Guard triggers for sensitive mutations & cross-tenant integrity
-- ---------------------------------------------------------------------------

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

  if new.id is distinct from old.id or new.created_by is distinct from old.created_by then
    raise exception 'Workspace immutable fields cannot be modified.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists workspaces_guard_write on public.workspaces;
create trigger workspaces_guard_write
  before update on public.workspaces
  for each row execute function private.guard_workspaces_write();

create or replace function private.guard_workspace_members_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if private.is_privileged_db_role() then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  raise exception 'Direct modifications to workspace_members and workspace roles are not permitted.'
    using errcode = '42501';
end;
$$;

drop trigger if exists workspace_members_guard_write on public.workspace_members;
create trigger workspace_members_guard_write
  before insert or update or delete on public.workspace_members
  for each row execute function private.guard_workspace_members_write();

create or replace function private.guard_companies_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if private.is_privileged_db_role() then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id or new.workspace_id is distinct from old.workspace_id then
      raise exception 'Company tenancy identifiers cannot be modified.'
        using errcode = '42501';
    end if;

    if not private.is_workspace_role(new.workspace_id, array['owner', 'admin']) then
      if new.onboarding_status is distinct from old.onboarding_status
        or new.profile_initialized is distinct from old.profile_initialized
        or new.initialized_at is distinct from old.initialized_at
      then
        raise exception 'Only workspace owners or admins can modify company initialization status.'
          using errcode = '42501';
      end if;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists companies_guard_write on public.companies;
create trigger companies_guard_write
  before insert or update on public.companies
  for each row execute function private.guard_companies_write();

create or replace function private.guard_company_context_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if private.is_privileged_db_role() then
    return new;
  end if;

  if new.company_id is distinct from old.company_id then
    raise exception 'company_id cannot be modified.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists company_context_guard_write on public.company_context;
create trigger company_context_guard_write
  before update on public.company_context
  for each row execute function private.guard_company_context_write();

-- Repair any pre-existing invalid draft/pending rows before tightening constraint.
update public.approved_content
set approved_at = null,
    approved_by = null
where status in ('draft', 'pending_approval')
  and (approved_at is not null or approved_by is not null);

alter table public.approved_content
  drop constraint if exists approved_content_approval_consistency;

alter table public.approved_content
  add constraint approved_content_approval_consistency check (
    (approved_at is null) = (approved_by is null)
    and (status <> 'approved' or approved_at is not null)
    and (status not in ('draft', 'pending_approval') or approved_at is null)
  );

create or replace function private.guard_approved_content_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid;
begin
  if private.is_privileged_db_role() then
    return new;
  end if;

  v_uid := (select auth.uid());

  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
      or new.workspace_id is distinct from old.workspace_id
      or new.company_id is distinct from old.company_id
    then
      raise exception 'Content tenancy identifiers cannot be modified.'
        using errcode = '42501';
    end if;
  end if;

  if not private.company_belongs_to_workspace(new.company_id, new.workspace_id) then
    raise exception 'company_id does not belong to workspace_id.'
      using errcode = '42501';
  end if;

  if new.status in ('draft', 'pending_approval') then
    if new.approved_at is not null or new.approved_by is not null then
      raise exception 'Approval metadata cannot be set on draft or pending content.'
        using errcode = '42501';
    end if;
  end if;

  if tg_op = 'INSERT' and new.status = 'archived' then
    if new.approved_at is not null or new.approved_by is not null then
      raise exception 'Approval metadata cannot be forged on newly inserted archived content.'
        using errcode = '42501';
    end if;
  end if;

  if tg_op = 'UPDATE' and old.status = 'approved' then
    if not private.is_workspace_role(new.workspace_id, array['owner', 'admin']) then
      raise exception 'Only workspace owners or admins can modify approved content.'
        using errcode = '42501';
    end if;
  end if;

  if tg_op = 'UPDATE' and new.status = 'archived' then
    if old.status <> 'approved' and (new.approved_at is not null or new.approved_by is not null) then
      raise exception 'Approval metadata cannot be set when archiving unapproved content.'
        using errcode = '42501';
    end if;
    if old.status = 'approved' and (
      new.approved_at is distinct from old.approved_at
      or new.approved_by is distinct from old.approved_by
    ) then
      raise exception 'Approval metadata cannot be altered when archiving approved content.'
        using errcode = '42501';
    end if;
  end if;

  if new.status = 'approved' then
    if not private.is_workspace_role(new.workspace_id, array['owner', 'admin']) then
      raise exception 'Only workspace owners or admins can approve content.'
        using errcode = '42501';
    end if;

    if tg_op = 'INSERT' or old.status <> 'approved' then
      if new.approved_by is distinct from v_uid then
        raise exception 'approved_by must match the authenticated approver.'
          using errcode = '42501';
      end if;
      if new.approved_at is null
        or new.approved_at < now() - interval '5 minutes'
        or new.approved_at > now() + interval '5 minutes'
      then
        raise exception 'approved_at must reflect the current approval time.'
          using errcode = '42501';
      end if;
    elsif tg_op = 'UPDATE' and old.status = 'approved' then
      if new.body is distinct from old.body
        or new.platform is distinct from old.platform
        or new.content_type is distinct from old.content_type
        or new.approved_at is distinct from old.approved_at
        or new.approved_by is distinct from old.approved_by
      then
        raise exception 'Approved content text and approval metadata cannot be altered while remaining approved.'
          using errcode = '42501';
      end if;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists approved_content_guard_write on public.approved_content;
create trigger approved_content_guard_write
  before insert or update on public.approved_content
  for each row execute function private.guard_approved_content_write();

create or replace function private.guard_company_memory_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if private.is_privileged_db_role() then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
      or new.workspace_id is distinct from old.workspace_id
      or new.company_id is distinct from old.company_id
    then
      raise exception 'Memory tenancy identifiers cannot be modified.'
        using errcode = '42501';
    end if;

    if old.approval_status = 'verified'
      and not private.is_workspace_role(new.workspace_id, array['owner', 'admin'])
    then
      raise exception 'Only workspace owners or admins can modify verified memory.'
        using errcode = '42501';
    end if;
  end if;

  if not private.company_belongs_to_workspace(new.company_id, new.workspace_id) then
    raise exception 'company_id does not belong to workspace_id.'
      using errcode = '42501';
  end if;

  if new.approval_status = 'verified'
    and not private.is_workspace_role(new.workspace_id, array['owner', 'admin'])
  then
    raise exception 'Only workspace owners or admins can verify company memory.'
      using errcode = '42501';
  end if;

  if new.supersedes_id is not null and not exists (
    select 1
    from public.company_memory m
    where m.id = new.supersedes_id
      and m.workspace_id = new.workspace_id
      and m.company_id = new.company_id
  ) then
    raise exception 'supersedes_id must belong to the same workspace and company.'
      using errcode = '42501';
  end if;

  if new.superseded_by is not null and not exists (
    select 1
    from public.company_memory m
    where m.id = new.superseded_by
      and m.workspace_id = new.workspace_id
      and m.company_id = new.company_id
  ) then
    raise exception 'superseded_by must belong to the same workspace and company.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists company_memory_guard_write on public.company_memory;
create trigger company_memory_guard_write
  before insert or update on public.company_memory
  for each row execute function private.guard_company_memory_write();

create or replace function private.guard_tenant_scoped_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if private.is_privileged_db_role() then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
      or new.workspace_id is distinct from old.workspace_id
      or new.company_id is distinct from old.company_id
    then
      raise exception 'Record tenancy identifiers cannot be modified.'
        using errcode = '42501';
    end if;
  end if;

  if not private.company_belongs_to_workspace(new.company_id, new.workspace_id) then
    raise exception 'company_id does not belong to workspace_id.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function private.guard_suggestions_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if private.is_privileged_db_role() then
    return new;
  end if;

  if new.related_workflow_id is not null and not exists (
    select 1
    from public.workflow_runs r
    where r.id = new.related_workflow_id
      and r.workspace_id = new.workspace_id
      and r.company_id = new.company_id
  ) then
    raise exception 'related_workflow_id must belong to the same workspace and company.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function private.guard_marketing_experiments_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if private.is_privileged_db_role() then
    return new;
  end if;

  if new.project_id is not null and not exists (
    select 1
    from public.marketing_projects p
    where p.id = new.project_id
      and p.workspace_id = new.workspace_id
      and p.company_id = new.company_id
  ) then
    raise exception 'project_id must belong to the same workspace and company.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function private.guard_experiment_variants_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if private.is_privileged_db_role() then
    return new;
  end if;

  if tg_op = 'UPDATE' and new.experiment_id is distinct from old.experiment_id then
    raise exception 'experiment_id cannot be modified.'
      using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.marketing_experiments e
    where e.id = new.experiment_id
      and e.workspace_id = new.workspace_id
      and e.company_id = new.company_id
  ) then
    raise exception 'experiment_id must belong to the same workspace and company.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function private.guard_marketing_metrics_write()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if private.is_privileged_db_role() then
    return new;
  end if;

  if new.project_id is not null and not exists (
    select 1
    from public.marketing_projects p
    where p.id = new.project_id
      and p.workspace_id = new.workspace_id
      and p.company_id = new.company_id
  ) then
    raise exception 'project_id must belong to the same workspace and company.'
      using errcode = '42501';
  end if;

  if new.experiment_id is not null and not exists (
    select 1
    from public.marketing_experiments e
    where e.id = new.experiment_id
      and e.workspace_id = new.workspace_id
      and e.company_id = new.company_id
  ) then
    raise exception 'experiment_id must belong to the same workspace and company.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists suggestions_guard_write on public.suggestions;
create trigger suggestions_guard_write
  before insert or update on public.suggestions
  for each row execute function private.guard_tenant_scoped_write();

drop trigger if exists suggestions_guard_fk_write on public.suggestions;
create trigger suggestions_guard_fk_write
  before insert or update on public.suggestions
  for each row execute function private.guard_suggestions_write();

drop trigger if exists marketing_projects_guard_write on public.marketing_projects;
create trigger marketing_projects_guard_write
  before insert or update on public.marketing_projects
  for each row execute function private.guard_tenant_scoped_write();

drop trigger if exists marketing_experiments_guard_write on public.marketing_experiments;
create trigger marketing_experiments_guard_write
  before insert or update on public.marketing_experiments
  for each row execute function private.guard_tenant_scoped_write();

drop trigger if exists marketing_experiments_guard_fk_write on public.marketing_experiments;
create trigger marketing_experiments_guard_fk_write
  before insert or update on public.marketing_experiments
  for each row execute function private.guard_marketing_experiments_write();

drop trigger if exists experiment_variants_guard_write on public.experiment_variants;
create trigger experiment_variants_guard_write
  before insert or update on public.experiment_variants
  for each row execute function private.guard_tenant_scoped_write();

drop trigger if exists experiment_variants_guard_fk_write on public.experiment_variants;
create trigger experiment_variants_guard_fk_write
  before insert or update on public.experiment_variants
  for each row execute function private.guard_experiment_variants_write();

drop trigger if exists marketing_metrics_guard_write on public.marketing_metrics;
create trigger marketing_metrics_guard_write
  before insert or update on public.marketing_metrics
  for each row execute function private.guard_tenant_scoped_write();

drop trigger if exists marketing_metrics_guard_fk_write on public.marketing_metrics;
create trigger marketing_metrics_guard_fk_write
  before insert or update on public.marketing_metrics
  for each row execute function private.guard_marketing_metrics_write();

drop trigger if exists channel_performance_guard_write on public.channel_performance;
create trigger channel_performance_guard_write
  before insert or update on public.channel_performance
  for each row execute function private.guard_tenant_scoped_write();

revoke all on function
  private.guard_workspaces_write(),
  private.guard_workspace_members_write(),
  private.guard_companies_write(),
  private.guard_company_context_write(),
  private.guard_approved_content_write(),
  private.guard_company_memory_write(),
  private.guard_tenant_scoped_write(),
  private.guard_suggestions_write(),
  private.guard_marketing_experiments_write(),
  private.guard_experiment_variants_write(),
  private.guard_marketing_metrics_write()
from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Replace permissive membership-only policies with role-aware RLS & least-privilege grants
-- ---------------------------------------------------------------------------

-- workspaces: SELECT for workspace members; UPDATE for owners only; INSERT/DELETE server-only.
drop policy if exists workspaces_select_member on public.workspaces;
drop policy if exists workspaces_insert_own on public.workspaces;
drop policy if exists workspaces_update_member on public.workspaces;
drop policy if exists workspaces_update_owner on public.workspaces;

grant select, update on public.workspaces to authenticated;

create policy workspaces_select_member on public.workspaces
  for select to authenticated
  using ((select private.is_workspace_role(id, array['owner', 'admin', 'member', 'viewer'])));

create policy workspaces_update_owner on public.workspaces
  for update to authenticated
  using ((select private.is_workspace_role(id, array['owner'])))
  with check ((select private.is_workspace_role(id, array['owner'])));

-- workspace_members: SELECT only for authenticated; mutations strictly trusted server-only.
drop policy if exists workspace_members_select_own_or_workspace on public.workspace_members;
drop policy if exists workspace_members_select_member on public.workspace_members;
drop policy if exists workspace_members_insert_self on public.workspace_members;
drop policy if exists workspace_members_update_self on public.workspace_members;

grant select on public.workspace_members to authenticated;

create policy workspace_members_select_member on public.workspace_members
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member', 'viewer']))
  );

-- companies: SELECT all roles; INSERT owner/admin; UPDATE member+; DELETE owner only.
drop policy if exists companies_select_member on public.companies;
drop policy if exists companies_insert_member on public.companies;
drop policy if exists companies_insert_manager on public.companies;
drop policy if exists companies_update_member on public.companies;
drop policy if exists companies_update_writer on public.companies;
drop policy if exists companies_delete_member on public.companies;
drop policy if exists companies_delete_owner on public.companies;

grant select, insert, update, delete on public.companies to authenticated;

create policy companies_select_member on public.companies
  for select to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member', 'viewer'])));

create policy companies_insert_manager on public.companies
  for insert to authenticated
  with check ((select private.is_workspace_role(workspace_id, array['owner', 'admin'])));

create policy companies_update_writer on public.companies
  for update to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member'])))
  with check ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member'])));

create policy companies_delete_owner on public.companies
  for delete to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner'])));

-- company_context: SELECT all roles; INSERT/UPDATE member+; DELETE revoked (cascades from company).
drop policy if exists company_context_select_member on public.company_context;
drop policy if exists company_context_insert_member on public.company_context;
drop policy if exists company_context_insert_writer on public.company_context;
drop policy if exists company_context_update_member on public.company_context;
drop policy if exists company_context_update_writer on public.company_context;

grant select, insert, update on public.company_context to authenticated;

create policy company_context_select_member on public.company_context
  for select to authenticated
  using ((select private.is_company_role(company_id, array['owner', 'admin', 'member', 'viewer'])));

create policy company_context_insert_writer on public.company_context
  for insert to authenticated
  with check ((select private.is_company_role(company_id, array['owner', 'admin', 'member'])));

create policy company_context_update_writer on public.company_context
  for update to authenticated
  using ((select private.is_company_role(company_id, array['owner', 'admin', 'member'])))
  with check ((select private.is_company_role(company_id, array['owner', 'admin', 'member'])));

-- audit_logs: SELECT all workspace roles; INSERT/UPDATE/DELETE server-only.
drop policy if exists audit_logs_select_member on public.audit_logs;

grant select on public.audit_logs to authenticated;

create policy audit_logs_select_member on public.audit_logs
  for select to authenticated
  using (
    workspace_id is not null
    and (select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member', 'viewer']))
  );

-- approved_content: SELECT all; INSERT/UPDATE ordinary drafts/pending for member+;
-- approve/modify-approved/DELETE restricted to owner/admin.
drop policy if exists approved_content_select_member on public.approved_content;
drop policy if exists approved_content_insert_member on public.approved_content;
drop policy if exists approved_content_insert_writer on public.approved_content;
drop policy if exists approved_content_update_member on public.approved_content;
drop policy if exists approved_content_update_writer on public.approved_content;
drop policy if exists approved_content_delete_member on public.approved_content;
drop policy if exists approved_content_delete_manager on public.approved_content;

grant select, insert, update, delete on public.approved_content to authenticated;

create policy approved_content_select_member on public.approved_content
  for select to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member', 'viewer'])));

create policy approved_content_insert_writer on public.approved_content
  for insert to authenticated
  with check (
    (select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member']))
    and (select private.company_belongs_to_workspace(company_id, workspace_id))
    and (
      (status in ('draft', 'pending_approval') and approved_at is null and approved_by is null)
      or (select private.is_workspace_role(workspace_id, array['owner', 'admin']))
    )
  );

create policy approved_content_update_writer on public.approved_content
  for update to authenticated
  using (
    (select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member']))
    and (
      status <> 'approved'
      or (select private.is_workspace_role(workspace_id, array['owner', 'admin']))
    )
  )
  with check (
    (select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member']))
    and (select private.company_belongs_to_workspace(company_id, workspace_id))
    and (
      (status in ('draft', 'pending_approval', 'archived') and approved_at is null and approved_by is null)
      or (select private.is_workspace_role(workspace_id, array['owner', 'admin']))
    )
  );

create policy approved_content_delete_manager on public.approved_content
  for delete to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin'])));

-- content_versions: append-only history; SELECT only for authenticated.
drop policy if exists content_versions_select_member on public.content_versions;
drop policy if exists content_versions_insert_member on public.content_versions;
drop policy if exists content_versions_update_member on public.content_versions;
drop policy if exists content_versions_delete_member on public.content_versions;

grant select on public.content_versions to authenticated;

create policy content_versions_select_member on public.content_versions
  for select to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member', 'viewer'])));

-- company_memory: SELECT all; INSERT/UPDATE non-verified for member+;
-- verify/modify-verified/DELETE restricted to owner/admin.
drop policy if exists company_memory_select_member on public.company_memory;
drop policy if exists company_memory_insert_member on public.company_memory;
drop policy if exists company_memory_insert_writer on public.company_memory;
drop policy if exists company_memory_update_member on public.company_memory;
drop policy if exists company_memory_update_writer on public.company_memory;
drop policy if exists company_memory_delete_member on public.company_memory;
drop policy if exists company_memory_delete_manager on public.company_memory;

grant select, insert, update, delete on public.company_memory to authenticated;

create policy company_memory_select_member on public.company_memory
  for select to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member', 'viewer'])));

create policy company_memory_insert_writer on public.company_memory
  for insert to authenticated
  with check (
    (select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member']))
    and (select private.company_belongs_to_workspace(company_id, workspace_id))
    and (
      approval_status <> 'verified'
      or (select private.is_workspace_role(workspace_id, array['owner', 'admin']))
    )
  );

create policy company_memory_update_writer on public.company_memory
  for update to authenticated
  using (
    (select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member']))
    and (
      approval_status <> 'verified'
      or (select private.is_workspace_role(workspace_id, array['owner', 'admin']))
    )
  )
  with check (
    (select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member']))
    and (select private.company_belongs_to_workspace(company_id, workspace_id))
    and (
      approval_status <> 'verified'
      or (select private.is_workspace_role(workspace_id, array['owner', 'admin']))
    )
  );

create policy company_memory_delete_manager on public.company_memory
  for delete to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin'])));

-- workflow_runs / workflow_tasks / workflow_outcomes: server-orchestrator only for writes;
-- SELECT only for authenticated workspace members.
drop policy if exists workflow_runs_select_member on public.workflow_runs;
drop policy if exists workflow_runs_insert_member on public.workflow_runs;
drop policy if exists workflow_runs_update_member on public.workflow_runs;
drop policy if exists workflow_runs_delete_member on public.workflow_runs;

grant select on public.workflow_runs to authenticated;

create policy workflow_runs_select_member on public.workflow_runs
  for select to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member', 'viewer'])));

drop policy if exists workflow_tasks_select_member on public.workflow_tasks;
drop policy if exists workflow_tasks_insert_member on public.workflow_tasks;
drop policy if exists workflow_tasks_update_member on public.workflow_tasks;
drop policy if exists workflow_tasks_delete_member on public.workflow_tasks;

grant select on public.workflow_tasks to authenticated;

create policy workflow_tasks_select_member on public.workflow_tasks
  for select to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member', 'viewer'])));

drop policy if exists workflow_outcomes_select_member on public.workflow_outcomes;
drop policy if exists workflow_outcomes_insert_member on public.workflow_outcomes;
drop policy if exists workflow_outcomes_update_member on public.workflow_outcomes;
drop policy if exists workflow_outcomes_delete_member on public.workflow_outcomes;

grant select on public.workflow_outcomes to authenticated;

create policy workflow_outcomes_select_member on public.workflow_outcomes
  for select to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member', 'viewer'])));

-- suggestions: SELECT all; INSERT/DELETE owner/admin; UPDATE member+ (dismiss/complete).
drop policy if exists suggestions_select_member on public.suggestions;
drop policy if exists suggestions_insert_member on public.suggestions;
drop policy if exists suggestions_insert_manager on public.suggestions;
drop policy if exists suggestions_update_member on public.suggestions;
drop policy if exists suggestions_update_writer on public.suggestions;
drop policy if exists suggestions_delete_member on public.suggestions;
drop policy if exists suggestions_delete_manager on public.suggestions;

grant select, insert, update, delete on public.suggestions to authenticated;

create policy suggestions_select_member on public.suggestions
  for select to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member', 'viewer'])));

create policy suggestions_insert_manager on public.suggestions
  for insert to authenticated
  with check (
    (select private.is_workspace_role(workspace_id, array['owner', 'admin']))
    and (select private.company_belongs_to_workspace(company_id, workspace_id))
  );

create policy suggestions_update_writer on public.suggestions
  for update to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member'])))
  with check (
    (select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member']))
    and (select private.company_belongs_to_workspace(company_id, workspace_id))
  );

create policy suggestions_delete_manager on public.suggestions
  for delete to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin'])));

-- marketing_projects: SELECT all; INSERT/UPDATE member+; DELETE owner/admin.
drop policy if exists marketing_projects_select_member on public.marketing_projects;
drop policy if exists marketing_projects_insert_member on public.marketing_projects;
drop policy if exists marketing_projects_insert_writer on public.marketing_projects;
drop policy if exists marketing_projects_update_member on public.marketing_projects;
drop policy if exists marketing_projects_update_writer on public.marketing_projects;
drop policy if exists marketing_projects_delete_member on public.marketing_projects;
drop policy if exists marketing_projects_delete_manager on public.marketing_projects;

grant select, insert, update, delete on public.marketing_projects to authenticated;

create policy marketing_projects_select_member on public.marketing_projects
  for select to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member', 'viewer'])));

create policy marketing_projects_insert_writer on public.marketing_projects
  for insert to authenticated
  with check (
    (select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member']))
    and (select private.company_belongs_to_workspace(company_id, workspace_id))
  );

create policy marketing_projects_update_writer on public.marketing_projects
  for update to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member'])))
  with check (
    (select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member']))
    and (select private.company_belongs_to_workspace(company_id, workspace_id))
  );

create policy marketing_projects_delete_manager on public.marketing_projects
  for delete to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin'])));

-- marketing_experiments: SELECT all; INSERT/UPDATE member+; DELETE owner/admin.
drop policy if exists marketing_experiments_select_member on public.marketing_experiments;
drop policy if exists marketing_experiments_insert_member on public.marketing_experiments;
drop policy if exists marketing_experiments_insert_writer on public.marketing_experiments;
drop policy if exists marketing_experiments_update_member on public.marketing_experiments;
drop policy if exists marketing_experiments_update_writer on public.marketing_experiments;
drop policy if exists marketing_experiments_delete_member on public.marketing_experiments;
drop policy if exists marketing_experiments_delete_manager on public.marketing_experiments;

grant select, insert, update, delete on public.marketing_experiments to authenticated;

create policy marketing_experiments_select_member on public.marketing_experiments
  for select to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member', 'viewer'])));

create policy marketing_experiments_insert_writer on public.marketing_experiments
  for insert to authenticated
  with check (
    (select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member']))
    and (select private.company_belongs_to_workspace(company_id, workspace_id))
  );

create policy marketing_experiments_update_writer on public.marketing_experiments
  for update to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member'])))
  with check (
    (select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member']))
    and (select private.company_belongs_to_workspace(company_id, workspace_id))
  );

create policy marketing_experiments_delete_manager on public.marketing_experiments
  for delete to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin'])));

-- experiment_variants: SELECT all; INSERT/UPDATE member+; DELETE owner/admin.
drop policy if exists experiment_variants_select_member on public.experiment_variants;
drop policy if exists experiment_variants_insert_member on public.experiment_variants;
drop policy if exists experiment_variants_insert_writer on public.experiment_variants;
drop policy if exists experiment_variants_update_member on public.experiment_variants;
drop policy if exists experiment_variants_update_writer on public.experiment_variants;
drop policy if exists experiment_variants_delete_member on public.experiment_variants;
drop policy if exists experiment_variants_delete_manager on public.experiment_variants;

grant select, insert, update, delete on public.experiment_variants to authenticated;

create policy experiment_variants_select_member on public.experiment_variants
  for select to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member', 'viewer'])));

create policy experiment_variants_insert_writer on public.experiment_variants
  for insert to authenticated
  with check (
    (select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member']))
    and (select private.company_belongs_to_workspace(company_id, workspace_id))
  );

create policy experiment_variants_update_writer on public.experiment_variants
  for update to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member'])))
  with check (
    (select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member']))
    and (select private.company_belongs_to_workspace(company_id, workspace_id))
  );

create policy experiment_variants_delete_manager on public.experiment_variants
  for delete to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin'])));

-- experiment_results & metric_snapshots: computed/append-only; SELECT only for authenticated.
drop policy if exists experiment_results_select_member on public.experiment_results;
drop policy if exists experiment_results_insert_member on public.experiment_results;
drop policy if exists experiment_results_update_member on public.experiment_results;
drop policy if exists experiment_results_delete_member on public.experiment_results;

grant select on public.experiment_results to authenticated;

create policy experiment_results_select_member on public.experiment_results
  for select to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member', 'viewer'])));

drop policy if exists metric_snapshots_select_member on public.metric_snapshots;
drop policy if exists metric_snapshots_insert_member on public.metric_snapshots;
drop policy if exists metric_snapshots_update_member on public.metric_snapshots;
drop policy if exists metric_snapshots_delete_member on public.metric_snapshots;

grant select on public.metric_snapshots to authenticated;

create policy metric_snapshots_select_member on public.metric_snapshots
  for select to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member', 'viewer'])));

-- marketing_metrics: SELECT all; INSERT/UPDATE member+; DELETE owner/admin.
drop policy if exists marketing_metrics_select_member on public.marketing_metrics;
drop policy if exists marketing_metrics_insert_member on public.marketing_metrics;
drop policy if exists marketing_metrics_insert_writer on public.marketing_metrics;
drop policy if exists marketing_metrics_update_member on public.marketing_metrics;
drop policy if exists marketing_metrics_update_writer on public.marketing_metrics;
drop policy if exists marketing_metrics_delete_member on public.marketing_metrics;
drop policy if exists marketing_metrics_delete_manager on public.marketing_metrics;

grant select, insert, update, delete on public.marketing_metrics to authenticated;

create policy marketing_metrics_select_member on public.marketing_metrics
  for select to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member', 'viewer'])));

create policy marketing_metrics_insert_writer on public.marketing_metrics
  for insert to authenticated
  with check (
    (select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member']))
    and (select private.company_belongs_to_workspace(company_id, workspace_id))
  );

create policy marketing_metrics_update_writer on public.marketing_metrics
  for update to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member'])))
  with check (
    (select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member']))
    and (select private.company_belongs_to_workspace(company_id, workspace_id))
  );

create policy marketing_metrics_delete_manager on public.marketing_metrics
  for delete to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin'])));

-- channel_performance: SELECT all; INSERT/UPDATE member+; DELETE owner/admin.
drop policy if exists channel_performance_select_member on public.channel_performance;
drop policy if exists channel_performance_insert_member on public.channel_performance;
drop policy if exists channel_performance_insert_writer on public.channel_performance;
drop policy if exists channel_performance_update_member on public.channel_performance;
drop policy if exists channel_performance_update_writer on public.channel_performance;
drop policy if exists channel_performance_delete_member on public.channel_performance;
drop policy if exists channel_performance_delete_manager on public.channel_performance;

grant select, insert, update, delete on public.channel_performance to authenticated;

create policy channel_performance_select_member on public.channel_performance
  for select to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member', 'viewer'])));

create policy channel_performance_insert_writer on public.channel_performance
  for insert to authenticated
  with check (
    (select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member']))
    and (select private.company_belongs_to_workspace(company_id, workspace_id))
  );

create policy channel_performance_update_writer on public.channel_performance
  for update to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member'])))
  with check (
    (select private.is_workspace_role(workspace_id, array['owner', 'admin', 'member']))
    and (select private.company_belongs_to_workspace(company_id, workspace_id))
  );

create policy channel_performance_delete_manager on public.channel_performance
  for delete to authenticated
  using ((select private.is_workspace_role(workspace_id, array['owner', 'admin'])));
