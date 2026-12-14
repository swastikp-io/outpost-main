-- Phase 2: workspaces, workspace membership, companies, company context,
-- audit log, RLS policies, and auth provisioning trigger.
--
-- Data model (normalized, no whole-form JSON blob):
--   workspaces         -> tenant root; every company belongs to one workspace.
--   workspace_members  -> user <-> workspace membership + role (source of truth
--                         for both RLS policies and apps/api authorization).
--   companies          -> Step 1 identity fields + onboarding progress columns
--                         (onboarding_status, current_step, profile_initialized).
--   company_context    -> Steps 2-5 as structured columns (text / text[]).
--                         `attributes` jsonb exists only for genuinely flexible
--                         metadata and is capped in size by a check constraint.
--   audit_logs         -> structured record of sensitive mutations.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 160),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'member'
    check (role in ('owner', 'admin', 'member', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create index workspace_members_user_id_idx
  on public.workspace_members (user_id);

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  -- Step 1: Company identity
  name text not null check (char_length(btrim(name)) between 1 and 120),
  website_url text check (website_url is null or char_length(website_url) <= 500),
  description text check (description is null or char_length(description) <= 2000),
  industry text check (industry is null or char_length(industry) <= 120),
  stage text check (
    stage is null
    or stage in ('idea', 'pre_seed', 'seed', 'early_stage', 'growth', 'mature')
  ),
  -- Onboarding progress (partial progress / safe resume)
  onboarding_status text not null default 'not_started'
    check (onboarding_status in ('not_started', 'in_progress', 'completed')),
  current_step integer not null default 1 check (current_step between 1 and 5),
  profile_initialized boolean not null default false,
  initialized_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint companies_initialized_consistency check (
    (onboarding_status = 'completed' and profile_initialized and initialized_at is not null)
    or (onboarding_status <> 'completed' and not profile_initialized)
  )
);

-- Prevent duplicate company records within a workspace (case-insensitive name).
create unique index companies_workspace_name_lower_uidx
  on public.companies (workspace_id, lower(name));

create index companies_workspace_id_idx on public.companies (workspace_id);

create table public.company_context (
  company_id uuid primary key references public.companies (id) on delete cascade,
  -- Step 2: Product understanding
  what_build text check (what_build is null or char_length(what_build) <= 2000),
  problem_solved text check (problem_solved is null or char_length(problem_solved) <= 2000),
  core_features text[] not null default '{}'
    check (coalesce(array_length(core_features, 1), 0) <= 20),
  customer_benefits text[] not null default '{}'
    check (coalesce(array_length(customer_benefits, 1), 0) <= 20),
  differentiation text check (differentiation is null or char_length(differentiation) <= 2000),
  -- Step 3: Ideal Customer Profile
  target_industries text[] not null default '{}'
    check (coalesce(array_length(target_industries, 1), 0) <= 20),
  company_sizes text[] not null default '{}'
    check (
      coalesce(array_length(company_sizes, 1), 0) <= 6
      and company_sizes <@ array['1-10','11-50','51-200','201-500','501-1000','1000+']::text[]
    ),
  geographic_markets text[] not null default '{}'
    check (coalesce(array_length(geographic_markets, 1), 0) <= 20),
  buyer_roles text[] not null default '{}'
    check (coalesce(array_length(buyer_roles, 1), 0) <= 20),
  decision_makers text[] not null default '{}'
    check (coalesce(array_length(decision_makers, 1), 0) <= 20),
  customer_pain_points text[] not null default '{}'
    check (coalesce(array_length(customer_pain_points, 1), 0) <= 20),
  purchase_triggers text[] not null default '{}'
    check (coalesce(array_length(purchase_triggers, 1), 0) <= 20),
  -- Step 4: Marketing context
  positioning text check (positioning is null or char_length(positioning) <= 2000),
  competitors text[] not null default '{}'
    check (coalesce(array_length(competitors, 1), 0) <= 20),
  marketing_objectives text[] not null default '{}'
    check (coalesce(array_length(marketing_objectives, 1), 0) <= 20),
  acquisition_channels text[] not null default '{}'
    check (coalesce(array_length(acquisition_channels, 1), 0) <= 20),
  business_goals text[] not null default '{}'
    check (coalesce(array_length(business_goals, 1), 0) <= 20),
  -- Step 5: Social presence (profile URLs only, not publishing connections)
  linkedin_url text check (linkedin_url is null or char_length(linkedin_url) <= 500),
  x_url text check (x_url is null or char_length(x_url) <= 500),
  -- Genuinely flexible attributes only. Capped so this can never become a
  -- whole-form JSON blob.
  attributes jsonb not null default '{}'::jsonb
    check (
      jsonb_typeof(attributes) = 'object'
      and pg_column_size(attributes) <= 8192
    ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces (id) on delete cascade,
  company_id uuid references public.companies (id) on delete cascade,
  actor_user_id uuid references auth.users (id) on delete set null,
  action text not null check (char_length(btrim(action)) between 1 and 120),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

create index audit_logs_company_id_idx on public.audit_logs (company_id);
create index audit_logs_workspace_id_idx on public.audit_logs (workspace_id);

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger workspaces_set_updated_at
  before update on public.workspaces
  for each row execute function public.set_updated_at();

create trigger companies_set_updated_at
  before update on public.companies
  for each row execute function public.set_updated_at();

create trigger company_context_set_updated_at
  before update on public.company_context
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Authorization helpers (SECURITY DEFINER to avoid RLS recursion through
-- workspace_members policies).
-- ---------------------------------------------------------------------------

create or replace function public.is_workspace_member(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.workspace_members wm
    where wm.workspace_id = p_workspace_id
      and wm.user_id = auth.uid()
  );
$$;

create or replace function public.is_company_member(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.companies c
    where c.id = p_company_id
      and public.is_workspace_member(c.workspace_id)
  );
$$;

-- ---------------------------------------------------------------------------
-- Auth provisioning: every new user gets a personal workspace + owner member.
-- ---------------------------------------------------------------------------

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
  insert into public.workspaces (name, created_by)
  values (v_name, new.id)
  returning id into v_workspace_id;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_workspace_id, new.id, 'owner');
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.companies enable row level security;
alter table public.company_context enable row level security;
alter table public.audit_logs enable row level security;

grant select, insert, update, delete on public.workspaces to authenticated;
grant select, insert, update, delete on public.workspace_members to authenticated;
grant select, insert, update, delete on public.companies to authenticated;
grant select, insert, update, delete on public.company_context to authenticated;
grant select on public.audit_logs to authenticated;

create policy workspaces_select_member on public.workspaces
  for select to authenticated
  using (public.is_workspace_member(id) or created_by = auth.uid());

create policy workspaces_insert_own on public.workspaces
  for insert to authenticated
  with check (created_by = auth.uid());

create policy workspaces_update_member on public.workspaces
  for update to authenticated
  using (public.is_workspace_member(id))
  with check (public.is_workspace_member(id));

create policy workspace_members_select_own_or_workspace on public.workspace_members
  for select to authenticated
  using (user_id = auth.uid() or public.is_workspace_member(workspace_id));

create policy workspace_members_insert_self on public.workspace_members
  for insert to authenticated
  with check (user_id = auth.uid() and public.is_workspace_member(workspace_id));

create policy workspace_members_update_self on public.workspace_members
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy companies_select_member on public.companies
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

create policy companies_insert_member on public.companies
  for insert to authenticated
  with check (public.is_workspace_member(workspace_id));

create policy companies_update_member on public.companies
  for update to authenticated
  using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));

create policy companies_delete_member on public.companies
  for delete to authenticated
  using (public.is_workspace_member(workspace_id));

create policy company_context_select_member on public.company_context
  for select to authenticated
  using (public.is_company_member(company_id));

create policy company_context_insert_member on public.company_context
  for insert to authenticated
  with check (public.is_company_member(company_id));

create policy company_context_update_member on public.company_context
  for update to authenticated
  using (public.is_company_member(company_id))
  with check (public.is_company_member(company_id));

create policy audit_logs_select_member on public.audit_logs
  for select to authenticated
  using (
    workspace_id is not null
    and public.is_workspace_member(workspace_id)
  );

comment on table public.companies is
  'Company identity (onboarding step 1) plus onboarding progress columns.';
comment on table public.company_context is
  'Structured onboarding steps 2-5. attributes jsonb is for genuinely flexible metadata only.';
comment on column public.company_context.linkedin_url is
  'Profile URL only; not an authenticated social publishing connection.';
comment on column public.company_context.x_url is
  'Profile URL only; not an authenticated social publishing connection.';
