# ADR 0010: Central Workflow Orchestrator in TypeScript

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

Phase 9 coordinates the nine Python specialists into multi-step marketing
workflows exposed through MCP. Requirements: durable persisted runs/tasks,
dependency-aware sequential + parallel execution, retries/timeouts,
pause/resume/cancel, approval checkpoints before irreversible or
approval-gated actions, idempotent submission, tenant isolation, and
non-blocking MCP calls (poll by run id).

## Decision

1. **Engine in `apps/api/src/workflows/` over a repository port.**
   `WorkflowOrchestrator` owns planning, scheduling, retries, and
   lifecycle transitions; persistence sits behind `WorkflowRepository`
   (Supabase implementation + in-memory tests). HTTP and MCP are thin
   adapters over the same service, mirroring the content/memory pattern.
2. **Definitions as data.** The five initial workflows are declarative
   step graphs (specialist / memory / synthesis / approval kinds) with
   per-step input builders that read the onboarding context snapshot and
   prior outputs. DAG validity is checked at module load.
3. **Batch scheduling.** Each loop iteration executes all ready tasks
   (dependencies succeeded) concurrently; approval gates park the run as
   `awaiting_approval` instead of executing. Failures cascade `skipped`
   to dependents and end the run `failed` after retries.
4. **Idempotent submission.** Optional client idempotency keys are
   unique per company (partial unique index); duplicates return the
   existing run. Background launches are deduplicated in-process.
5. **Approval is explicit data.** Resuming an awaiting gate requires
   `approved: true|false`; the decision, approver, and note persist on
   the gate task. The orchestrator never publishes or promotes content.

## Consequences

- Claude (via MCP) and the dashboard API share one execution engine with
  identical tenancy/permission semantics.
- Specialist failures are contained per task with persisted attempts and
  outputs, so partial progress remains inspectable after failures.
- Per-process background execution is the known scale limit; the
  repository port leaves room for a queue-backed executor later without
  touching workflow definitions or tool contracts.
