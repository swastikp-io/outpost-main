# MCP Setup — Remote MCP Server & OAuth

Outpost exposes a remote MCP server (Streamable HTTP transport) that Claude
Desktop can connect to as a custom connector. It authenticates the user
through Outpost's own OAuth 2.1 authorization server, which bridges to
Supabase Auth: the human signs into their existing Outpost account in the
browser, consents once, and Claude receives short-lived Outpost access
tokens. **Claude never sees a Supabase key, and Supabase access tokens are
not accepted at `/mcp`.**

> **Verification status:** The server, OAuth flow, and tools are covered by
> automated tests (`apps/api/src/mcp.test.ts`) against both in-memory
> stores and production-equivalent wiring (`createProductionApp` +
> `SupabaseOAuthStore` over local PostgreSQL via `@electric-sql/pglite`),
> plus a real-HTTP SDK-client integration rehearsal of all four Claude
> workflows (`apps/api/src/claudeIntegration.test.ts`). Claude Desktop
> connectivity has **not** been verified against the live Claude Desktop
> app in the environment where this was built — follow §7 to verify on
> your machine, and treat the first real connection as the acceptance
> test. See [CLAUDE_INTEGRATION.md](CLAUDE_INTEGRATION.md) for the
> workflow scripts and checklist.

## 1. Architecture

```text
Claude Desktop ──▶ POST /mcp (apps/api, Streamable HTTP, stateless)
                     │  Bearer <Outpost OAuth access token>
                     ├─ authenticate: OAuthService.validateAccessToken (hash lookup, expiry, audience)
                     ├─ rate limit per user+client
                     └─ tools ─▶ ContentService / OnboardingStore / MemoryService
                                  (tenancy + roles re-checked per call)

Browser ──▶ {WEB_ORIGIN}/oauth/authorize (apps/web consent page)
             │  Supabase session (existing Outpost login)
             └─▶ POST {API}/oauth/authorize/approve ─▶ authorization code
Claude  ──▶ POST /oauth/token (PKCE S256) ─▶ access token (1h) + refresh token (30d, rotating)
```

Transport/auth/tool/business separation:

- Transport: `apps/api/src/mcp/http.ts` (Streamable HTTP via
  `WebStandardStreamableHTTPServerTransport`, stateless per-request server,
  Host/Origin validation middleware — the SDK deprecated built-in
  DNS-rebinding options in 1.32). `apps/api/src/index.ts` instantiates the
  shared `FixedWindowRateLimiter` instances once and injects them into the
  OAuth and MCP routes.
  - Boundary/factory: `apps/api/src/mcp/boundary.ts`; tools: `apps/api/src/mcp/tools.ts`.
- Authorization server: `apps/api/src/oauth/{service,routes,store,supabaseStore,token,rateLimit}.ts`.
- Business services: `ContentService` (Phase 4), onboarding store (Phase 2),
  `MemoryService` (read-only company memory).

## 2. Environment variables

For `apps/api` (see `.env.example`):

| Variable                    | Required in production | Purpose                                                     |
| --------------------------- | ---------------------- | ----------------------------------------------------------- |
| `NODE_ENV=production`       | yes                    | Enables the checks below                                    |
| `API_PUBLIC_URL`            | **https://…**          | Public base URL of apps/api                                 |
| `MCP_OAUTH_ISSUER`          | **https://…**          | Canonical issuer **and** MCP resource identifier (audience) |
| `WEB_ORIGIN`                | **https://…**          | Public base URL of apps/web (consent page lives here)       |
| `SUPABASE_URL`              | yes                    | Identity + data backend                                     |
| `SUPABASE_ANON_KEY`         | yes                    | Verifies Supabase user tokens (browser bridge)              |
| `SUPABASE_SERVICE_ROLE_KEY` | yes (server only)      | OAuth/content persistence; never exposed to clients         |
| `SUPABASE_JWT_SECRET`       | yes (existing rule)    | Legacy HS256 verification support                           |
| `AGENTS_INTERNAL_TOKEN`     | yes (existing rule)    | Python specialists (unchanged)                              |

For `apps/web`: `VITE_API_BASE_URL` (**https** in production),
`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.

In production the API refuses to start with non-HTTPS
`MCP_OAUTH_ISSUER`/`API_PUBLIC_URL`/`WEB_ORIGIN` (enforced in
`@outpost/config`). Local dev defaults (`http://localhost:8787`,
`http://localhost:5173`) work unchanged; loopback redirect URIs are allowed
by the registrar for desktop clients.

Apply migration `20261211140000_mcp_oauth_and_memory.sql` (OAuth tables +
`company_memory`) before starting the API: `pnpm supabase db push` /
`pnpx supabase db push` per `docs/supabase-setup.md`.

## 3. Endpoints

| Endpoint                                        | Purpose                                                                       |
| ----------------------------------------------- | ----------------------------------------------------------------------------- |
| `POST /mcp` (also GET/DELETE)                   | MCP Streamable HTTP endpoint (auth required)                                  |
| `GET /healthz`, `GET /readyz`                   | Liveness / readiness (readyz reports `mcpOAuthConfigured`)                    |
| `GET /.well-known/oauth-protected-resource`     | RFC 9728 PRM: resource, authorization_servers, scopes                         |
| `GET /.well-known/oauth-protected-resource/mcp` | RFC 9728 path-aware PRM alias for the `/mcp` resource path                    |
| `GET /.well-known/oauth-authorization-server`   | RFC 8414 metadata (endpoints, PKCE, auth methods)                             |
| `POST /oauth/register`                          | RFC 7591 dynamic client registration                                          |
| `GET /oauth/client-info?client_id=`             | Registered `client_name`, `scope`, and `redirect_uris` for consent validation |
| `POST /oauth/authorize/approve`                 | Consent approval (Supabase Bearer) → `{redirectUrl}`                          |
| `GET /oauth/authorize`                          | Redirects to the web consent page with params preserved                       |
| `POST /oauth/token`                             | `authorization_code` (PKCE) and `refresh_token` grants                        |
| `POST /oauth/revoke`                            | Token revocation (RFC 7009); requires client auth + ownership, revokes family |

Intentional discovery boundaries:

- **`/.well-known/openid-configuration` is not served.** Outpost is an OAuth
  2.1 + PKCE authorization server issuing opaque SHA-256-hashed tokens — not
  an OpenID Connect Provider (`id_token`, `jwks_uri`, `userinfo_endpoint`, or
  `openid` scope). MCP clients discover Outpost via RFC 9728 and RFC 8414;
  serving a partial alias without OIDC fields violates OIDC Discovery 1.0.
- **`POST /oauth/introspect` is not exposed.** `/mcp` and the OAuth AS run in
  the same `apps/api` process and validate tokens directly via
  `OAuthService.validateAccessToken`. Because no external resource servers
  exist, omitting RFC 7662 introspection avoids an unnecessary token-claim
  exposure surface.

The API shuts down gracefully on SIGINT/SIGTERM (drains connections, 10s
force-exit) via `apps/api/src/shutdown.ts`; structured JSON logs carry
`requestId` and redact secrets.

## 4. OAuth flow (what happens when Claude connects)

1. Claude calls `POST /mcp` without a token → `401` with
   `WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource"`.
2. Claude fetches PRM + AS metadata, dynamically registers a client
   (`POST /oauth/register`), and opens the browser at
   `{WEB_ORIGIN}/oauth/authorize?…&code_challenge=…&resource={MCP_OAUTH_ISSUER}`.
3. The user signs into their existing Outpost account if needed
   (`/login?next=/oauth/authorize…`), sees the consent screen (client name,
   signed-in Outpost account email, company, scopes), and clicks **Authorize**
   (or **Deny**). Client-level compatibility scopes (`claudeai`,
   `offline_access`) are mapped to the client's registered Outpost scopes so
   official Claude connectors do not fail registration or consent. The consent
   page validates `redirect_uri` strictly against the client's registered
   `redirect_uris` from `/oauth/client-info` before redirecting on either
   approval or denial; if validation cannot be established, it shows a safe
   local error screen instead of redirecting.
4. The web app calls `POST /oauth/authorize/approve` with the user's
   Supabase session token; the API validates client, exact redirect URI,
   S256 PKCE, scopes, resource audience, and completed onboarding, then
   stores a single-use, 10-minute code (SHA-256 hash only) and returns the
   redirect URL (`?code&state`).
5. Claude exchanges the code at `POST /oauth/token` with `redirect_uri`
   (required and exact-matched) and the PKCE verifier. Outpost atomically
   consumes the code in a single conditional update (`used_at IS NULL` and
   unexpired) before verifying PKCE and bindings — so concurrent exchanges
   can succeed at most once and failed PKCE attempts consume the code.
   Outpost returns an opaque access token (1 hour) + refresh token
   (30 days, rotating; reuse of a rotated refresh token revokes the whole
   family). Only hashes are stored.
6. Claude calls `/mcp` with `Authorization: Bearer <access token>`. Tokens
   are audience-bound to `MCP_OAUTH_ISSUER`; Supabase tokens, expired
   tokens, and revoked tokens are rejected.
7. Revoking access (`POST /oauth/revoke`) requires client authentication
   (`client_id`, plus `client_secret` via form body or HTTP Basic for
   confidential clients) and verifies that the token belongs to the calling
   client (`invalid_grant` on mismatch) before revoking the token family.

Scopes: `context:read`, `memory:read`, `memory:write`, `content:propose`,
`content:approve`, `workflows:run`, `analytics:read`. Per-tool enforcement
(see §5) also re-checks workspace roles inside the business services
(e.g. approve requires owner/admin + `content:approve`).

Rate limits (`FixedWindowRateLimiter`, **in-memory per API instance — not
distributed**):

- Global IP limit: 300/min per IP on `/api`, `/oauth`, `/mcp`, and
  `/.well-known`.
- OAuth endpoints: 30/min per IP/user shared across `/oauth/register`,
  `/oauth/client-info`, `/oauth/authorize/approve`, `/oauth/token`, and
  `/oauth/revoke`.
- MCP endpoint: 120/min per principal (`userId:clientId`), instantiated once
  at startup (`apps/api/src/index.ts`) and shared across requests.

**Deployment limitation:** because `FixedWindowRateLimiter` stores windows
in process memory, scaling `outpost-api` to multiple instances enforces
these limits per replica rather than globally across the fleet. Front
multi-replica deployments with gateway or distributed rate limiting.

## 5. Tools

| Tool                            | Scope             | Backed by                                                                 |
| ------------------------------- | ----------------- | ------------------------------------------------------------------------- |
| `get_company_context`           | `context:read`    | Onboarding store (full context)                                           |
| `get_company_profile`           | `context:read`    | Identity section                                                          |
| `get_company_icp`               | `context:read`    | ICP section                                                               |
| `get_company_competitors`       | `context:read`    | Marketing section                                                         |
| `update_company_context`        | `memory:write`    | Onboarding store (per-section saves, validated with shared draft schemas) |
| `create_content_draft`          | `content:propose` | `ContentService.createContent`                                            |
| `get_approved_content`          | `context:read`    | `ContentService.getApprovedContent`                                       |
| `search_approved_content`       | `context:read`    | `ContentService.searchContent` (approved only)                            |
| `submit_content_for_approval`   | `content:propose` | `ContentService.submitForApproval`                                        |
| `approve_content`               | `content:approve` | `ContentService.approveContent` (owner/admin)                             |
| `archive_content`               | `content:propose` | `ContentService.archiveContent`                                           |
| `get_company_memory`            | `memory:read`     | `MemoryService.searchCompanyMemory` (active entries)                      |
| `search_company_memory`         | `memory:read`     | Structured text/type/status search with provenance                        |
| `get_relevant_brand_context`    | `memory:read`     | Verified/user-approved brand voice + positioning only                     |
| `get_relevant_content_examples` | `context:read`    | Approved content examples via `ContentService`                            |
| `save_company_memory`           | `memory:write`    | `MemoryService.saveCompanyMemory` (explicit, user-authorized)             |
| `update_company_memory`         | `memory:write`    | `MemoryService.updateCompanyMemory`                                       |
| `supersede_company_memory`      | `memory:write`    | `MemoryService.supersedeCompanyMemory` (replacement chain)                |
| `execute_marketing_workflow`    | `workflows:run`   | `WorkflowOrchestrator.createWorkflow` (background, poll by id)            |
| `get_workflow_status`           | `context:read`    | Run + per-task statuses                                                   |
| `get_workflow_results`          | `context:read`    | Run + stored per-task outputs                                             |
| `pause_workflow`                | `workflows:run`   | Pause after current batch                                                 |
| `resume_workflow`               | `workflows:run`   | Resume; carries approval decisions at checkpoints                         |
| `cancel_workflow`               | `workflows:run`   | Cancel pending/awaiting tasks                                             |
| `get_available_specialists`     | `context:read`    | Python specialist catalog via `AgentsClient`                              |
| `get_company_suggestions`       | `context:read`    | Deterministic personalized suggestions for the company                    |
| `get_marketing_analytics`       | `context:read`    | Latest recorded metrics + warnings (never invented values)                |
| `get_experiment_results`        | `context:read`    | Experiment variants + computed evaluations                                |
| `create_marketing_experiment`   | `workflows:run`   | Planned experiment with ICE priority scoring                              |
| `update_experiment_results`     | `workflows:run`   | Record arm counts; computes lift + significance                           |
| `get_project_performance`       | `context:read`    | Project + linked experiments + latest metrics                             |

No tool accepts a `company_id`. Content operations write `audit_logs`
rows; context updates emit a structured `mcp.context_updated` log event.
`update_company_context` saves sections sequentially (not atomic across
sections) — a later-section validation failure leaves earlier sections
saved; inputs are validated per section before saving.

## 6. Claude Desktop custom connector setup

1. Deploy `apps/api` behind HTTPS with the env vars in §2 and apply all
   migrations. Deploy `apps/web` over HTTPS at `WEB_ORIGIN`.
2. In Claude Desktop: **Settings → Connectors → Add custom connector**
   (name e.g. “Outpost”, URL `https://<your-api-host>/mcp`).
3. Claude performs discovery + dynamic registration automatically, then
   opens your browser to the Outpost consent page. Sign in with your
   Outpost account, review the scopes, and click **Authorize**.
4. Back in Claude, ask it to call `get_company_profile` — you should see
   your company name/industry. Then try `create_content_draft` for a test
   post and check it appears as a **draft** at
   `{WEB_ORIGIN}/content/linkedin` (not approved, not published).

Local development: run both apps with the default localhost env, expose
the API through a tunnel if Claude Desktop needs a reachable HTTPS URL
(loopback MCP URLs generally must be reachable from the Claude process;
when in doubt use the tunnel URL as both `API_PUBLIC_URL` and
`MCP_OAUTH_ISSUER`), and complete the same steps.

## 7. Troubleshooting

| Symptom                                     | Likely cause / fix                                                                                                                                                             |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `401` with `WWW-Authenticate` on every call | Normal before first authorization; after consent, check token expiry (1h) — Claude should refresh automatically.                                                               |
| `Invalid Host header` / `403` from `/mcp`   | Host/Origin allowlist: `Host` must match the issuer host (or localhost dev hosts); browser `Origin` must be `WEB_ORIGIN` or the issuer. Behind a proxy, forward the real Host. |
| Consent page says “Unknown OAuth client”    | Client was registered against a different issuer/database (DB was reset) — reconnect from Claude to re-register.                                                               |
| “Finish setting up … first” on consent      | The signed-in user's company has not completed onboarding.                                                                                                                     |
| Token exchange `invalid_grant`              | Code expired (10 min), already used, redirect mismatch, or PKCE verifier mismatch. Restart the connect flow.                                                                   |
| Tool returns “Missing required scope”       | The granted scopes at consent time didn't include the tool's scope; reconnect and approve with that scope.                                                                     |
| `approve_content` fails as member           | Approval additionally requires Outpost owner/admin role, regardless of scope.                                                                                                  |
| `503 … not configured`                      | Supabase env vars missing on apps/api (see §2).                                                                                                                                |

## 8. Security considerations

- Tokens/codes/client secrets are stored only as SHA-256 hashes; plaintext
  exists only in the HTTP response to the client.
- Authorization codes are single-use (atomically consumed via conditional
  database update on `code_hash`, `used_at IS NULL`, and unexpired
  `expires_at`), 10-minute, PKCE-bound (S256 only; failed PKCE consumes
  the code), exact redirect-URI-bound at both authorize and exchange, and
  audience-bound (`resource` must match the issuer, RFC 8707). Refresh
  tokens rotate; reuse revokes the family.
- Access tokens are opaque and audience-checked at `/mcp`; Supabase tokens
  are rejected there (no token passthrough / confused-deputy).
- Redirect URIs are exact-match against registration (no wildcards) and
  must be HTTPS or loopback; both consent approval and consent denial
  validate against registered `redirect_uris` before redirecting, and
  `state` is echoed verbatim for the client to verify.
- `POST /oauth/revoke` is rate-limited, requires client authentication
  (`client_id`, plus `client_secret` for confidential clients), and
  rejects cross-client revocation attempts (`invalid_grant`).
- OAuth tables have RLS enabled with no authenticated policies — only the
  API's service-role client touches them. The service-role key must never
  be configured in Claude.
- Security events (`oauth.*`, `mcp.unauthorized`, `mcp.rate_limited`,
  `mcp.invalid_host`) are logged with secret redaction.
- Production requires HTTPS everywhere (§2); terminate TLS at your
  platform proxy and forward `Host` correctly (see troubleshooting).

## 9. Tests

`apps/api/src/mcp.test.ts` covers: server initialization + tool discovery
(31 tools), tool invocation (profile/competitors/memory, context update),
unauthorized/expired-token rejection with discovery headers, per-tool
scope enforcement, OAuth registration/authorize/token/refresh/revoke
(including PKCE failure burning codes, atomic concurrent code consumption
against real PostgreSQL via `PGlite`, expired/reused code rejection,
mandatory exact `redirect_uri` binding, revocation auth/ownership/rate
limiting, refresh-reuse family revocation, and expired tokens), full HTTP
browser-bridge flow, cross-company isolation for content, production
wiring 120/min per-principal MCP rate limiting + 300/min global IP rate
limiting, discovery/introspection boundaries, and graceful shutdown.
Web consent page tests (including open-redirect prevention on Deny) live
in `apps/web/src/pages/OauthAuthorizePage.test.tsx`.
