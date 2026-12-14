# Outpost Delivery Roadmap

Phased implementation plan aligned with the 14 required product behaviors.

## Phase 1: Architecture, Monorepo, Conventions & Documentation (Complete)

- Monorepo layout (`apps/web`, `apps/api`, `apps/agents`, `packages/shared`, `packages/config`, `supabase`, `docs`, `scripts`).
- Shared strict TypeScript/Python configs, Zod/Pydantic validation contracts, health boundaries, `render.yaml`, `CLAUDE.md`, ADRs, and automated verification suite.

## Phase 2: Database Schema, Auth, Workspaces & Company Onboarding (Complete)

- Supabase migration `20261211120000_company_onboarding.sql` for `workspaces`, `workspace_members`, `companies`, `company_context`, `audit_logs` with full RLS policies, membership helper functions, and an auth provisioning trigger.
- Account registration/login in `apps/web` via Supabase Auth with protected routes.
- Server-verified five-step company onboarding (identity, product, ICP, marketing context, social profile URLs) with shared Zod validation, step-level draft saves, resume-after-refresh, ownership-scoped API (`GET/PUT /api/v1/onboarding`, `POST /api/v1/onboarding/complete`, `GET /api/v1/company`), and a dashboard rendering the initialized profile. See [docs/onboarding.md](onboarding.md) and ADR 0004.

## Phase 3: Company Dashboard (Complete)

- Persistent `AppShell` (sidebar incl. Socials → LinkedIn/X, mobile drawer, completed-onboarding guard) and reusable design system (`components/ui/`: Button, Field, Modal, Toast, NavItem, Section, States).
- Company overview page (identity, product/ICP summaries, marketing objectives, social profile URLs, 24-field profile completion indicator).
- Editable company context: eight section cards with modal editors (identity, product, ICP, positioning, competitors, objectives, channels/goals, socials) saving through the authenticated API with immediate cache updates and error-preserving dialogs; socials/settings pages; honest empty states for marketing memory, projects, suggestions, analytics. See [docs/dashboard.md](dashboard.md) and ADR 0005.

## Phase 4: Approved Content Libraries & Persistent Company Memory (Content Library Complete)

- Migration `20261211130000_social_content_library.sql`: `approved_content` + append-only `content_versions` (approval history snapshots) with RLS; every transition also writes `audit_logs`.
- Transport-independent `ContentService` (`create/update/submit/approve/archive/search/getApproved`) behind a repository port — reusable directly by the Phase 5 MCP server. Lifecycle `draft -> pending_approval -> approved -> archived`; approval is explicit, owner/admin-gated, and editing approved text returns it to draft. No publishing.
- Dashboard LinkedIn/X content libraries (`/content/linkedin`, `/content/x`) with search, status/date filters, view + version history, edit, submit/approve/archive. See [docs/content-library.md](content-library.md) and ADR 0006.
- Remaining for this phase line: `company_memory` tables + memory UI (currently an honest Phase 3 empty state).

## Phase 5: Remote MCP Server & OAuth 2.1 Authorization (Complete)

- OAuth 2.1 authorization server in `apps/api` (`apps/api/src/oauth/`): RFC 9728/8414 discovery metadata, RFC 7591 dynamic client registration, authorization-code flow with S256 PKCE, RFC 8707 audience binding, hashed opaque tokens (1h access / rotating 30d refresh with reuse revocation), revocation endpoint, rate limiting. Supabase Auth remains the human identity via the web consent bridge (`/oauth/authorize`); Supabase tokens are never accepted at `/mcp`.
- Remote MCP endpoint `POST /mcp` (Streamable HTTP, stateless, SDK ^1.32) with 12 business tools (company context/profile/ICP/competitors/update, content draft/approved/search/submit/approve/archive, company memory) delegating to the Phase 2–4 services; per-tool scopes, per-principal rate limiting, Host/Origin validation, structured security logging, graceful shutdown. Migration `20261211140000_mcp_oauth_and_memory.sql` adds OAuth tables + `company_memory`.
- Setup/verification docs in [docs/MCP_SETUP.md](MCP_SETUP.md) and ADR 0007. Live Claude Desktop connectivity is documented as a manual acceptance step (not yet verified against the live app).

## Phase 6: Claude Desktop Integration (Automated Verification Complete; Live Click-Through Pending)

- MCP server instructions encoding the conversation contract (ground in Outpost data, never invent metrics, approval-gated saving, no success claims without tool responses), Claude-optimized tool descriptions (WHAT/WHEN/INPUTS/RETURNS/MUTATES/APPROVAL + annotations), and workflow prompts (`company_briefing`, `draft_linkedin_post`, `review_approved_history`).
- End-to-end integration test over real HTTP with the official MCP SDK client: OAuth handshake → initialize (instructions) → tool discovery → workflows A (context), B (context + approved history → draft, not approved), C (explicit approve → submitted → approved with timestamps), D (subsequent-conversation retrieval), plus cross-company isolation. See [docs/CLAUDE_INTEGRATION.md](CLAUDE_INTEGRATION.md).
- **Gate:** specialist-agent development (next phase) must not begin until the manual Claude Desktop acceptance checklist in CLAUDE_INTEGRATION.md §7 is executed against a deployed instance and ticked off.

## Phase 7: Company Memory System (Complete)

- Migration `20261211150000_company_memory_system.sql` extends `company_memory`: 12 memory types, source/source_reference, confidence, approval_status (`unverified|user_approved|verified|rejected`), supersession chain, last_accessed/expiration/archival.
- `MemoryService` + HTTP API (`/api/v1/memory…`): save/update/supersede/approve/verify/reject/archive, structured search, brand-context and content-example retrieval; role-gated (verified = owner/admin), tenant-isolated, outdated excluded by default. Approved content auto-ingests into memory (deduped per version) via a `ContentService` approval hook.
- MCP tools extended to 18 (`search_company_memory`, `get_relevant_brand_context`, `get_relevant_content_examples`, `save_company_memory`, `update_company_memory`, `supersede_company_memory`) with instructions requiring targeted retrieval before writing/positioning/campaign/competitive work and forbidding presenting unverified hypotheses as facts. Dashboard `/marketing-memory` is fully functional (browse/search/filter/view/edit/approve/verify/reject/archive/supersede). No pgvector/embeddings (structured SQL first). See [docs/memory.md](memory.md) and ADR 0008.

## Phase 8: Nine Deterministic Python Specialists (Complete)

- All 9 canonical specialists implemented in `apps/agents` (research, positioning, storytelling incl. LinkedIn/X/auditor, GTM+growth via distribution strategist, sales+community via workflow planner, AI literacy via technical translator, analytics) behind the common `ExecutionRequest/ExecutionResult` contract with evidence-integrity filtering, missing-data warnings, and deterministic scoring/calculations. Zero LLM dependencies; no Supabase access from Python.
- Internal authenticated HTTP API (`/specialists`, `/specialists/{id}/execute`) + TypeScript `AgentsClient` and authenticated `/api/v1/agents/*` routes that resolve company scope server-side from onboarding state. 42 Python tests (unit/validation/missing-data/evidence/API) + TS client/route tests. See [docs/specialists.md](specialists.md), `apps/agents/README.md`, and ADR 0009.
- Remaining in this line: central TypeScript workflow orchestration (sequencing specialist calls + persistence) with a later phase.

## Phase 9: Central Marketing Orchestrator (Complete)

- TypeScript orchestration engine in `apps/api/src/workflows/`: workflow initialization/planning, dependency-aware sequential + parallel scheduling, retries/timeouts, pause/resume/cancel, approval checkpoints, result aggregation/synthesis, idempotent submission, audit-via-persistence. Migration `20261211160000_workflow_orchestration.sql` persists `workflow_runs` + `workflow_tasks` (RLS, per-company idempotency unique index).
- Five initial workflows: market opportunity analysis, company positioning, GTM strategy, content strategy (memory → storytelling → validation → brief → human-review gate), growth experiment. Internal specialist calls go through the Phase 8 `AgentsClient` with server-resolved company scope; HTTP `/api/v1/workflows…` mirrors the engine.
- MCP tools extended to 25 with non-blocking `execute_marketing_workflow`, `get_workflow_status`, `get_workflow_results`, `pause_workflow`, `resume_workflow` (carries checkpoint approval decisions), `cancel_workflow`, `get_available_specialists`. See [docs/workflows.md](workflows.md) and ADR 0010.

## Phase 10: Personalized Marketing Suggestions (Complete)

- Deterministic contextual suggestion engine (`apps/api/src/suggestions/engine.ts`): rules over profile/product/ICP/competitors/positioning/objectives, memory gaps, approved-content counts, and workflow history across all ten categories; prompts embed the company's own facts only.
- `suggestions` table (migration `20261211170000_*.sql`) with dedupe keys, context signatures, evidence labels, and dismissal/completion/supersession lifecycle; refresh supersedes stale actives and never resurrects dismissed/completed advice. HTTP API + MCP `get_company_suggestions` + dashboard `/suggestions` (filter, copy-prompt, dismiss, mark done, refresh). See [docs/suggestions.md](suggestions.md) and ADR 0011.

## Phase 11: Marketing Analytics & Business Intelligence (Complete)

- Migration `20261211180000_marketing_analytics.sql`: `marketing_projects`, `marketing_experiments` (+variants, append-only results), `marketing_metrics` with provenance (source/method/completeness/data_kind), `metric_snapshots`, `channel_performance`, `workflow_outcomes` — all company-scoped with RLS.
- `AnalyticsService` + HTTP `/api/v1/analytics/*`: project/experiment CRUD, ICE priority scoring, experiment result computation (two-proportion z-test matching the Python evaluator), metric recording with canonical units, snapshot generation, channel upserts, and an overview that only ever summarizes recorded values (missing data = warnings, never estimates).
- Dashboard `/analytics` (KPI tiles, channel bars + CTR, experiments with record-results, projects with performance dialog, metric records) and 5 MCP analytics tools (31 total). Orchestrator completions write workflow outcomes. See [docs/analytics.md](analytics.md) and ADR 0012.

## Phase 12: Production Hardening & Render Deployment (Prepared; First Deploy Pending)

- Production `render.yaml` (API+MCP web service binding `$PORT`, private Python agents, static dashboard; corepack/pnpm frozen installs; health checks; no committed secrets), global API rate limiting/body caps/security headers, production HTTPS env enforcement, and dependency remediation (`pnpm audit` clean for prod and dev: zod ^4.6.6, @hono/node-server ^2.1.3 + workspace override, vitest ^4.1.12).
- Security audit (RLS on all 25 tables, OAuth/MCP token hygiene, CORS/CSRF posture, tenant isolation tests), reliability (centralized errors, structured logs, request IDs, timeouts/retries/idempotency, graceful shutdown), index audit, and UX/test sweep across all major workflows. Docs: [DEPLOYMENT.md](DEPLOYMENT.md), [SECURITY.md](SECURITY.md), [OPERATIONS.md](OPERATIONS.md), [ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md).
- Outstanding before launch: actual Render/Supabase deployment with real credentials (none available in the build environment), the Phase 6 live Claude Desktop checklist, and a hosted-DB restore rehearsal. The final launch report in the Phase 12 delivery lists these explicitly — nothing untested is marked complete.
