# CLAUDE.md — Outpost Engineering Context

Outpost is a Claude-powered Go-To-Market (GTM) operating system for AI startups and B2B companies. Claude Desktop is the primary AI interface via a remote MCP server, backed by a TypeScript API/orchestrator, deterministic Python specialist services, a React dashboard, and Supabase PostgreSQL + Auth with Row Level Security (RLS).

## 1. Non-Negotiable AI Architecture Constraint

1. **Claude Desktop's existing subscription is the reasoning and language-generation layer.**
2. Outpost MUST NOT require an Anthropic API key for normal Claude Desktop workflows.
3. The remote MCP server (`apps/api`) exposes tools, resources, and context to Claude. Claude performs reasoning and language generation inside the user's Claude Desktop conversation.
4. **Python specialists (`apps/agents`) are strictly deterministic.** They perform structured research, analysis, scoring, calculations, schema transformations, and workflow operations. They MUST NOT call Anthropic APIs, Claude Code credentials, undocumented session endpoints, browser automation, or any mandatory paid LLM provider.
5. **Explicit human approval gate:** No proposed content may be marked `approved` or published automatically without explicit user approval and an authorized integration.

## 2. Repository Structure

```text
Outpost/
├── apps/
│   ├── web/                  # React + Vite + Tailwind + TanStack Query + Zod dashboard
│   ├── api/                  # TypeScript + Hono API, workflow orchestrator & remote MCP server
│   └── agents/               # Python + FastAPI + Pydantic deterministic specialist service
├── packages/
│   ├── shared/               # Shared TypeScript domain schemas & types (Zod)
│   └── config/               # Shared TypeScript environment & runtime config contracts (Zod)
├── supabase/
│   ├── migrations/           # Versioned PostgreSQL + RLS migrations
│   ├── seed.sql              # Safe development seed conventions (no secrets)
│   └── config.toml           # Supabase CLI project configuration
├── docs/
│   ├── architecture.md
│   ├── engineering-conventions.md
│   ├── roadmap.md
│   └── adrs/
├── scripts/
├── pnpm-workspace.yaml
├── package.json
└── tsconfig.base.json
```

## 3. Security Invariants

- Every user request must be authenticated (Supabase Auth JWT for web/API; OAuth 2.1 scoped access tokens for remote MCP).
- Every company belongs to an authorized workspace; all company-owned tables enforce Supabase RLS.
- Never expose `SUPABASE_SERVICE_ROLE_KEY` or `SUPABASE_JWT_SECRET` to `apps/web` or Claude Desktop.
- Never trust a client-supplied `company_id` or `workspace_id` without server-side membership verification.
- Log sensitive actions using structured logs with secret/token redaction.
- Validate all public boundaries with Zod (TypeScript) and Pydantic (Python).

## 4. Engineering Standards

- TypeScript `strict` mode (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`).
- Python 3.12+ with strict type hints (`mypy`) and Pydantic v2 models (`ruff` for lint/format).
- No mock implementations in production paths, no fake success responses, no empty UI controls.
- Every schema change uses a timestamped file in `supabase/migrations/`.
- Document non-trivial architectural choices in `docs/adrs/`.

## 5. Verification Commands

Run from repository root:

- `pnpm format:check` — Prettier formatting check
- `pnpm lint` — ESLint across TypeScript apps and packages
- `pnpm typecheck` — `tsc --noEmit` across all TypeScript workspaces
- `pnpm test:ts` — Vitest unit/integration tests across TypeScript workspaces
- `pnpm build` — Build `@outpost/shared`, `@outpost/config`, `@outpost/api`, `@outpost/web`
- `pnpm lint:agents` — Ruff lint check in `apps/agents`
- `pnpm typecheck:agents` — Mypy type check in `apps/agents`
- `pnpm test:agents` — Pytest suite in `apps/agents`
- `pwsh -File scripts/verify.ps1` (or `pnpm verify`) — Full verification suite
- `pnpm audit --prod` — Production dependency vulnerabilities (must stay clean; dev-only advisories tracked in `docs/SECURITY.md`)
- Production deployment: Vercel configs (`apps/*/vercel.json`) + [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md); env vars in [docs/ENVIRONMENT_VARIABLES.md](docs/ENVIRONMENT_VARIABLES.md). Never mark an integration verified without evidence (see `docs/CLAUDE_INTEGRATION.md` status table).

## 6. Phase Protocol

At the start of every phase:

1. Inspect the repository, `CLAUDE.md`, `docs/architecture.md`, and `docs/roadmap.md`.
2. Inspect prior phase implementations and migrations.
3. Identify dependencies, security boundaries, and risks.
4. Write a concise implementation plan before editing.

At the end of every phase, report:

- Features implemented
- Files created or modified
- Database changes
- Tests executed and exact results
- Known limitations
- Security considerations
- Manual verification instructions
- Exact next steps (do not start the next phase automatically)
