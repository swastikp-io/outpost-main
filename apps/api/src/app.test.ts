import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseApiEnv } from "@outpost/config";
import { SPECIALIST_IDS } from "@outpost/shared";
import { createApp } from "./app.js";
import { createLogger, redactSensitiveFields } from "./logger.js";
import { createOutpostMcpServer } from "./mcp/boundary.js";
import type { AuthVerifier } from "./onboarding/auth.js";
import { OAuthService } from "./oauth/service.js";
import { FixedWindowRateLimiter } from "./oauth/rateLimit.js";
import { InMemoryOAuthStore } from "./testing/fakes.js";

describe("@outpost/api foundation", () => {
  const testEnv = parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" });

  it("responds on /healthz with expected AI invariant", async () => {
    const app = createApp({ env: testEnv });
    const res = await app.request("/healthz");

    expect(res.status).toBe(200);
    const body = (await res.json()) as { service: string; aiMode: string };
    expect(body.service).toBe("outpost-api");
    expect(body.aiMode).toBe("claude-desktop-mcp-no-backend-llm");
  });

  it("fails readiness when required dependencies are unavailable without leaking secrets", async () => {
    const app = createApp({
      env: parseApiEnv({
        NODE_ENV: "test",
        LOG_LEVEL: "error",
        SUPABASE_SERVICE_ROLE_KEY: "super-secret-value",
      }),
    });

    const res = await app.request("/readyz");
    expect(res.status).toBe(503);
    const raw = await res.text();
    expect(raw).not.toContain("super-secret-value");
  });

  it("reports ready only after required live dependency checks pass", async () => {
    const env = parseApiEnv({
      NODE_ENV: "test",
      LOG_LEVEL: "error",
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_ANON_KEY: "anon",
      SUPABASE_SERVICE_ROLE_KEY: "service",
      AGENTS_SERVICE_URL: "http://agents.internal:8001",
      AGENTS_INTERNAL_TOKEN: "internal",
    });
    const app = createApp({
      env,
      oauth: {
        service: new OAuthService(new InMemoryOAuthStore(), { issuer: env.MCP_OAUTH_ISSUER }),
        auth: {} as AuthVerifier,
      },
      readinessCheck: () => Promise.resolve({ supabaseReachable: true, agentsReachable: true }),
    });
    expect((await app.request("/readyz")).status).toBe(200);
  });

  it("exposes architecture contract with all 9 specialists", async () => {
    const app = createApp({ env: testEnv });
    const res = await app.request("/api/v1/architecture");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { backendLlmRequired: boolean; specialists: string[] };
    expect(body.backendLlmRequired).toBe(false);
    expect(body.specialists).toEqual(SPECIALIST_IDS);
  });

  it("returns structured 404 error envelope with requestId", async () => {
    const app = createApp({ env: testEnv });
    const res = await app.request("/nonexistent");
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string; requestId: string } };
    expect(body.error.code).toBe("NOT_FOUND");
    expect(body.error.requestId.length).toBeGreaterThan(0);
  });

  it("redacts sensitive log keys recursively", () => {
    const lines: string[] = [];
    const logger = createLogger("info", (line) => lines.push(line));
    logger.info("auth.check", {
      authorization: "Bearer abc",
      nested: { service_role_key: "secret-role" },
      safeField: "ok",
    });

    expect(lines).toHaveLength(1);
    const parsed = redactSensitiveFields({
      token: "xyz",
      safe: 123,
    }) as { token: string; safe: number };
    expect(parsed.token).toBe("[REDACTED]");
    expect(parsed.safe).toBe(123);
    expect(lines[0]).not.toContain("Bearer abc");
    expect(lines[0]).not.toContain("secret-role");
  });

  it("instantiates the Remote MCP SDK server boundary", () => {
    const server = createOutpostMcpServer();
    expect(server).toBeDefined();
  });

  it("sets security headers on responses", async () => {
    const app = createApp({ env: testEnv });
    const res = await app.request("/healthz");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("normalizes trailing slashes on WEB_ORIGIN for CORS headers", async () => {
    const app = createApp({
      env: parseApiEnv({
        NODE_ENV: "test",
        LOG_LEVEL: "error",
        WEB_ORIGIN: "https://web.staging.example/",
      }),
    });
    const res = await app.request("/healthz", {
      headers: { origin: "https://web.staging.example" },
    });
    expect(res.headers.get("access-control-allow-origin")).toBe("https://web.staging.example");
  });

  it("serves bodyless GET /api requests with CORS headers", async () => {
    const app = createApp({ env: testEnv });
    const res = await app.request("/api/v1/architecture", {
      headers: {
        origin: "http://localhost:5173",
        authorization: "Bearer test-token",
      },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
  });

  it("rate limits API calls per IP with 429", async () => {
    const app = createApp({
      env: testEnv,
      rateLimiter: new FixedWindowRateLimiter({ limit: 2, windowMs: 60_000 }),
    });
    const headers = { "x-forwarded-for": "203.0.113.1" };
    expect((await app.request("/api/v1/architecture", { headers })).status).toBe(200);
    expect((await app.request("/api/v1/architecture", { headers })).status).toBe(200);
    const third = await app.request("/api/v1/architecture", { headers });
    expect(third.status).toBe(429);
    expect(third.headers.get("retry-after")).toBe("60");
  });

  it("rejects oversized request bodies with 413", async () => {
    const app = createApp({ env: testEnv });
    const res = await app.request("/api/v1/architecture", {
      method: "POST",
      headers: { "content-length": "999999" },
      body: "{}",
    });
    expect(res.status).toBe(413);
  });

  it("rejects chunked bodies based on streamed bytes, not Content-Length", async () => {
    const app = createApp({ env: testEnv, maxBodyBytes: 8 });
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("1234"));
        controller.enqueue(new TextEncoder().encode("56789"));
        controller.close();
      },
    });
    const res = await app.request("/api/v1/architecture", {
      method: "POST",
      body,
      // Node's Request requires this flag for streaming request bodies.
      duplex: "half",
    } as RequestInit);
    expect(res.status).toBe(413);
  });

  it("validates Vercel service configuration, strict web build, and secret hygiene", () => {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
    const apiVercel = fs.readFileSync(path.join(repoRoot, "apps/api/vercel.json"), "utf8");
    const agentsVercel = fs.readFileSync(path.join(repoRoot, "apps/agents/vercel.json"), "utf8");
    const webVercel = fs.readFileSync(path.join(repoRoot, "apps/web/vercel.json"), "utf8");
    const gitignore = fs.readFileSync(path.join(repoRoot, ".gitignore"), "utf8");
    const envExample = fs.readFileSync(path.join(repoRoot, ".env.example"), "utf8");

    expect(fs.existsSync(path.join(repoRoot, "render.yaml"))).toBe(false);
    expect(fs.existsSync(path.join(repoRoot, "apps/api/api/index.mjs"))).toBe(true);
    expect(fs.existsSync(path.join(repoRoot, "apps/agents/api/index.py"))).toBe(true);
    expect(fs.existsSync(path.join(repoRoot, "apps/agents/requirements.txt"))).toBe(true);

    expect(apiVercel).toContain("pnpm --filter @outpost/api build");
    expect(apiVercel).toContain("api/index.mjs");
    expect(agentsVercel).toContain("api/index.py");
    expect(webVercel).toContain("pnpm --filter @outpost/web build:deploy");
    expect(webVercel).toContain('"outputDirectory": "dist"');

    // Ensure .gitignore blocks real env files while allowing .env.example.
    expect(gitignore).toMatch(/^\.env$/m);
    expect(gitignore).toMatch(/^\.env\.\*$/m);
    expect(gitignore).toMatch(/^!\.env\.example$/m);

    // Ensure .env.example contains placeholders only and documents server vs web separation.
    expect(envExample).toContain("AGENTS_SERVICE_URL=");
    expect(envExample).toContain("SUPABASE_SERVICE_ROLE_KEY=replace-with-");
    expect(envExample).toContain("VITE_SUPABASE_ANON_KEY=replace-with-");

    // Ensure web source code never references server-only secret env keys.
    const webSrcDir = path.join(repoRoot, "apps/web/src");
    const stack = [webSrcDir];
    while (stack.length > 0) {
      const current = stack.pop();
      if (!current) continue;
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const fullPath = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(fullPath);
        } else if (entry.isFile() && /\.(ts|tsx|js|jsx)$/.test(entry.name)) {
          const content = fs.readFileSync(fullPath, "utf8");
          expect(content).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
          expect(content).not.toContain("SUPABASE_JWT_SECRET");
          expect(content).not.toContain("AGENTS_INTERNAL_TOKEN");
        }
      }
    }
  });
});
