# ADR 0008: Structured Company Memory with Approval and Supersession

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

Claude needs durable company knowledge across conversations, but a
transcript dump would mix facts, guesses, and stale statements. Memory
must carry provenance (source, reference, date), confidence, and approval
state; must distinguish verified facts from hypotheses; must handle facts
changing over time; and must be retrievable selectively (relevant subsets,
not whole history) via structured queries — without a mandatory embedding
provider.

## Decision

1. **Typed, approval-gated entries.** `company_memory` gains
   `memory_type` (12 categories), `content`, `source`/`source_reference`,
   `confidence`, `approval_status` (`unverified | user_approved |
verified | rejected`), `last_accessed_at`, `expiration_at`,
   `archived_at`, and supersession links. RLS stays membership-derived.
2. **Ingestion is explicit.** Entries are created only via
   `MemoryService.saveCompanyMemory` (MCP explicit save, dashboard,
   research/workflow producers) or the approved-content hook
   (`ingestApprovedContent`, deduped per content version). Conversation
   text is never auto-promoted to knowledge. Saves default to
   `unverified`; `verified` requires owner/admin.
3. **Supersession over overwrites.** `supersedeCompanyMemory` creates the
   replacement and marks the old entry `superseded_by` (+archived), so
   history stays auditable while default retrieval returns only current
   facts. Expiry and archival provide the other outdated paths.
4. **Indexed SQL retrieval without speculative pgvector.** `searchCompanyMemory`
   filters by keyword across `title`, `content`, `source`, and `source_reference`,
   `memory_type`, and `approval_status` with outdated exclusion by default;
   `getRelevantBrandContext` pushes `memory_type` + `approval_status` + `limit 10`
   into SQL via partial indexes (`20261214120000_company_memory_reliability.sql`)
   instead of loading records into application memory. Semantic embeddings /
   pgvector are explicitly deferred because curated company memory has small
   cardinality and no configured external embedding provider exists; keyword and
   metadata filtering remains the deterministic primary and fallback path.
5. **Auditability and ingestion visibility.** Every memory mutation (`saved`,
   `updated`, `approved`, `verified`, `rejected`, `archived`, `superseded`) and
   approved-content ingestion attempt (`ingested`, `ingestion_failed`) is recorded
   in `audit_logs` and structured logs, backed by a unique partial index on
   `(company_id, source_reference)` for idempotent ingestion retries.
6. **Provenance travels with the entry.** MCP tools and dashboard always
   surface source, confidence, approval status, and dates; server
   instructions forbid presenting unverified entries as facts.

## Consequences

- Claude can write in-brand and stay consistent across sessions without
  re-asking the user, while hypotheses remain visibly labelled.
- Changing facts are history-preserving: audits can reconstruct what was
  believed when, and outdated entries never silently pollute retrieval.
- The cost is write discipline: producers must supply type/source/
  confidence, and useful memories require an explicit save act — by
  design, per the phase brief.
