import { parseApiEnv } from "@outpost/config";
import type { SpecialistExecutionResult } from "@outpost/shared";
import { describe, expect, it } from "vitest";
import { AgentsClient, AgentsClientError, type AgentsClientLike } from "./agents/client.js";
import { createApp } from "./app.js";
import { FakeAuth, FakeOnboardingStore, USER_A } from "./testing/fakes.js";

const WIRE_DESCRIPTOR = {
  specialist_id: "analytics_evaluator",
  display_name: "Analytics Evaluator",
  purpose: "Computes metrics.",
  task_types: ["metrics_calculation"],
  deterministic: true,
  uses_external_llm: false,
};

const WIRE_RESULT = {
  execution_status: "succeeded",
  specialist_name: "analytics_evaluator",
  task_id: "task-1",
  structured_output: { aggregate: { conversion_rate: 0.05 } },
  evidence_sources: [{ reference: "ref-1", source_type: "provided_input", note: "" }],
  assumptions: [],
  limitations: [],
  recommendations: ["Instrument more."],
  execution_metrics: { duration_ms: 1.5 },
};

describe("AgentsClient", () => {
  it("lists specialists with the internal token header", async () => {
    const calls: { url: string; headers: Headers }[] = [];
    const client = new AgentsClient("http://agents.test/", "secret-token", (input, init) => {
      calls.push({ url: input, headers: new Headers(init?.headers) });
      return Promise.resolve(
        new Response(JSON.stringify({ count: 1, specialists: [WIRE_DESCRIPTOR] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    });
    const specialists = await client.listSpecialists();
    expect(specialists).toHaveLength(1);
    expect(specialists[0]?.specialistId).toBe("analytics_evaluator");
    expect(specialists[0]?.taskTypes).toEqual(["metrics_calculation"]);
    expect(calls[0]?.headers.get("x-outpost-internal-token")).toBe("secret-token");
  });

  it("executes with snake_case wire mapping and parses camelCase result", async () => {
    let seenBody: Record<string, unknown> | null = null;
    const client = new AgentsClient("http://agents.test", undefined, (_input, init) => {
      seenBody = JSON.parse(init?.body as string) as Record<string, unknown>;
      return Promise.resolve(
        new Response(JSON.stringify(WIRE_RESULT), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    });
    const result = await client.execute("analytics_evaluator", {
      companyId: "co-1",
      taskId: "task-1",
      taskType: "metrics_calculation",
      structuredInput: { periods: [] },
      companyContextReference: { company_name: "Acme" },
      executionMetadata: {},
    });
    expect(seenBody).toMatchObject({ company_id: "co-1", task_type: "metrics_calculation" });
    expect(result.executionStatus).toBe("succeeded");
    expect(result.evidenceSources[0]?.sourceType).toBe("provided_input");
    expect(result.executionMetrics.duration_ms).toBe(1.5);
  });

  it("surfaces agents errors", async () => {
    const client = new AgentsClient("http://agents.test", undefined, async () =>
      Promise.resolve(new Response(JSON.stringify({ detail: "bad token" }), { status: 401 })),
    );
    await expect(client.listSpecialists()).rejects.toMatchObject({
      name: "AgentsClientError",
      status: 401,
      code: "HTTP_ERROR",
    });
    await expect(client.listSpecialists()).rejects.toBeInstanceOf(AgentsClientError);
  });

  it("propagates external AbortSignal and marks timeout vs abort distinctly", async () => {
    let observedSignal: AbortSignal | undefined;
    const client = new AgentsClient(
      "http://agents.test",
      undefined,
      (_input, init) =>
        new Promise((_resolve, reject) => {
          observedSignal = init?.signal ?? undefined;
          init?.signal?.addEventListener(
            "abort",
            () => {
              reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true },
          );
        }),
      50,
    );

    const external = new AbortController();
    const pending = client.execute(
      "analytics_evaluator",
      {
        companyId: "co-1",
        taskId: "task-abort",
        taskType: "metrics_calculation",
        structuredInput: { periods: [] },
        companyContextReference: {},
        executionMetadata: {},
      },
      { signal: external.signal },
    );
    external.abort(new Error("user cancelled"));
    await expect(pending).rejects.toMatchObject({ code: "ABORTED", status: 0 });
    expect(observedSignal?.aborted).toBe(true);

    // Pre-aborted signal never initiates fetch.
    let fetched = false;
    const guardedClient = new AgentsClient("http://agents.test", undefined, () => {
      fetched = true;
      return Promise.reject(new Error("should not run"));
    });
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      guardedClient.listSpecialists({ signal: preAborted.signal }),
    ).rejects.toMatchObject({ code: "ABORTED", status: 0 });
    expect(fetched).toBe(false);

    // Timeout aborts fetch signal cleanly and surfaces TIMEOUT error code.
    await expect(client.listSpecialists()).rejects.toMatchObject({ code: "TIMEOUT", status: 0 });
  });
});

describe("agents HTTP routes", () => {
  function makeApp(client: AgentsClientLike) {
    const auth = new FakeAuth(new Map([["supabase-a", USER_A]]));
    return createApp({
      env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }),
      agents: { client, auth, onboarding: new FakeOnboardingStore() },
    });
  }

  const fakeClient: AgentsClientLike = {
    listSpecialists: () =>
      Promise.resolve([
        {
          specialistId: "analytics_evaluator",
          displayName: "Analytics Evaluator",
          purpose: "Computes metrics.",
          taskTypes: ["metrics_calculation"],
          deterministic: true,
          usesExternalLlm: false,
        },
      ]),
    execute: (_id, request) =>
      Promise.resolve({
        executionStatus: "succeeded",
        specialistName: _id,
        taskId: request.taskId,
        structuredOutput: { receivedCompanyId: request.companyId },
        evidenceSources: [],
        assumptions: [],
        limitations: [],
        recommendations: [],
        executionMetrics: { duration_ms: 1 },
      }),
  };

  it("requires auth and lists specialists", async () => {
    const app = makeApp(fakeClient);
    expect((await app.request("/api/v1/agents/specialists")).status).toBe(401);
    const res = await app.request("/api/v1/agents/specialists", {
      headers: { authorization: "Bearer supabase-a" },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { specialists: { specialistId: string }[] };
    expect(body.specialists[0]?.specialistId).toBe("analytics_evaluator");
  });

  it("resolves company from onboarding state (never client-supplied)", async () => {
    const app = makeApp(fakeClient);
    const res = await app.request("/api/v1/agents/analytics_evaluator/execute", {
      method: "POST",
      headers: { authorization: "Bearer supabase-a", "content-type": "application/json" },
      body: JSON.stringify({
        taskType: "metrics_calculation",
        structuredInput: { periods: [] },
        companyId: "attacker-supplied",
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as SpecialistExecutionResult;
    expect(body.structuredOutput.receivedCompanyId).toBe("00000000-0000-4000-8000-000000000021");

    const badId = await app.request("/api/v1/agents/nope/execute", {
      method: "POST",
      headers: { authorization: "Bearer supabase-a", "content-type": "application/json" },
      body: JSON.stringify({ taskType: "x" }),
    });
    expect(badId.status).toBe(400);
  });

  it("returns 503 when the agents client is unconfigured", async () => {
    const app = createApp({ env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }) });
    const res = await app.request("/api/v1/agents/specialists", {
      headers: { authorization: "Bearer supabase-a" },
    });
    expect(res.status).toBe(503);
  });
});
