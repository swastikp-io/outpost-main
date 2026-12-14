-- Phase 7: Structured company memory system.
--
-- Extends the Phase 5 company_memory table into marketing memory:
-- typed entries with provenance (source + reference), confidence,
-- approval status, access tracking, expiration, and supersession chains
-- for changing facts. Retrieval excludes rejected, archived, superseded,
-- and expired entries by default (enforced in the service layer).

alter table public.company_memory
  add column memory_type text not null default 'company_fact',
  add column content text,
  add column source_reference text
    check (source_reference is null or char_length(source_reference) <= 500),
  add column confidence numeric(3, 2) not null default 0.50
    check (confidence >= 0 and confidence <= 1),
  add column approval_status text not null default 'unverified'
    check (approval_status in ('unverified', 'user_approved', 'verified', 'rejected')),
  add column supersedes_id uuid references public.company_memory (id) on delete set null,
  add column superseded_by uuid references public.company_memory (id) on delete set null,
  add column last_accessed_at timestamptz,
  add column expiration_at timestamptz,
  add column archived_at timestamptz;

-- Backfill from the Phase 5 columns, then converge on `content`.
update public.company_memory
set content = body,
    memory_type = case
      when category in (
        'company_fact', 'product_knowledge', 'icp_insight', 'positioning_decision',
        'brand_voice', 'approved_content', 'customer_insight', 'competitor_intelligence',
        'marketing_decision', 'experiment_finding', 'user_preference', 'campaign_outcome'
      ) then category
      else 'company_fact'
    end;

alter table public.company_memory
  alter column content set not null,
  drop column body,
  drop column category;

alter table public.company_memory
  add constraint company_memory_type_check check (
    memory_type in (
      'company_fact', 'product_knowledge', 'icp_insight', 'positioning_decision',
      'brand_voice', 'approved_content', 'customer_insight', 'competitor_intelligence',
      'marketing_decision', 'experiment_finding', 'user_preference', 'campaign_outcome'
    )
  ),
  add constraint company_memory_content_length_check
    check (char_length(content) between 1 and 10000),
  add constraint company_memory_title_length_check
    check (char_length(btrim(title)) between 1 and 200);

create index company_memory_type_idx
  on public.company_memory (company_id, memory_type);

create index company_memory_approval_idx
  on public.company_memory (company_id, approval_status);

create index company_memory_source_ref_idx
  on public.company_memory (company_id, source_reference);

comment on column public.company_memory.memory_type is
  'Structured memory category (company_fact, product_knowledge, brand_voice, ...).';
comment on column public.company_memory.approval_status is
  'unverified = hypothesis/proposed; user_approved = approved insight; verified = confirmed fact; rejected = dismissed proposal.';
comment on column public.company_memory.superseded_by is
  'Set when a newer entry replaces this one; superseded entries are excluded from default retrieval.';
comment on column public.company_memory.confidence is
  'Creator-asserted confidence 0..1, stored for ranking/transparency, not a guarantee.';
