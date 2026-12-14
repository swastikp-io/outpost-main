# ADR 0004: Company Onboarding Persistence and Authorization

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

Phase 2 adds a five-step company onboarding wizard. The form must support
partial progress and resume, be validated identically on client and server,
never store the whole form as an unstructured JSON blob, and never trust a
client-supplied `company_id`/`workspace_id` (see ADR 0003).

## Decision

1. **Normalized columns, one `attributes` escape hatch.** Step 1 lives on
   `companies` (identity + `onboarding_status`, `current_step`,
   `profile_initialized`, `initialized_at`). Steps 2–5 live on
   `company_context` as typed `text`/`text[]` columns with DB caps.
   `company_context.attributes jsonb` exists only for genuinely flexible
   metadata and is capped (object, ≤ 8 KiB, ≤ 20 keys) by schema and DB check.
2. **Two validation tiers in `@outpost/shared`.** Draft schemas validate
   format but allow missing required fields (partial saves); full schemas
   enforce required fields and are used by the wizard's _Continue_ and by the
   server-side completion gate. Sanitization (trimming, control-character
   stripping, list de-duplication, URL normalization) lives in the shared
   schemas so client and server agree byte-for-byte.
3. **Server-side tenancy resolution.** `apps/api` verifies the Supabase Auth
   JWT, resolves the caller's workspace from `workspace_members`, and scopes
   every read/write to it. The store interface takes only `userId`; no route
   accepts workspace/company identifiers. RLS policies in PostgreSQL mirror
   the same membership rule for direct client access (defence-in-depth).
4. **Provisioning via trigger + fallback.** An `auth.users` insert trigger
   creates a personal workspace and owner membership per user. The API store
   provisions the same pair on first use if missing (pre-trigger users).
5. **Idempotent step 1, gated completion.** Saving step 1 creates the company
   once per workspace (unique `(workspace_id, lower(name))` index backs this)
   and updates it thereafter. Completion re-validates all sections at full
   tier, then atomically marks the profile initialized and writes an audit
   log row.

## Consequences

- Partial progress and refresh-resume work without client-side storage.
- Cross-user isolation is enforced twice (API scoping + RLS) and covered by
  integration tests at the API layer; RLS itself requires a live database to
  exercise (documented manual verification in `docs/onboarding.md`).
- One company per workspace for now; the membership model already supports
  multiple companies per workspace later without schema upheaval.
