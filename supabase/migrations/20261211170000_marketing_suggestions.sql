-- Phase 10: Personalized marketing suggestions.
--
-- Suggestions are generated deterministically from the company's own
-- profile/context/memory/approved content/workflow history. A dedupe key
-- (rule + key facts) prevents repetitive regeneration; dismissed and
-- completed rows are preserved forever so refreshes never resurrect them.
-- Superseded rows keep the previous generation auditable after the
-- company context changes.

create table public.suggestions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  description text not null check (char_length(description) between 1 and 1000),
  suggested_prompt text not null check (char_length(suggested_prompt) between 1 and 2000),
  category text not null check (category in (
    'market_intelligence', 'customer_psychology', 'positioning',
    'technical_storytelling', 'content', 'gtm', 'growth', 'b2b_sales',
    'community', 'marketing_analytics'
  )),
  rationale text not null check (char_length(rationale) between 1 and 1000),
  priority integer not null check (priority between 1 and 100),
  status text not null default 'active'
    check (status in ('active', 'dismissed', 'completed', 'superseded')),
  dedupe_key text not null check (char_length(dedupe_key) between 1 and 128),
  context_signature text not null check (char_length(context_signature) between 1 and 128),
  evidence jsonb not null default '[]'::jsonb check (jsonb_typeof(evidence) = 'array'),
  related_project_id uuid,
  related_workflow_id uuid references public.workflow_runs (id) on delete set null,
  generated_at timestamptz not null default now(),
  dismissed_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One active suggestion per dedupe key per company.
create unique index suggestions_active_dedupe_uidx
  on public.suggestions (company_id, dedupe_key)
  where status = 'active';

create index suggestions_company_status_priority_idx
  on public.suggestions (company_id, status, priority desc, generated_at desc);

create index suggestions_company_created_idx
  on public.suggestions (company_id, created_at desc);

create trigger suggestions_set_updated_at
  before update on public.suggestions
  for each row execute function public.set_updated_at();

alter table public.suggestions enable row level security;

grant select, insert, update, delete on public.suggestions to authenticated;

create policy suggestions_select_member on public.suggestions
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

create policy suggestions_insert_member on public.suggestions
  for insert to authenticated
  with check (public.is_workspace_member(workspace_id));

create policy suggestions_update_member on public.suggestions
  for update to authenticated
  using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));

create policy suggestions_delete_member on public.suggestions
  for delete to authenticated
  using (public.is_workspace_member(workspace_id));

comment on table public.suggestions is
  'Deterministic personalized marketing suggestions driven by company context. Dismissed/completed rows are never regenerated.';
comment on column public.suggestions.dedupe_key is
  'Stable rule+facts hash preventing repetitive suggestions across refreshes.';
comment on column public.suggestions.context_signature is
  'Hash of the context snapshot used for generation; changes supersede the previous active set.';
comment on column public.suggestions.evidence is
  'Human-readable evidence labels from the company''s own records (no IDs/secrets).';
