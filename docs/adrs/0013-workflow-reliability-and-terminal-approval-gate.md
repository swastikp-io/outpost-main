# ADR 0013: Workflow Reliability, Recovery, and Intentional Terminal Approval Gate

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

Phase 9 introduced `WorkflowOrchestrator` (`apps/api/src/workflows/orchestrator.ts`) with five deterministic DAG workflow definitions (`market_opportunity_analysis`, `company_positioning`, `gtm_strategy`, `content_strategy`, `growth_experiment`). The architecture audit identified reliability gaps:

1. Timeouts used `Promise.race` without passing an `AbortSignal` to `AgentsClient`, leaving HTTP requests running in the background; `cancelWorkflow` left running tasks un-aborted.
2. Retries occurred immediately without backoff or jitter and did not distinguish non-retryable validation/authorization errors from transient upstream failures.
3. Interrupted `running` workflows remained parked indefinitely after a server restart or deploy, and `maxAttemptsPerTask` lived only in process memory.
4. State transitions wrote logs and task records, but not durable rows into `audit_logs`.
5. `content_strategy` ends at a terminal `human_review` checkpoint: approving completes the run, while rejecting cancels it.

## Decisions

1. **Abort propagation through `AgentsClient`:**
   - Every task attempt creates an `AbortController` linked to both the run-level controller (`cancelWorkflow`), the orchestrator shutdown controller, and the per-attempt timeout timer, passing `{ signal, timeoutMs }` to `AgentsClient.execute`.
   - `AgentsClientError` classifies `ABORTED` (external signal), `TIMEOUT`, `NETWORK_ERROR`, and `HTTP_ERROR` with exact HTTP status codes.
   - `shutdown()` aborts active specialist HTTP fetches so sockets close cleanly during process termination while leaving DB rows in `running` for the next instance to recover.

2. **Bounded exponential backoff with jitter & error classification:**
   - Default limits (`WORKFLOW_RETRY_DEFAULTS`): `defaultMaxAttempts = 2` (capped at `5`), `defaultTaskTimeoutMs = 30_000`, `baseBackoffMs = 250`, `maxBackoffMs = 5_000`.
   - `computeBackoffDelayMs` applies equal jitter (`[0.5 * capped, capped]`, never exceeding `maxBackoffMs`) where `capped = min(maxBackoffMs, baseBackoffMs * 2^(attempt - 1))`.
   - **Retryable:** `TIMEOUT`, `NETWORK_ERROR`, HTTP `408` / `429` / `5xx`, and transient specialist failures.
   - **Non-retryable:** Cancellation/shutdown aborts, HTTP `401` / `403` authorization errors, HTTP `400` / `404` / `422` validation/client errors, `ZodError`, and deterministic Python validation limitations (`Invalid structured_input:`, `Unsupported task_type`, `requires input field(s):`).

3. **Startup recovery from persisted state:**
   - Migration `20261214010000_workflow_reliability.sql` persists `max_attempts_per_task` on `workflow_runs` alongside `context_snapshot` and active-run/audit indexes.
   - At server startup (`index.ts`), `orchestrator.recoverInterruptedRuns()` inspects persisted runs in `running` state (`paused`, `planned`, `awaiting_approval`, and terminal runs are untouched):
     - Tasks already marked `succeeded` preserve their persisted outputs and are never re-executed.
     - Ambiguous in-flight `running` tasks promote immediately if a `succeeded` output already exists, otherwise requeue to `pending` (keeping `attempts` intact) when `attempts < maxAttemptsPerTask` for idempotent steps, or transition to `failed` if attempt budget is exhausted or step policy forbids re-execution.

4. **Durable workflow auditability:**
   - State transitions (`workflow.created`, `workflow.started`, `workflow.paused`, `workflow.resumed`, `workflow.awaiting_approval`, `workflow.approval_granted`, `workflow.approval_rejected`, `workflow.cancelled`, `workflow.recovered`, `workflow.task_retry_scheduled`, `workflow.task_failed`, `workflow.completed`, `workflow.failed`) persist into `public.audit_logs` via `WorkflowRepository.recordAudit` and are exposed in run status/results queries scoped by company.

5. **Intentional terminal approval gate (no in-run improve-and-rerun loop):**
   - We reviewed `content_strategy`'s `human_review` checkpoint and decided **not** to add an in-run improve-and-rerun loop that rewinds earlier tasks inside an existing run.
   - Rationale:
     - **Determinism:** Python specialists (`ADR 0009`) are deterministic pure functions over structured inputs and company context (`uses_external_llm: false`). Re-running upstream steps (`technical_translator`, `content_auditor`) with unchanged inputs produces identical outputs, and free-text reviewer feedback has no generative LLM interpreter in the Python layer.
     - **DAG & provenance integrity:** Preserving an append-only acyclic DAG per `runId` keeps task attempts, stored `structuredInput`, evidence citations, `workflow_outcomes`, and `audit_logs` unambiguous—one `runId` represents one immutable execution attempt of a workflow graph.
     - **Iteration model:** When a brief is rejected (`approved: false`), the run transitions to `cancelled` with the reviewer's `note` recorded in both the gate task and `audit_logs`. Users iterate either conversationally with Claude Desktop using the stored outputs/feedback and edit drafts directly in the Content Library (`ADR 0006`), or by launching a new workflow run with updated structured inputs.

## Consequences

- Restarts and deploys safely resume interrupted `running` workflows without duplicating succeeded steps or exceeding `maxAttemptsPerTask`.
- Live cancellation and timeouts close downstream specialist HTTP requests immediately.
- If a future workflow introduces non-deterministic steps or structured reviewer revisions inside a run, an explicit step-level `recoveryPolicy = "fail_if_ambiguous"` and a new versioned workflow definition or child run linked via `parent_run_id` should be introduced rather than mutating completed task history in place.
