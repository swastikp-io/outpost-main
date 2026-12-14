import { z } from "zod";
import { ContentChannelSchema, ContentStatusSchema } from "./schemas.js";

/**
 * Social content library contracts. Shared by the dashboard (forms/filters),
 * the HTTP API, and — later — the MCP server, so every surface validates and
 * sanitizes content identically. Statuses are a lifecycle, never a shortcut:
 * content starts `draft` and only an explicit `approve_content` call (by an
 * owner/admin) can move it to `approved`.
 */

export const ContentPlatformSchema = ContentChannelSchema;
export type ContentPlatform = z.infer<typeof ContentPlatformSchema>;

export const ContentTypeSchema = z.enum(["post", "thread", "article", "comment", "reply"]);
export type ContentType = z.infer<typeof ContentTypeSchema>;

const MAX_BODY_LENGTH = 10000;
const MAX_REFERENCE_LENGTH = 200;
// eslint-disable-next-line no-control-regex -- intentionally stripping control characters from user input
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

function cleanBody(value: string): string {
  return value
    .replace(CONTROL_CHARS, "")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .trim();
}

const bodySchema = z.preprocess(
  (value) => (typeof value === "string" ? cleanBody(value) : value),
  z.string().min(1, "Content body is required.").max(MAX_BODY_LENGTH),
);

const optionalReference = z.preprocess((value) => {
  if (typeof value !== "string") return value;
  const cleaned = value.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
  return cleaned === "" ? undefined : cleaned;
}, z.string().min(1).max(MAX_REFERENCE_LENGTH).optional());

export const CreateContentInputSchema = z.object({
  platform: ContentPlatformSchema,
  body: bodySchema,
  contentType: ContentTypeSchema.default("post"),
  sourceConversationId: optionalReference,
  campaignReference: optionalReference,
});
export type CreateContentInput = z.infer<typeof CreateContentInputSchema>;

// No at-least-one-field refine here: after sanitization, `{}` and
// `{campaignReference: ""}` (an explicit clear) are indistinguishable.
// The service enforces non-empty updates using the caller's present keys.
export const UpdateContentInputSchema = z.object({
  body: bodySchema.optional(),
  contentType: ContentTypeSchema.optional(),
  sourceConversationId: optionalReference,
  campaignReference: optionalReference,
});
export type UpdateContentInput = z.infer<typeof UpdateContentInputSchema>;

export const ContentItemSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  companyId: z.uuid(),
  platform: ContentPlatformSchema,
  body: z.string().min(1).max(MAX_BODY_LENGTH),
  contentType: ContentTypeSchema,
  status: ContentStatusSchema,
  approvedAt: z.iso.datetime().nullable(),
  approvedBy: z.uuid().nullable(),
  sourceConversationId: z.string().nullable(),
  campaignReference: z.string().nullable(),
  currentVersion: z.number().int().min(1),
  createdBy: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ContentItem = z.infer<typeof ContentItemSchema>;

export const ContentVersionSchema = z.object({
  id: z.uuid(),
  contentId: z.uuid(),
  versionNumber: z.number().int().min(1),
  body: z.string().min(1),
  contentType: ContentTypeSchema,
  platform: ContentPlatformSchema,
  status: ContentStatusSchema,
  changeNote: z.string().nullable(),
  createdBy: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
});
export type ContentVersion = z.infer<typeof ContentVersionSchema>;

export const ContentSearchInputSchema = z.object({
  platform: ContentPlatformSchema.optional(),
  status: ContentStatusSchema.optional(),
  q: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((value) => (value === "" ? undefined : value)),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ContentSearchInput = z.infer<typeof ContentSearchInputSchema>;

export const ContentListResponseSchema = z.object({
  items: z.array(ContentItemSchema),
  total: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).optional(),
  offset: z.number().int().min(0).optional(),
});
export type ContentListResponse = z.infer<typeof ContentListResponseSchema>;

export const MEMORY_TYPES = [
  "company_fact",
  "product_knowledge",
  "icp_insight",
  "positioning_decision",
  "brand_voice",
  "approved_content",
  "customer_insight",
  "competitor_intelligence",
  "marketing_decision",
  "experiment_finding",
  "user_preference",
  "campaign_outcome",
] as const;
export const MemoryTypeSchema = z.enum(MEMORY_TYPES);
export type MemoryType = z.infer<typeof MemoryTypeSchema>;

export const MEMORY_TYPE_LABELS: Record<MemoryType, string> = {
  company_fact: "Company fact",
  product_knowledge: "Product knowledge",
  icp_insight: "ICP insight",
  positioning_decision: "Positioning decision",
  brand_voice: "Brand voice",
  approved_content: "Approved content",
  customer_insight: "Customer insight",
  competitor_intelligence: "Competitor intelligence",
  marketing_decision: "Marketing decision",
  experiment_finding: "Experiment finding",
  user_preference: "User preference",
  campaign_outcome: "Historical campaign outcome",
};

export const MemoryApprovalStatusSchema = z.enum([
  "unverified",
  "user_approved",
  "verified",
  "rejected",
]);
export type MemoryApprovalStatus = z.infer<typeof MemoryApprovalStatusSchema>;

export const CompanyMemoryEntrySchema = z.object({
  id: z.uuid(),
  memoryType: MemoryTypeSchema,
  title: z.string().min(1).max(200),
  content: z.string().min(1).max(MAX_BODY_LENGTH),
  source: z.string().max(200).nullable(),
  sourceReference: z.string().max(500).nullable(),
  confidence: z.number().min(0).max(1),
  approvalStatus: MemoryApprovalStatusSchema,
  supersedesId: z.uuid().nullable(),
  supersededBy: z.uuid().nullable(),
  lastAccessedAt: z.iso.datetime().nullable(),
  expirationAt: z.iso.datetime().nullable(),
  archivedAt: z.iso.datetime().nullable(),
  createdBy: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type CompanyMemoryEntry = z.infer<typeof CompanyMemoryEntrySchema>;

const memoryTitleSchema = z.preprocess(
  (value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : value),
  z.string().min(1, "Title is required.").max(200),
);

const memoryContentSchema = z.preprocess(
  (value) => (typeof value === "string" ? cleanBody(value) : value),
  z.string().min(1, "Content is required.").max(MAX_BODY_LENGTH),
);

const optionalMemoryText = (max: number) =>
  z.preprocess((value) => {
    if (typeof value !== "string") return value;
    const cleaned = value.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
    return cleaned === "" ? undefined : cleaned;
  }, z.string().min(1).max(max).optional());

export const SaveMemoryInputSchema = z.object({
  memoryType: MemoryTypeSchema,
  title: memoryTitleSchema,
  content: memoryContentSchema,
  source: optionalMemoryText(200),
  sourceReference: optionalMemoryText(500),
  confidence: z.number().min(0).max(1).optional(),
  approvalStatus: z.enum(["unverified", "user_approved", "verified"]).optional(),
  expirationAt: z.iso.datetime().optional(),
});
export type SaveMemoryInput = z.infer<typeof SaveMemoryInputSchema>;

export const UpdateMemoryInputSchema = z.object({
  memoryType: MemoryTypeSchema.optional(),
  title: memoryTitleSchema.optional(),
  content: memoryContentSchema.optional(),
  source: optionalMemoryText(200),
  sourceReference: optionalMemoryText(500),
  confidence: z.number().min(0).max(1).optional(),
  expirationAt: z.iso.datetime().nullable().optional(),
});
export type UpdateMemoryInput = z.infer<typeof UpdateMemoryInputSchema>;

export const MemorySearchInputSchema = z.object({
  q: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((value) => (value === "" ? undefined : value)),
  memoryType: MemoryTypeSchema.optional(),
  approvalStatus: MemoryApprovalStatusSchema.optional(),
  includeOutdated: z
    .preprocess((value) => value === true || value === "true", z.boolean())
    .default(false),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type MemorySearchInput = z.infer<typeof MemorySearchInputSchema>;

export const MemoryListResponseSchema = z.object({
  entries: z.array(CompanyMemoryEntrySchema),
  total: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).optional(),
  offset: z.number().int().min(0).optional(),
});
export type MemoryListResponse = z.infer<typeof MemoryListResponseSchema>;
