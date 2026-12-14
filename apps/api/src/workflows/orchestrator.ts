import { randomUUID } from "node:crypto";
import {
  StartWorkflowInputSchema,
  WORKFLOW_RETRY_DEFAULTS,
  type AgentSpecialistDescriptor,
  type OnboardingState,
  type SpecialistExecutionRequest,
  type SpecialistExecutionResult,
  type WorkflowAuditLog,
  type WorkflowDefinitionSummary,
  type WorkflowRun,
  type WorkflowStatus,
  type WorkflowTask,
  type WorkflowType,
  type WorkspaceRole,
} from "@outpost/shared";
import { ZodError } from "zod";
import { AgentsClientError, type AgentsClientLike } from "../agents/client.js";
import { contextReferenceFromState } from "../agents/routes.js";
import type { MemoryService } from "../memory/service.js";
import type { OnboardingStore } from "../onboarding/store.js";
import {
  WORKFLOW_DEFINITIONS,
  summarizeWorkflowDefinitions,
  type StepBuildContext,
  type WorkflowStepDef,
} from "./definitions.js";
import { WorkflowDomainError, type WorkflowRepository, type WorkflowTenant } from "./repository.js";

const WRITE_ROLES: WorkspaceRole[] = ["owner", "admin", "member"];
const TERMINAL: WorkflowStatus[] = ["completed", "failed", "cancelled"];

export interface WorkflowSnapshot {
  run: WorkflowRun;
  tasks: WorkflowTask[];
  auditLogs?: WorkflowAuditLog[] | undefined;
}

export interface StartWorkflowOptions {
  workflowType: WorkflowType;
  input?: Record<string, unknown>;
  idempotencyKey?: string;
  maxAttemptsPerTask?: number;
  /** When false, only plan (status=planned) without launching execution. */
  start?: boolean;
}

export interface ListWorkflowsOptions {
  limit?: number | undefined;
  status?: WorkflowStatus | undefined;
  workflowType?: WorkflowType | undefined;
}

export interface RecoverWorkflowsOptions {
  waitForCompletion?: boolean | undefined;
}

export interface RecoveryReport {
  inspectedCount: number;
  recoveredRunIds: string[];
  skippedRunIds: string[];
  requeuedTaskKeys: Record<string, string[]>;
  failedRecoveryTaskKeys: Record<string, string[]>;
}

export interface WorkflowOrchestratorOptions {
  now?: () => Date;
  newId?: () => string;
  defaultMaxAttempts?: number;
  taskTimeoutMs?: number;
  retryBaseDelayMs?: number;
  retryMaxDelayMs?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  random?: () => number;
  onTaskCompleted?: (task: WorkflowTask) => void | Promise<void>;
  logEvent?: (event: string, fields: Record<string, unknown>) => void;
}

export interface FailureClassification {
  retryable: boolean;
  category:
    | "cancelled"
    | "shutdown"
    | "timeout"
    | "network"
    | "authorization"
    | "validation"
    | "client_error"
    | "upstream_transient"
    | "specialist_failure"
    | "transient_error";
}

class WorkflowAbortError extends Error {
  readonly reasonKind: "cancelled" | "shutdown" | "timeout";

  constructor(reasonKind: "cancelled" | "shutdown" | "timeout", message: string) {
    super(message);
    this.name = "WorkflowAbortError";
    this.reasonKind = reasonKind;
  }
}

export function computeBackoffDelayMs(
  attemptNumber: number,
  options: { baseDelayMs?: number; maxDelayMs?: number; random?: () => number } = {},
): number {
  const base = Math.max(0, options.baseDelayMs ?? WORKFLOW_RETRY_DEFAULTS.baseBackoffMs);
  const max = Math.max(base, options.maxDelayMs ?? WORKFLOW_RETRY_DEFAULTS.maxBackoffMs);
  const exponent = Math.max(0, attemptNumber - 1);
  const capped = Math.min(max, base * 2 ** exponent);
  if (capped <= 0) return 0;
  const rawRandom = (options.random ?? Math.random)();
  const unitRandom = Number.isFinite(rawRandom) ? Math.min(1, Math.max(0, rawRandom)) : 0.5;
  // Equal jitter bounds delay to [0.5 * capped, capped] and strictly <= maxDelayMs.
  return Math.round(capped * (0.5 + 0.5 * unitRandom));
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason instanceof Error
        ? signal.reason
        : new WorkflowAbortError("cancelled", "Sleep aborted."),
    );
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        signal?.reason instanceof Error
          ? signal.reason
          : new WorkflowAbortError("cancelled", "Sleep aborted."),
      );
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function isDeterministicValidationLimitation(limitation: string): boolean {
  return (
    limitation.startsWith("Invalid structured_input:") ||
    limitation.startsWith("Unsupported task_type") ||
    (limitation.startsWith("Task '") && limitation.includes("requires input field(s):"))
  );
}

export function classifyTaskFailure(
  error: unknown,
  result?: SpecialistExecutionResult,
): FailureClassification {
  if (error instanceof WorkflowAbortError) {
    if (error.reasonKind === "timeout") return { retryable: true, category: "timeout" };
    return { retryable: false, category: error.reasonKind };
  }
  if (error instanceof AgentsClientError) {
    if (error.code === "ABORTED") return { retryable: false, category: "cancelled" };
    if (error.code === "TIMEOUT") return { retryable: true, category: "timeout" };
    if (error.code === "NETWORK_ERROR") return { retryable: true, category: "network" };
    if (error.status === 401 || error.status === 403) {
      return { retryable: false, category: "authorization" };
    }
    if (error.status === 400 || error.status === 404 || error.status === 422) {
      return { retryable: false, category: "validation" };
    }
    if (error.status === 408 || error.status === 429 || error.status >= 500) {
      return { retryable: true, category: "upstream_transient" };
    }
    if (error.status >= 400 && error.status < 500) {
      return { retryable: false, category: "client_error" };
    }
  }
  if (error instanceof ZodError || error instanceof WorkflowDomainError) {
    return { retryable: false, category: "validation" };
  }
  if (error instanceof Error && error.message.includes("timed out after")) {
    return { retryable: true, category: "timeout" };
  }
  if (result?.executionStatus === "failed") {
    if (result.limitations.some(isDeterministicValidationLimitation)) {
      return { retryable: false, category: "validation" };
    }
    return { retryable: true, category: "specialist_failure" };
  }
  return { retryable: true, category: "transient_error" };
}

interface RunExecutionConfig {
  maxAttempts: number;
}

export class WorkflowOrchestrator {
  private readonly now: () => Date;
  private readonly newId: () => string;
  private readonly inFlight = new Map<string, Promise<void>>();
  private readonly runControllers = new Map<string, AbortController>();
  private readonly configs = new Map<string, RunExecutionConfig>();
  private readonly shutdownController = new AbortController();
  private recoveryInProgress: Promise<RecoveryReport> | null = null;

  constructor(
    private readonly repository: WorkflowRepository,
    private readonly onboarding: OnboardingStore,
    private readonly agents: AgentsClientLike,
    private readonly options: WorkflowOrchestratorOptions & {
      memory?: Pick<MemoryService, "getRelevantBrandContext" | "searchCompanyMemory"> | undefined;
    } = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? randomUUID;
  }

  private async recordAudit(
    workspaceId: string,
    companyId: string,
    actorUserId: string | null,
    action: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    if (!this.repository.recordAudit) return;
    try {
      const resourceId = typeof metadata.runId === "string" ? metadata.runId : undefined;
      await this.repository.recordAudit({
        id: this.newId(),
        workspaceId,
        companyId,
        actorUserId,
        action,
        metadata: {
          resourceType: "workflow_run",
          ...(resourceId ? { resourceId } : {}),
          ...metadata,
        },
        createdAt: this.now().toISOString(),
      });
    } catch (error) {
      this.options.logEvent?.("workflow.audit_write_failed", {
        action,
        runId: metadata.runId,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async access(userId: string): Promise<WorkflowTenant> {
    const tenant = await this.repository.resolveTenant(userId);
    if (!tenant) {
      throw new WorkflowDomainError(
        "COMPANY_NOT_FOUND",
        "No company workspace exists for this user yet.",
      );
    }
    return tenant;
  }

  private requireWrite(tenant: WorkflowTenant): void {
    if (!WRITE_ROLES.includes(tenant.role)) {
      throw new WorkflowDomainError(
        "FORBIDDEN",
        "Your workspace role does not permit this operation.",
      );
    }
  }

  private async snapshot(tenant: WorkflowTenant, runId: string): Promise<WorkflowSnapshot> {
    const run = await this.repository.getRun(tenant.workspaceId, tenant.companyId, runId);
    if (!run) {
      throw new WorkflowDomainError("WORKFLOW_NOT_FOUND", "Workflow run not found.");
    }
    const tasks = await this.repository.listTasks(tenant.workspaceId, tenant.companyId, runId);
    const auditLogs = await this.repository.listAuditLogs?.(
      tenant.workspaceId,
      tenant.companyId,
      runId,
    );
    return { run, tasks, ...(auditLogs !== undefined ? { auditLogs } : {}) };
  }

  listDefinitions(): WorkflowDefinitionSummary[] {
    return summarizeWorkflowDefinitions();
  }

  async listSpecialists(): Promise<AgentSpecialistDescriptor[]> {
    return this.agents.listSpecialists();
  }

  async listWorkflows(userId: string, options: ListWorkflowsOptions = {}): Promise<WorkflowRun[]> {
    const tenant = await this.access(userId);
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
    const runs = await this.repository.listRuns(tenant.workspaceId, tenant.companyId, limit);
    return runs.filter((run) => {
      if (options.status && run.status !== options.status) return false;
      if (options.workflowType && run.workflowType !== options.workflowType) return false;
      return true;
    });
  }

  async createWorkflow(userId: string, rawInput: unknown): Promise<WorkflowSnapshot> {
    const tenant = await this.access(userId);
    this.requireWrite(tenant);
    const parsed = StartWorkflowInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new WorkflowDomainError(
        "VALIDATION_FAILED",
        "Workflow request failed validation.",
        parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      );
    }
    const input = parsed.data;

    if (input.idempotencyKey) {
      const existing = await this.repository.findRunByIdempotencyKey(
        tenant.workspaceId,
        tenant.companyId,
        input.idempotencyKey,
      );
      if (existing) {
        return this.snapshot(tenant, existing.id);
      }
    }

    const state = await this.onboarding.load(userId);
    if (!state.companyId || state.companyId !== tenant.companyId) {
      throw new WorkflowDomainError("COMPANY_NOT_FOUND", "No company exists for this user yet.");
    }

    const maxAttempts =
      input.maxAttemptsPerTask ??
      this.options.defaultMaxAttempts ??
      WORKFLOW_RETRY_DEFAULTS.defaultMaxAttempts;

    const definition = WORKFLOW_DEFINITIONS[input.workflowType];
    const at = this.now();
    const shouldStart = input.start !== false;
    const run: WorkflowRun = {
      id: this.newId(),
      workspaceId: tenant.workspaceId,
      companyId: tenant.companyId,
      workflowType: input.workflowType,
      status: shouldStart ? "running" : "planned",
      input: input.input,
      idempotencyKey: input.idempotencyKey ?? null,
      maxAttemptsPerTask: maxAttempts,
      createdBy: userId,
      errorMessage: null,
      startedAt: shouldStart ? at.toISOString() : null,
      finishedAt: null,
      createdAt: at.toISOString(),
      updatedAt: at.toISOString(),
    };
    const tasks: WorkflowTask[] = definition.steps.map((step) => ({
      id: this.newId(),
      runId: run.id,
      stepKey: step.key,
      specialistId: step.specialistId ?? null,
      taskType: typeof step.taskType === "string" ? step.taskType : "dynamic",
      status: "pending",
      dependsOn: [...step.dependsOn],
      structuredInput: safeBuildInput(step, { state, input: input.input, outputs: new Map() }),
      output: null,
      attempts: 0,
      errorMessage: null,
      startedAt: null,
      finishedAt: null,
      createdAt: at.toISOString(),
      updatedAt: at.toISOString(),
    }));

    const inserted = await this.repository.insertRun(run, tasks, state);
    this.configs.set(inserted.id, { maxAttempts });

    await this.recordAudit(tenant.workspaceId, tenant.companyId, userId, "workflow.created", {
      runId: inserted.id,
      workflowType: inserted.workflowType,
      status: inserted.status,
      idempotencyKey: inserted.idempotencyKey,
      maxAttemptsPerTask: maxAttempts,
      start: shouldStart,
    });

    if (shouldStart) {
      await this.recordAudit(tenant.workspaceId, tenant.companyId, userId, "workflow.started", {
        runId: inserted.id,
        workflowType: inserted.workflowType,
        previousStatus: "planned",
      });
      void this.launch(userId, tenant, inserted.id);
    }
    return this.snapshot(tenant, inserted.id);
  }

  async getStatus(userId: string, runId: string): Promise<WorkflowSnapshot> {
    const tenant = await this.access(userId);
    return this.snapshot(tenant, runId);
  }

  async getResults(userId: string, runId: string): Promise<WorkflowSnapshot> {
    return this.getStatus(userId, runId);
  }

  async pauseWorkflow(userId: string, runId: string): Promise<WorkflowSnapshot> {
    const tenant = await this.access(userId);
    this.requireWrite(tenant);
    const { run } = await this.snapshot(tenant, runId);
    if (run.status === "awaiting_approval") {
      throw new WorkflowDomainError(
        "INVALID_TRANSITION",
        "Workflow is awaiting approval; approve or reject it via resume instead of pausing.",
      );
    }
    if (TERMINAL.includes(run.status) || run.status === "paused") {
      throw new WorkflowDomainError(
        "INVALID_TRANSITION",
        `Cannot pause a workflow in status ${run.status}.`,
      );
    }
    const previousStatus = run.status;
    await this.repository.updateRun({
      ...run,
      status: "paused",
      updatedAt: this.now().toISOString(),
    });
    await this.recordAudit(tenant.workspaceId, tenant.companyId, userId, "workflow.paused", {
      runId: run.id,
      previousStatus,
    });
    return this.snapshot(tenant, runId);
  }

  async resumeWorkflow(
    userId: string,
    runId: string,
    options: { approved?: boolean; note?: string } = {},
  ): Promise<WorkflowSnapshot> {
    const tenant = await this.access(userId);
    this.requireWrite(tenant);
    const snapshot = await this.snapshot(tenant, runId);
    const { run, tasks } = snapshot;

    if (TERMINAL.includes(run.status)) {
      throw new WorkflowDomainError(
        "INVALID_TRANSITION",
        `Cannot resume a workflow in status ${run.status}.`,
      );
    }

    if (run.status === "awaiting_approval") {
      if (options.approved === undefined) {
        throw new WorkflowDomainError(
          "INVALID_TRANSITION",
          "Workflow is awaiting approval; call resume with approved=true or approved=false.",
        );
      }
      const gate = tasks.find((task) => task.status === "awaiting_approval");
      if (!gate) {
        throw new WorkflowDomainError("INVALID_TRANSITION", "No approval gate is waiting.");
      }
      const at = this.now();
      if (!options.approved) {
        await this.repository.updateTask({
          ...gate,
          status: "cancelled",
          errorMessage: options.note ?? "Rejected at approval checkpoint.",
          finishedAt: at.toISOString(),
          updatedAt: at.toISOString(),
        });
        await this.repository.updateRun({
          ...run,
          status: "cancelled",
          errorMessage: options.note ?? "Rejected at approval checkpoint.",
          finishedAt: at.toISOString(),
          updatedAt: at.toISOString(),
        });
        await this.recordAudit(
          tenant.workspaceId,
          tenant.companyId,
          userId,
          "workflow.approval_rejected",
          {
            runId: run.id,
            stepKey: gate.stepKey,
            taskId: gate.id,
            note: options.note ?? null,
          },
        );
        return this.snapshot(tenant, runId);
      }
      await this.repository.updateTask({
        ...gate,
        status: "succeeded",
        output: {
          executionStatus: "succeeded",
          specialistName: "approval",
          taskId: gate.id,
          structuredOutput: { approved: true, approvedBy: userId, note: options.note ?? null },
          evidenceSources: [],
          assumptions: [],
          limitations: [],
          recommendations: [],
          executionMetrics: { duration_ms: 0 },
        },
        errorMessage: null,
        finishedAt: at.toISOString(),
        updatedAt: at.toISOString(),
      });
      await this.repository.updateRun({
        ...run,
        status: "running",
        updatedAt: at.toISOString(),
      });
      await this.recordAudit(
        tenant.workspaceId,
        tenant.companyId,
        userId,
        "workflow.approval_granted",
        {
          runId: run.id,
          stepKey: gate.stepKey,
          taskId: gate.id,
          note: options.note ?? null,
        },
      );
      void this.launch(userId, tenant, runId);
      return this.snapshot(tenant, runId);
    }

    if (run.status === "paused" || run.status === "planned" || run.status === "created") {
      const previousStatus = run.status;
      const at = this.now();
      await this.repository.updateRun({
        ...run,
        status: "running",
        startedAt: run.startedAt ?? at.toISOString(),
        updatedAt: at.toISOString(),
      });
      await this.recordAudit(tenant.workspaceId, tenant.companyId, userId, "workflow.resumed", {
        runId: run.id,
        previousStatus,
      });
      void this.launch(userId, tenant, runId);
      return this.snapshot(tenant, runId);
    }

    if (run.status === "running") {
      return snapshot;
    }
    throw new WorkflowDomainError(
      "INVALID_TRANSITION",
      `Cannot resume a workflow in status ${run.status}.`,
    );
  }

  /** Alias used by approval flows: explicit approval to proceed past a gate. */
  async approveWorkflow(userId: string, runId: string, note?: string): Promise<WorkflowSnapshot> {
    return this.resumeWorkflow(userId, runId, { approved: true, ...(note ? { note } : {}) });
  }

  async cancelWorkflow(userId: string, runId: string): Promise<WorkflowSnapshot> {
    const tenant = await this.access(userId);
    this.requireWrite(tenant);
    const { run, tasks } = await this.snapshot(tenant, runId);
    if (TERMINAL.includes(run.status)) {
      throw new WorkflowDomainError("INVALID_TRANSITION", `Workflow is already ${run.status}.`);
    }
    const controller = this.runControllers.get(runId);
    if (controller && !controller.signal.aborted) {
      controller.abort(new WorkflowAbortError("cancelled", "Workflow cancelled."));
    }

    const previousStatus = run.status;
    const cancelledTaskKeys: string[] = [];
    const at = this.now();
    for (const task of tasks) {
      if (
        task.status === "pending" ||
        task.status === "running" ||
        task.status === "awaiting_approval"
      ) {
        await this.repository.updateTask({
          ...task,
          status: "cancelled",
          errorMessage:
            task.status === "running"
              ? "Cancelled while execution was in flight."
              : task.errorMessage,
          finishedAt: at.toISOString(),
          updatedAt: at.toISOString(),
        });
        cancelledTaskKeys.push(task.stepKey);
      }
    }
    await this.repository.updateRun({
      ...run,
      status: "cancelled",
      finishedAt: at.toISOString(),
      updatedAt: at.toISOString(),
    });
    await this.recordAudit(tenant.workspaceId, tenant.companyId, userId, "workflow.cancelled", {
      runId: run.id,
      previousStatus,
      cancelledTaskKeys,
    });
    return this.snapshot(tenant, runId);
  }

  /**
   * Startup recovery sweep for interrupted runs left in `running` state when a
   * previous process instance exited or restarted. Uses persisted run/task state
   * as the source of truth:
   * - Already `succeeded` tasks keep their outputs and never re-run.
   * - Ambiguous in-flight `running` tasks follow per-step recovery rules:
   *   if a valid `succeeded` output was already persisted, promote to `succeeded`;
   *   otherwise requeue idempotent tasks to `pending` while preserving attempt
   *   counts, or mark `failed` if attempt budget is exhausted or policy forbids
   *   automatic re-execution.
   */
  async recoverInterruptedRuns(options: RecoverWorkflowsOptions = {}): Promise<RecoveryReport> {
    if (this.recoveryInProgress) {
      return this.recoveryInProgress;
    }
    this.recoveryInProgress = this.runRecoverySweep(options).finally(() => {
      this.recoveryInProgress = null;
    });
    return this.recoveryInProgress;
  }

  private async runRecoverySweep(options: RecoverWorkflowsOptions): Promise<RecoveryReport> {
    const report: RecoveryReport = {
      inspectedCount: 0,
      recoveredRunIds: [],
      skippedRunIds: [],
      requeuedTaskKeys: {},
      failedRecoveryTaskKeys: {},
    };
    if (!this.repository.listActiveRuns) {
      return report;
    }
    const activeRuns = await this.repository.listActiveRuns(["running"]);
    report.inspectedCount = activeRuns.length;

    const launchPromises: Promise<void>[] = [];

    for (const run of activeRuns) {
      if (this.inFlight.has(run.id)) {
        report.skippedRunIds.push(run.id);
        continue;
      }

      const maxAttempts =
        run.maxAttemptsPerTask ??
        this.configs.get(run.id)?.maxAttempts ??
        this.options.defaultMaxAttempts ??
        WORKFLOW_RETRY_DEFAULTS.defaultMaxAttempts;
      this.configs.set(run.id, { maxAttempts });

      const tasks = await this.repository.listTasks(run.workspaceId, run.companyId, run.id);
      const requeued: string[] = [];
      const failedRecovery: string[] = [];
      const succeededKeys: string[] = [];
      const at = this.now().toISOString();

      for (const task of tasks) {
        if (task.status === "succeeded") {
          succeededKeys.push(task.stepKey);
          continue;
        }
        if (task.status !== "running") {
          continue;
        }

        if (task.output?.executionStatus === "succeeded") {
          await this.repository.updateTask({
            ...task,
            status: "succeeded",
            errorMessage: null,
            finishedAt: task.finishedAt ?? at,
            updatedAt: at,
          });
          succeededKeys.push(task.stepKey);
          continue;
        }

        const def = stepDef(run.workflowType, task.stepKey);
        if (def?.kind === "approval") {
          await this.repository.updateTask({
            ...task,
            status: "awaiting_approval",
            updatedAt: at,
          });
          continue;
        }

        if (def?.recoveryPolicy === "fail_if_ambiguous") {
          await this.repository.updateTask({
            ...task,
            status: "failed",
            errorMessage: "Interrupted in-flight; recovery policy forbids automatic re-execution.",
            finishedAt: at,
            updatedAt: at,
          });
          failedRecovery.push(task.stepKey);
          continue;
        }

        if (task.attempts < maxAttempts) {
          await this.repository.updateTask({
            ...task,
            status: "pending",
            errorMessage: `Recovered after interrupted execution on attempt ${String(task.attempts)}.`,
            updatedAt: at,
          });
          requeued.push(task.stepKey);
        } else {
          await this.repository.updateTask({
            ...task,
            status: "failed",
            errorMessage: `Interrupted during restart on attempt ${String(task.attempts)} of ${String(maxAttempts)}; maximum attempts exhausted.`,
            finishedAt: at,
            updatedAt: at,
          });
          failedRecovery.push(task.stepKey);
        }
      }

      const actorUserId =
        run.createdBy ??
        (await this.repository.resolveRecoveryActorUserId?.(run.workspaceId)) ??
        null;
      const tenant: WorkflowTenant = {
        workspaceId: run.workspaceId,
        companyId: run.companyId,
        role: "owner",
      };

      await this.recordAudit(run.workspaceId, run.companyId, actorUserId, "workflow.recovered", {
        runId: run.id,
        requeuedTaskKeys: requeued,
        failedRecoveryTaskKeys: failedRecovery,
        preservedSucceededTaskKeys: succeededKeys,
      });
      this.options.logEvent?.("workflow.recovered", {
        runId: run.id,
        requeuedTaskKeys: requeued,
        failedRecoveryTaskKeys: failedRecovery,
        preservedSucceededTaskKeys: succeededKeys,
      });

      report.recoveredRunIds.push(run.id);
      if (requeued.length > 0) report.requeuedTaskKeys[run.id] = requeued;
      if (failedRecovery.length > 0) report.failedRecoveryTaskKeys[run.id] = failedRecovery;

      const launched = this.launch(actorUserId, tenant, run.id);
      if (launched) launchPromises.push(launched);
    }

    if (options.waitForCompletion && launchPromises.length > 0) {
      await Promise.all(launchPromises);
    }
    return report;
  }

  /** Aborts active in-flight HTTP calls on process shutdown without cancelling DB runs. */
  async shutdown(gracePeriodMs = 2_000): Promise<void> {
    if (!this.shutdownController.signal.aborted) {
      this.shutdownController.abort(new WorkflowAbortError("shutdown", "Process shutting down."));
    }
    const active = [...this.inFlight.values()];
    if (active.length === 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.allSettled(active),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, gracePeriodMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Deterministic in-process execution used by tests and resume paths. */
  async executeToCompletion(userId: string, runId: string): Promise<WorkflowSnapshot> {
    const tenant = await this.access(userId);
    const existingController = this.runControllers.get(runId);
    const controller = existingController ?? new AbortController();
    if (!existingController) this.runControllers.set(runId, controller);
    try {
      await this.runLoop(userId, tenant, runId, controller);
    } finally {
      if (!existingController) this.runControllers.delete(runId);
    }
    return this.snapshot(tenant, runId);
  }

  private launch(
    userId: string | null,
    tenant: WorkflowTenant,
    runId: string,
  ): Promise<void> | undefined {
    const existing = this.inFlight.get(runId);
    if (existing) return existing;
    const controller = new AbortController();
    this.runControllers.set(runId, controller);
    const promise = this.runLoop(userId, tenant, runId, controller)
      .catch(async (error: unknown) => {
        if (this.shutdownController.signal.aborted) return;
        this.options.logEvent?.("workflow.execution_error", {
          runId,
          message: error instanceof Error ? error.message : String(error),
        });
        try {
          const run = await this.repository.getRun(tenant.workspaceId, tenant.companyId, runId);
          if (run && !TERMINAL.includes(run.status) && run.status !== "paused") {
            const at = this.now();
            const message = error instanceof Error ? error.message : "Execution failed.";
            await this.repository.updateRun({
              ...run,
              status: "failed",
              errorMessage: message,
              finishedAt: at.toISOString(),
              updatedAt: at.toISOString(),
            });
            await this.recordAudit(run.workspaceId, run.companyId, userId, "workflow.failed", {
              runId: run.id,
              errorMessage: message,
            });
          }
        } catch {
          // Best-effort failure marking; the loop error is already logged.
        }
      })
      .finally(() => {
        this.inFlight.delete(runId);
        if (this.runControllers.get(runId) === controller) {
          this.runControllers.delete(runId);
        }
      });
    this.inFlight.set(runId, promise);
    return promise;
  }

  private async loadContextForRun(
    userId: string | null,
    run: WorkflowRun,
  ): Promise<OnboardingState> {
    if (userId) {
      try {
        return await this.onboarding.load(userId);
      } catch {
        // Fall through to stored context snapshot if user lookup is unavailable.
      }
    }
    const stored = await this.repository.getRunContextSnapshot?.(
      run.workspaceId,
      run.companyId,
      run.id,
    );
    if (stored) return stored;
    return {
      status: "in_progress",
      currentStep: 1,
      workspaceId: run.workspaceId,
      companyId: run.companyId,
      profileInitialized: false,
      initializedAt: null,
      updatedAt: null,
      identity: null,
      product: null,
      icp: null,
      marketing: null,
      social: null,
      attributes: {},
    };
  }

  private async runLoop(
    userId: string | null,
    tenant: WorkflowTenant,
    runId: string,
    runController: AbortController,
  ): Promise<void> {
    const meta = { userId, tenant, runId, runController };
    for (;;) {
      if (this.shutdownController.signal.aborted || runController.signal.aborted) return;

      const run = await this.repository.getRun(tenant.workspaceId, tenant.companyId, runId);
      if (!run) return;
      if (TERMINAL.includes(run.status) || run.status === "paused") return;

      const tasks = await this.repository.listTasks(tenant.workspaceId, tenant.companyId, runId);
      const byKey = new Map(tasks.map((task) => [task.stepKey, task]));

      const gate = tasks.find((task) => task.status === "awaiting_approval");
      if (gate) {
        if (run.status !== "awaiting_approval") {
          await this.repository.updateRun({
            ...run,
            status: "awaiting_approval",
            updatedAt: this.now().toISOString(),
          });
          await this.recordAudit(
            run.workspaceId,
            run.companyId,
            userId,
            "workflow.awaiting_approval",
            {
              runId,
              stepKey: gate.stepKey,
              taskId: gate.id,
            },
          );
        }
        this.options.logEvent?.("workflow.awaiting_approval", { runId, stepKey: gate.stepKey });
        return;
      }

      const ready = tasks.filter(
        (task) =>
          task.status === "pending" &&
          task.dependsOn.every((dep) => byKey.get(dep)?.status === "succeeded"),
      );
      const gateReady = ready.find(
        (task) => stepDef(run.workflowType, task.stepKey)?.kind === "approval",
      );
      const nonGateReady = ready.filter((task) => task !== gateReady);

      if (nonGateReady.length === 0) {
        if (gateReady) {
          const at = this.now();
          await this.repository.updateTask({
            ...gateReady,
            status: "awaiting_approval",
            updatedAt: at.toISOString(),
          });
          await this.repository.updateRun({
            ...run,
            status: "awaiting_approval",
            updatedAt: at.toISOString(),
          });
          await this.recordAudit(
            run.workspaceId,
            run.companyId,
            userId,
            "workflow.awaiting_approval",
            {
              runId,
              stepKey: gateReady.stepKey,
              taskId: gateReady.id,
            },
          );
          return;
        }
        await this.finishIfDone(tenant, run, tasks, userId);
        return;
      }

      if (run.status !== "running") {
        const at = this.now();
        await this.repository.updateRun({
          ...run,
          status: "running",
          startedAt: run.startedAt ?? at.toISOString(),
          updatedAt: at.toISOString(),
        });
      }

      const state = await this.loadContextForRun(userId, run);
      const outputs = new Map<string, SpecialistExecutionResult>();
      for (const task of tasks) {
        if (task.status === "succeeded" && task.output) outputs.set(task.stepKey, task.output);
      }

      await Promise.all(
        nonGateReady.map(async (task) => {
          const def = stepDef(run.workflowType, task.stepKey);
          if (!def) return;
          const finished = await this.executeTask(meta, run, task, def, state, outputs);
          if (finished.status === "succeeded" && finished.output) {
            outputs.set(task.stepKey, finished.output);
          }
          await this.options.onTaskCompleted?.(finished);
        }),
      );
    }
  }

  private async finishIfDone(
    tenant: WorkflowTenant,
    run: WorkflowRun,
    tasks: WorkflowTask[],
    actorUserId: string | null,
  ): Promise<void> {
    if (this.shutdownController.signal.aborted) return;
    const latestRun = await this.repository.getRun(tenant.workspaceId, tenant.companyId, run.id);
    if (!latestRun || TERMINAL.includes(latestRun.status) || latestRun.status === "paused") return;

    const at = this.now();
    const byKey = new Map(tasks.map((task) => [task.stepKey, task]));
    let changed = false;
    for (const task of tasks) {
      if (task.status !== "pending") continue;
      const blocked = task.dependsOn.some((dep) => {
        const depStatus = byKey.get(dep)?.status;
        return depStatus === "failed" || depStatus === "skipped" || depStatus === "cancelled";
      });
      if (blocked) {
        await this.repository.updateTask({
          ...task,
          status: "skipped",
          errorMessage: "Prerequisite task did not succeed.",
          finishedAt: at.toISOString(),
          updatedAt: at.toISOString(),
        });
        changed = true;
      }
    }
    const fresh = await this.repository.listTasks(tenant.workspaceId, tenant.companyId, run.id);
    const remaining = fresh.filter(
      (task) => task.status === "pending" || task.status === "running",
    );
    if (remaining.length > 0) {
      if (changed) {
        await this.finishIfDone(tenant, latestRun, fresh, actorUserId);
      }
      return;
    }
    const failed = fresh.some((task) => task.status === "failed");
    const succeededCount = fresh.filter((task) => task.status === "succeeded").length;
    const failedCount = fresh.filter((task) => task.status === "failed").length;
    const skippedCount = fresh.filter((task) => task.status === "skipped").length;

    if (!failed) {
      try {
        await this.repository.recordWorkflowOutcome?.({
          workspaceId: latestRun.workspaceId,
          companyId: latestRun.companyId,
          workflowRunId: latestRun.id,
          outcomeType: "workflow_completed",
          summary: `${latestRun.workflowType} completed`,
          metrics: {
            taskCount: fresh.length,
            succeededCount,
          },
          recordedBy: latestRun.createdBy,
        });
      } catch {
        // Outcome recording is best-effort; the run itself is already persisted.
      }
    }
    const finalStatus: WorkflowStatus = failed ? "failed" : "completed";
    await this.repository.updateRun({
      ...latestRun,
      status: finalStatus,
      errorMessage: failed ? "One or more workflow tasks failed." : null,
      finishedAt: at.toISOString(),
      updatedAt: at.toISOString(),
    });
    await this.recordAudit(
      latestRun.workspaceId,
      latestRun.companyId,
      actorUserId,
      failed ? "workflow.failed" : "workflow.completed",
      {
        runId: latestRun.id,
        workflowType: latestRun.workflowType,
        succeededCount,
        failedCount,
        skippedCount,
      },
    );
    this.options.logEvent?.("workflow.finished", {
      runId: latestRun.id,
      status: finalStatus,
    });
  }

  private async executeTask(
    meta: {
      userId: string | null;
      tenant: WorkflowTenant;
      runId: string;
      runController: AbortController;
    },
    run: WorkflowRun,
    task: WorkflowTask,
    def: WorkflowStepDef,
    state: OnboardingState,
    outputs: Map<string, SpecialistExecutionResult>,
  ): Promise<WorkflowTask> {
    const maxAttempts =
      run.maxAttemptsPerTask ??
      this.configs.get(run.id)?.maxAttempts ??
      this.options.defaultMaxAttempts ??
      WORKFLOW_RETRY_DEFAULTS.defaultMaxAttempts;
    const timeoutMs = this.options.taskTimeoutMs ?? WORKFLOW_RETRY_DEFAULTS.defaultTaskTimeoutMs;
    const sleepFn = this.options.sleep ?? defaultSleep;
    let current: WorkflowTask = task;
    let lastError = "Task failed.";

    const startingAttempt = current.attempts + 1;
    if (startingAttempt > maxAttempts) {
      const doneAt = this.now();
      return this.repository.updateTask({
        ...current,
        status: "failed",
        errorMessage: "Maximum retry attempts already exhausted.",
        finishedAt: doneAt.toISOString(),
        updatedAt: doneAt.toISOString(),
      });
    }

    for (let attempt = startingAttempt; attempt <= maxAttempts; attempt++) {
      if (this.shutdownController.signal.aborted) {
        return current;
      }
      if (meta.runController.signal.aborted) {
        return this.markTaskCancelledIfActive(current);
      }

      const at = this.now();
      current = await this.repository.updateTask({
        ...current,
        status: "running",
        attempts: attempt,
        startedAt: current.startedAt ?? at.toISOString(),
        errorMessage: null,
        updatedAt: at.toISOString(),
      });

      let classification: FailureClassification = { retryable: true, category: "transient_error" };

      try {
        const input = def.buildInput
          ? def.buildInput({ state, input: run.input, outputs })
          : current.structuredInput;
        const result = await this.runStep(meta, run, current, def, state, input, timeoutMs);

        if (signalAborted(this.shutdownController.signal)) {
          return current;
        }
        if (signalAborted(meta.runController.signal)) {
          return await this.markTaskCancelledIfActive(current);
        }

        if (result.executionStatus === "succeeded") {
          const doneAt = this.now();
          const finished = await this.repository.updateTask({
            ...current,
            status: "succeeded",
            structuredInput: input,
            output: result,
            errorMessage: null,
            finishedAt: doneAt.toISOString(),
            updatedAt: doneAt.toISOString(),
          });
          this.options.logEvent?.("workflow.task_succeeded", {
            runId: run.id,
            stepKey: current.stepKey,
            attempts: attempt,
          });
          return finished;
        }
        lastError = result.limitations[0] ?? "Specialist execution failed.";
        classification = classifyTaskFailure(null, result);
      } catch (error) {
        if (signalAborted(this.shutdownController.signal)) {
          return current;
        }
        if (
          signalAborted(meta.runController.signal) ||
          (error instanceof WorkflowAbortError && error.reasonKind === "cancelled")
        ) {
          return await this.markTaskCancelledIfActive(current);
        }
        lastError = error instanceof Error ? error.message : "Task execution threw.";
        classification = classifyTaskFailure(error);
      }

      current = await this.repository.updateTask({
        ...current,
        errorMessage: lastError,
        updatedAt: this.now().toISOString(),
      });

      if (!classification.retryable || attempt >= maxAttempts) {
        const doneAt = this.now();
        const failedTask = await this.repository.updateTask({
          ...current,
          status: "failed",
          errorMessage: lastError,
          finishedAt: doneAt.toISOString(),
          updatedAt: doneAt.toISOString(),
        });
        await this.recordAudit(
          run.workspaceId,
          run.companyId,
          meta.userId,
          "workflow.task_failed",
          {
            runId: run.id,
            stepKey: current.stepKey,
            taskId: current.id,
            attempts: attempt,
            retryable: classification.retryable,
            category: classification.category,
            errorMessage: lastError,
          },
        );
        this.options.logEvent?.("workflow.task_failed", {
          runId: run.id,
          stepKey: current.stepKey,
          category: classification.category,
          retryable: classification.retryable,
          message: lastError,
        });
        return failedTask;
      }

      const delayMs = computeBackoffDelayMs(attempt, {
        ...(this.options.retryBaseDelayMs !== undefined
          ? { baseDelayMs: this.options.retryBaseDelayMs }
          : {}),
        ...(this.options.retryMaxDelayMs !== undefined
          ? { maxDelayMs: this.options.retryMaxDelayMs }
          : {}),
        ...(this.options.random !== undefined ? { random: this.options.random } : {}),
      });
      await this.recordAudit(
        run.workspaceId,
        run.companyId,
        meta.userId,
        "workflow.task_retry_scheduled",
        {
          runId: run.id,
          stepKey: current.stepKey,
          taskId: current.id,
          attempt,
          nextAttempt: attempt + 1,
          delayMs,
          category: classification.category,
          errorMessage: lastError,
        },
      );
      this.options.logEvent?.("workflow.task_retry_scheduled", {
        runId: run.id,
        stepKey: current.stepKey,
        attempt,
        nextAttempt: attempt + 1,
        delayMs,
        category: classification.category,
      });

      const sleepController = new AbortController();
      const abortSleepOnRunCancel = () => {
        sleepController.abort(meta.runController.signal.reason);
      };
      const abortSleepOnShutdown = () => {
        sleepController.abort(this.shutdownController.signal.reason);
      };
      meta.runController.signal.addEventListener("abort", abortSleepOnRunCancel, { once: true });
      this.shutdownController.signal.addEventListener("abort", abortSleepOnShutdown, {
        once: true,
      });
      try {
        await sleepFn(delayMs, sleepController.signal);
      } catch {
        if (signalAborted(this.shutdownController.signal)) return current;
        if (signalAborted(meta.runController.signal)) {
          return await this.markTaskCancelledIfActive(current);
        }
      } finally {
        meta.runController.signal.removeEventListener("abort", abortSleepOnRunCancel);
        this.shutdownController.signal.removeEventListener("abort", abortSleepOnShutdown);
      }
    }

    const doneAt = this.now();
    return this.repository.updateTask({
      ...current,
      status: "failed",
      errorMessage: lastError,
      finishedAt: doneAt.toISOString(),
      updatedAt: doneAt.toISOString(),
    });
  }

  private async markTaskCancelledIfActive(task: WorkflowTask): Promise<WorkflowTask> {
    if (task.status === "cancelled" || task.status === "succeeded" || task.status === "failed") {
      return task;
    }
    const at = this.now();
    return this.repository.updateTask({
      ...task,
      status: "cancelled",
      errorMessage: task.errorMessage ?? "Workflow cancelled.",
      finishedAt: task.finishedAt ?? at.toISOString(),
      updatedAt: at.toISOString(),
    });
  }

  private async runStep(
    meta: {
      userId: string | null;
      tenant: WorkflowTenant;
      runId: string;
      runController: AbortController;
    },
    run: WorkflowRun,
    task: WorkflowTask,
    def: WorkflowStepDef,
    state: OnboardingState,
    input: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<SpecialistExecutionResult> {
    if (def.kind === "synthesis") {
      return this.synthesize(run, task);
    }
    if (def.kind === "memory") {
      return this.memoryStep(meta.userId, run, task);
    }
    if (def.kind === "approval") {
      throw new Error("Approval steps are gates and must not execute directly.");
    }
    const specialistId = def.specialistId;
    if (!specialistId) throw new Error(`Step ${def.key} has no specialist.`);
    const taskType =
      typeof def.taskType === "function"
        ? def.taskType({ state, input: run.input, outputs: new Map() })
        : def.taskType;
    const request: SpecialistExecutionRequest = {
      companyId: run.companyId,
      taskId: task.id,
      taskType,
      structuredInput: input,
      companyContextReference: contextReferenceFromState(state),
      executionMetadata: {
        workflowRunId: run.id,
        stepKey: task.stepKey,
        attempt: task.attempts,
        source: "outpost-orchestrator",
      },
    };

    if (meta.runController.signal.aborted) {
      throw new WorkflowAbortError("cancelled", "Workflow cancelled.");
    }
    if (this.shutdownController.signal.aborted) {
      throw new WorkflowAbortError("shutdown", "Process shutting down.");
    }

    const attemptController = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAttemptAbort: (() => void) | undefined;

    const onRunAbort = () => {
      attemptController.abort(new WorkflowAbortError("cancelled", "Workflow cancelled."));
    };
    const onShutdownAbort = () => {
      attemptController.abort(new WorkflowAbortError("shutdown", "Process shutting down."));
    };
    meta.runController.signal.addEventListener("abort", onRunAbort, { once: true });
    this.shutdownController.signal.addEventListener("abort", onShutdownAbort, { once: true });

    const abortPromise = new Promise<never>((_resolve, reject) => {
      onAttemptAbort = () => {
        const reason: unknown = attemptController.signal.reason;
        reject(
          reason instanceof Error
            ? reason
            : new WorkflowAbortError("cancelled", "Workflow request aborted."),
        );
      };
      attemptController.signal.addEventListener("abort", onAttemptAbort, { once: true });
      timer = setTimeout(() => {
        attemptController.abort(
          new WorkflowAbortError("timeout", `Task timed out after ${String(timeoutMs)}ms.`),
        );
      }, timeoutMs);
    });

    try {
      return await Promise.race([
        this.agents.execute(specialistId, request, {
          signal: attemptController.signal,
          timeoutMs,
        }),
        abortPromise,
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      if (onAttemptAbort) attemptController.signal.removeEventListener("abort", onAttemptAbort);
      meta.runController.signal.removeEventListener("abort", onRunAbort);
      this.shutdownController.signal.removeEventListener("abort", onShutdownAbort);
    }
  }

  private async memoryStep(
    userId: string | null,
    run: WorkflowRun,
    task: WorkflowTask,
  ): Promise<SpecialistExecutionResult> {
    const base: SpecialistExecutionResult = {
      executionStatus: "succeeded",
      specialistName: "memory_retrieval",
      taskId: task.id,
      structuredOutput: {},
      evidenceSources: [],
      assumptions: [],
      limitations: [],
      recommendations: [],
      executionMetrics: { duration_ms: 0 },
    };
    if (!this.options.memory) {
      return {
        ...base,
        executionStatus: "failed",
        limitations: ["Memory service is not configured on this server."],
      };
    }
    if (!userId) {
      return {
        ...base,
        structuredOutput: { brandContext: [], memories: [] },
        limitations: ["No workspace member user was available to query company memory."],
      };
    }
    const topic = typeof run.input.topic === "string" ? run.input.topic : undefined;
    const [brandContext, memories] = await Promise.all([
      this.options.memory.getRelevantBrandContext(userId, topic ? { q: topic } : {}),
      this.options.memory.searchCompanyMemory(userId, topic ? { q: topic } : {}),
    ]);
    return {
      ...base,
      structuredOutput: { brandContext, memories },
      limitations:
        memories.length === 0 ? ["No relevant company memory found for this topic."] : [],
    };
  }

  private async synthesize(
    run: WorkflowRun,
    task: WorkflowTask,
  ): Promise<SpecialistExecutionResult> {
    const tasks = await this.repository.listTasks(run.workspaceId, run.companyId, run.id);
    const byKey = new Map(tasks.map((item) => [item.stepKey, item]));
    const sections: Record<string, unknown> = {};
    const evidenceByRef = new Map<string, SpecialistExecutionResult["evidenceSources"][number]>();
    const recommendations: string[] = [];
    for (const depKey of task.dependsOn) {
      const dep = byKey.get(depKey);
      if (!dep?.output) continue;
      sections[depKey] = dep.output.structuredOutput;
      for (const source of dep.output.evidenceSources) evidenceByRef.set(source.reference, source);
      for (const recommendation of dep.output.recommendations) {
        if (!recommendations.includes(recommendation)) recommendations.push(recommendation);
      }
    }
    return {
      executionStatus: "succeeded",
      specialistName: "synthesis",
      taskId: task.id,
      structuredOutput: {
        workflowType: run.workflowType,
        sections,
        dependencyKeys: task.dependsOn,
      },
      evidenceSources: [...evidenceByRef.values()],
      assumptions: ["Synthesis aggregates specialist outputs verbatim; it adds no new evidence."],
      limitations: [],
      recommendations,
      executionMetrics: { duration_ms: 0, section_count: Object.keys(sections).length },
    };
  }
}

function signalAborted(signal?: AbortSignal): boolean {
  return signal?.aborted === true;
}

function stepDef(workflowType: WorkflowType, stepKey: string): WorkflowStepDef | undefined {
  return WORKFLOW_DEFINITIONS[workflowType].steps.find((step) => step.key === stepKey);
}

function safeBuildInput(step: WorkflowStepDef, ctx: StepBuildContext): Record<string, unknown> {
  try {
    return step.buildInput?.(ctx) ?? {};
  } catch {
    return {};
  }
}
