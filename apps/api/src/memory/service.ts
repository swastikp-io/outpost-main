import { randomUUID } from "node:crypto";
import {
  MemorySearchInputSchema,
  SaveMemoryInputSchema,
  UpdateMemoryInputSchema,
  type CompanyMemoryEntry,
  type ContentItem,
  type ContentPlatform,
  type MemoryApprovalStatus,
  type MemorySearchInput,
  type MemoryType,
  type WorkspaceRole,
} from "@outpost/shared";
import { ContentDomainError } from "../content/errors.js";
import type { ContentService } from "../content/service.js";
import type { MemoryAuditRecord, MemoryRepository, MemoryTenant } from "./repository.js";

export interface MemoryServiceOptions {
  now?: () => Date;
  newId?: () => string;
  /** Optional content service used by getRelevantContentExamples. */
  content?: Pick<ContentService, "searchContent">;
  /** Structured logger callback for observability events. */
  logEvent?: (event: string, fields: Record<string, unknown>) => void;
}

const WRITE_ROLES: WorkspaceRole[] = ["owner", "admin", "member"];
const VERIFY_ROLES: WorkspaceRole[] = ["owner", "admin"];

function toIssues(error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }) {
  return error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }));
}

function isOutdated(entry: CompanyMemoryEntry, now: Date): boolean {
  if (entry.archivedAt !== null) return true;
  if (entry.supersededBy !== null) return true;
  if (entry.expirationAt !== null && new Date(entry.expirationAt).getTime() <= now.getTime()) {
    return true;
  }
  return false;
}

/**
 * Structured company memory: provenance-rich entries (source, reference,
 * confidence, approval status) with supersession for changing facts.
 * Retrieval excludes rejected/archived/superseded/expired entries by
 * default, and every entry carries its approval status so callers can
 * never mistake an unverified hypothesis for a verified fact.
 */
export class MemoryService {
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(
    private readonly repository: MemoryRepository,
    private readonly options: MemoryServiceOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? randomUUID;
  }

  private async access(userId: string): Promise<MemoryTenant> {
    const tenant = await this.repository.resolveTenant(userId);
    if (!tenant) {
      throw new ContentDomainError(
        "COMPANY_NOT_FOUND",
        "No company workspace exists for this user yet.",
      );
    }
    return tenant;
  }

  private requireRole(tenant: MemoryTenant, roles: WorkspaceRole[]): void {
    if (!roles.includes(tenant.role)) {
      throw new ContentDomainError(
        "FORBIDDEN",
        "Your workspace role does not permit this operation.",
      );
    }
  }

  private async findOrThrow(tenant: MemoryTenant, entryId: string): Promise<CompanyMemoryEntry> {
    const entry = await this.repository.findEntry(tenant.workspaceId, tenant.companyId, entryId);
    if (!entry) {
      throw new ContentDomainError("CONTENT_NOT_FOUND", "Memory entry not found.");
    }
    return entry;
  }

  private async touch(tenant: MemoryTenant, entries: CompanyMemoryEntry[]): Promise<void> {
    if (entries.length === 0) return;
    await this.repository.touchAccessed(
      tenant.workspaceId,
      tenant.companyId,
      entries.map((entry) => entry.id),
      this.now().toISOString(),
    );
  }

  private async recordAudit(
    tenant: MemoryTenant,
    actorUserId: string | null,
    action: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    const resourceId =
      typeof metadata.memoryId === "string"
        ? metadata.memoryId
        : typeof metadata.sourceReference === "string"
          ? metadata.sourceReference
          : undefined;
    const audit: MemoryAuditRecord = {
      workspaceId: tenant.workspaceId,
      companyId: tenant.companyId,
      actorUserId,
      action,
      metadata: {
        resourceType: "company_memory",
        ...(resourceId ? { resourceId } : {}),
        ...metadata,
      },
    };
    await this.repository.recordAudit?.(audit);
  }

  /** Active memory: non-rejected, non-outdated entries, newest first. */
  async getCompanyMemory(userId: string): Promise<CompanyMemoryEntry[]> {
    return this.searchCompanyMemory(userId, {});
  }

  async searchCompanyMemory(userId: string, filter: unknown): Promise<CompanyMemoryEntry[]> {
    const result = await this.searchCompanyMemoryPaged(userId, filter);
    return result.entries;
  }

  async searchCompanyMemoryPaged(
    userId: string,
    filter: unknown,
  ): Promise<{ entries: CompanyMemoryEntry[]; total: number; limit: number; offset: number }> {
    const tenant = await this.access(userId);
    const parsed = MemorySearchInputSchema.safeParse(filter ?? {});
    if (!parsed.success) {
      throw new ContentDomainError(
        "VALIDATION_FAILED",
        "Memory search failed validation.",
        toIssues(parsed.error),
      );
    }
    const resolved = parsed.data as Required<MemorySearchInput>;
    const page = this.repository.listEntriesPaged
      ? await this.repository.listEntriesPaged(tenant.workspaceId, tenant.companyId, resolved)
      : {
          entries: await this.repository.listEntries(
            tenant.workspaceId,
            tenant.companyId,
            resolved,
          ),
          total: undefined,
        };
    const entries = page.entries;
    const total = page.total ?? entries.length;
    await this.touch(tenant, entries);
    return {
      entries,
      total,
      limit: resolved.limit,
      offset: resolved.offset,
    };
  }

  /**
   * Brand/positioning context for writing: brand voice and positioning
   * decisions that are verified or user-approved only (never hypotheses),
   * optionally narrowed by a text query.
   */
  async getRelevantBrandContext(
    userId: string,
    options: { q?: string | undefined } = {},
  ): Promise<CompanyMemoryEntry[]> {
    const tenant = await this.access(userId);
    const parsedQuery = MemorySearchInputSchema.pick({ q: true }).safeParse({ q: options.q });
    if (!parsedQuery.success) {
      throw new ContentDomainError(
        "VALIDATION_FAILED",
        "Brand context search failed validation.",
        toIssues(parsedQuery.error),
      );
    }
    const cleanQ = parsedQuery.data.q;
    let relevant: CompanyMemoryEntry[];
    if (this.repository.listBrandContext) {
      relevant = await this.repository.listBrandContext(
        tenant.workspaceId,
        tenant.companyId,
        cleanQ,
      );
    } else {
      const [brandVoices, positioningDecisions] = await Promise.all([
        this.repository.listEntries(
          tenant.workspaceId,
          tenant.companyId,
          MemorySearchInputSchema.parse({
            q: cleanQ,
            memoryType: "brand_voice",
            includeOutdated: false,
            limit: 10,
            offset: 0,
          }) as Required<MemorySearchInput>,
        ),
        this.repository.listEntries(
          tenant.workspaceId,
          tenant.companyId,
          MemorySearchInputSchema.parse({
            q: cleanQ,
            memoryType: "positioning_decision",
            includeOutdated: false,
            limit: 10,
            offset: 0,
          }) as Required<MemorySearchInput>,
        ),
      ]);
      relevant = [...brandVoices, ...positioningDecisions]
        .filter(
          (entry) =>
            entry.approvalStatus === "verified" || entry.approvalStatus === "user_approved",
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 10);
    }
    await this.touch(tenant, relevant);
    return relevant;
  }

  /** Approved-content examples for style grounding, via the content service. */
  async getRelevantContentExamples(
    userId: string,
    options: { platform?: ContentPlatform | undefined; q?: string | undefined } = {},
  ): Promise<ContentItem[]> {
    const content = this.options.content;
    if (!content) return [];
    await this.access(userId);
    return content.searchContent(userId, {
      platform: options.platform,
      q: options.q,
      status: "approved",
      limit: 10,
      offset: 0,
    });
  }

  private buildNewEntry(userId: string, tenant: MemoryTenant, input: unknown): CompanyMemoryEntry {
    this.requireRole(tenant, WRITE_ROLES);
    const parsed = SaveMemoryInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new ContentDomainError(
        "VALIDATION_FAILED",
        "Memory failed validation.",
        toIssues(parsed.error),
      );
    }
    const approvalStatus = parsed.data.approvalStatus ?? "unverified";
    if (approvalStatus === "verified") {
      this.requireRole(tenant, VERIFY_ROLES);
    }
    const at = this.now();
    return {
      id: this.newId(),
      memoryType: parsed.data.memoryType,
      title: parsed.data.title,
      content: parsed.data.content,
      source: parsed.data.source ?? null,
      sourceReference: parsed.data.sourceReference ?? null,
      confidence: parsed.data.confidence ?? 0.5,
      approvalStatus,
      supersedesId: null,
      supersededBy: null,
      lastAccessedAt: null,
      expirationAt: parsed.data.expirationAt ?? null,
      archivedAt: null,
      createdBy: userId,
      createdAt: at.toISOString(),
      updatedAt: at.toISOString(),
    };
  }

  async saveCompanyMemory(userId: string, input: unknown): Promise<CompanyMemoryEntry> {
    const tenant = await this.access(userId);
    const entry = this.buildNewEntry(userId, tenant, input);
    const saved = await this.repository.insert(tenant.workspaceId, tenant.companyId, entry);
    await this.recordAudit(tenant, userId, "memory.saved", {
      entryId: saved.id,
      memoryType: saved.memoryType,
      approvalStatus: saved.approvalStatus,
      source: saved.source,
    });
    return saved;
  }

  async updateCompanyMemory(
    userId: string,
    entryId: string,
    input: unknown,
    presentKeys?: readonly string[],
  ): Promise<CompanyMemoryEntry> {
    const tenant = await this.access(userId);
    this.requireRole(tenant, WRITE_ROLES);
    const parsed = UpdateMemoryInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new ContentDomainError(
        "VALIDATION_FAILED",
        "Memory update failed validation.",
        toIssues(parsed.error),
      );
    }
    const keys =
      presentKeys ??
      Object.keys(parsed.data).filter(
        (key) => parsed.data[key as keyof typeof parsed.data] !== undefined,
      );
    if (keys.length === 0) {
      throw new ContentDomainError("VALIDATION_FAILED", "Memory update failed validation.", [
        { path: "_root", message: "At least one field must be provided." },
      ]);
    }
    const current = await this.findOrThrow(tenant, entryId);
    const next: CompanyMemoryEntry = {
      ...current,
      ...(parsed.data.memoryType !== undefined ? { memoryType: parsed.data.memoryType } : {}),
      ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
      ...(parsed.data.content !== undefined ? { content: parsed.data.content } : {}),
      ...(keys.includes("source") ? { source: parsed.data.source ?? null } : {}),
      ...(keys.includes("sourceReference")
        ? { sourceReference: parsed.data.sourceReference ?? null }
        : {}),
      ...(parsed.data.confidence !== undefined ? { confidence: parsed.data.confidence } : {}),
      ...(keys.includes("expirationAt") ? { expirationAt: parsed.data.expirationAt ?? null } : {}),
      updatedAt: this.now().toISOString(),
    };
    const saved = await this.repository.update(tenant.workspaceId, tenant.companyId, next);
    await this.recordAudit(tenant, userId, "memory.updated", {
      entryId: saved.id,
      updatedFields: keys,
    });
    return saved;
  }

  /** Creates a replacement entry and marks the old one superseded (outdated). */
  async supersedeCompanyMemory(
    userId: string,
    entryId: string,
    input: unknown,
  ): Promise<CompanyMemoryEntry> {
    const tenant = await this.access(userId);
    this.requireRole(tenant, WRITE_ROLES);
    const current = await this.findOrThrow(tenant, entryId);
    const replacement = {
      ...this.buildNewEntry(userId, tenant, input),
      supersedesId: current.id,
    };
    const created = await this.repository.insert(tenant.workspaceId, tenant.companyId, replacement);
    const at = this.now();
    await this.repository.update(tenant.workspaceId, tenant.companyId, {
      ...current,
      supersededBy: created.id,
      archivedAt: current.archivedAt ?? at.toISOString(),
      updatedAt: at.toISOString(),
    });
    await this.recordAudit(tenant, userId, "memory.superseded", {
      entryId: created.id,
      supersedesId: current.id,
      memoryType: created.memoryType,
    });
    return created;
  }

  private async setApprovalStatus(
    userId: string,
    entryId: string,
    status: MemoryApprovalStatus,
    roles: WorkspaceRole[],
    auditAction: string,
  ): Promise<CompanyMemoryEntry> {
    const tenant = await this.access(userId);
    this.requireRole(tenant, WRITE_ROLES);
    const current = await this.findOrThrow(tenant, entryId);
    this.requireRole(tenant, roles);
    if (current.archivedAt !== null) {
      throw new ContentDomainError(
        "INVALID_TRANSITION",
        "Archived memory cannot change approval status.",
      );
    }
    const saved = await this.repository.update(tenant.workspaceId, tenant.companyId, {
      ...current,
      approvalStatus: status,
      updatedAt: this.now().toISOString(),
    });
    await this.recordAudit(tenant, userId, auditAction, {
      entryId: saved.id,
      fromStatus: current.approvalStatus,
      toStatus: saved.approvalStatus,
    });
    return saved;
  }

  /** Approve a proposed (unverified) insight as user-approved. */
  async approveMemory(userId: string, entryId: string): Promise<CompanyMemoryEntry> {
    const current = await this.findOrThrow(await this.access(userId), entryId);
    if (current.approvalStatus !== "unverified") {
      throw new ContentDomainError(
        "INVALID_TRANSITION",
        "Only unverified memory can be approved as user-approved.",
      );
    }
    return this.setApprovalStatus(userId, entryId, "user_approved", WRITE_ROLES, "memory.approved");
  }

  /** Confirm a memory as a verified fact (owner/admin only). */
  async verifyMemory(userId: string, entryId: string): Promise<CompanyMemoryEntry> {
    const current = await this.findOrThrow(await this.access(userId), entryId);
    if (current.approvalStatus === "rejected") {
      throw new ContentDomainError("INVALID_TRANSITION", "Rejected memory cannot be verified.");
    }
    return this.setApprovalStatus(userId, entryId, "verified", VERIFY_ROLES, "memory.verified");
  }

  async rejectMemory(userId: string, entryId: string): Promise<CompanyMemoryEntry> {
    return this.setApprovalStatus(userId, entryId, "rejected", WRITE_ROLES, "memory.rejected");
  }

  async archiveMemory(userId: string, entryId: string): Promise<CompanyMemoryEntry> {
    const tenant = await this.access(userId);
    this.requireRole(tenant, WRITE_ROLES);
    const current = await this.findOrThrow(tenant, entryId);
    if (current.archivedAt !== null) {
      throw new ContentDomainError("INVALID_TRANSITION", "Memory is already archived.");
    }
    const at = this.now();
    const saved = await this.repository.update(tenant.workspaceId, tenant.companyId, {
      ...current,
      archivedAt: at.toISOString(),
      updatedAt: at.toISOString(),
    });
    await this.recordAudit(tenant, userId, "memory.archived", {
      entryId: saved.id,
      memoryType: saved.memoryType,
    });
    return saved;
  }

  /**
   * Ingest link used when content is approved: creates (once per content
   * version) an approved_content memory referencing the content record.
   * Failures are logged and audited before rethrowing so they never vanish silently.
   */
  async ingestApprovedContent(userId: string, item: ContentItem): Promise<void> {
    const sourceReference = `content:${item.id}:v${String(item.currentVersion)}`;
    let tenant: MemoryTenant | null = null;
    try {
      tenant = await this.access(userId);
      const existing = await this.repository.findBySourceReference(
        tenant.workspaceId,
        tenant.companyId,
        sourceReference,
      );
      if (existing) return;

      const timestamp = this.now().toISOString();
      const entry: CompanyMemoryEntry = {
        id: this.newId(),
        memoryType: "approved_content",
        title: `${item.platform === "linkedin" ? "LinkedIn" : "X"}: ${item.body.slice(0, 80)}`,
        content: item.body,
        source: "approved-content",
        sourceReference,
        confidence: 1,
        approvalStatus: "verified",
        supersedesId: null,
        supersededBy: null,
        lastAccessedAt: null,
        expirationAt: null,
        archivedAt: null,
        createdBy: userId,
        createdAt: timestamp,
        updatedAt: timestamp,
      };

      let saved: CompanyMemoryEntry;
      try {
        saved = await this.repository.insert(tenant.workspaceId, tenant.companyId, entry);
      } catch (insertError) {
        if (isUniqueConstraintError(insertError)) {
          const raced = await this.repository.findBySourceReference(
            tenant.workspaceId,
            tenant.companyId,
            sourceReference,
          );
          if (raced) return;
        }
        throw insertError;
      }

      await this.recordAudit(tenant, userId, "memory.ingested", {
        entryId: saved.id,
        contentId: item.id,
        platform: item.platform,
        sourceReference,
        version: item.currentVersion,
      });
      this.options.logEvent?.("memory.ingested", {
        entryId: saved.id,
        contentId: item.id,
        sourceReference,
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      this.options.logEvent?.("memory.ingestion_failed", {
        userId,
        contentId: item.id,
        sourceReference,
        version: item.currentVersion,
        error: errorMessage,
      });
      if (tenant) {
        try {
          await this.recordAudit(tenant, userId, "memory.ingestion_failed", {
            contentId: item.id,
            platform: item.platform,
            sourceReference,
            version: item.currentVersion,
            error: errorMessage,
          });
        } catch {
          // Never mask the original ingestion failure if the audit insert also fails.
        }
      }
      throw error;
    }
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  return "code" in error && (error as { code?: unknown }).code === "23505";
}

export function isMemoryOutdated(entry: CompanyMemoryEntry, now: Date): boolean {
  return isOutdated(entry, now);
}

export type { MemoryType };
