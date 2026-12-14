import { z } from "zod";
import { WorkspaceRoleSchema } from "./schemas.js";

/**
 * Company onboarding contracts shared by apps/web (form validation) and
 * apps/api (server-side validation). Every section has a full schema (all
 * required fields enforced) and a draft schema (partial progress allowed,
 * format still validated). Sanitization (trimming, control-character
 * stripping, list de-duplication, URL normalization) happens here so the
 * client and server can never disagree about what is stored.
 */

const MAX_SHORT_TEXT = 120;
const MAX_LONG_TEXT = 2000;
const MAX_URL_LENGTH = 500;
const MAX_LIST_ITEMS = 20;
const MAX_LIST_ITEM_LENGTH = 300;
const MAX_ATTRIBUTES_BYTES = 8192;
const MAX_ATTRIBUTE_KEYS = 20;

// eslint-disable-next-line no-control-regex -- intentionally stripping control characters from user input
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

function cleanSingleLine(value: string): string {
  return value.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
}

function cleanMultiline(value: string): string {
  return value
    .replace(CONTROL_CHARS, "")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .trim();
}

function cleanText(maxLength: number, multiline = false) {
  return z.preprocess((value) => {
    if (typeof value !== "string") return value;
    const cleaned = multiline ? cleanMultiline(value) : cleanSingleLine(value);
    return cleaned === "" ? undefined : cleaned;
  }, z.string().min(1).max(maxLength));
}

function optionalCleanText(maxLength: number, multiline = false) {
  return z.preprocess((value) => {
    if (typeof value !== "string") return value;
    const cleaned = multiline ? cleanMultiline(value) : cleanSingleLine(value);
    return cleaned === "" ? undefined : cleaned;
  }, z.string().min(1).max(maxLength).optional());
}

/** Accepts a comma/newline separated string or an array; trims and de-duplicates. */
function cleanList(value: unknown): string[] | undefined {
  const rawItems: string[] = [];
  if (typeof value === "string") {
    rawItems.push(...value.split(/[\n,]/));
  } else if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === "string") rawItems.push(...item.split(/[\n,]/));
      else return value as string[];
    }
  } else {
    return value as string[];
  }
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of rawItems) {
    const text = cleanSingleLine(item);
    if (text === "") continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(text);
  }
  return cleaned;
}

function listField(options: { required: boolean }) {
  const array = z
    .array(z.string().min(1).max(MAX_LIST_ITEM_LENGTH))
    .max(MAX_LIST_ITEMS, `At most ${String(MAX_LIST_ITEMS)} items are allowed`);
  // Zod v4: preprocess output keys are required-but-undefined; a
  // transform+pipe wrapped in .optional() keeps the key truly optional.
  return options.required
    ? z.preprocess(cleanList, array.min(1, "At least one entry is required"))
    : z
        .unknown()
        .transform((value) => cleanList(value))
        .pipe(array)
        .optional();
}

/**
 * Normalizes a user-supplied URL: adds https:// when the scheme is missing,
 * rejects credentials, non-http(s) schemes, and hosts without a dot
 * (except localhost). Optionally restricts the host to a social domain.
 */
function urlField(hostCheck?: { label: string; hosts: string[] }) {
  const schema = z
    .string()
    .max(MAX_URL_LENGTH)
    .transform((value, ctx) => {
      const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`;
      let url: URL;
      try {
        url = new URL(withScheme);
      } catch {
        ctx.addIssue({ code: "custom", message: "Enter a valid URL" });
        return z.NEVER;
      }
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        ctx.addIssue({ code: "custom", message: "URL must use http or https" });
        return z.NEVER;
      }
      if (url.username !== "" || url.password !== "") {
        ctx.addIssue({ code: "custom", message: "URL must not contain credentials" });
        return z.NEVER;
      }
      const hostname = url.hostname.toLowerCase();
      if (hostname !== "localhost" && !hostname.includes(".")) {
        ctx.addIssue({ code: "custom", message: "Enter a valid URL" });
        return z.NEVER;
      }
      if (hostCheck && !hostCheck.hosts.includes(hostname)) {
        ctx.addIssue({
          code: "custom",
          message: `Expected a ${hostCheck.label} URL`,
        });
        return z.NEVER;
      }
      return url.href;
    });
  return z.preprocess((value) => {
    if (typeof value !== "string") return value;
    const trimmed = value.trim();
    return trimmed === "" ? undefined : trimmed;
  }, schema);
}

function optionalUrlField(hostCheck?: { label: string; hosts: string[] }) {
  const inner = urlField(hostCheck);
  return z.preprocess((value) => {
    if (typeof value !== "string") return value;
    return value.trim() === "" ? undefined : value.trim();
  }, inner.optional());
}

export const CompanyStageSchema = z.enum([
  "idea",
  "pre_seed",
  "seed",
  "early_stage",
  "growth",
  "mature",
]);
export type CompanyStage = z.infer<typeof CompanyStageSchema>;

export const COMPANY_STAGES: { value: CompanyStage; label: string }[] = [
  { value: "idea", label: "Idea stage" },
  { value: "pre_seed", label: "Pre-seed" },
  { value: "seed", label: "Seed" },
  { value: "early_stage", label: "Early stage" },
  { value: "growth", label: "Growth" },
  { value: "mature", label: "Mature / established" },
];

export const COMPANY_SIZE_VALUES = [
  "1-10",
  "11-50",
  "51-200",
  "201-500",
  "501-1000",
  "1000+",
] as const;
export const CompanySizeSchema = z.enum(COMPANY_SIZE_VALUES);
export type CompanySize = z.infer<typeof CompanySizeSchema>;

/** Genuinely flexible attributes only; capped in keys and serialized size. */
export const CompanyAttributesSchema = z
  .record(z.string(), z.unknown())
  .refine((value) => Object.keys(value).length <= MAX_ATTRIBUTE_KEYS, {
    error: `At most ${String(MAX_ATTRIBUTE_KEYS)} attributes are allowed`,
  })
  .refine((value) => JSON.stringify(value).length <= MAX_ATTRIBUTES_BYTES, {
    error: "Attributes are too large",
  });
export type CompanyAttributes = z.infer<typeof CompanyAttributesSchema>;

// --- Step 1: Company identity ---------------------------------------------

export const CompanyIdentitySchema = z.object({
  name: cleanText(MAX_SHORT_TEXT),
  websiteUrl: urlField(),
  description: optionalCleanText(MAX_LONG_TEXT, true),
  industry: cleanText(MAX_SHORT_TEXT),
  stage: CompanyStageSchema,
});
export type CompanyIdentity = z.infer<typeof CompanyIdentitySchema>;

/** Draft identity: the company name is still required (it keys the record). */
export const CompanyIdentityDraftSchema = z.object({
  name: cleanText(MAX_SHORT_TEXT),
  websiteUrl: urlField().optional(),
  description: optionalCleanText(MAX_LONG_TEXT, true),
  industry: optionalCleanText(MAX_SHORT_TEXT),
  stage: CompanyStageSchema.optional(),
});
export type CompanyIdentityDraft = z.infer<typeof CompanyIdentityDraftSchema>;

// --- Step 3: Product understanding ----------------------------------------

export const ProductUnderstandingSchema = z.object({
  whatBuild: cleanText(MAX_LONG_TEXT, true),
  problemSolved: cleanText(MAX_LONG_TEXT, true),
  coreFeatures: listField({ required: false }),
  customerBenefits: listField({ required: false }),
  differentiation: optionalCleanText(MAX_LONG_TEXT, true),
});
export type ProductUnderstanding = z.infer<typeof ProductUnderstandingSchema>;

// Drafts are explicit (not `.partial()` of the full schema): `.partial()`
// wraps preprocess effects in ZodOptional, which still rejects fields that
// sanitize to "empty" (e.g. "" -> undefined -> inner string check fails).
export const ProductUnderstandingDraftSchema = z.object({
  whatBuild: optionalCleanText(MAX_LONG_TEXT, true),
  problemSolved: optionalCleanText(MAX_LONG_TEXT, true),
  coreFeatures: listField({ required: false }),
  customerBenefits: listField({ required: false }),
  differentiation: optionalCleanText(MAX_LONG_TEXT, true),
});
export type ProductUnderstandingDraft = z.infer<typeof ProductUnderstandingDraftSchema>;

// --- Step 4: Ideal Customer Profile ---------------------------------------

export const IcpSchema = z.object({
  targetIndustries: listField({ required: true }),
  companySizes: z.array(CompanySizeSchema).max(COMPANY_SIZE_VALUES.length).optional(),
  geographicMarkets: listField({ required: false }),
  buyerRoles: listField({ required: true }),
  decisionMakers: listField({ required: false }),
  customerPainPoints: listField({ required: true }),
  purchaseTriggers: listField({ required: false }),
});
export type Icp = z.infer<typeof IcpSchema>;

export const IcpDraftSchema = z.object({
  targetIndustries: listField({ required: false }),
  companySizes: z.array(CompanySizeSchema).max(COMPANY_SIZE_VALUES.length).optional(),
  geographicMarkets: listField({ required: false }),
  buyerRoles: listField({ required: false }),
  decisionMakers: listField({ required: false }),
  customerPainPoints: listField({ required: false }),
  purchaseTriggers: listField({ required: false }),
});
export type IcpDraft = z.infer<typeof IcpDraftSchema>;

// --- Step 5: Marketing context ---------------------------------------------

export const MarketingContextSchema = z.object({
  positioning: cleanText(MAX_LONG_TEXT, true),
  competitors: listField({ required: false }),
  marketingObjectives: listField({ required: true }),
  acquisitionChannels: listField({ required: false }),
  businessGoals: listField({ required: false }),
});
export type MarketingContext = z.infer<typeof MarketingContextSchema>;

export const MarketingContextDraftSchema = z.object({
  positioning: optionalCleanText(MAX_LONG_TEXT, true),
  competitors: listField({ required: false }),
  marketingObjectives: listField({ required: false }),
  acquisitionChannels: listField({ required: false }),
  businessGoals: listField({ required: false }),
});
export type MarketingContextDraft = z.infer<typeof MarketingContextDraftSchema>;

// --- Step 2: Social presence (profile URLs only) ----------------------------

export const SocialPresenceSchema = z.object({
  linkedinUrl: optionalUrlField({
    label: "LinkedIn",
    hosts: ["linkedin.com", "www.linkedin.com"],
  }),
  xUrl: optionalUrlField({
    label: "X",
    hosts: ["x.com", "www.x.com", "twitter.com", "www.twitter.com"],
  }),
});
export type SocialPresence = z.infer<typeof SocialPresenceSchema>;

export const SocialPresenceDraftSchema = SocialPresenceSchema;
export type SocialPresenceDraft = z.infer<typeof SocialPresenceDraftSchema>;

// --- Website metadata autofill (deterministic extraction, no LLM) ----------

export const WebsiteAutofillInputSchema = z.object({
  websiteUrl: urlField(),
});
export type WebsiteAutofillInput = z.infer<typeof WebsiteAutofillInputSchema>;

export const WebsiteAutofillResultSchema = z.object({
  suggestedName: z.string().max(MAX_SHORT_TEXT).nullable(),
  suggestedDescription: z.string().max(MAX_LONG_TEXT).nullable(),
  suggestedLinkedinUrl: z.string().max(MAX_URL_LENGTH).nullable(),
  suggestedXUrl: z.string().max(MAX_URL_LENGTH).nullable(),
});
export type WebsiteAutofillResult = z.infer<typeof WebsiteAutofillResultSchema>;

// --- Aggregate state ---------------------------------------------------------

export const ONBOARDING_STEP_IDS = [1, 2, 3, 4, 5] as const;
export type OnboardingStepId = (typeof ONBOARDING_STEP_IDS)[number];

export const ONBOARDING_STEPS: { id: OnboardingStepId; title: string; description: string }[] = [
  { id: 1, title: "Company identity", description: "Who you are" },
  { id: 2, title: "Social presence", description: "Where to find you" },
  { id: 3, title: "Product understanding", description: "What you build" },
  { id: 4, title: "Ideal customers", description: "Who you serve" },
  { id: 5, title: "Marketing context", description: "How you compete" },
];

export const OnboardingStatusSchema = z.enum(["not_started", "in_progress", "completed"]);
export type OnboardingStatus = z.infer<typeof OnboardingStatusSchema>;

export const OnboardingStateSchema = z.object({
  status: OnboardingStatusSchema,
  currentStep: z.number().int().min(1).max(5),
  companyId: z.uuid().nullable(),
  workspaceId: z.uuid().nullable(),
  workspaceName: z.string().max(160).optional(),
  workspaceRole: WorkspaceRoleSchema.optional(),
  profileInitialized: z.boolean(),
  initializedAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime().nullable(),
  identity: CompanyIdentityDraftSchema.nullable(),
  product: ProductUnderstandingDraftSchema.nullable(),
  icp: IcpDraftSchema.nullable(),
  marketing: MarketingContextDraftSchema.nullable(),
  social: SocialPresenceDraftSchema.nullable(),
  /** Reserved for genuinely flexible attributes; onboarding steps do not write it. */
  attributes: CompanyAttributesSchema,
});
export type OnboardingState = z.infer<typeof OnboardingStateSchema>;

export const WorkspaceMemberSummarySchema = z.object({
  userId: z.uuid(),
  role: WorkspaceRoleSchema,
  createdAt: z.iso.datetime(),
});
export type WorkspaceMemberSummary = z.infer<typeof WorkspaceMemberSummarySchema>;

export const WorkspaceSettingsSchema = z.object({
  workspaceId: z.uuid(),
  workspaceName: z.string().min(1).max(160),
  role: WorkspaceRoleSchema,
  members: z.array(WorkspaceMemberSummarySchema),
});
export type WorkspaceSettings = z.infer<typeof WorkspaceSettingsSchema>;

export const UpdateWorkspaceSettingsInputSchema = z.object({
  workspaceName: z.preprocess(
    (value) => (typeof value === "string" ? cleanSingleLine(value) : value),
    z.string().min(1, "Workspace name is required.").max(160),
  ),
});
export type UpdateWorkspaceSettingsInput = z.infer<typeof UpdateWorkspaceSettingsInputSchema>;

export const InviteRoleSchema = z.enum(["admin", "member", "viewer"]);
export type InviteRole = z.infer<typeof InviteRoleSchema>;

export const InvitationStatusSchema = z.enum(["pending", "accepted", "revoked", "expired"]);
export type InvitationStatus = z.infer<typeof InvitationStatusSchema>;

export const WorkspaceInvitationSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  email: z.email().max(320),
  role: InviteRoleSchema,
  status: InvitationStatusSchema,
  invitedByUserId: z.uuid().nullable(),
  expiresAt: z.iso.datetime(),
  acceptedAt: z.iso.datetime().nullable(),
  acceptedByUserId: z.uuid().nullable(),
  revokedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type WorkspaceInvitation = z.infer<typeof WorkspaceInvitationSchema>;

export const CreateWorkspaceInvitationInputSchema = z.object({
  email: z.preprocess(
    (value) => (typeof value === "string" ? value.trim().toLowerCase() : value),
    z.email("Enter a valid email address.").max(320),
  ),
  role: InviteRoleSchema,
  expiresInDays: z.coerce.number().int().min(1).max(30).optional(),
});
export type CreateWorkspaceInvitationInput = z.infer<typeof CreateWorkspaceInvitationInputSchema>;

export const CreateWorkspaceInvitationResponseSchema = z.object({
  invitation: WorkspaceInvitationSchema,
  token: z.string().min(16),
});
export type CreateWorkspaceInvitationResponse = z.infer<
  typeof CreateWorkspaceInvitationResponseSchema
>;

export const AcceptWorkspaceInvitationInputSchema = z.object({
  token: z.preprocess(
    (value) => (typeof value === "string" ? value.trim() : value),
    z.string().min(16, "Enter a valid invitation token.").max(512),
  ),
});
export type AcceptWorkspaceInvitationInput = z.infer<typeof AcceptWorkspaceInvitationInputSchema>;

export const AcceptWorkspaceInvitationResponseSchema = z.object({
  workspaceId: z.uuid(),
  workspaceName: z.string().min(1).max(160),
  role: InviteRoleSchema,
  invitation: WorkspaceInvitationSchema,
});
export type AcceptWorkspaceInvitationResponse = z.infer<
  typeof AcceptWorkspaceInvitationResponseSchema
>;

export const WorkspaceInvitationListResponseSchema = z.object({
  invitations: z.array(WorkspaceInvitationSchema),
});
export type WorkspaceInvitationListResponse = z.infer<typeof WorkspaceInvitationListResponseSchema>;

export interface OnboardingCompletionIssue {
  step: OnboardingStepId;
  field: string;
  message: string;
}

const FULL_STEP_SCHEMAS: Record<OnboardingStepId, z.ZodType> = {
  1: CompanyIdentitySchema,
  2: SocialPresenceSchema,
  3: ProductUnderstandingSchema,
  4: IcpSchema,
  5: MarketingContextSchema,
};

const DRAFT_STEP_SCHEMAS: Record<OnboardingStepId, z.ZodType> = {
  1: CompanyIdentityDraftSchema,
  2: SocialPresenceDraftSchema,
  3: ProductUnderstandingDraftSchema,
  4: IcpDraftSchema,
  5: MarketingContextDraftSchema,
};

export function getOnboardingStepSchema(step: OnboardingStepId, tier: "draft" | "full") {
  return tier === "full" ? FULL_STEP_SCHEMAS[step] : DRAFT_STEP_SCHEMAS[step];
}

/**
 * Validates every section at completion tier. Returns one issue per invalid
 * field so the UI can jump to the earliest incomplete step.
 */
export function collectOnboardingCompletionIssues(
  state: Pick<OnboardingState, "identity" | "product" | "icp" | "marketing" | "social">,
): OnboardingCompletionIssue[] {
  const sections: [OnboardingStepId, unknown][] = [
    [1, state.identity],
    [2, state.social],
    [3, state.product],
    [4, state.icp],
    [5, state.marketing],
  ];
  const issues: OnboardingCompletionIssue[] = [];
  for (const [step, section] of sections) {
    const result = FULL_STEP_SCHEMAS[step].safeParse(section ?? {});
    if (!result.success) {
      for (const issue of result.error.issues) {
        issues.push({
          step,
          field: issue.path.join(".") || "_step",
          message: issue.message,
        });
      }
    }
  }
  return issues;
}

export function isOnboardingStepComplete(step: OnboardingStepId, section: unknown): boolean {
  return FULL_STEP_SCHEMAS[step].safeParse(section ?? {}).success;
}
