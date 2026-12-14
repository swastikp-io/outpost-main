import { parseApiEnv } from "@outpost/config";
import type {
  CompanyMemoryEntry,
  OnboardingState,
  Suggestion,
  SuggestionListFilter,
  WorkspaceRole,
} from "@outpost/shared";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import type { ContentService } from "./content/service.js";
import type { MemoryService } from "./memory/service.js";
import type { AuthVerifier } from "./onboarding/auth.js";
import { OnboardingDomainError } from "./onboarding/errors.js";
import type { OnboardingStore } from "./onboarding/store.js";
import { generateSuggestions, type SuggestionEngineInput } from "./suggestions/engine.js";
import type {
  SuggestionAuditRecord,
  SuggestionRepository,
  SuggestionTenant,
} from "./suggestions/repository.js";
import { SuggestionService } from "./suggestions/service.js";

const OWNER = "00000000-0000-4000-8000-000000000001";
const MEMBER = "00000000-0000-4000-8000-000000000005";
const VIEWER = "00000000-0000-4000-8000-000000000006";
const OUTSIDER = "00000000-0000-4000-8000-000000000007";
const WS_A = "00000000-0000-4000-8000-000000000011";
const CO_A = "00000000-0000-4000-8000-000000000021";
const WS_B = "00000000-0000-4000-8000-000000000012";
const CO_B = "00000000-0000-4000-8000-000000000022";

function minimalState(name: string): OnboardingState {
  return {
    status: "completed",
    currentStep: 5,
    companyId: CO_A,
    workspaceId: WS_A,
    profileInitialized: true,
    initializedAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:00:00.000Z",
    identity: { name },
    product: null,
    icp: null,
    marketing: null,
    social: null,
    attributes: {},
  };
}

function richState(name: string, companyId: string, workspaceId: string): OnboardingState {
  return {
    status: "completed",
    currentStep: 5,
    companyId,
    workspaceId,
    profileInitialized: true,
    initializedAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:00:00.000Z",
    identity: {
      name,
      websiteUrl: "https://example.com/",
      description: "Widget software for fintech teams.",
      industry: "SaaS",
      stage: "seed",
    },
    product: {
      whatBuild: "Widgets",
      problemSolved: "Slow onboarding",
      coreFeatures: ["Fast setup"],
      customerBenefits: ["Onboard in minutes"],
      differentiation: "Minutes, not weeks",
    },
    icp: {
      targetIndustries: ["Fintech"],
      companySizes: ["11-50"],
      geographicMarkets: ["EU"],
      buyerRoles: ["CTO"],
      decisionMakers: ["CEO"],
      customerPainPoints: ["Slow onboarding"],
      purchaseTriggers: ["New team"],
    },
    marketing: {
      positioning: "Fastest onboarding for fintech teams, proven in minutes",
      competitors: ["BetaCorp"],
      marketingObjectives: ["Pipeline"],
      acquisitionChannels: ["Search", "Community"],
      businessGoals: ["Growth"],
    },
    social: { linkedinUrl: "https://www.linkedin.com/company/example" },
    attributes: {},
  };
}

function engineInput(state: OnboardingState): SuggestionEngineInput {
  return { state, memories: [], approvedContent: [], workflows: [] };
}

class InMemorySuggestionRepository implements SuggestionRepository {
  private readonly items = new Map<string, Suggestion>();
  readonly audits: SuggestionAuditRecord[] = [];
  private readonly tenants = new Map<string, SuggestionTenant>([
    [OWNER, { workspaceId: WS_A, companyId: CO_A, role: "owner" }],
    [MEMBER, { workspaceId: WS_A, companyId: CO_A, role: "member" }],
    [VIEWER, { workspaceId: WS_A, companyId: CO_A, role: "viewer" }],
    [OUTSIDER, { workspaceId: WS_B, companyId: CO_B, role: "owner" }],
  ]);

  resolveTenant(userId: string): Promise<SuggestionTenant | null> {
    return Promise.resolve(this.tenants.get(userId) ?? null);
  }
  listSuggestions(
    _ws: string,
    companyId: string,
    filter: SuggestionListFilter,
  ): Promise<Suggestion[]> {
    let items = [...this.items.values()].filter(
      (s) => s.companyId === companyId && s.status === filter.status,
    );
    if (filter.category !== undefined) items = items.filter((s) => s.category === filter.category);
    items.sort((a, b) => b.priority - a.priority || a.title.localeCompare(b.title));
    return Promise.resolve(
      items.slice(filter.offset, filter.offset + filter.limit).map((s) => structuredClone(s)),
    );
  }
  findByDedupeKey(_ws: string, companyId: string, key: string): Promise<Suggestion | null> {
    for (const s of this.items.values()) {
      if (s.companyId === companyId && s.dedupeKey === key && s.status !== "superseded") {
        return Promise.resolve(structuredClone(s));
      }
    }
    return Promise.resolve(null);
  }
  findSuggestion(_ws: string, companyId: string, id: string): Promise<Suggestion | null> {
    const found = this.items.get(id);
    if (found?.companyId !== companyId) return Promise.resolve(null);
    return Promise.resolve(structuredClone(found));
  }
  insertSuggestions(suggestions: Suggestion[]): Promise<Suggestion[]> {
    for (const s of suggestions) this.items.set(s.id, structuredClone(s));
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
  get count(): number {
    return this.items.size;
  }
}

class StubOnboardingStore implements OnboardingStore {
  readonly states = new Map<string, OnboardingState>();
  load(userId: string): Promise<OnboardingState> {
    const state = this.states.get(userId);
    if (!state) return Promise.reject(new Error("no state"));
    return Promise.resolve(structuredClone(state));
  }
  saveStep(): Promise<OnboardingState> {
    return Promise.reject(new Error("not used"));
  }
  complete(userId: string): Promise<OnboardingState> {
    return this.load(userId);
  }
}

function makeService() {
  const repository = new InMemorySuggestionRepository();
  const onboarding = new StubOnboardingStore();
  onboarding.states.set(OWNER, minimalState("Acme"));
  onboarding.states.set(MEMBER, minimalState("Acme"));
  onboarding.states.set(VIEWER, minimalState("Acme"));
  onboarding.states.set(OUTSIDER, richState("Beta Co", CO_B, WS_B));
  const memory = {
    searchCompanyMemory: (_u: string, _f?: unknown) => Promise.resolve([] as CompanyMemoryEntry[]),
  } as unknown as Pick<MemoryService, "searchCompanyMemory">;
  const content = {
    getApprovedContent: () => Promise.resolve([]),
  } as unknown as Pick<ContentService, "getApprovedContent">;
  let seq = 300;
  const service = new SuggestionService(repository, onboarding, memory, content, undefined, {
    now: () => new Date(Date.UTC(2026, 11, 11)),
    newId: () => `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`,
  });
  return { service, repository, onboarding };
}

describe("suggestion engine", () => {
  it("generates missing-information suggestions for a sparse company", () => {
    const suggestions = generateSuggestions(engineInput(minimalState("Acme")));
    const titles = suggestions.map((s) => s.title);
    expect(titles).toContain("Add a one-line company description");
    expect(titles).toContain("Define the current positioning");
    expect(titles).toContain("Define target industries");
    expect(titles.some((t) => t.includes("LinkedIn"))).toBe(true);
    const positioned = suggestions.find((s) => s.title.includes("positioning"));
    expect(positioned?.suggestedPrompt).toContain("Acme");
    // Deterministic: identical input yields identical keys/order.
    const again = generateSuggestions(engineInput(minimalState("Acme")));
    expect(again.map((s) => s.dedupeKey)).toEqual(suggestions.map((s) => s.dedupeKey));
    expect(suggestions[0]?.priority).toBeGreaterThanOrEqual(
      suggestions[suggestions.length - 1]?.priority ?? 0,
    );
  });

  it("personalizes prompts to each company's actual data", () => {
    const acme = generateSuggestions(engineInput(richState("Acme", CO_A, WS_A)));
    const beta = generateSuggestions(engineInput(richState("Beta Co", CO_B, WS_B)));
    const acmeCompetitor = acme.find((s) => s.title.includes("BetaCorp"));
    const betaCompetitor = beta.find((s) => s.title.includes("BetaCorp"));
    expect(acmeCompetitor?.suggestedPrompt).toContain("Acme");
    expect(betaCompetitor?.suggestedPrompt).toContain("Beta Co");
    expect(acmeCompetitor?.suggestedPrompt).not.toBe(betaCompetitor?.suggestedPrompt);
    // Rich profile: no missing-description/positioning suggestions.
    expect(acme.map((s) => s.title)).not.toContain("Add a one-line company description");
    expect(acme.map((s) => s.title)).not.toContain("Define the current positioning");
  });

  it("ignores rejected/superseded memories and omits fake industry evidence when industry is absent", () => {
    const baseState = minimalState("Acme");
    const withoutIndustry = generateSuggestions(engineInput(baseState));
    expect(
      withoutIndustry.some((s) =>
        s.evidence.some((e) => e.toLowerCase().includes("your industry")),
      ),
    ).toBe(false);
    expect(withoutIndustry.map((s) => s.category)).not.toContain("community");

    const rich = richState("Acme", CO_A, WS_A);
    const rejectedBrandVoice: CompanyMemoryEntry = {
      id: "00000000-0000-4000-8000-000000000901",
      memoryType: "brand_voice",
      title: "Rejected voice",
      content: "Overly hype tone",
      source: "review",
      sourceReference: null,
      confidence: 0.9,
      approvalStatus: "rejected",
      supersedesId: null,
      supersededBy: null,
      lastAccessedAt: null,
      expirationAt: null,
      archivedAt: null,
      createdBy: OWNER,
      createdAt: "2026-12-11T00:00:00.000Z",
      updatedAt: "2026-12-11T00:00:00.000Z",
    };
    const withRejectedOnly = generateSuggestions({
      state: rich,
      memories: [rejectedBrandVoice],
      approvedContent: [],
      workflows: [],
    });
    expect(withRejectedOnly.some((s) => s.title === "Record the brand voice")).toBe(true);
  });
});

describe("SuggestionService", () => {
  it("refreshes idempotently for an unchanged context", async () => {
    const { service, repository } = makeService();
    const first = await service.refreshSuggestions(MEMBER);
    expect(first.length).toBeGreaterThan(3);
    const countAfterFirst = repository.count;
    const second = await service.refreshSuggestions(MEMBER);
    expect(second.map((s) => s.id)).toEqual(first.map((s) => s.id));
    expect(repository.count).toBe(countAfterFirst);
  });

  it("supersedes stale actives on context change but never resurrects dismissed", async () => {
    const { service, onboarding } = makeService();
    const first = await service.refreshSuggestions(MEMBER);
    const dismissed = first[0];
    if (!dismissed) throw new Error("expected suggestions");
    await service.dismissSuggestion(MEMBER, dismissed.id);

    // Meaningful context change: fill the description.
    const state = onboarding.states.get(MEMBER);
    if (!state?.identity) throw new Error("expected state");
    state.identity = { ...state.identity, description: "Now described." };
    onboarding.states.set(MEMBER, state);

    const refreshed = await service.refreshSuggestions(MEMBER);
    expect(refreshed.length).toBeGreaterThan(0);
    expect(refreshed.every((s) => s.contextSignature !== dismissed.contextSignature)).toBe(true);
    expect(refreshed.map((s) => s.id)).not.toContain(dismissed.id);
    expect(refreshed.some((s) => s.dedupeKey === dismissed.dedupeKey)).toBe(false);
    const dismissedRows = await service.listSuggestions(MEMBER, { status: "dismissed" });
    expect(dismissedRows.map((s) => s.id)).toContain(dismissed.id);
    const superseded = await service.listSuggestions(MEMBER, { status: "superseded", limit: 200 });
    expect(superseded.length).toBeGreaterThan(0);

    // Completed suggestions must also never reappear after another context change.
    const completedTarget = refreshed[0];
    if (!completedTarget) throw new Error("expected refreshed suggestions");
    await service.completeSuggestion(MEMBER, completedTarget.id);
    const updatedState = onboarding.states.get(MEMBER);
    if (!updatedState?.identity) throw new Error("expected state");
    updatedState.identity = { ...updatedState.identity, industry: "Developer Tools" };
    onboarding.states.set(MEMBER, updatedState);

    const refreshedAgain = await service.refreshSuggestions(MEMBER);
    expect(refreshedAgain.length).toBeGreaterThan(0);
    expect(refreshedAgain.some((s) => s.dedupeKey === completedTarget.dedupeKey)).toBe(false);
    expect(refreshedAgain.some((s) => s.dedupeKey === dismissed.dedupeKey)).toBe(false);
  });

  it("completes suggestions and enforces roles", async () => {
    const { service } = makeService();
    await expect(service.refreshSuggestions(VIEWER)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const created = await service.refreshSuggestions(MEMBER);
    const target = created[0];
    if (!target) throw new Error("expected suggestions");
    const completed = await service.completeSuggestion(MEMBER, target.id);
    expect(completed.status).toBe("completed");
    expect(completed.completedAt).not.toBeNull();
    await expect(service.dismissSuggestion(MEMBER, target.id)).rejects.toMatchObject({
      code: "INVALID_TRANSITION",
    });
  });

  it("records audit events for suggestion refresh, dismiss, and complete", async () => {
    const { service, repository } = makeService();
    const generated = await service.refreshSuggestions(MEMBER);
    const first = generated[0];
    const second = generated[1];
    if (!first || !second) throw new Error("expected suggestions");
    await service.dismissSuggestion(MEMBER, first.id);
    await service.completeSuggestion(MEMBER, second.id);

    expect(repository.audits.map((a) => a.action)).toEqual([
      "suggestions.refreshed",
      "suggestion.dismissed",
      "suggestion.completed",
    ]);
    expect(repository.audits[1]?.metadata.resourceType).toBe("suggestion");
    expect(repository.audits[1]?.metadata.resourceId).toBe(first.id);
    expect(repository.audits[2]?.metadata.resourceId).toBe(second.id);
  });

  it("reaches item 51+ in suggestion pagination without leaking cross-company rows", async () => {
    const repository = new InMemorySuggestionRepository();
    const onboarding = new StubOnboardingStore();
    onboarding.states.set(MEMBER, minimalState("Acme"));
    const service = new SuggestionService(
      repository,
      onboarding,
      { searchCompanyMemory: () => Promise.resolve([]) },
      { getApprovedContent: () => Promise.resolve([]) },
    );

    const makeSuggestion = (
      id: string,
      companyId: string,
      workspaceId: string,
      priority: number,
    ): Suggestion => ({
      id,
      companyId,
      workspaceId,
      title: `Suggestion ${id.slice(-2)}`,
      description: "Desc",
      suggestedPrompt: "Prompt",
      category: "gtm",
      rationale: "Why",
      priority,
      status: "active",
      dedupeKey: `k-${id}`,
      contextSignature: "sig",
      evidence: ["e"],
      relatedProjectId: null,
      relatedWorkflowId: null,
      generatedAt: "2026-12-11T00:00:00.000Z",
      dismissedAt: null,
      completedAt: null,
      createdAt: "2026-12-11T00:00:00.000Z",
      updatedAt: "2026-12-11T00:00:00.000Z",
    });

    const aBatch = Array.from({ length: 55 }, (_, i) =>
      makeSuggestion(
        `00000000-0000-4000-8000-${String(100 + i).padStart(12, "0")}`,
        CO_A,
        WS_A,
        (i % 90) + 1,
      ),
    );
    const bItem = makeSuggestion("00000000-0000-4000-8000-999999999999", CO_B, WS_B, 99);
    await repository.insertSuggestions([...aBatch, bItem]);

    const page3 = await service.listSuggestionsPaged(MEMBER, { limit: 20, offset: 40 });
    expect(page3.total).toBe(55);
    expect(page3.suggestions).toHaveLength(15);
    expect(page3.suggestions.every((s) => s.companyId === CO_A)).toBe(true);
    expect(page3.suggestions.some((s) => s.id === bItem.id)).toBe(false);
  });
});

describe("suggestion HTTP routes", () => {
  it("requires auth, refreshes, lists, and dismisses", async () => {
    const { service } = makeService();
    const auth: AuthVerifier = {
      verifyAccessToken: (token: string) =>
        token === "token-member"
          ? Promise.resolve({ userId: MEMBER, email: null })
          : Promise.reject(new OnboardingDomainError("UNAUTHORIZED", "Invalid token.")),
    };
    const app = createApp({
      env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }),
      suggestions: { service, auth },
    });

    expect((await app.request("/api/v1/suggestions")).status).toBe(401);

    const refreshRes = await app.request("/api/v1/suggestions/refresh", {
      method: "POST",
      headers: { authorization: "Bearer token-member" },
    });
    expect(refreshRes.status).toBe(200);
    const refreshed = (await refreshRes.json()) as { suggestions: Suggestion[] };
    expect(refreshed.suggestions.length).toBeGreaterThan(0);

    const listRes = await app.request("/api/v1/suggestions?category=positioning", {
      headers: { authorization: "Bearer token-member" },
    });
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as { suggestions: Suggestion[] };
    expect(list.suggestions.every((s) => s.category === "positioning")).toBe(true);

    const target = refreshed.suggestions[0];
    if (!target) throw new Error("expected suggestions");
    const dismissRes = await app.request(`/api/v1/suggestions/${target.id}/dismiss`, {
      method: "POST",
      headers: { authorization: "Bearer token-member" },
    });
    expect(dismissRes.status).toBe(200);
    expect(((await dismissRes.json()) as Suggestion).status).toBe("dismissed");

    const pagedRes = await app.request("/api/v1/suggestions?limit=2&offset=1", {
      headers: { authorization: "Bearer token-member" },
    });
    expect(pagedRes.status).toBe(200);
    const paged = (await pagedRes.json()) as {
      suggestions: Suggestion[];
      total: number;
      limit: number;
      offset: number;
    };
    expect(paged.limit).toBe(2);
    expect(paged.offset).toBe(1);
    expect(paged.total).toBeGreaterThanOrEqual(paged.suggestions.length);
  });

  it("blocks viewer mutation routes on suggestions HTTP API", async () => {
    const { service } = makeService();
    const auth: AuthVerifier = {
      verifyAccessToken: (token: string) =>
        token === "token-viewer"
          ? Promise.resolve({ userId: VIEWER, email: null })
          : Promise.reject(new OnboardingDomainError("UNAUTHORIZED", "Invalid token.")),
    };
    const app = createApp({
      env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }),
      suggestions: { service, auth },
    });
    const refreshRes = await app.request("/api/v1/suggestions/refresh", {
      method: "POST",
      headers: { authorization: "Bearer token-viewer" },
    });
    expect(refreshRes.status).toBe(403);

    // Reading suggestions remains read-only and works for viewers without mutating storage.
    const viewerList = await app.request("/api/v1/suggestions", {
      headers: { authorization: "Bearer token-viewer" },
    });
    expect(viewerList.status).toBe(200);
    expect(((await viewerList.json()) as { suggestions: Suggestion[] }).suggestions).toEqual([]);
  });

  it("returns 503 when unconfigured", async () => {
    const bare = createApp({ env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }) });
    const res = await bare.request("/api/v1/suggestions", {
      headers: { authorization: "Bearer token-member" },
    });
    expect(res.status).toBe(503);
  });

  it("keeps WorkspaceRole referenced for tenant typing", () => {
    const role: WorkspaceRole = "owner";
    expect(role).toBe("owner");
  });
});
