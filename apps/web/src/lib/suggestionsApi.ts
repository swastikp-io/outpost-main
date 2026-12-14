import {
  SuggestionListResponseSchema,
  SuggestionSchema,
  type Suggestion,
  type SuggestionCategory,
  type SuggestionListResponse,
  type SuggestionStatus,
} from "@outpost/shared";
import { z } from "zod";
import { webEnv } from "./env.js";
import { issuesToFieldErrors, OnboardingApiError } from "./onboardingApi.js";

export { issuesToFieldErrors, OnboardingApiError };

export interface SuggestionListFilter {
  category?: SuggestionCategory | undefined;
  status?: SuggestionStatus | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

async function requestJson(token: string, path: string, init?: RequestInit): Promise<unknown> {
  let response: Response;
  const headers = new Headers(init?.headers);
  headers.set("authorization", `Bearer ${token}`);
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
      throw new OnboardingApiError(
        response.status,
        envelope.data.error.code,
        envelope.data.error.message,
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

export async function listSuggestionsPaged(
  token: string,
  filter: SuggestionListFilter,
): Promise<SuggestionListResponse> {
  const params = new URLSearchParams();
  if (filter.category !== undefined) params.set("category", filter.category);
  params.set("status", filter.status ?? "active");
  params.set("limit", String(filter.limit ?? 50));
  params.set("offset", String(filter.offset ?? 0));
  const json = await requestJson(token, `/api/v1/suggestions?${params.toString()}`);
  return SuggestionListResponseSchema.parse(json);
}

export async function listSuggestions(
  token: string,
  filter: SuggestionListFilter,
): Promise<Suggestion[]> {
  const result = await listSuggestionsPaged(token, filter);
  return result.suggestions;
}

export async function refreshSuggestions(token: string): Promise<Suggestion[]> {
  const json = await requestJson(token, "/api/v1/suggestions/refresh", { method: "POST" });
  return z.object({ suggestions: z.array(SuggestionSchema) }).parse(json).suggestions;
}

export async function dismissSuggestion(token: string, suggestionId: string): Promise<Suggestion> {
  const json = await requestJson(token, `/api/v1/suggestions/${suggestionId}/dismiss`, {
    method: "POST",
  });
  return SuggestionSchema.parse(json);
}

export async function completeSuggestion(token: string, suggestionId: string): Promise<Suggestion> {
  const json = await requestJson(token, `/api/v1/suggestions/${suggestionId}/complete`, {
    method: "POST",
  });
  return SuggestionSchema.parse(json);
}
