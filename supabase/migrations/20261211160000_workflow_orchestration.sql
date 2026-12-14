-- Phase 9: Central marketing workflow orchestration persistence.
--
-- workflow_runs is the durable workflow record; workflow_tasks stores each
-- step (specialist call, internal synthesis/memory step, or approval gate)
-- with its inputs, outputs, attempts, and status. RLS mirrors Phase 2:
-- membership-derived access, service-role writes from apps/api.

create table public.workflow_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  workflow_type text not null
    check (workflow_type in (
      'market_opportunity_analysis',
      'company_positioning',
      'gtm_strategy',
      'content_strategy',
      'growth_experiment'
    )),
  status text not null default 'created'
    check (status in (
      'created', 'planned', 'awaiting_approval', 'running',
      'paused', 'completed', 'failed', 'cancelled'
    )),
  input jsonb not null default '{}'::jsonb check (jsonb_typeof(input) = 'object'),
  context_snapshot jsonb not null default '{}'::jsonb
    check (jsonb_typeof(context_snapshot) = 'object'),
  idempotency_key text check (idempotency_key is null or char_length(idempotency_key) <= 200),
  created_by uuid references auth.users (id) on delete set null,
  error_message text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One run per (company, idempotency key): duplicate submissions collapse.
create unique index workflow_runs_idempotency_uidx
  on public.workflow_runs (company_id, idempotency_key)
  where idempotency_key is not null;

create index workflow_runs_company_created_idx
  on public.workflow_runs (company_id, created_at desc);

create table public.workflow_tasks (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.workflow_runs (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  step_key text not null check (char_length(btrim(step_key)) between 1 and 80),
  specialist_id text,
  task_type text not null check (char_length(btrim(task_type)) between 1 and 80),
  status text not null default 'pending'
    check (status in (
      'pending', 'running', 'awaiting_approval',
      'succeeded', 'failed', 'skipped', 'cancelled'
    )),
  depends_on text[] not null default '{}',
  structured_input jsonb not null default '{}'::jsonb
    check (jsonb_typeof(structured_input) = 'object'),
  output jsonb,
  attempts integer not null default 0 check (attempts >= 0),
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  unique (run_id, step_key)
);

create index workflow_tasks_run_idx on public.workflow_tasks (run_id, created_at);
create index workflow_tasks_company_idx on public.workflow_tasks (company_id, status);

create trigger workflow_runs_set_updated_at
  before update on public.workflow_runs
  for each row execute function public.set_updated_at();

create trigger workflow_tasks_set_updated_at
  before update on public.workflow_tasks
  for each row execute function public.set_updated_at();

alter table public.workflow_runs enable row level security;
alter table public.workflow_tasks enable row level security;

grant select, insert, update, delete on public.workflow_runs to authenticated;
grant select, insert, update, delete on public.workflow_tasks to authenticated;

create policy workflow_runs_select_member on public.workflow_runs
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

create policy workflow_runs_insert_member on public.workflow_runs
  for insert to authenticated
  with check (public.is_workspace_member(workspace_id));

create policy workflow_runs_update_member on public.workflow_runs
  for update to authenticated
  using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));

create policy workflow_runs_delete_member on public.workflow_runs
  for delete to authenticated
  using (public.is_workspace_member(workspace_id));

create policy workflow_tasks_select_member on public.workflow_tasks
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

create policy workflow_tasks_insert_member on public.workflow_tasks
  for insert to authenticated
  with check (public.is_workspace_member(workspace_id));

create policy workflow_tasks_update_member on public.workflow_tasks
  for update to authenticated
  using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));

create policy workflow_tasks_delete_member on public.workflow_tasks
  for delete to authenticated
  using (public.is_workspace_member(workspace_id));

comment on table public.workflow_runs is
  'Durable marketing workflow runs (Phase 9 orchestrator).';
comment on table public.workflow_tasks is
  'Per-step tasks with inputs/outputs/attempts; specialist_id null for internal synthesis/memory/approval steps.';
comment on column public.workflow_runs.idempotency_key is
  'Client-supplied dedupe key, unique per company.';
