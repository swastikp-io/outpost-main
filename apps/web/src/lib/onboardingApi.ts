import {
  ApiErrorEnvelopeSchema,
  OnboardingStateSchema,
  WebsiteAutofillResultSchema,
  WorkspaceSettingsSchema,
  type OnboardingState,
  type OnboardingStepId,
  type WebsiteAutofillResult,
  type WorkspaceSettings,
} from "@outpost/shared";
import { webEnv } from "./env.js";

export interface OnboardingApiIssue {
  step?: number;
  field: string;
  message: string;
}

export function issuesToFieldErrors(issues: OnboardingApiIssue[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    if (!(issue.field in errors)) errors[issue.field] = issue.message;
  }
  return errors;
}

export class OnboardingApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly issues: OnboardingApiIssue[];

  constructor(status: number, code: string, message: string, issues: OnboardingApiIssue[] = []) {
    super(message);
    this.name = "OnboardingApiError";
    this.status = status;
    this.code = code;
    this.issues = issues;
  }
}

function normalizeIssues(details: unknown): OnboardingApiIssue[] {
  if (typeof details !== "object" || details === null || !("issues" in details)) return [];
  const raw = details.issues;
  if (!Array.isArray(raw)) return [];
  const issues: OnboardingApiIssue[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const message = typeof record.message === "string" ? record.message : "Invalid value";
    if (typeof record.step === "number" && typeof record.field === "string") {
      issues.push({ step: record.step, field: record.field, message });
    } else if (typeof record.path === "string") {
      issues.push({ field: record.path, message });
    }
  }
  return issues;
}

async function requestJson(token: string, path: string, init?: RequestInit): Promise<unknown> {
  let response: Response;
  const headers = new Headers(init?.headers);
  headers.set("authorization", `Bearer ${token}`);
  if (init?.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  try {
    response = await fetch(`${webEnv.VITE_API_BASE_URL}${path}`, {
      ...init,
      headers,
    });
  } catch {
    throw new OnboardingApiError(
      0,
      "NETWORK_ERROR",
      "Could not reach the Outpost API. Check that apps/api is running.",
    );
  }

  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const envelope = ApiErrorEnvelopeSchema.safeParse(json);
    if (envelope.success) {
      throw new OnboardingApiError(
        response.status,
        envelope.data.error.code,
        envelope.data.error.message,
        normalizeIssues(envelope.data.error.details),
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

async function requestState(
  token: string,
  path: string,
  init?: RequestInit,
): Promise<OnboardingState> {
  const json = await requestJson(token, path, init);
  return OnboardingStateSchema.parse(json);
}

export function getOnboarding(token: string): Promise<OnboardingState> {
  return requestState(token, "/api/v1/onboarding");
}

export function saveOnboardingStep(
  token: string,
  step: OnboardingStepId,
  payload: Record<string, unknown>,
): Promise<OnboardingState> {
  return requestState(token, `/api/v1/onboarding/steps/${String(step)}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function completeOnboarding(token: string): Promise<OnboardingState> {
  return requestState(token, "/api/v1/onboarding/complete", { method: "POST" });
}

export async function autofillWebsite(
  token: string,
  websiteUrl: string,
): Promise<WebsiteAutofillResult> {
  const json = await requestJson(token, "/api/v1/onboarding/autofill-website", {
    method: "POST",
    body: JSON.stringify({ websiteUrl }),
  });
  return WebsiteAutofillResultSchema.parse(json);
}

export async function getWorkspaceSettings(token: string): Promise<WorkspaceSettings> {
  const json = await requestJson(token, "/api/v1/workspace");
  return WorkspaceSettingsSchema.parse(json);
}

export async function updateWorkspaceName(
  token: string,
  workspaceName: string,
): Promise<WorkspaceSettings> {
  const json = await requestJson(token, "/api/v1/workspace", {
    method: "PATCH",
    body: JSON.stringify({ workspaceName }),
  });
  return WorkspaceSettingsSchema.parse(json);
}
