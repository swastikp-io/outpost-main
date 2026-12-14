# Social Content Library

Phase 4 stores LinkedIn and X content produced through Claude Desktop (or
typed in the dashboard) in an approval-gated library. **Nothing publishes
automatically** — approval means a human explicitly approved the exact text
for the library; there is no publishing integration in this phase.

## 1. Lifecycle

```text
draft ──submit──▶ pending_approval ──approve (owner/admin)──▶ approved
  ▲                    │                                        │
  └──── edit body/type ┘◀──── edit body/type ──────────────────┘
any non-archived ──archive──▶ archived (terminal, read-only)
```

Rules enforced by `ContentService` (`apps/api/src/content/service.ts`):

- `create_content` always creates a **draft**. Approval-looking fields in
  the input (`status`, `approvedAt`, …) are ignored — drafts are never
  auto-promoted.
- `submit_for_approval`: `draft → pending_approval` only.
- `approve_content`: `pending_approval → approved` only, and only for
  workspace **owner/admin**. It stamps `approved_at`/`approved_by`.
- `update_content`: editing the body or type of a pending/approved item
  returns it to **draft** and clears the approval stamps (approved text can
  never silently change). Metadata-only edits keep the status. Archived
  items reject edits.
- **Archive retention policy (indefinite read-only archival):** Archived
  items (`status = 'archived'`) leave `approved` retrieval (`getApprovedContent`
  / `search_approved_content` / `GET /api/v1/content/approved`) and become
  terminal and read-only (`409 INVALID_TRANSITION` on edit, submit, approve, or
  re-archive). Any prior `approved_at`/`approved_by` stamps, `content_versions`
  snapshots, and `audit_logs` records are **retained indefinitely** for brand
  and compliance auditability. Permanent deletion is intentionally not exposed
  through REST routes, MCP tools, or the dashboard UI (database-level `DELETE` is
  restricted by RLS to `owner`/`admin` only for emergency DB maintenance).
- Every mutation appends a `content_versions` snapshot (body, type,
  resulting status, change note, actor, timestamp) and an `audit_logs`
  row (`content.created|updated|submitted|approved|archived`), so the
  approval history is fully reconstructable. A cross-tenant id returns
  `404 CONTENT_NOT_FOUND` — existence is never leaked.

## 2. Permissions

Resolved server-side per operation from `workspace_members`:

| Role          | Read/search/version history | Create/edit/submit/archive | Approve |
| ------------- | --------------------------- | -------------------------- | ------- |
| viewer        | yes                         | no (`403`)                 | no      |
| member        | yes                         | yes                        | no      |
| admin / owner | yes                         | yes                        | yes     |

No route accepts a `company_id`/`workspace_id` from the client; tenancy
comes from the verified user's first membership.

## 3. Data model

Migration `20261211130000_social_content_library.sql`:

- `approved_content` — current state: `workspace_id`, `company_id`,
  `platform` (`linkedin|x`), `body` (1–10000 chars), `content_type`
  (`post|thread|article|comment|reply`), `status`, `approved_at`,
  `approved_by`, `source_conversation_id` (Claude provenance, optional),
  `campaign_reference` (optional free text until projects exist),
  `current_version`, `created_by`, timestamps. A DB check keeps
  `approved_at`/`approved_by` consistent and requires both on `approved`.
- `content_versions` — append-only snapshots, unique
  `(content_id, version_number)`, with denormalized tenancy keys for RLS.
- **Database hardening (`20261211210000_harden_rls_and_roles.sql`):**
  Direct SQL/PostgREST access enforces role-aware RLS plus
  `approved_content_guard_write`: `viewer` is `SELECT`-only, `member` cannot set
  `status = 'approved'` or forge `approved_at`/`approved_by`, already-approved
  body/type/metadata cannot be mutated without returning to `draft`, and
  `content_versions` is append-only (`INSERT`/`UPDATE`/`DELETE` revoked from
  `authenticated`).

## 4. Service layer (MCP-ready)

`ContentService` is a transport-independent class over a `ContentRepository`
port (`apps/api/src/content/repository.ts`):

```ts
createContent(userId, input)
updateContent(userId, contentId, input, presentKeys?)
submitForApproval(userId, contentId)
approveContent(userId, contentId)
archiveContent(userId, contentId)
searchContent(userId, filter)
getApprovedContent(userId, platform?)
getContent(userId, contentId)
listVersions(userId, contentId)
```

The future MCP server maps tool calls onto these methods with the
authenticated user id — no business logic lives in HTTP controllers or
frontend components. Inputs are validated with the shared Zod schemas
(`packages/shared/src/content.ts`) inside the service as well as at the
HTTP boundary, so an MCP caller cannot bypass validation.

## 5. HTTP API (`apps/api/src/content/routes.ts`)

All require `Authorization: Bearer <Supabase access token>`; `503
SUPABASE_NOT_CONFIGURED` when Supabase env vars are missing.

| Endpoint                                                     | Operation             | Success |
| ------------------------------------------------------------ | --------------------- | ------- |
| `POST /api/v1/content`                                       | create (draft)        | 201     |
| `GET /api/v1/content?platform&status&q&from&to&limit&offset` | search                | 200     |
| `GET /api/v1/content/approved?platform`                      | approved library      | 200     |
| `GET /api/v1/content/:id`                                    | read one              | 200     |
| `GET /api/v1/content/:id/versions`                           | version history       | 200     |
| `PUT /api/v1/content/:id`                                    | update                | 200     |
| `POST /api/v1/content/:id/submit`                            | submit for approval   | 200     |
| `POST /api/v1/content/:id/approve`                           | approve (owner/admin) | 200     |
| `POST /api/v1/content/:id/archive`                           | archive               | 200     |

Errors use the standard envelope: `400 VALIDATION_FAILED` (with field
issues), `401`, `403 FORBIDDEN`, `404 CONTENT_NOT_FOUND` /
`COMPANY_NOT_FOUND`, `409 INVALID_TRANSITION`, `413` over 64 KiB.

## 6. Dashboard (`/content/linkedin`, `/content/x`)

Sidebar _Content library_ section links to both. Each page filters by its
platform server-side, uses URL-driven server-side pagination (`?page=`, 20 items
per page across more than 50 records), gates action controls using the trusted
`workspaceRole` (`owner`/`admin` for `Approve`, `member+` for drafts/edits/submit/archive,
read-only view for `viewer`), and provides:

- debounced text search, status filter, created-from/to date filters;
- list rows with body preview, status badge, type, created date,
  **approved date** (or “Not approved”), version number, campaign ref;
- _View_: full body, metadata grid, and version history (vN · status ·
  date · change note · snapshot body);
- _Edit_ (not archived): modal editor; server errors keep the dialog and
  the typed text intact;
- _New content_: creates a draft;
- _Submit for approval_ (draft), _Approve_ (pending, only after an explicit
  confirmation dialog), _Archive_ (with confirmation);
- loading skeletons, error-with-retry, and honest empty states.

Data flows through TanStack Query (`lib/useContent.ts`) against the
authenticated API only.

## 7. Testing & manual verification

Automated: shared schema tests; service tests against an in-memory
repository (lifecycle, role gates, approved-edit reset, invalid
transitions, cross-tenant 404s, viewer read-only, search filters);
HTTP integration tests (401/503/400/201/403/404, end-to-end
submit→approve→approved-list, versions, reference clearing); dashboard
tests (browse, search/status filters, view + history, edit-error
preservation, create draft, approve confirmation gate, empty state).

Manual against a real Supabase project: apply the migration, sign in,
create content on each platform page, submit → approve as owner, confirm
the approved timestamp/version history, edit the approved item (it returns
to draft), archive it, and confirm a second user cannot see it.

## 8. Known limitations

- No publishing, scheduling, or platform API integration (by design).
- `campaign_reference` is free text until the projects phase provides a
  real FK target.
- Supabase writes are sequential (item → version → audit) without a
  multi-statement transaction (PostgREST limitation); a mid-write failure
  can leave a version/audit gap, never a wrong approval state.
- Live-database RLS behavior shares Phase 2's caveat: verify against a
  real Supabase project (no CLI/Docker in the dev environment used here).
