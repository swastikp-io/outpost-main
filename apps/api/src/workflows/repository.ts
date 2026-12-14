import type {
  OnboardingState,
  WorkflowAuditLog,
  WorkflowRun,
  WorkflowStatus,
  WorkflowTask,
  WorkspaceRole,
} from "@outpost/shared";

export interface WorkflowTenant {
  workspaceId: string;
  companyId: string;
  role: WorkspaceRole;
}

export type WorkflowErrorCode =
  | "COMPANY_NOT_FOUND"
  | "WORKFLOW_NOT_FOUND"
  | "FORBIDDEN"
  | "INVALID_TRANSITION"
  | "VALIDATION_FAILED";

export interface WorkflowIssue {
  path: string;
  message: string;
}

export class WorkflowDomainError extends Error {
  readonly code: WorkflowErrorCode;
  readonly issues?: WorkflowIssue[];

  constructor(code: WorkflowErrorCode, message: string, issues?: WorkflowIssue[]) {
    super(message);
    this.name = "WorkflowDomainError";
    this.code = code;
    if (issues !== undefined) this.issues = issues;
  }
}

export interface WorkflowOutcomeRecord {
  workspaceId: string;
  companyId: string;
  workflowRunId: string;
  outcomeType: string;
  summary: string;
  metrics: Record<string, unknown>;
  recordedBy: string | null;
}

export interface WorkflowAuditEntry {
  id?: string;
  workspaceId: string;
  companyId: string;
  actorUserId: string | null;
  action: string;
  metadata: Record<string, unknown>;
  createdAt?: string;
}

/** Persistence port for workflow runs/tasks (tenant-scoped). */
export interface WorkflowRepository {
  resolveTenant(userId: string): Promise<WorkflowTenant | null>;
  insertRun(
    run: WorkflowRun,
    tasks: WorkflowTask[],
    contextSnapshot?: OnboardingState,
  ): Promise<WorkflowRun>;
  findRunByIdempotencyKey(
    workspaceId: string,
    companyId: string,
    key: string,
  ): Promise<WorkflowRun | null>;
  getRun(workspaceId: string, companyId: string, runId: string): Promise<WorkflowRun | null>;
  getRunContextSnapshot?(
    workspaceId: string,
    companyId: string,
    runId: string,
  ): Promise<OnboardingState | null>;
  listRuns(workspaceId: string, companyId: string, limit?: number): Promise<WorkflowRun[]>;
  /** Internal startup recovery sweep: lists runs in active states across workspaces. */
  listActiveRuns?(statuses?: WorkflowStatus[]): Promise<WorkflowRun[]>;
  /** Fallback actor resolution during headless startup recovery when createdBy is null. */
  resolveRecoveryActorUserId?(workspaceId: string): Promise<string | null>;
  updateRun(run: WorkflowRun): Promise<WorkflowRun>;
  listTasks(workspaceId: string, companyId: string, runId: string): Promise<WorkflowTask[]>;
  updateTask(task: WorkflowTask): Promise<WorkflowTask>;
  /** Records workflow state transitions into audit_logs. */
  recordAudit?(entry: WorkflowAuditEntry): Promise<void>;
  /** Lists persisted workflow audit events scoped by tenant and runId. */
  listAuditLogs?(
    workspaceId: string,
    companyId: string,
    runId: string,
  ): Promise<WorkflowAuditLog[]>;
  /** Optional: analytics outcome recording on completion (Phase 11). */
  recordWorkflowOutcome?(outcome: WorkflowOutcomeRecord): Promise<void>;
}
