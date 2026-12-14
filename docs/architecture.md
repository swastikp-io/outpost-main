# Outpost System Architecture

## 1. High-Level Topology

```text
+-----------------------+          HTTPS / OAuth 2.1           +----------------------------+
|    Claude Desktop     | <----------------------------------> |   apps/api (Remote MCP)    |
| (Reasoning & CopyGen) |           Streamable HTTP            |   Hono + MCP SDK + Zod     |
+-----------------------+                                      +-------------+--------------+
                                                                             |
+-----------------------+          HTTPS / Supabase JWT                      | Internal HTTP
|       apps/web        | <--------------------------------------------------+ (Signed Service Token)
| React + Vite + TW CSS |                                                    v
+-----------+-----------+                                      +----------------------------+
            |                                                  |        apps/agents         |
            | Supabase Auth / RLS (Anon Key + User JWT)        |  FastAPI + Pydantic v2     |
            v                                                  |  (9 Deterministic Agents)  |
+--------------------------------------------------------------+----------------------------+
|                         Supabase Hosted Infrastructure                                    |
|        PostgreSQL + Row Level Security (RLS) + Supabase Auth + Storage                    |
+-------------------------------------------------------------------------------------------+
```

## 2. Component Responsibilities

### `apps/web` (Dashboard)

- User authentication (Supabase Auth), company onboarding, and workspace management.
- Company intelligence & persistent memory inspection/editing.
- Approved content library management (LinkedIn and X) with explicit approval status.
- Contextual suggestions, workflow triggers, and marketing experiment/analytics views.
- Strictly uses public `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, plus authenticated calls to `apps/api`. Never receives service-role secrets.

### `apps/api` (Core API, Workflow Orchestrator, Remote MCP Server)

- **HTTP API (`Hono`)**: Serves authenticated dashboard endpoints, health probes (`/healthz`, `/readyz`), and OAuth 2.1 metadata/authorization endpoints for remote MCP clients.
- **Remote MCP Server (`@modelcontextprotocol/sdk`)**: Exposes scoped tools and resources to Claude Desktop after validating OAuth 2.1 access tokens and verifying workspace/company membership.
- **Central Workflow Orchestrator**: Coordinates multi-step GTM workflows in TypeScript, invoking deterministic specialist endpoints in `apps/agents` and persisting state/audit records in Supabase.

### `apps/agents` (Deterministic Specialist Service)

- Hosted on Render as a private service (`pserv`) reachable only by `apps/api` via `AGENTS_SERVICE_URL` and `AGENTS_INTERNAL_TOKEN`.
- Implements 9 modular deterministic GTM specialists:
  1. `market_intelligence` — ICP, market sizing, competitor signal structuring.
  2. `positioning_architect` — Category framing, differentiation matrices, messaging pillars.
  3. `technical_translator` — Technical capability-to-value mapping and proof checklists.
  4. `distribution_strategist` — Channel prioritization, cadence modeling, distribution scoring.
  5. `linkedin_specialist` — Deterministic LinkedIn structural scoring, hook/format linting, constraint checks.
  6. `x_specialist` — Deterministic X character/thread budgeting, hook checks, format validation.
  7. `content_auditor` — Voice/claim consistency checks against approved company context and memory.
  8. `workflow_planner` — Deterministic dependency graphs and execution sequencing for GTM initiatives.
  9. `analytics_evaluator` — Experiment sample sizing, conversion/lift calculations, attribution summaries.
- **Zero LLM calls:** No Anthropic SDK, no OpenAI SDK, no credential scraping. Language generation happens inside Claude Desktop.

### `packages/shared` & `packages/config`

- `@outpost/shared`: Domain schemas (Zod), specialist capability IDs, standardized API error shapes, and health contracts shared across `apps/api` and `apps/web`.
- `@outpost/config`: Strict Zod environment variable schemas for `api`, `web`, and shared runtime defaults, ensuring fail-fast startup validation.

### `supabase/`

- Multi-tenant isolation anchored on `workspaces`, `workspace_members`, and `companies`.
- Every company-scoped table carries `company_id` / `workspace_id` and enforces RLS policies derived from `auth.uid()`.
- Sensitive mutations (`content_approvals`, `mcp_tokens`, `workflow_runs`, `experiments`) produce structured audit log records.

## 3. Data & Trust Boundaries

| Boundary                              | Authentication / Verification                         | Notes                                                     |
| ------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------- |
| Browser -> `apps/web`                 | Static asset delivery                                 | No secrets embedded in client bundle                      |
| `apps/web` -> `apps/api`              | Supabase Auth Bearer JWT + server membership check    | Never trust client-supplied `company_id`                  |
| Claude Desktop -> `apps/api` (`/mcp`) | OAuth 2.1 Bearer access token with explicit scopes    | Scoped to user + authorized workspace/company             |
| `apps/api` -> `apps/agents`           | Render private network + `AGENTS_INTERNAL_TOKEN`      | Never exposed to public internet                          |
| `apps/api` -> Supabase                | User-scoped client or verified server-side operations | `SUPABASE_SERVICE_ROLE_KEY` restricted to `apps/api` only |

## 4. Deployment Topology

See [DEPLOYMENT.md](DEPLOYMENT.md) for the production blueprint
(`render.yaml`): `outpost-api` (web service: HTTP API + MCP + OAuth AS,
binds `$PORT`, graceful shutdown), `outpost-agents` (Render **private**
service, same region, internal-token authenticated), `outpost-web`
(static dashboard), and hosted Supabase (Postgres + Auth, RLS enforced).
Workflow execution and rate limiting run in-process in the API service —
there is intentionally no separate worker until scale demands one
(documented in [SECURITY.md](SECURITY.md) §7). The TypeScript
orchestrator (`apps/api/src/workflows/`) coordinates the Python
specialists through the internal agents API; Claude reaches those
capabilities only through MCP tools scoped by Outpost OAuth.
