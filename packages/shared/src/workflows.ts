import { z } from "zod";
import { SpecialistExecutionResultSchema } from "./agents.js";
import { SpecialistIdSchema } from "./schemas.js";

export const WORKFLOW_TYPES = [
  "market_opportunity_analysis",
  "company_positioning",
  "gtm_strategy",
  "content_strategy",
  "growth_experiment",
] as const;
export const WorkflowTypeSchema = z.enum(WORKFLOW_TYPES);
export type WorkflowType = z.infer<typeof WorkflowTypeSchema>;

export const WorkflowStatusSchema = z.enum([
  "created",
  "planned",
  "awaiting_approval",
  "running",
  "paused",
  "completed",
  "failed",
  "cancelled",
]);
export type WorkflowStatus = z.infer<typeof WorkflowStatusSchema>;

export const WorkflowTaskStatusSchema = z.enum([
  "pending",
  "running",
  "awaiting_approval",
  "succeeded",
  "failed",
  "skipped",
  "cancelled",
]);
export type WorkflowTaskStatus = z.infer<typeof WorkflowTaskStatusSchema>;

export const WorkflowTaskSchema = z.object({
  id: z.uuid(),
  runId: z.uuid(),
  stepKey: z.string().min(1),
  specialistId: SpecialistIdSchema.nullable(),
  taskType: z.string().min(1),
  status: WorkflowTaskStatusSchema,
  dependsOn: z.array(z.string()),
  structuredInput: z.record(z.string(), z.unknown()),
  output: SpecialistExecutionResultSchema.nullable(),
  attempts: z.number().int().min(0),
  errorMessage: z.string().nullable(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type WorkflowTask = z.infer<typeof WorkflowTaskSchema>;

export const WORKFLOW_RETRY_DEFAULTS = {
  defaultMaxAttempts: 2,
  maxAttemptsLimit: 5,
  defaultTaskTimeoutMs: 30_000,
  baseBackoffMs: 250,
  maxBackoffMs: 5_000,
} as const;

export const WorkflowRunSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  companyId: z.uuid(),
  workflowType: WorkflowTypeSchema,
  status: WorkflowStatusSchema,
  input: z.record(z.string(), z.unknown()),
  idempotencyKey: z.string().nullable(),
  maxAttemptsPerTask: z.number().int().min(1).max(5).optional(),
  createdBy: z.uuid().nullable(),
  errorMessage: z.string().nullable(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type WorkflowRun = z.infer<typeof WorkflowRunSchema>;

export const WorkflowAuditLogSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid().nullable(),
  companyId: z.uuid().nullable(),
  actorUserId: z.uuid().nullable(),
  action: z.string().min(1),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
});
export type WorkflowAuditLog = z.infer<typeof WorkflowAuditLogSchema>;

export const WorkflowStatusResponseSchema = z.object({
  run: WorkflowRunSchema,
  tasks: z.array(WorkflowTaskSchema),
  auditLogs: z.array(WorkflowAuditLogSchema).optional(),
});
export type WorkflowStatusResponse = z.infer<typeof WorkflowStatusResponseSchema>;

export const WorkflowStepSummarySchema = z.object({
  key: z.string().min(1),
  kind: z.enum(["specialist", "synthesis", "memory", "approval"]),
  specialistId: SpecialistIdSchema.nullable(),
  taskType: z.string().min(1),
  dependsOn: z.array(z.string()),
});
export type WorkflowStepSummary = z.infer<typeof WorkflowStepSummarySchema>;

export const WorkflowDefinitionSummarySchema = z.object({
  type: WorkflowTypeSchema,
  label: z.string().min(1),
  description: z.string().min(1),
  hasApprovalCheckpoint: z.boolean(),
  steps: z.array(WorkflowStepSummarySchema),
});
export type WorkflowDefinitionSummary = z.infer<typeof WorkflowDefinitionSummarySchema>;

export const WorkflowListResponseSchema = z.object({
  runs: z.array(WorkflowRunSchema),
});
export type WorkflowListResponse = z.infer<typeof WorkflowListResponseSchema>;

export const WorkflowDefinitionsResponseSchema = z.object({
  definitions: z.array(WorkflowDefinitionSummarySchema),
});
export type WorkflowDefinitionsResponse = z.infer<typeof WorkflowDefinitionsResponseSchema>;

export const ResumeWorkflowInputSchema = z.object({
  approved: z.boolean().optional(),
  note: z.string().max(500).optional(),
});
export type ResumeWorkflowInput = z.infer<typeof ResumeWorkflowInputSchema>;

export const StartWorkflowInputSchema = z.object({
  workflowType: WorkflowTypeSchema,
  input: z.record(z.string(), z.unknown()).default({}),
  idempotencyKey: z.string().min(1).max(200).optional(),
  maxAttemptsPerTask: z.number().int().min(1).max(5).optional(),
  start: z.boolean().optional(),
});
export type StartWorkflowInput = z.infer<typeof StartWorkflowInputSchema>;
