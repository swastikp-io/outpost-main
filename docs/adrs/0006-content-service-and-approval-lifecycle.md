# ADR 0006: Content Service Boundary and Approval Lifecycle

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

Phase 4 stores LinkedIn/X content generated through Claude Desktop. The
content must be approval-gated (explicit human approval before anything is
"approved", per CLAUDE.md), auditable (version snapshots + audit log), and
reusable unchanged by the future MCP server (Phase 5). No publishing happens
in this phase.

## Decision

1. **Service over port.** All rules live in `ContentService`
   (`apps/api/src/content/service.ts`) behind a `ContentRepository` port.
   HTTP routes are thin adapters (auth, body parsing, error mapping);
   Supabase is one repository implementation. MCP tools in Phase 5 will
   call the same methods with an authenticated `userId`.
2. **Lifecycle with teeth.** `draft → pending_approval → approved`, plus
   `archived` (terminal). Create always lands in draft (approval fields in
   input are ignored). Approve requires owner/admin and stamps
   `approved_at`/`approved_by`. Editing body/type of a pending or approved
   item returns it to draft and clears the stamps, so `approved` always
   describes explicitly approved text. Invalid transitions are `409`s.
3. **Auditable history.** Every mutation persists a `content_versions`
   snapshot (including transitions like "Approved") and an `audit_logs`
   row. The dashboard's version-history view reads these directly.
4. **Fail-closed tenancy.** Tenancy and role are resolved from
   `workspace_members`/`companies` per call; foreign content ids are
   indistinguishable from missing ones (`404`). Viewers are read-only;
   members write; only owner/admin approve.
5. **Updatable inputs carry present keys.** `updateContent` receives the
   caller's present keys so an explicitly cleared optional reference
   (`""`) clears server-side, while the shared schema alone (post-sanitize)
   cannot distinguish "clear" from "absent". The service also enforces
   non-empty updates.
6. **Indefinite archive retention.** Archived content is terminal and read-only
   while retaining full `content_versions`, `audit_logs`, and prior approval
   stamps indefinitely. No destructive delete/purge API or MCP tool is exposed
   unless a separate time-based retention policy is explicitly introduced.

## Consequences

- MCP readiness costs one indirection (repository port) and pays it back:
  Phase 5 needs no service refactor, only tool schemas + auth scopes
  (`content:propose` / `content:approve` already exist in
  `@outpost/shared`).
- Editing approved content is deliberately destructive to its approval —
  users re-submit and re-approve. This is the safe failure mode for a
  library whose whole value is "this exact text was approved".
- Sequential Supabase writes (item → version → audit) are not atomic; the
  failure window can drop a version/audit row but cannot fabricate an
  approval.
