import { randomUUID } from "node:crypto";
import {
  ContentPlatformSchema,
  ContentSearchInputSchema,
  CreateContentInputSchema,
  UpdateContentInputSchema,
  type ContentItem,
  type ContentPlatform,
  type ContentVersion,
  type WorkspaceRole,
} from "@outpost/shared";
import { ContentDomainError } from "./errors.js";
import type { ContentAuditRecord, ContentRepository, ResolvedMembership } from "./repository.js";

export interface ContentServiceOptions {
  now?: () => Date;
  newId?: () => string;
  /** Called after a successful approval (e.g. memory ingestion). */
  onContentApproved?: (userId: string, item: ContentItem) => Promise<void> | void;
}

const WRITE_ROLES: WorkspaceRole[] = ["owner", "admin", "member"];
const APPROVE_ROLES: WorkspaceRole[] = ["owner", "admin"];

function toIssues(error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }) {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}

/**
 * Business-level social content operations, independent of HTTP and of any
 * MCP transport. Both the dashboard API and a future MCP server call these
 * methods with an already-authenticated `userId`; every method re-resolves
 * tenancy and permissions from the repository port.
 *
 * Lifecycle: draft --submit--> pending_approval --approve--> approved.
 * Any non-archived item can be archived. Editing the body/type of a pending
 * or approved item returns it to draft and clears its approval stamps, so an
 * `approved` record always reflects explicitly approved text. Nothing here
 * publishes or promotes content automatically.
 */
export class ContentService {
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(
    private readonly repository: ContentRepository,
    private readonly options: ContentServiceOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? randomUUID;
  }

  /** Late-bound ingestion hook (memory service is constructed after this). */
  setOnContentApproved(handler: (userId: string, item: ContentItem) => Promise<void> | void): void {
    this.options.onContentApproved = handler;
  }

  private async access(userId: string): Promise<ResolvedMembership> {
    const membership = await this.repository.resolveMembership(userId);
    if (!membership) {
      throw new ContentDomainError(
        "COMPANY_NOT_FOUND",
        "No company workspace exists for this user yet.",
      );
    }
    return membership;
  }

  private requireRole(membership: ResolvedMembership, roles: WorkspaceRole[]): void {
    if (!roles.includes(membership.role)) {
      throw new ContentDomainError(
        "FORBIDDEN",
        "Your workspace role does not permit this operation.",
      );
    }
  }

  private async findOrThrow(
    membership: ResolvedMembership,
    contentId: string,
  ): Promise<ContentItem> {
    const item = await this.repository.find(
      membership.workspaceId,
      membership.companyId,
      contentId,
    );
    if (!item) {
      // Same response for missing and foreign content: existence is never leaked.
      throw new ContentDomainError("CONTENT_NOT_FOUND", "Content not found.");
    }
    return item;
  }

  private versionFor(
    membership: ResolvedMembership,
    userId: string,
    item: ContentItem,
    changeNote: string,
    at: Date,
  ): ContentVersion {
    return {
      id: this.newId(),
      contentId: item.id,
      versionNumber: item.currentVersion,
      body: item.body,
      contentType: item.contentType,
      platform: item.platform,
      status: item.status,
      changeNote,
      createdBy: userId,
      createdAt: at.toISOString(),
    };
  }

  private auditFor(
    membership: ResolvedMembership,
    userId: string,
    action: string,
    item: ContentItem,
    metadata: Record<string, unknown>,
  ): ContentAuditRecord {
    return {
      workspaceId: membership.workspaceId,
      companyId: membership.companyId,
      actorUserId: userId,
      action,
      metadata: {
        resourceType: "approved_content",
        resourceId: item.id,
        contentId: item.id,
        platform: item.platform,
        ...metadata,
      },
    };
  }

  async createContent(userId: string, input: unknown): Promise<ContentItem> {
    const membership = await this.access(userId);
    this.requireRole(membership, WRITE_ROLES);
    const parsed = CreateContentInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new ContentDomainError(
        "VALIDATION_FAILED",
        "Content failed validation.",
        toIssues(parsed.error),
      );
    }
    const at = this.now();
    const item: ContentItem = {
      id: this.newId(),
      workspaceId: membership.workspaceId,
      companyId: membership.companyId,
      platform: parsed.data.platform,
      body: parsed.data.body,
      contentType: parsed.data.contentType,
      status: "draft",
      approvedAt: null,
      approvedBy: null,
      sourceConversationId: parsed.data.sourceConversationId ?? null,
      campaignReference: parsed.data.campaignReference ?? null,
      currentVersion: 1,
      createdBy: userId,
      createdAt: at.toISOString(),
      updatedAt: at.toISOString(),
    };
    return this.repository.insert({
      item,
      version: this.versionFor(membership, userId, item, "Created", at),
      audit: this.auditFor(membership, userId, "content.created", item, { version: 1 }),
    });
  }

  async updateContent(
    userId: string,
    contentId: string,
    input: unknown,
    presentKeys?: readonly string[],
  ): Promise<ContentItem> {
    const membership = await this.access(userId);
    this.requireRole(membership, WRITE_ROLES);
    const parsed = UpdateContentInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new ContentDomainError(
        "VALIDATION_FAILED",
        "Content update failed validation.",
        toIssues(parsed.error),
      );
    }
    const keys =
      presentKeys ??
      Object.keys(parsed.data).filter(
        (key) => parsed.data[key as keyof typeof parsed.data] !== undefined,
      );
    const hasDefinedField = keys.some(
      (key) => parsed.data[key as keyof typeof parsed.data] !== undefined,
    );
    if (!hasDefinedField && keys.length === 0) {
      throw new ContentDomainError("VALIDATION_FAILED", "Content update failed validation.", [
        { path: "_root", message: "At least one field must be provided." },
      ]);
    }
    const current = await this.findOrThrow(membership, contentId);
    if (current.status === "archived") {
      throw new ContentDomainError("INVALID_TRANSITION", "Archived content cannot be edited.");
    }

    const nextBody = parsed.data.body ?? current.body;
    const nextType = parsed.data.contentType ?? current.contentType;
    const bodyChanged = nextBody !== current.body;
    const typeChanged = nextType !== current.contentType;
    const wasApproved = current.status === "approved";
    const resetApproval =
      (bodyChanged || typeChanged) &&
      (current.status === "approved" || current.status === "pending_approval");

    const at = this.now();
    const item: ContentItem = {
      ...current,
      body: nextBody,
      contentType: nextType,
      status: resetApproval ? "draft" : current.status,
      approvedAt: resetApproval ? null : current.approvedAt,
      approvedBy: resetApproval ? null : current.approvedBy,
      sourceConversationId: keys.includes("sourceConversationId")
        ? (parsed.data.sourceConversationId ?? null)
        : current.sourceConversationId,
      campaignReference: keys.includes("campaignReference")
        ? (parsed.data.campaignReference ?? null)
        : current.campaignReference,
      currentVersion: current.currentVersion + 1,
      updatedAt: at.toISOString(),
    };
    const changeNote = resetApproval
      ? wasApproved
        ? "Edited after approval — returned to draft"
        : "Edited while pending approval — returned to draft"
      : bodyChanged || typeChanged
        ? "Edited"
        : "Metadata updated";
    return this.repository.update({
      item,
      version: this.versionFor(membership, userId, item, changeNote, at),
      audit: this.auditFor(membership, userId, "content.updated", item, {
        version: item.currentVersion,
        fromStatus: current.status,
        toStatus: item.status,
      }),
    });
  }

  private async transition(
    userId: string,
    contentId: string,
    action: "submit" | "approve" | "archive",
  ): Promise<ContentItem> {
    const membership = await this.access(userId);
    this.requireRole(membership, WRITE_ROLES);
    const current = await this.findOrThrow(membership, contentId);

    let nextStatus: ContentItem["status"];
    let changeNote: string;
    let auditAction: string;
    if (action === "submit") {
      if (current.status !== "draft") {
        throw new ContentDomainError(
          "INVALID_TRANSITION",
          "Only draft content can be submitted for approval.",
        );
      }
      nextStatus = "pending_approval";
      changeNote = "Submitted for approval";
      auditAction = "content.submitted";
    } else if (action === "approve") {
      this.requireRole(membership, APPROVE_ROLES);
      if (current.status !== "pending_approval") {
        throw new ContentDomainError(
          "INVALID_TRANSITION",
          "Only content pending approval can be approved.",
        );
      }
      nextStatus = "approved";
      changeNote = "Approved";
      auditAction = "content.approved";
    } else {
      if (current.status === "archived") {
        throw new ContentDomainError("INVALID_TRANSITION", "Content is already archived.");
      }
      nextStatus = "archived";
      changeNote = "Archived";
      auditAction = "content.archived";
    }

    const at = this.now();
    const item: ContentItem = {
      ...current,
      status: nextStatus,
      approvedAt: action === "approve" ? at.toISOString() : current.approvedAt,
      approvedBy: action === "approve" ? userId : current.approvedBy,
      currentVersion: current.currentVersion + 1,
      updatedAt: at.toISOString(),
    };
    const saved = await this.repository.update({
      item,
      version: this.versionFor(membership, userId, item, changeNote, at),
      audit: this.auditFor(membership, userId, auditAction, item, {
        version: item.currentVersion,
        fromStatus: current.status,
        toStatus: nextStatus,
      }),
    });
    if (action === "approve") {
      await this.options.onContentApproved?.(userId, saved);
    }
    return saved;
  }

  async submitForApproval(userId: string, contentId: string): Promise<ContentItem> {
    return this.transition(userId, contentId, "submit");
  }

  async approveContent(userId: string, contentId: string): Promise<ContentItem> {
    return this.transition(userId, contentId, "approve");
  }

  async archiveContent(userId: string, contentId: string): Promise<ContentItem> {
    return this.transition(userId, contentId, "archive");
  }

  async searchContent(userId: string, filter: unknown): Promise<ContentItem[]> {
    const paged = await this.searchContentPaged(userId, filter);
    return paged.items;
  }

  async searchContentPaged(
    userId: string,
    filter: unknown,
  ): Promise<{ items: ContentItem[]; total: number; limit: number; offset: number }> {
    const membership = await this.access(userId);
    const parsed = ContentSearchInputSchema.safeParse(filter ?? {});
    if (!parsed.success) {
      throw new ContentDomainError(
        "VALIDATION_FAILED",
        "Search filters failed validation.",
        toIssues(parsed.error),
      );
    }
    const cleanFilter = parsed.data as Required<typeof parsed.data>;
    if (this.repository.listPaged) {
      const paged = await this.repository.listPaged(
        membership.workspaceId,
        membership.companyId,
        cleanFilter,
      );
      return {
        items: paged.items,
        total: paged.total,
        limit: cleanFilter.limit,
        offset: cleanFilter.offset,
      };
    }
    const items = await this.repository.list(
      membership.workspaceId,
      membership.companyId,
      cleanFilter,
    );
    return {
      items,
      total: cleanFilter.offset + items.length,
      limit: cleanFilter.limit,
      offset: cleanFilter.offset,
    };
  }

  async getApprovedContent(userId: string, platform?: ContentPlatform): Promise<ContentItem[]> {
    const membership = await this.access(userId);
    if (platform !== undefined) {
      const parsed = ContentPlatformSchema.safeParse(platform);
      if (!parsed.success) {
        throw new ContentDomainError(
          "VALIDATION_FAILED",
          "Platform failed validation.",
          toIssues(parsed.error),
        );
      }
    }
    return this.repository.listApproved(membership.workspaceId, membership.companyId, platform);
  }

  async getContent(userId: string, contentId: string): Promise<ContentItem> {
    const membership = await this.access(userId);
    return this.findOrThrow(membership, contentId);
  }

  async listVersions(userId: string, contentId: string): Promise<ContentVersion[]> {
    const membership = await this.access(userId);
    await this.findOrThrow(membership, contentId);
    return this.repository.listVersions(membership.workspaceId, membership.companyId, contentId);
  }
}
