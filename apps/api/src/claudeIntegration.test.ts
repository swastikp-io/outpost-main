import { serve } from "@hono/node-server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { ContentItem } from "@outpost/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pkceChallengeS256 } from "./oauth/token.js";
import { ISSUER, makeStack, REDIRECT, USER_A, USER_B, VERIFIER } from "./testing/fakes.js";

/**
 * End-to-end Claude Desktop integration rehearsal: a real HTTP server, the
 * real OAuth handshake over HTTP (register → approve → token), and the
 * official MCP SDK client driving workflows A–D. The only simulated parts
 * are Supabase (in-memory stores behind the real services) and Claude's
 * language generation (the test composes draft text from retrieved
 * context, exactly as the server instructions direct Claude to do).
 */

interface Stack {
  base: string;
  close: () => Promise<void>;
  tokenFor: (userId: "a" | "b") => Promise<string>;
}

let stack: Stack;

async function oauthTokenOverHttp(
  base: string,
  supabaseToken: string,
  scope?: string,
): Promise<string> {
  const registerRes = await fetch(`${base}/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Claude Desktop Integration Test",
      redirect_uris: [REDIRECT],
      ...(scope ? { scope } : {}),
    }),
  });
  expect(registerRes.status).toBe(201);
  const { client_id: clientId } = (await registerRes.json()) as { client_id: string };

  const approveRes = await fetch(`${base}/oauth/authorize/approve`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${supabaseToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      clientId,
      redirectUri: REDIRECT,
      responseType: "code",
      state: "integration-state",
      codeChallenge: pkceChallengeS256(VERIFIER),
      codeChallengeMethod: "S256",
      resource: ISSUER,
      ...(scope ? { scope } : {}),
    }),
  });
  expect(approveRes.status).toBe(200);
  const { redirectUrl } = (await approveRes.json()) as { redirectUrl: string };
  const code = new URL(redirectUrl).searchParams.get("code") ?? "";
  expect(new URL(redirectUrl).searchParams.get("state")).toBe("integration-state");

  const tokenRes = await fetch(`${base}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      redirect_uri: REDIRECT,
      code_verifier: VERIFIER,
      resource: ISSUER,
    }).toString(),
  });
  expect(tokenRes.status).toBe(200);
  const grant = (await tokenRes.json()) as { access_token: string };
  return grant.access_token;
}

async function connectClient(token: string): Promise<Client> {
  const client = new Client({ name: "claude-integration-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${stack.base}/mcp`), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return client;
}

interface CallOutcome {
  structured: Record<string, unknown>;
  isError: boolean;
  text: string;
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<CallOutcome> {
  const result = (await client.callTool({ name, arguments: args })) as {
    content?: { text?: string }[];
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
  const first = result.content?.[0]?.text ?? "";
  return {
    structured: result.structuredContent ?? {},
    isError: result.isError === true,
    text: first,
  };
}

beforeAll(async () => {
  const { app } = makeStack();
  const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
  await new Promise<void>((resolve) => {
    server.once("listening", () => {
      resolve();
    });
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("test server did not bind");
  }
  const base = `http://127.0.0.1:${String(address.port)}`;
  stack = {
    base,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
    tokenFor: (who) => oauthTokenOverHttp(base, who === "a" ? "supabase-a" : "supabase-b"),
  };
});

afterAll(async () => {
  await stack.close();
});

describe("Claude Desktop integration (workflows A–D)", () => {
  it("advertises instructions, prompts, and Claude-optimized tool descriptions", async () => {
    const token = await stack.tokenFor("a");
    const initRes = await fetch(`${stack.base}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "raw-check", version: "1.0.0" },
        },
      }),
    });
    expect(initRes.status).toBe(200);
    const initText = await initRes.text();
    const initJsonText = initText.startsWith("event:")
      ? (initText.split("\n").find((line) => line.startsWith("data:")) ?? "").slice(5).trim()
      : initText;
    const initBody = JSON.parse(initJsonText) as {
      result?: {
        instructions?: string;
        serverInfo?: { name: string; icons?: { src: string; mimeType?: string }[] };
      };
    };
    expect(initBody.result?.serverInfo?.name).toBe("outpost-remote-mcp");
    expect(initBody.result?.serverInfo?.icons).toEqual([
      { src: "http://localhost:8787/mcp/icon.png", mimeType: "image/png" },
    ]);
    const iconRes = await fetch(`${stack.base}/mcp/icon.png`);
    expect(iconRes.status).toBe(200);
    expect(iconRes.headers.get("content-type")).toBe("image/png");
    const iconBytes = new Uint8Array(await iconRes.arrayBuffer());
    expect(Array.from(iconBytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(initBody.result?.instructions).toContain("never invent company metrics");
    expect(initBody.result?.instructions).toContain("get_company_context");
    expect(initBody.result?.instructions).toContain("explicit user approval");

    const client = await connectClient(token);
    try {
      const tools = await client.listTools();
      const byName = new Map(tools.tools.map((tool) => [tool.name, tool]));
      expect(byName.size).toBe(31);
      expect(byName.get("execute_marketing_workflow")?.description).toContain("workflows:run");
      expect(byName.get("save_company_memory")?.description).toContain("unverified");
      expect(byName.get("search_company_memory")?.description).toContain("hypotheses");
      expect(byName.get("get_company_context")?.description).toContain("MUTATES DATA: no");
      expect(byName.get("approve_content")?.description).toContain("explicit");
      expect(byName.get("create_content_draft")?.description).toContain("NOT approved");
      expect(byName.get("get_company_context")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("archive_content")?.annotations?.destructiveHint).toBe(true);

      const prompts = await client.listPrompts();
      expect(prompts.prompts.map((p) => p.name)).toEqual(
        expect.arrayContaining([
          "company_briefing",
          "draft_linkedin_post",
          "review_approved_history",
        ]),
      );
      const prompt = await client.getPrompt({
        name: "draft_linkedin_post",
        arguments: { topic: "our latest feature" },
      });
      const firstMessage = prompt.messages[0];
      const promptText = (firstMessage?.content as { text?: string } | undefined)?.text ?? "";
      expect(promptText).toContain("get_company_context");
      expect(promptText).toContain("create_content_draft");
    } finally {
      await client.close();
    }
  });

  it("runs workflows A–D end to end over MCP", async () => {
    const tokenA = await stack.tokenFor("a");
    const tokenB = await stack.tokenFor("b");
    const clientA = await connectClient(tokenA);

    // Seed history through MCP itself (workflow C mechanics) so workflow D has data.
    const historical = await call(clientA, "create_content_draft", {
      platform: "linkedin",
      body: "Our positioning: fast onboarding for fintech teams.",
      sourceConversationId: "claude-desktop-test",
    });
    const historicalItem = historical.structured.item as ContentItem;
    expect(historicalItem.status).toBe("draft");
    await call(clientA, "submit_content_for_approval", { contentId: historicalItem.id });
    const historicalApproved = await call(clientA, "approve_content", {
      contentId: historicalItem.id,
    });
    expect((historicalApproved.structured.item as ContentItem).status).toBe("approved");

    // Workflow A: retrieve company context.
    const context = await call(clientA, "get_company_context");
    expect(context.isError).toBe(false);
    const result = context.structured.result as {
      identity: { name: string };
      icp: { targetIndustries: string[] };
      marketing: { competitors: string[]; positioning: string };
    };
    expect(result.identity.name).toBe("Acme");
    expect(result.icp.targetIndustries).toEqual(["Fintech"]);
    expect(result.marketing.competitors).toEqual(["Beta"]);

    // Workflow D: retrieve historical approved content about positioning.
    const history = await call(clientA, "search_approved_content", { q: "positioning" });
    const historyItems = history.structured.items as ContentItem[];
    expect(historyItems.map((i) => i.id)).toContain(historicalItem.id);

    // Workflow B: context + approved style, then draft (test plays Claude's
    // language role, composing from retrieved fields exactly as instructed).
    const approvedStyle = await call(clientA, "get_approved_content", { platform: "linkedin" });
    expect((approvedStyle.structured.items as ContentItem[]).length).toBeGreaterThan(0);
    const draftBody = `We built faster onboarding for ${result.icp.targetIndustries[0] ?? "teams"} teams. ${result.marketing.positioning} — here's what changed.`;
    const draft = await call(clientA, "create_content_draft", {
      platform: "linkedin",
      body: draftBody,
      sourceConversationId: "claude-desktop-test",
    });
    const draftItem = draft.structured.item as ContentItem;
    expect(draftItem.status).toBe("draft");
    expect(draftItem.approvedAt).toBeNull();
    const approvedNow = await call(clientA, "search_approved_content", { q: "what changed" });
    expect((approvedNow.structured.items as ContentItem[]).map((i) => i.id)).not.toContain(
      draftItem.id,
    );

    // Workflow C: explicit approval -> submit -> approve -> verify response.
    const submitted = await call(clientA, "submit_content_for_approval", {
      contentId: draftItem.id,
    });
    expect((submitted.structured.item as ContentItem).status).toBe("pending_approval");
    const approved = await call(clientA, "approve_content", { contentId: draftItem.id });
    const approvedItem = approved.structured.item as ContentItem;
    expect(approvedItem.status).toBe("approved");
    expect(approvedItem.approvedAt).not.toBeNull();
    expect(approvedItem.companyId).toBe(draftItem.companyId);

    // Memory: explicitly save a user-approved insight; approval of content
    // above also ingested an approved_content memory (checked below).
    const savedMemory = await call(clientA, "save_company_memory", {
      memoryType: "customer_insight",
      title: "Onboarding speed wins deals",
      content: "Prospects repeatedly cite onboarding speed as the deciding factor.",
      source: "claude-conversation",
      approvalStatus: "user_approved",
      confidence: 0.8,
    });
    const savedEntry = savedMemory.structured.result as { entry: { id: string } };
    expect(savedMemory.isError).toBe(false);
    expect(savedEntry.entry.id).toBeTruthy();

    // Cross-company isolation: company B sees none of company A's library.
    const clientB = await connectClient(tokenB);
    try {
      const foreign = await call(clientB, "search_approved_content", { q: "onboarding" });
      expect(foreign.structured.items as ContentItem[]).toEqual([]);
      const foreignProfile = await call(clientB, "get_company_profile");
      const foreignIdentity = (foreignProfile.structured.result as { identity: { name: string } })
        .identity;
      expect(foreignIdentity.name).toBe("Beta Co");
    } finally {
      await clientB.close();
    }

    // Subsequent conversation: a fresh client/token retrieval finds the item.
    await clientA.close();
    const tokenA2 = await stack.tokenFor("a");
    const clientA2 = await connectClient(tokenA2);
    try {
      const later = await call(clientA2, "search_approved_content", { q: "what changed" });
      const laterItems = later.structured.items as ContentItem[];
      expect(laterItems.map((i) => i.id)).toContain(draftItem.id);
      expect(laterItems[0]?.status).toBe("approved");

      // Memory persists across conversations with provenance intact.
      const laterMemory = await call(clientA2, "search_company_memory", { q: "onboarding speed" });
      const laterEntries = laterMemory.structured.entries as {
        id: string;
        approvalStatus: string;
      }[];
      expect(laterEntries.map((e) => e.id)).toContain(savedEntry.entry.id);
      const ingested = await call(clientA2, "search_company_memory", {
        memoryType: "approved_content",
      });
      const ingestedEntries = ingested.structured.entries as { sourceReference: string | null }[];
      expect(ingestedEntries.some((e) => e.sourceReference?.includes(draftItem.id))).toBe(true);
    } finally {
      await clientA2.close();
    }
    expect(USER_A).toBeTruthy();
    expect(USER_B).toBeTruthy();
  }, 30000);
});
