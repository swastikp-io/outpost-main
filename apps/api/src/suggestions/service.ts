import { randomUUID } from "node:crypto";
import { SuggestionListFilterSchema, type Suggestion, type WorkspaceRole } from "@outpost/shared";
import type { ContentService } from "../content/service.js";
import { WorkflowDomainError } from "../workflows/repository.js";
import type { MemoryService } from "../memory/service.js";
import type { OnboardingStore } from "../onboarding/store.js";
import type { WorkflowRepository } from "../workflows/repository.js";
import { computeContextSignature, generateSuggestions } from "./engine.js";
import type { SuggestionRepository, SuggestionTenant } from "./repository.js";

const WRITE_ROLES: WorkspaceRole[] = ["owner", "admin", "member"];

export interface SuggestionServiceOptions {
  now?: () => Date;
  newId?: () => string;
}

/**
 * Personalized suggestion service. Generation is deterministic (rules
 * over the company's own profile, memory, approved content, and workflow
 * history). Refreshes are signature-aware: when the context signature
 * changes, the previous active set is superseded; dismissed/completed
 * dedupe keys are never regenerated.
 */
export class SuggestionService {
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(
    private readonly repository: SuggestionRepository,
    private readonly onboarding: OnboardingStore,
    private readonly memory: Pick<MemoryService, "searchCompanyMemory">,
    private readonly content: Pick<ContentService, "getApprovedContent">,
    private readonly workflows?: Pick<WorkflowRepository, "listRuns"> | undefined,
    options: SuggestionServiceOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? randomUUID;
  }

  private async access(userId: string): Promise<SuggestionTenant> {
    const tenant = await this.repository.resolveTenant(userId);
    if (!tenant) {
      throw new WorkflowDomainError(
        "COMPANY_NOT_FOUND",
        "No company workspace exists for this user yet.",
      );
    }
    return tenant;
  }

  private requireWrite(tenant: SuggestionTenant): void {
    if (!WRITE_ROLES.includes(tenant.role)) {
      throw new WorkflowDomainError(
        "FORBIDDEN",
        "Your workspace role does not permit this operation.",
      );
    }
  }

  async listSuggestions(userId: string, rawFilter: unknown): Promise<Suggestion[]> {
    const paged = await this.listSuggestionsPaged(userId, rawFilter);
    return paged.suggestions;
  }

  async listSuggestionsPaged(
    userId: string,
    rawFilter: unknown,
  ): Promise<{ suggestions: Suggestion[]; total: number; limit: number; offset: number }> {
    const tenant = await this.access(userId);
    const parsed = SuggestionListFilterSchema.safeParse(rawFilter ?? {});
    if (!parsed.success) {
      throw new WorkflowDomainError(
        "VALIDATION_FAILED",
        "Suggestion filter failed validation.",
        parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      );
    }
    const clean = parsed.data;
    if (this.repository.listSuggestionsPaged) {
      const paged = await this.repository.listSuggestionsPaged(
        tenant.workspaceId,
        tenant.companyId,
        clean,
      );
      return {
        suggestions: paged.suggestions,
        total: paged.total,
        limit: clean.limit,
        offset: clean.offset,
      };
    }
    const suggestions = await this.repository.listSuggestions(
      tenant.workspaceId,
      tenant.companyId,
      clean,
    );
    return {
      suggestions,
      total: clean.offset + suggestions.length,
      limit: clean.limit,
      offset: clean.offset,
    };
  }

  /** Regenerate suggestions if the company context changed; returns active list. */
  async refreshSuggestions(userId: string): Promise<Suggestion[]> {
    const tenant = await this.access(userId);
    this.requireWrite(tenant);

    const state = await this.onboarding.load(userId);
    if (!state.companyId || state.companyId !== tenant.companyId) {
      throw new WorkflowDomainError("COMPANY_NOT_FOUND", "No company exists for this user yet.");
    }
    const [memories, approvedContent, runs] = await Promise.all([
      this.memory.searchCompanyMemory(userId, { limit: 200, includeOutdated: true }),
      this.content.getApprovedContent(userId),
      this.workflows
        ? this.workflows.listRuns(tenant.workspaceId, tenant.companyId, 50)
        : Promise.resolve([]),
    ]);

    const engineInput = {
      state,
      memories,
      approvedContent: approvedContent.map((item) => ({
        platform: item.platform,
        body: item.body,
      })),
      workflows: runs.map((run) => ({
        id: run.id,
        workflowType: run.workflowType,
        status: run.status,
      })),
    };
    const signature = computeContextSignature(engineInput);
    const existingActive = await this.repository.listSuggestions(
      tenant.workspaceId,
      tenant.companyId,
      {
        status: "active",
        category: undefined,
        limit: 200,
        offset: 0,
      },
    );

    if (
      existingActive.length > 0 &&
      existingActive.every((s) => s.contextSignature === signature)
    ) {
      return existingActive;
    }

    // Context changed (or first generation): supersede the previous active set.
    const generatedAt = this.now();
    for (const stale of existingActive) {
      await this.repository.updateSuggestion({
        ...stale,
        status: "superseded",
        updatedAt: generatedAt.toISOString(),
      });
    }

    const fresh = generateSuggestions(engineInput);
    const created: Suggestion[] = [];
    for (const candidate of fresh) {
      const existing = await this.repository.findByDedupeKey(
        tenant.workspaceId,
        tenant.companyId,
        candidate.dedupeKey,
      );
      if (existing && existing.status !== "superseded") {
        continue; // dismissed/completed/active history is never resurrected
      }
      created.push({
        id: this.newId(),
        companyId: tenant.companyId,
        workspaceId: tenant.workspaceId,
        title: candidate.title,
        description: candidate.description,
        suggestedPrompt: candidate.suggestedPrompt,
        category: candidate.category,
        rationale: candidate.rationale,
        priority: candidate.priority,
        status: "active",
        dedupeKey: candidate.dedupeKey,
        contextSignature: signature,
        evidence: candidate.evidence,
        relatedProjectId: null,
        relatedWorkflowId: candidate.relatedWorkflowId,
        generatedAt: generatedAt.toISOString(),
        dismissedAt: null,
        completedAt: null,
        createdAt: generatedAt.toISOString(),
        updatedAt: generatedAt.toISOString(),
      });
    }
    const inserted = created.length > 0 ? await this.repository.insertSuggestions(created) : [];
    inserted.sort((a, b) => b.priority - a.priority || a.title.localeCompare(b.title));
    await this.repository.recordAudit?.({
      workspaceId: tenant.workspaceId,
      companyId: tenant.companyId,
      actorUserId: userId,
      action: "suggestions.refreshed",
      metadata: {
        resourceType: "suggestion_set",
        resourceId: tenant.companyId,
        generatedCount: inserted.length,
        supersededCount: existingActive.length,
        contextSignature: signature,
      },
    });
    return inserted;
  }

  private async findOrThrow(tenant: SuggestionTenant, suggestionId: string): Promise<Suggestion> {
    const found = await this.repository.findSuggestion(
      tenant.workspaceId,
      tenant.companyId,
      suggestionId,
    );
    if (!found) {
      throw new WorkflowDomainError("WORKFLOW_NOT_FOUND", "Suggestion not found.");
    }
    return found;
  }

  async dismissSuggestion(userId: string, suggestionId: string): Promise<Suggestion> {
    const tenant = await this.access(userId);
    this.requireWrite(tenant);
    const current = await this.findOrThrow(tenant, suggestionId);
    if (current.status !== "active") {
      throw new WorkflowDomainError(
        "INVALID_TRANSITION",
        `Suggestion is ${current.status} and cannot be dismissed.`,
      );
    }
    const at = this.now();
    const updated = await this.repository.updateSuggestion({
      ...current,
      status: "dismissed",
      dismissedAt: at.toISOString(),
      updatedAt: at.toISOString(),
    });
    await this.repository.recordAudit?.({
      workspaceId: tenant.workspaceId,
      companyId: tenant.companyId,
      actorUserId: userId,
      action: "suggestion.dismissed",
      metadata: {
        resourceType: "suggestion",
        resourceId: current.id,
        category: current.category,
        dedupeKey: current.dedupeKey,
      },
    });
    return updated;
  }

  async completeSuggestion(userId: string, suggestionId: string): Promise<Suggestion> {
    const tenant = await this.access(userId);
    this.requireWrite(tenant);
    const current = await this.findOrThrow(tenant, suggestionId);
    if (current.status !== "active") {
      throw new WorkflowDomainError(
        "INVALID_TRANSITION",
        `Suggestion is ${current.status} and cannot be completed.`,
      );
    }
    const at = this.now();
    const updated = await this.repository.updateSuggestion({
      ...current,
      status: "completed",
      completedAt: at.toISOString(),
      updatedAt: at.toISOString(),
    });
    await this.repository.recordAudit?.({
      workspaceId: tenant.workspaceId,
      companyId: tenant.companyId,
      actorUserId: userId,
      action: "suggestion.completed",
      metadata: {
        resourceType: "suggestion",
        resourceId: current.id,
        category: current.category,
        dedupeKey: current.dedupeKey,
      },
    });
    return updated;
  }
}
