# Engineering Conventions

## 1. TypeScript (`apps/web`, `apps/api`, `packages/*`)

- **Strictness:** All TypeScript projects extend `tsconfig.base.json` with `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`, and `noImplicitOverride: true`.
- **Module System:** ESM (`"type": "module"`) across all packages. Node packages (`apps/api`, `packages/*`) use `NodeNext` resolution; `apps/web` uses Vite `Bundler` resolution.
- **Boundary Validation:** Every HTTP request body, query parameter, environment variable object, and MCP tool argument MUST be parsed through a `zod` schema before use.
- **Error Handling:** Return structured JSON errors (`{ error: { code, message, requestId, details? } }`). Never leak stack traces or environment secrets in production responses.
- **Formatting & Linting:** Prettier + ESLint 9 (`typescript-eslint` strictTypeChecked). Zero warnings allowed on `react-refresh` or unused symbols before merging.

## 2. Python (`apps/agents`)

- **Typing & Schemas:** Python `>=3.12` with full type annotations checked by `mypy --strict` (configured in `pyproject.toml`). All FastAPI inputs/outputs use Pydantic v2 `BaseModel`.
- **Lint & Format:** Managed via `ruff` (`check` and `format`).
- **AI Constraint Enforcement:** `apps/agents` must never depend on `anthropic`, `openai`, or any external LLM client package. Specialists are pure deterministic logic over structured inputs.

## 3. Database & Migrations (`supabase/`)

- All schema changes MUST be committed as sequential SQL migrations under `supabase/migrations/<YYYYMMDDHHMMSS>_<name>.sql`.
- Every tenant-owned table MUST enable Row Level Security (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY;`) in the same migration that creates the table.
- Policies must derive authorization from `auth.uid()` via workspace/company membership tables—never from unverified client headers.
- `supabase/seed.sql` is for safe local development data only and must never contain real credentials or production tokens.

## 4. Logging & Observability

- Use structured JSON logs in `apps/api` and `apps/agents`.
- Redact keys matching `authorization`, `token`, `secret`, `password`, `apiKey`, `service_role`, and `cookie` before writing logs.
- Include `requestId` correlation across `apps/api` and `apps/agents`.

## 5. Testing Standards

- **Unit tests:** Pure domain logic, Zod/Pydantic schemas, specialist calculations, and redaction utilities.
- **Integration tests:** Hono HTTP routes (`app.request(...)`), FastAPI endpoints (`TestClient`), and RLS/membership verification checks.
- **End-to-end tests:** Full user + MCP flows introduced alongside vertical product slices in subsequent phases.
- **No fake passes:** Tests must assert real behavior and run against the exact built/source code after final edits.
