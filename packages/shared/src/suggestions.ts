import { z } from "zod";

export const SUGGESTION_CATEGORIES = [
  "market_intelligence",
  "customer_psychology",
  "positioning",
  "technical_storytelling",
  "content",
  "gtm",
  "growth",
  "b2b_sales",
  "community",
  "marketing_analytics",
] as const;
export const SuggestionCategorySchema = z.enum(SUGGESTION_CATEGORIES);
export type SuggestionCategory = z.infer<typeof SuggestionCategorySchema>;

export const SUGGESTION_CATEGORY_LABELS: Record<SuggestionCategory, string> = {
  market_intelligence: "Market intelligence",
  customer_psychology: "Customer psychology",
  positioning: "Positioning",
  technical_storytelling: "Technical storytelling",
  content: "Content",
  gtm: "Go-to-market",
  growth: "Growth",
  b2b_sales: "B2B sales",
  community: "Community",
  marketing_analytics: "Marketing analytics",
};

export const SuggestionStatusSchema = z.enum(["active", "dismissed", "completed", "superseded"]);
export type SuggestionStatus = z.infer<typeof SuggestionStatusSchema>;

export const SuggestionSchema = z.object({
  id: z.uuid(),
  companyId: z.uuid(),
  workspaceId: z.uuid(),
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(1000),
  suggestedPrompt: z.string().min(1).max(2000),
  category: SuggestionCategorySchema,
  rationale: z.string().min(1).max(1000),
  priority: z.number().int().min(1).max(100),
  status: SuggestionStatusSchema,
  dedupeKey: z.string().min(1).max(128),
  contextSignature: z.string().min(1).max(128),
  evidence: z.array(z.string()),
  relatedProjectId: z.uuid().nullable(),
  relatedWorkflowId: z.uuid().nullable(),
  generatedAt: z.iso.datetime(),
  dismissedAt: z.iso.datetime().nullable(),
  completedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Suggestion = z.infer<typeof SuggestionSchema>;

export const SuggestionListFilterSchema = z.object({
  category: SuggestionCategorySchema.optional(),
  status: SuggestionStatusSchema.default("active"),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type SuggestionListFilter = z.infer<typeof SuggestionListFilterSchema>;

export const SuggestionListResponseSchema = z.object({
  suggestions: z.array(SuggestionSchema),
  total: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).optional(),
  offset: z.number().int().min(0).optional(),
});
export type SuggestionListResponse = z.infer<typeof SuggestionListResponseSchema>;
