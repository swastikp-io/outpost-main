import {
  CompanyMemoryEntrySchema,
  MemoryListResponseSchema,
  type CompanyMemoryEntry,
  type MemoryApprovalStatus,
  type MemoryListResponse,
  type MemoryType,
} from "@outpost/shared";
import { z } from "zod";
import { webEnv } from "./env.js";
import { issuesToFieldErrors, OnboardingApiError } from "./onboardingApi.js";

export { issuesToFieldErrors, OnboardingApiError };

export interface MemoryListFilter {
  q?: string | undefined;
  memoryType?: MemoryType | undefined;
  approvalStatus?: MemoryApprovalStatus | undefined;
  includeOutdated?: boolean | undefined;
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

export async function listMemoryPaged(
  token: string,
  filter: MemoryListFilter,
): Promise<MemoryListResponse> {
  const params = new URLSearchParams();
  if (filter.q !== undefined && filter.q !== "") params.set("q", filter.q);
  if (filter.memoryType !== undefined) params.set("memoryType", filter.memoryType);
  if (filter.approvalStatus !== undefined) params.set("approvalStatus", filter.approvalStatus);
  params.set("includeOutdated", String(filter.includeOutdated ?? false));
  params.set("limit", String(filter.limit ?? 50));
  params.set("offset", String(filter.offset ?? 0));
  const json = await requestJson(token, `/api/v1/memory?${params.toString()}`);
  return MemoryListResponseSchema.parse(json);
}

export async function listMemory(
  token: string,
  filter: MemoryListFilter,
): Promise<CompanyMemoryEntry[]> {
  const result = await listMemoryPaged(token, filter);
  return result.entries;
}

export async function createMemory(
  token: string,
  payload: Record<string, unknown>,
): Promise<CompanyMemoryEntry> {
  const json = await requestJson(token, "/api/v1/memory", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return CompanyMemoryEntrySchema.parse(json);
}

export async function updateMemory(
  token: string,
  entryId: string,
  payload: Record<string, unknown>,
): Promise<CompanyMemoryEntry> {
  const json = await requestJson(token, `/api/v1/memory/${entryId}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
  return CompanyMemoryEntrySchema.parse(json);
}

export type MemoryTransition = "approve" | "verify" | "reject" | "archive";

export async function transitionMemory(
  token: string,
  entryId: string,
  action: MemoryTransition,
): Promise<CompanyMemoryEntry> {
  const json = await requestJson(token, `/api/v1/memory/${entryId}/${action}`, {
    method: "POST",
  });
  return CompanyMemoryEntrySchema.parse(json);
}

export async function supersedeMemory(
  token: string,
  entryId: string,
  payload: Record<string, unknown>,
): Promise<CompanyMemoryEntry> {
  const json = await requestJson(token, `/api/v1/memory/${entryId}/supersede`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return CompanyMemoryEntrySchema.parse(json);
}
