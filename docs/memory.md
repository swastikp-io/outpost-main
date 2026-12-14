# Company Memory System

Phase 7 + Memory Reliability hardening build persistent, structured company memory:
searchable, source-attributed intelligence Claude retrieves across separate
conversations. This is **not** a transcript dump — entries are typed,
confidence-scored, approval-gated memories with supersession for facts
that change. Retrieval uses indexed SQL filtering across `title`, `content`,
`source`, and `source_reference` without an unbacked embedding dependency (see §7).

## 1. Memory model

Migration `20261211150000_company_memory_system.sql` extends the Phase 5
`company_memory` table:

| Field                                    | Purpose                                                                |
| ---------------------------------------- | ---------------------------------------------------------------------- |
| `memory_type`                            | One of 12 categories (below)                                           |
| `title`, `content`                       | Short title + the fact/insight itself                                  |
| `source`, `source_reference`             | Where it came from + pointer to the record (call id, content id, URL…) |
| `confidence`                             | Creator-asserted 0..1                                                  |
| `approval_status`                        | `verified` / `user_approved` / `unverified` / `rejected`               |
| `supersedes_id` / `superseded_by`        | Replacement chain for changing facts                                   |
| `last_accessed_at`                       | Stamped on retrieval                                                   |
| `expiration_at`                          | Optional expiry; expired entries leave default retrieval               |
| `archived_at`                            | Archival (outdated) lifecycle                                          |
| `created_by`, `created_at`, `updated_at` | Ownership + audit basics                                               |

Categories: `company_fact`, `product_knowledge`, `icp_insight`,
`positioning_decision`, `brand_voice`, `approved_content`,
`customer_insight`, `competitor_intelligence`, `marketing_decision`,
`experiment_finding`, `user_preference`, `campaign_outcome`.

Approval semantics (the quality contract):

- **unverified** — hypothesis/proposal. Never present as fact.
- **user_approved** — insight the user explicitly approved (dashboard
  approve, or an explicit Claude save instruction).
- **verified** — confirmed fact; requires owner/admin (dashboard verify
  or a verified save by owner/admin). Approved-content ingestion lands
  here because approval itself is the verification event.
- **rejected** — dismissed proposal; excluded from default retrieval.

Default retrieval excludes rejected, archived, superseded, and expired
entries (`includeOutdated=true` opts back in for audits).

## 2. Ingestion paths

All paths funnel through `MemoryService.saveCompanyMemory` permission and
validation checks — there is no back-door writer:

| Source                      | How it enters                                                                                                                                                                                                                                                    |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Explicit Claude save        | `save_company_memory` MCP tool (user asked Claude to remember it)                                                                                                                                                                                                |
| Approved content            | Automatic: `ContentService` approval hook calls `ingestApprovedContent` (deduped per content version via `source_reference=content:<id>:v<n>` and `company_memory_approved_content_source_uidx`; failures log + write `memory.ingestion_failed` to `audit_logs`) |
| Structured research outputs | `save_company_memory` with `source`/`source_reference` pointing at the research artifact                                                                                                                                                                         |
| Completed workflows         | Future workflow runner calls `saveCompanyMemory` with `source=workflow:<id>`                                                                                                                                                                                     |
| User-approved decisions     | Dashboard approve (`unverified → user_approved`) or Claude save with `approvalStatus: user_approved` at the user's explicit instruction                                                                                                                          |

Conversation statements are **not** automatically knowledge: a memory
exists only when one of these paths runs.

## 3. Service layer (`apps/api/src/memory/`)

`MemoryService` over a `MemoryRepository` port (Supabase implementation in
`supabaseRepository.ts`; structured ILIKE/equality filters pushed directly to
SQL, partial indexes in `20261214120000_company_memory_reliability.sql`, tenancy
from membership resolution, role returned with the tenant):

```ts
getCompanyMemory(userId)                             // active entries
searchCompanyMemory(userId, filter)                  // q (title/content/source/ref)/type/status/outdated/limit/offset
getRelevantBrandContext(userId, { q })               // SQL-filtered brand_voice + positioning, verified/user_approved only (max 10)
getRelevantContentExamples(userId, { platform, q })  // via ContentService (approved only)
saveCompanyMemory(userId, input)
updateCompanyMemory(userId, id, input, presentKeys?)
supersedeCompanyMemory(userId, id, input)            // new entry + old marked superseded
approveMemory / verifyMemory / rejectMemory / archiveMemory
ingestApprovedContent(userId, item)                  // idempotent approved-content ingestion + audit visibility
```

Auditability: every mutation emits an `audit_logs` record
(`memory.saved`, `memory.updated`, `memory.approved`, `memory.verified`,
`memory.rejected`, `memory.archived`, `memory.superseded`, `memory.ingested`,
and `memory.ingestion_failed`).

Permissions: viewer = read-only; member+ = save/update/supersede/approve/
reject/archive; owner/admin additionally = `verify` and saving with
`approvalStatus: verified`. Cross-company ids return
`404 CONTENT_NOT_FOUND`.

## 4. MCP tools (18 total now)

New in this phase: `search_company_memory`, `get_relevant_brand_context`,
`get_relevant_content_examples`, `save_company_memory`,
`update_company_memory`, `supersede_company_memory`.
`get_company_memory` now accepts a `q` filter. Server instructions require
Claude to retrieve **relevant** memory (targeted filters, brand context
before writing) before content/positioning/campaign/competitive/strategy
work, to label unverified entries as hypotheses, and to save only
user-authorized knowledge with provenance. See
[CLAUDE_INTEGRATION.md](CLAUDE_INTEGRATION.md) and
[MCP_SETUP.md](MCP_SETUP.md).

## 5. Dashboard (`/marketing-memory`)

Real page (replaces the Phase 3 placeholder): browse with server-side
text/type/status filters and an “include outdated” toggle; type +
approval badges; confidence, source, and dates on every row; View dialog
with full provenance and supersession chain; create/edit/supersede modal
forms (validation shared with the API; server errors preserve input);
Approve / Verify / Reject / Archive behind confirmation dialogs. All data
flows through `GET/POST/PUT /api/v1/memory…` with the shared TanStack
cache (`lib/useMemory.ts`).

## 6. Testing

- **Shared schemas**: categories, sanitization, confidence bounds, search
  coercion (`includeOutdated` string handling).
- **Service** (`apps/api/src/memory.test.ts`): unverified-by-default saves
  with provenance, verified-save role gate, approve→verify flow, reject
  exclusion, supersession chains, expiry/archive exclusion, brand-context
  filtering (hypotheses excluded), approved-content ingestion + dedupe,
  last-accessed stamping, tenant isolation, viewer read-only.
- **HTTP**: 401/403/404/400, create→approve→verify flow, 503 unconfigured.
- **MCP/integration**: tool discovery (18 tools), memory save in one
  conversation retrieved in the next, approved-content ingestion visible
  via `search_company_memory`.
- **Dashboard**: browse/filter/approve-confirm/edit-error-preservation/
  create/view provenance.

Persistence-across-conversations is covered by the integration test's
fresh-client/fresh-token retrieval step.

## 7. Semantic retrieval assessment & known limitations

- **Why pgvector/embeddings are deferred:** Outpost's architecture deliberately
  avoids unrequested external LLM/embedding provider dependencies, and per-company
  curated memory is structured and small enough that indexed SQL filtering
  across `title`, `content`, `source`, and `source_reference` (supported by the
  partial and GIN full-text indexes in
  `20261214120000_company_memory_reliability.sql`) delivers deterministic recall
  without vector sync lag or hidden external API failures. Keyword/source
  retrieval remains the guaranteed primary & fallback path unless measured
  recall gaps later justify opt-in embeddings.
- `last_accessed_at` is stamped on read — high-frequency retrieval writes one
  small update per result set.
