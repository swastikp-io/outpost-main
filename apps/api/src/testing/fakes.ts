import { randomUUID } from "node:crypto";
import { parseApiEnv } from "@outpost/config";
import {
  SPECIALIST_IDS,
  type AgentSpecialistDescriptor,
  type ChannelPerformance,
  type CompanyMemoryEntry,
  type ContentItem,
  type ContentSearchInput,
  type ContentVersion,
  type ExperimentResult,
  type ExperimentVariant,
  type MarketingExperiment,
  type MarketingMetric,
  type MarketingProject,
  type MemorySearchInput,
  type MetricSnapshot,
  type OnboardingState,
  type OnboardingStepId,
  type ProjectStatus,
  type SpecialistExecutionResult,
  type Suggestion,
  type SuggestionListFilter,
  type WorkflowAuditLog,
  type WorkflowOutcome,
  type WorkflowRun,
  type WorkflowStatus,
  type WorkflowTask,
  type WorkspaceRole,
  type WorkspaceSettings,
} from "@outpost/shared";
import { createApp } from "../app.js";
import type {
  ContentMutation,
  ContentRepository,
  ResolvedMembership,
} from "../content/repository.js";
import { ContentService } from "../content/service.js";
import type { MemoryAuditRecord, MemoryRepository, MemoryTenant } from "../memory/repository.js";
import { MemoryService } from "../memory/service.js";
import { OAuthService } from "../oauth/service.js";
import type {
  AuthorizationCodeRecord,
  OAuthClientRecord,
  OAuthStore,
  TenantResolution,
  TokenRecord,
} from "../oauth/store.js";
import type { AuthVerifier } from "../onboarding/auth.js";
import { OnboardingDomainError } from "../onboarding/errors.js";
import { mergeSection, type OnboardingStore } from "../onboarding/store.js";
import type { AgentsClientLike } from "../agents/client.js";
import { AnalyticsService } from "../analytics/service.js";
import type {
  AnalyticsAuditRecord,
  AnalyticsPageResult,
  AnalyticsRepository,
  AnalyticsTenant,
  MetricListFilter,
} from "../analytics/repository.js";
import type { McpAuditRecord } from "../mcp/tools.js";
import { SuggestionService } from "../suggestions/service.js";
import type {
  SuggestionAuditRecord,
  SuggestionRepository,
  SuggestionTenant,
} from "../suggestions/repository.js";
import { WorkflowOrchestrator } from "../workflows/orchestrator.js";
import type {
  WorkflowAuditEntry,
  WorkflowOutcomeRecord,
  WorkflowRepository,
  WorkflowTenant,
} from "../workflows/repository.js";

export const USER_A = "00000000-0000-4000-8000-000000000001";
export const USER_B = "00000000-0000-4000-8000-000000000002";
export const USER_INCOMPLETE = "00000000-0000-4000-8000-000000000003";
export const USER_MEMBER = "00000000-0000-4000-8000-000000000004";
export const USER_VIEWER = "00000000-0000-4000-8000-000000000005";
export const WS_A = "00000000-0000-4000-8000-000000000011";
export const WS_B = "00000000-0000-4000-8000-000000000012";
export const CO_A = "00000000-0000-4000-8000-000000000021";
export const CO_B = "00000000-0000-4000-8000-000000000022";
export const ISSUER = "http://localhost:8787";
export const REDIRECT = "http://localhost:1234/callback";
export const VERIFIER = "test-code-verifier-for-pkce-1234567890abcd-extra-padding-1234567890";

export class InMemoryOAuthStore implements OAuthStore {
  readonly clients = new Map<string, OAuthClientRecord>();
  readonly codes = new Map<string, AuthorizationCodeRecord>();
  readonly tokens = new Map<string, TokenRecord>();
  private readonly tenants = new Map<string, TenantResolution>([
    [USER_A, { workspaceId: WS_A, companyId: CO_A, onboardingCompleted: true }],
    [USER_B, { workspaceId: WS_B, companyId: CO_B, onboardingCompleted: true }],
    [USER_INCOMPLETE, { workspaceId: WS_A, companyId: CO_A, onboardingCompleted: false }],
    [USER_MEMBER, { workspaceId: WS_A, companyId: CO_A, onboardingCompleted: true }],
    [USER_VIEWER, { workspaceId: WS_A, companyId: CO_A, onboardingCompleted: true }],
  ]);

  createClient(record: OAuthClientRecord): Promise<OAuthClientRecord> {
    this.clients.set(record.clientId, structuredClone(record));
    return Promise.resolve(structuredClone(record));
  }
  getClient(clientId: string): Promise<OAuthClientRecord | null> {
    const found = this.clients.get(clientId);
    return Promise.resolve(found ? structuredClone(found) : null);
  }
  createCode(record: AuthorizationCodeRecord): Promise<void> {
    this.codes.set(record.codeHash, structuredClone(record));
    return Promise.resolve();
  }
  getCode(codeHash: string): Promise<AuthorizationCodeRecord | null> {
    const found = this.codes.get(codeHash);
    return Promise.resolve(found ? structuredClone(found) : null);
  }
  consumeCode(codeHash: string, atIso: string): Promise<AuthorizationCodeRecord | null> {
    const code = this.codes.get(codeHash);
    if (!code) return Promise.resolve(null);
    if (code.usedAt !== null) return Promise.resolve(null);
    if (new Date(code.expiresAt).getTime() <= new Date(atIso).getTime()) {
      return Promise.resolve(null);
    }
    code.usedAt = atIso;
    return Promise.resolve(structuredClone(code));
  }
  createToken(record: TokenRecord): Promise<void> {
    this.tokens.set(record.id, structuredClone(record));
    return Promise.resolve();
  }
  getTokenByAccessHash(hash: string): Promise<TokenRecord | null> {
    const found = [...this.tokens.values()].find((t) => t.accessTokenHash === hash);
    return Promise.resolve(found ? structuredClone(found) : null);
  }
  getTokenByRefreshHash(hash: string): Promise<TokenRecord | null> {
    const found = [...this.tokens.values()].find((t) => t.refreshTokenHash === hash);
    return Promise.resolve(found ? structuredClone(found) : null);
  }
  revokeToken(tokenId: string, atIso: string): Promise<void> {
    const token = this.tokens.get(tokenId);
    if (token) token.revokedAt = atIso;
    return Promise.resolve();
  }
  revokeTokenFamily(familyId: string, atIso: string): Promise<void> {
    for (const token of this.tokens.values()) {
      if (token.familyId === familyId && token.revokedAt === null) token.revokedAt = atIso;
    }
    return Promise.resolve();
  }
  resolveTenant(userId: string): Promise<TenantResolution | null> {
    const found = this.tenants.get(userId);
    return Promise.resolve(found ? { ...found } : null);
  }
}

export class InMemoryContentRepository implements ContentRepository {
  private readonly memberships = new Map<string, ResolvedMembership>([
    [USER_A, { workspaceId: WS_A, companyId: CO_A, role: "owner" }],
    [USER_B, { workspaceId: WS_B, companyId: CO_B, role: "owner" }],
    [USER_MEMBER, { workspaceId: WS_A, companyId: CO_A, role: "member" }],
    [USER_VIEWER, { workspaceId: WS_A, companyId: CO_A, role: "viewer" }],
  ]);
  private readonly items = new Map<string, ContentItem>();
  private readonly order: string[] = [];
  private readonly versions: ContentVersion[] = [];

  resolveMembership(userId: string): Promise<ResolvedMembership | null> {
    return Promise.resolve(this.memberships.get(userId) ?? null);
  }
  private store(mutation: ContentMutation): ContentItem {
    if (!this.items.has(mutation.item.id)) this.order.push(mutation.item.id);
    this.items.set(mutation.item.id, structuredClone(mutation.item));
    this.versions.push(structuredClone(mutation.version));
    return structuredClone(mutation.item);
  }
  insert(mutation: ContentMutation): Promise<ContentItem> {
    return Promise.resolve(this.store(mutation));
  }
  update(mutation: ContentMutation): Promise<ContentItem> {
    return Promise.resolve(this.store(mutation));
  }
  find(workspaceId: string, companyId: string, id: string): Promise<ContentItem | null> {
    const item = this.items.get(id);
    if (item === undefined) return Promise.resolve(null);
    if (item.workspaceId !== workspaceId) return Promise.resolve(null);
    if (item.companyId !== companyId) return Promise.resolve(null);
    return Promise.resolve(structuredClone(item));
  }
  private scoped(workspaceId: string, companyId: string): ContentItem[] {
    return this.order.flatMap((id) => {
      const item = this.items.get(id);
      if (item === undefined) return [];
      if (item.workspaceId !== workspaceId) return [];
      if (item.companyId !== companyId) return [];
      return [structuredClone(item)];
    });
  }
  list(
    workspaceId: string,
    companyId: string,
    filter: Required<ContentSearchInput>,
  ): Promise<ContentItem[]> {
    return this.listPaged(workspaceId, companyId, filter).then((page) => page.items);
  }
  listPaged(
    workspaceId: string,
    companyId: string,
    filter: Required<ContentSearchInput>,
  ): Promise<{ items: ContentItem[]; total: number }> {
    let items = this.scoped(workspaceId, companyId);
    if (filter.platform !== undefined) items = items.filter((i) => i.platform === filter.platform);
    if (filter.status !== undefined) items = items.filter((i) => i.status === filter.status);
    if (filter.q !== undefined && filter.q !== "") {
      items = items.filter((i) => i.body.toLowerCase().includes(filter.q?.toLowerCase() ?? ""));
    }
    return Promise.resolve({
      items: items.slice(filter.offset, filter.offset + filter.limit),
      total: items.length,
    });
  }
  listVersions(
    _workspaceId: string,
    _companyId: string,
    contentId: string,
  ): Promise<ContentVersion[]> {
    return Promise.resolve(
      this.versions
        .filter((v) => v.contentId === contentId)
        .sort((a, b) => a.versionNumber - b.versionNumber)
        .map((v) => structuredClone(v)),
    );
  }
  listApproved(
    workspaceId: string,
    companyId: string,
    platform: "linkedin" | "x" | undefined,
  ): Promise<ContentItem[]> {
    let items = this.scoped(workspaceId, companyId).filter((i) => i.status === "approved");
    if (platform !== undefined) items = items.filter((i) => i.platform === platform);
    return Promise.resolve(items);
  }
}

export class FakeOnboardingStore implements OnboardingStore {
  private readonly states = new Map<string, OnboardingState>();
  private readonly roles = new Map<string, WorkspaceRole>([
    [USER_A, "owner"],
    [USER_B, "owner"],
    [USER_MEMBER, "member"],
    [USER_VIEWER, "viewer"],
  ]);
  private readonly workspaceNames = new Map<string, string>([
    [WS_A, "Acme Workspace"],
    [WS_B, "Beta Workspace"],
  ]);

  constructor() {
    const base = (
      companyId: string,
      workspaceId: string,
      name: string,
      workspaceRole: WorkspaceRole,
    ): OnboardingState => ({
      status: "completed",
      currentStep: 5,
      companyId,
      workspaceId,
      workspaceName: this.workspaceNames.get(workspaceId) ?? `${name} Workspace`,
      workspaceRole,
      profileInitialized: true,
      initializedAt: "2026-12-11T00:00:00.000Z",
      updatedAt: "2026-12-11T00:00:00.000Z",
      identity: {
        name,
        websiteUrl: "https://example.com/",
        industry: "SaaS",
        stage: "seed",
      },
      product: {
        whatBuild: "Widgets",
        problemSolved: "Slow onboarding",
        coreFeatures: undefined,
        customerBenefits: undefined,
      },
      icp: {
        targetIndustries: ["Fintech"],
        buyerRoles: ["CTO"],
        customerPainPoints: ["Slow onboarding"],
        geographicMarkets: undefined,
        decisionMakers: undefined,
        purchaseTriggers: undefined,
      },
      marketing: {
        positioning: "Fast widgets",
        competitors: ["Beta"],
        marketingObjectives: ["Pipeline"],
        acquisitionChannels: undefined,
        businessGoals: undefined,
      },
      social: {},
      attributes: {},
    });
    const stateA = base(CO_A, WS_A, "Acme", "owner");
    this.states.set(USER_A, stateA);
    this.states.set(USER_B, base(CO_B, WS_B, "Beta Co", "owner"));
    this.states.set(USER_MEMBER, stateA);
    this.states.set(USER_VIEWER, stateA);
  }

  load(userId: string): Promise<OnboardingState> {
    const state = this.states.get(userId);
    if (!state) return Promise.reject(new Error("no state"));
    const copy = structuredClone(state);
    copy.workspaceRole = this.roles.get(userId) ?? "owner";
    if (copy.workspaceId) {
      copy.workspaceName = this.workspaceNames.get(copy.workspaceId) ?? copy.workspaceName;
    }
    return Promise.resolve(copy);
  }

  saveStep(
    userId: string,
    step: OnboardingStepId,
    data: Record<string, unknown>,
    presentKeys: readonly string[],
  ): Promise<OnboardingState> {
    if (this.roles.get(userId) === "viewer") {
      return Promise.reject(
        new OnboardingDomainError(
          "FORBIDDEN",
          "Your workspace role does not permit this operation.",
        ),
      );
    }
    const state = this.states.get(userId);
    if (!state) return Promise.reject(new Error("no state"));
    const key = { 1: "identity", 2: "social", 3: "product", 4: "icp", 5: "marketing" }[step];
    const writable = state as unknown as Record<string, unknown>;
    writable[key] = mergeSection(
      (writable[key] as Record<string, unknown> | null) ?? null,
      data,
      presentKeys,
    );
    return this.load(userId);
  }

  complete(userId: string): Promise<OnboardingState> {
    if (this.roles.get(userId) === "viewer") {
      return Promise.reject(
        new OnboardingDomainError(
          "FORBIDDEN",
          "Your workspace role does not permit this operation.",
        ),
      );
    }
    return this.load(userId);
  }

  getWorkspaceSettings(userId: string): Promise<WorkspaceSettings> {
    const state = this.states.get(userId);
    if (!state?.workspaceId) return Promise.reject(new Error("no state"));
    const role = this.roles.get(userId) ?? "owner";
    const workspaceId = state.workspaceId;
    const members = [...this.roles.entries()]
      .filter(([memberId]) => this.states.get(memberId)?.workspaceId === workspaceId)
      .map(([memberId, memberRole]) => ({
        userId: memberId,
        role: memberRole,
        createdAt: "2026-12-11T00:00:00.000Z",
      }));
    return Promise.resolve({
      workspaceId,
      workspaceName: this.workspaceNames.get(workspaceId) ?? "Workspace",
      role,
      members,
    });
  }

  updateWorkspaceName(userId: string, workspaceName: string): Promise<WorkspaceSettings> {
    const role = this.roles.get(userId);
    if (role !== "owner" && role !== "admin") {
      return Promise.reject(
        new OnboardingDomainError(
          "FORBIDDEN",
          "Only workspace owners and admins can update workspace settings.",
        ),
      );
    }
    const state = this.states.get(userId);
    if (!state?.workspaceId) return Promise.reject(new Error("no state"));
    this.workspaceNames.set(state.workspaceId, workspaceName.trim());
    return this.getWorkspaceSettings(userId);
  }
}

export class InMemoryMemoryRepository implements MemoryRepository {
  readonly audits: MemoryAuditRecord[] = [];
  private readonly entries = new Map<
    string,
    { entry: CompanyMemoryEntry; workspaceId: string; companyId: string }
  >();

  constructor() {
    const seed: CompanyMemoryEntry = {
      id: "00000000-0000-4000-8000-000000000301",
      memoryType: "customer_insight",
      title: "Fast onboarding",
      content: "Customers value onboarding speed above all else.",
      source: "customer-interview",
      sourceReference: null,
      confidence: 0.9,
      approvalStatus: "user_approved",
      supersedesId: null,
      supersededBy: null,
      lastAccessedAt: null,
      expirationAt: null,
      archivedAt: null,
      createdBy: USER_A,
      createdAt: "2026-12-10T00:00:00.000Z",
      updatedAt: "2026-12-10T00:00:00.000Z",
    };
    this.entries.set(seed.id, { entry: seed, workspaceId: WS_A, companyId: CO_A });
  }

  resolveTenant(userId: string): Promise<MemoryTenant | null> {
    if (userId === USER_A) {
      return Promise.resolve({ workspaceId: WS_A, companyId: CO_A, role: "owner" });
    }
    if (userId === USER_MEMBER) {
      return Promise.resolve({ workspaceId: WS_A, companyId: CO_A, role: "member" });
    }
    if (userId === USER_VIEWER) {
      return Promise.resolve({ workspaceId: WS_A, companyId: CO_A, role: "viewer" });
    }
    if (userId === USER_B) {
      return Promise.resolve({ workspaceId: WS_B, companyId: CO_B, role: "owner" });
    }
    return Promise.resolve(null);
  }

  listEntries(
    workspaceId: string,
    companyId: string,
    filter: Required<MemorySearchInput>,
  ): Promise<CompanyMemoryEntry[]> {
    return this.listEntriesPaged(workspaceId, companyId, filter).then((page) => page.entries);
  }

  listEntriesPaged(
    workspaceId: string,
    companyId: string,
    filter: Required<MemorySearchInput>,
  ): Promise<{ entries: CompanyMemoryEntry[]; total: number }> {
    const now = new Date();
    let items = [...this.entries.values()]
      .filter((record) => record.workspaceId === workspaceId && record.companyId === companyId)
      .map((record) => structuredClone(record.entry));
    if (filter.memoryType !== undefined)
      items = items.filter((e) => e.memoryType === filter.memoryType);
    if (filter.approvalStatus !== undefined) {
      items = items.filter((e) => e.approvalStatus === filter.approvalStatus);
    } else {
      items = items.filter((e) => e.approvalStatus !== "rejected");
    }
    if (filter.q !== undefined && filter.q !== "") {
      const needle = filter.q.toLowerCase();
      items = items.filter(
        (e) =>
          e.title.toLowerCase().includes(needle) ||
          e.content.toLowerCase().includes(needle) ||
          (e.source?.toLowerCase().includes(needle) ?? false) ||
          (e.sourceReference?.toLowerCase().includes(needle) ?? false),
      );
    }
    if (!filter.includeOutdated) {
      items = items.filter(
        (e) =>
          e.archivedAt === null &&
          e.supersededBy === null &&
          !(e.expirationAt !== null && new Date(e.expirationAt).getTime() <= now.getTime()),
      );
    }
    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return Promise.resolve({
      entries: items.slice(filter.offset, filter.offset + filter.limit),
      total: items.length,
    });
  }

  findEntry(
    workspaceId: string,
    companyId: string,
    entryId: string,
  ): Promise<CompanyMemoryEntry | null> {
    const record = this.entries.get(entryId);
    if (record?.workspaceId !== workspaceId || record.companyId !== companyId) {
      return Promise.resolve(null);
    }
    return Promise.resolve(structuredClone(record.entry));
  }

  findBySourceReference(
    workspaceId: string,
    companyId: string,
    sourceReference: string,
  ): Promise<CompanyMemoryEntry | null> {
    for (const record of this.entries.values()) {
      if (
        record.workspaceId === workspaceId &&
        record.companyId === companyId &&
        record.entry.sourceReference === sourceReference
      ) {
        return Promise.resolve(structuredClone(record.entry));
      }
    }
    return Promise.resolve(null);
  }

  insert(
    workspaceId: string,
    companyId: string,
    entry: CompanyMemoryEntry,
  ): Promise<CompanyMemoryEntry> {
    this.entries.set(entry.id, { entry: structuredClone(entry), workspaceId, companyId });
    return Promise.resolve(structuredClone(entry));
  }

  update(
    workspaceId: string,
    companyId: string,
    entry: CompanyMemoryEntry,
  ): Promise<CompanyMemoryEntry> {
    const existing = this.entries.get(entry.id);
    if (existing && (existing.workspaceId !== workspaceId || existing.companyId !== companyId)) {
      return Promise.reject(new Error("Memory entry not found."));
    }
    this.entries.set(entry.id, { entry: structuredClone(entry), workspaceId, companyId });
    return Promise.resolve(structuredClone(entry));
  }

  touchAccessed(
    _workspaceId: string,
    _companyId: string,
    entryIds: string[],
    atIso: string,
  ): Promise<void> {
    for (const id of entryIds) {
      const record = this.entries.get(id);
      if (record) record.entry.lastAccessedAt = atIso;
    }
    return Promise.resolve();
  }

  listBrandContext(
    workspaceId: string,
    companyId: string,
    q?: string,
  ): Promise<CompanyMemoryEntry[]> {
    const now = new Date();
    const needle = q?.toLowerCase();
    let items = [...this.entries.values()]
      .filter((record) => record.workspaceId === workspaceId && record.companyId === companyId)
      .map((record) => structuredClone(record.entry))
      .filter(
        (e) =>
          (e.memoryType === "brand_voice" || e.memoryType === "positioning_decision") &&
          (e.approvalStatus === "verified" || e.approvalStatus === "user_approved") &&
          e.archivedAt === null &&
          e.supersededBy === null &&
          !(e.expirationAt !== null && new Date(e.expirationAt).getTime() <= now.getTime()),
      );
    if (needle !== undefined && needle !== "") {
      items = items.filter(
        (e) =>
          e.title.toLowerCase().includes(needle) ||
          e.content.toLowerCase().includes(needle) ||
          (e.source?.toLowerCase().includes(needle) ?? false) ||
          (e.sourceReference?.toLowerCase().includes(needle) ?? false),
      );
    }
    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return Promise.resolve(items.slice(0, 10));
  }

  recordAudit(audit: MemoryAuditRecord): Promise<void> {
    this.audits.push(structuredClone(audit));
    return Promise.resolve();
  }
}

export class FakeAuth implements AuthVerifier {
  constructor(private readonly tokens: Map<string, string>) {}
  verifyAccessToken(token: string): Promise<{ userId: string; email: string | null }> {
    const userId = this.tokens.get(token);
    if (!userId) {
      return Promise.reject(new OnboardingDomainError("UNAUTHORIZED", "Invalid token."));
    }
    return Promise.resolve({ userId, email: null });
  }
}

export function makeClock(startIso = "2026-12-11T00:00:00.000Z") {
  let ms = new Date(startIso).getTime();
  return {
    now: () => new Date(ms),
    advance: (deltaMs: number) => {
      ms += deltaMs;
    },
  };
}

export class InMemoryWorkflowRepository implements WorkflowRepository {
  private readonly runs = new Map<string, WorkflowRun>();
  private readonly tasks = new Map<string, WorkflowTask[]>();
  private readonly contexts = new Map<string, OnboardingState>();
  readonly auditLogs: WorkflowAuditLog[] = [];
  private readonly tenants = new Map<string, WorkflowTenant>([
    [USER_A, { workspaceId: WS_A, companyId: CO_A, role: "owner" }],
    [USER_MEMBER, { workspaceId: WS_A, companyId: CO_A, role: "member" }],
    [USER_VIEWER, { workspaceId: WS_A, companyId: CO_A, role: "viewer" }],
    [USER_B, { workspaceId: WS_B, companyId: CO_B, role: "owner" }],
  ]);

  resolveTenant(userId: string): Promise<WorkflowTenant | null> {
    return Promise.resolve(this.tenants.get(userId) ?? null);
  }
  insertRun(
    run: WorkflowRun,
    tasks: WorkflowTask[],
    contextSnapshot?: OnboardingState,
  ): Promise<WorkflowRun> {
    this.runs.set(run.id, structuredClone(run));
    this.tasks.set(
      run.id,
      tasks.map((task) => structuredClone(task)),
    );
    if (contextSnapshot) {
      this.contexts.set(run.id, structuredClone(contextSnapshot));
    }
    return Promise.resolve(structuredClone(run));
  }
  findRunByIdempotencyKey(
    _workspaceId: string,
    companyId: string,
    key: string,
  ): Promise<WorkflowRun | null> {
    for (const run of this.runs.values()) {
      if (run.companyId === companyId && run.idempotencyKey === key) {
        return Promise.resolve(structuredClone(run));
      }
    }
    return Promise.resolve(null);
  }
  getRun(_workspaceId: string, companyId: string, runId: string): Promise<WorkflowRun | null> {
    const run = this.runs.get(runId);
    if (run?.companyId !== companyId) return Promise.resolve(null);
    return Promise.resolve(structuredClone(run));
  }
  getRunContextSnapshot(
    _workspaceId: string,
    companyId: string,
    runId: string,
  ): Promise<OnboardingState | null> {
    const run = this.runs.get(runId);
    if (run?.companyId !== companyId) return Promise.resolve(null);
    const snapshot = this.contexts.get(runId);
    return Promise.resolve(snapshot ? structuredClone(snapshot) : null);
  }
  updateRun(run: WorkflowRun): Promise<WorkflowRun> {
    this.runs.set(run.id, structuredClone(run));
    return Promise.resolve(structuredClone(run));
  }
  listRuns(_workspaceId: string, companyId: string, limit = 50): Promise<WorkflowRun[]> {
    const runs = [...this.runs.values()]
      .filter((run) => run.companyId === companyId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((run) => structuredClone(run));
    return Promise.resolve(runs);
  }
  listActiveRuns(statuses: WorkflowStatus[] = ["running"]): Promise<WorkflowRun[]> {
    const allowed = new Set<WorkflowStatus>(statuses);
    const runs = [...this.runs.values()]
      .filter((run) => allowed.has(run.status))
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
      .map((run) => structuredClone(run));
    return Promise.resolve(runs);
  }
  resolveRecoveryActorUserId(workspaceId: string): Promise<string | null> {
    for (const [userId, tenant] of this.tenants.entries()) {
      if (
        tenant.workspaceId === workspaceId &&
        (tenant.role === "owner" || tenant.role === "admin" || tenant.role === "member")
      ) {
        return Promise.resolve(userId);
      }
    }
    return Promise.resolve(null);
  }
  listTasks(_workspaceId: string, companyId: string, runId: string): Promise<WorkflowTask[]> {
    const run = this.runs.get(runId);
    if (run?.companyId !== companyId) return Promise.resolve([]);
    return Promise.resolve(structuredClone(this.tasks.get(runId) ?? []));
  }
  updateTask(task: WorkflowTask): Promise<WorkflowTask> {
    const list = this.tasks.get(task.runId) ?? [];
    const index = list.findIndex((item) => item.id === task.id);
    if (index >= 0) list[index] = structuredClone(task);
    this.tasks.set(task.runId, list);
    return Promise.resolve(structuredClone(task));
  }
  recordAudit(entry: WorkflowAuditEntry): Promise<void> {
    this.auditLogs.push({
      id: entry.id ?? randomUUID(),
      workspaceId: entry.workspaceId,
      companyId: entry.companyId,
      actorUserId: entry.actorUserId,
      action: entry.action,
      metadata: structuredClone(entry.metadata),
      createdAt: entry.createdAt ?? new Date().toISOString(),
    });
    return Promise.resolve();
  }
  listAuditLogs(
    workspaceId: string,
    companyId: string,
    runId: string,
  ): Promise<WorkflowAuditLog[]> {
    return Promise.resolve(
      this.auditLogs
        .filter(
          (item) =>
            item.workspaceId === workspaceId &&
            item.companyId === companyId &&
            item.metadata.runId === runId,
        )
        .map((item) => structuredClone(item)),
    );
  }
  get runCount(): number {
    return this.runs.size;
  }
  readonly outcomes: WorkflowOutcomeRecord[] = [];
  recordWorkflowOutcome(outcome: WorkflowOutcomeRecord): Promise<void> {
    this.outcomes.push(structuredClone(outcome));
    return Promise.resolve();
  }
}

/** Deterministic fake specialist client: succeeds, echoing task metadata. */
export class FakeAgentsClient implements AgentsClientLike {
  readonly executed: { specialistId: string; taskType: string }[] = [];

  listSpecialists(): Promise<AgentSpecialistDescriptor[]> {
    return Promise.resolve(
      SPECIALIST_IDS.map((id) => ({
        specialistId: id,
        displayName: id,
        purpose: "Fake specialist for tests.",
        taskTypes: [],
        deterministic: true as const,
        usesExternalLlm: false as const,
      })),
    );
  }

  execute(
    specialistId: Parameters<AgentsClientLike["execute"]>[0],
    request: Parameters<AgentsClientLike["execute"]>[1],
  ): Promise<SpecialistExecutionResult> {
    this.executed.push({ specialistId, taskType: request.taskType });
    return Promise.resolve({
      executionStatus: "succeeded",
      specialistName: specialistId,
      taskId: request.taskId,
      structuredOutput: {
        taskType: request.taskType,
        inputKeys: Object.keys(request.structuredInput),
      },
      evidenceSources: [],
      assumptions: [],
      limitations: [],
      recommendations: [],
      executionMetrics: { duration_ms: 1 },
    });
  }
}

export class InMemorySuggestionRepository implements SuggestionRepository {
  private readonly items = new Map<string, Suggestion>();
  readonly audits: SuggestionAuditRecord[] = [];
  private readonly tenants = new Map<string, SuggestionTenant>([
    [USER_A, { workspaceId: WS_A, companyId: CO_A, role: "owner" }],
    [USER_MEMBER, { workspaceId: WS_A, companyId: CO_A, role: "member" }],
    [USER_VIEWER, { workspaceId: WS_A, companyId: CO_A, role: "viewer" }],
    [USER_B, { workspaceId: WS_B, companyId: CO_B, role: "owner" }],
  ]);

  resolveTenant(userId: string): Promise<SuggestionTenant | null> {
    return Promise.resolve(this.tenants.get(userId) ?? null);
  }
  listSuggestions(
    workspaceId: string,
    companyId: string,
    filter: SuggestionListFilter,
  ): Promise<Suggestion[]> {
    return this.listSuggestionsPaged(workspaceId, companyId, filter).then(
      (page) => page.suggestions,
    );
  }
  listSuggestionsPaged(
    _workspaceId: string,
    companyId: string,
    filter: SuggestionListFilter,
  ): Promise<{ suggestions: Suggestion[]; total: number }> {
    let items = [...this.items.values()].filter(
      (s) => s.companyId === companyId && s.status === filter.status,
    );
    if (filter.category !== undefined) items = items.filter((s) => s.category === filter.category);
    items.sort((a, b) => b.priority - a.priority || a.title.localeCompare(b.title));
    return Promise.resolve({
      suggestions: items
        .slice(filter.offset, filter.offset + filter.limit)
        .map((s) => structuredClone(s)),
      total: items.length,
    });
  }
  findByDedupeKey(
    _workspaceId: string,
    companyId: string,
    dedupeKey: string,
  ): Promise<Suggestion | null> {
    for (const suggestion of this.items.values()) {
      if (
        suggestion.companyId === companyId &&
        suggestion.dedupeKey === dedupeKey &&
        suggestion.status !== "superseded"
      ) {
        return Promise.resolve(structuredClone(suggestion));
      }
    }
    return Promise.resolve(null);
  }
  findSuggestion(
    _workspaceId: string,
    companyId: string,
    suggestionId: string,
  ): Promise<Suggestion | null> {
    const found = this.items.get(suggestionId);
    if (found?.companyId !== companyId) return Promise.resolve(null);
    return Promise.resolve(structuredClone(found));
  }
  insertSuggestions(suggestions: Suggestion[]): Promise<Suggestion[]> {
    for (const suggestion of suggestions) {
      this.items.set(suggestion.id, structuredClone(suggestion));
    }
    return Promise.resolve(suggestions.map((s) => structuredClone(s)));
  }
  updateSuggestion(suggestion: Suggestion): Promise<Suggestion> {
    this.items.set(suggestion.id, structuredClone(suggestion));
    return Promise.resolve(structuredClone(suggestion));
  }
  recordAudit(audit: SuggestionAuditRecord): Promise<void> {
    this.audits.push(structuredClone(audit));
    return Promise.resolve();
  }
}

export class InMemoryAnalyticsRepository implements AnalyticsRepository {
  readonly audits: AnalyticsAuditRecord[] = [];
  private readonly tenants = new Map<string, AnalyticsTenant>([
    [USER_A, { workspaceId: WS_A, companyId: CO_A, role: "owner" }],
    [USER_MEMBER, { workspaceId: WS_A, companyId: CO_A, role: "member" }],
    [USER_VIEWER, { workspaceId: WS_A, companyId: CO_A, role: "viewer" }],
    [USER_B, { workspaceId: WS_B, companyId: CO_B, role: "owner" }],
  ]);
  private readonly projects = new Map<string, MarketingProject>();
  private readonly experiments = new Map<string, MarketingExperiment>();
  private readonly variants = new Map<string, ExperimentVariant>();
  private readonly results: ExperimentResult[] = [];
  private readonly metrics: MarketingMetric[] = [];
  private readonly snapshots: MetricSnapshot[] = [];
  private readonly channels = new Map<string, ChannelPerformance>();
  readonly outcomes: { companyId: string; outcome: WorkflowOutcome }[] = [];

  resolveTenant(userId: string): Promise<AnalyticsTenant | null> {
    return Promise.resolve(this.tenants.get(userId) ?? null);
  }
  insertProject(project: MarketingProject): Promise<MarketingProject> {
    this.projects.set(project.id, structuredClone(project));
    return Promise.resolve(structuredClone(project));
  }
  findProject(_ws: string, co: string, id: string): Promise<MarketingProject | null> {
    const found = this.projects.get(id);
    if (found?.companyId !== co) return Promise.resolve(null);
    return Promise.resolve(structuredClone(found));
  }
  listProjects(_ws: string, co: string): Promise<MarketingProject[]> {
    return Promise.resolve(
      [...this.projects.values()]
        .filter((p) => p.companyId === co)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((p) => structuredClone(p)),
    );
  }
  listProjectsPaged(
    ws: string,
    co: string,
    limit: number,
    offset: number,
    status?: ProjectStatus,
  ): Promise<AnalyticsPageResult<MarketingProject>> {
    return this.listProjects(ws, co).then((all) => {
      const filtered = status ? all.filter((p) => p.status === status) : all;
      return {
        items: filtered.slice(offset, offset + limit),
        total: filtered.length,
      };
    });
  }
  updateProject(project: MarketingProject): Promise<MarketingProject> {
    this.projects.set(project.id, structuredClone(project));
    return Promise.resolve(structuredClone(project));
  }
  insertExperiment(
    experiment: MarketingExperiment,
    variants: ExperimentVariant[],
  ): Promise<MarketingExperiment> {
    this.experiments.set(experiment.id, structuredClone(experiment));
    for (const variant of variants) this.variants.set(variant.id, structuredClone(variant));
    return Promise.resolve(structuredClone(experiment));
  }
  findExperiment(_ws: string, co: string, id: string): Promise<MarketingExperiment | null> {
    const found = this.experiments.get(id);
    if (found?.companyId !== co) return Promise.resolve(null);
    return Promise.resolve(structuredClone(found));
  }
  listExperiments(_ws: string, co: string, projectId?: string): Promise<MarketingExperiment[]> {
    return Promise.resolve(
      [...this.experiments.values()]
        .filter((e) => e.companyId === co && (projectId === undefined || e.projectId === projectId))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((e) => structuredClone(e)),
    );
  }
  listExperimentsPaged(
    ws: string,
    co: string,
    limit: number,
    offset: number,
    projectId?: string,
  ): Promise<AnalyticsPageResult<MarketingExperiment>> {
    return this.listExperiments(ws, co, projectId).then((all) => ({
      items: all.slice(offset, offset + limit),
      total: all.length,
    }));
  }
  updateExperiment(experiment: MarketingExperiment): Promise<MarketingExperiment> {
    this.experiments.set(experiment.id, structuredClone(experiment));
    return Promise.resolve(structuredClone(experiment));
  }
  listVariants(_ws: string, _co: string, experimentId: string): Promise<ExperimentVariant[]> {
    return Promise.resolve(
      [...this.variants.values()]
        .filter((v) => v.experimentId === experimentId)
        .map((v) => structuredClone(v)),
    );
  }
  upsertVariants(variants: ExperimentVariant[]): Promise<ExperimentVariant[]> {
    const stored: ExperimentVariant[] = [];
    for (const variant of variants) {
      const existing = [...this.variants.values()].find(
        (v) => v.experimentId === variant.experimentId && v.name === variant.name,
      );
      const next = structuredClone({
        ...variant,
        id: existing?.id ?? variant.id,
        createdAt: existing?.createdAt ?? variant.createdAt,
      });
      this.variants.set(next.id, next);
      stored.push(structuredClone(next));
    }
    return Promise.resolve(stored);
  }
  insertExperimentResult(result: ExperimentResult): Promise<ExperimentResult> {
    this.results.push(structuredClone(result));
    return Promise.resolve(structuredClone(result));
  }
  listExperimentResults(
    _ws: string,
    _co: string,
    experimentId: string,
  ): Promise<ExperimentResult[]> {
    return Promise.resolve(
      this.results
        .filter((r) => r.experimentId === experimentId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((r) => structuredClone(r)),
    );
  }
  insertMetric(metric: MarketingMetric): Promise<MarketingMetric> {
    this.metrics.push(structuredClone(metric));
    return Promise.resolve(structuredClone(metric));
  }
  listMetrics(_ws: string, co: string, filter: MetricListFilter): Promise<MarketingMetric[]> {
    return this.listMetricsPaged(_ws, co, filter).then((page) => page.items);
  }
  listMetricsPaged(
    _ws: string,
    co: string,
    filter: MetricListFilter,
  ): Promise<AnalyticsPageResult<MarketingMetric>> {
    let items = this.metrics.filter((m) => m.companyId === co);
    if (filter.projectId !== undefined)
      items = items.filter((m) => m.projectId === filter.projectId);
    if (filter.experimentId !== undefined)
      items = items.filter((m) => m.experimentId === filter.experimentId);
    if (filter.metricKey !== undefined)
      items = items.filter((m) => m.metricKey === filter.metricKey);
    if (filter.from !== undefined) items = items.filter((m) => m.periodEnd >= (filter.from ?? ""));
    if (filter.to !== undefined) items = items.filter((m) => m.periodStart <= (filter.to ?? ""));
    items.sort(
      (a, b) => b.periodEnd.localeCompare(a.periodEnd) || b.createdAt.localeCompare(a.createdAt),
    );
    return Promise.resolve({
      items: items
        .slice(filter.offset, filter.offset + filter.limit)
        .map((m) => structuredClone(m)),
      total: items.length,
    });
  }
  insertSnapshot(snapshot: MetricSnapshot): Promise<MetricSnapshot> {
    this.snapshots.push(structuredClone(snapshot));
    return Promise.resolve(structuredClone(snapshot));
  }
  listSnapshots(_ws: string, co: string, limit: number): Promise<MetricSnapshot[]> {
    return Promise.resolve(
      this.snapshots
        .filter((s) => s.companyId === co)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit)
        .map((s) => structuredClone(s)),
    );
  }
  listSnapshotsPaged(
    _ws: string,
    co: string,
    limit: number,
    offset: number,
  ): Promise<AnalyticsPageResult<MetricSnapshot>> {
    const all = this.snapshots
      .filter((s) => s.companyId === co)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((s) => structuredClone(s));
    return Promise.resolve({
      items: all.slice(offset, offset + limit),
      total: all.length,
    });
  }
  upsertChannelPerformance(row: ChannelPerformance): Promise<ChannelPerformance> {
    const key = `${row.companyId}:${row.channel}:${row.periodStart}:${row.periodEnd}`;
    for (const [k, v] of this.channels) {
      if (`${v.companyId}:${v.channel}:${v.periodStart}:${v.periodEnd}` === key) {
        const merged = { ...structuredClone(row), id: v.id, createdAt: v.createdAt };
        this.channels.set(k, merged);
        return Promise.resolve(structuredClone(merged));
      }
    }
    this.channels.set(row.id, structuredClone(row));
    return Promise.resolve(structuredClone(row));
  }
  listChannelPerformance(
    _ws: string,
    co: string,
    from?: string,
    to?: string,
  ): Promise<ChannelPerformance[]> {
    let items = [...this.channels.values()].filter((c) => c.companyId === co);
    if (from !== undefined) items = items.filter((c) => c.periodEnd >= from);
    if (to !== undefined) items = items.filter((c) => c.periodStart <= to);
    return Promise.resolve(items.map((c) => structuredClone(c)));
  }
  listChannelPerformancePaged(
    ws: string,
    co: string,
    limit: number,
    offset: number,
    from?: string,
    to?: string,
  ): Promise<AnalyticsPageResult<ChannelPerformance>> {
    return this.listChannelPerformance(ws, co, from, to).then((all) => ({
      items: all.slice(offset, offset + limit),
      total: all.length,
    }));
  }
  listWorkflowOutcomes(_ws: string, co: string, limit = 10): Promise<WorkflowOutcome[]> {
    return Promise.resolve(
      this.outcomes
        .filter((o) => o.companyId === co)
        .sort((a, b) => b.outcome.createdAt.localeCompare(a.outcome.createdAt))
        .slice(0, limit)
        .map((o) => structuredClone(o.outcome)),
    );
  }
  recordAudit(audit: AnalyticsAuditRecord): Promise<void> {
    this.audits.push(structuredClone(audit));
    return Promise.resolve();
  }
}

export function makeStack() {
  const oauthClock = makeClock();
  const oauthStore = new InMemoryOAuthStore();
  let idSeq = 500;
  const newId = () => `00000000-0000-4000-8000-${String(idSeq++).padStart(12, "0")}`;
  const oauth = new OAuthService(oauthStore, {
    issuer: ISSUER,
    now: oauthClock.now,
    newId,
  });
  const contentClock = makeClock();
  let contentSeq = 100;
  const content = new ContentService(new InMemoryContentRepository(), {
    now: contentClock.now,
    newId: () => `00000000-0000-4000-8000-${String(contentSeq++).padStart(12, "0")}`,
  });
  const onboarding = new FakeOnboardingStore();
  const memory = new MemoryService(new InMemoryMemoryRepository(), { content });
  content.setOnContentApproved(async (userId, item) => {
    await memory.ingestApprovedContent(userId, item);
  });
  const auth = new FakeAuth(
    new Map([
      ["supabase-a", USER_A],
      ["supabase-b", USER_B],
      ["supabase-incomplete", USER_INCOMPLETE],
      ["supabase-member", USER_MEMBER],
      ["supabase-viewer", USER_VIEWER],
    ]),
  );
  const agentsClient = new FakeAgentsClient();
  const workflowRepository = new InMemoryWorkflowRepository();
  const workflows = new WorkflowOrchestrator(workflowRepository, onboarding, agentsClient, {
    memory,
  });
  const suggestions = new SuggestionService(
    new InMemorySuggestionRepository(),
    onboarding,
    memory,
    content,
    workflowRepository,
  );
  const analyticsRepository = new InMemoryAnalyticsRepository();
  const analytics = new AnalyticsService(analyticsRepository);
  const mcpAudits: McpAuditRecord[] = [];
  const app = createApp({
    env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error", MCP_OAUTH_ISSUER: ISSUER }),
    oauth: { service: oauth, auth },
    content: { auth, service: content },
    memory: { auth, service: memory },
    agents: { client: agentsClient, auth, onboarding },
    workflows: { orchestrator: workflows, auth },
    suggestions: { service: suggestions, auth },
    analytics: { service: analytics, auth },
    onboarding: { auth, store: onboarding },
    mcp: {
      oauth,
      content,
      onboarding,
      memory,
      workflows,
      suggestions,
      analytics,
      recordAudit: (audit) => {
        mcpAudits.push(structuredClone(audit));
        return Promise.resolve();
      },
    },
  });
  return {
    app,
    oauth,
    oauthStore,
    oauthClock,
    auth,
    content,
    memory,
    onboarding,
    workflows,
    suggestions,
    analytics,
    mcpAudits,
    analyticsRepository,
    agentsClient,
  };
}
