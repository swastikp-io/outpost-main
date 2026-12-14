import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { registerOutpostTools, type McpToolDeps } from "./tools.js";

export interface McpBoundaryDescriptor {
  serverName: string;
  version: string;
  authStandard: "oauth-2.1-pkce";
  transport: "streamable-http";
}

export const OUTPOST_MCP_BOUNDARY: McpBoundaryDescriptor = {
  serverName: "outpost-remote-mcp",
  version: "0.1.0",
  authStandard: "oauth-2.1-pkce",
  transport: "streamable-http",
};

/**
 * Instructions sent to every MCP client at initialization. This is the
 * conversation contract for Claude: ground answers in Outpost data, never
 * invent facts/metrics, and never claim an action succeeded without a
 * successful tool response.
 */
export const OUTPOST_SERVER_INSTRUCTIONS = [
  "You are connected to Outpost, the user's company intelligence and approved-content library.",
  "Ground every company-specific claim in Outpost tool results. Call get_company_context before answering questions about the company, its product, ICP, competitors, positioning, or objectives instead of asking the user to repeat information Outpost already has.",
  "Distinguish verified facts (returned by tools) from assumptions or suggestions. If a field is null or missing, say it is not recorded in Outpost; never invent company metrics, customer names, pricing, or results.",
  "When generating LinkedIn or X content: first retrieve company context (get_company_context), then retrieve relevant approved content (get_approved_content or search_approved_content) to learn the established style and avoid repetition. Draft original content for THIS company, present the draft to the user, and wait for their explicit approval before ANY saving step.",
  "Use company memory deliberately: before writing content, developing positioning, planning campaigns, competitive analysis, or strategy, retrieve ONLY relevant memory with targeted filters (search_company_memory by type/text, get_relevant_brand_context for voice/positioning, get_relevant_content_examples for style) — do not dump the entire memory into every request. Every memory entry carries approvalStatus: verified = confirmed fact, user_approved = approved insight, unverified = hypothesis — never present an unverified entry as an established fact, and label it as unconfirmed when you use it. Superseded/expired entries are excluded by default; cite source/sourceReference when you rely on a memory.",
  "Save memory only for user-authorized knowledge: when the user explicitly asks you to remember something or approves an insight/decision, call save_company_memory with its source and honest confidence (default approvalStatus unverified unless the user explicitly approved it), or supersede_company_memory when a fact has changed. Never treat ordinary conversation statements as verified company knowledge, and never invent memories.",
  "Never save content as approved before explicit user approval in this conversation. The saving sequence is: create_content_draft (creates a draft only), show it, and only after the user explicitly approves the exact text call submit_content_for_approval and then approve_content. If approve_content fails (for example the user lacks the owner/admin role or scope), report that the content is pending approval — never claim it is approved.",
  "Never claim an action succeeded unless the tool returned a successful result. Report tool errors honestly and quote the returned item data (id, status, version) when confirming storage.",
  "When the user asks what was previously written or published, retrieve approved historical content with search_approved_content / get_approved_content and answer from those records; say so when nothing matches.",
  "Ask clarifying questions only when essential context is genuinely missing from Outpost and the user's message; otherwise proceed with what Outpost holds and note assumptions.",
  "You never need a company_id, password, API key, or Supabase credential: authorization comes from the connected Outpost account. Never ask the user for secrets. Content saved to Outpost is stored in the library only — it is not published anywhere.",
].join("\n\n");

/**
 * Workflow prompts Claude can offer the user. They encode the required
 * tool sequences (context → approved history → draft → approval) directly
 * in the prompt text the model receives.
 */
export function registerOutpostPrompts(server: McpServer): void {
  server.registerPrompt(
    "company_briefing",
    {
      title: "Company briefing",
      description:
        "Summarize everything Outpost knows about the company and flag what is missing, using get_company_context.",
    },
    () => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: [
              "Tell me everything you know about my company.",
              "Call get_company_context first. Summarize the company, product, ideal customer profile, competitors, and marketing objectives strictly from what it returns.",
              "Then list any information that is missing or null — do not invent it. Call out assumptions separately from verified facts.",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "draft_linkedin_post",
    {
      title: "Draft a LinkedIn post",
      description:
        "Draft a company-specific LinkedIn post: retrieve context and approved history first, present the draft, and wait for explicit approval before saving.",
      argsSchema: {
        topic: z.string().describe("What the LinkedIn post should be about"),
      },
    },
    ({ topic }) => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: [
              `Write a LinkedIn post about: ${topic}`,
              "Workflow: 1) Call get_company_context and note the product, ICP, positioning, and competitors. 2) Call get_approved_content or search_approved_content for LinkedIn to learn the established writing style. 3) Draft original content grounded in the retrieved facts — never invent metrics or customer claims. 4) Present the draft to me and ask for approval. Do NOT call create_content_draft yet.",
              "Only if I explicitly approve the exact text: call create_content_draft, then submit_content_for_approval, then approve_content, and confirm success only from the tool responses (quote the returned id/status). If approval tools fail, tell me the content is still pending and why.",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "review_approved_history",
    {
      title: "Review approved content history",
      description:
        "Retrieve previously approved content about a topic from Outpost and summarize what was approved and when.",
      argsSchema: {
        topic: z.string().describe("Topic to search approved content for"),
      },
    },
    ({ topic }) => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: [
              `Show me what we previously approved about: ${topic}`,
              "Call search_approved_content with that topic (and get_approved_content if needed). Summarize the matching approved items with their approval timestamps. If nothing matches, say Outpost holds no approved content on that topic — do not invent history.",
            ].join("\n"),
          },
        },
      ],
    }),
  );
}

export interface OutpostMcpServerOptions {
  iconUrl?: string;
}

/**
 * Creates an Outpost MCP server instance. When tool deps are supplied, all
 * business tools are registered; handlers capture the authenticated
 * principal (set per-request by the HTTP layer) and never accept a
 * client-supplied company id. Without deps this returns a bare server,
 * which keeps unit tests for the boundary light.
 */
export function createOutpostMcpServer(
  deps?: McpToolDeps,
  options?: OutpostMcpServerOptions,
): McpServer {
  const server = new McpServer(
    {
      name: OUTPOST_MCP_BOUNDARY.serverName,
      version: OUTPOST_MCP_BOUNDARY.version,
      ...(options?.iconUrl ? { icons: [{ src: options.iconUrl, mimeType: "image/png" }] } : {}),
    },
    { instructions: OUTPOST_SERVER_INSTRUCTIONS },
  );
  registerOutpostPrompts(server);
  if (deps) registerOutpostTools(server, deps);
  return server;
}
