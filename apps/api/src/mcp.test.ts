import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseApiEnv } from "@outpost/config";
import type { ContentItem } from "@outpost/shared";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { ContentService } from "./content/service.js";
import { createProductionApp } from "./index.js";
import { handleMcpRequest } from "./mcp/http.js";
import { MemoryService } from "./memory/service.js";
import { FixedWindowRateLimiter } from "./oauth/rateLimit.js";
import { OAuthService, SUPPORTED_SCOPES } from "./oauth/service.js";
import type { OAuthStore } from "./oauth/store.js";
import { hashToken, pkceChallengeS256 } from "./oauth/token.js";
import { registerGracefulShutdown } from "./shutdown.js";
import {
  CO_A,
  FakeAuth,
  FakeOnboardingStore,
  InMemoryContentRepository,
  InMemoryMemoryRepository,
  InMemoryOAuthStore,
  ISSUER,
  makeStack,
  REDIRECT,
  USER_A,
  USER_B,
  USER_INCOMPLETE,
  USER_MEMBER,
  USER_VIEWER,
  VERIFIER,
} from "./testing/fakes.js";

async function issueGrant(
  oauth: OAuthService,
  userId: string,
  options?: {
    scope?: string;
    redirectUris?: string[];
    redirectUri?: string;
    tokenEndpointAuthMethod?: "none" | "client_secret_post" | "client_secret_basic";
  },
): Promise<{
  accessToken: string;
  refreshToken: string;
  clientId: string;
  clientSecret: string | null;
}> {
  const redirectUris = options?.redirectUris ?? [REDIRECT];
  const redirectUri = options?.redirectUri ?? redirectUris[0] ?? REDIRECT;
  const { client, clientSecret } = await oauth.registerClient({
    client_name: "Claude Test",
    redirect_uris: redirectUris,
    ...(options?.scope ? { scope: options.scope } : {}),
    ...(options?.tokenEndpointAuthMethod
      ? { token_endpoint_auth_method: options.tokenEndpointAuthMethod }
      : {}),
  });
  const { redirectUrl } = await oauth.authorize(userId, {
    clientId: client.clientId,
    redirectUri,
    responseType: "code",
    scope: options?.scope,
    state: "state-1",
    codeChallenge: pkceChallengeS256(VERIFIER),
    codeChallengeMethod: "S256",
    resource: ISSUER,
  });
  const code = new URL(redirectUrl).searchParams.get("code") ?? "";
  const grant = await oauth.exchangeCode({
    code,
    clientId: client.clientId,
    clientSecret: clientSecret ?? undefined,
    redirectUri,
    codeVerifier: VERIFIER,
    resource: ISSUER,
  });
  return {
    accessToken: grant.accessToken,
    refreshToken: grant.refreshToken,
    clientId: client.clientId,
    clientSecret,
  };
}

async function issueToken(oauth: OAuthService, userId: string, scope?: string): Promise<string> {
  const grant = await issueGrant(oauth, userId, scope ? { scope } : undefined);
  return grant.accessToken;
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number | string;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

function parseBody(text: string): JsonRpcResponse {
  try {
    return JSON.parse(text) as JsonRpcResponse;
  } catch {
    const dataLines = text
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim());
    const last = dataLines[dataLines.length - 1] ?? "{}";
    return JSON.parse(last) as JsonRpcResponse;
  }
}

async function rpc(
  app: ReturnType<typeof makeStack>["app"],
  token: string | undefined,
  method: string,
  params: Record<string, unknown>,
  id = 1,
): Promise<{ status: number; headers: Headers; body: JsonRpcResponse }> {
  const res = await app.request("http://localhost:8787/mcp", {
    method: "POST",
    headers: {
      host: "localhost:8787",
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  return { status: res.status, headers: res.headers, body: parseBody(await res.text()) };
}

async function callTool(
  app: ReturnType<typeof makeStack>["app"],
  token: string,
  name: string,
  args: Record<string, unknown> = {},
) {
  return rpc(app, token, "tools/call", { name, arguments: args });
}

describe("OAuthService", () => {
  it("registers public and confidential clients with hashed secrets", async () => {
    const { oauth, oauthStore } = makeStack();
    const pub = await oauth.registerClient({
      client_name: "Claude Desktop",
      redirect_uris: [REDIRECT],
    });
    expect(pub.clientSecret).toBeNull();
    const conf = await oauth.registerClient({
      client_name: "Confidential",
      redirect_uris: ["https://example.com/cb"],
      token_endpoint_auth_method: "client_secret_post",
    });
    expect(conf.clientSecret).not.toBeNull();
    const stored = await oauthStore.getClient(conf.client.clientId);
    expect(stored?.clientSecretHash).not.toBe(conf.clientSecret);
    expect(stored?.clientSecretHash).toBe(hashToken(conf.clientSecret ?? ""));
  });

  it("rejects bad redirect URIs, plain PKCE, and out-of-scope requests", async () => {
    const { oauth } = makeStack();
    const { client } = await oauth.registerClient({
      client_name: "Claude",
      redirect_uris: [REDIRECT],
      scope: "context:read",
    });
    await expect(
      oauth.authorize(USER_A, {
        clientId: client.clientId,
        redirectUri: "https://evil.example/cb",
        responseType: "code",
        scope: undefined,
        state: undefined,
        codeChallenge: pkceChallengeS256(VERIFIER),
        codeChallengeMethod: "S256",
        resource: ISSUER,
      }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      oauth.authorize(USER_A, {
        clientId: client.clientId,
        redirectUri: REDIRECT,
        responseType: "code",
        scope: undefined,
        state: undefined,
        codeChallenge: VERIFIER,
        codeChallengeMethod: "plain",
        resource: ISSUER,
      }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    await expect(
      oauth.authorize(USER_A, {
        clientId: client.clientId,
        redirectUri: REDIRECT,
        responseType: "code",
        scope: "content:approve",
        state: undefined,
        codeChallenge: pkceChallengeS256(VERIFIER),
        codeChallengeMethod: "S256",
        resource: ISSUER,
      }),
    ).rejects.toMatchObject({ code: "invalid_scope" });
    await expect(
      oauth.authorize(USER_INCOMPLETE, {
        clientId: client.clientId,
        redirectUri: REDIRECT,
        responseType: "code",
        scope: undefined,
        state: undefined,
        codeChallenge: pkceChallengeS256(VERIFIER),
        codeChallengeMethod: "S256",
        resource: ISSUER,
      }),
    ).rejects.toMatchObject({ code: "access_denied" });
  });

  it("exchanges codes with PKCE, burns code on failed PKCE, rejects reuse, rotates refresh and revokes on reuse", async () => {
    const { oauth } = makeStack();
    const { client } = await oauth.registerClient({
      client_name: "Claude",
      redirect_uris: [REDIRECT],
    });
    const { redirectUrl: badPkceRedirect } = await oauth.authorize(USER_A, {
      clientId: client.clientId,
      redirectUri: REDIRECT,
      responseType: "code",
      scope: "context:read memory:read",
      state: "xyz",
      codeChallenge: pkceChallengeS256(VERIFIER),
      codeChallengeMethod: "S256",
      resource: ISSUER,
    });
    const badPkceCode = new URL(badPkceRedirect).searchParams.get("code") ?? "";

    await expect(
      oauth.exchangeCode({
        code: badPkceCode,
        clientId: client.clientId,
        clientSecret: undefined,
        redirectUri: REDIRECT,
        codeVerifier: "wrong-verifier-wrong-verifier-1234567890-extra-padding-1234567890",
        resource: ISSUER,
      }),
    ).rejects.toMatchObject({ code: "invalid_grant" });

    // Failed PKCE consumes the code so even the right verifier cannot reuse it.
    await expect(
      oauth.exchangeCode({
        code: badPkceCode,
        clientId: client.clientId,
        clientSecret: undefined,
        redirectUri: REDIRECT,
        codeVerifier: VERIFIER,
        resource: ISSUER,
      }),
    ).rejects.toMatchObject({ code: "invalid_grant" });

    const { redirectUrl } = await oauth.authorize(USER_A, {
      clientId: client.clientId,
      redirectUri: REDIRECT,
      responseType: "code",
      scope: "context:read memory:read",
      state: "xyz",
      codeChallenge: pkceChallengeS256(VERIFIER),
      codeChallengeMethod: "S256",
      resource: ISSUER,
    });
    const url = new URL(redirectUrl);
    expect(url.searchParams.get("state")).toBe("xyz");
    const code = url.searchParams.get("code") ?? "";

    const grant = await oauth.exchangeCode({
      code,
      clientId: client.clientId,
      clientSecret: undefined,
      redirectUri: REDIRECT,
      codeVerifier: VERIFIER,
      resource: ISSUER,
    });
    expect(grant.scope).toBe("context:read memory:read");
    const principal = await oauth.validateAccessToken(grant.accessToken);
    expect(principal?.companyId).toBe(CO_A);
    expect(principal?.scopes).toEqual(["context:read", "memory:read"]);

    await expect(
      oauth.exchangeCode({
        code,
        clientId: client.clientId,
        clientSecret: undefined,
        redirectUri: REDIRECT,
        codeVerifier: VERIFIER,
        resource: ISSUER,
      }),
    ).rejects.toMatchObject({ code: "invalid_grant" });

    const rotated = await oauth.refresh({
      refreshToken: grant.refreshToken,
      clientId: client.clientId,
      clientSecret: undefined,
    });
    expect(rotated.accessToken).not.toBe(grant.accessToken);
    // Reusing the rotated-out refresh token revokes the whole family.
    await expect(
      oauth.refresh({
        refreshToken: grant.refreshToken,
        clientId: client.clientId,
        clientSecret: undefined,
      }),
    ).rejects.toMatchObject({ code: "invalid_grant" });
    expect(await oauth.validateAccessToken(rotated.accessToken)).toBeNull();
  });

  it("accepts Claude connector compatibility scopes (claudeai, offline_access) while still rejecting unknown scopes", async () => {
    const { oauth } = makeStack();
    const claudeClient = await oauth.registerClient({
      client_name: "claudeai",
      redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
      scope: "claudeai",
      token_endpoint_auth_method: "none",
    });
    expect(claudeClient.client.scope).toBe(SUPPORTED_SCOPES.join(" "));

    const { redirectUrl } = await oauth.authorize(USER_A, {
      clientId: claudeClient.client.clientId,
      redirectUri: "https://claude.ai/api/mcp/auth_callback",
      responseType: "code",
      scope: "claudeai offline_access",
      state: "claude-state",
      codeChallenge: pkceChallengeS256(VERIFIER),
      codeChallengeMethod: "S256",
      resource: `${ISSUER}/mcp`,
    });
    const code = new URL(redirectUrl).searchParams.get("code") ?? "";
    const grant = await oauth.exchangeCode({
      code,
      clientId: claudeClient.client.clientId,
      clientSecret: undefined,
      redirectUri: "https://claude.ai/api/mcp/auth_callback",
      codeVerifier: VERIFIER,
      resource: `${ISSUER}/mcp`,
    });
    expect(grant.scope).toBe(SUPPORTED_SCOPES.join(" "));

    const partial = await oauth.registerClient({
      client_name: "Scoped Client",
      redirect_uris: [REDIRECT],
      scope: "context:read offline_access",
    });
    expect(partial.client.scope).toBe("context:read");

    await expect(
      oauth.registerClient({
        client_name: "Invalid Client",
        redirect_uris: [REDIRECT],
        scope: "unknown:scope",
      }),
    ).rejects.toMatchObject({ code: "invalid_scope" });

    await expect(
      oauth.authorize(USER_A, {
        clientId: partial.client.clientId,
        redirectUri: REDIRECT,
        responseType: "code",
        scope: "context:read unknown:scope",
        state: undefined,
        codeChallenge: pkceChallengeS256(VERIFIER),
        codeChallengeMethod: "S256",
        resource: ISSUER,
      }),
    ).rejects.toMatchObject({ code: "invalid_scope" });
  });

  it("revokes tokens with client ownership and rejects expired or unauthenticated revocations", async () => {
    const { oauth, oauthClock } = makeStack();
    const grant1 = await issueGrant(oauth, USER_A);
    expect(await oauth.validateAccessToken(grant1.accessToken)).not.toBeNull();

    await expect(
      oauth.revoke({ token: grant1.accessToken, clientId: undefined }),
    ).rejects.toMatchObject({ code: "invalid_client" });
    expect(await oauth.validateAccessToken(grant1.accessToken)).not.toBeNull();

    await oauth.revoke({ token: grant1.accessToken, clientId: grant1.clientId });
    expect(await oauth.validateAccessToken(grant1.accessToken)).toBeNull();

    const token2 = await issueToken(oauth, USER_A);
    oauthClock.advance(2 * 60 * 60 * 1000);
    expect(await oauth.validateAccessToken(token2)).toBeNull();
  });
});

describe("OAuth HTTP endpoints", () => {
  it("serves discovery metadata and completes the full browser-to-token flow", async () => {
    const { app, oauth } = makeStack();
    const prm = (await (await app.request("/.well-known/oauth-protected-resource")).json()) as {
      resource: string;
      authorization_servers: string[];
    };
    expect(prm.resource).toBe(ISSUER);
    expect(prm.authorization_servers).toEqual([ISSUER]);

    const metadata = (await (
      await app.request("/.well-known/oauth-authorization-server")
    ).json()) as { token_endpoint: string; registration_endpoint: string };
    expect(metadata.token_endpoint).toBe(`${ISSUER}/oauth/token`);
    expect(metadata.registration_endpoint).toBe(`${ISSUER}/oauth/register`);

    const registerRes = await app.request("/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Claude Desktop",
        redirect_uris: [REDIRECT],
      }),
    });
    expect(registerRes.status).toBe(201);
    const registered = (await registerRes.json()) as { client_id: string };
    expect(registered.client_id).toBeTruthy();

    const approveRes = await app.request("/oauth/authorize/approve", {
      method: "POST",
      headers: {
        authorization: "Bearer supabase-a",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        clientId: registered.client_id,
        redirectUri: REDIRECT,
        responseType: "code",
        scope: "context:read content:propose",
        state: "abc",
        codeChallenge: pkceChallengeS256(VERIFIER),
        codeChallengeMethod: "S256",
        resource: ISSUER,
      }),
    });
    expect(approveRes.status).toBe(200);
    const { redirectUrl } = (await approveRes.json()) as { redirectUrl: string };
    const code = new URL(redirectUrl).searchParams.get("code") ?? "";
    expect(new URL(redirectUrl).searchParams.get("state")).toBe("abc");

    const tokenRes = await app.request("/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: registered.client_id,
        redirect_uri: REDIRECT,
        code_verifier: VERIFIER,
        resource: ISSUER,
      }).toString(),
    });
    expect(tokenRes.status).toBe(200);
    const grant = (await tokenRes.json()) as { access_token: string; scope: string };
    expect(grant.scope).toBe("context:read content:propose");

    const principal = await oauth.validateAccessToken(grant.access_token);
    expect(principal?.userId).toBe(USER_A);
  });
});

describe("MCP HTTP transport", () => {
  it("initializes and discovers all tools", async () => {
    const { app, oauth } = makeStack();
    const token = await issueToken(oauth, USER_A);
    const init = await rpc(app, token, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test-client", version: "1.0.0" },
    });
    expect(init.status).toBe(200);
    const serverInfo = init.body.result?.serverInfo as { name: string } | undefined;
    expect(serverInfo?.name).toBe("outpost-remote-mcp");

    const listed = await rpc(app, token, "tools/list", {}, 2);
    const tools = (listed.body.result?.tools ?? []) as { name: string }[];
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        "get_company_context",
        "get_company_profile",
        "get_company_icp",
        "get_company_competitors",
        "update_company_context",
        "create_content_draft",
        "get_approved_content",
        "search_approved_content",
        "submit_content_for_approval",
        "approve_content",
        "archive_content",
        "get_company_memory",
        "search_company_memory",
        "get_relevant_brand_context",
        "get_relevant_content_examples",
        "save_company_memory",
        "update_company_memory",
        "supersede_company_memory",
        "execute_marketing_workflow",
        "get_workflow_status",
        "get_workflow_results",
        "pause_workflow",
        "resume_workflow",
        "cancel_workflow",
        "get_available_specialists",
        "get_company_suggestions",
        "get_marketing_analytics",
        "get_experiment_results",
        "create_marketing_experiment",
        "update_experiment_results",
        "get_project_performance",
      ]),
    );
    expect(tools).toHaveLength(31);
  });

  it("rejects missing, garbage, and expired tokens with discovery headers", async () => {
    const { app } = makeStack();
    const noToken = await rpc(app, undefined, "tools/list", {});
    expect(noToken.status).toBe(401);
    expect(noToken.headers.get("www-authenticate")).toContain("oauth-protected-resource");

    const garbage = await rpc(app, "not-a-real-token", "tools/list", {});
    expect(garbage.status).toBe(401);

    const { app: app2, oauth: oauth2, oauthClock } = makeStack();
    const token2 = await issueToken(oauth2, USER_A);
    oauthClock.advance(2 * 60 * 60 * 1000);
    const expiredRes = await rpc(app2, token2, "tools/list", {});
    expect(expiredRes.status).toBe(401);
  });

  it("retrieves company context through tools", async () => {
    const { app, oauth } = makeStack();
    const token = await issueToken(oauth, USER_A);
    const profile = await callTool(app, token, "get_company_profile");
    const structured = profile.body.result?.structuredContent as {
      result?: { identity?: { name?: string } };
    };
    expect(structured.result?.identity?.name).toBe("Acme");

    const competitors = await callTool(app, token, "get_company_competitors");
    const compStructured = competitors.body.result?.structuredContent as {
      result?: { competitors?: string[] };
    };
    expect(compStructured.result?.competitors).toEqual(["Beta"]);

    const memory = await callTool(app, token, "get_company_memory");
    const memStructured = memory.body.result?.structuredContent as {
      entries?: { title: string }[];
    };
    expect(memStructured.entries?.[0]?.title).toBe("Fast onboarding");
  });

  it("enforces per-tool scopes", async () => {
    const { app, oauth } = makeStack();
    const readOnly = await issueToken(oauth, USER_A, "context:read");
    const created = await callTool(app, readOnly, "create_content_draft", {
      platform: "linkedin",
      body: "should fail",
    });
    const content = (created.body.result?.content ?? []) as { text: string }[];
    expect(created.body.result?.isError).toBe(true);
    expect(content[0]?.text).toContain("content:propose");
  });

  it("saves content via MCP and isolates companies", async () => {
    const { app, oauth } = makeStack();
    const tokenA = await issueToken(oauth, USER_A);
    const tokenB = await issueToken(oauth, USER_B);

    const created = await callTool(app, tokenA, "create_content_draft", {
      platform: "linkedin",
      body: "MCP launch post",
      sourceConversationId: "conv-mcp-1",
    });
    const createdStructured = created.body.result?.structuredContent as {
      item?: ContentItem;
    };
    expect(createdStructured.item?.status).toBe("draft");
    expect(createdStructured.item?.sourceConversationId).toBe("conv-mcp-1");
    const contentId = createdStructured.item?.id ?? "";

    const submitted = await callTool(app, tokenA, "submit_content_for_approval", { contentId });
    expect(submitted.body.result?.isError).not.toBe(true);

    // Company B cannot submit/approve company A's content.
    const foreign = await callTool(app, tokenB, "submit_content_for_approval", { contentId });
    expect(foreign.body.result?.isError).toBe(true);

    const approved = await callTool(app, tokenA, "approve_content", { contentId });
    const approvedStructured = approved.body.result?.structuredContent as { item?: ContentItem };
    expect(approvedStructured.item?.status).toBe("approved");

    const approvedForB = await callTool(app, tokenB, "get_approved_content", {});
    const bStructured = approvedForB.body.result?.structuredContent as { items?: ContentItem[] };
    expect(bStructured.items).toEqual([]);

    const approvedForA = await callTool(app, tokenA, "search_approved_content", {
      q: "MCP launch",
    });
    const aStructured = approvedForA.body.result?.structuredContent as { items?: ContentItem[] };
    expect(aStructured.items?.map((i) => i.id)).toEqual([contentId]);

    // Member with MCP scopes cannot self-approve through MCP because ContentService enforces role authorization.
    const memberToken = await issueToken(oauth, USER_MEMBER);
    const memberDraft = await callTool(app, memberToken, "create_content_draft", {
      platform: "x",
      body: "Member MCP draft",
    });
    const memberDraftId =
      (memberDraft.body.result?.structuredContent as { item?: ContentItem }).item?.id ?? "";
    await callTool(app, memberToken, "submit_content_for_approval", { contentId: memberDraftId });
    const memberApprove = await callTool(app, memberToken, "approve_content", {
      contentId: memberDraftId,
    });
    expect(memberApprove.body.result?.isError).toBe(true);

    // Owner approves the second item, then search_approved_content paginates with limit/offset/total.
    await callTool(app, tokenA, "approve_content", { contentId: memberDraftId });
    const pagedApproved = await callTool(app, tokenA, "search_approved_content", {
      limit: 1,
      offset: 1,
    });
    const pagedStructured = pagedApproved.body.result?.structuredContent as {
      items?: ContentItem[];
      total?: number;
      limit?: number;
      offset?: number;
    };
    expect(pagedStructured.total).toBe(2);
    expect(pagedStructured.limit).toBe(1);
    expect(pagedStructured.offset).toBe(1);
    expect(pagedStructured.items).toHaveLength(1);

    // Archiving removes from approved retrieval without permanent deletion.
    const archivedRes = await callTool(app, tokenA, "archive_content", { contentId });
    expect(archivedRes.body.result?.isError).not.toBe(true);
    const afterArchiveApproved = await callTool(app, tokenA, "get_approved_content", {});
    const remainingIds = (
      (afterArchiveApproved.body.result?.structuredContent as { items?: ContentItem[] }).items ?? []
    ).map((i) => i.id);
    expect(remainingIds).not.toContain(contentId);
    expect(remainingIds).toContain(memberDraftId);
  });

  it("updates company context via MCP", async () => {
    const { app, oauth } = makeStack();
    const token = await issueToken(oauth, USER_A);
    const updated = await callTool(app, token, "update_company_context", {
      marketing: {
        positioning: "Widgets for modern finance teams",
        marketingObjectives: ["Pipeline"],
      },
    });
    const structured = updated.body.result?.structuredContent as {
      result?: { marketing?: { positioning?: string } };
      error?: string;
    };
    expect(structured.error).toBeUndefined();
    expect(structured.result?.marketing?.positioning).toBe("Widgets for modern finance teams");

    const fetched = await callTool(app, token, "get_company_context");
    const fetchedStructured = fetched.body.result?.structuredContent as {
      result?: { marketing?: { positioning?: string } };
    };
    expect(fetchedStructured.result?.marketing?.positioning).toBe(
      "Widgets for modern finance teams",
    );
  });

  it("rate limits repeated MCP calls", async () => {
    const oauthStore = new InMemoryOAuthStore();
    const oauth = new OAuthService(oauthStore, { issuer: ISSUER });
    const token = await issueToken(oauth, USER_A);
    const app = createApp({
      env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error", MCP_OAUTH_ISSUER: ISSUER }),
      oauth: { service: oauth, auth: new FakeAuth(new Map([["s", USER_A]])) },
      mcp: {
        oauth,
        content: new ContentService(new InMemoryContentRepository()),
        onboarding: new FakeOnboardingStore(),
        memory: new MemoryService(new InMemoryMemoryRepository()),
        limiter: new FixedWindowRateLimiter({ limit: 2, windowMs: 60_000 }),
      },
    });
    expect((await rpc(app, token, "tools/list", {}, 1)).status).toBe(200);
    expect((await rpc(app, token, "tools/list", {}, 2)).status).toBe(200);
    const third = await rpc(app, token, "tools/list", {}, 3);
    expect(third.status).toBe(429);
  });

  it("keeps get_company_suggestions strictly read-only and matches dashboard refresh semantics", async () => {
    const { app, oauth, suggestions } = makeStack();
    const viewerToken = await issueToken(oauth, USER_VIEWER, "context:read");
    const ownerToken = await issueToken(oauth, USER_A, "context:read");

    // Before explicit refresh, read-only MCP returns [] without mutating storage (and works for viewers).
    const beforeViewer = await callTool(app, viewerToken, "get_company_suggestions", {});
    expect(beforeViewer.body.result?.isError).not.toBe(true);
    const beforeStructured = beforeViewer.body.result?.structuredContent as {
      result?: { suggestions?: unknown[] };
    };
    expect(beforeStructured.result?.suggestions).toEqual([]);
    expect(await suggestions.listSuggestions(USER_A, {})).toEqual([]);

    // After explicit refresh, MCP returns the persisted company-specific suggestions.
    const refreshed = await suggestions.refreshSuggestions(USER_A);
    expect(refreshed.length).toBeGreaterThan(0);
    const afterOwner = await callTool(app, ownerToken, "get_company_suggestions", {});
    const afterStructured = afterOwner.body.result?.structuredContent as {
      result?: { suggestions?: { companyId: string; title: string }[] };
    };
    expect(afterStructured.result?.suggestions?.length).toBe(refreshed.length);
    expect(
      afterStructured.result?.suggestions?.every((s) => s.companyId === refreshed[0]?.companyId),
    ).toBe(true);
  });

  it("records audit events for mutating MCP tools without logging tokens or raw post/memory bodies", async () => {
    const { app, oauth, mcpAudits } = makeStack();
    const token = await issueToken(oauth, USER_A);

    await callTool(app, token, "update_company_context", {
      marketing: { positioning: "Secret positioning strategy", marketingObjectives: ["Pipeline"] },
    });
    const draft = await callTool(app, token, "create_content_draft", {
      platform: "linkedin",
      body: "Sensitive draft post body text",
    });
    const draftId = (draft.body.result?.structuredContent as { item?: ContentItem }).item?.id ?? "";
    await callTool(app, token, "submit_content_for_approval", { contentId: draftId });
    await callTool(app, token, "approve_content", { contentId: draftId });
    await callTool(app, token, "save_company_memory", {
      memoryType: "company_fact",
      title: "Pricing insight",
      content: "Private customer interview detail",
      source: "interview",
    });
    await callTool(app, token, "execute_marketing_workflow", { workflowType: "gtm_strategy" });
    await callTool(app, token, "create_marketing_experiment", {
      title: "Pricing CTA",
      hypothesis: "Shorter copy lifts conversion",
      primaryMetric: "leads",
    });

    expect(mcpAudits.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        "mcp.update_company_context",
        "mcp.create_content_draft",
        "mcp.submit_content_for_approval",
        "mcp.approve_content",
        "mcp.save_company_memory",
        "mcp.execute_marketing_workflow",
        "mcp.create_marketing_experiment",
      ]),
    );
    for (const audit of mcpAudits) {
      expect(audit.actorUserId).toBe(USER_A);
      expect(audit.workspaceId).toBeTruthy();
      expect(audit.companyId).toBeTruthy();
      expect(audit.metadata.resourceType).toBeTruthy();
      expect(audit.metadata.clientId).toBeTruthy();
    }
    const serialized = JSON.stringify(mcpAudits);
    expect(serialized).not.toContain(token);
    expect(serialized).not.toContain("Sensitive draft post body text");
    expect(serialized).not.toContain("Private customer interview detail");
  });
});

describe("graceful shutdown", () => {
  it("closes the server and exits 0 on SIGTERM", () => {
    let closed = false;
    const exitCodes: number[] = [];
    const unregister = registerGracefulShutdown(
      {
        close: (cb) => {
          closed = true;
          cb?.();
        },
      },
      { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      {
        exit: (code) => {
          exitCodes.push(code);
        },
      },
    );
    process.emit("SIGTERM");
    unregister();
    expect(closed).toBe(true);
    expect(exitCodes).toEqual([0]);
    expect(SUPPORTED_SCOPES).toContain("content:approve");
  });
});

// ---------------------------------------------------------------------------
// Phase 5 P0 Security Remediation Acceptance Tests (with production wiring + PG)
// ---------------------------------------------------------------------------

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(THIS_DIR, "../../../supabase/migrations");

const ALLOWED_TABLES = new Set([
  "oauth_clients",
  "oauth_authorization_codes",
  "oauth_tokens",
  "workspace_members",
  "workspaces",
  "companies",
  "company_context",
  "audit_logs",
  "approved_content",
  "content_versions",
  "company_memory",
]);

function assertIdentifier(name: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
    throw new Error(`Unexpected SQL identifier in test shim: ${name}`);
  }
  return name;
}

function serializePgRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = value instanceof Date ? value.toISOString() : value;
  }
  return out;
}

function createPgliteSupabaseClient(
  db: PGlite,
  tokenUsers: Map<string, { id: string; email: string }>,
): SupabaseClient {
  type FilterOp =
    | { kind: "eq"; col: string; val: unknown }
    | { kind: "neq"; col: string; val: unknown }
    | { kind: "is"; col: string; val: null }
    | { kind: "gt"; col: string; val: unknown }
    | { kind: "ilike"; col: string; val: string }
    | { kind: "in"; col: string; val: unknown[] }
    | { kind: "or"; expr: string };

  const makeBuilder = (tableName: string) => {
    if (!ALLOWED_TABLES.has(tableName)) {
      throw new Error(`Unsupported table in test shim: ${tableName}`);
    }
    const state: {
      op: "select" | "insert" | "update";
      selectCols: string;
      payload: Record<string, unknown> | null;
      filters: FilterOp[];
      orderBy: { col: string; asc: boolean } | null;
      limitCount: number | null;
      offsetCount: number | null;
      cardinality: "many" | "single" | "maybeSingle";
      returning: boolean;
    } = {
      op: "select",
      selectCols: "*",
      payload: null,
      filters: [],
      orderBy: null,
      limitCount: null,
      offsetCount: null,
      cardinality: "many",
      returning: false,
    };

    const execute = async (): Promise<{ data: unknown; error: unknown }> => {
      try {
        const params: unknown[] = [];
        const addParam = (val: unknown) => {
          params.push(val);
          return `$${String(params.length)}`;
        };
        const buildWhere = () => {
          if (state.filters.length === 0) return "";
          const clauses = state.filters.map((filter) => {
            if (filter.kind === "or") {
              const parts = filter.expr.split(",").map((clause) => {
                const firstDot = clause.indexOf(".");
                const secondDot = clause.indexOf(".", firstDot + 1);
                const col = assertIdentifier(clause.slice(0, firstDot));
                const op = clause.slice(firstDot + 1, secondDot);
                const rawVal = clause.slice(secondDot + 1);
                if (op === "is" && rawVal === "null") return `${col} IS NULL`;
                if (op === "gt") return `${col} > ${addParam(rawVal)}`;
                if (op === "ilike") return `${col} ILIKE ${addParam(rawVal)}`;
                throw new Error(`Unsupported or() op in test shim: ${clause}`);
              });
              return `(${parts.join(" OR ")})`;
            }
            const col = assertIdentifier(filter.col);
            if (filter.kind === "is") return `${col} IS NULL`;
            if (filter.kind === "neq") return `${col} <> ${addParam(filter.val)}`;
            if (filter.kind === "gt") return `${col} > ${addParam(filter.val)}`;
            if (filter.kind === "ilike") return `${col} ILIKE ${addParam(filter.val)}`;
            if (filter.kind === "in") {
              if (filter.val.length === 0) return "FALSE";
              const placeholders = filter.val.map((v) => addParam(v));
              return `${col} IN (${placeholders.join(", ")})`;
            }
            return `${col} = ${addParam(filter.val)}`;
          });
          return ` WHERE ${clauses.join(" AND ")}`;
        };

        let sql = "";
        if (state.op === "insert") {
          const payload = state.payload ?? {};
          const cols = Object.keys(payload).map(assertIdentifier);
          const placeholders = Object.values(payload).map((v) => addParam(v));
          sql = `INSERT INTO public.${tableName} (${cols.join(", ")}) VALUES (${placeholders.join(", ")})`;
          if (state.returning) sql += " RETURNING *";
        } else if (state.op === "update") {
          const payload = state.payload ?? {};
          const sets = Object.entries(payload).map(
            ([col, val]) => `${assertIdentifier(col)} = ${addParam(val)}`,
          );
          sql = `UPDATE public.${tableName} SET ${sets.join(", ")}${buildWhere()}`;
          if (state.returning) sql += " RETURNING *";
        } else {
          const cols =
            state.selectCols === "*"
              ? "*"
              : state.selectCols
                  .split(",")
                  .map((c) => assertIdentifier(c.trim()))
                  .join(", ");
          sql = `SELECT ${cols} FROM public.${tableName}${buildWhere()}`;
          if (state.orderBy) {
            sql += ` ORDER BY ${assertIdentifier(state.orderBy.col)} ${state.orderBy.asc ? "ASC" : "DESC"}`;
          }
          if (state.limitCount !== null) {
            sql += ` LIMIT ${String(state.limitCount)}`;
          }
          if (state.offsetCount !== null) {
            sql += ` OFFSET ${String(state.offsetCount)}`;
          }
        }

        const result = await db.query<Record<string, unknown>>(sql, params);
        const rows = result.rows.map(serializePgRow);
        if (state.cardinality === "maybeSingle") {
          return { data: rows[0] ?? null, error: null };
        }
        if (state.cardinality === "single") {
          if (rows.length !== 1) {
            return { data: null, error: new Error(`Expected 1 row, got ${String(rows.length)}`) };
          }
          return { data: rows[0], error: null };
        }
        return { data: rows, error: null };
      } catch (error) {
        return { data: null, error };
      }
    };

    const builder = {
      select(cols = "*") {
        if (state.op === "insert" || state.op === "update") {
          state.returning = true;
        }
        state.selectCols = cols;
        return builder;
      },
      insert(row: Record<string, unknown>) {
        state.op = "insert";
        state.payload = row;
        return builder;
      },
      update(patch: Record<string, unknown>) {
        state.op = "update";
        state.payload = patch;
        return builder;
      },
      eq(col: string, val: unknown) {
        state.filters.push({ kind: "eq", col, val });
        return builder;
      },
      neq(col: string, val: unknown) {
        state.filters.push({ kind: "neq", col, val });
        return builder;
      },
      is(col: string, val: null) {
        state.filters.push({ kind: "is", col, val });
        return builder;
      },
      gt(col: string, val: unknown) {
        state.filters.push({ kind: "gt", col, val });
        return builder;
      },
      ilike(col: string, val: string) {
        state.filters.push({ kind: "ilike", col, val });
        return builder;
      },
      in(col: string, val: unknown[]) {
        state.filters.push({ kind: "in", col, val });
        return builder;
      },
      or(expr: string) {
        state.filters.push({ kind: "or", expr });
        return builder;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        state.orderBy = { col, asc: opts?.ascending ?? true };
        return builder;
      },
      limit(count: number) {
        state.limitCount = count;
        return builder;
      },
      range(from: number, to: number) {
        state.offsetCount = from;
        state.limitCount = Math.max(0, to - from + 1);
        return builder;
      },
      single() {
        state.cardinality = "single";
        return execute();
      },
      maybeSingle() {
        state.cardinality = "maybeSingle";
        return execute();
      },
      then<TResult1 = { data: unknown; error: unknown }, TResult2 = never>(
        onfulfilled?:
          ((value: { data: unknown; error: unknown }) => TResult1 | PromiseLike<TResult1>) | null,
        onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
      ) {
        return execute().then(onfulfilled ?? undefined, onrejected ?? undefined);
      },
    };
    return builder;
  };

  return {
    auth: {
      getUser(token: string) {
        const user = tokenUsers.get(token);
        if (!user) {
          return Promise.resolve({ data: { user: null }, error: new Error("Invalid token") });
        }
        return Promise.resolve({ data: { user }, error: null });
      },
    },
    from: (table: string) => makeBuilder(table),
    async rpc(fnName: string, params: Record<string, unknown> = {}) {
      try {
        const data = await db.transaction(async (tx) => {
          await tx.query("SET LOCAL ROLE service_role");
          switch (fnName) {
            case "ensure_user_workspace": {
              const res = await tx.query<{ out: unknown }>(
                "SELECT public.ensure_user_workspace($1::uuid) AS out",
                [params.p_user_id],
              );
              return res.rows[0]?.out ?? null;
            }
            case "load_onboarding_state": {
              const res = await tx.query<{ out: unknown }>(
                "SELECT public.load_onboarding_state($1::uuid) AS out",
                [params.p_user_id],
              );
              return res.rows[0]?.out ?? null;
            }
            case "save_onboarding_step": {
              const res = await tx.query<{ out: unknown }>(
                "SELECT public.save_onboarding_step($1::uuid, $2::integer, $3::jsonb, $4::text[], $5::timestamptz) AS out",
                [
                  params.p_user_id,
                  params.p_step,
                  JSON.stringify(params.p_data ?? {}),
                  params.p_present_keys ?? [],
                  params.p_expected_updated_at ?? null,
                ],
              );
              return res.rows[0]?.out ?? null;
            }
            case "complete_onboarding": {
              const res = await tx.query<{ out: unknown }>(
                "SELECT public.complete_onboarding($1::uuid) AS out",
                [params.p_user_id],
              );
              return res.rows[0]?.out ?? null;
            }
            default:
              throw new Error(`Unsupported RPC: ${fnName}`);
          }
        });
        return { data, error: null };
      } catch (error) {
        return { data: null, error };
      }
    },
  } as unknown as SupabaseClient;
}

async function createPostgresOAuthFixture() {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(`
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE SCHEMA IF NOT EXISTS extensions;
    CREATE TABLE IF NOT EXISTS auth.users (
      id uuid PRIMARY KEY,
      email text,
      raw_app_meta_data jsonb DEFAULT '{}'::jsonb,
      raw_user_meta_data jsonb DEFAULT '{}'::jsonb,
      created_at timestamptz DEFAULT now()
    );
    CREATE OR REPLACE FUNCTION auth.uid()
    RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN NOINHERIT; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN NOINHERIT; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS NOINHERIT; END IF;
    END $$;
    GRANT USAGE ON SCHEMA public, extensions, auth TO anon, authenticated, service_role;
    GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
  `);

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
    if (sql.trim().length > 0) await db.exec(sql);
  }

  for (const [id, email, companyName] of [
    [USER_A, "founder-a@acme.test", "Acme Corp"],
    [USER_B, "founder-b@beta.test", "Beta Corp"],
  ] as const) {
    await db.query("INSERT INTO auth.users (id, email) VALUES ($1, $2)", [id, email]);
    const ws = await db.query<{ workspace_id: string }>(
      "SELECT workspace_id FROM public.workspace_members WHERE user_id = $1",
      [id],
    );
    const workspaceId = ws.rows[0]?.workspace_id;
    if (!workspaceId) throw new Error("Workspace provisioning trigger failed");
    const companyRes = await db.query<{ id: string }>(
      `INSERT INTO public.companies (workspace_id, name, website_url, industry, stage, onboarding_status, current_step, profile_initialized, initialized_at)
       VALUES ($1, $2, 'https://example.com', 'SaaS', 'seed', 'completed', 5, true, now())
       RETURNING id`,
      [workspaceId, companyName],
    );
    await db.query(
      `INSERT INTO public.company_context (company_id, what_build, problem_solved, target_industries, buyer_roles, customer_pain_points, competitors, marketing_objectives, positioning)
       VALUES ($1, 'Widgets', 'Slow onboarding', ARRAY['Fintech'], ARRAY['CTO'], ARRAY['Manual ops'], ARRAY['Beta'], ARRAY['Pipeline'], 'Fast widgets')`,
      [companyRes.rows[0]?.id],
    );
  }

  const tokenUsers = new Map([
    ["supabase-a", { id: USER_A, email: "founder-a@acme.test" }],
    ["supabase-b", { id: USER_B, email: "founder-b@beta.test" }],
  ]);
  const client = createPgliteSupabaseClient(db, tokenUsers);
  let nowMs = new Date("2026-12-12T00:00:00.000Z").getTime();
  const app = createProductionApp(
    parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error", MCP_OAUTH_ISSUER: ISSUER }),
    {
      authClient: client,
      serviceClient: client,
      nowMs: () => nowMs,
      now: () => new Date(nowMs),
    },
  );
  return {
    db,
    app,
    advanceMs: (delta: number) => {
      nowMs += delta;
    },
    close: () => db.close(),
  };
}

async function registerClientHttp(
  app: ReturnType<typeof createApp>,
  options?: {
    redirectUris?: string[];
    tokenEndpointAuthMethod?: "none" | "client_secret_post" | "client_secret_basic";
    ip?: string;
  },
): Promise<{ clientId: string; clientSecret: string | null }> {
  const res = await app.request("/oauth/register", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(options?.ip ? { "x-forwarded-for": options.ip } : {}),
    },
    body: JSON.stringify({
      client_name: "Security Test Client",
      redirect_uris: options?.redirectUris ?? [REDIRECT],
      ...(options?.tokenEndpointAuthMethod
        ? { token_endpoint_auth_method: options.tokenEndpointAuthMethod }
        : {}),
    }),
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { client_id: string; client_secret?: string };
  return { clientId: body.client_id, clientSecret: body.client_secret ?? null };
}

async function issueAuthCodeHttp(
  app: ReturnType<typeof createApp>,
  supabaseToken: string,
  clientId: string,
  redirectUri = REDIRECT,
): Promise<string> {
  const approveRes = await app.request("/oauth/authorize/approve", {
    method: "POST",
    headers: {
      authorization: `Bearer ${supabaseToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      clientId,
      redirectUri,
      responseType: "code",
      scope: "context:read memory:read",
      state: "sec-state",
      codeChallenge: pkceChallengeS256(VERIFIER),
      codeChallengeMethod: "S256",
      resource: ISSUER,
    }),
  });
  expect(approveRes.status).toBe(200);
  const { redirectUrl } = (await approveRes.json()) as { redirectUrl: string };
  return new URL(redirectUrl).searchParams.get("code") ?? "";
}

async function exchangeCodeHttp(
  app: ReturnType<typeof createApp>,
  params: Record<string, string>,
  headers: Record<string, string> = {},
) {
  return app.request("/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(params).toString(),
  });
}

describe("Phase 5 P0 security remediation (production wiring + PostgreSQL)", () => {
  it("enforces shared 120/min per-principal MCP limit via production wiring, isolates principals, and retains global IP limit", async () => {
    const fixture = await createPostgresOAuthFixture();
    try {
      const clientA1 = await registerClientHttp(fixture.app);
      const clientA2 = await registerClientHttp(fixture.app);
      const clientB = await registerClientHttp(fixture.app);

      const codeA1 = await issueAuthCodeHttp(fixture.app, "supabase-a", clientA1.clientId);
      const codeA2 = await issueAuthCodeHttp(fixture.app, "supabase-a", clientA2.clientId);
      const codeB = await issueAuthCodeHttp(fixture.app, "supabase-b", clientB.clientId);

      const tokenA1 = (
        (await (
          await exchangeCodeHttp(fixture.app, {
            grant_type: "authorization_code",
            code: codeA1,
            client_id: clientA1.clientId,
            redirect_uri: REDIRECT,
            code_verifier: VERIFIER,
            resource: ISSUER,
          })
        ).json()) as { access_token: string }
      ).access_token;
      const tokenA2 = (
        (await (
          await exchangeCodeHttp(fixture.app, {
            grant_type: "authorization_code",
            code: codeA2,
            client_id: clientA2.clientId,
            redirect_uri: REDIRECT,
            code_verifier: VERIFIER,
            resource: ISSUER,
          })
        ).json()) as { access_token: string }
      ).access_token;
      const tokenB = (
        (await (
          await exchangeCodeHttp(fixture.app, {
            grant_type: "authorization_code",
            code: codeB,
            client_id: clientB.clientId,
            redirect_uri: REDIRECT,
            code_verifier: VERIFIER,
            resource: ISSUER,
          })
        ).json()) as { access_token: string }
      ).access_token;

      const mcpCall = async (token: string, ip: string, id: number) =>
        fixture.app.request("http://localhost:8787/mcp", {
          method: "POST",
          headers: {
            host: "localhost:8787",
            "x-forwarded-for": ip,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            method: "tools/call",
            params: { name: "get_company_profile", arguments: {} },
          }),
        });

      // Verify MCP tool reads real company profile from PostgreSQL.
      const firstProfile = await mcpCall(tokenA1, "198.51.100.10", 1);
      expect(firstProfile.status).toBe(200);
      const firstBody = parseBody(await firstProfile.text());
      const firstStructured = firstBody.result?.structuredContent as {
        result?: { identity?: { name?: string } };
      };
      expect(firstStructured.result?.identity?.name).toBe("Acme Corp");

      // Principal A1 uses rotating IPs (bypassing per-IP limit), yet hits 120/min principal limit on request 121.
      for (let i = 2; i <= 120; i += 1) {
        const res = await mcpCall(tokenA1, `198.51.100.${String(10 + i)}`, i);
        expect(res.status).toBe(200);
      }
      const rejected121 = await mcpCall(tokenA1, "198.51.100.250", 121);
      expect(rejected121.status).toBe(429);
      expect(rejected121.headers.get("retry-after")).toBe("60");

      // Different user (B) and even a different client for the same user (A2) remain independently allowed.
      expect((await mcpCall(tokenB, "198.51.100.250", 1)).status).toBe(200);
      expect((await mcpCall(tokenA2, "198.51.100.250", 1)).status).toBe(200);

      // Advancing past the 60s window restores Principal A1's allowance.
      fixture.advanceMs(60_001);
      expect((await mcpCall(tokenA1, "198.51.100.250", 122)).status).toBe(200);

      // Global IP limit (300/min) is retained across requests from a single IP.
      const sharedIp = "203.0.113.99";
      for (let i = 0; i < 119; i += 1) {
        expect((await mcpCall(tokenA1, sharedIp, 200 + i)).status).toBe(200);
      }
      for (let i = 0; i < 119; i += 1) {
        expect((await mcpCall(tokenA2, sharedIp, 400 + i)).status).toBe(200);
      }
      for (let i = 0; i < 62; i += 1) {
        expect((await mcpCall(tokenB, sharedIp, 600 + i)).status).toBe(200);
      }
      const globalLimited = await mcpCall(tokenB, sharedIp, 700);
      expect(globalLimited.status).toBe(429);
      expect(globalLimited.headers.get("retry-after")).toBe("60");
    } finally {
      await fixture.close();
    }
  }, 30000);

  it("refuses per-request limiter construction when handleMcpRequest lacks an injected limiter", async () => {
    const { oauth, content, onboarding, memory } = makeStack();
    const token = await issueToken(oauth, USER_A);
    const app = createApp({
      env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error", MCP_OAUTH_ISSUER: ISSUER }),
    });
    app.all("/bad-mcp", async (c) =>
      // Deliberately bypass registerMcpRoutes with an undefined limiter.
      handleMcpRequest(c, {
        oauth,
        content,
        onboarding,
        memory,
        issuer: ISSUER,
        webOrigin: "http://localhost:5173",
      }),
    );
    const res = await app.request("http://localhost:8787/bad-mcp", {
      method: "POST",
      headers: {
        host: "localhost:8787",
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(res.status).toBe(500);
  });

  it("executes atomic single-use authorization-code exchanges under concurrency, expiry, PKCE failure, and redirect binding", async () => {
    const fixture = await createPostgresOAuthFixture();
    try {
      const client = await registerClientHttp(fixture.app, {
        redirectUris: [REDIRECT, "http://localhost:1234/callback-alt"],
      });

      // 1. Concurrent exchanges of the same code result in exactly one success.
      const concurrentCode = await issueAuthCodeHttp(fixture.app, "supabase-a", client.clientId);
      const responses = await Promise.all(
        Array.from({ length: 8 }, () =>
          exchangeCodeHttp(fixture.app, {
            grant_type: "authorization_code",
            code: concurrentCode,
            client_id: client.clientId,
            redirect_uri: REDIRECT,
            code_verifier: VERIFIER,
            resource: ISSUER,
          }),
        ),
      );
      const statuses = responses.map((r) => r.status).sort();
      expect(statuses.filter((s) => s === 200)).toHaveLength(1);
      expect(statuses.filter((s) => s === 400)).toHaveLength(7);

      // Replay fails.
      const replay = await exchangeCodeHttp(fixture.app, {
        grant_type: "authorization_code",
        code: concurrentCode,
        client_id: client.clientId,
        redirect_uri: REDIRECT,
        code_verifier: VERIFIER,
        resource: ISSUER,
      });
      expect(replay.status).toBe(400);
      expect(((await replay.json()) as { error: string }).error).toBe("invalid_grant");

      // 2. Expired authorization code fails.
      const expiredCode = await issueAuthCodeHttp(fixture.app, "supabase-a", client.clientId);
      fixture.advanceMs(10 * 60 * 1000 + 1);
      const expiredRes = await exchangeCodeHttp(fixture.app, {
        grant_type: "authorization_code",
        code: expiredCode,
        client_id: client.clientId,
        redirect_uri: REDIRECT,
        code_verifier: VERIFIER,
        resource: ISSUER,
      });
      expect(expiredRes.status).toBe(400);
      expect(((await expiredRes.json()) as { error: string }).error).toBe("invalid_grant");

      // 3. Wrong PKCE verifier fails AND burns the code.
      const pkceCode = await issueAuthCodeHttp(fixture.app, "supabase-a", client.clientId);
      const wrongPkceRes = await exchangeCodeHttp(fixture.app, {
        grant_type: "authorization_code",
        code: pkceCode,
        client_id: client.clientId,
        redirect_uri: REDIRECT,
        code_verifier: "wrong-verifier-wrong-verifier-1234567890-extra-padding-1234567890",
        resource: ISSUER,
      });
      expect(wrongPkceRes.status).toBe(400);
      expect(((await wrongPkceRes.json()) as { error: string }).error).toBe("invalid_grant");

      const retryAfterWrongPkce = await exchangeCodeHttp(fixture.app, {
        grant_type: "authorization_code",
        code: pkceCode,
        client_id: client.clientId,
        redirect_uri: REDIRECT,
        code_verifier: VERIFIER,
        resource: ISSUER,
      });
      expect(retryAfterWrongPkce.status).toBe(400);
      expect(((await retryAfterWrongPkce.json()) as { error: string }).error).toBe("invalid_grant");

      // 4. Redirect URI missing or mismatched (including another registered URI or prefix) fails.
      const redirectCode1 = await issueAuthCodeHttp(fixture.app, "supabase-a", client.clientId);
      const missingRedirect = await exchangeCodeHttp(fixture.app, {
        grant_type: "authorization_code",
        code: redirectCode1,
        client_id: client.clientId,
        code_verifier: VERIFIER,
        resource: ISSUER,
      });
      expect(missingRedirect.status).toBe(400);
      expect(((await missingRedirect.json()) as { error: string }).error).toBe("invalid_request");

      const wrongAltRedirect = await exchangeCodeHttp(fixture.app, {
        grant_type: "authorization_code",
        code: redirectCode1,
        client_id: client.clientId,
        redirect_uri: "http://localhost:1234/callback-alt",
        code_verifier: VERIFIER,
        resource: ISSUER,
      });
      expect(wrongAltRedirect.status).toBe(400);
      expect(((await wrongAltRedirect.json()) as { error: string }).error).toBe("invalid_grant");

      const redirectCode2 = await issueAuthCodeHttp(fixture.app, "supabase-a", client.clientId);
      const prefixRedirect = await exchangeCodeHttp(fixture.app, {
        grant_type: "authorization_code",
        code: redirectCode2,
        client_id: client.clientId,
        redirect_uri: `${REDIRECT}/extra`,
        code_verifier: VERIFIER,
        resource: ISSUER,
      });
      expect(prefixRedirect.status).toBe(400);
      expect(((await prefixRedirect.json()) as { error: string }).error).toBe("invalid_grant");
    } finally {
      await fixture.close();
    }
  }, 30000);

  it("prevents concurrent code race even when store lookups have async interleaving", async () => {
    const { oauthStore } = makeStack();
    let locked = false;
    const delayedStore: OAuthStore = {
      createClient: (r) => oauthStore.createClient(r),
      getClient: async (id) => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return oauthStore.getClient(id);
      },
      createCode: (r) => oauthStore.createCode(r),
      getCode: (h) => oauthStore.getCode(h),
      consumeCode: async (codeHash, atIso) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (locked) return null;
        locked = true;
        try {
          return await oauthStore.consumeCode(codeHash, atIso);
        } finally {
          locked = false;
        }
      },
      createToken: (r) => oauthStore.createToken(r),
      getTokenByAccessHash: (h) => oauthStore.getTokenByAccessHash(h),
      getTokenByRefreshHash: (h) => oauthStore.getTokenByRefreshHash(h),
      revokeToken: (id, at) => oauthStore.revokeToken(id, at),
      revokeTokenFamily: (fam, at) => oauthStore.revokeTokenFamily(fam, at),
      resolveTenant: (u) => oauthStore.resolveTenant(u),
    };
    const racedOAuth = new OAuthService(delayedStore, { issuer: ISSUER });
    const { client } = await racedOAuth.registerClient({
      client_name: "Race Client",
      redirect_uris: [REDIRECT],
    });
    const { redirectUrl } = await racedOAuth.authorize(USER_A, {
      clientId: client.clientId,
      redirectUri: REDIRECT,
      responseType: "code",
      scope: "context:read",
      state: undefined,
      codeChallenge: pkceChallengeS256(VERIFIER),
      codeChallengeMethod: "S256",
      resource: ISSUER,
    });
    const code = new URL(redirectUrl).searchParams.get("code") ?? "";

    const settled = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        racedOAuth.exchangeCode({
          code,
          clientId: client.clientId,
          clientSecret: undefined,
          redirectUri: REDIRECT,
          codeVerifier: VERIFIER,
          resource: ISSUER,
        }),
      ),
    );
    expect(settled.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(settled.filter((r) => r.status === "rejected")).toHaveLength(5);
  });

  it("secures POST /oauth/revoke with client auth, ownership enforcement, and rate limiting", async () => {
    const fixture = await createPostgresOAuthFixture();
    try {
      const publicClient = await registerClientHttp(fixture.app, { ip: "198.51.100.1" });
      const confPost = await registerClientHttp(fixture.app, {
        tokenEndpointAuthMethod: "client_secret_post",
        ip: "198.51.100.2",
      });
      const confBasic = await registerClientHttp(fixture.app, {
        tokenEndpointAuthMethod: "client_secret_basic",
        ip: "198.51.100.3",
      });

      const codePub = await issueAuthCodeHttp(fixture.app, "supabase-a", publicClient.clientId);
      const grantPub = (await (
        await exchangeCodeHttp(fixture.app, {
          grant_type: "authorization_code",
          code: codePub,
          client_id: publicClient.clientId,
          redirect_uri: REDIRECT,
          code_verifier: VERIFIER,
          resource: ISSUER,
        })
      ).json()) as { access_token: string; refresh_token: string };

      const codeConfPost = await issueAuthCodeHttp(fixture.app, "supabase-a", confPost.clientId);
      const grantConfPost = (await (
        await exchangeCodeHttp(fixture.app, {
          grant_type: "authorization_code",
          code: codeConfPost,
          client_id: confPost.clientId,
          client_secret: confPost.clientSecret ?? "",
          redirect_uri: REDIRECT,
          code_verifier: VERIFIER,
          resource: ISSUER,
        })
      ).json()) as { access_token: string; refresh_token: string };

      const codeConfBasic = await issueAuthCodeHttp(fixture.app, "supabase-b", confBasic.clientId);
      const basicAuthHeader = `Basic ${Buffer.from(
        `${encodeURIComponent(confBasic.clientId)}:${encodeURIComponent(confBasic.clientSecret ?? "")}`,
      ).toString("base64")}`;
      const grantConfBasic = (await (
        await exchangeCodeHttp(
          fixture.app,
          {
            grant_type: "authorization_code",
            code: codeConfBasic,
            redirect_uri: REDIRECT,
            code_verifier: VERIFIER,
            resource: ISSUER,
          },
          { authorization: basicAuthHeader },
        )
      ).json()) as { access_token: string; refresh_token: string };

      const revokeHttp = (params: Record<string, string>, headers: Record<string, string> = {}) =>
        fixture.app.request("/oauth/revoke", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
          body: new URLSearchParams(params).toString(),
        });

      const assertMcpAuthorized = async (token: string, expectedStatus: number) => {
        const res = await fixture.app.request("http://localhost:8787/mcp", {
          method: "POST",
          headers: {
            host: "localhost:8787",
            "x-forwarded-for": "198.51.100.55",
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
        });
        expect(res.status).toBe(expectedStatus);
      };

      // 1. Unauthenticated revocations fail.
      const noClientId = await revokeHttp({ token: grantPub.access_token });
      expect(noClientId.status).toBe(401);
      expect(((await noClientId.json()) as { error: string }).error).toBe("invalid_client");

      const bearerOnly = await revokeHttp(
        { token: grantPub.access_token },
        { authorization: `Bearer ${grantPub.access_token}` },
      );
      expect(bearerOnly.status).toBe(401);

      const badBasic = await revokeHttp(
        { token: grantPub.access_token },
        { authorization: "Basic not-base64-!!" },
      );
      expect(badBasic.status).toBe(401);

      // Confidential client without or with wrong secret fails.
      const missingSecret = await revokeHttp({
        token: grantConfPost.access_token,
        client_id: confPost.clientId,
      });
      expect(missingSecret.status).toBe(401);
      const wrongSecret = await revokeHttp({
        token: grantConfPost.access_token,
        client_id: confPost.clientId,
        client_secret: "wrong-secret",
      });
      expect(wrongSecret.status).toBe(401);

      // 2. Cross-client revocation is rejected with an OAuth error and leaves target tokens valid.
      const crossClientPublic = await revokeHttp({
        token: grantConfPost.access_token,
        client_id: publicClient.clientId,
      });
      expect(crossClientPublic.status).toBe(400);
      expect(((await crossClientPublic.json()) as { error: string }).error).toBe("invalid_grant");

      const crossClientConf = await revokeHttp({
        token: grantPub.refresh_token,
        client_id: confPost.clientId,
        client_secret: confPost.clientSecret ?? "",
      });
      expect(crossClientConf.status).toBe(400);
      expect(((await crossClientConf.json()) as { error: string }).error).toBe("invalid_grant");

      await assertMcpAuthorized(grantPub.access_token, 200);
      await assertMcpAuthorized(grantConfPost.access_token, 200);

      // 3. Legitimate revocations succeed for public, client_secret_post, and client_secret_basic clients.
      const okPub = await revokeHttp({
        token: grantPub.access_token,
        client_id: publicClient.clientId,
      });
      expect(okPub.status).toBe(200);
      await assertMcpAuthorized(grantPub.access_token, 401);
      const pubRefreshAfterRevoke = await exchangeCodeHttp(fixture.app, {
        grant_type: "refresh_token",
        refresh_token: grantPub.refresh_token,
        client_id: publicClient.clientId,
      });
      expect(pubRefreshAfterRevoke.status).toBe(400);

      const okConfPost = await revokeHttp({
        token: grantConfPost.refresh_token,
        client_id: confPost.clientId,
        client_secret: confPost.clientSecret ?? "",
      });
      expect(okConfPost.status).toBe(200);
      await assertMcpAuthorized(grantConfPost.access_token, 401);

      const okConfBasic = await revokeHttp(
        { token: grantConfBasic.access_token },
        { authorization: basicAuthHeader },
      );
      expect(okConfBasic.status).toBe(200);
      await assertMcpAuthorized(grantConfBasic.access_token, 401);

      // Authenticated client submitting unknown/already-revoked token returns 200 per RFC 7009.
      const unknownTokenOk = await revokeHttp({
        token: "oat_nonexistent",
        client_id: publicClient.clientId,
      });
      expect(unknownTokenOk.status).toBe(200);

      // Missing token returns 400 invalid_request.
      const missingToken = await revokeHttp({ client_id: publicClient.clientId });
      expect(missingToken.status).toBe(400);

      // 4. Rate limit on POST /oauth/revoke (30/min per IP).
      const rateIp = "198.51.100.77";
      for (let i = 0; i < 30; i += 1) {
        const res = await revokeHttp(
          { token: "oat_missing", client_id: publicClient.clientId },
          { "x-forwarded-for": rateIp },
        );
        expect(res.status).toBe(200);
      }
      const limitedRevoke = await revokeHttp(
        { token: "oat_missing", client_id: publicClient.clientId },
        { "x-forwarded-for": rateIp },
      );
      expect(limitedRevoke.status).toBe(429);
      expect(limitedRevoke.headers.get("retry-after")).toBe("60");
    } finally {
      await fixture.close();
    }
  }, 30000);

  it("exposes compliant MCP/OAuth discovery and registered client redirect_uris without unauthenticated introspection or OIDC spoofing", async () => {
    const { app, oauth } = makeStack();
    const { client } = await oauth.registerClient({
      client_name: "Discovery Check",
      redirect_uris: [REDIRECT],
    });

    const prmRoot = await app.request("/.well-known/oauth-protected-resource");
    expect(prmRoot.status).toBe(200);
    const prmMcp = await app.request("/.well-known/oauth-protected-resource/mcp");
    expect(prmMcp.status).toBe(200);
    expect(await prmMcp.json()).toEqual(await prmRoot.json());

    const asMeta = await app.request("/.well-known/oauth-authorization-server");
    expect(asMeta.status).toBe(200);
    const metaJson = (await asMeta.json()) as Record<string, unknown>;
    expect(metaJson.introspection_endpoint).toBeUndefined();

    // Outpost is OAuth 2.1 (not OIDC) and handles token validation in-process:
    // no unauthenticated introspection or fake OIDC discovery endpoints exist.
    expect((await app.request("/oauth/introspect", { method: "POST" })).status).toBe(404);
    expect((await app.request("/.well-known/openid-configuration")).status).toBe(404);

    const clientInfoRes = await app.request(
      `/oauth/client-info?client_id=${encodeURIComponent(client.clientId)}`,
    );
    expect(clientInfoRes.status).toBe(200);
    expect(await clientInfoRes.json()).toEqual({
      client_name: "Discovery Check",
      scope: SUPPORTED_SCOPES.join(" "),
      redirect_uris: [REDIRECT],
    });
  });

  it("persists content approval, approved_content ingestion, and company memory in real PostgreSQL with Claude DCR compatibility", async () => {
    const fixture = await createPostgresOAuthFixture();
    try {
      const regRes = await fixture.app.request("/oauth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "claudeai",
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
          scope: "claudeai",
          redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
        }),
      });
      expect(regRes.status).toBe(201);
      const reg = (await regRes.json()) as { client_id: string };

      const approveRes = await fixture.app.request("/oauth/authorize/approve", {
        method: "POST",
        headers: {
          authorization: "Bearer supabase-a",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          clientId: reg.client_id,
          redirectUri: "https://claude.ai/api/mcp/auth_callback",
          responseType: "code",
          scope: "claudeai offline_access",
          state: "claude-live-check",
          codeChallenge: pkceChallengeS256(VERIFIER),
          codeChallengeMethod: "S256",
          resource: `${ISSUER}/mcp`,
        }),
      });
      expect(approveRes.status).toBe(200);
      const { redirectUrl } = (await approveRes.json()) as { redirectUrl: string };
      const code = new URL(redirectUrl).searchParams.get("code") ?? "";

      const tokenRes = await exchangeCodeHttp(fixture.app, {
        grant_type: "authorization_code",
        code,
        client_id: reg.client_id,
        redirect_uri: "https://claude.ai/api/mcp/auth_callback",
        code_verifier: VERIFIER,
        resource: `${ISSUER}/mcp`,
      });
      expect(tokenRes.status).toBe(200);
      const tokenA = ((await tokenRes.json()) as { access_token: string }).access_token;

      const clientB = await registerClientHttp(fixture.app, { ip: "198.51.100.88" });
      const codeB = await issueAuthCodeHttp(fixture.app, "supabase-b", clientB.clientId);
      const tokenB = (
        (await (
          await exchangeCodeHttp(fixture.app, {
            grant_type: "authorization_code",
            code: codeB,
            client_id: clientB.clientId,
            redirect_uri: REDIRECT,
            code_verifier: VERIFIER,
            resource: ISSUER,
          })
        ).json()) as { access_token: string }
      ).access_token;

      const callMcp = (token: string, name: string, args: Record<string, unknown>, id: number) =>
        fixture.app.request("http://localhost:8787/mcp", {
          method: "POST",
          headers: {
            host: "localhost:8787",
            "x-forwarded-for": "198.51.100.89",
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        });

      const draftRes = await callMcp(
        tokenA,
        "create_content_draft",
        {
          platform: "linkedin",
          body: "Fast widgets cut onboarding time for fintech engineering teams.",
          sourceConversationId: "claude-conv-pg-1",
        },
        1,
      );
      expect(draftRes.status).toBe(200);
      const draftBody = parseBody(await draftRes.text());
      const draftItem = (draftBody.result?.structuredContent as { item: ContentItem }).item;
      expect(draftItem.status).toBe("draft");

      const submitRes = await callMcp(
        tokenA,
        "submit_content_for_approval",
        { contentId: draftItem.id },
        2,
      );
      expect(submitRes.status).toBe(200);

      const approveContentRes = await callMcp(
        tokenA,
        "approve_content",
        { contentId: draftItem.id },
        3,
      );
      expect(approveContentRes.status).toBe(200);
      const approvedBody = parseBody(await approveContentRes.text());
      const approvedItem = (approvedBody.result?.structuredContent as { item: ContentItem }).item;
      expect(approvedItem.status).toBe("approved");

      const saveMemRes = await callMcp(
        tokenA,
        "save_company_memory",
        {
          memoryType: "customer_insight",
          title: "Fintech onboarding SLA",
          content: "Fintech CTOs require sub-day sandbox provisioning.",
          source: "claude-conversation",
          approvalStatus: "user_approved",
          confidence: 0.85,
        },
        4,
      );
      expect(saveMemRes.status).toBe(200);
      const savedMemBody = parseBody(await saveMemRes.text());
      expect(savedMemBody.result?.isError).not.toBe(true);
      const savedEntry = (
        savedMemBody.result?.structuredContent as {
          result: { entry: { id: string; confidence: number } };
        }
      ).result.entry;
      expect(savedEntry.confidence).toBe(0.85);

      const searchApprovedRes = await callMcp(
        tokenA,
        "search_approved_content",
        { q: "fintech engineering" },
        5,
      );
      const searchApprovedBody = parseBody(await searchApprovedRes.text());
      const retrievedItems = (
        searchApprovedBody.result?.structuredContent as { items: ContentItem[] }
      ).items;
      expect(retrievedItems.map((i) => i.id)).toContain(draftItem.id);

      const searchMemRes = await callMcp(
        tokenA,
        "search_company_memory",
        { memoryType: "approved_content" },
        6,
      );
      const searchMemBody = parseBody(await searchMemRes.text());
      const ingestedEntries = (
        searchMemBody.result?.structuredContent as { entries: { sourceReference: string | null }[] }
      ).entries;
      expect(ingestedEntries.some((e) => e.sourceReference?.includes(draftItem.id))).toBe(true);

      const foreignSearchRes = await callMcp(
        tokenB,
        "search_approved_content",
        { q: "fintech" },
        7,
      );
      const foreignSearchBody = parseBody(await foreignSearchRes.text());
      expect(
        (foreignSearchBody.result?.structuredContent as { items: ContentItem[] }).items,
      ).toEqual([]);
    } finally {
      await fixture.close();
    }
  }, 30000);
});
