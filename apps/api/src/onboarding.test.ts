import { parseApiEnv } from "@outpost/config";
import {
  collectOnboardingCompletionIssues,
  isOnboardingStepComplete,
  type OnboardingState,
  type OnboardingStepId,
  type WorkspaceRole,
  type WorkspaceSettings,
} from "@outpost/shared";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import type { AuthVerifier, AuthenticatedUser } from "./onboarding/auth.js";
import { OnboardingDomainError } from "./onboarding/errors.js";
import {
  mergeSection,
  nextCurrentStep,
  type OnboardingStore,
  type SaveOnboardingStepOptions,
} from "./onboarding/store.js";

/**
 * In-memory OnboardingStore used only by tests. It mirrors the production
 * Supabase store's contract: state is derived per authenticated user, a
 * workspace is never taken from the client, step 1 creates the company,
 * later steps require it, and completion is gated on full validation.
 */
class InMemoryOnboardingStore implements OnboardingStore {
  private readonly byUser = new Map<string, { state: OnboardingState; seq: number }>();
  private readonly roles = new Map<string, WorkspaceRole>([
    ["00000000-0000-4000-8000-000000000101", "owner"],
    ["00000000-0000-4000-8000-000000000102", "owner"],
    ["00000000-0000-4000-8000-000000000103", "member"],
    ["00000000-0000-4000-8000-000000000104", "viewer"],
  ]);
  private workspaceNames = new Map<string, string>();
  companyCount = 0;

  private workspaceIdFor(userId: string): string {
    return userId === "00000000-0000-4000-8000-000000000102"
      ? "00000000-0000-4000-8000-000000000002"
      : "00000000-0000-4000-8000-000000000001";
  }

  private record(userId: string) {
    let entry = this.byUser.get(userId);
    if (!entry) {
      const workspaceId = this.workspaceIdFor(userId);
      entry = {
        seq: 0,
        state: {
          status: "not_started",
          currentStep: 1,
          companyId: null,
          workspaceId,
          workspaceName: this.workspaceNames.get(workspaceId) ?? "Default Workspace",
          workspaceRole: this.roles.get(userId) ?? "owner",
          profileInitialized: false,
          initializedAt: null,
          updatedAt: null,
          identity: null,
          product: null,
          icp: null,
          marketing: null,
          social: null,
          attributes: {},
        },
      };
      this.byUser.set(userId, entry);
    }
    entry.state.workspaceRole = this.roles.get(userId) ?? "owner";
    const resolvedWs = entry.state.workspaceId ?? this.workspaceIdFor(userId);
    entry.state.workspaceName = this.workspaceNames.get(resolvedWs) ?? "Default Workspace";
    return entry;
  }

  load(userId: string): Promise<OnboardingState> {
    return Promise.resolve(structuredClone(this.record(userId).state));
  }

  saveStep(
    userId: string,
    step: OnboardingStepId,
    data: Record<string, unknown>,
    presentKeys: readonly string[],
    options?: SaveOnboardingStepOptions,
  ): Promise<OnboardingState> {
    if (this.roles.get(userId) === "viewer") {
      throw new OnboardingDomainError("FORBIDDEN", "Viewers cannot modify onboarding settings.");
    }
    const entry = this.record(userId);
    const state = entry.state;
    if (
      state.companyId &&
      options?.expectedUpdatedAt &&
      state.updatedAt &&
      state.updatedAt !== options.expectedUpdatedAt
    ) {
      throw new OnboardingDomainError(
        "CONFLICT",
        "Onboarding state was updated concurrently. Reload and retry.",
      );
    }
    if (step === 1) {
      const merged = mergeSection(state.identity ?? null, data, presentKeys);
      if (!state.companyId) {
        entry.seq += 1;
        this.companyCount += 1;
        state.companyId = `00000000-0000-4000-8000-${String(entry.seq).padStart(12, "0")}`;
      }
      state.identity = merged as OnboardingState["identity"];
    } else {
      if (!state.companyId) {
        throw new OnboardingDomainError(
          "COMPANY_NOT_FOUND",
          "Save your company identity (step 1) before completing later steps.",
        );
      }
      const keys: Record<
        Exclude<OnboardingStepId, 1>,
        "product" | "icp" | "marketing" | "social"
      > = { 2: "social", 3: "product", 4: "icp", 5: "marketing" };
      const sectionKey = keys[step];
      const merged = mergeSection(state[sectionKey] ?? null, data, presentKeys);
      const writable = state as unknown as Record<string, unknown>;
      writable[sectionKey] = Object.keys(merged).length > 0 ? merged : null;
    }
    const keys: Record<Exclude<OnboardingStepId, 1>, "product" | "icp" | "marketing" | "social"> = {
      2: "social",
      3: "product",
      4: "icp",
      5: "marketing",
    };
    const section = step === 1 ? state.identity : state[keys[step]];
    state.currentStep = nextCurrentStep(
      state.currentStep,
      step,
      isOnboardingStepComplete(step, section),
    );
    if (state.status !== "completed") state.status = "in_progress";
    state.updatedAt = new Date().toISOString();
    return Promise.resolve(structuredClone(state));
  }

  complete(userId: string): Promise<OnboardingState> {
    if (this.roles.get(userId) === "viewer") {
      throw new OnboardingDomainError("FORBIDDEN", "Viewers cannot complete onboarding.");
    }
    const entry = this.record(userId);
    const state = entry.state;
    if (!state.companyId) {
      throw new OnboardingDomainError("COMPANY_NOT_FOUND", "No company exists yet.");
    }
    const issues = collectOnboardingCompletionIssues(state);
    if (issues.length > 0) {
      throw new OnboardingDomainError("ONBOARDING_INCOMPLETE", "Incomplete.", issues);
    }
    state.status = "completed";
    state.profileInitialized = true;
    state.initializedAt ??= new Date().toISOString();
    state.currentStep = 5;
    return Promise.resolve(structuredClone(state));
  }

  getWorkspaceSettings(userId: string): Promise<WorkspaceSettings> {
    const entry = this.record(userId);
    const workspaceId = entry.state.workspaceId ?? this.workspaceIdFor(userId);
    const role = this.roles.get(userId) ?? "owner";
    const members = [...this.roles.entries()]
      .filter(([memberId]) => this.workspaceIdFor(memberId) === workspaceId)
      .map(([memberId, memberRole]) => ({
        userId: memberId,
        role: memberRole,
        createdAt: "2026-12-11T00:00:00.000Z",
      }));
    return Promise.resolve({
      workspaceId,
      workspaceName: this.workspaceNames.get(workspaceId) ?? "Default Workspace",
      role,
      members,
    });
  }

  updateWorkspaceName(userId: string, workspaceName: string): Promise<WorkspaceSettings> {
    const role = this.roles.get(userId);
    if (role !== "owner" && role !== "admin") {
      throw new OnboardingDomainError(
        "FORBIDDEN",
        "Only workspace owners and admins can rename the workspace.",
      );
    }
    const workspaceId = this.workspaceIdFor(userId);
    this.workspaceNames.set(workspaceId, workspaceName.trim());
    return this.getWorkspaceSettings(userId);
  }
}

class FakeAuth implements AuthVerifier {
  constructor(private readonly tokens: Map<string, AuthenticatedUser>) {}
  verifyAccessToken(token: string): Promise<AuthenticatedUser> {
    const user = this.tokens.get(token);
    if (!user) {
      return Promise.reject(
        new OnboardingDomainError("UNAUTHORIZED", "Invalid or expired access token."),
      );
    }
    return Promise.resolve(user);
  }
}

const USER_A = { userId: "00000000-0000-4000-8000-000000000101", email: "a@example.com" };
const USER_B = { userId: "00000000-0000-4000-8000-000000000102", email: "b@example.com" };
const USER_MEMBER = { userId: "00000000-0000-4000-8000-000000000103", email: "m@example.com" };
const USER_VIEWER = { userId: "00000000-0000-4000-8000-000000000104", email: "v@example.com" };

function makeApp() {
  const store = new InMemoryOnboardingStore();
  const auth = new FakeAuth(
    new Map([
      ["token-a", USER_A],
      ["token-b", USER_B],
      ["token-member", USER_MEMBER],
      ["token-viewer", USER_VIEWER],
    ]),
  );
  const app = createApp({
    env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }),
    onboarding: { store, auth },
  });
  return { app, store };
}

function putStep(
  app: ReturnType<typeof makeApp>["app"],
  token: string,
  step: number,
  body: unknown,
) {
  return app.request(`/api/v1/onboarding/steps/${String(step)}`, {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const FULL_PROFILE_STEPS: [number, Record<string, unknown>][] = [
  [
    1,
    {
      name: "Acme",
      websiteUrl: "acme.com",
      industry: "SaaS",
      stage: "seed",
      description: "Widgets",
    },
  ],
  [2, { linkedinUrl: "https://www.linkedin.com/company/acme" }],
  [3, { whatBuild: "Widgets", problemSolved: "Slow widgets" }],
  [
    4,
    {
      targetIndustries: ["Fintech"],
      buyerRoles: ["CTO"],
      customerPainPoints: ["Slow onboarding"],
    },
  ],
  [5, { positioning: "Fast widgets", marketingObjectives: ["Pipeline"] }],
];

describe("company onboarding API", () => {
  it("returns 401 without a token and 401 for an unknown token", async () => {
    const { app } = makeApp();
    expect((await app.request("/api/v1/onboarding")).status).toBe(401);
    expect(
      (await app.request("/api/v1/onboarding", { headers: { authorization: "Bearer nope" } }))
        .status,
    ).toBe(401);
  });

  it("returns 503 when Supabase-backed deps are not configured", async () => {
    const app = createApp({ env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }) });
    const res = await app.request("/api/v1/onboarding", {
      headers: { authorization: "Bearer token-a" },
    });
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("SUPABASE_NOT_CONFIGURED");
  });

  it("supports the full new-user flow and marks the profile initialized", async () => {
    const { app, store } = makeApp();
    const initial = (await (
      await app.request("/api/v1/onboarding", { headers: { authorization: "Bearer token-a" } })
    ).json()) as OnboardingState;
    expect(initial.status).toBe("not_started");
    expect(initial.companyId).toBeNull();

    for (const [step, body] of FULL_PROFILE_STEPS) {
      const res = await putStep(app, "token-a", step, body);
      expect(res.status, `step ${String(step)}`).toBe(200);
    }
    expect(store.companyCount).toBe(1);

    const completeRes = await app.request("/api/v1/onboarding/complete", {
      method: "POST",
      headers: { authorization: "Bearer token-a" },
    });
    expect(completeRes.status).toBe(200);
    const completed = (await completeRes.json()) as OnboardingState;
    expect(completed.status).toBe("completed");
    expect(completed.profileInitialized).toBe(true);
    expect(completed.initializedAt).not.toBeNull();
    expect(completed.identity?.name).toBe("Acme");
    expect(completed.identity?.websiteUrl).toBe("https://acme.com/");

    // Company context is immediately retrievable through the backend.
    const companyRes = await app.request("/api/v1/company", {
      headers: { authorization: "Bearer token-a" },
    });
    expect(companyRes.status).toBe(200);
    const company = (await companyRes.json()) as OnboardingState;
    expect(company.companyId).toBe(completed.companyId);
    expect(company.product?.whatBuild).toBe("Widgets");
  });

  it("persists partial progress and resumes it on the next load", async () => {
    const { app } = makeApp();
    await putStep(app, "token-a", 1, { name: "Acme", websiteUrl: "https://acme.com" });
    await putStep(app, "token-a", 3, { whatBuild: "Widgets" });

    const resumed = (await (
      await app.request("/api/v1/onboarding", { headers: { authorization: "Bearer token-a" } })
    ).json()) as OnboardingState;
    expect(resumed.status).toBe("in_progress");
    expect(resumed.identity?.name).toBe("Acme");
    expect(resumed.product?.whatBuild).toBe("Widgets");
    expect(resumed.currentStep).toBeGreaterThanOrEqual(2);
  });

  it("repeated step-1 saves update the same company instead of duplicating it", async () => {
    const { app, store } = makeApp();
    await putStep(app, "token-a", 1, { name: "Acme" });
    const second = await putStep(app, "token-a", 1, { name: "Acme", industry: "SaaS" });
    expect(second.status).toBe(200);
    expect(store.companyCount).toBe(1);
    const state = (await second.json()) as OnboardingState;
    expect(state.identity?.industry).toBe("SaaS");
  });

  it("rejects invalid URLs and oversized or malformed payloads with field issues", async () => {
    const { app } = makeApp();
    const badUrl = await putStep(app, "token-a", 1, {
      name: "Acme",
      websiteUrl: "not a url",
    });
    expect(badUrl.status).toBe(400);
    const badUrlBody = (await badUrl.json()) as {
      error: { code: string; details: { issues: { path: string }[] } };
    };
    expect(badUrlBody.error.code).toBe("VALIDATION_FAILED");
    expect(badUrlBody.error.details.issues.some((i) => i.path === "websiteUrl")).toBe(true);

    const badStep = await putStep(app, "token-a", 9, { name: "Acme" });
    expect(badStep.status).toBe(400);

    const notJson = await app.request("/api/v1/onboarding/steps/1", {
      method: "PUT",
      headers: { authorization: "Bearer token-a", "content-type": "application/json" },
      body: "{nope",
    });
    expect(notJson.status).toBe(400);
  });

  it("rejects later steps before step 1 creates a company", async () => {
    const { app } = makeApp();
    const res = await putStep(app, "token-a", 3, { whatBuild: "Widgets" });
    expect(res.status).toBe(409);
  });

  it("blocks completion while required fields are missing, then succeeds", async () => {
    const { app } = makeApp();
    await putStep(app, "token-a", 1, { name: "Acme" });
    const early = await app.request("/api/v1/onboarding/complete", {
      method: "POST",
      headers: { authorization: "Bearer token-a" },
    });
    expect(early.status).toBe(422);
    const earlyBody = (await early.json()) as {
      error: { code: string; details: { issues: { step: number; field: string }[] } };
    };
    expect(earlyBody.error.code).toBe("ONBOARDING_INCOMPLETE");
    expect(earlyBody.error.details.issues.length).toBeGreaterThan(0);

    for (const [step, body] of FULL_PROFILE_STEPS.slice(1)) {
      await putStep(app, "token-a", step, body);
    }
    await putStep(app, "token-a", 1, {
      name: "Acme",
      websiteUrl: "https://acme.com",
      industry: "SaaS",
      stage: "seed",
    });
    const done = await app.request("/api/v1/onboarding/complete", {
      method: "POST",
      headers: { authorization: "Bearer token-a" },
    });
    expect(done.status).toBe(200);
  });

  it("enforces cross-user isolation", async () => {
    const { app } = makeApp();
    await putStep(app, "token-a", 1, { name: "Acme", websiteUrl: "https://acme.com" });

    const bView = (await (
      await app.request("/api/v1/onboarding", { headers: { authorization: "Bearer token-b" } })
    ).json()) as OnboardingState;
    expect(bView.companyId).toBeNull();
    expect(bView.identity).toBeNull();

    // B cannot see A's company via the company endpoint either.
    const bCompany = await app.request("/api/v1/company", {
      headers: { authorization: "Bearer token-b" },
    });
    expect(bCompany.status).toBe(404);

    // B saving its own step 1 does not mutate A's profile.
    await putStep(app, "token-b", 1, { name: "Beta" });
    const aView = (await (
      await app.request("/api/v1/onboarding", { headers: { authorization: "Bearer token-a" } })
    ).json()) as OnboardingState;
    expect(aView.identity?.name).toBe("Acme");

    // B completing (blocked, incomplete) must not complete A.
    const bComplete = await app.request("/api/v1/onboarding/complete", {
      method: "POST",
      headers: { authorization: "Bearer token-b" },
    });
    expect(bComplete.status).toBe(422);
    const aAfter = (await (
      await app.request("/api/v1/onboarding", { headers: { authorization: "Bearer token-a" } })
    ).json()) as OnboardingState;
    expect(aAfter.status).not.toBe("completed");
  });

  it("exposes workspace settings and enforces owner/admin vs member/viewer permissions", async () => {
    const { app } = makeApp();
    const stateRes = await app.request("/api/v1/onboarding", {
      headers: { authorization: "Bearer token-member" },
    });
    expect(stateRes.status).toBe(200);
    expect(((await stateRes.json()) as OnboardingState).workspaceRole).toBe("member");

    const viewerSave = await putStep(app, "token-viewer", 1, { name: "Nope" });
    expect(viewerSave.status).toBe(403);
    const viewerComplete = await app.request("/api/v1/onboarding/complete", {
      method: "POST",
      headers: { authorization: "Bearer token-viewer" },
    });
    expect(viewerComplete.status).toBe(403);

    const getWs = await app.request("/api/v1/workspace", {
      headers: { authorization: "Bearer token-member" },
    });
    expect(getWs.status).toBe(200);
    const ws = (await getWs.json()) as WorkspaceSettings;
    expect(ws.role).toBe("member");
    expect(ws.members.length).toBeGreaterThanOrEqual(2);

    const memberRename = await app.request("/api/v1/workspace", {
      method: "PATCH",
      headers: { authorization: "Bearer token-member", "content-type": "application/json" },
      body: JSON.stringify({ workspaceName: "Hijacked" }),
    });
    expect(memberRename.status).toBe(403);

    const ownerRename = await app.request("/api/v1/workspace", {
      method: "PATCH",
      headers: { authorization: "Bearer token-a", "content-type": "application/json" },
      body: JSON.stringify({ workspaceName: "Acme Growth Studio" }),
    });
    expect(ownerRename.status).toBe(200);
    const renamed = (await ownerRename.json()) as WorkspaceSettings;
    expect(renamed.workspaceName).toBe("Acme Growth Studio");
  });

  it("validates x-expected-updated-at header and rejects stale concurrent writes with 409", async () => {
    const { app } = makeApp();
    const firstRes = await putStep(app, "token-a", 1, { name: "Acme", websiteUrl: "acme.com" });
    expect(firstRes.status).toBe(200);
    const firstState = (await firstRes.json()) as OnboardingState;

    const badHeader = await app.request("/api/v1/onboarding/steps/3", {
      method: "PUT",
      headers: {
        authorization: "Bearer token-a",
        "content-type": "application/json",
        "x-expected-updated-at": "not-a-timestamp",
      },
      body: JSON.stringify({ whatBuild: "Widgets" }),
    });
    expect(badHeader.status).toBe(400);

    const staleHeader = await app.request("/api/v1/onboarding/steps/3", {
      method: "PUT",
      headers: {
        authorization: "Bearer token-a",
        "content-type": "application/json",
        "x-expected-updated-at": new Date(
          Date.parse(firstState.updatedAt ?? "2026-12-11T00:00:00.000Z") - 10_000,
        ).toISOString(),
      },
      body: JSON.stringify({ whatBuild: "Widgets" }),
    });
    expect(staleHeader.status).toBe(409);
    expect(((await staleHeader.json()) as { error: { code: string } }).error.code).toBe("CONFLICT");
  });
});
