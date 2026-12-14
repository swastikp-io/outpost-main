# Outpost

**Claude-powered GTM operating system for AI startups and B2B companies.**

Outpost connects persistent company intelligence, approved marketing libraries, deterministic specialist capabilities, workflow orchestration, and marketing analytics to **Claude Desktop** via a secure remote **MCP (Model Context Protocol)** server, paired with a React management dashboard.

## Architecture Overview

- **`apps/web`** — React 19, TypeScript, Vite, Tailwind CSS, React Router, TanStack Query, Zod.
- **`apps/api`** — Node.js, TypeScript, Hono HTTP framework, `@modelcontextprotocol/sdk` remote MCP server, central workflow orchestrator, Zod validation.
- **`apps/agents`** — Python, FastAPI, Pydantic v2 deterministic specialist engine (zero external LLM/Anthropic API dependencies).
- **`packages/shared`** — Shared Zod schemas, domain types, and capability contracts.
- **`packages/config`** — Shared environment validation schemas and runtime configuration helpers.
- **`supabase/`** — PostgreSQL migrations, RLS policies, seed definitions, and CLI configuration.

See [docs/architecture.md](docs/architecture.md) and [docs/adrs/](docs/adrs/) for full architectural details and decisions.

## Critical AI Design Principle

Claude Desktop's user subscription is the reasoning and language-generation layer. Outpost exposes structured context and deterministic tools over an OAuth 2.1-authenticated remote MCP server so Claude reasons inside the user's own session—without requiring an Anthropic API key or backend LLM proxy.

## Prerequisites

- **Node.js** `>= 22` (tested with `24.15.0`)
- **pnpm** `>= 10` (tested with `11.5.2`)
- **Python** `>= 3.12` (tested with `3.14.5`) and **`uv`**
- **Supabase CLI** (optional for local database emulation; hosted Supabase supported)

## Local Setup

1. Copy environment template:
   ```powershell
   Copy-Item .env.example .env
   ```
2. Install TypeScript workspace dependencies:
   ```powershell
   pnpm install
   ```
3. Install Python specialist environment:
   ```powershell
   uv --directory apps/agents sync --extra dev
   ```
4. Start all development servers (API, web dashboard, and landing page) from the repository root:
   ```powershell
   npm run dev
   ```
   Equivalent with pnpm: `pnpm dev`. This builds `@outpost/shared`/`@outpost/config` first, then runs the apps in parallel — API on http://localhost:8787 (`/healthz` for a health check), dashboard on http://localhost:5173, landing page on http://localhost:5174. Individual apps can also be started with `pnpm dev:api`, `pnpm dev:web`, or `pnpm dev:landing`.
5. Run full verification:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts/verify.ps1
   ```

## Production Deployment

Production runs on Render (`render.yaml` blueprint: API+MCP web service, private Python specialists service, static dashboard) with hosted Supabase (Postgres + Auth). See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for the deploy checklist, [docs/ENVIRONMENT_VARIABLES.md](docs/ENVIRONMENT_VARIABLES.md) for every required variable, [docs/SECURITY.md](docs/SECURITY.md) for the security audit posture, and [docs/OPERATIONS.md](docs/OPERATIONS.md) for runbooks. No deployment has been performed from the development environment — first-deploy steps and outstanding manual verifications are listed in `docs/DEPLOYMENT.md` §§1–3.

## Documentation

- [Architecture](docs/architecture.md)
- [Company Onboarding](docs/onboarding.md)
- [Company Dashboard](docs/dashboard.md)
- [Social Content Library](docs/content-library.md)
- [MCP Setup](docs/MCP_SETUP.md)
- [Claude Desktop Integration](docs/CLAUDE_INTEGRATION.md)
- [Company Memory](docs/memory.md)
- [Python Specialists](docs/specialists.md)
- [Marketing Workflows](docs/workflows.md)
- [Personalized Suggestions](docs/suggestions.md)
- [Marketing Analytics](docs/analytics.md)
- [Engineering Conventions](docs/engineering-conventions.md)
- [Delivery Roadmap](docs/roadmap.md)
- [Architecture Decision Records](docs/adrs/)
