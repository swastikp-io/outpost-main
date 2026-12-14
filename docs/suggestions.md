# Personalized Marketing Suggestions

Phase 10 generates deterministic, company-specific marketing suggestions
from Outpost's own records — profile, product, ICP, competitors,
positioning, objectives, approved content, memory, and workflow history.
There is no LLM in this path: rules over structured context produce
ranked suggestions whose prompts embed the company's actual facts (and no
internal IDs or credentials). Claude can additionally offer richer
free-form suggestions through MCP using the user's subscription.

## 1. Engine (`apps/api/src/suggestions/engine.ts`)

`generateSuggestions(input)` is a pure function
(`{state, memories, approvedContent, workflows}` → ranked suggestions).
Coverage across the ten categories:

| Category               | Example deterministic triggers                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| positioning            | Missing/weak positioning, missing description/differentiation, unrecorded positioning decision               |
| customer_psychology    | Missing industries/roles/pain points/triggers/sizes/markets, unexplored segments, no customer-insight memory |
| technical_storytelling | Missing what-build/problem/features/benefits, no brand-voice memory                                          |
| market_intelligence    | No competitors recorded, competitor deep-dive, no competitor-intelligence memory                             |
| content                | Zero approved LinkedIn/X posts, thin approved library (<3)                                                   |
| gtm                    | No channels, single-channel concentration                                                                    |
| growth                 | Unfinished growth-experiment workflow                                                                        |
| b2b_sales              | No sales/marketing decision memory while buyer roles exist                                                   |
| community              | No community/ecosystem plan recorded                                                                         |
| marketing_analytics    | No objectives, objective with no completed experiment to measure it                                          |

Priorities are rule-based scores (1–100) reflecting how much each gap
blocks downstream work; output sorts by priority desc, then title — fully
deterministic for identical inputs (asserted in tests).

## 2. Schema & lifecycle

Migrations: `supabase/migrations/20261211170000_marketing_suggestions.sql`
and `supabase/migrations/20261214160000_suggestions_integrity.sql`:
title, description, suggested_prompt (Claude-ready, company-fact-grounded,
no IDs/secrets), category, rationale, priority, status
(`active|dismissed|completed|superseded`), `dedupe_key`,
`context_signature`, evidence labels, `related_project_id` (nullable FK
referencing `public.marketing_projects(id) on delete set null`, guarded for
same-tenant integrity), `related_workflow_id`, `generated_at`,
`dismissed_at`, `completed_at`.

Refresh semantics (`SuggestionService.refreshSuggestions`):

1. Load context: onboarding state, memories (active non-rejected/non-archived/non-superseded
   entries drive rule gaps while outdated statuses update `context_signature`),
   approved content counts, recent workflows.
2. Compute `context_signature` (SHA-256 over identity/product/ICP/
   marketing/social + memory ids/statuses/archival/supersession + approved bodies
   - workflow types/statuses).
3. If active rows already match the signature, return them unchanged.
4. Otherwise supersede the previous active set and insert fresh
   suggestions whose `dedupe_key` (rule + key facts hash) has no `active`,
   `dismissed`, or `completed` record — dismissed and completed keys are
   permanently excluded so refreshes never resurrect them, while previously
   superseded rules regenerate under the new `context_signature` when still
   relevant. Partial unique indexes enforce one live-or-terminal row per
   `(company_id, dedupe_key)`.

Roles: any member can read; refresh/dismiss/complete require
member+ (viewers read-only). Cross-company ids return 404-style
`WORKFLOW_NOT_FOUND` (existence never leaked).

## 3. Surfaces

- **Dashboard** `/suggestions`: category/status filters, priority +
  category badges, “Why this matters” rationale, evidence line, prompt
  block with **Copy prompt**, Dismiss, Mark done, and Refresh. Empty and
  error states included; loading via the shared shell skeleton.
- **HTTP**: `GET /api/v1/suggestions`, `POST /api/v1/suggestions/refresh`,
  `POST /api/v1/suggestions/:id/dismiss|complete` (Supabase Bearer,
  `503` when unconfigured).
- **MCP**: `get_company_suggestions` (`context:read`, `readOnlyHint: true`)
  is strictly read-only and returns persisted active suggestions for an
  optional category filter without mutating database state — matching
  `GET /api/v1/suggestions`. Refresh occurs only via explicit
  `POST /api/v1/suggestions/refresh`.

## 4. Testing

- **Engine**: sparse vs rich companies produce different, fact-grounded
  prompts (company names/competitors/objectives embedded); determinism
  (identical keys/order); no internal IDs or credential strings in any
  prompt; rich profiles get no missing-info suggestions.
- **Service**: idempotent refresh for unchanged context; context change
  supersedes stale actives while dismissed keys stay dismissed forever;
  completion transitions; role gates; cross-company isolation.
- **HTTP**: 401/503/400 flows, refresh→list→dismiss.
- **Dashboard**: rendering with rationale/evidence, copy-prompt via
  clipboard, dismiss, refresh, caught-up empty state.

## 5. Known limitations

- Rules are intentionally transparent heuristics over declared context;
  they cannot detect gaps in data nobody recorded (by design — they say
  so via evidence labels).
- `approvedContent` counts use the approved-library listing (capped);
  very large libraries count as “≥3” without exact totals.
