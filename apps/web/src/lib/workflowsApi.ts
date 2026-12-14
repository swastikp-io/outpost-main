import {
  WorkflowDefinitionsResponseSchema,
  WorkflowListResponseSchema,
  WorkflowStatusResponseSchema,
  type StartWorkflowInput,
  type WorkflowDefinitionSummary,
  type WorkflowRun,
  type WorkflowStatus,
  type WorkflowStatusResponse,
  type WorkflowType,
} from "@outpost/shared";
import { z } from "zod";
import { webEnv } from "./env.js";
import { issuesToFieldErrors, OnboardingApiError } from "./onboardingApi.js";

export { issuesToFieldErrors, OnboardingApiError };

export interface WorkflowListFilter {
  limit?: number | undefined;
  status?: WorkflowStatus | undefined;
  workflowType?: WorkflowType | undefined;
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

export async function listWorkflowDefinitions(token: string): Promise<WorkflowDefinitionSummary[]> {
  const json = await requestJson(token, "/api/v1/workflows/definitions");
  return WorkflowDefinitionsResponseSchema.parse(json).definitions;
}

export async function listWorkflowRuns(
  token: string,
  filter: WorkflowListFilter = {},
): Promise<WorkflowRun[]> {
  const params = new URLSearchParams();
  if (filter.limit !== undefined) params.set("limit", String(filter.limit));
  if (filter.status !== undefined) params.set("status", filter.status);
  if (filter.workflowType !== undefined) params.set("workflowType", filter.workflowType);
  const query = params.toString();
  const suffix = query !== "" ? `?${query}` : "";
  const json = await requestJson(token, `/api/v1/workflows${suffix}`);
  return WorkflowListResponseSchema.parse(json).runs;
}

export async function getWorkflowStatus(
  token: string,
  runId: string,
): Promise<WorkflowStatusResponse> {
  const json = await requestJson(token, `/api/v1/workflows/${runId}`);
  return WorkflowStatusResponseSchema.parse(json);
}

export async function getWorkflowResults(
  token: string,
  runId: string,
): Promise<WorkflowStatusResponse> {
  const json = await requestJson(token, `/api/v1/workflows/${runId}/results`);
  return WorkflowStatusResponseSchema.parse(json);
}

export async function startWorkflow(
  token: string,
  payload: Partial<StartWorkflowInput> & { workflowType: WorkflowType },
): Promise<WorkflowStatusResponse> {
  const json = await requestJson(token, "/api/v1/workflows", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return WorkflowStatusResponseSchema.parse(json);
}

export async function pauseWorkflow(token: string, runId: string): Promise<WorkflowStatusResponse> {
  const json = await requestJson(token, `/api/v1/workflows/${runId}/pause`, {
    method: "POST",
  });
  return WorkflowStatusResponseSchema.parse(json);
}

export async function resumeWorkflow(
  token: string,
  runId: string,
  payload: { approved?: boolean; note?: string } = {},
): Promise<WorkflowStatusResponse> {
  const json = await requestJson(token, `/api/v1/workflows/${runId}/resume`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return WorkflowStatusResponseSchema.parse(json);
}

export async function cancelWorkflow(
  token: string,
  runId: string,
): Promise<WorkflowStatusResponse> {
  const json = await requestJson(token, `/api/v1/workflows/${runId}/cancel`, {
    method: "POST",
  });
  return WorkflowStatusResponseSchema.parse(json);
}
