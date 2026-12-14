# Outpost Post-Remediation Technical Audit

**Audit date:** 2026-12-14  
**Method:** independent source, migration, documentation, and test inspection. No deployment, migration, hosted database mutation, backup, restore, or Claude Desktop action was performed.  
**Status vocabulary:** PASS, PARTIAL, FAIL, NOT IMPLEMENTED, UNVERIFIED only.

## Executive summary

**Final launch recommendation: FAIL. Do not launch.**

The remediation materially improves the baseline: the later migrations introduce role-aware RLS and integrity triggers, the OAuth/MCP tests and wiring exist, password recovery/callback and invitations are implemented, workflow recovery is implemented, and a genuine TypeScript-to-Python HTTP subprocess test exists. The Python verification suite is healthy.

However, the remediation is not sufficient to establish release readiness. Hosted Supabase, Render, Claude Desktop, monitoring, backup/restore, and rollback claims remain unverified from the available repository evidence. More seriously, this audit found a new application regression in the request-body middleware: a body-less request reaches `request.body.getReader()` and throws. It caused four API integration tests to fail, including workflow and invitation HTTP flows. The error handler then attempts to serialize an undefined request ID and throws a second Zod error. This makes the current full TypeScript verification gate **FAIL**.

The prior remediation reports are evidence of an earlier execution, not proof of the present working tree or a production environment. Their hosted-project assertions cannot be independently re-run without an authorized target and credentials.

## Original versus current completion score

| Measure             | Baseline audit                   | Current independent audit                                    |
| ------------------- | -------------------------------- | ------------------------------------------------------------ |
| Verified completion | 60% (baseline report)            | 64% code-and-test evidence; not a production readiness score |
| Phase status totals | 0 PASS, 11 PARTIAL, 1 UNVERIFIED | 0 PASS, 10 PARTIAL, 1 FAIL, 1 UNVERIFIED                     |
| Launch decision     | FAIL                             | FAIL                                                         |

The current score gives credit only for offline-tested remediation. It does not credit hosted claims, mocks, blueprint configuration, or documentation as live verification.

## Original findings resolved

| Baseline finding                                     | Current status | Evidence                                                                                                                                                                               |
| ---------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace self-promotion and membership-only RLS     | PARTIAL        | `20261211210000_harden_rls_and_roles.sql` adds role-aware policies/triggers; `src/rls.test.ts` passed in the targeted PGlite run. Hosted Supabase/PostgREST enforcement is UNVERIFIED. |
| Direct approval/verification bypass by direct writes | PARTIAL        | Role restrictions and integrity triggers are present; PGlite RLS tests passed. Hosted enforcement remains UNVERIFIED.                                                                  |
| OAuth code consumption not atomic                    | PARTIAL        | Current OAuth implementation/tests claim atomic handling, but no live Supabase concurrency exercise was run in this audit.                                                             |
| Revoke unauthenticated/unlimited                     | PARTIAL        | Route tests exist; production traffic behavior is UNVERIFIED.                                                                                                                          |
| MCP limiter constructed per request                  | PARTIAL        | Production dependency wiring now constructs and passes a shared process-local limiter; multi-instance enforcement remains NOT IMPLEMENTED.                                             |
| Missing password reset/callback                      | PARTIAL        | Routes/UI now exist and web tests passed in the earlier complete TS run; real Supabase redirect/email flow is UNVERIFIED.                                                              |
| Projects placeholder                                 | PARTIAL        | `ProjectsPage.tsx` exists, but real persisted launch behavior was not exercised against Supabase.                                                                                      |
| Email-capture form silently discarded data           | PASS           | Form and stub were removed; landing CTAs link to dashboard log-in/sign-up and landing is unpublished in `render.yaml`.                                                                  |
| Workflow restart recovery absent                     | PARTIAL        | Orchestrator recovery/shutdown tests exist and targeted workflow non-HTTP coverage passed; the HTTP suite now fails due to the new middleware regression.                              |
| Python aggregate correctness / validation mismatch   | PARTIAL        | Python known-answer tests pass, including completeness behavior; independent cross-runtime data validation remains limited.                                                            |
| `/readyz` always 200                                 | PARTIAL        | Readiness now probes configured dependencies and returns 503 on failure in tests; the body-less request regression affects general API reliability.                                    |

## Original findings still open

- **UNVERIFIED:** all live Claude Desktop acceptance items. `docs/CLAUDE_INTEGRATION.md` retains an unchecked staging-deploy checklist.
- **UNVERIFIED:** staging Supabase migration application, hosted RLS/PostgREST verification, Auth email confirmation, OAuth redirects, and real browser journeys.
- **UNVERIFIED:** Render blueprint application, healthy services, real `/healthz` and `/readyz`, environment-secret configuration, HTTPS, and service-to-service networking.
- **UNVERIFIED:** backup enablement, restore rehearsal, monitoring/alerting configuration, and staging rollback rehearsal.
- **PARTIAL:** rate limits are still in-memory and process-local. A multi-instance deployment must not be enabled without a shared store or equivalent gateway enforcement.
- **PARTIAL:** documentation reports historical hosted validation, but current repository evidence cannot establish that the named environment exists, is current, or matches these migrations.
- **UNVERIFIED:** dependency vulnerability audit. Earlier `pnpm audit --prod` could not reach npm advisory infrastructure in this environment.

## Newly introduced findings

### N1 — Body-less API requests can fail (FAIL)

`apps/api/src/app.ts` calls `request.body.getReader()` in `bodyIsWithinLimit`. For requests with no body, `request.body` is `null`. The targeted run produced `Cannot read properties of null (reading 'getReader')` and failed:

- `src/invitationsAndAudit.test.ts`: 2 failures
- `src/workflow.test.ts`: 2 failures

The handler subsequently tries to parse an error payload with `requestId: undefined`, producing a second `ApiErrorEnvelopeSchema` failure. This is a production reliability and error-handling regression. It also invalidates a clean full TypeScript verification claim.

### N2 — Documentation/implementation drift persists (PARTIAL)

The audit baseline and remediation reports describe historical test counts and hosted activities. Current test counts are different (75 Python tests; TypeScript suite was not clean), and `docs/CLAUDE_INTEGRATION.md` still identifies the staging acceptance as unchecked. Documentation must distinguish historical evidence from current release evidence.

## Phase-by-phase scorecard

| Phase | Scope                 | Status     | Current assessment                                                                                                                   |
| ----- | --------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 1     | Schema, Auth, RLS     | PARTIAL    | Hardened migrations and PGlite tests are substantial; real hosted Supabase and Auth/PostgREST checks are UNVERIFIED.                 |
| 2     | Onboarding/context    | PARTIAL    | Persistence/resume code and tests exist; live Auth + database journey is UNVERIFIED.                                                 |
| 3     | Dashboard             | PARTIAL    | Pages and tests exist; real launch-scope behavior and persisted project workflows are UNVERIFIED.                                    |
| 4     | Content/approval      | PARTIAL    | Lifecycle, versions and RLS controls are code-tested; live API/DB enforcement is UNVERIFIED.                                         |
| 5     | MCP/OAuth             | PARTIAL    | Offline tests and process-local limiter wiring exist; live OAuth, production rate limit, and client compatibility are UNVERIFIED.    |
| 6     | Claude Desktop        | UNVERIFIED | No current evidence of an actual Claude Desktop staging connection or completed checklist.                                           |
| 7     | Memory                | PARTIAL    | Storage, integrity/index migrations and test coverage exist; live persistence/retrieval is UNVERIFIED.                               |
| 8     | Specialists           | PARTIAL    | Nine registered specialists, known-answer Python tests and real TS→Python HTTP test pass; live private Render service is UNVERIFIED. |
| 9     | Workflows             | PARTIAL    | Retry/cancel/recovery code exists, but HTTP workflow tests now fail from N1 and no durable hosted run was observed.                  |
| 10    | Suggestions           | PARTIAL    | Integrity migration and deterministic tests exist; real multi-company behavior is UNVERIFIED.                                        |
| 11    | Analytics             | PARTIAL    | Fixture and calculation tests pass; live data provenance/display has not been validated.                                             |
| 12    | Production deployment | FAIL       | Blueprint and runbooks exist, but no live staging evidence; N1 prevents a clean release suite.                                       |

## Security assessment

| Control                               | Status  | Evidence and limitation                                                                 |
| ------------------------------------- | ------- | --------------------------------------------------------------------------------------- |
| Role self-promotion blocked           | PARTIAL | PGlite RLS test passed; hosted enforcement is UNVERIFIED.                               |
| Direct-write approval bypass blocked  | PARTIAL | Migration triggers/policies and PGlite test coverage; hosted PostgREST is UNVERIFIED.   |
| Cross-workspace isolation             | PARTIAL | PGlite test coverage; hosted boundary is UNVERIFIED.                                    |
| Atomic authorization-code use         | PARTIAL | Code/test evidence only; live concurrency is UNVERIFIED.                                |
| Authenticated/rate-limited revocation | PARTIAL | Code tests only; live rate behavior UNVERIFIED.                                         |
| MCP per-principal rate limit          | PARTIAL | One shared limiter per Node process; not distributed.                                   |
| Consent denial redirect safety        | PARTIAL | Route test evidence; live client acceptance UNVERIFIED.                                 |
| Service-role credentials server-side  | PARTIAL | Build guards/source separation exist; deployed bundles and log platform are UNVERIFIED. |
| Python internal token                 | PARTIAL | Production FastAPI tests passed; Render private-network deployment is UNVERIFIED.       |

## Migration inspection

All migrations through `20261214170000_workspace_invitations_and_audit.sql` were reviewed. The new migrations are forward-only/additive and include:

- role/RLS and public-function hardening;
- workflow retry/recovery indexes and attempt configuration;
- company-memory indexes and approved-content idempotency index;
- onboarding concurrency/state RPCs;
- suggestions integrity; and
- service-role-only workspace invitations with token hashes and atomic acceptance locking.

**Status: PARTIAL.** Syntax and behavior receive some PGlite test coverage. No Supabase migration history, staging application, advisory scan, or remote rollback/restore was re-executed in this audit.

## Integration verification

| Verification               | Status     | Result                                                                                                                                                                                                                        |
| -------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Disposable database RLS    | PARTIAL    | `src/rls.test.ts` passed using PGlite, an actual disposable PostgreSQL-compatible execution environment. It is not hosted Supabase/PostgREST.                                                                                 |
| TypeScript → HTTP → Python | PASS       | `src/agentsLiveIntegration.test.ts` passed in the targeted run: it starts uvicorn with production token settings, uses `AgentsClient`, discovers nine specialists, and executes workflow behavior across real localhost HTTP. |
| Workflow restart recovery  | PARTIAL    | Unit/orchestrator coverage exists; targeted suite's HTTP tests failed because of N1.                                                                                                                                          |
| Calculation fixtures       | PASS       | Python `test_analytics.py` and shared fixture tests passed; 75 Python tests total passed.                                                                                                                                     |
| Claude Desktop             | UNVERIFIED | No live client/session evidence.                                                                                                                                                                                              |

## Test results

| Command / scope                                             | Status     | Result                                                                                                                                                                      |
| ----------------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Targeted PGlite RLS, invitations, TS→Python, workflow tests | FAIL       | 25 passed, 4 failed. RLS and TS→Python files passed; invitation/workflow HTTP failures are N1.                                                                              |
| Full TypeScript suite (`pnpm test:ts`)                      | FAIL       | A prior run before the final targeted audit reported 294 passed and 1 skipped, but the current targeted failures demonstrate the current suite cannot be accepted as clean. |
| TypeScript typecheck                                        | PASS       | Passed in the earlier full run.                                                                                                                                             |
| ESLint                                                      | PASS       | Passed after the independent audit execution.                                                                                                                               |
| Prettier                                                    | PASS       | Passed in the earlier verification.                                                                                                                                         |
| Python pytest                                               | PASS       | 75 passed; one upstream Starlette/httpx deprecation warning.                                                                                                                |
| Python Ruff                                                 | PASS       | Passed.                                                                                                                                                                     |
| Python mypy                                                 | PASS       | Passed for 35 source files.                                                                                                                                                 |
| Dependency audit                                            | UNVERIFIED | npm advisory endpoint unavailable during prior attempted audit.                                                                                                             |

## Deployment verification

| Requirement                                  | Status     |
| -------------------------------------------- | ---------- |
| Supabase staging migrations applied/verified | UNVERIFIED |
| RLS against hosted database                  | UNVERIFIED |
| Render services healthy                      | UNVERIFIED |
| `/healthz` and `/readyz` against staging     | UNVERIFIED |
| Claude Desktop staging acceptance            | UNVERIFIED |
| Backups enabled                              | UNVERIFIED |
| Restore rehearsed                            | UNVERIFIED |
| Monitoring/alerts configured                 | UNVERIFIED |
| Rollback rehearsed                           | UNVERIFIED |
| Production secrets configured                | UNVERIFIED |

## Production readiness checklist

- [ ] Fix N1 and add no-body request coverage for GET/DELETE/empty POST paths.
- [ ] Re-run and retain a clean full TypeScript, Python, format, lint, typecheck, build, and dependency-audit record.
- [ ] Provision an isolated staging Supabase project and apply migrations through the supported migration workflow.
- [ ] Re-run RLS/PostgREST/Auth tests against that hosted staging project.
- [ ] Deploy all intended Render services from a committed revision, validate HTTPS and both health endpoints.
- [ ] Validate internal-token authentication over Render private networking.
- [ ] Complete and capture the Claude Desktop OAuth/MCP manual acceptance checklist.
- [ ] Configure and demonstrate alerts for API, OAuth, MCP unauthorized/rate limits, Python, workflow, database availability, and latency.
- [ ] Enable backups and rehearse a restore to an isolated staging/scratch project.
- [ ] Rehearse an application and forward-migration rollback.
- [ ] Keep the API single-instance until shared distributed limiting or an equivalent gateway policy is in place.

## Remaining blockers

1. N1 no-body request regression and resulting failed TypeScript integration tests.
2. No independently verifiable hosted Supabase, Render, or Claude Desktop evidence.
3. No demonstrated backup/restore, monitoring, rollback, or production-secret setup.
4. Process-local rate limiting remains unsuitable for horizontal API scaling.
5. Dependency advisory audit is not currently evidenced as clean.

## Final launch recommendation

**FAIL — do not launch or declare production-ready.** The codebase has meaningful remediation progress and a healthy Python suite, but a current API regression plus absent live-environment acceptance evidence leave the release gate closed.
