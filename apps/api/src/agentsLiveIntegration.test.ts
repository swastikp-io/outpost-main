import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AgentsClient, AgentsClientError } from "./agents/client.js";
import { FakeOnboardingStore, InMemoryWorkflowRepository, USER_A } from "./testing/fakes.js";
import { WorkflowOrchestrator } from "./workflows/orchestrator.js";

const INTERNAL_TOKEN = "live-python-integration-secret";

function findRepoRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "../../..");
}

function resolvePythonExecutable(repoRoot: string): { cmd: string; prefixArgs: string[] } {
  const winVenv = path.join(repoRoot, "apps", "agents", ".venv", "Scripts", "python.exe");
  if (fs.existsSync(winVenv)) {
    return { cmd: winVenv, prefixArgs: [] };
  }
  const posixVenv = path.join(repoRoot, "apps", "agents", ".venv", "bin", "python");
  if (fs.existsSync(posixVenv)) {
    return { cmd: posixVenv, prefixArgs: [] };
  }
  return {
    cmd: "uv",
    prefixArgs: ["--directory", path.join(repoRoot, "apps", "agents"), "run", "python"],
  };
}

async function allocatePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr === null || typeof addr === "string") {
        server.close(() => {
          reject(new Error("Could not allocate free TCP port."));
        });
        return;
      }
      const { port } = addr;
      server.close((closeErr) => {
        if (closeErr) reject(closeErr);
        else resolve(port);
      });
    });
  });
}

async function waitForHealth(
  baseUrl: string,
  child: ChildProcessWithoutNullStreams,
): Promise<void> {
  const deadline = Date.now() + 15_000;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Python agents process exited early with code ${String(child.exitCode)}.`);
    }
    try {
      const response = await fetch(`${baseUrl}/healthz`);
      if (response.ok) {
        const body = (await response.json()) as {
          service?: string;
          deterministic_only?: boolean;
          external_llm_enabled?: boolean;
        };
        if (
          body.service === "outpost-agents" &&
          body.deterministic_only === true &&
          body.external_llm_enabled === false
        ) {
          return;
        }
      }
    } catch (error) {
      lastErr = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Python agents server did not become healthy: ${String(lastErr)}`);
}

describe("live TypeScript AgentsClient -> HTTP -> Python FastAPI service", () => {
  let pythonProcess: ChildProcessWithoutNullStreams | null = null;
  let agentsBaseUrl = "";

  beforeAll(async () => {
    const repoRoot = findRepoRoot();
    const port = await allocatePort();
    agentsBaseUrl = `http://127.0.0.1:${String(port)}`;
    const { cmd, prefixArgs } = resolvePythonExecutable(repoRoot);
    const pythonPath = path.join(repoRoot, "apps", "agents", "src");

    pythonProcess = spawn(
      cmd,
      [
        ...prefixArgs,
        "-m",
        "uvicorn",
        "outpost_agents.main:app",
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--log-level",
        "warning",
      ],
      {
        cwd: path.join(repoRoot, "apps", "agents"),
        env: {
          ...process.env,
          AGENTS_ENV: "production",
          AGENTS_INTERNAL_TOKEN: INTERNAL_TOKEN,
          PYTHONPATH: pythonPath,
        },
        stdio: "pipe",
      },
    );

    await waitForHealth(agentsBaseUrl, pythonProcess);
  }, 20_000);

  afterAll(async () => {
    const child = pythonProcess;
    if (child === null) return;
    if (child.exitCode !== null) return;
    await new Promise<void>((resolve) => {
      const forceKill = setTimeout(() => {
        child.kill("SIGKILL");
        resolve();
      }, 3_000);
      child.once("exit", () => {
        clearTimeout(forceKill);
        resolve();
      });
      child.kill("SIGTERM");
    });
  });

  it("discovers all nine specialists and executes analytics & workflows over real HTTP", async () => {
    const client = new AgentsClient(agentsBaseUrl, INTERNAL_TOKEN);

    const specialists = await client.listSpecialists();
    expect(specialists).toHaveLength(9);
    expect(specialists[0]).toMatchObject({ deterministic: true, usesExternalLlm: false });

    // Direct live execution verifying completeness rules end-to-end across HTTP.
    const metricsResult = await client.execute("analytics_evaluator", {
      companyId: "00000000-0000-4000-8000-000000000021",
      taskId: "live-analytics-1",
      taskType: "metrics_calculation",
      structuredInput: {
        periods: [
          { period: "2026-W01", sessions: 1000, completeness: "partial" },
          { period: "2026-W02", sessions: 1000, conversions: 100, completeness: "complete" },
        ],
      },
      companyContextReference: { company_name: "Acme" },
      executionMetadata: { source: "live-integration-test" },
    });
    expect(metricsResult.executionStatus).toBe("succeeded");
    expect(metricsResult.structuredOutput.aggregate).toMatchObject({
      conversion_rate: 0.1,
    });

    // Multi-step parallel workflow orchestrated from TS against the real Python server.
    const repo = new InMemoryWorkflowRepository();
    let seq = 4000;
    const orchestrator = new WorkflowOrchestrator(repo, new FakeOnboardingStore(), client, {
      retryBaseDelayMs: 0,
      now: () => new Date(),
      newId: () => `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`,
    });

    const created = await orchestrator.createWorkflow(USER_A, {
      workflowType: "market_opportunity_analysis",
      start: false,
      input: {
        features: [{ name: "Audit log", buyer_outcome: "Compliance readiness" }],
        competitors: [{ name: "LegacyTool" }],
      },
    });
    const done = await orchestrator.executeToCompletion(USER_A, created.run.id);
    expect(done.run.status).toBe("completed");
    expect(done.tasks.every((task) => task.status === "succeeded")).toBe(true);
    const synthesis = done.tasks.find((task) => task.stepKey === "synthesis");
    expect(synthesis?.output?.structuredOutput).toHaveProperty("sections.ai_literacy");
    expect(synthesis?.output?.structuredOutput).toHaveProperty("sections.positioning");
  });

  it("treats real FastAPI 401 authorization errors as non-retryable and supports HTTP AbortSignal cancellation", async () => {
    const unauthorizedClient = new AgentsClient(agentsBaseUrl, "wrong-secret");
    await expect(unauthorizedClient.listSpecialists()).rejects.toMatchObject({
      name: "AgentsClientError",
      status: 401,
      code: "HTTP_ERROR",
    });

    let sleeps = 0;
    let seq = 4100;
    const orch = new WorkflowOrchestrator(
      new InMemoryWorkflowRepository(),
      new FakeOnboardingStore(),
      unauthorizedClient,
      {
        retryBaseDelayMs: 100,
        sleep: () => {
          sleeps += 1;
          return Promise.resolve();
        },
        now: () => new Date(),
        newId: () => `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`,
      },
    );
    const created = await orch.createWorkflow(USER_A, {
      workflowType: "company_positioning",
      start: false,
      maxAttemptsPerTask: 3,
    });
    const failed = await orch.executeToCompletion(USER_A, created.run.id);
    expect(failed.run.status).toBe("failed");
    expect(failed.tasks.find((t) => t.stepKey === "market")?.attempts).toBe(1);
    expect(sleeps).toBe(0);

    // Real HTTP socket abort over Node HTTP server when AbortSignal triggers.
    let requestAborted = false;
    let requestSeenResolve: (() => void) | null = null;
    const requestSeen = new Promise<void>((resolve) => {
      requestSeenResolve = resolve;
    });
    const slowServer = http.createServer((req, res) => {
      requestSeenResolve?.();
      req.once("close", () => {
        if (!res.writableEnded) {
          requestAborted = true;
          res.destroy();
        }
      });
    });
    await new Promise<void>((resolve) => {
      slowServer.listen(0, "127.0.0.1", () => {
        resolve();
      });
    });
    try {
      const addr = slowServer.address() as net.AddressInfo;
      const slowClient = new AgentsClient(`http://127.0.0.1:${String(addr.port)}`, INTERNAL_TOKEN);
      const controller = new AbortController();
      const pending = slowClient.execute(
        "market_intelligence",
        {
          companyId: "00000000-0000-4000-8000-000000000021",
          taskId: "slow-abort-1",
          taskType: "icp_analysis",
          structuredInput: {},
          companyContextReference: {},
          executionMetadata: {},
        },
        { signal: controller.signal },
      );
      await requestSeen;
      controller.abort(new Error("cancel live request"));
      const caught = await pending.catch((err: unknown) => err);
      expect(caught).toBeInstanceOf(AgentsClientError);
      expect(caught).toMatchObject({ code: "ABORTED" });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(requestAborted).toBe(true);
    } finally {
      slowServer.closeAllConnections();
      await new Promise<void>((resolve) => {
        slowServer.close(() => {
          resolve();
        });
      });
    }
  });
});
