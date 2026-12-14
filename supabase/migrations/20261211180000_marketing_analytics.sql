-- Phase 11: Marketing analytics and business intelligence.
--
-- Projects, experiments (+variants/results), metric records with explicit
-- provenance (source, calculation method, completeness, data kind),
-- generated metric snapshots, per-channel performance, and workflow
-- outcomes. Nothing is estimated silently: estimated values must say so.

create table public.marketing_projects (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  objective text not null check (char_length(btrim(objective)) between 1 and 1000),
  target_audience text check (target_audience is null or char_length(target_audience) <= 500),
  channels text[] not null default '{}' check (coalesce(array_length(channels, 1), 0) <= 20),
  start_date date,
  end_date date,
  owner_id uuid references auth.users (id) on delete set null,
  status text not null default 'planned'
    check (status in ('planned', 'active', 'paused', 'completed', 'cancelled')),
  expected_outcome text check (expected_outcome is null or char_length(expected_outcome) <= 1000),
  actual_outcome text check (actual_outcome is null or char_length(actual_outcome) <= 1000),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint marketing_projects_dates_check
    check (end_date is null or start_date is null or end_date >= start_date)
);

create index marketing_projects_company_status_idx
  on public.marketing_projects (company_id, status);

create table public.marketing_experiments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  project_id uuid references public.marketing_projects (id) on delete set null,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  hypothesis text not null check (char_length(btrim(hypothesis)) between 1 and 2000),
  description text check (description is null or char_length(description) <= 2000),
  target_segment text check (target_segment is null or char_length(target_segment) <= 500),
  channel text check (channel is null or char_length(channel) <= 80),
  primary_metric text not null check (char_length(btrim(primary_metric)) between 1 and 80),
  secondary_metrics text[] not null default '{}'
    check (coalesce(array_length(secondary_metrics, 1), 0) <= 10),
  success_criteria text check (success_criteria is null or char_length(success_criteria) <= 1000),
  status text not null default 'planned'
    check (status in ('planned', 'running', 'paused', 'completed', 'cancelled')),
  start_date date,
  end_date date,
  conclusion text check (conclusion is null or char_length(conclusion) <= 1000),
  next_action text check (next_action is null or char_length(next_action) <= 1000),
  priority_score numeric check (priority_score is null or priority_score >= 0),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint marketing_experiments_dates_check
    check (end_date is null or start_date is null or end_date >= start_date)
);

create index marketing_experiments_company_status_idx
  on public.marketing_experiments (company_id, status);

create index marketing_experiments_project_idx
  on public.marketing_experiments (project_id);

create table public.experiment_variants (
  id uuid primary key default gen_random_uuid(),
  experiment_id uuid not null references public.marketing_experiments (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  description text check (description is null or char_length(description) <= 500),
  visitors integer not null default 0 check (visitors >= 0),
  conversions integer not null default 0 check (conversions >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (experiment_id, name)
);

create table public.experiment_results (
  id uuid primary key default gen_random_uuid(),
  experiment_id uuid not null references public.marketing_experiments (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  control_rate numeric,
  variant_rate numeric,
  absolute_lift numeric,
  relative_lift numeric,
  p_value numeric,
  significant boolean not null default false,
  sample_size integer not null check (sample_size >= 0),
  method text not null default 'two-proportion z-test (normal approximation)',
  recorded_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index experiment_results_experiment_idx
  on public.experiment_results (experiment_id, created_at desc);

create table public.marketing_metrics (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  project_id uuid references public.marketing_projects (id) on delete set null,
  experiment_id uuid references public.marketing_experiments (id) on delete set null,
  metric_key text not null check (metric_key in (
    'visitors', 'leads', 'qualified_leads', 'cac', 'channel_acquisition_cost',
    'lead_to_customer_conversion', 'landing_page_conversion', 'funnel_conversion',
    'sales_conversion', 'mrr', 'arr', 'revenue_per_customer', 'ltv',
    'revenue_attribution', 'customer_retention', 'churn_rate', 'expansion_revenue',
    'cohort_retention_rate', 'posts_published', 'impressions', 'engagement_rate',
    'click_through_rate', 'content_assisted_conversions'
  )),
  value numeric not null,
  unit text not null check (char_length(btrim(unit)) between 1 and 40),
  period_start date not null,
  period_end date not null,
  source text not null check (char_length(btrim(source)) between 1 and 200),
  source_reference text check (source_reference is null or char_length(source_reference) <= 500),
  calculation_method text not null check (char_length(btrim(calculation_method)) between 1 and 500),
  data_kind text not null check (data_kind in ('actual', 'estimated', 'manual_entry')),
  completeness text not null default 'complete'
    check (completeness in ('complete', 'partial')),
  recorded_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint marketing_metrics_period_check check (period_end >= period_start)
);

create index marketing_metrics_company_key_period_idx
  on public.marketing_metrics (company_id, metric_key, period_start desc);

create table public.metric_snapshots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  period_start date not null,
  period_end date not null,
  metrics jsonb not null check (jsonb_typeof(metrics) = 'object'),
  generated_by text not null default 'system'
    check (generated_by in ('system', 'specialist', 'manual')),
  created_at timestamptz not null default now(),
  constraint metric_snapshots_period_check check (period_end >= period_start)
);

create index metric_snapshots_company_idx
  on public.metric_snapshots (company_id, created_at desc);

create table public.channel_performance (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  channel text not null check (char_length(btrim(channel)) between 1 and 80),
  period_start date not null,
  period_end date not null,
  spend numeric check (spend is null or spend >= 0),
  impressions integer check (impressions is null or impressions >= 0),
  clicks integer check (clicks is null or clicks >= 0),
  conversions integer check (conversions is null or conversions >= 0),
  revenue numeric check (revenue is null or revenue >= 0),
  source text not null check (char_length(btrim(source)) between 1 and 200),
  data_kind text not null check (data_kind in ('actual', 'estimated', 'manual_entry')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint channel_performance_period_check check (period_end >= period_start)
);

create unique index channel_performance_company_channel_period_uidx
  on public.channel_performance (company_id, channel, period_start, period_end);

create table public.workflow_outcomes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  workflow_run_id uuid references public.workflow_runs (id) on delete set null,
  workflow_task_id uuid references public.workflow_tasks (id) on delete set null,
  outcome_type text not null check (char_length(btrim(outcome_type)) between 1 and 80),
  summary text not null check (char_length(btrim(summary)) between 1 and 1000),
  metrics jsonb not null default '{}'::jsonb check (jsonb_typeof(metrics) = 'object'),
  recorded_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index workflow_outcomes_company_idx
  on public.workflow_outcomes (company_id, created_at desc);

create trigger marketing_projects_set_updated_at
  before update on public.marketing_projects
  for each row execute function public.set_updated_at();

create trigger marketing_experiments_set_updated_at
  before update on public.marketing_experiments
  for each row execute function public.set_updated_at();

create trigger experiment_variants_set_updated_at
  before update on public.experiment_variants
  for each row execute function public.set_updated_at();

create trigger marketing_metrics_set_updated_at
  before update on public.marketing_metrics
  for each row execute function public.set_updated_at();

create trigger channel_performance_set_updated_at
  before update on public.channel_performance
  for each row execute function public.set_updated_at();

alter table public.marketing_projects enable row level security;
alter table public.marketing_experiments enable row level security;
alter table public.experiment_variants enable row level security;
alter table public.experiment_results enable row level security;
alter table public.marketing_metrics enable row level security;
alter table public.metric_snapshots enable row level security;
alter table public.channel_performance enable row level security;
alter table public.workflow_outcomes enable row level security;

grant select, insert, update, delete on public.marketing_projects to authenticated;
grant select, insert, update, delete on public.marketing_experiments to authenticated;
grant select, insert, update, delete on public.experiment_variants to authenticated;
grant select, insert, update, delete on public.experiment_results to authenticated;
grant select, insert, update, delete on public.marketing_metrics to authenticated;
grant select, insert, update, delete on public.metric_snapshots to authenticated;
grant select, insert, update, delete on public.channel_performance to authenticated;
grant select, insert, update, delete on public.workflow_outcomes to authenticated;

-- Membership-derived policies (same model as Phases 2/4/7/9), generated per table below.
create policy marketing_projects_select_member on public.marketing_projects
  for select to authenticated using (public.is_workspace_member(workspace_id));
create policy marketing_projects_insert_member on public.marketing_projects
  for insert to authenticated with check (public.is_workspace_member(workspace_id));
create policy marketing_projects_update_member on public.marketing_projects
  for update to authenticated using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));
create policy marketing_projects_delete_member on public.marketing_projects
  for delete to authenticated using (public.is_workspace_member(workspace_id));

create policy marketing_experiments_select_member on public.marketing_experiments
  for select to authenticated using (public.is_workspace_member(workspace_id));
create policy marketing_experiments_insert_member on public.marketing_experiments
  for insert to authenticated with check (public.is_workspace_member(workspace_id));
create policy marketing_experiments_update_member on public.marketing_experiments
  for update to authenticated using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));
create policy marketing_experiments_delete_member on public.marketing_experiments
  for delete to authenticated using (public.is_workspace_member(workspace_id));

create policy experiment_variants_select_member on public.experiment_variants
  for select to authenticated using (public.is_workspace_member(workspace_id));
create policy experiment_variants_insert_member on public.experiment_variants
  for insert to authenticated with check (public.is_workspace_member(workspace_id));
create policy experiment_variants_update_member on public.experiment_variants
  for update to authenticated using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));
create policy experiment_variants_delete_member on public.experiment_variants
  for delete to authenticated using (public.is_workspace_member(workspace_id));

create policy experiment_results_select_member on public.experiment_results
  for select to authenticated using (public.is_workspace_member(workspace_id));
create policy experiment_results_insert_member on public.experiment_results
  for insert to authenticated with check (public.is_workspace_member(workspace_id));
create policy experiment_results_update_member on public.experiment_results
  for update to authenticated using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));
create policy experiment_results_delete_member on public.experiment_results
  for delete to authenticated using (public.is_workspace_member(workspace_id));

create policy marketing_metrics_select_member on public.marketing_metrics
  for select to authenticated using (public.is_workspace_member(workspace_id));
create policy marketing_metrics_insert_member on public.marketing_metrics
  for insert to authenticated with check (public.is_workspace_member(workspace_id));
create policy marketing_metrics_update_member on public.marketing_metrics
  for update to authenticated using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));
create policy marketing_metrics_delete_member on public.marketing_metrics
  for delete to authenticated using (public.is_workspace_member(workspace_id));

create policy metric_snapshots_select_member on public.metric_snapshots
  for select to authenticated using (public.is_workspace_member(workspace_id));
create policy metric_snapshots_insert_member on public.metric_snapshots
  for insert to authenticated with check (public.is_workspace_member(workspace_id));
create policy metric_snapshots_update_member on public.metric_snapshots
  for update to authenticated using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));
create policy metric_snapshots_delete_member on public.metric_snapshots
  for delete to authenticated using (public.is_workspace_member(workspace_id));

create policy channel_performance_select_member on public.channel_performance
  for select to authenticated using (public.is_workspace_member(workspace_id));
create policy channel_performance_insert_member on public.channel_performance
  for insert to authenticated with check (public.is_workspace_member(workspace_id));
create policy channel_performance_update_member on public.channel_performance
  for update to authenticated using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));
create policy channel_performance_delete_member on public.channel_performance
  for delete to authenticated using (public.is_workspace_member(workspace_id));

create policy workflow_outcomes_select_member on public.workflow_outcomes
  for select to authenticated using (public.is_workspace_member(workspace_id));
create policy workflow_outcomes_insert_member on public.workflow_outcomes
  for insert to authenticated with check (public.is_workspace_member(workspace_id));
create policy workflow_outcomes_update_member on public.workflow_outcomes
  for update to authenticated using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));
create policy workflow_outcomes_delete_member on public.workflow_outcomes
  for delete to authenticated using (public.is_workspace_member(workspace_id));

comment on table public.marketing_metrics is
  'Observed metric values with source, calculation method, completeness, and data_kind (actual|estimated|manual_entry).';
comment on column public.marketing_metrics.data_kind is
  'estimated values must be labelled as such; never present estimates as measured actuals.';
comment on table public.experiment_results is
  'Append-only computed evaluation per recorded results submission.';
