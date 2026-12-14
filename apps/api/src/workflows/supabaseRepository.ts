import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  OnboardingStateSchema,
  WorkflowAuditLogSchema,
  WorkflowRunSchema,
  WorkflowTaskSchema,
  type OnboardingState,
  type WorkflowAuditLog,
  type WorkflowRun,
  type WorkflowStatus,
  type WorkflowTask,
  type WorkspaceRole,
} from "@outpost/shared";
import { toIsoTimestamp, toNullableIsoTimestamp } from "../timestamps.js";
import type {
  WorkflowAuditEntry,
  WorkflowOutcomeRecord,
  WorkflowRepository,
  WorkflowTenant,
} from "./repository.js";

interface RunRow {
  id: string;
  workspace_id: string;
  company_id: string;
  workflow_type: string;
  status: string;
  input: Record<string, unknown>;
  context_snapshot?: unknown;
  idempotency_key: string | null;
  max_attempts_per_task?: number | null;
  created_by: string | null;
  error_message: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

interface TaskRow {
  id: string;
  run_id: string;
  step_key: string;
  specialist_id: string | null;
  task_type: string;
  status: string;
  depends_on: string[];
  structured_input: Record<string, unknown>;
  output: unknown;
  attempts: number;
  error_message: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

interface AuditRow {
  id: string;
  workspace_id: string | null;
  company_id: string | null;
  actor_user_id: string | null;
  action: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

function toRun(row: RunRow): WorkflowRun {
  return WorkflowRunSchema.parse({
    id: row.id,
    workspaceId: row.workspace_id,
    companyId: row.company_id,
    workflowType: row.workflow_type,
    status: row.status,
    input: row.input,
    idempotencyKey: row.idempotency_key,
    maxAttemptsPerTask: row.max_attempts_per_task ?? 2,
    createdBy: row.created_by,
    errorMessage: row.error_message,
    startedAt: toNullableIsoTimestamp(row.started_at),
    finishedAt: toNullableIsoTimestamp(row.finished_at),
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
  });
}

function toTask(row: TaskRow): WorkflowTask {
  return WorkflowTaskSchema.parse({
    id: row.id,
    runId: row.run_id,
    stepKey: row.step_key,
    specialistId: row.specialist_id,
    taskType: row.task_type,
    status: row.status,
    dependsOn: row.depends_on,
    structuredInput: row.structured_input,
    output: row.output ?? null,
    attempts: row.attempts,
    errorMessage: row.error_message,
    startedAt: toNullableIsoTimestamp(row.started_at),
    finishedAt: toNullableIsoTimestamp(row.finished_at),
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
  });
}

function toAuditLog(row: AuditRow): WorkflowAuditLog {
  return WorkflowAuditLogSchema.parse({
    id: row.id,
    workspaceId: row.workspace_id,
    companyId: row.company_id,
    actorUserId: row.actor_user_id,
    action: row.action,
    metadata: row.metadata,
    createdAt: toIsoTimestamp(row.created_at),
  });
}

function runColumns(run: WorkflowRun, contextSnapshot?: OnboardingState): Record<string, unknown> {
  return {
    id: run.id,
    workspace_id: run.workspaceId,
    company_id: run.companyId,
    workflow_type: run.workflowType,
    status: run.status,
    input: run.input,
    ...(contextSnapshot !== undefined ? { context_snapshot: contextSnapshot } : {}),
    idempotency_key: run.idempotencyKey,
    max_attempts_per_task: run.maxAttemptsPerTask ?? 2,
    created_by: run.createdBy,
    error_message: run.errorMessage,
    started_at: run.startedAt,
    finished_at: run.finishedAt,
    created_at: run.createdAt,
    updated_at: run.updatedAt,
  };
}

function taskColumns(task: WorkflowTask, run: WorkflowRun): Record<string, unknown> {
  return {
    id: task.id,
    run_id: task.runId,
    workspace_id: run.workspaceId,
    company_id: run.companyId,
    step_key: task.stepKey,
    specialist_id: task.specialistId,
    task_type: task.taskType,
    status: task.status,
    depends_on: task.dependsOn,
    structured_input: task.structuredInput,
    output: task.output,
    attempts: task.attempts,
    error_message: task.errorMessage,
    started_at: task.startedAt,
    finished_at: task.finishedAt,
    created_at: task.createdAt,
    updated_at: task.updatedAt,
  };
}

/** Supabase-backed workflow repository (service-role client, tenant-scoped queries). */
export class SupabaseWorkflowRepository implements WorkflowRepository {
  constructor(private readonly client: SupabaseClient) {}

  async resolveTenant(userId: string): Promise<WorkflowTenant | null> {
    const membership = await this.client
      .from("workspace_members")
      .select("workspace_id, role")
      .eq("user_id", userId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (membership.error) throw membership.error;
    if (!membership.data) return null;
    const workspaceId = membership.data.workspace_id as string;
    const company = await this.client
      .from("companies")
      .select("id")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (company.error) throw company.error;
    if (!company.data) return null;
    return {
      workspaceId,
      companyId: company.data.id as string,
      role: membership.data.role as WorkspaceRole,
    };
  }

  async insertRun(
    run: WorkflowRun,
    tasks: WorkflowTask[],
    contextSnapshot?: OnboardingState,
  ): Promise<WorkflowRun> {
    const inserted = await this.client
      .from("workflow_runs")
      .insert(runColumns(run, contextSnapshot))
      .select("*")
      .single();
    if (inserted.error) throw inserted.error;
    if (tasks.length > 0) {
      const taskRows = await this.client
        .from("workflow_tasks")
        .insert(tasks.map((task) => taskColumns(task, run)));
      if (taskRows.error) throw taskRows.error;
    }
    return toRun(inserted.data as RunRow);
  }

  async findRunByIdempotencyKey(
    workspaceId: string,
    companyId: string,
    key: string,
  ): Promise<WorkflowRun | null> {
    const result = await this.client
      .from("workflow_runs")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("company_id", companyId)
      .eq("idempotency_key", key)
      .maybeSingle();
    if (result.error) throw result.error;
    return result.data ? toRun(result.data as RunRow) : null;
  }

  async getRun(workspaceId: string, companyId: string, runId: string): Promise<WorkflowRun | null> {
    const result = await this.client
      .from("workflow_runs")
      .select("*")
      .eq("id", runId)
      .eq("workspace_id", workspaceId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (result.error) throw result.error;
    return result.data ? toRun(result.data as RunRow) : null;
  }

  async getRunContextSnapshot(
    workspaceId: string,
    companyId: string,
    runId: string,
  ): Promise<OnboardingState | null> {
    const result = await this.client
      .from("workflow_runs")
      .select("context_snapshot")
      .eq("id", runId)
      .eq("workspace_id", workspaceId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (result.error) throw result.error;
    if (!result.data) return null;
    const raw = (result.data as { context_snapshot?: unknown }).context_snapshot;
    const parsed = OnboardingStateSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  }

  async listRuns(workspaceId: string, companyId: string, limit = 50): Promise<WorkflowRun[]> {
    const result = await this.client
      .from("workflow_runs")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("company_id", companyId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (result.error) throw result.error;
    return (result.data as RunRow[]).map(toRun);
  }

  async listActiveRuns(statuses: WorkflowStatus[] = ["running"]): Promise<WorkflowRun[]> {
    if (statuses.length === 0) return [];
    const result = await this.client
      .from("workflow_runs")
      .select("*")
      .in("status", statuses)
      .order("updated_at", { ascending: true })
      .limit(100);
    if (result.error) throw result.error;
    return (result.data as RunRow[]).map(toRun);
  }

  async resolveRecoveryActorUserId(workspaceId: string): Promise<string | null> {
    const result = await this.client
      .from("workspace_members")
      .select("user_id")
      .eq("workspace_id", workspaceId)
      .in("role", ["owner", "admin", "member"])
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (result.error) throw result.error;
    return result.data ? (result.data.user_id as string) : null;
  }

  async updateRun(run: WorkflowRun): Promise<WorkflowRun> {
    const result = await this.client
      .from("workflow_runs")
      .update(runColumns(run))
      .eq("id", run.id)
      .eq("workspace_id", run.workspaceId)
      .eq("company_id", run.companyId)
      .select("*")
      .single();
    if (result.error) throw result.error;
    return toRun(result.data as RunRow);
  }

  async listTasks(workspaceId: string, companyId: string, runId: string): Promise<WorkflowTask[]> {
    const result = await this.client
      .from("workflow_tasks")
      .select("*")
      .eq("run_id", runId)
      .eq("workspace_id", workspaceId)
      .eq("company_id", companyId)
      .order("created_at", { ascending: true });
    if (result.error) throw result.error;
    return (result.data as TaskRow[]).map(toTask);
  }

  async recordAudit(entry: WorkflowAuditEntry): Promise<void> {
    const result = await this.client.from("audit_logs").insert({
      id: entry.id ?? randomUUID(),
      workspace_id: entry.workspaceId,
      company_id: entry.companyId,
      actor_user_id: entry.actorUserId,
      action: entry.action,
      metadata: entry.metadata,
      ...(entry.createdAt ? { created_at: entry.createdAt } : {}),
    });
    if (result.error) throw result.error;
  }

  async listAuditLogs(
    workspaceId: string,
    companyId: string,
    runId: string,
  ): Promise<WorkflowAuditLog[]> {
    const result = await this.client
      .from("audit_logs")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("company_id", companyId)
      .contains("metadata", { runId })
      .order("created_at", { ascending: true })
      .limit(200);
    if (result.error) throw result.error;
    return (result.data as AuditRow[]).map(toAuditLog);
  }

  async recordWorkflowOutcome(outcome: WorkflowOutcomeRecord): Promise<void> {
    const result = await this.client.from("workflow_outcomes").insert({
      workspace_id: outcome.workspaceId,
      company_id: outcome.companyId,
      workflow_run_id: outcome.workflowRunId,
      workflow_task_id: null,
      outcome_type: outcome.outcomeType,
      summary: outcome.summary,
      metrics: outcome.metrics,
      recorded_by: outcome.recordedBy,
    });
    if (result.error) throw result.error;
  }

  async updateTask(task: WorkflowTask): Promise<WorkflowTask> {
    const result = await this.client
      .from("workflow_tasks")
      .update({
        status: task.status,
        structured_input: task.structuredInput,
        output: task.output,
        attempts: task.attempts,
        error_message: task.errorMessage,
        started_at: task.startedAt,
        finished_at: task.finishedAt,
        updated_at: task.updatedAt,
      })
      .eq("id", task.id)
      .select("*")
      .single();
    if (result.error) throw result.error;
    return toTask(result.data as TaskRow);
  }
}
