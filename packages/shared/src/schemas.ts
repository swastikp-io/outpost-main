import { z } from "zod";

export const SPECIALIST_IDS = [
  "market_intelligence",
  "positioning_architect",
  "technical_translator",
  "distribution_strategist",
  "linkedin_specialist",
  "x_specialist",
  "content_auditor",
  "workflow_planner",
  "analytics_evaluator",
] as const;

export const SpecialistIdSchema = z.enum(SPECIALIST_IDS);
export type SpecialistId = z.infer<typeof SpecialistIdSchema>;

export const WorkspaceRoleSchema = z.enum(["owner", "admin", "member", "viewer"]);
export type WorkspaceRole = z.infer<typeof WorkspaceRoleSchema>;

export const ContentChannelSchema = z.enum(["linkedin", "x"]);
export type ContentChannel = z.infer<typeof ContentChannelSchema>;

export const ContentStatusSchema = z.enum(["draft", "pending_approval", "approved", "archived"]);
export type ContentStatus = z.infer<typeof ContentStatusSchema>;

export const McpScopeSchema = z.enum([
  "context:read",
  "memory:read",
  "memory:write",
  "content:propose",
  "content:approve",
  "workflows:run",
  "analytics:read",
]);
export type McpScope = z.infer<typeof McpScopeSchema>;

export const ServiceHealthSchema = z.object({
  service: z.string().min(1),
  status: z.enum(["ok", "degraded"]),
  version: z.string().min(1),
  timestamp: z.iso.datetime(),
  aiMode: z.literal("claude-desktop-mcp-no-backend-llm"),
});
export type ServiceHealth = z.infer<typeof ServiceHealthSchema>;

export const ApiErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    requestId: z.string().min(1),
    details: z.unknown().optional(),
  }),
});
export type ApiErrorEnvelope = z.infer<typeof ApiErrorEnvelopeSchema>;
