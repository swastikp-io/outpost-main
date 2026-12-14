import type { EmailOtpType } from "@supabase/supabase-js";

export interface AuthUrlLocationSnapshot {
  pathname: string;
  search: string;
  hash: string;
}

export interface ParsedAuthCallback {
  error: string | null;
  errorCode: string | null;
  errorDescription: string | null;
  code: string | null;
  tokenHash: string | null;
  type: EmailOtpType | null;
  accessToken: string | null;
  hasCallbackParams: boolean;
}

const VALID_EMAIL_OTP_TYPES = new Set<string>([
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
]);

let initialAuthLocationSnapshot: AuthUrlLocationSnapshot | null =
  typeof window !== "undefined"
    ? {
        pathname: window.location.pathname,
        search: window.location.search,
        hash: window.location.hash,
      }
    : null;

/**
 * Reads and clears the initial browser location snapshot captured before
 * GoTrueClient potentially strips hash/query callback tokens via replaceState.
 */
export function consumeInitialAuthLocation(pathname: string): AuthUrlLocationSnapshot | null {
  if (!initialAuthLocationSnapshot) return null;
  if (initialAuthLocationSnapshot.pathname !== pathname) return null;
  const snapshot = initialAuthLocationSnapshot;
  initialAuthLocationSnapshot = null;
  return snapshot;
}

export function peekInitialAuthLocation(): AuthUrlLocationSnapshot | null {
  return initialAuthLocationSnapshot;
}

export function isValidEmailOtpType(value: string | null): value is EmailOtpType {
  return value !== null && VALID_EMAIL_OTP_TYPES.has(value);
}

export function parseAuthCallbackParams(search: string, hash: string): ParsedAuthCallback {
  const searchParams = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const hashParams = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);

  const error = searchParams.get("error") ?? hashParams.get("error");
  const errorCode = searchParams.get("error_code") ?? hashParams.get("error_code");
  const errorDescription =
    searchParams.get("error_description") ?? hashParams.get("error_description");
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash") ?? hashParams.get("token_hash");
  const rawType = searchParams.get("type") ?? hashParams.get("type");
  const type: EmailOtpType | null = isValidEmailOtpType(rawType) ? rawType : null;
  const accessToken = hashParams.get("access_token");

  const hasCallbackParams = Boolean(
    error ?? errorCode ?? errorDescription ?? code ?? tokenHash ?? accessToken,
  );

  return {
    error,
    errorCode,
    errorDescription,
    code,
    tokenHash,
    type,
    accessToken,
    hasCallbackParams,
  };
}

export function formatAuthCallbackError(params: {
  error?: string | null | undefined;
  errorCode?: string | null | undefined;
  errorDescription?: string | null | undefined;
  fallbackMessage?: string | undefined;
}): string {
  const code = params.errorCode?.toLowerCase() ?? "";
  const desc = params.errorDescription?.trim() ?? "";
  const err = params.error?.toLowerCase() ?? "";

  if (
    code === "otp_expired" ||
    desc.toLowerCase().includes("expired") ||
    desc.toLowerCase().includes("invalid") ||
    err === "access_denied"
  ) {
    return "This authentication link is invalid or has expired. Please request a new link to continue.";
  }

  if (desc) return desc;
  return params.fallbackMessage ?? "Authentication could not be completed. Please try again.";
}

export function isExplicitlyUnconfirmedUser(
  user: { email_confirmed_at?: string | null | undefined } | null | undefined,
): boolean {
  return user?.email_confirmed_at === null;
}
