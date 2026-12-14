# design.md — Outpost Dashboard & Onboarding Design

Instructions for Claude (and any future contributor) working on the Outpost web dashboard
(`apps/web`) and its onboarding process. Read this before changing dashboard UI, routing,
auth, or onboarding behavior. For engineering invariants (AI architecture, security, repo
layout, verification commands) see `CLAUDE.md`; for product context see `docs/architecture.md`.
Where this document and the code disagree, the code wins — update this document in the same
change.

Outpost is a Claude-powered GTM operating system. The dashboard (`apps/web`, React 19 +
Vite + Tailwind CSS v4 + TanStack Query + Zod, served by `react-router` v7) is the
human-facing management UI for a workspace's company profile, content, memory, workflows,
suggestions, and analytics. Reasoning happens in Claude Desktop over the remote MCP server
(`apps/api`); the dashboard never calls an LLM. Onboarding is the gated, five-step wizard
that collects the company profile every other surface depends on.

Visually the product has two surfaces (§4): charcoal `#221F23` chrome (auth pages,
onboarding stage, sidebar) framing a warm cream `#FAF6E4` workspace, with pink as the
identity/focus accent, orange for primary actions and progress, hard zero-radius geometry
everywhere, and stepped pixel notches on primary buttons. The landing page
(`apps/landing`) shares the same tokens and pixel motifs — keep the two in sync.

---

## 1. Information architecture — routes and guards

Entry: `apps/web/src/main.tsx` renders `StrictMode > QueryClientProvider > App`; `App`
(`src/App.tsx`) wraps everything in `AuthProvider > ToastProvider > BrowserRouter`.
There are exactly three route classes. Do not invent new ones.

| Class             | Wrapper                     | Routes                                                                                                                                                                     |
| ----------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public (bare)     | none                        | `/login`, `/register`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/callback`, `/oauth/authorize`, `/accept-invite`, `/system`, `*` → `/`                       |
| Protected only    | `ProtectedRoute`            | `/onboarding`                                                                                                                                                              |
| Protected + shell | `ProtectedRoute > AppShell` | `/dashboard`, `/company-context`, `/socials`, `/content/linkedin`, `/content/x`, `/marketing-memory`, `/projects`, `/workflows`, `/suggestions`, `/analytics`, `/settings` |

- `/` is handled by `RootRedirect` (`src/App.tsx`): unconfigured → configuration error;
  loading → "Loading…"; no session → `/login`; onboarding `completed` → `/dashboard`;
  anything else (incomplete **or** errored query) → `/onboarding`.
- `ProtectedRoute` (`src/components/ProtectedRoute.tsx`) checks only configuration and
  session. Unauthenticated users go to `/login?next=<pathname+search>`. It deliberately
  does **not** check onboarding completion — that is `AppShell`'s job.
- `AppShell` (`src/components/AppShell.tsx`) is the completion gate for shell pages:
  while the onboarding query is pending it renders only a loading state; on error an
  error state with retry; if `status !== "completed"` it redirects to `/onboarding`.
  Consequence: shell pages may assume `query.data` exists with a completed profile and
  typically `return null` while data is absent — they do not implement their own
  loading/error/completion UI.
- `/onboarding` has no shell. When onboarding is already completed it redirects to
  `/dashboard`, **except** with `?edit=1` (edit mode, entered from Settings → "Review
  onboarding answers" for users with write permission).
- Post-login return paths use `safeNextPath()` (`src/pages/AuthPages.tsx`): only
  same-origin paths starting with `/` but not `//` are honored; anything else falls
  back to `/` (which re-routes through `RootRedirect`, so the onboarding gate still
  applies). Never navigate to an arbitrary user-supplied `next`.
- `/content/linkedin` and `/content/x` mount the same `ContentLibraryPage` parameterized
  by `platform`, with distinct React `key`s.
- `/system` is route-level public despite its sidebar link; it renders its own header.

## 2. Authentication design

- Supabase client (`src/lib/supabase.ts`) is created only when both `VITE_SUPABASE_URL`
  and `VITE_SUPABASE_ANON_KEY` are set; otherwise the app runs in an explicit
  "not configured" state (`ConfigurationError`, `NOT_CONFIGURED_MESSAGE`). The anon/
  publishable key is the only key allowed in the browser — never the service-role key.
- No custom client options: session persistence, auto-refresh, and URL session detection
  are `@supabase/supabase-js` defaults. Do not add home-grown refresh timers.
- `AuthProvider` (`src/lib/auth.tsx`) subscribes to `onAuthStateChange`, tracks
  `PASSWORD_RECOVERY` separately, and exposes `useAuth()` with
  `signIn / signUp / signOut / requestPasswordReset / updatePassword /
exchangeCodeForSession / verifyEmailOtp / resendConfirmation / clearPasswordRecovery`.
  All actions return `{ error }`-style results (or `SignUpResult.needsConfirmation`)
  instead of throwing.
- Sign-up uses `emailRedirectTo = <origin>/auth/callback`; `needsConfirmation` is true
  when no session was returned or `email_confirmed_at` is null. The register page swaps
  to a "check your email" state in that case, with resend.
- Password reset is anti-enumeration: 4xx/lookup failures are suppressed at the UI
  layer; only outage errors (5xx / network, classified by `isServiceOutageError`) are
  surfaced. Keep it that way.
- Callback handling uses a module-load snapshot of `location` (`src/lib/authUrl.ts`)
  taken **before** GoTrue strips tokens from the URL; `consumeInitialAuthLocation`
  reads it once. Error/expired links produce one friendly message via
  `formatAuthCallbackError` — never raw provider errors.
- Env contract (`src/lib/env.ts` → `parseWebEnv` in `packages/config`):
  `VITE_API_BASE_URL` (default `http://localhost:8787`), `VITE_SUPABASE_URL`,
  `VITE_SUPABASE_ANON_KEY` (both optional; absent ⇒ unconfigured state, not a crash).
- **Presentation** (all public auth views share it): full-height charcoal stage
  (`.outpost-dark`, `bg --surface-ink`) with deterministic `PixelScatter` dither squares
  in opposite corners (`aria-hidden`), a centered `max-w-md` ink-2 card with 1px line
  border and no radius/shadow, `PixelMark` + Outpost wordmark above the card, and a pink
  `■ Workspace access` eyebrow inside it. Labels are mono uppercase; inputs are ink-inset
  (`--surface-bg` inside the dark scope). Login errors render as an orange-bordered
  `role="alert"` banner — never red-only text. The register confirmation state is a
  bordered inset panel showing the target address in mono, with Resend as a secondary
  button; forgot-password's neutral confirmation uses the same panel. `/accept-invite`
  and `/oauth/authorize` use the same stage/card; the OAuth consent view additionally
  carries a pink-outlined `■ Remote MCP` badge and square pink scope bullets. The
  unconfigured state (`ConfigurationError`) is a dark sharp card in the same language.

## 3. App shell layout

`<AppShell>` renders: skip-link → mobile top bar → scrim → sidebar `<aside>` →
`<main id="main-content" class="mx-auto max-w-4xl px-4 py-8 sm:px-6">`.

- **Sidebar** (desktop: sticky, full height, `w-60`; mobile `<lg`: off-canvas drawer
  with backdrop scrim, closes on any nav click): charcoal surface (`#221F23`, scoped
  `.outpost-dark`) with a `PixelMark` + "Outpost" brand link → `/dashboard`, truncated
  company name under it, then nav, then footer with truncated user email and a
  full-width secondary **Sign out** button. Text-only nav — no icons, no workspace
  switcher, no avatar. The workspace itself is a cream canvas (`#FAF6E4`).
- **Nav structure** (order is the information architecture; keep it stable):
  - _Company_: Company overview `/dashboard`, Company context `/company-context`
  - _Content library_: LinkedIn content `/content/linkedin`, X content `/content/x`,
    Social profiles `/socials`
  - _Go-to-market_: Marketing memory `/marketing-memory`, Workflows `/workflows`,
    Marketing projects `/projects`, Suggestions `/suggestions`, Analytics `/analytics`
  - _Workspace_: Settings `/settings`, System `/system`
- `NavItem`/`NavSectionLabel` (`src/components/ui/NavItem.tsx`) own the active/inactive
  styling. Adding a page = add a route in the correct class (§1) **and** a `NavItem`
  in the right section, in the same change.

## 4. Visual design system

Single stylesheet: `apps/web/src/styles/index.css` (Tailwind v4 `@import "tailwindcss"`,
`@theme` carries only font stacks and zero radius tokens; no `tailwind.config.*`).
Canonical palette (mirrors `apps/landing`): ink `#221F23`, ink-2 `#2A272C`, line
`#3D3940`, cream `#FAF6E4`, cream-2 `#F2EDD7`, pink `#FF5EA9`, orange `#FF6B2C`
(hover `#F25A1B`), dither peach `#FFA25F` / blush `#FFBCB2` / brown `#5B2E1E`.
Legacy semantic tokens (`--surface-bg/-card/-border`, `--text-primary/-muted`,
`--accent-color`, `--text-error`) are remapped per surface: cream workspace by default,
charcoal values inside an `.outpost-dark` subtree (auth, onboarding, sidebar) — so
token-based components work unchanged on both. `--accent-color` is the _text-safe_
orange (`#B53C08` on cream ≈ 5.4:1; `#FF6B2C` in dark scope); fills use
`--accent-orange` directly. All text token pairs verify ≥ 4.5:1 (ink/cream 15:1,
muted/cream ≈ 6.9:1, cream/ink 15:1 — computed from the hex values).

Design rules:

- **Geometry**: hard-edged everywhere — global `border-radius: 0 !important`, `@theme`
  radius tokens all `0px`, **no `rounded-*` or `shadow-*` utilities in `apps/web/src`**.
  Hierarchy comes from 1px borders and the stepped pixel notch: primary buttons use
  `.pixel-step` clip-path (6px) inside an unclipped `.pixel-focus-ring` wrapper.
- **Two surfaces, no theme toggle**: workspace is always cream, chrome/auth/onboarding
  always charcoal (`.outpost-dark` scope). There is no light/dark media switching of
  surfaces; `dark:` variants survive only on literal status-color pairs.
- **Typography**: Inter (body/forms, loaded via Fontsource in `main.tsx`), Inter Display
  stack for headings (`h1–h3` via base layer; falls back to Inter where the Display cut
  is unavailable — same as landing), JetBrains Mono for eyebrows/step badges/status tags/
  counters (11–13px uppercase, `tracking-[0.08em]`). Form labels are mono uppercase via
  `Field`; inputs are Inter.
- **Pixel motifs**: `PixelMark` (5×5 flag on a post, `crispEdges`), `PixelScatter`
  (deterministic corner-weighted dither squares, `aria-hidden`), `SectionEyebrow`
  (`■ [NN] LABEL`). Dither peach/blush are reserved for scatter decoration.
- **Focus**: 2px `#FF5EA9` outline at 2px offset for all interactive elements; an ink
  halo (`box-shadow` 4px `--surface-ink`) backs the ring on light surfaces (pink alone
  is 2.6:1 on cream; on ink it is 5.8:1). `.skip-link` is ink/cream with pink outline.
- Page content column is `max-w-4xl` (shell) / `max-w-2xl` (onboarding) / `max-w-md`
  (auth cards). Pages stack `SectionCard`s with consistent gaps; don't invent layouts.

## 5. Component library (`src/components/ui/`)

Reuse these; do not hand-roll equivalents. Known gaps are noted — fix the library, don't
work around it per-page.

| Component                                                           | Contract                                                                                                                                                                                                                                                                                           | Use for                                                                                         |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `Button`                                                            | variants `primary` (stepped 6px clip-path, orange fill, ink mono-uppercase text, focus-ring wrapper) / `secondary` (default, bordered) / `ghost`; `loading` disables + `aria-busy` but renders **no spinner and keeps the label** — callers swap text ("Saving…")                                  | primary = the one main action per view; ghost for row actions/close                             |
| `TextField`, `ListField`, `SelectField`, `FieldError` (`Field.tsx`) | controlled-only; mono-uppercase `<label htmlFor>` chrome, required `*`, `aria-invalid`/`aria-describedby` wired to hint/error ids; shared `inputClass/inputOk/inputErr` (inset `--surface-bg` fill, so inputs darken correctly inside `.outpost-dark`); errors use the scoped `--text-error` token | every labeled form input. `ListField` = textarea for one-per-line/comma lists                   |
| `SectionCard`, `DetailList/Row/ListRow/LinkRow` (`Section.tsx`)     | card with title/description and top-right `action` slot; detail rows render muted "Not provided" for empty values                                                                                                                                                                                  | all page sections and read-only detail displays; Edit buttons live in `action`                  |
| `Modal`                                                             | `open/title/description/onClose/busy/footer`; focus-restore on close, Esc/backdrop close unless `busy`; bottom-sheet on mobile, centered `sm+`; **no focus trap** (known gap)                                                                                                                      | create/edit forms, detail views, destructive confirmations. Pass mutation `isPending` as `busy` |
| `ToastProvider` + `useToast()`                                      | `push(message, "success"\|"error")`; auto-dismiss 4500 ms; hook is a safe no-op outside the provider                                                                                                                                                                                               | mutation results. Errors: `err instanceof OnboardingApiError ? err.message : fallback`          |
| `LoadingState`, `ErrorState`, `EmptyState` (`States.tsx`)           | skeleton cards / red alert card (Retry button only when `onRetry` given) / dashed placeholder with CTA slot                                                                                                                                                                                        | the standard pending→error→empty triple on every data page                                      |
| `Pagination`                                                        | offset-based; renders nothing when `total <= 0`; callers convert `?page=` ↔ offset                                                                                                                                                                                                                 | footer of server-paginated lists                                                                |
| `NavItem`, `NavSectionLabel`                                        | active = ink-2 bg + 3px orange left bar + semibold cream; section labels mono pink                                                                                                                                                                                                                 | sidebar only                                                                                    |
| `PixelMark`, `PixelScatter` (`components/PixelMark.tsx`)            | 5×5 flag SVG (`crispEdges`); deterministic corner dither scatter, always `aria-hidden`                                                                                                                                                                                                             | brand mark + auth/wizard corner decoration                                                      |
| `SectionEyebrow` (`ui/SectionEyebrow.tsx`)                          | `■ LABEL` mono eyebrow; `square` pink/orange, `tone` muted/orange; inherits surface tokens                                                                                                                                                                                                         | page/step headers (e.g. `[01] Company overview`, onboarding step eyebrow)                       |

## 6. Page design intent

Shell pages assume a completed profile (§1). Write actions are permission-gated (§8);
viewers get read-only views, sometimes with an explanatory banner.

| Route                             | Purpose                                                                     | Key UI / actions                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/dashboard`                      | Company overview at a glance; read-only, no mutations                       | `■ [01] Company overview` eyebrow + pink-on-ink `Remote MCP ready` badge; Claude Desktop quick-start card (mono copyable MCP prompt, clipboard + toast); Profile Depth card (`getProfileCompletion` over 24 fields, orange bar on ink track, per-field "Still to add" links deep-linking to the owning editor); Identity/Product/ICP/Marketing/Social summary cards with Edit/Manage links (hidden unless `canWrite`) deep-linking to `/company-context?edit=<section>` / `/socials` |
| `/company-context`                | Canonical structured profile (8 sections)                                   | `SectionCard` per section; Edit (writers) opens `SectionEditorDialog` (`src/pages/contextEditors.tsx`); `?edit=` deep-link auto-opens and clears on close; header shows live completion %                                                                                                                                                                                                                                                                                            |
| `/socials`                        | LinkedIn/X profile URLs on record                                           | Two cards sharing one Edit (social section editor). Copy must keep saying these are profile links only — Outpost does not publish to either network                                                                                                                                                                                                                                                                                                                                  |
| `/content/linkedin`, `/content/x` | Content library per platform; draft → pending_approval → approved lifecycle | Debounced search + status/date filters, `?page=` pagination (20); row actions View/Edit/Submit for approval/Approve(disabled unless `canApprove`)/Archive; nothing auto-publishes — copy says so                                                                                                                                                                                                                                                                                     |
| `/marketing-memory`               | Source-attributed memory entries Claude retrieves across conversations      | Approval states unverified → user_approved/verified or rejected; View/Edit/Supersede/Approve/Verify/Reject/Archive; outdated markers (archived/superseded/expired)                                                                                                                                                                                                                                                                                                                   |
| `/workflows`                      | Durable multi-specialist workflow runs                                      | Run list + inspector (progress, pause/resume/cancel, approval checkpoint approve/reject, tasks, results JSON, audit log); Start dialog with idempotency key + max attempts 1–5; 2 s polling while runs are active                                                                                                                                                                                                                                                                    |
| `/projects`                       | Initiative tracking shared with Analytics                                   | Status filter (`?status=`, `?page=`, 10/page), inline status select, create/edit and performance dialogs (`src/components/analytics/ProjectDialogs.tsx`)                                                                                                                                                                                                                                                                                                                             |
| `/suggestions`                    | Next-step suggestions derived from profile/memory/content/workflows         | Category/status filters, priority + "Why this matters" + suggested prompt (quote) + evidence line; **Copy prompt** into Claude, Dismiss, Mark done, Refresh                                                                                                                                                                                                                                                                                                                          |
| `/analytics`                      | Performance over user-recorded metrics                                      | Provenance is the design: recorded vs derived values are labeled, missing inputs show "Unavailable" — never blended or invented. Six independently paginated sections; experiment/project dialogs shared with `/projects`                                                                                                                                                                                                                                                            |
| `/settings`                       | Account, workspace, members                                                 | Change password (≥8 + match); rename workspace (owner/admin); member list; invite form (7-day one-time link, shown once with Copy; Admin role offered only to owners); revoke invites; links to onboarding review/company context; sign out                                                                                                                                                                                                                                          |
| `/onboarding`                     | Five-step profile wizard                                                    | §9 — the only non-shell protected page                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/login`, `/register`, `/auth/*`  | Email/password auth                                                         | Charcoal stage + sharp ink-2 card (§2); resend-confirmation and reset flows; anti-enumeration copy                                                                                                                                                                                                                                                                                                                                                                                   |
| `/accept-invite`                  | Accept workspace invitation token                                           | Same dark stage/card; signed-out users get a stepped orange sign-in CTA + bordered create-account link, both preserving `?next=` back to the invite                                                                                                                                                                                                                                                                                                                                  |
| `/oauth/authorize`                | OAuth 2.1 consent for Claude Desktop (MCP)                                  | Same dark stage/card with pink `Remote MCP` badge; strict redirect-URI validation (exact registered match, https or localhost http, no fragment); requires completed onboarding; human-readable scope list; Deny redirects back with `error=access_denied` only to the validated URI                                                                                                                                                                                                 |

Dead code warning: `src/pages/PlaceholderPages.tsx` exports an unimported placeholder
`ProjectsPage` ("arrives in a later phase"). The routed `/projects` page is
`src/pages/ProjectsPage.tsx`. Do not confuse the two when grepping.

## 7. Data-layer patterns

- **TanStack Query everywhere.** `src/lib/use*.ts` hooks wrap `src/lib/*Api.ts` clients.
  Token from `useAuth()`; queries `enabled: token !== ""`, almost universally
  `retry: false` (fail fast to error states instead of retry loops).
- **Query keys always embed the token** (`["onboarding", token]`, `["content", token, …]`)
  so cache is scoped per session; the onboarding key is shared by shell, pages, and
  permissions — there is exactly one cache entry for the profile.
- **Invalidation is prefix-based** (`["<domain>", token]`) on mutation success. The one
  exception is onboarding saves, which `setQueryData` with the server-returned state (no
  refetch flicker). Invitation acceptance invalidates everything.
- **Polling exception**: workflow runs/detail refetch every 2 s while any run is
  `created/planned/running` (`useWorkflows.ts`). Nothing else polls.
- **API clients** (`*Api.ts`): per-domain `requestJson(token, path, init)` sending
  `Authorization: Bearer <token>` (+ JSON content-type with a body) to
  `${VITE_API_BASE_URL}${path}`; responses parsed with shared Zod schemas from
  `@outpost/shared`. The canonical error type is `OnboardingApiError`
  (`{status, code, issues}`) defined in `onboardingApi.ts` and **re-exported** by the
  other domain clients — it is one class identity, so `instanceof` works across domains.
  Editor idiom: `setErrors(issuesToFieldErrors(error.issues))` + banner = `error.message`;
  list pages toast the message. Known inconsistencies to not copy further:
  `suggestionsApi`/`workspaceInvitationsApi` drop `issues`; `oauthApi` throws plain
  `Error` (OAuth-style bodies). A shared client is the desired end state.
- **Validation lives once, in `packages/shared`** (Zod). Pages validate with the same
  schemas the API uses and map server `issues` back to fields. Never duplicate a schema
  in the web app.

## 8. Permissions model

`usePermissions()` (`src/lib/usePermissions.ts`) derives flags from `workspaceRole` in the
onboarding payload — no extra request. **Fails closed**: while loading, everything is
false. The backend remains authoritative; these flags only drive UI visibility.

| Role          | `canWrite` | `canApprove` | `canManageWorkspace` | `isViewer` |
| ------------- | ---------- | ------------ | -------------------- | ---------- |
| owner / admin | ✅         | ✅           | ✅                   | —          |
| member        | ✅         | —            | —                    | —          |
| viewer        | —          | —            | —                    | ✅         |

- `canWrite` gates create/edit/submit/dismiss/refresh affordances.
- `canApprove` gates content approval and memory verification. (Deliberate asymmetry:
  memory **Approve** uses `canWrite`; memory **Verify** uses `canApprove`.)
- `canManageWorkspace` (alias of `canApprove` in the hook) gates workspace rename and
  invitations — but only an **owner** may invite someone as Admin (Settings enforces this).
- Read-only-safe actions deliberately stay available to viewers: e.g. Suggestions
  "Copy prompt", Dashboard navigation links.
- Server backstop examples: viewer step saves/completion → `403 FORBIDDEN`; role checks
  also exist in SQL RPCs. UI gating is never the security boundary.

## 9. Onboarding design

Onboarding is a gated wizard, not a form page: **no shell page is reachable until it is
completed**, progress saves incrementally, and an unfinished user resumes at their
furthest step. A new user registers → lands on step 1 (`/onboarding` via root redirect /
ProtectedRoute `next`). Completed users bounce to `/dashboard` unless `?edit=1`.

### 9.1 Steps and state

State (`OnboardingState`, `packages/shared/src/onboarding.ts`):
`status: not_started | in_progress | completed`, `currentStep` 1–5, `companyId`,
`workspaceId`, `workspaceRole`, `profileInitialized`, `identity/product/icp/marketing/social`
sections (null until written), `attributes` (reserved, ≤20 keys / 8192 bytes; wizard never
writes it).

Steps are ordered by cognitive effort (easy → hard). Step numbers are the public
contract everywhere — shared dispatch, API routes, SQL RPCs, MCP tools, and the wizard
all use this numbering (renumbered in `20261214180000_reorder_onboarding_steps.sql`,
which also remapped in-flight `current_step` values):

| Step | Title                 | Section     | Required to complete (full tier)                                      | Optional                                                                  |
| ---- | --------------------- | ----------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 1    | Company identity      | `identity`  | `name`, `websiteUrl`, `industry`, `stage`                             | `description`                                                             |
| 2    | Social presence       | `social`    | — (never blocks)                                                      | `linkedinUrl`, `xUrl` (host-validated)                                    |
| 3    | Product understanding | `product`   | `whatBuild`, `problemSolved`                                          | `coreFeatures`, `customerBenefits`, `differentiation`                     |
| 4    | Ideal customers       | `icp`       | `targetIndustries`, `buyerRoles`, `customerPainPoints` (each ≥1 item) | `companySizes`, `geographicMarkets`, `decisionMakers`, `purchaseTriggers` |
| 5    | Marketing context     | `marketing` | `positioning`, `marketingObjectives` (≥1)                             | `competitors`, `acquisitionChannels`, `businessGoals`                     |

11 required fields total. Enums: `stage` ∈ idea/pre_seed/seed/early_stage/growth/mature;
`companySizes` ∈ `1-10, 11-50, 51-200, 201-500, 501-1000, 1000+` (checkboxes).

Sanitization (shared schemas, applied identically client- and server-side): text is
control-stripped, whitespace-collapsed, trimmed (short ≤120, long ≤2000 chars); lists
accept comma/newline text or arrays, split, trim, drop empties, de-duplicate
case-insensitively, cap 20 items × 300 chars; URLs get `https://` prepended when
schemeless, must be http(s), credential-free, dotted host (or localhost), ≤500 chars,
and are stored normalized; LinkedIn/X URLs additionally host-allowlisted.

### 9.2 Two validation tiers — the core mechanic

Every step schema exists in **draft** and **full** tiers (`getOnboardingStepSchema`):

- **Draft** (save-as-you-go): blanks allowed — except step-1 `name`, which is required
  even in draft because it keys the company record. Any non-empty value is still fully
  format/length/host validated.
- **Full** (advance/complete): the 11 required fields above must be present.
- The **server always validates saves at draft tier** (`PUT /steps/:step`); only
  `POST /complete` enforces full completeness (in both TypeScript and SQL). Client-side
  "full" validation on Continue is a UX gate, not a security boundary.

### 9.3 Wizard presentation & interaction rules (`src/pages/OnboardingPage.tsx`)

Presentation (behavior-neutral; the mechanics below are unchanged by the redesign).
Form-fatigue reductions layered on top: only the 11 required fields render by default —
the 13 optional fields live in a collapsible `+ Add optional details` drawer at the
bottom of each step card (fields stay mounted in a `hidden` panel so dirty tracking and
draft/full payloads are identical; the drawer auto-expands when the step already has
optional data or when validation reports an error on an optional field). `ListField`
supports `suggestions` quick-add chips (buyer roles, customer pain points, marketing
objectives) that append on a new line, dedupe case-insensitively, and mark added items
with `✓`. The positioning field offers a **Use quick template** action that scaffolds
`For [ICP] who struggle with [problem], [Company] is a [category]…` from live
name/target-industries/problem values. Step 1 offers **Auto-fill from site** (§9.4)
with a mono fetching/pre-filled status; pre-fill is non-destructive (empty fields only)
and registers as dirty via the normal `set()` path:

- **Stage**: full-height charcoal surface (`.outpost-dark` on `--surface-ink`); all
  loading/error states render on the same stage. Content column stays `max-w-2xl`.
- **Top bar**: `PixelMark` + Outpost wordmark (left), a pink-outlined mono badge
  `STEP 0X OF 05` and the **Sign out** link (right).
- **Progress**: a slim track (`role="progressbar"`, orange fill, step/5 width) above a
  5-node stepped grid. Node states: active = orange fill with ink text; completed
  (per `isOnboardingStepComplete` against the server section) = pink outline + `✓`;
  future = line border, muted text. Nodes beyond `maxStep` (or while saving) are
  disabled. Accessible names stay `{id}. {title}` and `aria-current="step"` marks the
  active node — visual restyle must not change them.
- **Card**: ink-2 panel (`--surface-card` in dark scope) with 1px line border, no
  radius/shadow. Inside, an orange `■ STEP 0X · TITLE` eyebrow sits above the unchanged
  `<h1>` step title (heading text/focus behavior preserved). Inputs are ink-inset with
  mono uppercase labels; `companySizes` checkboxes are square with orange accent.
- **Action bar**: sticky to the card's bottom edge (`border-t`, card background) holding
  **Back** / **Save draft** (secondary) and **Continue** / **Complete onboarding**
  (primary stepped button with an `aria-hidden` trailing `→`; accessible names remain
  exactly "Continue" / "Complete onboarding").

Interaction rules:

- **Continue** (steps 1–4): validate full → `PUT` step → advance. Failure stays put with
  per-field errors + banner.
- **Save draft**: validate draft → `PUT`, stay on step ("Draft saved."). (Step 1 with a
  blank name fails even here — by design.)
- **Back / step pills**: if the current step is dirty vs last server-synced values,
  draft-save first and move only on success; if clean, move immediately with no request.
  Pills beyond `maxStep` (furthest server-confirmed step) are disabled. Progress never
  regresses server-side either.
- **Never lose typing**: saves go through a serialized queue (one in flight at a time),
  per-field edit sequence numbers detect fields edited _during_ a save so a slow response
  cannot overwrite newer input, and stale responses are discarded. A `beforeunload`
  warning fires while a save is pending or any step is dirty.
- **Load**: form seeds exactly once from server state (step + maxStep from
  `currentStep`). Pending → "Loading your onboarding progress…"; error → card with the
  API message, **Retry**, **Sign out**. The slim track + node grid show step position
  (n/5), which is distinct from profile-completion percent (§9.5).
- **Complete** (step 5 button): persist step 5 (full) → `POST /complete`. On failure with
  issues, jump to the earliest incomplete step (issues are step-ordered) and highlight
  fields; on success sync cache and navigate to `/dashboard` (replace).
- List fields are edited as one-per-line text and sent as strings; the schema splits them.
  `companySizes` is the exception (checkbox array). Step 2 copy must keep stating the
  links are profile-only — Outpost never publishes.
- **Instant save + recovery** (never lose typed work):
  - Continue/Save draft persist to Supabase _before_ any navigation and verify the
    echo stored what was sent (a 200 that drops sent values fails the save instead of
    advancing on local-only data); a failed save keeps
    every typed value in place, shows the error with a **Retry save** action, and
    triggers a refetch whose server state rebases the synced baseline _under_ local
    edits (dirty fields win, untouched fields take the server value). Save echoes never
    paint over just-sent values: an empty echo for a non-empty sent field keeps the
    local value (still dirty, retries next save), and a merely reformatted echo
    (comma↔newline lists, trimmed whitespace) keeps the user's verbatim text. Seeding
    is keyed by user, not access token, so a token refresh rebases instead of resetting
    the form.
  - A debounced (~2s) silent autosave persists the current step at draft tier after
    edits settle; failures are quiet (the local draft below still holds the work).
  - Unsaved edits mirror continuously to `localStorage`
    (`outpost:onboarding-draft:<userId>`, dirty-fields-only snapshot + synced baseline).
    On reload they replay over fresh server state when the draft is at least as new as
    the server copy; successful saves clear what they persist. Server changes arriving
    via refetch/focus/other tabs rebase the same way — the form is always live-fetched
    from Supabase without clobbering in-progress typing.

### 9.4 API contract (`apps/api/src/onboarding/`)

All routes require `Authorization: Bearer <token>`; tenant (workspace/company) is derived
server-side from membership — clients never supply `workspace_id`/`company_id`.

| Endpoint                                   | Success                                                                                         | Failure highlights                                                                                                        |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/onboarding`                   | 200 state (synthesized `not_started` if no company)                                             | 401 no/invalid token; 503 `SUPABASE_NOT_CONFIGURED`                                                                       |
| `PUT /api/v1/onboarding/steps/:step`       | 200 full updated state                                                                          | 400 bad step/JSON/draft-validation; 413 >32 KiB; 403 viewer; 409 duplicate company name / optimistic-concurrency mismatch |
| `POST /api/v1/onboarding/complete`         | 200 completed state (idempotent)                                                                | 403 viewer; 409 no company; **422** `ONBOARDING_INCOMPLETE` with ordered `{step, field, message}` issues                  |
| `POST /api/v1/onboarding/autofill-website` | 200 `{suggestedName, suggestedDescription, suggestedLinkedinUrl, suggestedXUrl}` (all nullable) | 401 no/invalid token; 400 invalid JSON/URL; extraction failures are **200 all-nulls**, never an error                     |

Autofill extraction (`apps/api/src/onboarding/autofill.ts`) is deterministic regex HTML
parsing — no headless browser, no LLM: `og:site_name`/`<title>` (tagline after `| — – -`
stripped) for the name, meta/og description, first valid `linkedin.com/company/…` href,
and first valid X/Twitter profile href (skipping `/intent/`, `/share`, `/status/` paths).
SSRF guards: http(s) only, DNS resolution with every address checked against
private/loopback/link-local/CGNAT/reserved ranges, 5s timeout, 512 KiB body cap,
max 3 manually-followed redirects re-validated per hop. The route is injectable via
`OnboardingDeps.autofill` for tests (defaults to the real fetcher).

Persistence semantics (SQL RPC `save_onboarding_step`, workspace row locked):

- **Merge by present keys**: explicitly sent keys win (cleared lists become `[]`);
  unsent keys keep stored values.
- **Step 1 is an idempotent upsert**: the workspace's earliest company is updated in
  place (one company per workspace, enforced procedurally under lock); steps 2–5 without
  a company → 409. A `completed` status is never downgraded by later saves.
- `currentStep` advances only when the saved step is full-complete; it never regresses.
- Completion sets `completed` + `profile_initialized` atomically, writes one
  `onboarding.completed` audit row, and re-completing is a no-op.
- Optional `x-expected-updated-at` optimistic-concurrency header exists on the API
  (409 on mismatch) but the wizard does not send it — multi-tab safety comes from the
  client serialized queue (§9.3).

### 9.5 Completion percentage ≠ completion gate

`getProfileCompletion` (`src/lib/profileCompletion.ts`) counts all **24 fields** (incl.
optionals) that are non-empty — presence only, no schema validation — and powers the
Dashboard/Company-context "% complete / Still to add" UI. 100% therefore also requires
optional fields (description, social URLs…), while the actual completion gate (§9.4)
requires only the 11 full-tier fields. Don't conflate the two.

### 9.6 Known onboarding caveats

- The localStorage draft is a recovery net, not a sync channel: if the server copy is
  newer than the draft (saved elsewhere after the crash), the server wins and unsaved
  local edits from the crashed session are discarded for fields the server also has.

- Clearing an optional **text/URL** field in the wizard does not clear it server-side:
  it sanitizes to `undefined`, is dropped from the JSON payload, and the server retains
  the stored value. Cleared optional **lists** (`[]`) do clear. (Company-context editors
  avoid this by submitting raw payloads.)
- Step 5's draft and full schemas are identical; an empty step 5 always passes.
- Node `✓` state derives from `isOnboardingStepComplete` against **server** sections,
  so a step shows complete only after a save round-trip confirms it — local full-tier
  validation passing in the wizard does not mark the node by itself.

## 10. Cross-cutting standards

- **Accessibility**: skip-link to `#main-content`; every control labeled with
  `aria-invalid`/`aria-describedby` wired via `Field`; `role="status"` loading/live
  regions, `role="alert"` errors; progress bars use `role="progressbar"`; the wizard
  moves heading focus on step change; modals restore focus on close. Known gap: `Modal`
  has no focus trap. Focus is a 2px pink ring everywhere (ink halo behind it on light
  surfaces, §4); all text token pairs verify ≥ 4.5:1 — orange `#FF6B2C` is fills-only
  on cream (2.6:1), never text there (use `--accent-color`).
- **Responsive**: sidebar becomes an off-canvas drawer below `lg`; modals are
  bottom-sheets on mobile; content columns cap at `max-w-4xl`; the onboarding node grid
  stays 5-across (mono labels wrap). Test at ~390px and ~1440px.
- **Copy tone**: plain, specific, honest — no fake success, no invented data. State
  limits inline ("profile links only", "Nothing publishes automatically", analytics
  "Unavailable"). Errors show the server's message via `OnboardingApiError` with a
  generic fallback only for non-API failures.
- **Security invariants** (see `CLAUDE.md` §3): service-role secret never reaches
  `apps/web`; every request authenticated; workspace scoping verified server-side;
  never trust client-supplied tenant ids; Zod at every boundary.

## 11. Rules for changing the dashboard

1. New page → pick its route class (§1), register it in `App.tsx`, add the sidebar
   `NavItem` in the right section, gate write actions with `usePermissions` (and rely on
   the server as the real gate). If the page needs profile data, follow the shell pattern:
   render from `useOnboardingQuery()`, no local loading/error UI.
2. New profile/onboarding field → change the **shared** schema in `packages/shared`
   (both tiers), the API/SQL as needed, the wizard/editor UI, `STEP_FIELDS` dirty
   tracking, and `profileCompletion` counts — all in one change.
3. New endpoint client → follow the `*Api.ts` template (Bearer token, envelope →
   `OnboardingApiError`, Zod-parse the response) and the `use*.ts` hook template
   (token-in-key, `retry: false`, prefix invalidation).
4. Visual changes → token first (`index.css`), then utilities; status colors as
   palette + `dark:` pairs. Reuse `SectionCard`/`Field`/`Button`/`Modal`/`States`/
   `SectionEyebrow` instead of new look-alikes. Hard rules: **no `rounded-*` or
   `shadow-*` utilities** anywhere in `apps/web/src`; dark surfaces are reached by
   scoping `.outpost-dark`, never by new hex values in components; primary actions go
   through `Button` primary (stepped) — hand-styled primary links must copy its
   `pixel-step` + `pixel-focus-ring` wrapper pattern (see AcceptInvite/OAuth pages).
5. Keep tests colocated (`*.test.tsx` per page/hook) and run the suite in `CLAUDE.md` §5
   (`pnpm --filter @outpost/web test`, `typecheck`, `build`; API tests when touching
   onboarding contracts).

## 12. File map

| Area               | Files                                                                                                                                                                                                      |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Routing/guards     | `apps/web/src/App.tsx`, `main.tsx`, `components/ProtectedRoute.tsx`, `components/AppShell.tsx`                                                                                                             |
| Auth               | `apps/web/src/lib/auth.tsx`, `authContext.ts`, `supabase.ts`, `env.ts`, `authUrl.ts`; `pages/AuthPages.tsx`, `AcceptInvitePage.tsx`, `OauthAuthorizePage.tsx`                                              |
| Design system      | `apps/web/src/styles/index.css`, `components/ui/*` (incl. `SectionEyebrow.tsx`), `components/PixelMark.tsx` (`PixelMark`/`PixelScatter`); fonts via `@fontsource/*` in `src/main.tsx`                      |
| Pages              | `apps/web/src/pages/*.tsx` (editors: `contextEditors.tsx`, `components/analytics/ProjectDialogs.tsx`)                                                                                                      |
| Data layer         | `apps/web/src/lib/use*.ts`, `*Api.ts`, `usePermissions.ts`, `profileCompletion.ts`                                                                                                                         |
| Onboarding schemas | `packages/shared/src/onboarding.ts`                                                                                                                                                                        |
| Onboarding API/SQL | `apps/api/src/onboarding/` (`routes.ts`, `store.ts`, `supabaseStore.ts`, `autofill.ts`); `supabase/migrations/20261214150000_onboarding_data_integrity.sql`, `20261214180000_reorder_onboarding_steps.sql` |
