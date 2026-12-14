import {
  AcceptWorkspaceInvitationResponseSchema,
  ApiErrorEnvelopeSchema,
  CreateWorkspaceInvitationResponseSchema,
  WorkspaceInvitationListResponseSchema,
  WorkspaceInvitationSchema,
  type AcceptWorkspaceInvitationResponse,
  type CreateWorkspaceInvitationInput,
  type CreateWorkspaceInvitationResponse,
  type WorkspaceInvitation,
} from "@outpost/shared";
import { webEnv } from "./env.js";
import { OnboardingApiError } from "./onboardingApi.js";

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

export async function listWorkspaceInvitations(token: string): Promise<WorkspaceInvitation[]> {
  const json = await requestJson(token, "/api/v1/workspace/invitations");
  return WorkspaceInvitationListResponseSchema.parse(json).invitations;
}

export async function createWorkspaceInvitation(
  token: string,
  input: CreateWorkspaceInvitationInput,
): Promise<CreateWorkspaceInvitationResponse> {
  const json = await requestJson(token, "/api/v1/workspace/invitations", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return CreateWorkspaceInvitationResponseSchema.parse(json);
}

export async function revokeWorkspaceInvitation(
  token: string,
  invitationId: string,
): Promise<WorkspaceInvitation> {
  const json = await requestJson(token, `/api/v1/workspace/invitations/${invitationId}/revoke`, {
    method: "POST",
  });
  return WorkspaceInvitationSchema.parse(json);
}

export async function acceptWorkspaceInvitation(
  token: string,
  inviteToken: string,
): Promise<AcceptWorkspaceInvitationResponse> {
  const json = await requestJson(token, "/api/v1/workspace/invitations/accept", {
    method: "POST",
    body: JSON.stringify({ token: inviteToken }),
  });
  return AcceptWorkspaceInvitationResponseSchema.parse(json);
}
