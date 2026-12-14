export type OAuthErrorCode =
  | "invalid_request"
  | "invalid_client"
  | "invalid_grant"
  | "unauthorized_client"
  | "unsupported_grant_type"
  | "invalid_scope"
  | "invalid_target"
  | "access_denied"
  | "server_error";

export class OAuthDomainError extends Error {
  readonly code: OAuthErrorCode;
  constructor(code: OAuthErrorCode, message: string) {
    super(message);
    this.name = "OAuthDomainError";
    this.code = code;
  }
}

export interface OAuthClientRecord {
  clientId: string;
  clientSecretHash: string | null;
  clientName: string;
  redirectUris: string[];
  scope: string;
  grantTypes: string[];
  tokenEndpointAuthMethod: string;
  createdAt: string;
}

export interface AuthorizationCodeRecord {
  codeHash: string;
  clientId: string;
  userId: string;
  workspaceId: string;
  companyId: string;
  scope: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  resource: string | null;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

export interface TokenRecord {
  id: string;
  familyId: string;
  clientId: string;
  userId: string;
  workspaceId: string;
  companyId: string;
  scope: string;
  resource: string | null;
  accessTokenHash: string;
  refreshTokenHash: string | null;
  accessExpiresAt: string;
  refreshExpiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface TenantResolution {
  workspaceId: string;
  companyId: string;
  onboardingCompleted: boolean;
}

/** Persistence port for the OAuth authorization server (hashed secrets/codes/tokens only). */
export interface OAuthStore {
  createClient(record: OAuthClientRecord): Promise<OAuthClientRecord>;
  getClient(clientId: string): Promise<OAuthClientRecord | null>;
  createCode(record: AuthorizationCodeRecord): Promise<void>;
  getCode(codeHash: string): Promise<AuthorizationCodeRecord | null>;
  consumeCode(codeHash: string, atIso: string): Promise<AuthorizationCodeRecord | null>;
  createToken(record: TokenRecord): Promise<void>;
  getTokenByAccessHash(hash: string): Promise<TokenRecord | null>;
  getTokenByRefreshHash(hash: string): Promise<TokenRecord | null>;
  revokeToken(tokenId: string, atIso: string): Promise<void>;
  revokeTokenFamily(familyId: string, atIso: string): Promise<void>;
  /** Workspace/company for a Supabase user, if their company finished onboarding. */
  resolveTenant(userId: string): Promise<TenantResolution | null>;
}
