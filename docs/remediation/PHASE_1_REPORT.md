# Phase 1 Remediation Report — Supabase Security & RLS

- **Phase:** Phase 1 — Supabase Security and RLS Remediation
- **Priority:** P0 — Critical
- **Status:** Complete (verified on both a disposable local PostgreSQL engine via `@electric-sql/pglite` and the live Supabase PostgreSQL 17 project `nibnzbhkiwdnedvirqnv` via rolled-back RLS checks and Security Advisors)
- **Date:** 2026-12-12

---

## 1. Findings Remediated

| Audit ID    | Finding                                                                                                                                                                                                                                                                                                                                               | Resolution                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **C-1**     | `workspace_members_update_self` allowed any authenticated user to update their own `role` column (`viewer` → `owner`, `member` → `owner`, etc.) via direct PostgREST access.                                                                                                                                                                          | Dropped `workspace_members_update_self` and `workspace_members_insert_self`; revoked `INSERT`, `UPDATE`, and `DELETE` on `public.workspace_members` from `public`, `anon`, and `authenticated` (`SELECT` only); added defense-in-depth `BEFORE INSERT OR UPDATE OR DELETE` trigger (`private.guard_workspace_members_write()`) rejecting non-privileged mutations with `42501`.             |
| **C-2**     | Membership-only policies (`is_workspace_member()` / `is_company_member()`) and broad `SELECT, INSERT, UPDATE, DELETE` grants to `authenticated` across all tenant tables bypassed application-layer approval, verification, deletion, and immutability rules.                                                                                         | Created non-exposed `private` schema role helpers (`private.is_workspace_role()`, `private.is_company_role()`), replaced permissive policies with role-aware policies across all 22 tables, revoked `authenticated` write grants on server-only/append-only tables, tightened `approved_content` constraints, and added `BEFORE` integrity triggers.                                        |
| **Live DB** | Live Supabase project `nibnzbhkiwdnedvirqnv` contained an orphaned pre-Outpost trigger `auth_user_created` (`app_private.handle_new_auth_user()` inserting into non-existent `public.users`), plus Security Advisor warnings for `public.is_workspace_member`, `public.is_company_member`, `public.create_organization`, and `public.set_updated_at`. | Added forward-only migration `20261211213000_harden_public_functions.sql` revoking `EXECUTE` on `public.is_workspace_member` / `public.is_company_member` from `authenticated` and pinning `search_path = ''` on `public.set_updated_at()`; cleaned up orphaned `auth_user_created`, `public.create_organization`, `app_private`, and `public.organization_role` on `nibnzbhkiwdnedvirqnv`. |

---

## 2. Database & Authorization Architecture Changes

### Forward-Only Migrations

1. [`supabase/migrations/20261211210000_harden_rls_and_roles.sql`](../../supabase/migrations/20261211210000_harden_rls_and_roles.sql)
   - Safe on fresh and existing populated databases (normalizes any legacy invalid `approved_content` draft/pending stamps before tightening `approved_content_approval_consistency`; idempotent policy/trigger/schema handling).
2. [`supabase/migrations/20261211213000_harden_public_functions.sql`](../../supabase/migrations/20261211213000_harden_public_functions.sql)
   - Revokes `EXECUTE` on legacy `public.is_workspace_member(uuid)` and `public.is_company_member(uuid)` from `PUBLIC`, `anon`, and `authenticated` (`service_role` only), removing unnecessary `SECURITY DEFINER` RPC surface.
   - Pins `search_path = ''` on `public.set_updated_at()`.

### Secure Helpers (`private` Schema)

- `private.is_workspace_role(p_workspace_id uuid, p_roles text[])`: `SECURITY DEFINER`, `STABLE`, `set search_path = ''`, fully qualified `public.workspace_members`, null-safe, bound strictly to `(select auth.uid())`, non-recursive, located in non-exposed `private` schema (unreachable via PostgREST `/rpc`), with `EXECUTE` revoked from `PUBLIC` and `anon`.
- `private.is_company_role(p_company_id uuid, p_roles text[])`: `SECURITY DEFINER`, `STABLE`, `set search_path = ''`, joins `public.companies` and `public.workspace_members` directly for tables keyed only by `company_id`.
- `private.company_belongs_to_workspace(p_company_id uuid, p_workspace_id uuid)`: `SECURITY INVOKER`, `set search_path = ''`, respects `companies` RLS so it cannot act as a cross-tenant oracle.
- `private.is_privileged_db_role()`: `SECURITY INVOKER` check distinguishing trusted service/superuser roles (`service_role`, `postgres`, `supabase_admin`, `supabase_auth_admin`, `rolsuper`, `rolbypassrls`) from `authenticated`/`anon`.

### Direct Database Access & Four-Tier Role Matrix

| Table Group                      | Tables                                                                                                                             | `anon` | `authenticated` Grants                 | Role Policy Summary                                                                                                                                                                                                                                                                                      |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------ | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **OAuth Internal**               | `oauth_clients`, `oauth_authorization_codes`, `oauth_tokens`                                                                       | None   | **None** (`REVOKE ALL`)                | Deny-all (`service_role` only via `apps/api`).                                                                                                                                                                                                                                                           |
| **Membership**                   | `workspace_members`                                                                                                                | None   | `SELECT` only                          | Own row or workspace member `SELECT`; all mutations blocked by `REVOKE` + trigger (`service_role` / `handle_new_user` only).                                                                                                                                                                             |
| **Workspaces**                   | `workspaces`                                                                                                                       | None   | `SELECT`, `UPDATE`                     | `SELECT`: all workspace roles; `UPDATE`: `owner` only (`id`/`created_by` immutable); `INSERT`/`DELETE` revoked.                                                                                                                                                                                          |
| **Server-Managed / Append-Only** | `audit_logs`, `content_versions`, `workflow_runs`, `workflow_tasks`, `workflow_outcomes`, `experiment_results`, `metric_snapshots` | None   | `SELECT` only                          | `SELECT`: all workspace roles (`owner`/`admin`/`member`/`viewer`); `INSERT`/`UPDATE`/`DELETE` revoked (writes via `apps/api` `service_role` only).                                                                                                                                                       |
| **Companies**                    | `companies`                                                                                                                        | None   | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | `SELECT`: all roles; `INSERT`: `owner`/`admin`; `UPDATE`: `member`+ (`member` blocked from modifying `onboarding_status`/`profile_initialized`/`initialized_at`); `DELETE`: `owner` only.                                                                                                                |
| **Company Context**              | `company_context`                                                                                                                  | None   | `SELECT`, `INSERT`, `UPDATE`           | `SELECT`: all roles; `INSERT`/`UPDATE`: `member`+; `DELETE` revoked (cascades from `companies`).                                                                                                                                                                                                         |
| **Approval-Gated Content**       | `approved_content`                                                                                                                 | None   | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | `SELECT`: all roles; `INSERT`/`UPDATE` drafts & pending: `member`+ (`approved_at`/`approved_by` must be `NULL`); approve / modify-approved / `DELETE`: `owner`/`admin` only. Trigger enforces `approved_by = auth.uid()`, current `approved_at` window, immutable approved body unless demoted to draft. |
| **Verification-Gated Memory**    | `company_memory`                                                                                                                   | None   | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | `SELECT`: all roles; `INSERT`/`UPDATE` non-verified: `member`+; create/set/edit `verified` or `DELETE`: `owner`/`admin` only. Trigger enforces same-tenant supersession links.                                                                                                                           |
| **Suggestions**                  | `suggestions`                                                                                                                      | None   | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | `SELECT`: all roles; `INSERT`/`DELETE`: `owner`/`admin`; `UPDATE`: `member`+. Trigger verifies same-tenant `related_workflow_id`.                                                                                                                                                                        |
| **Mutable Analytics**            | `marketing_projects`, `marketing_experiments`, `experiment_variants`, `marketing_metrics`, `channel_performance`                   | None   | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | `SELECT`: all roles; `INSERT`/`UPDATE`: `member`+; `DELETE`: `owner`/`admin`. Triggers enforce immutable tenancy IDs and same-tenant `project_id`/`experiment_id`.                                                                                                                                       |

---

## 3. Files Created or Modified

- Created: [`supabase/migrations/20261211210000_harden_rls_and_roles.sql`](../../supabase/migrations/20261211210000_harden_rls_and_roles.sql)
- Created: [`supabase/migrations/20261211213000_harden_public_functions.sql`](../../supabase/migrations/20261211213000_harden_public_functions.sql)
- Created: [`apps/api/src/rls.test.ts`](../../apps/api/src/rls.test.ts)
- Modified: [`apps/api/package.json`](../../apps/api/package.json) (added `@electric-sql/pglite` to `devDependencies` only)
- Modified: [`pnpm-lock.yaml`](../../pnpm-lock.yaml)
- Modified: [`docs/SECURITY.md`](../../docs/SECURITY.md) (updated §2 Tenancy & RLS and §7 Residual risks to match actual authorization model)
- Created / Updated: `docs/remediation/PHASE_1_REPORT.md` (this report)

---

## 4. Tests & Verification Executed

### Local Verification Suite (After Final Edit)

| Command                                                                                                                         | Scope                                         | Result                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm exec prettier --check apps/api/src/rls.test.ts docs/SECURITY.md apps/api/package.json docs/remediation/PHASE_1_REPORT.md` | Modified/created TS, JSON, and Markdown files | Pass                                                                                                                                                                                                  |
| `pnpm format:check`                                                                                                             | Whole repo Prettier check                     | Fails only on pre-existing untouched `docs/OUTPOST_12_PHASE_AUDIT.md`                                                                                                                                 |
| `pnpm --filter ./packages/* build`                                                                                              | `@outpost/config`, `@outpost/shared`          | Pass                                                                                                                                                                                                  |
| `pnpm lint`                                                                                                                     | ESLint across all TS apps/packages            | Pass (0 errors, 0 warnings)                                                                                                                                                                           |
| `pnpm typecheck`                                                                                                                | `tsc --noEmit` across all 5 TS workspaces     | Pass                                                                                                                                                                                                  |
| `pnpm test:ts`                                                                                                                  | All Vitest suites across TS workspaces        | **186 passed** (`packages/config`: 6/6, `packages/shared`: 27/27, `apps/landing`: 5/5, `apps/web`: 48/48, `apps/api`: 100/100 across 11 files incl. 7 real PostgreSQL RLS tests in `src/rls.test.ts`) |
| `pnpm build`                                                                                                                    | Full TS + Vite builds                         | Pass                                                                                                                                                                                                  |
| `pnpm lint:agents`                                                                                                              | `ruff check src tests`                        | Pass                                                                                                                                                                                                  |
| `pnpm typecheck:agents`                                                                                                         | `mypy src` (34 files)                         | Pass                                                                                                                                                                                                  |
| `pnpm test:agents`                                                                                                              | `pytest`                                      | **42 passed** (1 Starlette `httpx` deprecation warning)                                                                                                                                               |
| `pnpm audit --prod`                                                                                                             | Production dependencies                       | Pass ("No known vulnerabilities found")                                                                                                                                                               |

### Live Supabase Project Verification (`nibnzbhkiwdnedvirqnv` — PostgreSQL 17)

1. **Orphaned Artifact Cleanup & Public Function Hardening (`execute_sql`):**
   - Dropped `auth_user_created` trigger on `auth.users`, `public.create_organization(text, text)`, `app_private` schema (`CASCADE`), and `public.organization_role`.
   - Verified `auth.users` now retains only `on_auth_user_created -> public.handle_new_user()`.
   - Applied `20261211213000_harden_public_functions.sql` (`anon_exec = false` and `auth_exec = false` verified on `public.is_workspace_member`, `public.is_company_member`, `public.handle_new_user`, `public.set_updated_at`, and all `private.guard_*` triggers; `search_path=""` verified on every function).
2. **Supabase Security Advisors (`get_issues` & `get_advisors`):**
   - **0 security warnings / 0 criticals** after remediation (only the 3 expected `INFO`-level `rls_enabled_no_policy` notices for `service_role`-only tables `oauth_clients`, `oauth_authorization_codes`, `oauth_tokens`).
3. **Rolled-Back Live RLS Verification (`BEGIN; DO $$ ... END $$; ROLLBACK;`):**
   - Verified `auth.users` insert triggers `handle_new_user()` cleanly (provisions workspace + `owner` membership).
   - Verified `viewer` and `member` cannot self-promote (`42501`), `viewer` cannot insert `approved` content or forge draft metadata (`42501`), `member` cannot approve content or verify memory (`42501`), `admin` cannot delete companies (`0` rows), cross-workspace read returns `0` rows and cross-tenant FK insert fails (`42501`), authorized `admin` approval/verify/company-create and `owner` approval/company-delete succeed, and `owner` writes to `experiment_results`/`workflow_runs`/`content_versions` plus `anon` reads fail (`42501`).
   - Verified `ROLLBACK` left zero leftover data (`auth_users: 0`, all 22 tables at `0` rows).

---

## 5. Known Limitations & Environment Notes

- **`.env` placeholder secrets:** `SUPABASE_URL`, `VITE_SUPABASE_URL`, `SUPABASE_ANON_KEY`, `VITE_SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are configured for `nibnzbhkiwdnedvirqnv`. However, `SUPABASE_JWT_SECRET` and `AGENTS_INTERNAL_TOKEN` in `.env` still contain `.env.example` placeholder strings (`your-s...` / `replac...`). Both must be replaced before production or cross-service `apps/api` ↔ `apps/agents` runs (`NODE_ENV=production` requires `SUPABASE_JWT_SECRET` and `AGENTS_INTERNAL_TOKEN`).
- **Supabase CLI migration tracking (`list_migrations` → `[]`):** Because schema SQL was applied via SQL Editor / `execute_sql`, `supabase_migrations` has no recorded history rows. Before running `supabase db push` in the future, mark existing local migration timestamps as applied using `supabase migration repair --status applied <version>`.
- **Browser / PostgREST HTTP smoke checks:** Live PostgreSQL 17 RLS policies and signup triggers are verified via rolled-back SQL; full browser signup/login and PostgREST HTTP verification remain part of `docs/DEPLOYMENT.md` §3.

---

## 6. Next Steps

Phase 1 remediation and live Supabase `nibnzbhkiwdnedvirqnv` verification are complete. Awaiting explicit instruction before starting the next assigned phase.
