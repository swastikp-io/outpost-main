-- Phase 12 / Reliability remediation: durable retry configuration,
-- startup recovery index, and per-run audit lookup support.

alter table public.workflow_runs
  add column if not exists max_attempts_per_task integer not null default 2
  check (max_attempts_per_task between 1 and 5);

create index if not exists workflow_runs_active_status_idx
  on public.workflow_runs (status, updated_at asc)
  where status in ('running');

create index if not exists audit_logs_workflow_run_idx
  on public.audit_logs (company_id, (metadata ->> 'runId'), created_at asc)
  where metadata ? 'runId';
