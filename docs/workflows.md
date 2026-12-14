# Central Marketing Orchestrator

Phase 9 coordinates the nine Python specialists from TypeScript:
workflow initialization, decomposition, dependency-aware scheduling
(sequential + parallel batches), retries/timeouts, pause/resume/cancel,
approval checkpoints, result aggregation, and audit logging. Claude
remains the conversational/planning layer; the orchestrator is the
durable execution engine underneath MCP.

## 1. Lifecycle & persistence

Run statuses: `created → planned → running → completed | failed |
cancelled`, with `paused` and `awaiting_approval` as resumable pauses.
Task statuses: `pending → running → succeeded | failed | skipped |
cancelled`, plus `awaiting_approval` for gates.

Migration `20261211160000_workflow_orchestration.sql` creates
`workflow_runs` (type, status, input, idempotency key, creator,
timestamps, error) and `workflow_tasks` (step key, specialist, task type,
dependencies, structured input, stored output, attempts, errors,
timestamps), tenant-scoped with Phase 2 RLS policies. The engine talks to
a `WorkflowRepository` port (`apps/api/src/workflows/repository.ts`);
the Supabase implementation scopes every query by the
membership-resolved workspace/company.

## 2. Engine (`apps/api/src/workflows/orchestrator.ts`)

- **Planning**: `createWorkflow` resolves tenancy, dedupes by
  `(company, idempotencyKey)`, loads company context, expands the
  definition into task rows (`planned`), and launches execution in the
  background. MCP/HTTP calls return immediately with the run snapshot —
  poll `get_workflow_status`.
- **Scheduling**: each loop iteration reads fresh state, computes
  ready tasks (all dependencies `succeeded`), and executes the ready
  batch concurrently with `Promise.all`. Dependents never start before
  prerequisites succeed. Approval gates stop the loop (see §4).
- **Retries/timeouts/abort**: each task gets `maxAttemptsPerTask` (persisted on
  `workflow_runs`, default 2, 1–5 via input) with a per-attempt timeout
  (default 30s). `AbortSignal` propagates from `WorkflowOrchestrator` through
  `AgentsClient` to `fetch`, aborting in-flight specialist HTTP requests on
  timeout, cancellation, or server shutdown. Retries use bounded exponential
  backoff with equal jitter (default 250ms base, 5,000ms cap) for transient
  failures (`TIMEOUT`, `NETWORK_ERROR`, HTTP 408/429/5xx) and never retry
  validation (HTTP 400/404/422, deterministic Python schema/field errors) or
  authorization (HTTP 401/403) failures.
- **Startup recovery**: on process boot, `recoverInterruptedRuns()` inspects
  persisted `running` runs (`paused`, `awaiting_approval`, `planned`, and terminal
  runs remain untouched). Succeeded tasks keep their persisted outputs and never
  re-execute; ambiguous in-flight `running` tasks follow explicit recovery rules
  (promote completed outputs, idempotently requeue within remaining attempts, or
  fail when attempts are exhausted). Graceful `shutdown()` aborts active HTTP
  fetches while leaving `running` DB state intact for the next instance.
- **Auditability**: workflow lifecycle transitions, retry scheduling, recovery
  sweeps, and approval decisions persist to `audit_logs` and are returned with
  run status/results scoped to the caller's company.
- **Failure**: exhausted or non-retryable failures mark the task `failed`;
  dependents cascade to `skipped`; the run ends `failed`.
- **Pause/resume/cancel**: pause is checked between batches (a running batch
  finishes, then the run parks as `paused`); cancel aborts active specialist HTTP
  calls, marks pending/running/awaiting tasks `cancelled`, and stops scheduling.
- **Step kinds**: `specialist` (Python call), `memory` (brand-context +
  memory search via `MemoryService`), `synthesis` (deterministic
  aggregation of dependency outputs with merged evidence/recommendations),
  `approval` (human gate).
- **Context passing**: step inputs are built from the onboarding context
  snapshot and prior task outputs (snake_case wire shape for Python);
  only relevant sections are forwarded per step.

## 3. Workflow definitions (`workflows/definitions.ts`)

| Type                          | Steps (deps)                                                                            |
| ----------------------------- | --------------------------------------------------------------------------------------- |
| `market_opportunity_analysis` | market + AI literacy (parallel) → positioning → synthesis                               |
| `company_positioning`         | market → competitors → positioning → storytelling                                       |
| `gtm_strategy`                | market → positioning → GTM → {growth, measurement} (parallel)                           |
| `content_strategy`            | memory → storytelling → positioning validation (audit) → brief → **human review gate**  |
| `growth_experiment`           | hypotheses → sales funnel → prioritization → measurement → results tracking (synthesis) |

## 4. Approval checkpoints

The `content_strategy` workflow ends at a `human_review` gate: the run
parks as `awaiting_approval` with the brief persisted. Resuming requires
an explicit decision — `resume_workflow {approved: true, note?}` records
the approver on the gate task and completes the run; `approved: false` cancels
the run with the note as the reason. An in-run improve-and-rerun loop over
deterministic specialists is intentionally out of scope (see
[ADR 0013](adrs/0013-workflow-reliability-and-terminal-approval-gate.md)).
This is the same gate pattern to use before promoting content to approved,
saving verified memory, publishing, or any irreversible external action (none of
which the orchestrator performs itself today): such steps must be modeled as
approval steps and never executed automatically.

## 5. Access surfaces

- **Service**: `WorkflowOrchestrator` (`createWorkflow`, `listWorkflows`,
  `listDefinitions`, `getStatus`, `getResults`, `pauseWorkflow`,
  `resumeWorkflow`/`approveWorkflow`, `cancelWorkflow`,
  `recoverInterruptedRuns`, `shutdown`, `listSpecialists`,
  `executeToCompletion`).
- **HTTP**: `GET /api/v1/workflows/definitions`, `GET /api/v1/workflows`,
  `POST /api/v1/workflows`, `GET /api/v1/workflows/:id`,
  `GET /api/v1/workflows/:id/results`, `POST …/pause|resume|cancel`
  (Supabase Bearer auth; company resolved server-side; `503` when
  unconfigured).
- **Dashboard**: `/workflows` (`WorkflowsPage`) lists runs with status/type
  filters, starts workflows from server definitions, polls active step progress,
  inspects task inputs/outputs/audit logs, loads deliverables, and exposes pause,
  resume, cancel, and approval checkpoint controls.
- **MCP** (31 tools total): `execute_marketing_workflow` (`workflows:run`,
  non-blocking), `get_workflow_status` / `get_workflow_results`
  (`context:read`), `pause_workflow` / `resume_workflow` /
  `cancel_workflow` (`workflows:run`; resume carries the approval
  decision), `get_available_specialists` (`context:read`). Execution is
  backgrounded; clients poll status/results.

## 6. Testing

- `apps/api/src/workflow.test.ts` (18 tests): dependency ordering, parallel
  barrier execution, retry with bounded exponential backoff + jitter,
  non-retryable validation/auth errors, timeout & cancel `AbortSignal`
  propagation, restart recovery preserving succeeded tasks and failing exhausted
  ambiguous tasks, graceful shutdown, audit trail persistence, list/definitions
  HTTP routes, idempotency, and cross-company isolation.
- `apps/api/src/agentsLiveIntegration.test.ts` (2 tests): live TypeScript
  `AgentsClient` over HTTP to the real Python FastAPI (`uvicorn`) service,
  real `401` non-retryable auth enforcement, and HTTP `AbortSignal` socket
  cancellation.
- `apps/web/src/pages/WorkflowsPage.test.tsx` (3 tests): dashboard start modal,
  factual progress, task details, results, audit timeline, pause/cancel/filters,
  and approval checkpoints.
