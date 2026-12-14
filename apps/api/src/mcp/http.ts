import type { Context, Hono } from "hono";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { ContentService } from "../content/service.js";
import type { MemoryService } from "../memory/service.js";
import type { OnboardingStore } from "../onboarding/store.js";
import { FixedWindowRateLimiter } from "../oauth/rateLimit.js";
import type { McpPrincipal, OAuthService } from "../oauth/service.js";
import type { AnalyticsService } from "../analytics/service.js";
import type { SuggestionService } from "../suggestions/service.js";
import type { WorkflowOrchestrator } from "../workflows/orchestrator.js";
import { createOutpostMcpServer } from "./boundary.js";
import { OUTPOST_MCP_ICON_PNG } from "./icon.js";
import type { McpAuditRecord } from "./tools.js";

export const MCP_PRINCIPAL_RATE_LIMIT = {
  limit: 120,
  windowMs: 60_000,
} as const;

/**
 * Creates the per-principal in-memory rate limiter (120 requests/minute).
 * Must be instantiated once and shared across requests (single-instance only).
 */
export function createMcpPrincipalRateLimiter(): FixedWindowRateLimiter {
  return new FixedWindowRateLimiter(MCP_PRINCIPAL_RATE_LIMIT);
}

export interface McpHttpDeps {
  oauth?: OAuthService;
  content?: ContentService;
  onboarding?: OnboardingStore;
  memory?: MemoryService;
  workflows?: WorkflowOrchestrator | undefined;
  suggestions?: SuggestionService | undefined;
  analytics?: AnalyticsService | undefined;
  issuer: string;
  webOrigin: string;
  limiter?: FixedWindowRateLimiter;
  logSecurityEvent?: (event: string, fields: Record<string, unknown>) => void;
  recordAudit?: ((audit: McpAuditRecord) => Promise<void>) | undefined;
}

export type McpHttpHandlerDeps = McpHttpDeps & {
  limiter: FixedWindowRateLimiter;
};

type McpContext = Context<{ Variables: { requestId: string } }>;

function jsonRpcError(
  c: McpContext,
  status: number,
  code: number,
  message: string,
  headers?: Record<string, string>,
) {
  if (headers) {
    for (const [name, value] of Object.entries(headers)) c.header(name, value);
  }
  return c.json({ jsonrpc: "2.0", id: null, error: { code, message } }, status as 401);
}

function allowedHostsFor(issuer: string): string[] {
  const hosts = new Set<string>(["localhost", "localhost:8787", "127.0.0.1", "127.0.0.1:8787"]);
  try {
    const url = new URL(issuer);
    hosts.add(url.host);
    hosts.add(url.hostname);
  } catch {
    // Issuer misconfiguration surfaces as DNS-rebinding rejection, not a crash.
  }
  return [...hosts];
}

/**
 * Authenticates one MCP HTTP request with an Outpost OAuth access token
 * (issued by our authorization server — Supabase tokens are not accepted),
 * applies per-principal rate limiting, then hands the request to a fresh
 * stateless Streamable HTTP transport + tool server for this principal.
 */
export async function handleMcpRequest(c: McpContext, deps: McpHttpDeps): Promise<Response> {
  const issuer = deps.issuer.replace(/\/+$/, "");
  const requestId = c.get("requestId");
  if (!deps.oauth || !deps.content || !deps.onboarding || !deps.memory) {
    return jsonRpcError(c, 503, -32000, "MCP server is not configured.", {
      "X-Request-Id": requestId,
    });
  }
  if (!deps.limiter) {
    throw new Error(
      "MCP principal rate limiter must be instantiated once and shared across requests.",
    );
  }

  const header = c.req.header("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1] ?? "";
  const principal: McpPrincipal | null =
    token === "" ? null : await deps.oauth.validateAccessToken(token);
  if (!principal) {
    deps.logSecurityEvent?.("mcp.unauthorized", { requestId });
    return jsonRpcError(c, 401, -32001, "Unauthorized: a valid Outpost access token is required.", {
      "WWW-Authenticate": `Bearer resource_metadata="${issuer}/.well-known/oauth-protected-resource"`,
      "X-Request-Id": requestId,
    });
  }

  if (!deps.limiter.take(`${principal.userId}:${principal.clientId}`)) {
    deps.logSecurityEvent?.("mcp.rate_limited", {
      requestId,
      userId: principal.userId,
      clientId: principal.clientId,
    });
    return jsonRpcError(c, 429, -32000, "Rate limit exceeded. Try again shortly.", {
      "Retry-After": "60",
      "X-Request-Id": requestId,
    });
  }

  const iconUrl = `${deps.issuer.replace(/\/+$/, "")}/mcp/icon.png`;
  const server = createOutpostMcpServer(
    {
      content: deps.content,
      onboarding: deps.onboarding,
      memory: deps.memory,
      principal,
      workflows: deps.workflows,
      suggestions: deps.suggestions,
      analytics: deps.analytics,
      logEvent: deps.logSecurityEvent,
      recordAudit: deps.recordAudit,
    },
    { iconUrl },
  );
  // SDK 1.32 deprecates built-in DNS-rebinding options in favor of external
  // middleware; validate Host/Origin here before handing off to the transport.
  const host = c.req.header("host") ?? "";
  const allowedHosts = allowedHostsFor(deps.issuer);
  const hostname = host.split(":")[0] ?? "";
  if (!allowedHosts.includes(host) && !allowedHosts.includes(hostname)) {
    deps.logSecurityEvent?.("mcp.invalid_host", { requestId, host });
    return jsonRpcError(c, 403, -32000, "Invalid Host header.", { "X-Request-Id": requestId });
  }
  const origin = c.req.header("origin");
  const allowedOrigins = [deps.webOrigin.replace(/\/+$/, ""), deps.issuer.replace(/\/+$/, "")];
  if (origin !== undefined && !allowedOrigins.includes(origin.replace(/\/+$/, ""))) {
    deps.logSecurityEvent?.("mcp.invalid_origin", { requestId, origin });
    return jsonRpcError(c, 403, -32000, "Invalid Origin header.", { "X-Request-Id": requestId });
  }

  // Omitting sessionIdGenerator selects stateless mode in the SDK.
  const transport = new WebStandardStreamableHTTPServerTransport({});
  await server.connect(transport);
  return transport.handleRequest(c.req.raw);
}

export function registerMcpRoutes(
  app: Hono<{ Variables: { requestId: string } }>,
  deps: McpHttpDeps,
): void {
  // Instantiate one shared per-principal limiter for this app instance.
  const resolvedDeps: McpHttpHandlerDeps = {
    ...deps,
    limiter: deps.limiter ?? createMcpPrincipalRateLimiter(),
  };
  app.get("/mcp/icon.png", () => {
    return new Response(OUTPOST_MCP_ICON_PNG, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=86400",
      },
    });
  });
  app.all("/mcp", async (c) => handleMcpRequest(c, resolvedDeps));
}
