# ADR 0003: Multi-Tenant Security, RLS, and MCP OAuth 2.1 Model

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

Outpost stores sensitive GTM strategy, positioning, memory, and marketing performance data for multiple B2B companies and workspaces, accessed from both a React SPA and remote Claude Desktop MCP connections.

## Decision

1. **Authentication:** Web users authenticate via Supabase Auth (JWT). Remote MCP clients authenticate via **OAuth 2.1 with PKCE and scoped access tokens** issued/validated by `apps/api`.
2. **Tenant Isolation:** Every company belongs to an explicit workspace (`workspaces` + `workspace_members`), and every company-owned record enforces **Supabase Row Level Security (RLS)**.
3. **Server-side Membership Checks:** `apps/api` never trusts a `company_id` or `workspace_id` supplied by a client or MCP argument; every operation verifies membership and role/scope on the server before querying or mutating records.
4. **Least Privilege Secrets:** `SUPABASE_SERVICE_ROLE_KEY` exists only in `apps/api` server runtime and is used strictly for narrow administrative/OAuth/audit operations that cannot run under a user JWT, never exposed to `apps/web` or MCP responses.

## Consequences

- Defense-in-depth across both application authorization (`apps/api`) and database enforcement (`PostgreSQL RLS`).
- Sensitive actions (approvals, token grants, company mutations) are logged with secret redaction.
