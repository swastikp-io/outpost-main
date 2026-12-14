# Supabase Setup & Hosted Linking Guide

## 1. Prerequisites

- **Supabase CLI:** Invoked via `pnpx supabase` (pinned in local tooling) or global `supabase` CLI (`>= 2.x` / `3.x`).
- **Docker Desktop (for local stack):** Required only if running `pnpx supabase start` locally.
- **Hosted Supabase Project:** Supported directly without local Docker.

## 2. Local Development Configuration

1. Verify `supabase/config.toml` matches PostgreSQL `17` and your local frontend redirect URLs (`http://localhost:5173/auth/callback`, `http://localhost:5173/auth/reset-password`).
2. Copy `.env.example` to `.env` and populate your Supabase URL and keys:
   - Public / browser-safe:
     - `SUPABASE_URL` / `VITE_SUPABASE_URL`
     - `SUPABASE_ANON_KEY` / `VITE_SUPABASE_ANON_KEY` (legacy `anon` key or `sb_publishable_...` publishable key)
   - Server-only (`apps/api` ONLY — never expose to `apps/web` or Claude Desktop):
     - `SUPABASE_SERVICE_ROLE_KEY` (legacy `service_role` key or `sb_secret_...` secret key)
     - `SUPABASE_JWT_SECRET` (only required if using legacy symmetric HS256 JWTs; asymmetric JWKS projects verify via JWKS)
3. If Docker is installed locally:
   ```powershell
   pnpx supabase start
   pnpx supabase status
   pnpx supabase migration list --local
   ```

## 3. Linking & Pushing to a Hosted Supabase Project (Staging or Production)

> **Safety rules:**
>
> - Never run `supabase db reset --linked` or destructive SQL against a shared, staging, or production remote database.
> - Use **separate Supabase projects** for staging and production — never point staging services at production credentials.
> - Apply **all** migrations through `20261211210000_harden_rls_and_roles.sql` and `20261211213000_harden_public_functions.sql` before exposing any staging/production API or frontend.

1. Create a fresh hosted Supabase project for the target environment (staging or production) and record its project ref.
2. Authenticate with a scoped Supabase personal access token (never commit tokens):
   ```powershell
   $env:SUPABASE_ACCESS_TOKEN = "<your-scoped-pat>"
   ```
3. Link the local workspace to your hosted project ref (found in your Supabase Dashboard URL `https://supabase.com/dashboard/project/<project-ref>`):
   ```powershell
   pnpx supabase link --project-ref <project-ref>
   ```
4. Inspect migration drift before pushing:
   ```powershell
   pnpx supabase migration list
   ```
5. Apply pending additive migrations safely (do not execute without explicit founder authorization):
   ```powershell
   pnpx supabase db push
   ```
6. Verify RLS enforcement and Security Advisors before opening traffic (confirm zero warnings/criticals and confirm `viewer`/`member` cannot self-promote or bypass approval gates).
7. Regenerate TypeScript database types after schema changes:
   ```powershell
   pnpx supabase gen types typescript --linked > packages/shared/src/database.types.ts
   ```
8. Configure Auth in the Supabase Dashboard:
   - **URL Configuration**: Site URL `https://<your-web-domain>` and Redirect URLs `https://<your-web-domain>/auth/callback`, `https://<your-web-domain>/auth/reset-password` (plus localhost URLs in local dev).
   - **Email Confirmation**: verify email confirmation is enabled (`Authentication -> Providers -> Email`).
   - **SMTP**: configure custom SMTP settings for reliable verification/reset delivery beyond built-in rate limits.
   - **Backups / PITR**: enable PITR/backups in `Database -> Backups`.

## 4. Phase 2 Onboarding Migration

`supabase/migrations/20261211120000_company_onboarding.sql` creates
`workspaces`, `workspace_members`, `companies`, `company_context`, and
`audit_logs` with RLS policies, membership helpers, and the `handle_new_user`
auth trigger. Apply it with `pnpx supabase db push` (hosted) before starting
`apps/api`/`apps/web`, and set the service-role key for `apps/api` only. See
[onboarding.md](onboarding.md) for the full setup and verification steps.

## 5. Creating New Migrations

Always generate migration files with the Supabase CLI so timestamps and naming follow Supabase conventions:

```powershell
pnpx supabase migration new <snake_case_description>
```

## 6. Production Migration Safety, Backup & Rollback

Pre-deployment (required for production):

1. `pnpx supabase migration list --linked` — confirm local vs remote state matches; never edit an applied migration.
2. Enable PITR/backups on the Supabase project (Dashboard → Database → Backups) and take/verify a fresh backup (`pnpx supabase db dump` locally) before pushing.
3. Review the migration SQL for destructive statements (`DROP`, `DELETE`, narrowing `ALTER`s). **No destructive production migration without explicit authorization** — prefer additive changes + backfills, with cleanup in a later migration.

Deploy: `pnpx supabase db push --linked` (additive migrations only), then verify with `pnpx supabase migration list --linked` and the app smoke checks in [DEPLOYMENT.md](DEPLOYMENT.md) §3.

Rollback: roll the app back first (Render previous deploy), then fix data/schema forward with a **new** migration — never `db reset` or edit history on a hosted project. Restore from PITR/backup only as a last resort and re-verify tenant isolation (RLS) afterwards.
