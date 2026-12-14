-- Phase 4: Social content library.
--
-- approved_content holds the current state of each LinkedIn/X item;
-- content_versions is the auditable snapshot history (one row per mutation,
-- including status transitions, so approvals are reconstructable).
-- audit_logs (Phase 2) records who performed each transition.
--
-- Nothing is published from these tables: `approved` means a human
-- explicitly approved the content, not that it was posted anywhere.

create table public.approved_content (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  platform text not null check (platform in ('linkedin', 'x')),
  body text not null check (char_length(body) between 1 and 10000),
  content_type text not null default 'post'
    check (content_type in ('post', 'thread', 'article', 'comment', 'reply')),
  status text not null default 'draft'
    check (status in ('draft', 'pending_approval', 'approved', 'archived')),
  approved_at timestamptz,
  approved_by uuid references auth.users (id) on delete set null,
  source_conversation_id text
    check (source_conversation_id is null or char_length(source_conversation_id) <= 200),
  campaign_reference text
    check (campaign_reference is null or char_length(campaign_reference) <= 200),
  current_version integer not null default 1 check (current_version >= 1),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint approved_content_approval_consistency check (
    -- Approval stamps are set together, and `approved` always carries them.
    (approved_at is null) = (approved_by is null)
    and (status <> 'approved' or approved_at is not null)
  )
);

create index approved_content_company_platform_status_idx
  on public.approved_content (company_id, platform, status);

create index approved_content_company_created_idx
  on public.approved_content (company_id, created_at desc);

create index approved_content_workspace_idx
  on public.approved_content (workspace_id);

create table public.content_versions (
  id uuid primary key default gen_random_uuid(),
  content_id uuid not null references public.approved_content (id) on delete cascade,
  -- Denormalized tenancy keys so RLS never has to join through content rows.
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  version_number integer not null check (version_number >= 1),
  body text not null check (char_length(body) between 1 and 10000),
  content_type text not null check (content_type in ('post', 'thread', 'article', 'comment', 'reply')),
  platform text not null check (platform in ('linkedin', 'x')),
  status text not null check (status in ('draft', 'pending_approval', 'approved', 'archived')),
  change_note text check (change_note is null or char_length(change_note) <= 500),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (content_id, version_number)
);

create index content_versions_content_idx
  on public.content_versions (content_id, version_number);

create trigger approved_content_set_updated_at
  before update on public.approved_content
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security (membership-derived, same model as Phase 2)
-- ---------------------------------------------------------------------------

alter table public.approved_content enable row level security;
alter table public.content_versions enable row level security;

grant select, insert, update, delete on public.approved_content to authenticated;
grant select, insert, update, delete on public.content_versions to authenticated;

create policy approved_content_select_member on public.approved_content
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

create policy approved_content_insert_member on public.approved_content
  for insert to authenticated
  with check (public.is_workspace_member(workspace_id));

create policy approved_content_update_member on public.approved_content
  for update to authenticated
  using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));

create policy approved_content_delete_member on public.approved_content
  for delete to authenticated
  using (public.is_workspace_member(workspace_id));

create policy content_versions_select_member on public.content_versions
  for select to authenticated
  using (public.is_workspace_member(workspace_id));

create policy content_versions_insert_member on public.content_versions
  for insert to authenticated
  with check (public.is_workspace_member(workspace_id));

create policy content_versions_update_member on public.content_versions
  for update to authenticated
  using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));

create policy content_versions_delete_member on public.content_versions
  for delete to authenticated
  using (public.is_workspace_member(workspace_id));

comment on table public.approved_content is
  'LinkedIn/X content library. approved_at/approved_by are set only by an explicit approval action.';
comment on column public.approved_content.source_conversation_id is
  'Originating Claude conversation identifier when available (MCP provenance).';
comment on column public.approved_content.campaign_reference is
  'Free-text campaign/project reference until projects exist as tables.';
comment on table public.content_versions is
  'Append-only snapshot per mutation, including status transitions (approval history).';
