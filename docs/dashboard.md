# Company Dashboard

Phase 3 turns the minimal post-onboarding page into the persistent product
shell: a restrained, information-first workspace for understanding and editing
company intelligence. No gradients, decorative charts, or fake controls.

## 1. Application shell (`apps/web/src/components/AppShell.tsx`)

Authenticated, onboarding-complete pages render inside a persistent shell:

- **Left sidebar (desktop, sticky):** Outpost brand + company name, then
  _Company overview_, _Company context_, a _Content library_ group
  (_LinkedIn content_, _X content_ — Phase 4, see
  [content-library.md](content-library.md)), _Social profiles_, _Marketing
  memory_, _Workflows_, _Marketing projects_, _Suggestions_, _Analytics_, _Settings_,
  _System_, the signed-in email, and _Sign out_.
- **Mobile:** a top bar with a Menu button (`aria-expanded`) opens the same
  sidebar as an overlay drawer with a backdrop; navigating closes it.
- **Guard:** the shell loads onboarding state through the shared TanStack
  Query cache. Pending → loading skeleton; error → error state with retry;
  `status !== "completed"` → redirect to `/onboarding`. Shell pages therefore
  always render against a completed profile.
- A skip link targets `#main-content`.

## 2. Routes

| Route                             | Page                           | Data                                                                                                                                                                                                         |
| --------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/dashboard`                      | Company overview               | Name, description, industry · stage, profile completion %, product/ICP/objectives summaries, social links                                                                                                    |
| `/company-context`                | Editable context sections      | All five onboarding sections, split into 8 editable cards (see §4); `?edit=<section>` deep-links an editor (used by overview Edit links)                                                                     |
| `/socials`                        | LinkedIn / X profile cards     | Profile URLs only; Edit opens the social editor                                                                                                                                                              |
| `/settings`                       | Account & workspace settings   | Session email, workspace role, password change, workspace rename (owner/admin), member roster, links, sign out                                                                                               |
| `/content/linkedin`, `/content/x` | Social content libraries       | LinkedIn/X content with search, status/date filters, view + version history, edit, submit/approve/archive (Phase 4)                                                                                          |
| `/marketing-memory`               | Marketing memory (Phase 7)     | Browse/search/filter structured memories with sources, confidence, approval status; create/edit/supersede/approve/verify/reject/archive. See [memory.md](memory.md).                                         |
| `/workflows`                      | Marketing workflows            | Workflow list with filters, start dialog from server definitions, factual step progress, task details, results, audit logs, pause/resume/cancel, and approval checkpoints. See [workflows.md](workflows.md). |
| `/suggestions`                    | Personalized suggestions       | Deterministic context-driven suggestions with rationale, evidence, copy-prompt, dismiss/complete, refresh (Phase 10). See [suggestions.md](suggestions.md).                                                  |
| `/analytics`                      | Marketing analytics (Phase 11) | KPI tiles from recorded metrics only, channel performance with CTR/bars, experiments with computed results, projects + performance dialog, metric/channel recording. See [analytics.md](analytics.md).       |
| `/projects`                       | Marketing projects             | Paginated project list (`MarketingProject` API), status filter, create/edit dialogs, inline status updates, and linked experiments & recent workflow outcomes.                                               |

## 3. Design system (`apps/web/src/components/ui/`)

Reusable, dependency-free components built on the existing CSS variables
(light/dark via `light-dark()`), Tailwind utilities, and accessible contrast:

- `Button` — `primary | secondary | ghost`, `loading`, `block`.
- `Field` — `TextField`, `ListField` (comma/newline lists), `SelectField`,
  `FieldError`, shared input classes. Onboarding and auth now use these too.
- `Modal` — labelled dialog, Escape/backdrop close, focus capture + restore,
  busy state blocks dismissal.
- `Toast` / `toastContext` — `ToastProvider` + `useToast()` (no-op outside a
  provider), `role="status"|"alert"`, auto-dismiss.
- `NavItem` / `NavSectionLabel` — sidebar links with active state.
- `States` — `LoadingState` (skeleton, `role="status"`), `ErrorState`
  (retry), `EmptyState`.
- `Section` — `SectionCard` plus `DetailRow` / `DetailListRow` /
  `DetailLinkRow` definition-list rows used by overview, context, socials,
  and settings.

## 4. Company context editing

`/company-context` shows eight cards, each with its own Edit action opening a
modal form (`apps/web/src/pages/contextEditors.tsx`):

| Card                                  | API step       | Validation                                 |
| ------------------------------------- | -------------- | ------------------------------------------ |
| Company identity                      | 1              | Full identity schema                       |
| Product information                   | 2              | Full product schema                        |
| Ideal customer profile                | 3              | Full ICP schema (incl. company-size chips) |
| Positioning                           | 4 (one field)  | Required, non-empty                        |
| Competitors                           | 4 (one field)  | Optional list (empty clears)               |
| Marketing objectives                  | 4 (one field)  | At least one objective                     |
| Acquisition channels & business goals | 4 (two fields) | Optional lists                             |
| Social profiles                       | 5              | LinkedIn/X host-checked URLs               |

Editing contract:

1. The modal opens with current values from the query cache.
2. Changes validate locally with the same shared Zod schemas as the API;
   invalid submits show per-field errors and never call the API.
3. Valid submits call `PUT /api/v1/onboarding/steps/:step` through
   `useSaveOnboardingStep` (`apps/web/src/lib/useOnboarding.ts`) with the
   raw (present-key) payload, so clearing a field really clears it
   server-side.
4. On success the server-returned state replaces the
   `["onboarding", token]` cache entry immediately — sidebar, overview, and
   context all update without a refetch — the dialog closes and a
   “Changes saved.” toast appears.
5. On server error the dialog stays open with the user's input intact,
   field issues are mapped inline, and the error message is shown.

Slice edits (positioning/competitors/objectives/channels) send only their
fields; the API's present-key merge preserves sibling marketing fields.

## 5. Data fetching

All dashboard data flows through the authenticated backend
(`GET /api/v1/onboarding`, `PUT .../steps/:step`) via TanStack Query — the
browser never queries Supabase tables directly and never sees service-role
credentials. One shared query key (`["onboarding", token]`) serves the shell,
overview, context, socials, and settings.

Profile completion (`apps/web/src/lib/profileCompletion.ts`) counts filled
fields across all 24 profile fields and drives the overview indicator
(percent, `filled/total`, and the still-missing field labels).

## 6. Testing & manual verification

Automated (jsdom + mocked API layer): dashboard loading/error states,
overview rendering from backend state, incomplete-onboarding redirect,
auth boundary on protected routes, mobile drawer toggle, socials links,
honest empty states, context rendering, edit save → API payload + toast +
immediate UI update, server-error input preservation, local validation, and
`?edit=` deep links (`DashboardPage.test.tsx`, `CompanyContextPage.test.tsx`,
`profileCompletion.test.ts`). Responsive behavior beyond the drawer toggle is
verified manually (breakpoints are CSS-driven).

Manual check against a real Supabase project: sign in with a completed
company → sidebar shows the company name → overview matches stored values →
edit Positioning (save, then refresh: value persists) → try Competitors with
a bad server response path (e.g. stop `apps/api`: dialog keeps input) →
`/analytics` shows the empty state with no charts.

## 7. Known limitations

- Projects remain an intentionally non-functional empty state until their
  backend phase ships. (Memory, suggestions, and analytics are fully
  functional since Phases 7, 10, and 11.)
- Settings shows real account/workspace data but no preference toggles
  (there are none to honor yet).
- Live-database behavior shares Phase 2's caveat: verify RLS/persistence
  against a real Supabase project per the steps above.
