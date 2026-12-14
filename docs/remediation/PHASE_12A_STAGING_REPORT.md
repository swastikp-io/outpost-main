# Phase 12A — Secure Staging Foundation Report

Status: **Prepared locally (hosted provisioning and initial git commit await explicit founder authorization)**

---

## A. Git Readiness & Secret Hygiene

| Check                           | Observed State                                                                                                                                                                                                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Current branch & commit history | Branch `master` with **0 commits** (unborn `HEAD`); no git remotes configured                                                                                                                                                                    |
| Local `.env` protection         | `.gitignore` ignores `.env` (line 19), `.env.*` (line 20), `node_modules/`, `dist/`, `.venv/`, and explicitly tracks `!.env.example` (line 21); `git check-ignore -v .env .env.example` confirms `.env` is ignored and `.env.example` is allowed |
| Secret handling                 | Local `.env` contents were never read or printed; `.env.example` contains placeholder values only                                                                                                                                                |
| Commit posture                  | No commit created and no remote pushed; initial commit awaits explicit user authorization                                                                                                                                                        |

---

## B. Render Blueprint & Build/Runtime Guardrails

Reviewed and validated [render.yaml](../../render.yaml) (parsed with PyYAML `yaml.safe_load` and asserted in [apps/api/src/app.test.ts](../../apps/api/src/app.test.ts)):

| Service          | Type & Runtime              | Root          | Build Command                                                                                                                                                                | Start / Publish                                               | Health Check |
| ---------------- | --------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------ |
| `outpost-api`    | `web` (`node`, Node `22`)   | `.`           | `corepack enable && pnpm install --frozen-lockfile && pnpm --filter @outpost/shared build && pnpm --filter @outpost/config build && pnpm --filter @outpost/api build`        | `node apps/api/dist/index.js`                                 | `/healthz`   |
| `outpost-agents` | `pserv` (`python`)          | `apps/agents` | `pip install --upgrade pip && pip install .`                                                                                                                                 | `uvicorn outpost_agents.main:app --host 0.0.0.0 --port $PORT` | `/healthz`   |
| `outpost-web`    | `web` (`static`, Node `22`) | `.`           | `corepack enable && pnpm install --frozen-lockfile && pnpm --filter @outpost/shared build && pnpm --filter @outpost/config build && pnpm --filter @outpost/web build:deploy` | `apps/web/dist` (SPA rewrite `/*` -> `/index.html`)           | N/A          |

### Hardened Environment & Bundle Controls

1. **`AGENTS_SERVICE_URL` production enforcement (`packages/config/src/env.ts`)**
   - Normalizes Render private-service `hostport` strings (`host:port` -> `http://host:port`).
   - Requires `AGENTS_SERVICE_URL` when `NODE_ENV=production` (no localhost fallback) and rejects loopback/localhost hosts (`localhost`, `127.0.0.1`, `::1`, `0.0.0.0`, `*.localhost`).
2. **Production URL & key separation (`packages/config/src/env.ts`)**
   - Requires non-loopback `https://` for `SUPABASE_URL`, `API_PUBLIC_URL`, `WEB_ORIGIN`, and `MCP_OAUTH_ISSUER`.
   - Requires `MCP_OAUTH_ISSUER` origin to match `API_PUBLIC_URL` origin with path `/`.
   - Rejects `sb_secret_` tokens in `SUPABASE_ANON_KEY` and rejects identical `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`.
3. **Python internal authentication fail-closed (`apps/agents`, tested in `apps/agents/tests/test_api.py`)**
   - `AGENTS_ENV=production` returns HTTP `503` if `AGENTS_INTERNAL_TOKEN` is missing or empty (`test_production_mode_fails_closed_when_internal_token_missing`).
4. **Strict frontend deployment build & clean client bundle (`packages/config/src/webEnv.ts`, `apps/web/scripts/check-deploy-env.mjs`, `apps/web/vite.config.ts`)**
   - Split browser env parsing into `@outpost/config/web` (`packages/config/src/webEnv.ts`) with `"sideEffects": false` in `packages/config/package.json` so `apps/web/src/lib/env.ts` never pulls server env schemas or identifier literals into client chunks.
   - `pnpm --filter @outpost/web build:deploy` (and Vite `build` when `OUTPOST_STRICT_WEB_ENV=true` or `RENDER=true`) invokes `assertNoForbiddenFrontendSecrets` and `parseDeployWebEnv`: rejects missing `VITE_*`, non-HTTPS/loopback URLs, `VITE_SUPABASE_SERVICE_ROLE_KEY` / `VITE_SERVICE_ROLE_KEY` / `VITE_SUPABASE_JWT_SECRET` / `VITE_AGENTS_INTERNAL_TOKEN`, or `sb_secret_` / `service_role` in `VITE_SUPABASE_ANON_KEY`.
   - Rollup `generateBundle` hook aborts emission if any chunk contains server-only env names, `sb_secret_<suffix>` secret literals, or live server secret values.
5. **Landing app note (`apps/landing`)**
   - `apps/landing` is a separate static marketing site (not included in the `render.yaml` `outpost-web` service) and contains no Supabase credentials.

---

## C. Supabase Staging Preparation Checklist (Founder-Gated)

No hosted Supabase project was created and no remote migrations were applied in Phase 12A. Complete the following in order before exposing staging to any traffic:

1. **Create dedicated staging Supabase project**: Provision a separate project strictly for staging (never share `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, or `SUPABASE_JWT_SECRET` with production).
2. **Apply all 13 migrations before opening traffic** (`supabase/migrations/`, in filename order):
   - `20261210210000_baseline_extensions.sql`
   - `20261210213508_core_schema.sql` (0-byte placeholder)
   - `20261210215918_rls_and_auth_triggers.sql` (0-byte placeholder)
   - `20261210220856_rls_and_auth_triggers.sql` (0-byte placeholder)
   - `20261211120000_company_onboarding.sql`
   - `20261211130000_social_content_library.sql`
   - `20261211140000_mcp_oauth_and_memory.sql`
   - `20261211150000_company_memory_system.sql`
   - `20261211160000_workflow_orchestration.sql`
   - `20261211170000_marketing_suggestions.sql`
   - `20261211180000_marketing_analytics.sql`
   - `20261211210000_harden_rls_and_roles.sql` (Phase 1 RLS & role hardening)
   - `20261211213000_harden_public_functions.sql` (Phase 1 public function hardening)
3. **Configure Auth Site URL & Redirect URLs**: Set Supabase Auth Site URL to the HTTPS staging `outpost-web` origin (`WEB_ORIGIN`) and allow `/auth/callback` and `/oauth/authorize` redirects without localhost entries.
4. **Enable Email Confirmation & Custom SMTP**: Keep email confirmation enabled (matching `supabase/config.toml`) and configure a staging SMTP provider with explicit rate limits.
5. **Align OAuth Issuer & Public URLs**: Set staging `API_PUBLIC_URL` and `MCP_OAUTH_ISSUER` to the exact same `https://` origin on `outpost-api` (no path), matching `VITE_API_BASE_URL` on `outpost-web`.
6. **Configure Backups & PITR**: Enable daily backups / PITR per environment retention target before staging integration testing.
7. **Verify RLS Policies on Staging DB**: Run RLS integration checks against the migrated staging database (or ephemeral Supabase branch) to confirm anon/cross-tenant isolation and service-role restrictions before onboarding users or connecting Claude Desktop.

---

## D. Deployment Safety Summary

- Separate Blueprint instances documented for staging vs production in [render.yaml](../../render.yaml) and [docs/DEPLOYMENT.md](../DEPLOYMENT.md).
- Complete variable reference and placeholder template added in [.env.example](../../.env.example), [docs/ENVIRONMENT_VARIABLES.md](../ENVIRONMENT_VARIABLES.md), and [docs/supabase-setup.md](../supabase-setup.md).
- Client build (`apps/web/dist/assets/*.js`) verified clean against server-only env names and `sb_secret_*` patterns under valid staging `VITE_*` configuration, while missing variables or leaked secret keys fail `build:deploy` before bundle emission.
