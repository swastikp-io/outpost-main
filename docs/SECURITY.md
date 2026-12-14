# Security

## 1. Threat model in one paragraph

Multi-tenant SaaS data (company strategy, positioning, approved content,
metrics) accessed by (a) browser users via Supabase Auth sessions,
(b) Claude Desktop via Outpost OAuth tokens, and (c) internal service
calls (API ↔ Python agents). The assets that must never leak: Supabase
service-role key, JWT secret, OAuth client secrets/tokens, and any other
tenant's rows. Everything below exists to keep those boundaries.

## 2. Tenancy & RLS

- Every tenant and internal table (22 tables across all migrations) has RLS
  enabled, and all `public` / `anon` table privileges are revoked.
- Role-aware authorization runs through helpers in the non-exposed
  `private` schema (`private.is_workspace_role(workspace_id, roles[])`,
  `private.is_company_role(company_id, roles[])`): `SECURITY DEFINER`
  with `set search_path = ''`, fully qualified references,
  `(select auth.uid())` binding, non-recursive `workspace_members` lookup,
  and execution revoked from `PUBLIC` and `anon` (legacy
  `public.is_workspace_member` and `public.is_company_member` also have
  `EXECUTE` revoked from `PUBLIC`, `anon`, and `authenticated`, and
  `public.set_updated_at()` pins `search_path = ''`).
- Four-tier workspace role matrix enforced by PostgreSQL RLS and triggers:
  - `viewer`: `SELECT` only across workspace-owned business tables.
  - `member`: `SELECT` + ordinary writes (`company_context`, draft/pending
    `approved_content`, non-verified `company_memory`, `suggestions` status
    updates, `marketing_projects`, `marketing_experiments`,
    `experiment_variants`, `marketing_metrics`, `channel_performance`).
    Cannot approve content, verify memory, create/delete companies, or
    delete records.
  - `admin`: `SELECT` + ordinary writes + approve content + verify
    memory + authorized management (company creation and deleting content,
    memory, suggestions, and mutable analytics records). Cannot delete
    `companies` or rename `workspaces`.
  - `owner`: Full workspace-scoped authorization, including deleting
    `companies` and updating `workspaces`.
- Direct PostgREST write revocations (`authenticated` restricted to
  `SELECT` or denied entirely; mutations flow exclusively through
  trusted `apps/api` `service_role` operations):
  - `oauth_clients`, `oauth_authorization_codes`, `oauth_tokens`: zero
    grants and zero policies for `anon` and `authenticated`.
  - `workspace_members`: `SELECT` only (`INSERT`/`UPDATE`/`DELETE`
    revoked from `authenticated`, plus a `BEFORE` trigger blocking any
    direct mutation or role self-promotion).
  - `workspaces`: `SELECT` for members, `UPDATE` for `owner` only,
    `INSERT`/`DELETE` revoked.
  - Server-managed & append-only tables (`audit_logs`,
    `content_versions`, `workflow_runs`, `workflow_tasks`,
    `workflow_outcomes`, `experiment_results`, `metric_snapshots`):
    `SELECT` only for workspace members; `INSERT`/`UPDATE`/`DELETE`
    revoked from `authenticated`.
- Sensitive mutation integrity guards:
  - `approved_content`: check constraint + `BEFORE` trigger prevent
    forging `approved_at`/`approved_by` on `draft`/`pending_approval`/new
    `archived` rows, forbid forging another user's `approved_by` or
    backdating `approved_at`, and prevent mutating approved copy while
    keeping `status = 'approved'`.
  - `company_memory`: `verified` entries can only be created, set,
    edited, or deleted by `owner`/`admin`; `supersedes_id`/`superseded_by`
    must belong to the same tenant.
  - Cross-tenant `workspace_id`/`company_id` reassignments and foreign
    `company_id`/`project_id`/`experiment_id`/`related_workflow_id`
    links are rejected at the database layer.
- The API nevertheless never trusts client-supplied workspace/company
  IDs: every service resolves tenancy from `workspace_members` by
  authenticated user and scopes queries by it (defence in depth).
- Cross-tenant IDs are indistinguishable from missing records (`404`),
  tested explicitly at service, HTTP, and MCP layers for content,
  memory, workflows, suggestions, and analytics, and enforced via RLS in
  PostgreSQL.

## 3. Authentication & authorization

- **Browser/API**: Supabase Auth JWTs verified via Supabase Auth
  (`auth.getUser`); per-route role checks (viewer read-only; member
  writes; owner/admin approve/verify).
- **MCP/OAuth 2.1**: Outpost's own authorization server — PKCE S256 only,
  exact redirect-URI matching (required at both authorize and exchange, and
  validated on consent denial), atomic single-use 10-minute codes (consumed
  before PKCE verification so failed attempts cannot retry), opaque
  SHA-256-hashed tokens (1h access / 30d rotating refresh, family
  revocation on reuse), authenticated + ownership-checked revocation,
  audience binding to the canonical issuer, per-tool scopes. Supabase
  tokens are rejected at `/mcp`; Claude never sees Supabase credentials.
- **Internal agents API**: shared internal token header
  (`X-Outpost-Internal-Token`), required in production; Python service
  is a Render private service (no public ingress).
- **CSRF**: no cookie-based auth exists on the API (Bearer headers only),
  so classic CSRF does not apply; the OAuth approve endpoint likewise
  requires an Authorization header, not a cookie.

## 4. Hardening in place

- **CORS**: single exact origin (`WEB_ORIGIN`), `Authorization`/
  `Content-Type`/`X-Request-Id` allow-listed; no credentialed wildcard.
- **Rate limiting**: global per-IP 300/min on `/api`, `/oauth`, `/mcp`,
  `/.well-known`; stricter 30/min on OAuth register/client-info/authorize/token/revoke;
  120/min per principal (`userId:clientId`) on `/mcp` (instantiated once and
  shared across requests in `apps/api/src/index.ts` and `registerMcpRoutes`).
  In-memory per instance only (no distributed enforcement) — front with
  gateway limits when scaling out.
- **Body limits**: 256 KiB global cap (413), enforced by counting the actual
  request stream as well as rejecting oversized `Content-Length` values, so
  chunked requests cannot bypass it. Stricter per-route caps apply on
  onboarding (32 KiB) and content (64 KiB).
- **Security headers**: `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` on API
  responses; `Cache-Control: no-store` on token endpoints.
- **Input validation**: shared Zod schemas at every HTTP/MCP boundary
  and again inside services; Python inputs are Pydantic-validated.
- **File uploads**: none implemented — no upload surface exists.
- **Secrets**: service-role key and JWT secret exist only in
  `apps/api` runtime env (never in web/landing bundles — verified by
  grep audit); structured logs redact token/secret/password keys.
- **Dependencies**: `pnpm audit` is clean for prod **and** dev
  (2026-12-11, after zod ^4.6.6, @hono/node-server ^2.1.3 + override,
  vitest ^4.1.12 upgrades). Re-run `pnpm audit` in CI.

## 5. Audit logging

`audit_logs` records content lifecycle transitions and workflow
outcomes; OAuth/MCP security events (`oauth.*`, `mcp.unauthorized`,
`mcp.rate_limited`, `mcp.invalid_host/origin`) and workflow/task
transitions are emitted as structured JSON logs with request IDs.
Content versions and experiment results are append-only histories.

## 6. Performance/index audit (Phase 12)

All hot query patterns are index-backed: membership by user, companies
by workspace (+ unique lower-name), content by company/platform/status
and created_at, memory by company/type/status, suggestions by
company/status/priority, workflows by company/created and tasks by
run, metrics by company/key/period, OAuth token hashes (unique),
codes by expiry. Remaining known cost centers documented in
`docs/DEPLOYMENT.md` §5 (single-chunk web bundle, in-process rate
limits/execution).

## 7. Residual risks & accepted trade-offs

- In-memory rate limiting is per-instance; multi-instance deployments
  need edge/gateway limiting to make limits global.
- Sequential multi-table writes (content/memory/workflow rows) are not
  transactional across PostgREST calls; failures can leave an audit gap
  but never a wrong approval state.
- PostgreSQL RLS policies, role matrices, triggers, and grants are
  verified locally against a disposable PostgreSQL instance (`PGlite` in
  `apps/api/src/rls.test.ts`) executing all migrations and against the
  live Supabase PostgreSQL 17 project (`nibnzbhkiwdnedvirqnv`) via
  rolled-back SQL verification and Supabase Security Advisors; hosted
  HTTP PostgREST/GoTrue/browser smoke checks remain in
  `docs/DEPLOYMENT.md` §3.
