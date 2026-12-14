import { randomUUID } from "node:crypto";
import { McpScopeSchema, type McpScope } from "@outpost/shared";
import { z } from "zod";
import {
  generateOpaqueToken,
  hashToken,
  hashesEqual,
  isValidCodeChallenge,
  isValidCodeVerifier,
  pkceChallengeS256,
} from "./token.js";
import {
  OAuthDomainError,
  type OAuthClientRecord,
  type OAuthStore,
  type TokenRecord,
} from "./store.js";

export const SUPPORTED_SCOPES: McpScope[] = [...McpScopeSchema.options];
export const CLIENT_COMPAT_SCOPES = new Set(["claudeai", "offline_access"]);
export const ACCESS_TOKEN_TTL_SECONDS = 3600;
const CODE_TTL_MS = 10 * 60 * 1000;
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface OAuthServiceOptions {
  /** Canonical resource identifier (also the issuer base URL). */
  issuer: string;
  now?: () => Date;
  newId?: () => string;
}

export interface McpPrincipal {
  userId: string;
  clientId: string;
  workspaceId: string;
  companyId: string;
  scopes: McpScope[];
  resource: string;
  expiresAt: string;
}

export interface TokenSet {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  scope: string;
  tokenType: "Bearer";
}

const RegisterClientInputSchema = z.object({
  client_name: z.string().trim().min(1).max(200).optional(),
  redirect_uris: z.array(z.url()).min(1).max(10),
  scope: z.string().max(500).optional(),
  grant_types: z.array(z.string()).max(10).optional(),
  response_types: z.array(z.string()).max(5).optional(),
  token_endpoint_auth_method: z
    .enum(["none", "client_secret_post", "client_secret_basic"])
    .optional(),
});

export interface AuthorizeInput {
  clientId: string;
  redirectUri: string;
  responseType: string;
  scope: string | undefined;
  state: string | undefined;
  codeChallenge: string;
  codeChallengeMethod: string;
  resource: string | undefined;
}

function parseScopes(scope: string | undefined): string[] {
  if (!scope) return [];
  return [...new Set(scope.split(/\s+/).filter((part) => part !== ""))];
}

function normalizeResource(value: string): string {
  return value.replace(/\/+$/, "").toLowerCase();
}

function isValidRedirectUri(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash !== "") return false;
  if (url.protocol === "https:") return true;
  // Plain-http loopback redirects are allowed for native/desktop clients (RFC 8252).
  return (
    url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]")
  );
}

/**
 * OAuth 2.1 authorization server bridging Claude Desktop (or any MCP client)
 * to Outpost's Supabase identity. Supabase authenticates the human in the web
 * app; this service owns clients, PKCE codes, and opaque hashed tokens —
 * Supabase access tokens are never accepted at the MCP resource endpoint.
 */
export class OAuthService {
  private readonly now: () => Date;
  private readonly newId: () => string;
  readonly resource: string;

  constructor(
    private readonly store: OAuthStore,
    private readonly options: OAuthServiceOptions,
  ) {
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? randomUUID;
    this.resource = options.issuer.replace(/\/+$/, "");
  }

  private assertResource(resource: string | undefined): void {
    if (resource === undefined || resource === "") return;
    const normalized = normalizeResource(resource);
    const expected = normalizeResource(this.resource);
    if (normalized === expected || normalized === `${expected}/mcp`) return;
    throw new OAuthDomainError("invalid_target", "Resource does not match this server.");
  }

  private grantedScope(client: OAuthClientRecord, requested: string | undefined): string {
    const supported = new Set<string>(SUPPORTED_SCOPES);
    const clientScopes = parseScopes(client.scope).filter((scope) => supported.has(scope));
    // Claude connectors may send client-level compatibility tokens (e.g.
    // `claudeai`, `offline_access`); strip those so they map to the client's
    // Outpost scopes while genuinely unknown/unpermitted scopes still fail.
    const requestedScopes = parseScopes(requested).filter(
      (scope) => !CLIENT_COMPAT_SCOPES.has(scope),
    );
    const effective = requestedScopes.length > 0 ? requestedScopes : clientScopes;
    for (const scope of effective) {
      if (!supported.has(scope) || !clientScopes.includes(scope)) {
        throw new OAuthDomainError("invalid_scope", `Scope is not permitted: ${scope}`);
      }
    }
    return effective.join(" ");
  }

  private authenticateClient(client: OAuthClientRecord, clientSecret: string | undefined): void {
    if (client.tokenEndpointAuthMethod === "none") return;
    if (!clientSecret || !client.clientSecretHash) {
      throw new OAuthDomainError("invalid_client", "Client authentication failed.");
    }
    if (!hashesEqual(hashToken(clientSecret), client.clientSecretHash)) {
      throw new OAuthDomainError("invalid_client", "Client authentication failed.");
    }
  }

  async registerClient(input: unknown): Promise<{
    client: OAuthClientRecord;
    clientSecret: string | null;
  }> {
    const parsed = RegisterClientInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new OAuthDomainError("invalid_request", "Invalid client registration request.");
    }
    const data = parsed.data;
    if (data.response_types !== undefined && !data.response_types.includes("code")) {
      throw new OAuthDomainError(
        "invalid_request",
        "Only the authorization_code flow is supported.",
      );
    }
    for (const redirectUri of data.redirect_uris) {
      if (!isValidRedirectUri(redirectUri)) {
        throw new OAuthDomainError(
          "invalid_request",
          "Redirect URIs must be https or loopback http without a fragment.",
        );
      }
    }
    const requestedScopes = parseScopes(data.scope).filter(
      (scope) => !CLIENT_COMPAT_SCOPES.has(scope),
    );
    for (const scope of requestedScopes) {
      if (!(SUPPORTED_SCOPES as string[]).includes(scope)) {
        throw new OAuthDomainError("invalid_scope", `Unsupported scope: ${scope}`);
      }
    }
    const authMethod = data.token_endpoint_auth_method ?? "none";
    const clientSecret = authMethod === "none" ? null : generateOpaqueToken("ocs_");
    const record: OAuthClientRecord = {
      clientId: this.newId(),
      clientSecretHash: clientSecret ? hashToken(clientSecret) : null,
      clientName: data.client_name ?? "MCP client",
      redirectUris: data.redirect_uris,
      scope: requestedScopes.length > 0 ? requestedScopes.join(" ") : SUPPORTED_SCOPES.join(" "),
      grantTypes: data.grant_types ?? ["authorization_code", "refresh_token"],
      tokenEndpointAuthMethod: authMethod,
      createdAt: this.now().toISOString(),
    };
    const client = await this.store.createClient(record);
    return { client, clientSecret };
  }

  async clientInfo(
    clientId: string,
  ): Promise<{ clientName: string; scope: string; redirectUris: string[] } | null> {
    const client = await this.store.getClient(clientId);
    if (!client) return null;
    return {
      clientName: client.clientName,
      scope: client.scope,
      redirectUris: [...client.redirectUris],
    };
  }

  async authorize(userId: string, input: AuthorizeInput): Promise<{ redirectUrl: string }> {
    if (input.responseType !== "code") {
      throw new OAuthDomainError("unsupported_grant_type", "Only response_type=code is supported.");
    }
    const client = await this.store.getClient(input.clientId);
    if (!client) {
      throw new OAuthDomainError("invalid_client", "Unknown client_id.");
    }
    if (!client.redirectUris.includes(input.redirectUri)) {
      throw new OAuthDomainError(
        "invalid_request",
        "Redirect URI is not registered for this client.",
      );
    }
    if (input.codeChallengeMethod !== "S256" || !isValidCodeChallenge(input.codeChallenge)) {
      throw new OAuthDomainError("invalid_request", "PKCE with S256 code_challenge is required.");
    }
    this.assertResource(input.resource);
    const scope = this.grantedScope(client, input.scope);

    const tenant = await this.store.resolveTenant(userId);
    if (!tenant?.onboardingCompleted) {
      throw new OAuthDomainError(
        "access_denied",
        "Complete company onboarding in Outpost before connecting Claude.",
      );
    }

    const code = generateOpaqueToken("oac_");
    const now = this.now();
    await this.store.createCode({
      codeHash: hashToken(code),
      clientId: client.clientId,
      userId,
      workspaceId: tenant.workspaceId,
      companyId: tenant.companyId,
      scope,
      redirectUri: input.redirectUri,
      codeChallenge: input.codeChallenge,
      codeChallengeMethod: "S256",
      resource: this.resource,
      expiresAt: new Date(now.getTime() + CODE_TTL_MS).toISOString(),
      usedAt: null,
      createdAt: now.toISOString(),
    });
    const url = new URL(input.redirectUri);
    url.searchParams.set("code", code);
    if (input.state !== undefined && input.state !== "") {
      url.searchParams.set("state", input.state);
    }
    return { redirectUrl: url.toString() };
  }

  private async issueTokens(
    base: Omit<
      TokenRecord,
      | "id"
      | "accessTokenHash"
      | "refreshTokenHash"
      | "accessExpiresAt"
      | "refreshExpiresAt"
      | "revokedAt"
      | "createdAt"
    >,
  ): Promise<TokenSet> {
    const now = this.now();
    const accessToken = generateOpaqueToken("oat_");
    const refreshToken = generateOpaqueToken("ort_");
    const record: TokenRecord = {
      ...base,
      id: this.newId(),
      accessTokenHash: hashToken(accessToken),
      refreshTokenHash: hashToken(refreshToken),
      accessExpiresAt: new Date(now.getTime() + ACCESS_TOKEN_TTL_SECONDS * 1000).toISOString(),
      refreshExpiresAt: new Date(now.getTime() + REFRESH_TTL_MS).toISOString(),
      revokedAt: null,
      createdAt: now.toISOString(),
    };
    await this.store.createToken(record);
    return {
      accessToken,
      refreshToken,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      scope: base.scope,
      tokenType: "Bearer",
    };
  }

  async exchangeCode(input: {
    code: string;
    clientId: string;
    clientSecret: string | undefined;
    redirectUri: string | undefined;
    codeVerifier: string | undefined;
    resource: string | undefined;
  }): Promise<TokenSet> {
    const client = await this.store.getClient(input.clientId);
    if (!client) throw new OAuthDomainError("invalid_client", "Unknown client_id.");
    this.authenticateClient(client, input.clientSecret);
    this.assertResource(input.resource);
    if (!input.code) {
      throw new OAuthDomainError("invalid_request", "code is required.");
    }
    if (!input.redirectUri) {
      throw new OAuthDomainError(
        "invalid_request",
        "redirect_uri is required for authorization_code exchange.",
      );
    }

    // Atomically consume before verifying bindings/PKCE so concurrent exchanges
    // can succeed at most once and failed PKCE attempts cannot leave the code reusable.
    const code = await this.store.consumeCode(hashToken(input.code), this.now().toISOString());
    if (!code) {
      throw new OAuthDomainError(
        "invalid_grant",
        "Authorization code is invalid, expired, or already used.",
      );
    }
    if (code.clientId !== client.clientId) {
      throw new OAuthDomainError(
        "invalid_grant",
        "Authorization code was issued to another client.",
      );
    }
    if (
      input.redirectUri !== code.redirectUri ||
      !client.redirectUris.includes(input.redirectUri)
    ) {
      throw new OAuthDomainError(
        "invalid_grant",
        "Redirect URI does not match the authorization request.",
      );
    }
    if (!input.codeVerifier || !isValidCodeVerifier(input.codeVerifier)) {
      throw new OAuthDomainError("invalid_request", "A valid PKCE code_verifier is required.");
    }
    if (!hashesEqual(pkceChallengeS256(input.codeVerifier), code.codeChallenge)) {
      throw new OAuthDomainError("invalid_grant", "PKCE verification failed.");
    }

    return this.issueTokens({
      familyId: this.newId(),
      clientId: client.clientId,
      userId: code.userId,
      workspaceId: code.workspaceId,
      companyId: code.companyId,
      scope: code.scope,
      resource: code.resource ?? this.resource,
    });
  }

  async refresh(input: {
    refreshToken: string;
    clientId: string;
    clientSecret: string | undefined;
  }): Promise<TokenSet> {
    const client = await this.store.getClient(input.clientId);
    if (!client) throw new OAuthDomainError("invalid_client", "Unknown client_id.");
    this.authenticateClient(client, input.clientSecret);

    const token = await this.store.getTokenByRefreshHash(hashToken(input.refreshToken));
    if (!token) {
      throw new OAuthDomainError("invalid_grant", "Refresh token is invalid.");
    }
    if (token.revokedAt !== null) {
      // Reuse of a rotated refresh token: treat the whole family as compromised.
      await this.store.revokeTokenFamily(token.familyId, this.now().toISOString());
      throw new OAuthDomainError("invalid_grant", "Refresh token has been revoked.");
    }
    if (
      token.refreshExpiresAt === null ||
      new Date(token.refreshExpiresAt).getTime() <= this.now().getTime()
    ) {
      throw new OAuthDomainError("invalid_grant", "Refresh token has expired.");
    }
    if (token.clientId !== client.clientId) {
      throw new OAuthDomainError("invalid_grant", "Refresh token was issued to another client.");
    }

    await this.store.revokeToken(token.id, this.now().toISOString());
    return this.issueTokens({
      familyId: token.familyId,
      clientId: token.clientId,
      userId: token.userId,
      workspaceId: token.workspaceId,
      companyId: token.companyId,
      scope: token.scope,
      resource: token.resource ?? this.resource,
    });
  }

  async revoke(input: {
    token: string;
    clientId: string | undefined;
    clientSecret?: string | undefined;
    tokenTypeHint?: string | undefined;
  }): Promise<void> {
    if (!input.clientId) {
      throw new OAuthDomainError("invalid_client", "client_id is required.");
    }
    const client = await this.store.getClient(input.clientId);
    if (!client) {
      throw new OAuthDomainError("invalid_client", "Unknown client_id.");
    }
    this.authenticateClient(client, input.clientSecret);
    if (!input.token || input.token.trim() === "") {
      throw new OAuthDomainError("invalid_request", "token is required.");
    }

    const hash = hashToken(input.token);
    const token =
      input.tokenTypeHint === "refresh_token"
        ? ((await this.store.getTokenByRefreshHash(hash)) ??
          (await this.store.getTokenByAccessHash(hash)))
        : ((await this.store.getTokenByAccessHash(hash)) ??
          (await this.store.getTokenByRefreshHash(hash)));
    if (!token) {
      // RFC 7009 §2.2: once the client is authenticated, unknown/invalid tokens succeed cleanly.
      return;
    }
    if (token.clientId !== client.clientId) {
      throw new OAuthDomainError("invalid_grant", "Token was issued to another client.");
    }
    await this.store.revokeTokenFamily(token.familyId, this.now().toISOString());
  }

  async validateAccessToken(plainToken: string): Promise<McpPrincipal | null> {
    if (plainToken.trim() === "") return null;
    const token = await this.store.getTokenByAccessHash(hashToken(plainToken));
    if (token?.revokedAt !== null) return null;
    if (new Date(token.accessExpiresAt).getTime() <= this.now().getTime()) return null;
    const resource = token.resource ?? this.resource;
    if (normalizeResource(resource) !== normalizeResource(this.resource)) return null;
    const scopes = parseScopes(token.scope).filter((scope) =>
      (SUPPORTED_SCOPES as string[]).includes(scope),
    ) as McpScope[];
    return {
      userId: token.userId,
      clientId: token.clientId,
      workspaceId: token.workspaceId,
      companyId: token.companyId,
      scopes,
      resource: this.resource,
      expiresAt: token.accessExpiresAt,
    };
  }
}
