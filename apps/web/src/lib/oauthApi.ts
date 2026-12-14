import { z } from "zod";
import { webEnv } from "./env.js";

const ClientInfoSchema = z.object({
  client_name: z.string(),
  scope: z.string(),
  redirect_uris: z.array(z.string()),
});

export interface OAuthClientInfo {
  clientName: string;
  scope: string;
  redirectUris: string[];
}

export interface ApproveAuthorizationInput {
  clientId: string;
  redirectUri: string;
  scope: string | undefined;
  state: string | undefined;
  codeChallenge: string;
  codeChallengeMethod: string;
  resource: string | undefined;
}

async function readErrorMessage(response: Response): Promise<string> {
  const json: unknown = await response.json().catch(() => null);
  if (typeof json === "object" && json !== null && "error_description" in json) {
    const description = json.error_description;
    if (typeof description === "string") return description;
  }
  if (typeof json === "object" && json !== null && "error" in json) {
    const error = (json as { error: { message?: unknown } }).error;
    if (typeof error.message === "string") return error.message;
  }
  return `Request failed with status ${String(response.status)}.`;
}

export async function getOAuthClientInfo(clientId: string): Promise<OAuthClientInfo> {
  const response = await fetch(
    `${webEnv.VITE_API_BASE_URL}/oauth/client-info?client_id=${encodeURIComponent(clientId)}`,
  );
  if (!response.ok) throw new Error(await readErrorMessage(response));
  const parsed = ClientInfoSchema.parse(await response.json());
  return {
    clientName: parsed.client_name,
    scope: parsed.scope,
    redirectUris: parsed.redirect_uris,
  };
}

export async function approveOAuthAuthorization(
  token: string,
  input: ApproveAuthorizationInput,
): Promise<string> {
  const response = await fetch(`${webEnv.VITE_API_BASE_URL}/oauth/authorize/approve`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      clientId: input.clientId,
      redirectUri: input.redirectUri,
      responseType: "code",
      scope: input.scope,
      state: input.state,
      codeChallenge: input.codeChallenge,
      codeChallengeMethod: input.codeChallengeMethod,
      resource: input.resource,
    }),
  });
  if (!response.ok) throw new Error(await readErrorMessage(response));
  const parsed = z.object({ redirectUrl: z.url() }).parse(await response.json());
  return parsed.redirectUrl;
}
