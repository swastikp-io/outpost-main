# Deployment (Staging & Production on Render + Supabase)

Deployment topology (see `render.yaml`):

| Service          | Type          | Runtime   | Purpose                                                                                     |
| ---------------- | ------------- | --------- | ------------------------------------------------------------------------------------------- |
| `outpost-api`    | web (starter) | Node 22   | HTTP API, onboarding/content/memory/workflows/suggestions/analytics, OAuth AS, MCP endpoint |
| `outpost-agents` | private       | Python    | Nine deterministic specialists (internal network only)                                      |
| `outpost-web`    | static        | —         | React dashboard (`apps/web/dist`, SPA rewrite to `/index.html`)                             |
| Supabase         | hosted        | PG + Auth | Database, Auth, RLS enforcement                                                             |

There is **no landing service in the blueprint** and **no separate worker
service**: workflow execution and rate limiting run in-process in
`outpost-api` (single-instance assumptions are documented wherever they
apply). The landing page (`apps/landing`) is a separate static deploy if you
choose to publish it; its sign-up/log-in calls-to-action link to the
dashboard (`VITE_DASHBOARD_URL` + `/register` and `/login`) and the landing
site itself collects no email addresses.

## 0. Git Readiness & Staging/Production Isolation

- **Initial commit prerequisite:** Render Blueprint deploys pull from git.
  Verify `git status` shows no `.env` or secret files before creating an
  initial commit (only when explicitly authorized by the project owner), and
  never force-push or overwrite remote history.
- **Strict environment separation:** Staging and production MUST run as
  **separate Render Blueprint instances** wired to **separate Supabase
  projects**. Never reuse production credentials, database URLs, JWT secrets,
  or `AGENTS_INTERNAL_TOKEN` values in staging.
- **Parity on staging:** Staging runs with `NODE_ENV=production` and
  `AGENTS_ENV=production` so HTTPS, secret presence, non-localhost
  `AGENTS_SERVICE_URL`, and strict Vite build checks (`build:deploy`) all
  enforce production invariants.

## 1. Pre-deployment checklist (Supabase Staging & Render)

1. **Dedicated Supabase project**: create a fresh Supabase project for the
   target environment (staging first; never point staging at production).
2. **Apply all migrations BEFORE exposing services**: link with
   `pnpx supabase link --project-ref <project-ref>` and push all migrations in
   `supabase/migrations/` via `pnpx supabase db push` (see
   `docs/supabase-setup.md` §§3–6). Ensure the Phase 1 security migrations
   (`20261211210000_harden_rls_and_roles.sql` and
   `20261211213000_harden_public_functions.sql`) are applied before any API or
   web app points at the database.
3. **Verify RLS & Security Advisors**: run rolled-back role checks (confirming
   `viewer`/`member` cannot self-promote or bypass approval/verify gates and
   `anon` has zero table access) and inspect Supabase Security Advisors for 0
   warnings/criticals.
4. **Configure Supabase Auth URLs**: in Authentication → URL Configuration,
   set Site URL to `https://<web-origin>` and add
   `https://<web-origin>/auth/callback` and
   `https://<web-origin>/auth/reset-password` to Redirect URLs.
5. **Email confirmation & SMTP**: verify email confirmations are enabled in
   Supabase Auth, and configure custom SMTP credentials if testing multi-user
   or beyond Supabase's built-in low-rate email sender.
6. **Backups / PITR**: enable Point-in-Time Recovery (PITR) / automated
   backups in Supabase Dashboard → Database → Backups before inviting real
   testers.
7. **Environment variables**: fill every `sync: false` variable in Render from
   `docs/ENVIRONMENT_VARIABLES.md`. With `NODE_ENV=production`, the API refuses
   to start if any Supabase secret, `AGENTS_INTERNAL_TOKEN`, or
   `AGENTS_SERVICE_URL` is missing/localhost, or if
   `MCP_OAUTH_ISSUER`/`API_PUBLIC_URL`/`WEB_ORIGIN` are non-HTTPS or localhost.
   The static web build runs `pnpm --filter @outpost/web build:deploy`, which
   fails immediately if `VITE_API_BASE_URL`, `VITE_SUPABASE_URL`, or
   `VITE_SUPABASE_ANON_KEY` are missing/invalid or if a secret key leaks.
8. **Domain order matters**: deploy the API + agents services first (get the
   API URL), set `API_PUBLIC_URL` and `MCP_OAUTH_ISSUER` to that exact HTTPS
   origin (matching origin, no path), deploy `outpost-web` with the API +
   staging Supabase public values, then set `WEB_ORIGIN` on `outpost-api` and
   redeploy `outpost-api`.

## 2. Render blueprint

`render.yaml` defines all three services in `oregon` (`outpost-agents`
private service must share `outpost-api`'s region). Secrets use `sync: false`
(prompted per Render Blueprint instance) or `generateValue`/`fromService`
references — nothing secret is committed. Build commands enable corepack
(pnpm 11) and install with `--frozen-lockfile`. `outpost-api` binds Render's
`$PORT` (`@outpost/config` maps `PORT` → `API_PORT` when `API_PORT` is unset)
and normalizes `AGENTS_SERVICE_URL` from `fromService.property: hostport`
(`host:port` → `http://host:port`, rejecting missing/localhost values in
production). `outpost-agents` binds `$PORT` via uvicorn. `outpost-web` sets
`OUTPOST_STRICT_WEB_ENV=true` and runs `build:deploy` so missing public
configuration fails the build instead of deploying an unconfigured dashboard.
Health checks: `/healthz` on both backend services; graceful shutdown is
enabled on `outpost-api`.

## 3. Post-deploy verification

1. `GET https://<api>/healthz` → 200. `GET /readyz` returns 200 only when
   configuration is complete and authenticated Supabase and agents probes pass;
   it returns 503 otherwise. Keep Render's liveness health check on `/healthz`
   so a transient dependency outage does not create a restart loop.
2. `GET https://<api>/.well-known/oauth-protected-resource` and
   `/.well-known/oauth-authorization-server` return your issuer/endpoints.
3. Open the web app, register a test user, complete onboarding.
4. Add the Claude custom connector (see `docs/CLAUDE_INTEGRATION.md` §7
   checklist — this is the Phase 6 acceptance gate).
5. Run one workflow via MCP or the dashboard path you ship first, and
   confirm rows appear in Supabase (`workflow_runs`, `workflow_tasks`).

## 4. Migration, backup, restore, and rollback runbook

- **Forward-only policy:** applied migrations are immutable. Before each release,
  take a logical backup with `supabase db dump --linked --file pre-release.sql`,
  verify it with `pg_restore --list pre-release.sql`, then run `supabase db push`
  against staging. Run the verification suite and capture the release ID before
  production approval.
- **Restore rehearsal (staging only):** create an isolated scratch Supabase
  project, restore an approved backup using the provider's documented restore
  flow or `pg_restore`, apply no new migrations, then verify schema, RLS, Auth
  settings, and a representative workflow. Record operator, source backup,
  target project, duration, and result in the release ticket. Never restore into
  production without explicit incident authorization.
- **Database rollback:** use a new forward corrective migration, or restore into
  a new project and cut over only under an approved incident plan. Never edit an
  applied migration, run `db reset`, or overwrite production in place.

## 5. App rollback

- **App rollback**: Render → service → Deploys → rollback to the previous
  deploy (previous artifact). Config/env changes roll back separately —
  re-check `docs/ENVIRONMENT_VARIABLES.md` after any env rollback.
- **Database rollback**: migrations are additive by design (see
  `docs/supabase-setup.md` §5). Rolling back a migration means applying a
  **new** forward migration that reverses it — never edit applied
  migrations, never `db reset` a hosted project.
- **Backup**: enable Supabase PITR/backups on the project before first
  production migration; verify a restore on a staging project once.

## 6. Performance notes (measured locally, 2026-12-11)

- API `/healthz` (in-process Hono, warm): p50 ≈ 21 ms over the wire from
  PowerShell (server-side duration 0–2 ms); first-hit cold start ~1.6 s
  for the initial request. These are local-machine numbers — treat them
  as a sanity baseline, not a production SLO.
- Specialist execution is in-process Python (sub-second for the test
  fixtures); network hop API↔agents is same-region private networking.
- The web bundle must be measured in CI (`pnpm --filter @outpost/web build`) and
  reviewed on every release. Route-level splitting remains a required follow-up
  before accepting a material bundle regression; preserve accessible loading and
  error states when adding it.
- Query patterns are index-backed (see `docs/SECURITY.md` §performance
  index audit): membership lookups, per-company content/memory/
  suggestion/metric/workflow listings all hit company-scoped indexes.

## 7. Monitoring and what deployment config cannot verify alone

Configure Render log alerts/error reporting before production for 5xx rate and
latency, `oauth.*` failures, `mcp.unauthorized`, `mcp.rate_limited`,
`readiness.*`, `workflow.*_failed`, and Python `http.request` 5xx events.
Add an external uptime check for `/healthz` and an authenticated synthetic check
for `/readyz`; alert separately on Supabase availability. Retain request IDs in
the alert payload to correlate API and workflow logs. The current limiters are
process-local; keep one API instance or enforce equivalent shared limits at a
gateway before scaling out.

## 8. What is NOT verified by deployment config alone

- Live Claude Desktop OAuth + tool use (manual checklist — see
  `docs/CLAUDE_INTEGRATION.md` §7).
- Supabase Auth email deliverability (configure SMTP in Supabase if you
  outgrow the built-in sender limits).
- Custom domains/TLS termination beyond Render's defaults.
