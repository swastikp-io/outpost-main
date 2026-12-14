import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  CompanyMemoryEntrySchema,
  ContentItemSchema,
  ContentPlatformSchema,
  ContentTypeSchema,
  MemoryApprovalStatusSchema,
  MemoryTypeSchema,
  SuggestionCategorySchema,
  SuggestionSchema,
  WorkflowRunSchema,
  WorkflowTaskSchema,
  WorkflowTypeSchema,
  getOnboardingStepSchema,
  type ContentItem,
  type McpScope,
  type OnboardingState,
} from "@outpost/shared";
import { z } from "zod";
import { ContentDomainError } from "../content/errors.js";
import type { ContentService } from "../content/service.js";
import type { MemoryService } from "../memory/service.js";
import type { OnboardingStore } from "../onboarding/store.js";
import type { McpPrincipal } from "../oauth/service.js";
import type { AnalyticsService } from "../analytics/service.js";
import type { SuggestionService } from "../suggestions/service.js";
import type { WorkflowOrchestrator, WorkflowSnapshot } from "../workflows/orchestrator.js";

export interface McpAuditRecord {
  workspaceId: string;
  companyId: string;
  actorUserId: string;
  action: string;
  metadata: Record<string, unknown>;
}

export interface McpToolDeps {
  content: ContentService;
  onboarding: OnboardingStore;
  memory: MemoryService;
  principal: McpPrincipal;
  workflows?: WorkflowOrchestrator | undefined;
  suggestions?: SuggestionService | undefined;
  analytics?: AnalyticsService | undefined;
  logEvent?: ((event: string, fields: Record<string, unknown>) => void) | undefined;
  recordAudit?: ((audit: McpAuditRecord) => Promise<void>) | undefined;
}

const toolOutputSchema = z.object({
  result: z.record(z.string(), z.unknown()).optional(),
  items: z.array(ContentItemSchema).optional(),
  item: ContentItemSchema.optional(),
  entries: z.array(CompanyMemoryEntrySchema).optional(),
  total: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).optional(),
  offset: z.number().int().min(0).optional(),
  error: z.string().optional(),
});

function ok(structured: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(structured) }],
    structuredContent: structured,
  };
}

function fail(message: string) {
  return {
    content: [{ type: "text" as const, text: message }],
    structuredContent: { error: message },
    isError: true,
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof ContentDomainError || error instanceof Error) return error.message;
  return "Unexpected error.";
}

const stringList = (label: string) => z.array(z.string().min(1).max(300)).max(20).describe(label);

const identityInput = z.object({
  name: z.string().min(1).max(120).describe("Company name"),
  websiteUrl: z.string().max(500).describe("Company website URL"),
  description: z.string().max(2000).optional().describe("Company description"),
  industry: z.string().min(1).max(120).describe("Industry"),
  stage: z
    .enum(["idea", "pre_seed", "seed", "early_stage", "growth", "mature"])
    .describe("Company stage"),
});

const productInput = z.object({
  whatBuild: z.string().min(1).max(2000).describe("What the company builds"),
  problemSolved: z.string().min(1).max(2000).describe("Problem the product solves"),
  coreFeatures: stringList("Core features").optional(),
  customerBenefits: stringList("Customer benefits").optional(),
  differentiation: z.string().max(2000).optional().describe("What makes it different"),
});

const icpInput = z.object({
  targetIndustries: stringList("Target industries"),
  companySizes: z
    .array(z.enum(["1-10", "11-50", "51-200", "201-500", "501-1000", "1000+"]))
    .optional()
    .describe("Company sizes served"),
  geographicMarkets: stringList("Geographic markets").optional(),
  buyerRoles: stringList("Buyer roles"),
  decisionMakers: stringList("Decision-makers").optional(),
  customerPainPoints: stringList("Customer pain points"),
  purchaseTriggers: stringList("Purchase triggers").optional(),
});

const marketingInput = z.object({
  positioning: z.string().min(1).max(2000).describe("Current positioning"),
  competitors: stringList("Main competitors").optional(),
  marketingObjectives: stringList("Marketing objectives"),
  acquisitionChannels: stringList("Current acquisition channels").optional(),
  businessGoals: stringList("Business goals").optional(),
});

const socialInput = z.object({
  linkedinUrl: z.string().max(500).optional().describe("Company LinkedIn profile URL"),
  xUrl: z.string().max(500).optional().describe("Company X profile URL"),
});

/**
 * Registers all Outpost business tools on an MCP server instance. Tools are
 * thin adapters over ContentService / OnboardingStore / MemoryService: the
 * principal (from the OAuth access token) supplies identity and scopes, and
 * no tool accepts a company_id — tenancy always derives from the token.
 */
export function registerOutpostTools(server: McpServer, deps: McpToolDeps): void {
  const { principal } = deps;

  function requireScope(scope: McpScope): void {
    if (!principal.scopes.includes(scope)) {
      throw new Error(`Missing required scope: ${scope}`);
    }
  }

  async function loadOwnState(): Promise<OnboardingState> {
    const state = await deps.onboarding.load(principal.userId);
    if (state.companyId !== principal.companyId) {
      throw new Error("Authenticated company context is unavailable for this token.");
    }
    return state;
  }

  async function recordMcpAudit(
    toolName: string,
    resourceType: string,
    resourceId: string | null | undefined,
    metadata: Record<string, unknown> = {},
  ): Promise<void> {
    await deps.recordAudit?.({
      workspaceId: principal.workspaceId,
      companyId: principal.companyId,
      actorUserId: principal.userId,
      action: `mcp.${toolName}`,
      metadata: {
        via: "mcp",
        clientId: principal.clientId,
        resourceType,
        ...(resourceId ? { resourceId } : {}),
        ...metadata,
      },
    });
  }

  function assertOwnItem(item: { companyId: string }): void {
    if (item.companyId !== principal.companyId) {
      throw new ContentDomainError("CONTENT_NOT_FOUND", "Content not found.");
    }
  }

  server.registerTool(
    "get_company_context",
    {
      description:
        "WHAT: Return the full structured company context of the authenticated Outpost company (identity, product, ICP, marketing, social profiles, onboarding status). WHEN: Call this first whenever the user asks anything about their company, product, customers, positioning, competitors, or objectives — before answering from memory or asking the user to repeat themselves. INPUTS: none. RETURNS: structured {result: {status, identity, product, icp, marketing, social, ...}}; missing sections or fields are null — report them as not recorded, never invent values. MUTATES DATA: no (read-only, idempotent). APPROVAL NEEDED: no; requires context:read scope.",
      inputSchema: z.object({}),
      outputSchema: toolOutputSchema,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      try {
        requireScope("context:read");
        const state = await loadOwnState();
        return ok({
          result: {
            status: state.status,
            currentStep: state.currentStep,
            profileInitialized: state.profileInitialized,
            identity: state.identity,
            product: state.product,
            icp: state.icp,
            marketing: state.marketing,
            social: state.social,
          },
        });
      } catch (error) {
        return fail(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "get_company_profile",
    {
      description:
        "WHAT: Return only the company identity profile (name, website, description, industry, stage). WHEN: The user asks who the company is, what it does in one line, its industry/stage, or you need identity facts for writing. INPUTS: none. RETURNS: structured {result: {identity}} (fields may be null when not recorded). MUTATES DATA: no (read-only, idempotent). APPROVAL NEEDED: no; requires context:read scope. Prefer get_company_context when you need more than identity.",
      inputSchema: z.object({}),
      outputSchema: toolOutputSchema,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      try {
        requireScope("context:read");
        const state = await loadOwnState();
        return ok({ result: { identity: state.identity } });
      } catch (error) {
        return fail(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "get_company_icp",
    {
      description:
        "WHAT: Return the ideal customer profile (target industries, company sizes, geographic markets, buyer roles, decision-makers, pain points, purchase triggers). WHEN: Writing or reviewing content, answering targeting questions, or checking who the product is for. INPUTS: none. RETURNS: structured {result: {icp}} (icp may be null; lists may be empty). MUTATES DATA: no (read-only, idempotent). APPROVAL NEEDED: no; requires context:read scope.",
      inputSchema: z.object({}),
      outputSchema: toolOutputSchema,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      try {
        requireScope("context:read");
        const state = await loadOwnState();
        return ok({ result: { icp: state.icp } });
      } catch (error) {
        return fail(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "get_company_competitors",
    {
      description:
        "WHAT: Return the main competitors recorded in the company's marketing context. WHEN: The user asks about competitors/competitive landscape, or you are drafting differentiation-sensitive content and must not misstate rivals. INPUTS: none. RETURNS: structured {result: {competitors: string[]}} (empty array when none recorded — say so rather than inventing competitor names). MUTATES DATA: no (read-only, idempotent). APPROVAL NEEDED: no; requires context:read scope.",
      inputSchema: z.object({}),
      outputSchema: toolOutputSchema,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      try {
        requireScope("context:read");
        const state = await loadOwnState();
        return ok({ result: { competitors: state.marketing?.competitors ?? [] } });
      } catch (error) {
        return fail(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "update_company_context",
    {
      description:
        "WHAT: Update sections of the authenticated company's stored context (identity, product, icp, marketing, social). WHEN: The user explicitly tells you a company fact to save/correct (e.g. 'our positioning is X', 'we now sell to healthcare'), after confirming the change with them. INPUTS: only the sections/fields to change — omitted fields keep stored values; an explicit empty string clears an optional field. RETURNS: structured {result} with the full updated context. MUTATES DATA: YES — persistent and visible in the dashboard immediately; sections save sequentially. APPROVAL NEEDED: the user's explicit instruction to make the change; requires memory:write scope. Never use this to store guesses — only facts the user stated.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: z.object({
        identity: identityInput.optional(),
        product: productInput.optional(),
        icp: icpInput.optional(),
        marketing: marketingInput.optional(),
        social: socialInput.optional(),
      }),
      outputSchema: toolOutputSchema,
    },
    async (input) => {
      try {
        requireScope("memory:write");
        const state = await loadOwnState();
        const sections = [
          { step: 1 as const, key: "identity", patch: input.identity, existing: state.identity },
          { step: 2 as const, key: "social", patch: input.social, existing: state.social },
          { step: 3 as const, key: "product", patch: input.product, existing: state.product },
          { step: 4 as const, key: "icp", patch: input.icp, existing: state.icp },
          { step: 5 as const, key: "marketing", patch: input.marketing, existing: state.marketing },
        ];
        let current = state;
        for (const section of sections) {
          if (!section.patch) continue;
          const merged: Record<string, unknown> = {
            ...(section.existing ?? {}),
            ...section.patch,
          };
          const parsed = getOnboardingStepSchema(section.step, "draft").safeParse(merged);
          if (!parsed.success) {
            const first = parsed.error.issues[0];
            return fail(
              `Invalid ${section.key}: ${first?.path.join(".") ?? "input"} ${first?.message ?? "failed validation"}`,
            );
          }
          current = await deps.onboarding.saveStep(
            principal.userId,
            section.step,
            parsed.data as Record<string, unknown>,
            Object.keys(merged),
          );
          if (current.companyId !== principal.companyId) {
            return fail("Authenticated company context changed unexpectedly.");
          }
        }
        const updatedSections = sections.filter((s) => Boolean(s.patch)).map((s) => s.key);
        await recordMcpAudit("update_company_context", "company_context", principal.companyId, {
          sectionsUpdated: updatedSections,
        });
        deps.logEvent?.("mcp.context_updated", {
          userId: principal.userId,
          companyId: principal.companyId,
          clientId: principal.clientId,
        });
        return ok({
          result: {
            status: current.status,
            identity: current.identity,
            product: current.product,
            icp: current.icp,
            marketing: current.marketing,
            social: current.social,
          },
        });
      } catch (error) {
        if (error instanceof ContentDomainError) return fail(error.message);
        return fail(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "create_content_draft",
    {
      description:
        "WHAT: Save new LinkedIn/X content as a DRAFT in the authenticated company's library. WHEN: Only after you have presented the exact draft text to the user and they approve saving it (or explicitly asked you to save a draft). First retrieve context + approved history, draft in conversation, and get approval — do not create drafts the user has not seen. INPUTS: platform (linkedin|x), body (required), contentType, optional sourceConversationId/campaignReference. RETURNS: structured {item} with id, status=draft, currentVersion=1. MUTATES DATA: YES (creates a draft record). APPROVAL NEEDED: user's explicit approval of the exact text before calling; requires content:propose scope. A draft is NOT approved and NOT published.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: z.object({
        platform: ContentPlatformSchema.describe("linkedin or x"),
        body: z.string().min(1).max(10000).describe("Post body text"),
        contentType: ContentTypeSchema.optional().describe(
          "post (default), thread, article, comment, or reply",
        ),
        sourceConversationId: z
          .string()
          .max(200)
          .optional()
          .describe("Originating conversation identifier, if known"),
        campaignReference: z.string().max(200).optional().describe("Campaign or project reference"),
      }),
      outputSchema: toolOutputSchema,
    },
    async (input) => {
      try {
        requireScope("content:propose");
        const item = await deps.content.createContent(principal.userId, {
          platform: input.platform,
          body: input.body,
          contentType: input.contentType,
          sourceConversationId: input.sourceConversationId,
          campaignReference: input.campaignReference,
        });
        assertOwnItem(item);
        await recordMcpAudit("create_content_draft", "approved_content", item.id, {
          platform: item.platform,
          contentType: item.contentType,
          status: item.status,
          version: item.currentVersion,
        });
        return ok({ item });
      } catch (error) {
        return fail(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "get_approved_content",
    {
      description:
        "WHAT: List explicitly APPROVED content in the authenticated company's library, newest approval first. WHEN: Learning the company's established writing style before drafting, or answering 'what have we approved/posted before?'. INPUTS: optional platform filter (linkedin|x). RETURNS: structured {items: ContentItem[]} — only status=approved items, each with approvedAt timestamp. MUTATES DATA: no (read-only, idempotent). APPROVAL NEEDED: no; requires context:read scope.",
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: z.object({
        platform: ContentPlatformSchema.optional().describe("Filter to linkedin or x"),
      }),
      outputSchema: toolOutputSchema,
    },
    async ({ platform }) => {
      try {
        requireScope("context:read");
        const items = await deps.content.getApprovedContent(principal.userId, platform);
        for (const item of items) assertOwnItem(item);
        return ok({ items });
      } catch (error) {
        return fail(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "search_approved_content",
    {
      description:
        "WHAT: Full-text search over APPROVED content only. WHEN: The user asks what was previously written/published about a topic (e.g. positioning, a feature, a launch). INPUTS: q (text to match in bodies), optional platform (linkedin|x), optional limit/offset for pagination. RETURNS: structured {items, total, limit, offset} (approved only, with approvedAt). MUTATES DATA: no (read-only, idempotent). APPROVAL NEEDED: no; requires context:read scope. Empty results mean Outpost holds no approved match — say that instead of inventing history.",
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: z.object({
        q: z.string().max(200).optional().describe("Text to search for in post bodies"),
        platform: ContentPlatformSchema.optional().describe("Filter to linkedin or x"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe("Page size (default 50, max 200)"),
        offset: z.number().int().min(0).optional().describe("Pagination offset (default 0)"),
      }),
      outputSchema: toolOutputSchema,
    },
    async ({ q, platform, limit, offset }) => {
      try {
        requireScope("context:read");
        const page = await deps.content.searchContentPaged(principal.userId, {
          q,
          platform,
          status: "approved",
          limit: limit ?? 50,
          offset: offset ?? 0,
        });
        for (const item of page.items) assertOwnItem(item);
        return ok(page);
      } catch (error) {
        return fail(errorMessage(error));
      }
    },
  );

  const transitionTool = (
    name: string,
    description: string,
    scope: McpScope,
    run: (contentId: string) => Promise<ContentItem>,
    annotations: { destructiveHint?: boolean } = {},
  ) => {
    server.registerTool(
      name,
      {
        description,
        annotations: {
          readOnlyHint: false,
          idempotentHint: false,
          destructiveHint: annotations.destructiveHint ?? false,
          openWorldHint: false,
        },
        inputSchema: z.object({
          contentId: z
            .uuid()
            .describe("Content item ID from create_content_draft or a library listing"),
        }),
        outputSchema: toolOutputSchema,
      },
      async ({ contentId }) => {
        try {
          requireScope(scope);
          const item = await run(contentId);
          assertOwnItem(item);
          await recordMcpAudit(name, "approved_content", item.id, {
            platform: item.platform,
            status: item.status,
            version: item.currentVersion,
          });
          return ok({ item });
        } catch (error) {
          return fail(errorMessage(error));
        }
      },
    );
  };

  transitionTool(
    "submit_content_for_approval",
    "WHAT: Move a draft to pending_approval (draft -> pending_approval). WHEN: After create_content_draft, as the first step of saving user-approved text — only once the user has explicitly approved the exact draft. INPUTS: contentId (uuid). RETURNS: structured {item} with status=pending_approval. MUTATES DATA: YES (status change + version snapshot + audit row). APPROVAL NEEDED: user's explicit approval before calling; requires content:propose scope. This does NOT approve or publish the content.",
    "content:propose",
    (id) => deps.content.submitForApproval(principal.userId, id),
  );
  transitionTool(
    "approve_content",
    "WHAT: Mark pending content as APPROVED in the library, recording approver and timestamp (pending_approval -> approved). WHEN: Only after the user explicitly approves the exact text in this conversation and the item is pending_approval. INPUTS: contentId (uuid). RETURNS: structured {item} with status=approved and approvedAt. MUTATES DATA: YES (approval stamps + version snapshot + audit row). APPROVAL NEEDED: explicit user approval of the exact text is mandatory before calling; requires content:approve scope AND owner/admin Outpost role (otherwise the call fails — report the content as still pending, never as approved). Approval stores the item in Outpost only; it does not publish anywhere.",
    "content:approve",
    (id) => deps.content.approveContent(principal.userId, id),
  );
  transitionTool(
    "archive_content",
    "WHAT: Archive library content (any non-archived status -> archived). WHEN: The user asks to archive/remove an item from the active library. INPUTS: contentId (uuid). RETURNS: structured {item} with status=archived. MUTATES DATA: YES (status change; full version history is retained and the item becomes read-only). APPROVAL NEEDED: user's explicit instruction; requires content:propose scope.",
    "content:propose",
    (id) => deps.content.archiveContent(principal.userId, id),
    { destructiveHint: true },
  );

  server.registerTool(
    "get_company_memory",
    {
      description:
        "WHAT: Return active persistent company memory entries (durable facts/insights Outpost remembers), newest first. Rejected, archived, superseded, and expired entries are excluded. WHEN: The user asks what Outpost remembers, or you need established facts beyond the onboarding profile before writing/answering. INPUTS: optional q text search. RETURNS: structured {entries} — every entry carries approvalStatus (verified=user-confirmed fact, user_approved=approved insight, unverified=hypothesis — NEVER present unverified entries as established facts) plus source, sourceReference, confidence, and dates. MUTATES DATA: no (read-only, idempotent). APPROVAL NEEDED: no; requires memory:read scope. Prefer targeted filters (see search_company_memory / get_relevant_brand_context) over dumping everything.",
      inputSchema: z.object({
        q: z
          .string()
          .max(200)
          .optional()
          .describe("Optional text to search titles/content/sources"),
      }),
      outputSchema: toolOutputSchema,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ q }) => {
      try {
        requireScope("memory:read");
        const entries = await deps.memory.searchCompanyMemory(principal.userId, { q });
        return ok({ entries });
      } catch (error) {
        return fail(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "search_company_memory",
    {
      description:
        "WHAT: Search company memory with structured filters (text, memory type, approval status) and optional inclusion of outdated entries. WHEN: You need specific remembered facts — e.g. competitor intelligence before an analysis, ICP insights before targeting decisions, past campaign outcomes before planning. INPUTS: q (text), memoryType (one of the 12 memory types), approvalStatus, includeOutdated (default false — set true only when the user explicitly wants superseded/expired history). RETURNS: structured {entries} with full provenance (source, sourceReference, confidence, approvalStatus, dates); unverified entries are hypotheses, not established facts. MUTATES DATA: no (read-only, idempotent). APPROVAL NEEDED: no; requires memory:read scope. Retrieve only what is relevant — do not fetch the entire memory on every request.",
      inputSchema: z.object({
        q: z
          .string()
          .max(200)
          .optional()
          .describe("Text to search titles, content, sources, and source references"),
        memoryType: MemoryTypeSchema.optional().describe("Filter by memory type"),
        approvalStatus: MemoryApprovalStatusSchema.optional().describe("Filter by approval status"),
        includeOutdated: z
          .boolean()
          .optional()
          .describe("Include archived/superseded/expired entries (default false)"),
      }),
      outputSchema: toolOutputSchema,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (input) => {
      try {
        requireScope("memory:read");
        const entries = await deps.memory.searchCompanyMemory(principal.userId, input);
        return ok({ entries });
      } catch (error) {
        return fail(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "get_relevant_brand_context",
    {
      description:
        "WHAT: Return verified/user-approved brand voice and positioning decision memories — the reliable subset for writing in the company's voice. WHEN: Before writing any content, developing positioning, or planning campaigns. Unverified hypotheses are deliberately excluded. INPUTS: optional q to narrow by topic. RETURNS: structured {entries} (brand_voice + positioning_decision, approvalStatus verified/user_approved only). MUTATES DATA: no (read-only, idempotent). APPROVAL NEEDED: no; requires memory:read scope.",
      inputSchema: z.object({
        q: z.string().max(200).optional().describe("Optional topic filter"),
      }),
      outputSchema: toolOutputSchema,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ q }) => {
      try {
        requireScope("memory:read");
        const entries = await deps.memory.getRelevantBrandContext(principal.userId, { q });
        return ok({ entries });
      } catch (error) {
        return fail(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "get_relevant_content_examples",
    {
      description:
        "WHAT: Return approved content examples (the company's established writing) optionally filtered by platform/text. WHEN: Before drafting content, to match tone/format that previously passed approval. INPUTS: optional platform (linkedin|x), optional q. RETURNS: structured {items} of approved content only. MUTATES DATA: no (read-only, idempotent). APPROVAL NEEDED: no; requires context:read scope.",
      inputSchema: z.object({
        platform: ContentPlatformSchema.optional().describe("Filter to linkedin or x"),
        q: z.string().max(200).optional().describe("Text to search approved bodies for"),
      }),
      outputSchema: toolOutputSchema,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (input) => {
      try {
        requireScope("context:read");
        const items = await deps.memory.getRelevantContentExamples(principal.userId, input);
        for (const item of items) assertOwnItem(item);
        return ok({ items });
      } catch (error) {
        return fail(errorMessage(error));
      }
    },
  );

  const memoryEntryInput = {
    memoryType: MemoryTypeSchema.describe("Memory category"),
    title: z.string().min(1).max(200).describe("Short memory title"),
    content: z.string().min(1).max(10000).describe("Memory content (the fact/insight itself)"),
    source: z
      .string()
      .max(200)
      .optional()
      .describe(
        "Where this came from, e.g. claude-conversation, customer-interview, approved-content",
      ),
    sourceReference: z
      .string()
      .max(500)
      .optional()
      .describe("Pointer to the source record (content id, doc, URL, note)"),
    confidence: z.number().min(0).max(1).optional().describe("Your confidence 0..1"),
    approvalStatus: z
      .enum(["unverified", "user_approved", "verified"])
      .optional()
      .describe(
        "unverified (default hypothesis), user_approved (user explicitly approved saving this insight), verified (confirmed fact, owner/admin only)",
      ),
    expirationAt: z.iso
      .datetime()
      .optional()
      .describe("ISO datetime after which this memory expires, if applicable"),
  };

  server.registerTool(
    "save_company_memory",
    {
      description:
        "WHAT: Save a new structured memory entry for the authenticated company. WHEN: The user explicitly asks you to remember/save a fact or insight, or approves an insight worth keeping (strategic decision, customer insight, brand voice rule). Do NOT save every passing statement — only user-authorized knowledge, with its source. INPUTS: memoryType, title, content (required); source, sourceReference, confidence, approvalStatus, expirationAt optional. RETURNS: structured {result: {entry}} including approvalStatus. MUTATES DATA: YES (creates a persistent memory). APPROVAL NEEDED: the user's explicit save instruction in this conversation; requires memory:write scope. Default approvalStatus is unverified (hypothesis) unless the user explicitly approved it (user_approved) — never present unverified entries as facts.",
      inputSchema: z.object(memoryEntryInput),
      outputSchema: toolOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (input) => {
      try {
        requireScope("memory:write");
        const entry = await deps.memory.saveCompanyMemory(principal.userId, input);
        await recordMcpAudit("save_company_memory", "company_memory", entry.id, {
          memoryType: entry.memoryType,
          approvalStatus: entry.approvalStatus,
        });
        return ok({ result: { entry } });
      } catch (error) {
        return fail(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "update_company_memory",
    {
      description:
        "WHAT: Update fields of an existing memory entry (title, content, type, source, confidence, expiration). WHEN: A stored fact needs correction or enrichment at the user's request. INPUTS: id (memory entry uuid) plus only the fields to change. RETURNS: structured {result: {entry}}. MUTATES DATA: YES (persistent edit + updated timestamp). APPROVAL NEEDED: user's explicit instruction; requires memory:write scope. For facts that have CHANGED, prefer supersede_company_memory so history is preserved.",
      inputSchema: z.object({
        id: z.uuid().describe("Memory entry id to update"),
        memoryType: MemoryTypeSchema.optional(),
        title: z.string().min(1).max(200).optional(),
        content: z.string().min(1).max(10000).optional(),
        source: z.string().max(200).optional(),
        sourceReference: z.string().max(500).optional(),
        confidence: z.number().min(0).max(1).optional(),
        expirationAt: z.iso.datetime().nullable().optional(),
      }),
      outputSchema: toolOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ id, ...patch }) => {
      try {
        requireScope("memory:write");
        const entry = await deps.memory.updateCompanyMemory(principal.userId, id, patch);
        await recordMcpAudit("update_company_memory", "company_memory", entry.id, {
          memoryType: entry.memoryType,
          approvalStatus: entry.approvalStatus,
          fieldsUpdated: Object.keys(patch),
        });
        return ok({ result: { entry } });
      } catch (error) {
        return fail(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "supersede_company_memory",
    {
      description:
        "WHAT: Replace an outdated memory entry with a new one: creates the replacement (same shape as save_company_memory) and marks the old entry superseded so default retrieval returns only the current fact. WHEN: A company fact has changed (new positioning, pricing, audience, decision reversed). INPUTS: id (entry to supersede) plus the new entry's memoryType/title/content and optional provenance. RETURNS: structured {result: {entry}} for the NEW entry (its supersedesId links back). MUTATES DATA: YES (creates new entry, supersedes old). APPROVAL NEEDED: user's explicit instruction that the fact changed; requires memory:write scope.",
      inputSchema: z.object({
        id: z.uuid().describe("Memory entry being superseded"),
        ...memoryEntryInput,
      }),
      outputSchema: toolOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ id, ...input }) => {
      try {
        requireScope("memory:write");
        const entry = await deps.memory.supersedeCompanyMemory(principal.userId, id, input);
        await recordMcpAudit("supersede_company_memory", "company_memory", entry.id, {
          supersededMemoryId: id,
          memoryType: entry.memoryType,
          approvalStatus: entry.approvalStatus,
        });
        return ok({ result: { entry } });
      } catch (error) {
        return fail(errorMessage(error));
      }
    },
  );

  const workflows = deps.workflows;
  if (workflows) {
    const workflowOutput = z.object({
      result: z
        .object({
          run: WorkflowRunSchema.optional(),
          tasks: z.array(WorkflowTaskSchema).optional(),
          specialists: z.array(z.record(z.string(), z.unknown())).optional(),
        })
        .optional(),
      error: z.string().optional(),
    });

    function workflowFail(error: unknown): ReturnType<typeof fail> {
      return fail(errorMessage(error));
    }

    server.registerTool(
      "execute_marketing_workflow",
      {
        description:
          "WHAT: Start a coordinated multi-specialist marketing workflow and return immediately with its run id and planned tasks (execution continues in the background — poll get_workflow_status). WHEN: The user asks for a market/opportunity analysis, positioning work, a GTM strategy, a content strategy, or a growth experiment plan. INPUTS: workflowType (market_opportunity_analysis | company_positioning | gtm_strategy | content_strategy | growth_experiment), optional input record (e.g. hypotheses, channels, periods, topic), optional idempotencyKey to dedupe retries. RETURNS: structured {result: {run, tasks}} with status planned/running. MUTATES DATA: YES (creates a persisted run + tasks and executes specialists). APPROVAL NEEDED: user's explicit request to run the workflow; requires workflows:run scope. Workflows with approval checkpoints pause for human review via resume_workflow.",
        inputSchema: z.object({
          workflowType: WorkflowTypeSchema.describe("Which coordinated workflow to run"),
          input: z
            .record(z.string(), z.unknown())
            .optional()
            .describe("Workflow inputs (hypotheses, channels, periods, topic, ...)"),
          idempotencyKey: z
            .string()
            .min(1)
            .max(200)
            .optional()
            .describe("Dedupe key: repeating the same key returns the existing run"),
        }),
        outputSchema: workflowOutput,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      async ({ workflowType, input, idempotencyKey }) => {
        try {
          requireScope("workflows:run");
          const snapshot = await workflows.createWorkflow(principal.userId, {
            workflowType,
            input: input ?? {},
            ...(idempotencyKey ? { idempotencyKey } : {}),
          });
          await recordMcpAudit("execute_marketing_workflow", "workflow_run", snapshot.run.id, {
            workflowType: snapshot.run.workflowType,
            status: snapshot.run.status,
          });
          return ok({ result: { run: snapshot.run, tasks: snapshot.tasks } });
        } catch (error) {
          return workflowFail(error);
        }
      },
    );

    server.registerTool(
      "get_workflow_status",
      {
        description:
          "WHAT: Return a workflow run's status and per-task states. WHEN: Polling after execute_marketing_workflow, or when the user asks whether a workflow finished, paused, or is awaiting approval. INPUTS: workflowId (uuid from execute_marketing_workflow). RETURNS: structured {result: {run, tasks}} including per-task statuses. MUTATES DATA: no (read-only, idempotent). APPROVAL NEEDED: no; requires context:read scope.",
        inputSchema: z.object({ workflowId: z.uuid() }),
        outputSchema: workflowOutput,
        annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      },
      async ({ workflowId }) => {
        try {
          requireScope("context:read");
          const snapshot = await workflows.getStatus(principal.userId, workflowId);
          return ok({ result: { run: snapshot.run, tasks: snapshot.tasks } });
        } catch (error) {
          return workflowFail(error);
        }
      },
    );

    server.registerTool(
      "get_workflow_results",
      {
        description:
          "WHAT: Return a workflow run with its stored per-task outputs (specialist results, synthesis, memory retrievals). WHEN: The user wants the findings/deliverables of a run — call get_workflow_status first if it may still be running. INPUTS: workflowId (uuid). RETURNS: structured {result: {run, tasks}} where succeeded tasks carry their full structured outputs. MUTATES DATA: no (read-only, idempotent). APPROVAL NEEDED: no; requires context:read scope. Never claim results exist before tasks show succeeded.",
        inputSchema: z.object({ workflowId: z.uuid() }),
        outputSchema: workflowOutput,
        annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      },
      async ({ workflowId }) => {
        try {
          requireScope("context:read");
          const snapshot = await workflows.getResults(principal.userId, workflowId);
          return ok({ result: { run: snapshot.run, tasks: snapshot.tasks } });
        } catch (error) {
          return workflowFail(error);
        }
      },
    );

    const controlTool = (
      name: string,
      description: string,
      run: (workflowId: string) => Promise<WorkflowSnapshot>,
    ) => {
      server.registerTool(
        name,
        {
          description,
          inputSchema: z.object({
            workflowId: z.uuid().describe("Workflow run id"),
            ...(name === "resume_workflow"
              ? {
                  approved: z
                    .boolean()
                    .optional()
                    .describe(
                      "Required when awaiting approval: true to proceed past the gate, false to cancel",
                    ),
                  note: z.string().max(500).optional().describe("Note recorded with the decision"),
                }
              : {}),
          }),
          outputSchema: workflowOutput,
          annotations: {
            readOnlyHint: false,
            destructiveHint: name === "cancel_workflow",
            idempotentHint: false,
            openWorldHint: false,
          },
        },
        async (input) => {
          try {
            requireScope("workflows:run");
            const approved = typeof input.approved === "boolean" ? input.approved : undefined;
            const note = typeof input.note === "string" ? input.note : undefined;
            const snapshot = await (name === "resume_workflow"
              ? workflows.resumeWorkflow(principal.userId, input.workflowId, {
                  ...(approved !== undefined ? { approved } : {}),
                  ...(note !== undefined ? { note } : {}),
                })
              : run(input.workflowId));
            await recordMcpAudit(name, "workflow_run", snapshot.run.id, {
              workflowType: snapshot.run.workflowType,
              status: snapshot.run.status,
              ...(approved !== undefined ? { approved } : {}),
            });
            return ok({ result: { run: snapshot.run, tasks: snapshot.tasks } });
          } catch (error) {
            return workflowFail(error);
          }
        },
      );
    };

    controlTool(
      "pause_workflow",
      "WHAT: Pause a running/planned workflow after its current step batch (status -> paused). WHEN: The user asks to pause/hold a workflow. INPUTS: workflowId. RETURNS: structured {result: {run, tasks}}. MUTATES DATA: YES (status change; resume restarts remaining steps). APPROVAL NEEDED: user's explicit instruction; requires workflows:run scope. Workflows awaiting approval cannot be paused — approve/reject them via resume_workflow instead.",
      (id) => workflows.pauseWorkflow(principal.userId, id),
    );
    controlTool(
      "resume_workflow",
      "WHAT: Resume a paused workflow, or resolve an approval checkpoint. WHEN: The user says continue/resume, or explicitly approves/rejects a checkpoint (content_strategy ends at a human_review gate). INPUTS: workflowId; when status is awaiting_approval you MUST pass approved=true (proceed, gate recorded with your identity) or approved=false (cancel the run), plus optional note. RETURNS: structured {result: {run, tasks}}. MUTATES DATA: YES. APPROVAL NEEDED: for gates, the user's explicit approval decision in this conversation; requires workflows:run scope. Never pass approved=true unless the user actually approved.",
      (id) => workflows.resumeWorkflow(principal.userId, id),
    );
    controlTool(
      "cancel_workflow",
      "WHAT: Cancel a workflow (pending/awaiting/running tasks are cancelled and active specialist requests are aborted where supported). WHEN: The user asks to stop/cancel. INPUTS: workflowId. RETURNS: structured {result: {run, tasks}} with status cancelled. MUTATES DATA: YES (terminal). APPROVAL NEEDED: user's explicit instruction; requires workflows:run scope.",
      (id) => workflows.cancelWorkflow(principal.userId, id),
    );

    server.registerTool(
      "get_available_specialists",
      {
        description:
          "WHAT: List the deterministic Python specialists Outpost can invoke right now, with their task types. WHEN: You are planning which workflow/tool sequence fits the user's request, or the user asks what specialist capabilities exist. INPUTS: none. RETURNS: structured {result: {specialists}}. MUTATES DATA: no (read-only, idempotent). APPROVAL NEEDED: no; requires context:read scope.",
        inputSchema: z.object({}),
        outputSchema: workflowOutput,
        annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      },
      async () => {
        try {
          requireScope("context:read");
          const specialists = await workflows.listSpecialists();
          return ok({
            result: {
              specialists: specialists as unknown as Record<string, unknown>[],
            },
          });
        } catch (error) {
          return workflowFail(error);
        }
      },
    );
  }

  if (deps.suggestions) {
    const suggestionService = deps.suggestions;
    server.registerTool(
      "get_company_suggestions",
      {
        description:
          "WHAT: Return persisted personalized marketing suggestions generated deterministically from this company's profile, ICP, competitors, objectives, memory, approved content, and workflow history. WHEN: The user asks what to do next / what should we work on, or before proposing plans — prefer these grounded suggestions over generic advice. INPUTS: optional category filter. RETURNS: structured {result: {suggestions}} with title, why-it-matters rationale, suggested prompt, category, priority, and evidence. MUTATES DATA: no (strictly read-only; reads persisted active suggestions — refresh in the Outpost dashboard when context changes). APPROVAL NEEDED: no; requires context:read scope. Dismissed and completed suggestions are excluded automatically.",
        inputSchema: z.object({
          category: SuggestionCategorySchema.optional().describe(
            "Filter to one suggestion category",
          ),
        }),
        outputSchema: z.object({
          result: z.object({ suggestions: z.array(SuggestionSchema).optional() }).optional(),
          error: z.string().optional(),
        }),
        annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      },
      async ({ category }) => {
        try {
          requireScope("context:read");
          const suggestions = await suggestionService.listSuggestions(principal.userId, {
            ...(category ? { category } : {}),
          });
          return ok({ result: { suggestions } });
        } catch (error) {
          return fail(errorMessage(error));
        }
      },
    );
  }

  if (deps.analytics) {
    const analytics = deps.analytics;
    const analyticsOutput = z.object({
      result: z.record(z.string(), z.unknown()).optional(),
      error: z.string().optional(),
    });

    server.registerTool(
      "get_marketing_analytics",
      {
        description:
          "WHAT: Return the marketing analytics overview for the authenticated company: latest recorded metrics per key (with unit, period, source, data kind, completeness), project/experiment counts, and channel performance. WHEN: The user asks how marketing is performing, for KPI/revenue/acquisition numbers, or before making data-based recommendations. INPUTS: optional from/to dates (YYYY-MM-DD) bounding metric periods. RETURNS: structured {result: overview} plus warnings for missing core metrics. MUTATES DATA: no (read-only, idempotent). APPROVAL NEEDED: no; requires context:read scope. Never invent or extrapolate metrics: values absent from the result are not recorded — say so, and do not claim attribution the data doesn't support (check dataKind/completeness per metric).",
        inputSchema: z.object({
          from: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .optional()
            .describe("Period start (YYYY-MM-DD)"),
          to: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .optional()
            .describe("Period end (YYYY-MM-DD)"),
        }),
        outputSchema: analyticsOutput,
        annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      },
      async ({ from, to }) => {
        try {
          requireScope("context:read");
          const overview = await analytics.getOverview(principal.userId, { from, to });
          return ok({ result: overview });
        } catch (error) {
          return fail(errorMessage(error));
        }
      },
    );

    server.registerTool(
      "get_experiment_results",
      {
        description:
          "WHAT: Return one experiment with its variants and computed result evaluations (rates, lift, p-value, significance). WHEN: The user asks how an experiment performed or whether to ship/scale it. INPUTS: experimentId (uuid). RETURNS: structured {result: {experiment, variants, results}}. MUTATES DATA: no (read-only, idempotent). APPROVAL NEEDED: no; requires context:read scope. Interpret significance honestly: small samples are directional only.",
        inputSchema: z.object({ experimentId: z.uuid() }),
        outputSchema: analyticsOutput,
        annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      },
      async ({ experimentId }) => {
        try {
          requireScope("context:read");
          const data = await analytics.getExperimentResults(principal.userId, experimentId);
          return ok({ result: data });
        } catch (error) {
          return fail(errorMessage(error));
        }
      },
    );

    server.registerTool(
      "create_marketing_experiment",
      {
        description:
          "WHAT: Create a planned marketing experiment (hypothesis, segment, channel, primary metric, optional ICE inputs for priority scoring). WHEN: The user asks to set up/test an experiment or you propose one during growth planning and they agree to track it. INPUTS: title, hypothesis, primaryMetric (required); optional projectId, description, targetSegment, channel, secondaryMetrics, successCriteria, dates, impact/confidence/ease (0-10), variants. RETURNS: structured {result: {experiment}}. MUTATES DATA: YES (creates a planned experiment record). APPROVAL NEEDED: user's explicit agreement to run/track it; requires workflows:run scope. Creating it does not launch anything externally.",
        inputSchema: z.object({
          projectId: z.uuid().optional(),
          title: z.string().min(1).max(200),
          hypothesis: z.string().min(1).max(2000),
          description: z.string().max(2000).optional(),
          targetSegment: z.string().max(500).optional(),
          channel: z.string().max(80).optional(),
          primaryMetric: z.string().min(1).max(80),
          secondaryMetrics: z.array(z.string()).max(10).optional(),
          successCriteria: z.string().max(1000).optional(),
          startDate: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .optional(),
          endDate: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .optional(),
          impact: z.number().min(0).max(10).optional(),
          confidence: z.number().min(0).max(10).optional(),
          ease: z.number().min(0).max(10).optional(),
        }),
        outputSchema: analyticsOutput,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      async (input) => {
        try {
          requireScope("workflows:run");
          const experiment = await analytics.createExperiment(principal.userId, input);
          await recordMcpAudit(
            "create_marketing_experiment",
            "marketing_experiment",
            experiment.id,
            {
              primaryMetric: experiment.primaryMetric,
              status: experiment.status,
            },
          );
          return ok({ result: { experiment } });
        } catch (error) {
          return fail(errorMessage(error));
        }
      },
    );

    server.registerTool(
      "update_experiment_results",
      {
        description:
          "WHAT: Record control/variant visitor+conversion counts for an experiment and compute rates, lift, and significance (two-proportion z-test), optionally storing conclusion/next action. WHEN: Real experiment data exists and the user asks to record/evaluate results. INPUTS: experimentId, control {visitors, conversions}, variant {visitors, conversions}, optional conclusion/nextAction. RETURNS: structured {result: {experiment, result, variants}}. MUTATES DATA: YES (append-only result + variant counts). APPROVAL NEEDED: user provides/confirms the numbers; requires workflows:run scope. Never fabricate counts — record only numbers the user supplied.",
        inputSchema: z.object({
          experimentId: z.uuid(),
          control: z.object({
            visitors: z.number().int().min(0),
            conversions: z.number().int().min(0),
          }),
          variant: z.object({
            visitors: z.number().int().min(0),
            conversions: z.number().int().min(0),
          }),
          conclusion: z.string().max(1000).optional(),
          nextAction: z.string().max(1000).optional(),
        }),
        outputSchema: analyticsOutput,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      async ({ experimentId, control, variant, conclusion, nextAction }) => {
        try {
          requireScope("workflows:run");
          const recorded = await analytics.recordExperimentResults(principal.userId, experimentId, {
            control,
            variant,
            ...(conclusion !== undefined ? { conclusion } : {}),
            ...(nextAction !== undefined ? { nextAction } : {}),
          });
          await recordMcpAudit("update_experiment_results", "marketing_experiment", experimentId, {
            resultId: recorded.result.id,
            sampleSize: recorded.result.sampleSize,
            significant: recorded.result.significant,
          });
          return ok({ result: recorded });
        } catch (error) {
          return fail(errorMessage(error));
        }
      },
    );

    server.registerTool(
      "get_project_performance",
      {
        description:
          "WHAT: Return one marketing project's performance view: project record, linked experiments, and latest recorded metrics linked to the project. WHEN: The user asks how a project/campaign is doing. INPUTS: projectId (uuid). RETURNS: structured {result: {project, experiments, metrics, warnings}}. MUTATES DATA: no (read-only, idempotent). APPROVAL NEEDED: no; requires context:read scope. Missing metrics are warnings, not zeros.",
        inputSchema: z.object({ projectId: z.uuid() }),
        outputSchema: analyticsOutput,
        annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      },
      async ({ projectId }) => {
        try {
          requireScope("context:read");
          const performance = await analytics.getProjectPerformance(principal.userId, projectId);
          return ok({ result: performance });
        } catch (error) {
          return fail(errorMessage(error));
        }
      },
    );
  }
}
