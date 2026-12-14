# Operations

## 1. Health & readiness

- API: `GET /healthz` (liveness: process can answer HTTP), `GET /readyz`
  (readiness: required configuration plus live authenticated Supabase and
  agents checks). `/readyz` returns 503 whenever a dependency is unavailable;
  it is intentionally not the Render restart health check.
  Render health checks use `/healthz` for both services.
- Agents: `GET /healthz` (deterministic-only invariant in payload).
- Logs are structured JSON lines with `requestId` correlation; security
  events use `oauth.*` / `mcp.*` / `workflow.*` event names.

## 2. Common incidents

| Symptom                                  | First checks                                                                                                                                                         |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API 503 `*_NOT_CONFIGURED`               | Env vars missing on the instance (`docs/ENVIRONMENT_VARIABLES.md`); restart after fixing.                                                                            |
| `/readyz` is 503                         | Read the boolean dependency fields: correct missing configuration or investigate the failing Supabase/agents service; do not mask it by changing the liveness check. |
| MCP 401 loops in Claude                  | Token expired/revoked (reconnect), issuer mismatch between `MCP_OAUTH_ISSUER` and the connector URL, or Host/Origin rejection (proxy must forward the public Host).  |
| Workflows stuck `running` after a deploy | In-process execution died with the old instance; rows persist — resume or cancel via API/MCP.                                                                        |
| Agents 401 from API                      | `AGENTS_INTERNAL_TOKEN` mismatch between services (regenerate/re-sync both).                                                                                         |
| 429s in production                       | Per-IP 300/min global limit or per-principal MCP limit hit; check `Retry-After` handling and whether a legit client is retry-looping.                                |

## 3. Deploy & rollback

See `docs/DEPLOYMENT.md` §§1–4. TL;DR: blueprint deploy from `render.yaml`;
rollback = Render previous deploy + forward-only DB migrations; **never**
edit applied migrations or run destructive SQL against production without
explicit authorization and a backup.

## 4. Backups

- Supabase: enable PITR/backups before first production migration; rehearse a
  restore to an isolated scratch project once and record its outcome. Follow
  `docs/DEPLOYMENT.md` §4; never restore in place or run a production restore
  without explicit incident authorization.
- Manual logical backup (pre-migration):
  `pg_dump` via Supabase connection string (`supabase db dump`) into
  release artifacts; verify with `pg_restore --list`.
- Render config is code (`render.yaml`); secrets live only in Render's
  env vault — losing them means rotating, not recovering from git.

## 5. Scaling notes

- `outpost-api` is stateless except in-process workflow execution and
  rate-limit windows; horizontal scaling needs a shared limiter/queue
  before enabling >1 instance (see `docs/SECURITY.md` §7).
- Agents are stateless and scale horizontally behind the private
  service; the API's `AGENTS_SERVICE_URL` pins the Render private host.
- Supabase connection pooling is handled by Supabase (PostgREST); the
  API holds no long-lived PG pool.
