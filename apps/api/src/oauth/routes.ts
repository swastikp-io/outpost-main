import type { Context, Hono } from "hono";
import { z } from "zod";
import type { AuthVerifier } from "../onboarding/auth.js";
import { OnboardingDomainError } from "../onboarding/errors.js";
import { OAuthDomainError } from "./store.js";
import { SUPPORTED_SCOPES, type OAuthService } from "./service.js";
import { FixedWindowRateLimiter } from "./rateLimit.js";

export const OAUTH_ENDPOINT_RATE_LIMIT = {
  limit: 30,
  windowMs: 60_000,
} as const;

export function createOAuthRateLimiter(): FixedWindowRateLimiter {
  return new FixedWindowRateLimiter(OAUTH_ENDPOINT_RATE_LIMIT);
}

export interface OAuthDeps {
  issuer: string;
  webOrigin: string;
  service?: OAuthService | undefined;
  auth?: AuthVerifier | undefined;
  /** Defaults to a shared 30/min limiter used for OAuth endpoints. */
  limiter?: FixedWindowRateLimiter | undefined;
  logSecurityEvent?: ((event: string, fields: Record<string, unknown>) => void) | undefined;
}

type OAuthContext = Context<{ Variables: { requestId: string } }>;

const ApproveInputSchema = z.object({
  clientId: z.string().min(1),
  redirectUri: z.url(),
  responseType: z.string().default("code"),
  scope: z.string().max(500).optional(),
  state: z.string().max(1000).optional(),
  codeChallenge: z.string().min(1),
  codeChallengeMethod: z.string().default("S256"),
  resource: z.string().max(500).optional(),
});

const ERROR_STATUS: Record<OAuthDomainError["code"], number> = {
  invalid_request: 400,
  invalid_client: 401,
  invalid_grant: 400,
  unauthorized_client: 400,
  unsupported_grant_type: 400,
  invalid_scope: 400,
  invalid_target: 400,
  access_denied: 403,
  server_error: 500,
};

export function registerOAuthRoutes(
  app: Hono<{ Variables: { requestId: string } }>,
  deps: OAuthDeps,
): void {
  const issuer = deps.issuer.replace(/\/+$/, "");
  const limiter = deps.limiter ?? createOAuthRateLimiter();
  const log = deps.logSecurityEvent ?? (() => undefined);

  function oauthError(c: OAuthContext, code: string, description: string, status: number) {
    c.header("Cache-Control", "no-store");
    return c.json({ error: code, error_description: description }, status as 400);
  }

  function handleError(c: OAuthContext, error: unknown): Response {
    if (error instanceof OAuthDomainError) {
      log("oauth.error", { code: error.code, requestId: c.get("requestId") });
      return oauthError(c, error.code, error.message, ERROR_STATUS[error.code]);
    }
    throw error;
  }

  function clientIp(c: OAuthContext): string {
    const forwarded = c.req.header("x-forwarded-for");
    return forwarded?.split(",")[0]?.trim() ?? "unknown";
  }

  function notConfigured(c: OAuthContext): Response {
    return oauthError(c, "server_error", "OAuth is not configured on this server.", 503);
  }

  const protectedResourceMetadata = {
    resource: issuer,
    authorization_servers: [issuer],
    scopes_supported: SUPPORTED_SCOPES,
    bearer_methods_supported: ["header"],
  };

  app.get("/.well-known/oauth-protected-resource", (c) => {
    return c.json(protectedResourceMetadata);
  });

  app.get("/.well-known/oauth-protected-resource/mcp", (c) => {
    return c.json(protectedResourceMetadata);
  });

  app.get("/.well-known/oauth-authorization-server", (c) => {
    return c.json({
      issuer,
      authorization_endpoint: `${deps.webOrigin.replace(/\/+$/, "")}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      registration_endpoint: `${issuer}/oauth/register`,
      revocation_endpoint: `${issuer}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      scopes_supported: SUPPORTED_SCOPES,
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
      revocation_endpoint_auth_methods_supported: [
        "none",
        "client_secret_post",
        "client_secret_basic",
      ],
    });
  });

  // Direct hits on the API authorize URL bounce to the web consent app,
  // preserving every OAuth query parameter.
  app.get("/oauth/authorize", (c) => {
    const query = c.req.url.includes("?") ? c.req.url.slice(c.req.url.indexOf("?")) : "";
    return c.redirect(`${deps.webOrigin.replace(/\/+$/, "")}/oauth/authorize${query}`, 302);
  });

  app.post("/oauth/register", async (c) => {
    if (!deps.service) return notConfigured(c);
    if (!limiter.take(`register:${clientIp(c)}`)) {
      return oauthError(c, "invalid_request", "Too many registration requests.", 429);
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return oauthError(c, "invalid_request", "Request body must be valid JSON.", 400);
    }
    try {
      const { client, clientSecret } = await deps.service.registerClient(body);
      log("oauth.client_registered", { clientId: client.clientId });
      c.header("Cache-Control", "no-store");
      return c.json(
        {
          client_id: client.clientId,
          ...(clientSecret ? { client_secret: clientSecret } : {}),
          client_name: client.clientName,
          redirect_uris: client.redirectUris,
          scope: client.scope,
          grant_types: client.grantTypes,
          response_types: ["code"],
          token_endpoint_auth_method: client.tokenEndpointAuthMethod,
        },
        201,
      );
    } catch (error) {
      return handleError(c, error);
    }
  });

  app.get("/oauth/client-info", async (c) => {
    if (!deps.service) return notConfigured(c);
    if (!limiter.take(`client-info:${clientIp(c)}`)) {
      c.header("Retry-After", "60");
      return oauthError(c, "invalid_request", "Too many client info requests.", 429);
    }
    const clientId = c.req.query("client_id") ?? "";
    const info = await deps.service.clientInfo(clientId);
    if (!info) return oauthError(c, "invalid_client", "Unknown client_id.", 404);
    return c.json({
      client_name: info.clientName,
      scope: info.scope,
      redirect_uris: info.redirectUris,
    });
  });

  app.post("/oauth/authorize/approve", async (c) => {
    if (!deps.service || !deps.auth) return notConfigured(c);
    const header = c.req.header("authorization") ?? "";
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    if (!match) {
      return oauthError(c, "access_denied", "Sign in to Outpost first.", 401);
    }
    let userId: string;
    try {
      userId = (await deps.auth.verifyAccessToken(match[1] ?? "")).userId;
    } catch (error) {
      if (error instanceof OnboardingDomainError) {
        return oauthError(c, "access_denied", error.message, 401);
      }
      throw error;
    }
    if (!limiter.take(`authorize:${userId}`)) {
      return oauthError(c, "invalid_request", "Too many authorization requests.", 429);
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return oauthError(c, "invalid_request", "Request body must be valid JSON.", 400);
    }
    const parsed = ApproveInputSchema.safeParse(body);
    if (!parsed.success) {
      return oauthError(c, "invalid_request", "Invalid authorization request.", 400);
    }
    try {
      const { redirectUrl } = await deps.service.authorize(userId, {
        clientId: parsed.data.clientId,
        redirectUri: parsed.data.redirectUri,
        responseType: parsed.data.responseType,
        scope: parsed.data.scope,
        state: parsed.data.state,
        codeChallenge: parsed.data.codeChallenge,
        codeChallengeMethod: parsed.data.codeChallengeMethod,
        resource: parsed.data.resource,
      });
      log("oauth.authorized", { userId, clientId: parsed.data.clientId });
      return c.json({ redirectUrl });
    } catch (error) {
      return handleError(c, error);
    }
  });

  function parseBasicAuth(c: OAuthContext): {
    present: boolean;
    malformed?: boolean;
    clientId?: string;
    clientSecret?: string;
  } {
    const header = c.req.header("authorization");
    if (header === undefined) return { present: false };
    const trimmed = header.trim();
    if (!/^Basic\s+/i.test(trimmed)) return { present: false };
    const encoded = trimmed.replace(/^Basic\s+/i, "");
    if (!encoded || !/^[A-Za-z0-9+/=]+$/.test(encoded)) {
      return { present: true, malformed: true };
    }
    const decoded = Buffer.from(encoded, "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    if (separator < 0) return { present: true, malformed: true };
    try {
      return {
        present: true,
        clientId: decodeURIComponent(decoded.slice(0, separator)),
        clientSecret: decodeURIComponent(decoded.slice(separator + 1)),
      };
    } catch {
      return { present: true, malformed: true };
    }
  }

  function formField(form: Record<string, unknown>, name: string): string | undefined {
    const value = form[name];
    if (Array.isArray(value)) {
      throw new OAuthDomainError("invalid_request", `Duplicate ${name} parameter.`);
    }
    return typeof value === "string" ? value : undefined;
  }

  function extractClientCredentials(
    c: OAuthContext,
    form: Record<string, unknown>,
  ): { clientId: string | undefined; clientSecret: string | undefined } {
    const basic = parseBasicAuth(c);
    if (basic.malformed) {
      throw new OAuthDomainError("invalid_client", "Malformed Basic authentication header.");
    }
    const bodyClientId = formField(form, "client_id");
    const bodyClientSecret = formField(form, "client_secret");
    if (basic.present && bodyClientId !== undefined && basic.clientId !== bodyClientId) {
      throw new OAuthDomainError(
        "invalid_request",
        "Conflicting client_id values in Authorization header and request body.",
      );
    }
    if (
      basic.present &&
      bodyClientSecret !== undefined &&
      basic.clientSecret !== bodyClientSecret
    ) {
      throw new OAuthDomainError(
        "invalid_request",
        "Conflicting client_secret values in Authorization header and request body.",
      );
    }
    return {
      clientId: bodyClientId ?? basic.clientId,
      clientSecret: bodyClientSecret ?? basic.clientSecret,
    };
  }

  app.post("/oauth/token", async (c) => {
    if (!deps.service) return notConfigured(c);
    if (!limiter.take(`token:${clientIp(c)}`)) {
      c.header("Retry-After", "60");
      return oauthError(c, "invalid_request", "Too many token requests.", 429);
    }
    const form = await c.req.parseBody().catch(() => null);
    if (!form) return oauthError(c, "invalid_request", "Request body must be form-encoded.", 400);
    const field = (name: string) => formField(form, name);
    try {
      const { clientId, clientSecret } = extractClientCredentials(c, form);
      const grantType = field("grant_type") ?? "";
      if (!clientId) {
        throw new OAuthDomainError("invalid_client", "client_id is required.");
      }
      if (grantType === "authorization_code") {
        const grant = await deps.service.exchangeCode({
          code: field("code") ?? "",
          clientId,
          clientSecret,
          redirectUri: field("redirect_uri"),
          codeVerifier: field("code_verifier"),
          resource: field("resource"),
        });
        c.header("Cache-Control", "no-store");
        return c.json({
          access_token: grant.accessToken,
          token_type: grant.tokenType,
          expires_in: grant.expiresIn,
          refresh_token: grant.refreshToken,
          scope: grant.scope,
        });
      }
      if (grantType === "refresh_token") {
        const grant = await deps.service.refresh({
          refreshToken: field("refresh_token") ?? "",
          clientId,
          clientSecret,
        });
        c.header("Cache-Control", "no-store");
        return c.json({
          access_token: grant.accessToken,
          token_type: grant.tokenType,
          expires_in: grant.expiresIn,
          refresh_token: grant.refreshToken,
          scope: grant.scope,
        });
      }
      throw new OAuthDomainError(
        "unsupported_grant_type",
        "grant_type must be authorization_code or refresh_token.",
      );
    } catch (error) {
      return handleError(c, error);
    }
  });

  app.post("/oauth/revoke", async (c) => {
    if (!deps.service) return notConfigured(c);
    if (!limiter.take(`revoke:${clientIp(c)}`)) {
      c.header("Retry-After", "60");
      return oauthError(c, "invalid_request", "Too many revocation requests.", 429);
    }
    const form = await c.req.parseBody().catch(() => null);
    if (!form) return oauthError(c, "invalid_request", "Request body must be form-encoded.", 400);
    const field = (name: string) => formField(form, name);
    try {
      const { clientId, clientSecret } = extractClientCredentials(c, form);
      await deps.service.revoke({
        token: field("token") ?? "",
        clientId,
        clientSecret,
        tokenTypeHint: field("token_type_hint"),
      });
      log("oauth.token_revoked", { requestId: c.get("requestId"), clientId });
      c.header("Cache-Control", "no-store");
      return c.json({}, 200);
    } catch (error) {
      return handleError(c, error);
    }
  });
}

export const OAUTH_NOT_CONFIGURED = "SUPABASE_NOT_CONFIGURED" as const;
