import { parseApiEnv } from "@outpost/config";
import type {
  AgentSpecialistDescriptor,
  SpecialistExecutionRequest,
  SpecialistExecutionResult,
  SpecialistId,
  WorkflowAuditLog,
  WorkflowDefinitionSummary,
  WorkflowRun,
} from "@outpost/shared";
import { describe, expect, it } from "vitest";
import {
  AgentsClientError,
  type AgentsClientLike,
  type AgentsRequestOptions,
} from "./agents/client.js";
import { createApp } from "./app.js";
import type { MemoryService } from "./memory/service.js";
import {
  CO_A,
  CO_B,
  FakeAuth,
  FakeOnboardingStore,
  InMemoryWorkflowRepository,
  USER_A,
  USER_B,
  WS_A,
} from "./testing/fakes.js";
import { WorkflowOrchestrator, computeBackoffDelayMs } from "./workflows/orchestrator.js";
import type { WorkflowTenant } from "./workflows/repository.js";

const MEMBER = "00000000-0000-4000-8000-000000000005";
const VIEWER = "00000000-0000-4000-8000-000000000006";

class TestWorkflowRepository extends InMemoryWorkflowRepository {
  override resolveTenant(userId: string): Promise<WorkflowTenant | null> {
    if (userId === MEMBER) {
      return Promise.resolve({ workspaceId: WS_A, companyId: CO_A, role: "member" });
    }
    if (userId === VIEWER) {
      return Promise.resolve({ workspaceId: WS_A, companyId: CO_A, role: "viewer" });
    }
    return super.resolveTenant(userId);
  }
}

class ScriptedAgentsClient implements AgentsClientLike {
  readonly calls: { specialistId: string; taskType: string; signal?: AbortSignal | undefined }[] =
    [];
  readonly failures = new Map<string, number>();
  readonly thrownErrors = new Map<string, Error[]>();
  readonly scriptedLimitations = new Map<string, string[]>();
  readonly holds = new Set<string>();
  active = 0;
  maxConcurrent = 0;
  private barrierArrived = 0;
  private barrierRelease: (() => void) | null = null;
  private readonly barrierPromise: Promise<void>;

  constructor(private readonly barrierTaskTypes: string[] = []) {
    this.barrierPromise = new Promise<void>((resolve) => {
      this.barrierRelease = resolve;
    });
  }

  releaseHolds(): void {
    this.barrierRelease?.();
  }

  listSpecialists(): Promise<AgentSpecialistDescriptor[]> {
    return Promise.resolve([]);
  }

  async execute(
    specialistId: SpecialistId,
    request: SpecialistExecutionRequest,
    options?: AgentsRequestOptions,
  ): Promise<SpecialistExecutionResult> {
    this.calls.push({
      specialistId,
      taskType: request.taskType,
      signal: options?.signal,
    });
    this.active += 1;
    this.maxConcurrent = Math.max(this.maxConcurrent, this.active);
    try {
      if (this.barrierTaskTypes.includes(request.taskType)) {
        this.barrierArrived += 1;
        if (this.barrierArrived >= this.barrierTaskTypes.length) this.barrierRelease?.();
        await this.barrierPromise;
      }
      if (this.holds.has(request.taskType)) {
        await new Promise<void>((resolve, reject) => {
          if (options?.signal?.aborted) {
            reject(new AgentsClientError(0, "Agents request aborted.", "ABORTED"));
            return;
          }
          const onAbort = () => {
            reject(new AgentsClientError(0, "Agents request aborted.", "ABORTED"));
          };
          options?.signal?.addEventListener("abort", onAbort, { once: true });
          void this.barrierPromise.then(() => {
            options?.signal?.removeEventListener("abort", onAbort);
            resolve();
          });
        });
      }
      const nextThrown = this.thrownErrors.get(request.taskType)?.shift();
      if (nextThrown) {
        throw nextThrown;
      }
      const fixedLimitations = this.scriptedLimitations.get(request.taskType);
      if (fixedLimitations) {
        return {
          executionStatus: "failed",
          specialistName: specialistId,
          taskId: request.taskId,
          structuredOutput: {},
          evidenceSources: [],
          assumptions: [],
          limitations: fixedLimitations,
          recommendations: [],
          executionMetrics: { duration_ms: 1 },
        };
      }
      const remaining = this.failures.get(request.taskType) ?? 0;
      if (remaining > 0) {
        this.failures.set(request.taskType, remaining - 1);
        return {
          executionStatus: "failed",
          specialistName: specialistId,
          taskId: request.taskId,
          structuredOutput: {},
          evidenceSources: [],
          assumptions: [],
          limitations: ["Scripted failure."],
          recommendations: [],
          executionMetrics: { duration_ms: 1 },
        };
      }
      return {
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
      };
    } finally {
      this.active -= 1;
    }
  }
}

function makeOrchestrator(agents: ScriptedAgentsClient, repository = new TestWorkflowRepository()) {
  let tick = 0;
  let seq = 900;
  const memoryStub = {
    getRelevantBrandContext: () => Promise.resolve([]),
    searchCompanyMemory: () => Promise.resolve([]),
  } as unknown as Pick<MemoryService, "getRelevantBrandContext" | "searchCompanyMemory">;
  const orchestrator = new WorkflowOrchestrator(repository, new FakeOnboardingStore(), agents, {
    memory: memoryStub,
    now: () => new Date(Date.UTC(2026, 11, 11, 0, 0, tick++)),
    newId: () => `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`,
  });
  return { orchestrator, repository };
}

async function waitForStatus(
  orchestrator: WorkflowOrchestrator,
  userId: string,
  runId: string,
  predicate: (status: string) => boolean,
): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const snapshot = await orchestrator.getStatus(userId, runId);
    if (predicate(snapshot.run.status)) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for workflow status.");
}

describe("WorkflowOrchestrator", () => {
  it("executes company_positioning in dependency order", async () => {
    const agents = new ScriptedAgentsClient();
    const { orchestrator } = makeOrchestrator(agents);
    const created = await orchestrator.createWorkflow(USER_A, {
      workflowType: "company_positioning",
      start: false,
    });
    expect(created.run.status).toBe("planned");
    const done = await orchestrator.executeToCompletion(USER_A, created.run.id);
    expect(done.run.status).toBe("completed");
    expect(agents.calls.map((c) => c.taskType)).toEqual([
      "opportunity_report",
      "competitive_matrix",
      "positioning_analysis",
      "feature_translation",
    ]);
    expect(done.tasks.every((task) => task.status === "succeeded")).toBe(true);
  });

  it("runs independent steps in parallel (market opportunity)", async () => {
    const agents = new ScriptedAgentsClient(["icp_analysis", "ai_capability_mapping"]);
    const { orchestrator } = makeOrchestrator(agents);
    const created = await orchestrator.createWorkflow(USER_A, {
      workflowType: "market_opportunity_analysis",
      start: false,
    });
    const done = await orchestrator.executeToCompletion(USER_A, created.run.id);
    expect(done.run.status).toBe("completed");
    expect(agents.maxConcurrent).toBeGreaterThanOrEqual(2);
    const synthesis = done.tasks.find((task) => task.stepKey === "synthesis");
    expect(synthesis?.status).toBe("succeeded");
    expect(synthesis?.output?.structuredOutput).toHaveProperty("sections");
  });

  it("retries a flaky specialist and then succeeds", async () => {
    const agents = new ScriptedAgentsClient();
    agents.failures.set("icp_analysis", 1);
    const { orchestrator } = makeOrchestrator(agents);
    const created = await orchestrator.createWorkflow(USER_A, {
      workflowType: "market_opportunity_analysis",
      start: false,
      maxAttemptsPerTask: 2,
    });
    const done = await orchestrator.executeToCompletion(USER_A, created.run.id);
    expect(done.run.status).toBe("completed");
    const market = done.tasks.find((task) => task.stepKey === "market");
    expect(market?.attempts).toBe(2);
    expect(market?.status).toBe("succeeded");
  });

  it("fails the run and skips dependents after retries are exhausted", async () => {
    const agents = new ScriptedAgentsClient();
    agents.failures.set("icp_analysis", 99);
    const { orchestrator } = makeOrchestrator(agents);
    const created = await orchestrator.createWorkflow(USER_A, {
      workflowType: "market_opportunity_analysis",
      start: false,
      maxAttemptsPerTask: 2,
    });
    const done = await orchestrator.executeToCompletion(USER_A, created.run.id);
    expect(done.run.status).toBe("failed");
    const byKey = new Map(done.tasks.map((task) => [task.stepKey, task.status]));
    expect(byKey.get("market")).toBe("failed");
    expect(byKey.get("positioning")).toBe("skipped");
    expect(byKey.get("synthesis")).toBe("skipped");
  });

  it("times out hanging tasks", async () => {
    const agents = new ScriptedAgentsClient();
    agents.holds.add("icp_analysis");
    const repository = new TestWorkflowRepository();
    let seq = 950;
    const orchestrator = new WorkflowOrchestrator(repository, new FakeOnboardingStore(), agents, {
      taskTimeoutMs: 25,
      now: () => new Date(),
      newId: () => `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`,
    });
    const created = await orchestrator.createWorkflow(USER_A, {
      workflowType: "market_opportunity_analysis",
      start: false,
      maxAttemptsPerTask: 1,
    });
    const done = await orchestrator.executeToCompletion(USER_A, created.run.id);
    expect(done.run.status).toBe("failed");
    const market = done.tasks.find((task) => task.stepKey === "market");
    expect(market?.errorMessage).toContain("timed out");
    agents.releaseHolds();
  });

  it("pauses and resumes a background run", async () => {
    const agents = new ScriptedAgentsClient();
    const { orchestrator } = makeOrchestrator(agents);
    const created = await orchestrator.createWorkflow(USER_A, {
      workflowType: "company_positioning",
      start: false,
    });
    await orchestrator.pauseWorkflow(USER_A, created.run.id);
    expect((await orchestrator.getStatus(USER_A, created.run.id)).run.status).toBe("paused");
    await orchestrator.resumeWorkflow(USER_A, created.run.id);
    await waitForStatus(orchestrator, USER_A, created.run.id, (s) => s === "completed");
    expect(agents.calls.length).toBe(4);
  });

  it("cancels a running workflow without starting dependent steps", async () => {
    const agents = new ScriptedAgentsClient();
    agents.holds.add("opportunity_report");
    const { orchestrator } = makeOrchestrator(agents);
    const created = await orchestrator.createWorkflow(USER_A, {
      workflowType: "company_positioning",
      start: true,
    });
    await waitForStatus(orchestrator, USER_A, created.run.id, () => agents.calls.length > 0).catch(
      () => undefined,
    );
    await orchestrator.cancelWorkflow(USER_A, created.run.id);
    agents.releaseHolds();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const snapshot = await orchestrator.getStatus(USER_A, created.run.id);
    expect(snapshot.run.status).toBe("cancelled");
    expect(agents.calls.map((c) => c.taskType)).toEqual(["opportunity_report"]);
    const dependents = snapshot.tasks.filter((task) => task.stepKey !== "market");
    expect(dependents.every((task) => task.status === "cancelled")).toBe(true);
  });

  it("stops at the content_strategy approval checkpoint until approved", async () => {
    const agents = new ScriptedAgentsClient();
    const { orchestrator } = makeOrchestrator(agents);
    const created = await orchestrator.createWorkflow(USER_A, {
      workflowType: "content_strategy",
      start: false,
      input: { topic: "onboarding" },
    });
    const paused = await orchestrator.executeToCompletion(USER_A, created.run.id);
    expect(paused.run.status).toBe("awaiting_approval");
    const gate = paused.tasks.find((task) => task.stepKey === "human_review");
    expect(gate?.status).toBe("awaiting_approval");

    await expect(orchestrator.resumeWorkflow(USER_A, created.run.id)).rejects.toMatchObject({
      code: "INVALID_TRANSITION",
    });

    await orchestrator.resumeWorkflow(USER_A, created.run.id, {
      approved: true,
      note: "looks good",
    });
    const done = await orchestrator.executeToCompletion(USER_A, created.run.id);
    expect(done.run.status).toBe("completed");
    const doneGate = done.tasks.find((task) => task.stepKey === "human_review");
    expect(doneGate?.status).toBe("succeeded");
    expect(doneGate?.output?.structuredOutput).toMatchObject({
      approved: true,
      approvedBy: USER_A,
    });

    const rejecting = makeOrchestrator(new ScriptedAgentsClient());
    const rejectedRun = await rejecting.orchestrator.createWorkflow(USER_A, {
      workflowType: "content_strategy",
      start: false,
    });
    await rejecting.orchestrator.executeToCompletion(USER_A, rejectedRun.run.id);
    const cancelled = await rejecting.orchestrator.resumeWorkflow(USER_A, rejectedRun.run.id, {
      approved: false,
      note: "not now",
    });
    expect(cancelled.run.status).toBe("cancelled");
  });

  it("dedupes duplicate submissions by idempotency key", async () => {
    const agents = new ScriptedAgentsClient();
    const { orchestrator, repository } = makeOrchestrator(agents);
    const first = await orchestrator.createWorkflow(USER_A, {
      workflowType: "company_positioning",
      start: false,
      idempotencyKey: "req-123",
    });
    const second = await orchestrator.createWorkflow(USER_A, {
      workflowType: "company_positioning",
      start: false,
      idempotencyKey: "req-123",
    });
    expect(second.run.id).toBe(first.run.id);
    expect(repository.runCount).toBe(1);
  });

  it("enforces cross-company isolation and viewer read-only", async () => {
    const agents = new ScriptedAgentsClient();
    const { orchestrator } = makeOrchestrator(agents);
    const created = await orchestrator.createWorkflow(USER_A, {
      workflowType: "company_positioning",
      start: false,
    });
    await expect(orchestrator.getStatus(USER_B, created.run.id)).rejects.toMatchObject({
      code: "WORKFLOW_NOT_FOUND",
    });
    const createdByB = await orchestrator.createWorkflow(USER_B, {
      workflowType: "company_positioning",
      start: false,
    });
    expect(createdByB.run.companyId).toBe(CO_B);
    await expect(
      orchestrator.createWorkflow(VIEWER, { workflowType: "company_positioning", start: false }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await orchestrator.getStatus(VIEWER, created.run.id)).run.id).toBe(created.run.id);
  });

  it("persists runs across orchestrator instances", async () => {
    const agents = new ScriptedAgentsClient();
    const repository = new TestWorkflowRepository();
    const { orchestrator } = makeOrchestrator(agents, repository);
    const created = await orchestrator.createWorkflow(USER_A, {
      workflowType: "company_positioning",
      start: false,
    });
    await orchestrator.executeToCompletion(USER_A, created.run.id);

    const restarted = makeOrchestrator(new ScriptedAgentsClient(), repository);
    const snapshot = await restarted.orchestrator.getStatus(USER_A, created.run.id);
    expect(snapshot.run.status).toBe("completed");
    expect(snapshot.tasks).toHaveLength(4);
  });
});

describe("workflow HTTP routes", () => {
  it("creates, resumes, and reads workflows with auth boundaries", async () => {
    const agents = new ScriptedAgentsClient();
    const repository = new TestWorkflowRepository();
    let seq = 990;
    const orchestrator = new WorkflowOrchestrator(repository, new FakeOnboardingStore(), agents, {
      now: () => new Date(),
      newId: () => `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`,
    });
    const auth = new FakeAuth(
      new Map([
        ["supabase-a", USER_A],
        ["supabase-b", USER_B],
      ]),
    );
    const app = createApp({
      env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }),
      workflows: { orchestrator, auth },
    });

    expect(
      (
        await app.request("/api/v1/workflows", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ workflowType: "company_positioning" }),
        })
      ).status,
    ).toBe(401);

    const createdRes = await app.request("/api/v1/workflows", {
      method: "POST",
      headers: { authorization: "Bearer supabase-a", "content-type": "application/json" },
      body: JSON.stringify({ workflowType: "company_positioning", start: false }),
    });
    expect(createdRes.status).toBe(201);
    const created = (await createdRes.json()) as { run: { id: string; status: string } };
    expect(created.run.status).toBe("planned");

    const resumeRes = await app.request(`/api/v1/workflows/${created.run.id}/resume`, {
      method: "POST",
      headers: { authorization: "Bearer supabase-a" },
    });
    expect(resumeRes.status).toBe(200);

    const deadline = Date.now() + 5000;
    let status = "";
    while (Date.now() < deadline) {
      const res = await app.request(`/api/v1/workflows/${created.run.id}/results`, {
        headers: { authorization: "Bearer supabase-a" },
      });
      const body = (await res.json()) as { run: { status: string } };
      status = body.run.status;
      if (status === "completed") break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(status).toBe("completed");

    const foreign = await app.request(`/api/v1/workflows/${created.run.id}`, {
      headers: { authorization: "Bearer supabase-b" },
    });
    expect(foreign.status).toBe(404);
  });

  it("returns 503 when unconfigured", async () => {
    const bare = createApp({ env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }) });
    const res = await bare.request("/api/v1/workflows", {
      method: "POST",
      headers: { authorization: "Bearer supabase-a", "content-type": "application/json" },
      body: JSON.stringify({ workflowType: "company_positioning" }),
    });
    expect(res.status).toBe(503);
  });

  it("lists workflow definitions and company runs with filters and cross-company isolation", async () => {
    const agents = new ScriptedAgentsClient();
    const repository = new TestWorkflowRepository();
    let seq = 1200;
    const memoryStub = {
      getRelevantBrandContext: () => Promise.resolve([]),
      searchCompanyMemory: () => Promise.resolve([]),
    } as unknown as Pick<MemoryService, "getRelevantBrandContext" | "searchCompanyMemory">;
    const orchestrator = new WorkflowOrchestrator(repository, new FakeOnboardingStore(), agents, {
      memory: memoryStub,
      retryBaseDelayMs: 0,
      now: () => new Date(),
      newId: () => `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`,
    });
    const auth = new FakeAuth(
      new Map([
        ["supabase-a", USER_A],
        ["supabase-b", USER_B],
      ]),
    );
    const app = createApp({
      env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }),
      workflows: { orchestrator, auth },
    });

    expect((await app.request("/api/v1/workflows")).status).toBe(401);
    expect((await app.request("/api/v1/workflows/definitions")).status).toBe(401);

    const defsRes = await app.request("/api/v1/workflows/definitions", {
      headers: { authorization: "Bearer supabase-a" },
    });
    expect(defsRes.status).toBe(200);
    const defsBody = (await defsRes.json()) as { definitions: WorkflowDefinitionSummary[] };
    expect(defsBody.definitions).toHaveLength(5);
    expect(
      defsBody.definitions.find((d) => d.type === "content_strategy")?.hasApprovalCheckpoint,
    ).toBe(true);

    await orchestrator.createWorkflow(USER_A, {
      workflowType: "company_positioning",
      start: false,
    });
    await orchestrator.createWorkflow(USER_B, {
      workflowType: "gtm_strategy",
      start: false,
    });

    const listA = await app.request("/api/v1/workflows?status=planned", {
      headers: { authorization: "Bearer supabase-a" },
    });
    expect(listA.status).toBe(200);
    const listABody = (await listA.json()) as { runs: WorkflowRun[] };
    expect(listABody.runs).toHaveLength(1);
    expect(listABody.runs[0]?.companyId).toBe(CO_A);

    const badFilter = await app.request("/api/v1/workflows?status=bogus", {
      headers: { authorization: "Bearer supabase-a" },
    });
    expect(badFilter.status).toBe(400);
  });
});

describe("workflow orchestrator reliability & auditability", () => {
  it("propagates AbortSignal on cancellation and timeout without leaking active requests", async () => {
    const cancelAgents = new ScriptedAgentsClient();
    cancelAgents.holds.add("opportunity_report");
    const cancelRepo = new TestWorkflowRepository();
    let seq = 2000;
    const cancelOrch = new WorkflowOrchestrator(
      cancelRepo,
      new FakeOnboardingStore(),
      cancelAgents,
      {
        retryBaseDelayMs: 0,
        now: () => new Date(),
        newId: () => `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`,
      },
    );
    const started = await cancelOrch.createWorkflow(USER_A, {
      workflowType: "company_positioning",
      start: true,
    });
    await waitForStatus(cancelOrch, USER_A, started.run.id, () => cancelAgents.calls.length > 0);
    const activeSignal = cancelAgents.calls[0]?.signal;
    expect(activeSignal?.aborted).toBe(false);

    const cancelled = await cancelOrch.cancelWorkflow(USER_A, started.run.id);
    expect(cancelled.run.status).toBe("cancelled");
    expect(activeSignal?.aborted).toBe(true);
    expect(cancelled.tasks.every((t) => t.status === "cancelled")).toBe(true);

    // Timeout also aborts the underlying AbortSignal immediately.
    const timeoutAgents = new ScriptedAgentsClient();
    timeoutAgents.holds.add("icp_analysis");
    const timeoutOrch = new WorkflowOrchestrator(
      new TestWorkflowRepository(),
      new FakeOnboardingStore(),
      timeoutAgents,
      {
        taskTimeoutMs: 25,
        retryBaseDelayMs: 0,
        now: () => new Date(),
        newId: () => `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`,
      },
    );
    const timeoutRun = await timeoutOrch.createWorkflow(USER_A, {
      workflowType: "market_opportunity_analysis",
      start: false,
      maxAttemptsPerTask: 1,
    });
    const timedOut = await timeoutOrch.executeToCompletion(USER_A, timeoutRun.run.id);
    expect(timedOut.run.status).toBe("failed");
    expect(timeoutAgents.calls[0]?.signal?.aborted).toBe(true);
  });

  it("uses bounded exponential backoff with jitter and never retries validation or auth errors", async () => {
    expect(computeBackoffDelayMs(1, { baseDelayMs: 100, maxDelayMs: 500, random: () => 1 })).toBe(
      100,
    );
    expect(computeBackoffDelayMs(2, { baseDelayMs: 100, maxDelayMs: 500, random: () => 1 })).toBe(
      200,
    );
    expect(computeBackoffDelayMs(3, { baseDelayMs: 100, maxDelayMs: 500, random: () => 1 })).toBe(
      400,
    );
    expect(computeBackoffDelayMs(5, { baseDelayMs: 100, maxDelayMs: 500, random: () => 1 })).toBe(
      500,
    );
    expect(computeBackoffDelayMs(2, { baseDelayMs: 100, maxDelayMs: 500, random: () => 0 })).toBe(
      100,
    );

    const sleepDelays: number[] = [];
    const flakyAgents = new ScriptedAgentsClient();
    flakyAgents.thrownErrors.set("opportunity_report", [
      new AgentsClientError(503, "upstream busy", "HTTP_ERROR"),
      new AgentsClientError(429, "rate limited", "HTTP_ERROR"),
      new AgentsClientError(0, "connection reset", "NETWORK_ERROR"),
    ]);
    let seq = 2200;
    const flakyOrch = new WorkflowOrchestrator(
      new TestWorkflowRepository(),
      new FakeOnboardingStore(),
      flakyAgents,
      {
        retryBaseDelayMs: 100,
        retryMaxDelayMs: 250,
        random: () => 1,
        sleep: (ms) => {
          sleepDelays.push(ms);
          return Promise.resolve();
        },
        now: () => new Date(),
        newId: () => `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`,
      },
    );
    const created = await flakyOrch.createWorkflow(USER_A, {
      workflowType: "company_positioning",
      start: false,
      maxAttemptsPerTask: 4,
    });
    const completed = await flakyOrch.executeToCompletion(USER_A, created.run.id);
    expect(completed.run.status).toBe("completed");
    expect(sleepDelays).toEqual([100, 200, 250]);
    expect(completed.tasks.find((t) => t.stepKey === "market")?.attempts).toBe(4);

    // Non-retryable HTTP 422 / 401 and Python deterministic validation errors stop on attempt 1.
    for (const nonRetryable of [
      () => new AgentsClientError(422, "invalid payload", "HTTP_ERROR"),
      () => new AgentsClientError(401, "invalid token", "HTTP_ERROR"),
      () => "Invalid structured_input: features must not be empty",
    ]) {
      const noRetrySleeps: number[] = [];
      const nrAgents = new ScriptedAgentsClient();
      const spec = nonRetryable();
      if (typeof spec === "string") {
        nrAgents.scriptedLimitations.set("opportunity_report", [spec]);
      } else {
        nrAgents.thrownErrors.set("opportunity_report", [spec, spec, spec]);
      }
      const nrOrch = new WorkflowOrchestrator(
        new TestWorkflowRepository(),
        new FakeOnboardingStore(),
        nrAgents,
        {
          retryBaseDelayMs: 100,
          sleep: (ms) => {
            noRetrySleeps.push(ms);
            return Promise.resolve();
          },
          now: () => new Date(),
          newId: () => `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`,
        },
      );
      const run = await nrOrch.createWorkflow(USER_A, {
        workflowType: "company_positioning",
        start: false,
        maxAttemptsPerTask: 4,
      });
      const failed = await nrOrch.executeToCompletion(USER_A, run.run.id);
      expect(failed.run.status).toBe("failed");
      expect(failed.tasks.find((t) => t.stepKey === "market")?.attempts).toBe(1);
      expect(noRetrySleeps).toEqual([]);
    }
  });

  it("recovers interrupted running workflows safely on restart without re-executing succeeded tasks", async () => {
    const repo = new TestWorkflowRepository();
    let seq = 2500;
    const baseOpts = {
      retryBaseDelayMs: 0,
      now: () => new Date(),
      newId: () => `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`,
    };

    // Process 1 starts a run that completes step 1 ("market") and gets interrupted mid-flight on step 2 ("competitors").
    const process1Agents = new ScriptedAgentsClient();
    const process1 = new WorkflowOrchestrator(
      repo,
      new FakeOnboardingStore(),
      process1Agents,
      baseOpts,
    );
    const created = await process1.createWorkflow(USER_A, {
      workflowType: "company_positioning",
      start: false,
      maxAttemptsPerTask: 3,
    });
    const midRun = await repo.getRun(WS_A, CO_A, created.run.id);
    if (!midRun) throw new Error("missing seeded run");
    const tasks = await repo.listTasks(WS_A, CO_A, created.run.id);
    const market = tasks.find((t) => t.stepKey === "market");
    const competitors = tasks.find((t) => t.stepKey === "competitors");
    if (!market || !competitors) throw new Error("missing seeded tasks");

    await repo.updateTask({
      ...market,
      status: "succeeded",
      attempts: 1,
      output: {
        executionStatus: "succeeded",
        specialistName: "market_intelligence",
        taskId: market.id,
        structuredOutput: { persistedFromProcess1: true },
        evidenceSources: [],
        assumptions: [],
        limitations: [],
        recommendations: [],
        executionMetrics: { duration_ms: 5 },
      },
      finishedAt: new Date().toISOString(),
    });
    await repo.updateTask({
      ...competitors,
      status: "running",
      attempts: 1,
      startedAt: new Date().toISOString(),
    });
    await repo.updateRun({
      ...midRun,
      status: "running",
      startedAt: new Date().toISOString(),
    });

    // Also create a paused workflow that must NOT auto-resume on boot.
    const pausedRun = await process1.createWorkflow(USER_A, {
      workflowType: "gtm_strategy",
      start: false,
    });
    await process1.pauseWorkflow(USER_A, pausedRun.run.id);

    // Process 2 boots over the persisted repository.
    const process2Agents = new ScriptedAgentsClient();
    const process2 = new WorkflowOrchestrator(
      repo,
      new FakeOnboardingStore(),
      process2Agents,
      baseOpts,
    );
    const report = await process2.recoverInterruptedRuns({ waitForCompletion: true });

    expect(report.recoveredRunIds).toEqual([created.run.id]);
    expect(report.requeuedTaskKeys[created.run.id]).toEqual(["competitors"]);

    const recoveredSnapshot = await process2.getStatus(USER_A, created.run.id);
    expect(recoveredSnapshot.run.status).toBe("completed");
    expect(recoveredSnapshot.run.maxAttemptsPerTask).toBe(3);
    // "opportunity_report" (step 1) was already succeeded, so Process 2 must NEVER call it again.
    expect(process2Agents.calls.map((c) => c.taskType)).toEqual([
      "competitive_matrix",
      "positioning_analysis",
      "feature_translation",
    ]);
    expect(
      recoveredSnapshot.tasks.find((t) => t.stepKey === "market")?.output?.structuredOutput,
    ).toEqual({ persistedFromProcess1: true });
    expect(recoveredSnapshot.tasks.find((t) => t.stepKey === "competitors")?.attempts).toBe(2);
    expect((await process2.getStatus(USER_A, pausedRun.run.id)).run.status).toBe("paused");

    // Exhausted ambiguous in-flight task fails safely instead of crash-looping.
    const exhaustedRun = await process2.createWorkflow(USER_A, {
      workflowType: "market_opportunity_analysis",
      start: false,
      maxAttemptsPerTask: 2,
    });
    const exRunRow = await repo.getRun(WS_A, CO_A, exhaustedRun.run.id);
    const exTasks = await repo.listTasks(WS_A, CO_A, exhaustedRun.run.id);
    const exTask0 = exTasks[0];
    if (!exRunRow || !exTask0) throw new Error("missing exhausted fixture rows");
    await repo.updateTask({ ...exTask0, status: "running", attempts: 2 });
    await repo.updateRun({ ...exRunRow, status: "running" });

    const process3Agents = new ScriptedAgentsClient();
    const process3 = new WorkflowOrchestrator(
      repo,
      new FakeOnboardingStore(),
      process3Agents,
      baseOpts,
    );
    const exReport = await process3.recoverInterruptedRuns({ waitForCompletion: true });
    expect(exReport.failedRecoveryTaskKeys[exhaustedRun.run.id]).toContain("market");
    const exSnapshot = await process3.getStatus(USER_A, exhaustedRun.run.id);
    expect(exSnapshot.run.status).toBe("failed");
    expect(exSnapshot.tasks.find((t) => t.stepKey === "positioning")?.status).toBe("skipped");

    // Shutdown aborts active HTTP fetches without marking DB runs cancelled so the next process recovers them.
    const shuttingAgents = new ScriptedAgentsClient();
    shuttingAgents.holds.add("opportunity_report");
    const shutdownRepo = new TestWorkflowRepository();
    const shuttingOrch = new WorkflowOrchestrator(
      shutdownRepo,
      new FakeOnboardingStore(),
      shuttingAgents,
      baseOpts,
    );
    const liveRun = await shuttingOrch.createWorkflow(USER_A, {
      workflowType: "company_positioning",
      start: true,
      maxAttemptsPerTask: 2,
    });
    await waitForStatus(
      shuttingOrch,
      USER_A,
      liveRun.run.id,
      () => shuttingAgents.calls.length > 0,
    );
    await shuttingOrch.shutdown(500);
    expect(shuttingAgents.calls[0]?.signal?.aborted).toBe(true);
    expect((await shuttingOrch.getStatus(USER_A, liveRun.run.id)).run.status).toBe("running");

    const replacement = new WorkflowOrchestrator(
      shutdownRepo,
      new FakeOnboardingStore(),
      new ScriptedAgentsClient(),
      baseOpts,
    );
    await replacement.recoverInterruptedRuns({ waitForCompletion: true });
    expect((await replacement.getStatus(USER_A, liveRun.run.id)).run.status).toBe("completed");
  });

  it("records audit trail across workflow creation, pause, resume, approval, retries, and completion", async () => {
    const agents = new ScriptedAgentsClient();
    agents.failures.set("feature_translation", 1);
    const repository = new TestWorkflowRepository();
    let seq = 3000;
    const memoryStub = {
      getRelevantBrandContext: () => Promise.resolve([]),
      searchCompanyMemory: () => Promise.resolve([]),
    } as unknown as Pick<MemoryService, "getRelevantBrandContext" | "searchCompanyMemory">;
    const orchestrator = new WorkflowOrchestrator(repository, new FakeOnboardingStore(), agents, {
      memory: memoryStub,
      retryBaseDelayMs: 0,
      now: () => new Date(),
      newId: () => `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`,
    });

    const created = await orchestrator.createWorkflow(USER_A, {
      workflowType: "content_strategy",
      start: false,
      maxAttemptsPerTask: 2,
    });
    await orchestrator.pauseWorkflow(USER_A, created.run.id);
    await orchestrator.resumeWorkflow(USER_A, created.run.id);
    await waitForStatus(orchestrator, USER_A, created.run.id, (s) => s === "awaiting_approval");
    await orchestrator.approveWorkflow(USER_A, created.run.id, "ready for use");
    await waitForStatus(orchestrator, USER_A, created.run.id, (s) => s === "completed");

    const finalSnapshot = await orchestrator.getStatus(USER_A, created.run.id);
    const actions = (finalSnapshot.auditLogs ?? []).map((entry: WorkflowAuditLog) => entry.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "workflow.created",
        "workflow.paused",
        "workflow.resumed",
        "workflow.task_retry_scheduled",
        "workflow.awaiting_approval",
        "workflow.approval_granted",
        "workflow.completed",
      ]),
    );
  });
});
