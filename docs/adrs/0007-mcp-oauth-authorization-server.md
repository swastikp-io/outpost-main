# ADR 0007: MCP Authorization Server and Supabase Identity Bridge

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

Phase 5 exposes Outpost to Claude Desktop over remote MCP (Streamable HTTP).
Claude authenticates via OAuth 2.1 against an authorization server we
control; humans authenticate to Outpost via Supabase Auth. The two token
systems must not be conflated (ADR 0003): a Supabase access token must not
satisfy an arbitrary MCP client, and Claude must never receive Supabase
credentials.

## Decision

1. **Outpost runs its own OAuth 2.1 authorization server** inside
   `apps/api` (`apps/api/src/oauth/`): RFC 9728 protected-resource metadata
   (`/.well-known/oauth-protected-resource` and `/mcp` alias), RFC 8414 AS
   metadata (`/.well-known/oauth-authorization-server`), RFC 7591 dynamic
   client registration, authorization-code flow with mandatory S256 PKCE,
   atomic single-use code consumption (burning codes on failed PKCE),
   required exact `redirect_uri` matching on both authorization and token
   exchange (plus consent-denial validation in `apps/web`), RFC 8707
   `resource` audience binding to the canonical issuer (`MCP_OAUTH_ISSUER`),
   client-authenticated + rate-limited RFC 7009 revocation, and rotating
   refresh tokens with family-wide reuse revocation. Access tokens live
   1 hour, refresh tokens 30 days, codes 10 minutes single-use.
   `/.well-known/openid-configuration` (OIDC) and `/oauth/introspect`
   (RFC 7662) are intentionally omitted because Outpost is OAuth 2.1 with
   opaque tokens (not OIDC) and validates tokens in-process at `/mcp`.
2. **Opaque hashed tokens.** Access/refresh tokens, codes, and client
   secrets are generated with `crypto.randomBytes` and stored only as
   SHA-256 hashes in `oauth_*` tables (RLS on, no authenticated policies —
   service-role only from `apps/api`).
3. **Supabase is the identity bridge, not the MCP token.** The browser
   consent page (`apps/web` `/oauth/authorize`) rides the existing Supabase
   session, shows client/company/scopes, and calls
   `POST /oauth/authorize/approve` with the Supabase token. The API
   verifies that token server-side, then mints Outpost OAuth artifacts.
   `/mcp` accepts **only** Outpost-issued access tokens whose stored
   audience matches the issuer (no token passthrough).
4. **Stateless Streamable HTTP + per-request principals.** Each `/mcp`
   request gets a fresh `McpServer` + `WebStandardStreamableHTTPServerTransport`
   (no session id) with the validated principal captured by the tool
   closures. Host/Origin validation is middleware because SDK 1.32
   deprecated transport-level DNS-rebinding options.
5. **Tools are thin adapters over existing services.** `ContentService`,
   the onboarding store, and a read-only `MemoryService` keep all tenancy,
   role, and lifecycle rules; MCP adds scope checks per tool and
   tenancy cross-checks against the token principal. No `company_id`
   exists anywhere in tool inputs.
6. **Fail-closed configuration.** OAuth/MCP routes return `503` when
   Supabase env vars are absent; production env validation requires HTTPS
   for issuer/API/web URLs.

## Consequences

- Claude Desktop (or any MCP client) gets a standards-shaped flow:
  discovery → DCR → browser consent → PKCE exchange → Bearer calls with
  automatic refresh. The same AS serves future MCP clients.
- Token compromise blast radius is bounded by 1-hour access tokens,
  rotation with reuse detection, family revocation, and per-client scopes.
- Rate limiting is in-memory per instance (documented — not distributed
  across replicas; `apps/api/src/index.ts` injects shared per-instance
  limiters); horizontal scaling later moves it to the gateway/Redis
  without interface changes.
- Verified by automated tests end-to-end (discovery → register → approve →
  token → initialize → tools/call); live Claude Desktop connectivity
  remains a manual acceptance step (`docs/MCP_SETUP.md` §6).
