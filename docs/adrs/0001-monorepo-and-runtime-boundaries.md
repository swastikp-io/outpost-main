# ADR 0001: Monorepo Layout and Runtime Boundaries

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

Outpost requires a React dashboard, a TypeScript API + Remote MCP server, deterministic Python GTM specialist capabilities, shared contracts, and Supabase PostgreSQL/Auth infrastructure deployed to Render and Supabase.

## Decision

1. Use a **pnpm workspace monorepo** (`apps/web`, `apps/api`, `apps/agents`, `packages/shared`, `packages/config`) with `supabase/` and `docs/` at the root.
2. Keep **Hono** as the HTTP + Remote MCP server boundary in `apps/api` so web API endpoints, OAuth 2.1 endpoints, workflow orchestration, and MCP transport share one deployable TypeScript runtime without premature microservice sprawl.
3. Isolate **Python (`apps/agents`)** as a dedicated FastAPI service deployed as a Render private service (`pserv`), called strictly over an authenticated internal HTTP boundary by `apps/api`.
4. Share Zod schemas and domain types across TypeScript apps via `@outpost/shared` and environment contracts via `@outpost/config`.

## Consequences

- Single-command workspace linting, typechecking, building, and testing across TypeScript packages, plus `uv`-managed isolation for Python.
- Clear security boundary: `apps/agents` is never directly internet-facing, and `apps/web` never bundles server secrets.
- Requires keeping Pydantic models in `apps/agents` aligned with `@outpost/shared` contracts via integration tests.
