# Claude Desktop Integration

Outpost is designed to be used **through Claude Desktop with the user's
existing Claude subscription**. No Anthropic API key is involved anywhere in
this workflow: Claude's reasoning happens inside Claude Desktop, and Outpost
exposes company intelligence and content operations over MCP.

## Verification status

| Claim                                             | Status                                                                |
| ------------------------------------------------- | --------------------------------------------------------------------- |
| MCP initialize / tool discovery over real HTTP    | ✅ Automated (`apps/api/src/claudeIntegration.test.ts`, SDK client)   |
| OAuth registration → consent → PKCE token flow    | ✅ Automated over real HTTP + PGlite (`apps/api/src/mcp.test.ts`)     |
| Workflows A–D (context, draft, approve, history)  | ✅ Automated with SDK client (`claudeIntegration.test.ts` + PGlite)   |
| Tool descriptions / server instructions / prompts | ✅ Automated assertions on listTools/listPrompts/initialize           |
| **Live Claude Desktop UI connection**             | ⏳ **Pending live staging acceptance (§7)** — real user flow required |

Claude Desktop is installed on the development machine (`AnthropicPBC.Claude`),
but live staging services are not yet deployed and the build agent cannot
operate the desktop GUI or sign in on behalf of a user. **Completion gate:**
real Claude Desktop workflows A–D against live staging must be observed and
recorded in §7; SDK simulations and unit tests alone do not satisfy this gate.

## 1. What Claude receives when it connects

- **Server instructions** (MCP `initialize` result): ground every company
  claim in tool results; call `get_company_context` before answering about
  the company; never invent metrics/facts; distinguish verified facts from
  assumptions; retrieve approved history when relevant; present drafts and
  wait for explicit approval before ANY saving; never claim success without
  a successful tool response (quote returned id/status); never ask for
  secrets — authorization comes from the connected Outpost account.
- **31 tools** with descriptions in a fixed format -
  _WHAT / WHEN / INPUTS / RETURNS / MUTATES DATA / APPROVAL NEEDED_ — plus
  `readOnlyHint`/`destructiveHint` annotations so Claude's tool UI can warn
  appropriately. Mutating tools state their scope requirement and whether
  explicit user approval is required first.
- **3 prompts**: `company_briefing`, `draft_linkedin_post` (topic arg),
  `review_approved_history` (topic arg), encoding the workflow sequences
  below.
- **Company memory** (Phase 7): instructions require targeted retrieval
  (`search_company_memory`, `get_relevant_brand_context`,
  `get_relevant_content_examples`) before writing/positioning/campaign/
  competitive/strategy work, label `unverified` entries as hypotheses
  (never facts), and save only user-authorized knowledge with source +
  confidence via `save_company_memory`/`supersede_company_memory`. See
  [memory.md](memory.md).

## 2. Connector setup (production)

Prerequisites: `apps/api` and `apps/web` deployed over HTTPS with the
environment from [MCP_SETUP.md](MCP_SETUP.md) §2 and all migrations applied
(including `20261211140000_mcp_oauth_and_memory.sql`).

1. Open **Claude Desktop → Settings → Connectors → Add custom connector**
   (in newer builds: the **+** menu next to the message box → _Add custom
   connector_).
2. Name: `Outpost`. URL: `https://<your-api-host>/mcp`
   (the `MCP_OAUTH_ISSUER` value, plus `/mcp`).
3. Claude discovers the server (PRM → AS metadata), dynamically registers
   itself, and opens your browser to the Outpost consent page.
4. Sign in with your existing Outpost account (create one + complete
   onboarding first if needed), review the company + scopes, and click
   **Authorize**. Grant at least `context:read`, `content:propose`,
   `content:approve`, and `memory:read` for the full workflow set
   (`memory:write` only if you want Claude to update context for you).
5. Claude returns to the app connected. The connector shows as active.

Local variant on the same machine: run `pnpm dev:api` + `pnpm dev:web`
with a real Supabase project configured, then add the connector with URL
`http://localhost:8787/mcp`. If Claude's connector UI rejects loopback
URLs, expose the API via an HTTPS tunnel and use that URL as both
`API_PUBLIC_URL` and `MCP_OAUTH_ISSUER` before restarting the API.

## 3. Workflow A — “Tell me everything you know about my company.”

Expected Claude behavior: `get_company_context` (optionally
`get_company_memory`), then a summary of company/product/ICP/competitors/
objectives from the returned fields, with missing/null fields listed as
“not recorded in Outpost” — never invented.

Verify in the dashboard: `{WEB_ORIGIN}/company-context` shows the same
values Claude quoted.

## 4. Workflow B — “Write a LinkedIn post about our latest product feature.”

Expected sequence: `get_company_context` → `get_approved_content`
(`platform=linkedin`) and/or `search_approved_content` to learn style →
presents a draft in chat → **stops and asks for approval** (no save yet).

## 5. Workflow C — explicitly approving the draft

When you reply approving the exact text (e.g. “Approved — save it.”),
Claude should: `create_content_draft` → `submit_content_for_approval` →
`approve_content` → confirm success by quoting the returned
`id`/`status`/`approvedAt`. If `approve_content` fails (missing scope or
you are a `member`, not owner/admin), Claude must report the item as
**pending**, not approved.

Verify in the dashboard: `{WEB_ORIGIN}/content/linkedin` shows the item,
status **Approved**, v1 (or higher), with the approval date. Nothing is
published anywhere — approval only stores it in Outpost.

## 6. Workflow D — “Show me what we previously published about …”

Expected: `search_approved_content` (approved only) and a summary quoting
the stored items + approval timestamps. Empty result ⇒ Claude says Outpost
holds no approved match.

## 7. Staging acceptance checklist (Live Claude Desktop)

**Completion gate:** Do not mark Claude Desktop connected or complete this phase
from SDK tests alone. A real user must connect the actual **Claude Desktop**
application to the deployed **staging** environment and observe Workflows A–D
end to end.

### 7.1 Staging configuration & route consistency preflight

Verify all of the following before opening Claude Desktop:

- [ ] **Git & Render staging deploy**: Staging `outpost-api`, `outpost-agents`, and `outpost-web` (`NODE_ENV=production`, `AGENTS_ENV=production`, `OUTPOST_STRICT_WEB_ENV=true`) are live over HTTPS from a committed branch with real secrets (no `.env.example` placeholder `SUPABASE_JWT_SECRET` or `AGENTS_INTERNAL_TOKEN`).
- [ ] **Staging URL / issuer / endpoint alignment**:
  - `API_PUBLIC_URL` === `MCP_OAUTH_ISSUER` === `VITE_API_BASE_URL` (same `https://<api-staging-host>` origin, no path, no trailing slash).
  - MCP endpoint is `https://<api-staging-host>/mcp`.
  - `WEB_ORIGIN` === `https://<web-staging-host>` (HTTPS, no trailing slash).
- [ ] **Discovery & health checks** (against staging API):
  - `GET https://<api-staging-host>/healthz` → `200` (`status: "ok"`).
  - `GET https://<api-staging-host>/readyz` → `200` with `supabaseConfigured: true`, `mcpOAuthConfigured: true`, and `oauthIssuer === MCP_OAUTH_ISSUER`.
  - `GET https://<api-staging-host>/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp` → `resource` and `authorization_servers[0]` both equal `MCP_OAUTH_ISSUER`.
  - `GET https://<api-staging-host>/.well-known/oauth-authorization-server` → `issuer` equals `MCP_OAUTH_ISSUER`, `authorization_endpoint` equals `{WEB_ORIGIN}/oauth/authorize`, `token_endpoint` equals `{MCP_OAUTH_ISSUER}/oauth/token`, `registration_endpoint` equals `{MCP_OAUTH_ISSUER}/oauth/register`, `revocation_endpoint` equals `{MCP_OAUTH_ISSUER}/oauth/revoke`.
  - `GET https://<api-staging-host>/oauth/authorize?client_id=test` → `302` redirect to `{WEB_ORIGIN}/oauth/authorize?client_id=test`.
- [ ] **Supabase staging URLs & schema**:
  - All 13 migrations in `supabase/migrations/` are applied (including `20261211210000_harden_rls_and_roles.sql` and `20261211213000_harden_public_functions.sql`).
  - Supabase Auth **Site URL** = `{WEB_ORIGIN}`; **Redirect URLs** include `{WEB_ORIGIN}/auth/callback`, `{WEB_ORIGIN}/auth/reset-password`, and `{WEB_ORIGIN}/oauth/authorize`.
  - Two isolated staging test accounts exist in separate workspaces/companies (**Company A** owner/admin with completed onboarding and at least one existing approved LinkedIn/X post; **Company B** owner in a second workspace with distinct data).

### 7.2 Live workflows (A–D) in Claude Desktop

1. **Connect Company A**: In Claude Desktop (**Settings → Connectors → Add custom connector**), add `Outpost` pointing to `https://<api-staging-host>/mcp`.
2. **Workflow A — Company context retrieval**:
   - Prompt: `Retrieve our company's profile, product, ICP, competitors, and marketing objectives from Outpost.`
   - Verify Claude calls `get_company_context` (and optionally `get_company_memory`), returns facts belonging strictly to **Company A**, matches `{WEB_ORIGIN}/company-context`, and reports missing/null fields as not recorded rather than inventing values.
3. **Workflow B — Contextual content creation**:
   - Prompt: `Create a LinkedIn (or X) draft about our latest product feature using our company context and approved examples.`
   - Verify Claude retrieves company context + approved examples (`get_approved_content` / `search_approved_content` / `get_relevant_content_examples`), presents the draft in chat, and does **not** automatically save it as approved (check `{WEB_ORIGIN}/content/linkedin` or `/content/x` has no newly approved item).
4. **Workflow C — Explicit approval**:
   - Prompt: `Save the draft.`
   - Verify Claude asks for explicit confirmation before calling `approve_content` (and if it creates a `draft`, status in Outpost remains `draft`, not `approved`).
   - Reply explicitly: `Approved — save it to Outpost.`
   - Verify Claude runs `create_content_draft` → `submit_content_for_approval` → `approve_content` and quotes the returned `id`, `status: "approved"`, and `approvedAt`.
   - Verify the item appears in `{WEB_ORIGIN}/content/linkedin` (or `/content/x`) as **Approved**, and an `approved_content` entry appears in `{WEB_ORIGIN}/marketing-memory`. Nothing is published externally.
5. **Workflow D — Persistent retrieval**:
   - Start a **brand-new conversation** in Claude Desktop.
   - Prompt: `Retrieve the previously approved content about <topic from Workflow C> from Outpost.`
   - Verify Claude calls `search_approved_content` / `get_approved_content` and returns the exact approved item persisted in Outpost storage.

### 7.3 Acceptance tests

- [ ] Claude Desktop discovers the remote MCP server (`/.well-known/oauth-protected-resource` → `/.well-known/oauth-authorization-server` → `POST /oauth/register`).
- [ ] OAuth authorization completes in the browser and returns to Claude Desktop without errors.
- [ ] Consent page (`{WEB_ORIGIN}/oauth/authorize`) clearly identifies the signed-in **Outpost account email**, target **company name**, and requested permissions.
- [ ] Token exchange (`POST /oauth/token` with PKCE `S256`) succeeds.
- [ ] Session persists across tool calls and new conversations without repeated authorization loops.
- [ ] **Workflow A**: Company context matches the authenticated company (`Company A`) across profile, product, ICP, competitors, and marketing objectives.
- [ ] **Workflow B**: Draft creation uses company context + approved examples and does **not** automatically approve content.
- [ ] **Workflow C**: Approval requires explicit user confirmation before `approve_content` runs.
- [ ] **Workflow C**: Approved content persists and appears in the Outpost dashboard (`/content/linkedin` or `/content/x` + `/marketing-memory`).
- [ ] **Workflow D**: A new Claude conversation retrieves the previously approved content from persistent Outpost storage.
- [ ] **Disconnect / revocation**: Disconnect the connector in Claude Desktop and/or revoke the active token via `POST /oauth/revoke` (`token` + `client_id`, plus `client_secret` if confidential); confirm subsequent MCP calls return `401` and force re-authorization rather than silently succeeding. (Note: signing out in the browser only ends the Supabase web session for future authorizations; token revocation or connector disconnect terminates existing MCP tokens.)
- [ ] **Multi-tenant isolation**: Connect a second Outpost account (**Company B** in a separate workspace) and verify Company B cannot access Company A's context, approved content, or memory.

### 7.4 Acceptance evidence log (fill during live staging run)

| Field                                    | Value                                                                       |
| ---------------------------------------- | --------------------------------------------------------------------------- |
| **Claude Desktop version**               | _Pending live test (local machine has `AnthropicPBC.Claude` `19.9903.1.0`)_ |
| **Test date**                            | _Pending_                                                                   |
| **Staging web URL (`WEB_ORIGIN`)**       | _Pending_                                                                   |
| **Staging API URL (`MCP_OAUTH_ISSUER`)** | _Pending_                                                                   |
| **MCP endpoint**                         | _Pending (`https://<api-staging-host>/mcp`)_                                |
| **Workflow A result**                    | _Pending_                                                                   |
| **Workflow B result**                    | _Pending_                                                                   |
| **Workflow C result**                    | _Pending_                                                                   |
| **Workflow D result**                    | _Pending_                                                                   |
| **Screenshots / redacted evidence**      | _Pending_                                                                   |
| **Failures & remediation**               | _Pending_                                                                   |

When every acceptance test above passes against live staging and the evidence
table is populated, update the verification-status table at the top of this
document to **verified live** with the date and Claude Desktop version.

## 8. Troubleshooting (including errors actually hit during development)

| Symptom                                       | Cause / fix                                                                                                                                                                                  |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Invalid Host header: null` (403)             | Programmatic clients whose requests carry no `Host` header are rejected by DNS-rebinding protection. Claude Desktop sends a real Host; for API clients set `Host: <issuer-host>` explicitly. |
| `403 Invalid Host/Origin` behind a proxy      | Forward the public `Host`; ensure `MCP_OAUTH_ISSUER` matches the public URL and `WEB_ORIGIN` is the exact web origin.                                                                        |
| `401` + `WWW-Authenticate` repeatedly         | Token expired/revoked — reconnect (Claude refreshes automatically when refresh is allowed).                                                                                                  |
| Consent page: “Unknown OAuth client”          | DB was reset after registration; reconnect to re-register.                                                                                                                                   |
| Token exchange `invalid_grant`                | Code expired (10 min), reused, redirect mismatch, or PKCE verifier ≠ challenge (verifier must be 43–128 chars). Restart the connect flow.                                                    |
| Tool error “Missing required scope: …”        | Reconnect and grant that scope at consent.                                                                                                                                                   |
| `approve_content` fails as member             | Approval needs owner/admin role too — Claude should leave it pending.                                                                                                                        |
| Claude claims success but dashboard unchanged | Claude hallucinated; the server instructions forbid this — report it as a bug with the conversation transcript.                                                                              |

## 9. Security notes

- Claude authenticates with short-lived Outpost OAuth tokens bound to your
  account, workspace, company, and scopes — never with Supabase keys
  (see [MCP_SETUP.md](MCP_SETUP.md) §8). Revoke access anytime via
  `POST /oauth/revoke` (authenticated with `client_id`, plus `client_secret`
  for confidential clients); reconnecting re-authorizes.
- Approval in chat is the explicit human gate: nothing becomes `approved`
  without `approve_content` succeeding, and nothing is published by
  Outpost in this phase.
