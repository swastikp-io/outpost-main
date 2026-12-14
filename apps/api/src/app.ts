import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { type ApiEnv } from "@outpost/config";
import { ApiErrorEnvelopeSchema, SPECIALIST_IDS, ServiceHealthSchema } from "@outpost/shared";
import { createLogger, type StructuredLogger } from "./logger.js";
import { OUTPOST_MCP_BOUNDARY } from "./mcp/boundary.js";
import { registerAgentsRoutes, type AgentsRoutesDeps } from "./agents/routes.js";
import { registerAnalyticsRoutes, type AnalyticsRoutesDeps } from "./analytics/routes.js";
import { registerContentRoutes, type ContentDeps } from "./content/routes.js";
import { registerMemoryRoutes, type MemoryDeps } from "./memory/routes.js";
import { registerMcpRoutes, type McpHttpDeps } from "./mcp/http.js";
import type { AuthVerifier } from "./onboarding/auth.js";
import { registerOnboardingRoutes, type OnboardingDeps } from "./onboarding/routes.js";
import { registerOAuthRoutes } from "./oauth/routes.js";
import { registerSuggestionRoutes, type SuggestionRoutesDeps } from "./suggestions/routes.js";
import { registerWorkflowRoutes, type WorkflowRoutesDeps } from "./workflows/routes.js";
import { FixedWindowRateLimiter } from "./oauth/rateLimit.js";
import type { OAuthService } from "./oauth/service.js";

export interface AppVariables {
  requestId: string;
}

export interface CreateAppOptions {
  env: ApiEnv;
  logger?: StructuredLogger;
  onboarding?: OnboardingDeps;
  content?: ContentDeps;
  memory?: MemoryDeps;
  agents?: AgentsRoutesDeps;
  workflows?: WorkflowRoutesDeps;
  suggestions?: SuggestionRoutesDeps;
  analytics?: AnalyticsRoutesDeps;
  oauth?: {
    service: OAuthService;
    auth: AuthVerifier;
    limiter?: FixedWindowRateLimiter;
  };
  mcp?: Omit<McpHttpDeps, "issuer" | "webOrigin">;
  /** Global per-IP limiter for /api, /oauth, /mcp (default 300/min). */
  rateLimiter?: FixedWindowRateLimiter;
  /** Max request body bytes for API/OAuth/MCP paths (default 256 KiB). */
  maxBodyBytes?: number;
  /** Checks live dependencies used to accept traffic. */
  readinessCheck?: () => Promise<Record<string, boolean>>;
}

async function bodyIsWithinLimit(request: globalThis.Request, maxBytes: number): Promise<boolean> {
  // GET/HEAD (and other bodyless) requests have a null body stream.
  if (!request.body) {
    return true;
  }
  const reader = request.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
  let bytes = 0;
  try {
    for (;;) {
      const result = await reader.read();
      const { done, value } = result;
      if (done) return true;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        return false;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export function createApp({
  env,
  logger = createLogger(env.LOG_LEVEL),
  onboarding,
  content,
  memory,
  agents,
  workflows,
  suggestions,
  analytics,
  oauth,
  mcp,
  rateLimiter,
  maxBodyBytes = 256 * 1024,
  readinessCheck,
}: CreateAppOptions) {
  const app = new Hono<{ Variables: AppVariables }>();
  const globalLimiter = rateLimiter ?? new FixedWindowRateLimiter({ limit: 300, windowMs: 60_000 });

  const normalizedWebOrigin = env.WEB_ORIGIN.replace(/\/+$/, "");

  app.use(
    "*",
    cors({
      origin: normalizedWebOrigin,
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowHeaders: ["Authorization", "Content-Type", "X-Request-Id"],
    }),
  );

  app.use("*", async (c, next) => {
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Frame-Options", "DENY");
    c.header("Referrer-Policy", "no-referrer");
    const path = c.req.path;
    if (
      path.startsWith("/api/") ||
      path.startsWith("/oauth") ||
      path === "/mcp" ||
      path.startsWith("/.well-known/")
    ) {
      const ip = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
      if (!globalLimiter.take(`global:${ip}`)) {
        c.header("Retry-After", "60");
        return c.json(
          {
            error: {
              code: "RATE_LIMITED",
              message: "Too many requests. Please retry shortly.",
              requestId: c.req.header("x-request-id") ?? randomUUID(),
            },
          },
          429,
        );
      }
      const contentLength = Number(c.req.header("content-length") ?? "0");
      if (Number.isFinite(contentLength) && contentLength > maxBodyBytes) {
        return c.json(
          {
            error: {
              code: "PAYLOAD_TOO_LARGE",
              message: "Request body is too large.",
              requestId: c.req.header("x-request-id") ?? randomUUID(),
            },
          },
          413,
        );
      }
      // Content-Length is optional and client-controlled. Consume a clone so
      // downstream Hono parsers retain the original stream, while rejecting a
      // chunked body as soon as its actual bytes exceed the limit.
      if (!(await bodyIsWithinLimit(c.req.raw.clone(), maxBodyBytes))) {
        return c.json(
          {
            error: {
              code: "PAYLOAD_TOO_LARGE",
              message: "Request body is too large.",
              requestId: c.req.header("x-request-id") ?? randomUUID(),
            },
          },
          413,
        );
      }
    }
    await next();
  });

  app.use("*", async (c, next) => {
    const requestId = c.req.header("x-request-id") ?? randomUUID();
    c.set("requestId", requestId);
    c.header("X-Request-Id", requestId);

    const startedAt = Date.now();
    await next();
    const durationMs = Date.now() - startedAt;

    logger.info("http.request", {
      requestId,
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs,
    });
  });

  app.get("/healthz", (c) => {
    const payload = ServiceHealthSchema.parse({
      service: "outpost-api",
      status: "ok",
      version: "0.1.0",
      timestamp: new Date().toISOString(),
      aiMode: "claude-desktop-mcp-no-backend-llm",
    });

    return c.json(payload, 200);
  });

  app.get("/readyz", async (c) => {
    const configured = {
      supabaseConfigured: Boolean(
        env.SUPABASE_URL && env.SUPABASE_ANON_KEY && env.SUPABASE_SERVICE_ROLE_KEY,
      ),
      agentsConfigured: Boolean(env.AGENTS_SERVICE_URL),
      agentsInternalTokenConfigured: Boolean(env.AGENTS_INTERNAL_TOKEN),
      mcpOAuthConfigured: Boolean(oauth?.service),
    };
    let live: Record<string, boolean> = {};
    try {
      live = readinessCheck ? await readinessCheck() : {};
    } catch (error) {
      logger.warn("readiness.check_failed", {
        message: error instanceof Error ? error.message : String(error),
      });
      live = { dependencyProbe: false };
    }
    const ready = Object.values(configured).every(Boolean) && Object.values(live).every(Boolean);
    return c.json(
      {
        service: "outpost-api",
        environment: env.NODE_ENV,
        dependencies: {
          ...configured,
          ...live,
        },
        mcpEndpoint: "/mcp",
        oauthIssuer: env.MCP_OAUTH_ISSUER,
        mcpBoundary: OUTPOST_MCP_BOUNDARY,
      },
      ready ? 200 : 503,
    );
  });

  app.get("/api/v1/architecture", (c) => {
    return c.json(
      {
        product: "Outpost",
        reasoningLayer: "claude-desktop-subscription",
        backendLlmRequired: false,
        mcp: OUTPOST_MCP_BOUNDARY,
        specialists: SPECIALIST_IDS,
      },
      200,
    );
  });

  const logSecurityEvent = (event: string, fields: Record<string, unknown>) => {
    logger.info(event, fields);
  };
  registerOnboardingRoutes(app, onboarding ?? {});
  registerContentRoutes(app, content ?? {});
  registerMemoryRoutes(app, memory ?? {});
  registerAgentsRoutes(app, agents ?? {});
  registerWorkflowRoutes(app, workflows ?? {});
  registerSuggestionRoutes(app, suggestions ?? {});
  registerAnalyticsRoutes(app, analytics ?? {});
  registerOAuthRoutes(app, {
    issuer: env.MCP_OAUTH_ISSUER,
    webOrigin: env.WEB_ORIGIN,
    service: oauth?.service,
    auth: oauth?.auth,
    limiter: oauth?.limiter,
    logSecurityEvent,
  });
  registerMcpRoutes(app, {
    issuer: env.MCP_OAUTH_ISSUER,
    webOrigin: env.WEB_ORIGIN,
    logSecurityEvent,
    ...mcp,
  });

  app.notFound((c) => {
    const body = ApiErrorEnvelopeSchema.parse({
      error: {
        code: "NOT_FOUND",
        message: `Route not found: ${c.req.method} ${c.req.path}`,
        requestId: c.get("requestId"),
      },
    });
    return c.json(body, 404);
  });

  app.onError((err, c) => {
    // Errors thrown by middleware registered before the request-ID
    // middleware have no stored ID yet; fall back like the 429/413 paths.
    const requestId = c.get("requestId") ?? c.req.header("x-request-id") ?? randomUUID();
    logger.error("http.unhandled_error", {
      requestId,
      message: err.message,
    });

    const body = ApiErrorEnvelopeSchema.parse({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "An unexpected error occurred.",
        requestId,
      },
    });
    return c.json(body, 500);
  });

  return app;
}

let cachedProductionApp: Hono<{ Variables: AppVariables }> | undefined;

async function getProductionApp(): Promise<Hono<{ Variables: AppVariables }>> {
  if (!cachedProductionApp) {
    const [{ parseApiEnv }, { createProductionApp }] = await Promise.all([
      import("@outpost/config"),
      import("./index.js"),
    ]);
    cachedProductionApp = createProductionApp(parseApiEnv(globalThis.process.env));
  }
  return cachedProductionApp;
}

// Default export for Vercel's zero-config Hono runtime; lazy so importing
// createApp in unit tests never triggers production env parsing.
const vercelApp = new Hono();
vercelApp.all("*", async (c) => {
  const app = await getProductionApp();
  return app.fetch(c.req.raw);
});

export default vercelApp;
