# Company Onboarding

Phase 2 onboarding guides a newly registered user through five steps and builds
their company's initial intelligence profile in normalized Supabase tables.
Progress saves at every step, so a user can close the tab mid-flow and resume
exactly where they left off.

## 1. Flow

| Step | Title                 | Required to finish onboarding                               |
| ---- | --------------------- | ----------------------------------------------------------- |
| 1    | Company identity      | name, website, industry, stage (description optional)       |
| 2    | Product understanding | what you build, problem solved (rest optional)              |
| 3    | Ideal customers (ICP) | target industries, buyer roles, pain points (rest optional) |
| 4    | Marketing context     | positioning, marketing objectives (rest optional)           |
| 5    | Social presence       | nothing — LinkedIn/X profile URLs are optional              |

Rules that make this feel like SaaS onboarding rather than a questionnaire:

- **Step-level saving & navigation safety.** _Continue_ validates the step at
  full tier and saves; _Back_, _Save draft_, and dirty step-tab switches
  persist at draft tier before navigating (format still validated, required
  fields may be empty). In-flight save responses preserve any newer local edits
  made while the request was pending.
- **Safe resume.** `GET /api/v1/onboarding` returns the stored state; the UI
  rehydrates the form and lands on the furthest reached step.
- **Completion gate & idempotency.** _Complete onboarding_ re-validates every
  section at full tier on the server. Missing fields return `422` with
  per-step/per-field issues and the UI jumps to the earliest incomplete step.
  Completion commits `profile_initialized = true`, `initialized_at`, and a
  single `onboarding.completed` audit record atomically and idempotently.

## 2. Routes (apps/web)

- `/register`, `/login` — Supabase Auth (email/password). If email confirmation
  is enabled, registration shows a "check your email" notice and onboarding
  starts after the first sign-in.
- `/` — redirects to `/onboarding` or `/dashboard` based on stored state.
- `/onboarding` — protected wizard; completed users are redirected to the
  dashboard unless `?edit=1` is present.
- `/dashboard` — protected company profile view; incomplete users are
  redirected back to onboarding.
- `/system` — Phase 1 architecture/health page (public diagnostics).

If `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` are unset, auth pages show a
configuration error. Nothing is faked.

## 3. API (apps/api)

All endpoints require `Authorization: Bearer <Supabase access token>`. The
server verifies the token with Supabase Auth, resolves the caller's workspace
from `workspace_members`, and never accepts a client-supplied
`workspace_id`/`company_id`.

| Endpoint                                   | Purpose                                            |
| ------------------------------------------ | -------------------------------------------------- |
| `GET /api/v1/onboarding`                   | Full onboarding state (empty draft for new users)  |
| `PUT /api/v1/onboarding/steps/:step` (1–5) | Validate and persist one step (draft tier)         |
| `POST /api/v1/onboarding/complete`         | Full-tier validation of all steps, then initialize |
| `GET /api/v1/company`                      | The caller's company context (404 before step 1)   |

Responses are `OnboardingState` (`packages/shared/src/onboarding.ts`):
status, current step, ids, initialized flags, and one nullable section object
per step. Errors use the standard envelope; validation failures carry
`details.issues` (`{path, message}` for step saves, `{step, field, message}`
for completion). Bodies over 32 KiB are rejected with `413`.

Status codes: `401` unauthenticated, `400` validation, `404` no company yet
(`GET /company`), `409` step-before-identity, duplicate company name, or stale
`x-expected-updated-at` precondition conflict, `422` incomplete onboarding,
`503 SUPABASE_NOT_CONFIGURED` when the Supabase env vars for apps/api are missing.

## 4. Data model

Migrations: `supabase/migrations/20261211120000_company_onboarding.sql` and
`supabase/migrations/20261214150000_onboarding_data_integrity.sql`

- `workspaces` — tenant root. An `auth.users` insert trigger
  (`handle_new_user`) creates a personal workspace (`is_personal = true`) +
  `owner` membership for every new user; the API calls the atomic
  `ensure_user_workspace` RPC on first use so concurrent requests never create
  duplicate or orphaned workspaces (`workspaces_personal_owner_uidx`).
- `workspace_members` — `(workspace_id, user_id)` membership + role. Source
  of truth for RLS (`private.is_workspace_role()`) and API authorization.
- `companies` & `company_context` — step 1 identity/progress columns and steps
  2–5 structured columns (`text` / `text[]` with cardinality caps). The
  `save_onboarding_step` RPC locks the workspace row (`FOR UPDATE`), merges sent
  keys atomically, and commits section data + `current_step` in a single
  PostgreSQL transaction.
- `audit_logs` — `onboarding.completed` records (workspace, company, actor),
  enforced idempotently by `complete_onboarding` RPC and partial unique index
  `audit_logs_onboarding_completed_uidx`.

RLS is enabled on every table with membership-derived policies, so direct
PostgREST access from the browser is also tenant-isolated. The API uses the
service-role client server-side but re-derives and scopes every operation by
membership; the service-role key never reaches the browser.

## 5. Validation & sanitization

Shared Zod schemas in `packages/shared/src/onboarding.ts` run identically in
the browser and the API:

- Text is trimmed (single-line fields also collapse whitespace), control
  characters are stripped, and lengths are capped (names/industry 120,
  long-form fields 2000).
- URLs: scheme optional (`acme.com` → `https://acme.com/`), http/https only,
  no embedded credentials, host must contain a dot (or be `localhost`),
  ≤ 500 chars. LinkedIn URLs must be on `linkedin.com`; X URLs on
  `x.com`/`twitter.com`.
- Lists accept arrays or comma/newline-separated text; items are trimmed,
  de-duplicated case-insensitively, capped at 20 items × 300 chars.
- `stage` and `company_sizes` are enums (also enforced by DB checks).

## 6. Local setup & manual verification

1. Create/link a Supabase project (see `docs/supabase-setup.md`), then apply
   the migration: `pnpx supabase db push` (hosted) or
   `pnpx supabase migration up` / `pnpx supabase start` locally.
2. Fill `.env` from `.env.example`: `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
   `SUPABASE_SERVICE_ROLE_KEY` for apps/api; `VITE_SUPABASE_URL`,
   `VITE_SUPABASE_ANON_KEY`, `VITE_API_BASE_URL` for apps/web.
3. `pnpm install`, then `pnpm dev:web` and `pnpm dev:api`.
4. Register a user → you land on onboarding step 1.
5. Enter an invalid website (e.g. `not a url`) → inline error, no save.
   Fix it, complete step 1, advance partially, then refresh the page →
   progress is restored at the furthest step.
6. Try to complete with missing required fields → `422` issues and a jump to
   the earliest incomplete step. Finish all steps → dashboard shows the
   saved profile; in a second browser/session sign in as another user →
   empty onboarding, no visibility of the first user's company.

Automated coverage: schema unit tests (`packages/shared`), API integration
tests with an in-memory store (`apps/api/src/onboarding.test.ts`), real
PostgreSQL integration tests executing `SupabaseOnboardingStore` against all
applied migrations in PGlite plus an optional disposable live Supabase suite
gated by `TEST_SUPABASE_URL` / `TEST_SUPABASE_SERVICE_ROLE_KEY` /
`TEST_SUPABASE_ANON_KEY` (`apps/api/src/onboardingPersistence.test.ts`), and
UI tests (`apps/web/src/pages/OnboardingPage.test.tsx`) cover the new-user
flow, partial resume, save-before-navigation, concurrent saves, idempotent
completion, invalid URLs, ownership, and cross-user isolation.

## 7. Known limitations

- One company per workspace in this phase (step 1 is idempotent-update);
  multi-company workspaces are a later phase.
- No email/password reset UI yet (redirect URLs are already configured in
  `supabase/config.toml`).
- `attributes` JSONB is reserved and capped but not yet editable in the UI.
- Social fields are profile URLs only; authenticated publishing connections
  remain a future phase.
