import {
  ContentItemSchema,
  ContentListResponseSchema,
  ContentVersionSchema,
  type ContentItem,
  type ContentListResponse,
  type ContentPlatform,
  type ContentStatus,
  type ContentVersion,
} from "@outpost/shared";
import { z } from "zod";
import { webEnv } from "./env.js";
import { issuesToFieldErrors, OnboardingApiError } from "./onboardingApi.js";

export { issuesToFieldErrors, OnboardingApiError };
export type ContentApiError = OnboardingApiError;

export interface ContentListFilter {
  platform?: ContentPlatform | undefined;
  status?: ContentStatus | undefined;
  q?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

async function requestJson(token: string, path: string, init?: RequestInit): Promise<unknown> {
  let response: Response;
  const headers = new Headers(init?.headers);
  headers.set("authorization", `Bearer ${token}`);
  if (init?.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  try {
    response = await fetch(`${webEnv.VITE_API_BASE_URL}${path}`, { ...init, headers });
  } catch {
    throw new OnboardingApiError(
      0,
      "NETWORK_ERROR",
      "Could not reach the Outpost API. Check that apps/api is running.",
    );
  }
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const envelope = z
      .object({
        error: z.object({
          code: z.string(),
          message: z.string(),
          details: z.unknown().optional(),
        }),
      })
      .safeParse(json);
    if (envelope.success) {
      const details = envelope.data.error.details;
      const issues =
        typeof details === "object" && details !== null && "issues" in details
          ? (details as { issues: { path: string; message: string }[] }).issues.map((issue) => ({
              field: issue.path,
              message: issue.message,
            }))
          : [];
      throw new OnboardingApiError(
        response.status,
        envelope.data.error.code,
        envelope.data.error.message,
        issues,
      );
    }
    throw new OnboardingApiError(
      response.status,
      "UNEXPECTED_ERROR",
      `Request failed with status ${String(response.status)}.`,
    );
  }
  return json;
}

function listQuery(filter: ContentListFilter): string {
  const params = new URLSearchParams();
  if (filter.platform !== undefined) params.set("platform", filter.platform);
  if (filter.status !== undefined) params.set("status", filter.status);
  if (filter.q !== undefined && filter.q !== "") params.set("q", filter.q);
  if (filter.from !== undefined) params.set("from", filter.from);
  if (filter.to !== undefined) params.set("to", filter.to);
  params.set("limit", String(filter.limit ?? 50));
  params.set("offset", String(filter.offset ?? 0));
  return `?${params.toString()}`;
}

export async function listContent(
  token: string,
  filter: ContentListFilter,
): Promise<ContentListResponse> {
  const json = await requestJson(token, `/api/v1/content${listQuery(filter)}`);
  return ContentListResponseSchema.parse(json);
}

export async function getApprovedContent(
  token: string,
  platform?: ContentPlatform,
): Promise<ContentListResponse> {
  const suffix = platform ? `?platform=${platform}` : "";
  const json = await requestJson(token, `/api/v1/content/approved${suffix}`);
  return ContentListResponseSchema.parse(json);
}

export async function getContent(token: string, contentId: string): Promise<ContentItem> {
  const json = await requestJson(token, `/api/v1/content/${contentId}`);
  return ContentItemSchema.parse(json);
}

export async function listContentVersions(
  token: string,
  contentId: string,
): Promise<ContentVersion[]> {
  const json = await requestJson(token, `/api/v1/content/${contentId}/versions`);
  return z.object({ versions: z.array(ContentVersionSchema) }).parse(json).versions;
}

export async function createContent(
  token: string,
  payload: Record<string, unknown>,
): Promise<ContentItem> {
  const json = await requestJson(token, "/api/v1/content", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return ContentItemSchema.parse(json);
}

export async function updateContent(
  token: string,
  contentId: string,
  payload: Record<string, unknown>,
): Promise<ContentItem> {
  const json = await requestJson(token, `/api/v1/content/${contentId}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
  return ContentItemSchema.parse(json);
}

export type ContentTransition = "submit" | "approve" | "archive";

export async function transitionContent(
  token: string,
  contentId: string,
  action: ContentTransition,
): Promise<ContentItem> {
  const json = await requestJson(token, `/api/v1/content/${contentId}/${action}`, {
    method: "POST",
  });
  return ContentItemSchema.parse(json);
}
