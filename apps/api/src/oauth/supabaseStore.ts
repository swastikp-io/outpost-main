import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AuthorizationCodeRecord,
  OAuthClientRecord,
  OAuthStore,
  TenantResolution,
  TokenRecord,
} from "./store.js";

interface ClientRow {
  client_id: string;
  client_secret_hash: string | null;
  client_name: string;
  redirect_uris: string[];
  scope: string;
  grant_types: string[];
  token_endpoint_auth_method: string;
  created_at: string;
}

interface CodeRow {
  code_hash: string;
  client_id: string;
  user_id: string;
  workspace_id: string;
  company_id: string;
  scope: string;
  redirect_uri: string;
  code_challenge: string;
  code_challenge_method: string;
  resource: string | null;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

interface TokenRow {
  id: string;
  family_id: string;
  client_id: string;
  user_id: string;
  workspace_id: string;
  company_id: string;
  scope: string;
  resource: string | null;
  access_token_hash: string;
  refresh_token_hash: string | null;
  access_expires_at: string;
  refresh_expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

function toClient(row: ClientRow): OAuthClientRecord {
  return {
    clientId: row.client_id,
    clientSecretHash: row.client_secret_hash,
    clientName: row.client_name,
    redirectUris: row.redirect_uris,
    scope: row.scope,
    grantTypes: row.grant_types,
    tokenEndpointAuthMethod: row.token_endpoint_auth_method,
    createdAt: row.created_at,
  };
}

function toCode(row: CodeRow): AuthorizationCodeRecord {
  return {
    codeHash: row.code_hash,
    clientId: row.client_id,
    userId: row.user_id,
    workspaceId: row.workspace_id,
    companyId: row.company_id,
    scope: row.scope,
    redirectUri: row.redirect_uri,
    codeChallenge: row.code_challenge,
    codeChallengeMethod: row.code_challenge_method,
    resource: row.resource,
    expiresAt: row.expires_at,
    usedAt: row.used_at,
    createdAt: row.created_at,
  };
}

function toToken(row: TokenRow): TokenRecord {
  return {
    id: row.id,
    familyId: row.family_id,
    clientId: row.client_id,
    userId: row.user_id,
    workspaceId: row.workspace_id,
    companyId: row.company_id,
    scope: row.scope,
    resource: row.resource,
    accessTokenHash: row.access_token_hash,
    refreshTokenHash: row.refresh_token_hash,
    accessExpiresAt: row.access_expires_at,
    refreshExpiresAt: row.refresh_expires_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  };
}

/** Supabase-backed OAuth store. Secrets/codes/tokens arrive pre-hashed. */
export class SupabaseOAuthStore implements OAuthStore {
  constructor(private readonly client: SupabaseClient) {}

  async createClient(record: OAuthClientRecord): Promise<OAuthClientRecord> {
    const result = await this.client
      .from("oauth_clients")
      .insert({
        client_id: record.clientId,
        client_secret_hash: record.clientSecretHash,
        client_name: record.clientName,
        redirect_uris: record.redirectUris,
        scope: record.scope,
        grant_types: record.grantTypes,
        token_endpoint_auth_method: record.tokenEndpointAuthMethod,
        created_at: record.createdAt,
      })
      .select("*")
      .single();
    if (result.error) throw result.error;
    return toClient(result.data as ClientRow);
  }

  async getClient(clientId: string): Promise<OAuthClientRecord | null> {
    const result = await this.client
      .from("oauth_clients")
      .select("*")
      .eq("client_id", clientId)
      .maybeSingle();
    if (result.error) throw result.error;
    return result.data ? toClient(result.data as ClientRow) : null;
  }

  async createCode(record: AuthorizationCodeRecord): Promise<void> {
    const result = await this.client.from("oauth_authorization_codes").insert({
      code_hash: record.codeHash,
      client_id: record.clientId,
      user_id: record.userId,
      workspace_id: record.workspaceId,
      company_id: record.companyId,
      scope: record.scope,
      redirect_uri: record.redirectUri,
      code_challenge: record.codeChallenge,
      code_challenge_method: record.codeChallengeMethod,
      resource: record.resource,
      expires_at: record.expiresAt,
      used_at: record.usedAt,
      created_at: record.createdAt,
    });
    if (result.error) throw result.error;
  }

  async getCode(codeHash: string): Promise<AuthorizationCodeRecord | null> {
    const result = await this.client
      .from("oauth_authorization_codes")
      .select("*")
      .eq("code_hash", codeHash)
      .maybeSingle();
    if (result.error) throw result.error;
    return result.data ? toCode(result.data as CodeRow) : null;
  }

  async consumeCode(codeHash: string, atIso: string): Promise<AuthorizationCodeRecord | null> {
    const result = await this.client
      .from("oauth_authorization_codes")
      .update({ used_at: atIso })
      .eq("code_hash", codeHash)
      .is("used_at", null)
      .gt("expires_at", atIso)
      .select("*")
      .maybeSingle();
    if (result.error) throw result.error;
    return result.data ? toCode(result.data as CodeRow) : null;
  }

  async createToken(record: TokenRecord): Promise<void> {
    const result = await this.client.from("oauth_tokens").insert({
      id: record.id,
      family_id: record.familyId,
      client_id: record.clientId,
      user_id: record.userId,
      workspace_id: record.workspaceId,
      company_id: record.companyId,
      scope: record.scope,
      resource: record.resource,
      access_token_hash: record.accessTokenHash,
      refresh_token_hash: record.refreshTokenHash,
      access_expires_at: record.accessExpiresAt,
      refresh_expires_at: record.refreshExpiresAt,
      revoked_at: record.revokedAt,
      created_at: record.createdAt,
    });
    if (result.error) throw result.error;
  }

  async getTokenByAccessHash(hash: string): Promise<TokenRecord | null> {
    const result = await this.client
      .from("oauth_tokens")
      .select("*")
      .eq("access_token_hash", hash)
      .maybeSingle();
    if (result.error) throw result.error;
    return result.data ? toToken(result.data as TokenRow) : null;
  }

  async getTokenByRefreshHash(hash: string): Promise<TokenRecord | null> {
    const result = await this.client
      .from("oauth_tokens")
      .select("*")
      .eq("refresh_token_hash", hash)
      .maybeSingle();
    if (result.error) throw result.error;
    return result.data ? toToken(result.data as TokenRow) : null;
  }

  async revokeToken(tokenId: string, atIso: string): Promise<void> {
    const result = await this.client
      .from("oauth_tokens")
      .update({ revoked_at: atIso })
      .eq("id", tokenId);
    if (result.error) throw result.error;
  }

  async revokeTokenFamily(familyId: string, atIso: string): Promise<void> {
    const result = await this.client
      .from("oauth_tokens")
      .update({ revoked_at: atIso })
      .eq("family_id", familyId)
      .is("revoked_at", null);
    if (result.error) throw result.error;
  }

  async resolveTenant(userId: string): Promise<TenantResolution | null> {
    const membership = await this.client
      .from("workspace_members")
      .select("workspace_id")
      .eq("user_id", userId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (membership.error) throw membership.error;
    if (!membership.data) return null;
    const workspaceId = membership.data.workspace_id as string;
    const company = await this.client
      .from("companies")
      .select("id, onboarding_status")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (company.error) throw company.error;
    if (!company.data) return null;
    return {
      workspaceId,
      companyId: company.data.id as string,
      onboardingCompleted: company.data.onboarding_status === "completed",
    };
  }
}
