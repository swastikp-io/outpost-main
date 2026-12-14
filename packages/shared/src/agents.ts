import { z } from "zod";
import { SpecialistIdSchema } from "./schemas.js";

/**
 * TypeScript-side contracts for invoking the deterministic Python
 * specialists. The Python service speaks snake_case on the wire; the API
 * client maps between the two shapes so dashboard/MCP code stays camelCase.
 */

export const SpecialistExecutionRequestSchema = z.object({
  companyId: z.string().min(1),
  taskId: z.string().min(1),
  taskType: z.string().min(1),
  structuredInput: z.record(z.string(), z.unknown()).default({}),
  companyContextReference: z.record(z.string(), z.unknown()).default({}),
  executionMetadata: z.record(z.string(), z.unknown()).default({}),
});
export type SpecialistExecutionRequest = z.infer<typeof SpecialistExecutionRequestSchema>;

export const SpecialistEvidenceSourceSchema = z.object({
  reference: z.string().min(1),
  sourceType: z.string().min(1),
  note: z.string(),
  supportedClaims: z.array(z.string()).optional(),
});
export type SpecialistEvidenceSource = z.infer<typeof SpecialistEvidenceSourceSchema>;

export const SpecialistExecutionResultSchema = z.object({
  executionStatus: z.enum(["succeeded", "failed"]),
  specialistName: z.string().min(1),
  taskId: z.string().min(1),
  structuredOutput: z.record(z.string(), z.unknown()),
  evidenceSources: z.array(SpecialistEvidenceSourceSchema),
  assumptions: z.array(z.string()),
  limitations: z.array(z.string()),
  recommendations: z.array(z.string()),
  executionMetrics: z.record(z.string(), z.number()),
});
export type SpecialistExecutionResult = z.infer<typeof SpecialistExecutionResultSchema>;

export const AgentSpecialistDescriptorSchema = z.object({
  specialistId: SpecialistIdSchema,
  displayName: z.string().min(1),
  purpose: z.string().min(1),
  version: z.string().min(1).optional(),
  disciplines: z.array(z.string()).optional(),
  supportingModules: z.array(z.string()).optional(),
  taskTypes: z.array(z.string()),
  deterministic: z.literal(true),
  usesExternalLlm: z.literal(false),
});
export type AgentSpecialistDescriptor = z.infer<typeof AgentSpecialistDescriptorSchema>;
