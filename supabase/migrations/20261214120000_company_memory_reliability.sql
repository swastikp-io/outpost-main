-- Phase: Company Memory Reliability
--
-- Adds targeted indexes for active memory queries, verified/user-approved brand
-- context retrieval, source search, and DB-enforced idempotency on approved
-- content ingestion. All changes are additive and forward-only.

-- Active non-rejected entries per company sorted newest-first.
create index if not exists company_memory_active_company_idx
  on public.company_memory (company_id, created_at desc)
  where archived_at is null
    and superseded_by is null
    and approval_status <> 'rejected';

-- Direct SQL lookup for brand-voice and positioning decisions (verified or user-approved).
create index if not exists company_memory_active_brand_idx
  on public.company_memory (company_id, created_at desc)
  where archived_at is null
    and superseded_by is null
    and approval_status in ('verified', 'user_approved')
    and memory_type in ('brand_voice', 'positioning_decision');

-- Provenance/source filtering and full-text index across title, content, source, and reference.
create index if not exists company_memory_source_idx
  on public.company_memory (company_id, source)
  where source is not null;

create index if not exists company_memory_search_fts_idx
  on public.company_memory
  using gin (
    to_tsvector(
      'simple',
      coalesce(title, '') || ' ' ||
      coalesce(content, '') || ' ' ||
      coalesce(source, '') || ' ' ||
      coalesce(source_reference, '')
    )
  );

-- Database-level idempotency guarantee for approved-content ingestion retries.
create unique index if not exists company_memory_approved_content_source_uidx
  on public.company_memory (company_id, source_reference)
  where memory_type = 'approved_content' and source_reference is not null;
