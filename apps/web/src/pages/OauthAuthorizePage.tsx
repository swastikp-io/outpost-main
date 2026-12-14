import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { ConfigurationError } from "../components/ProtectedRoute.js";
import { PixelMark, PixelScatter } from "../components/PixelMark.js";
import { Button } from "../components/ui/Button.js";
import { ErrorState, LoadingState } from "../components/ui/States.js";
import { useAuth } from "../lib/authContext.js";
import { approveOAuthAuthorization, getOAuthClientInfo } from "../lib/oauthApi.js";
import { useOnboardingQuery } from "../lib/useOnboarding.js";

const CLIENT_COMPAT_SCOPES = new Set(["claudeai", "offline_access"]);

const SCOPE_LABELS: Record<string, string> = {
  "context:read": "Read your company context and approved content",
  "memory:read": "Read your company memory",
  "memory:write": "Update your company context",
  "content:propose": "Create and submit content drafts for your review",
  "content:approve": "Approve pending content on your behalf",
  "workflows:run": "Run marketing workflows",
  "analytics:read": "Read marketing analytics",
};

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="outpost-dark relative min-h-screen overflow-hidden bg-[var(--surface-ink)] text-[var(--text-primary)]">
      <div className="absolute top-0 left-0 h-44 w-60 opacity-80">
        <PixelScatter corner="top-left" seed={23} />
      </div>
      <div className="absolute right-0 bottom-0 h-44 w-60 opacity-80">
        <PixelScatter corner="bottom-right" seed={29} />
      </div>
      <main className="relative mx-auto max-w-md px-6 py-16">
        <p className="flex items-center justify-center gap-2.5">
          <PixelMark size={20} />
          <span className="font-display text-base font-semibold tracking-tight">Outpost</span>
        </p>
        <div className="mt-6 border border-[var(--surface-border)] bg-[var(--surface-card)] p-6">
          {children}
        </div>
      </main>
    </div>
  );
}

function isAllowedRedirectScheme(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash !== "") return false;
  if (url.protocol === "https:") return true;
  return (
    url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]")
  );
}

function resolveValidatedRedirectUri(
  candidate: string | undefined,
  registeredUris: unknown,
): string | null {
  if (!candidate || !Array.isArray(registeredUris)) return null;
  const entries: readonly unknown[] = registeredUris;
  for (const entry of entries) {
    if (typeof entry === "string" && entry === candidate && isAllowedRedirectScheme(entry)) {
      return entry;
    }
  }
  return null;
}

export interface OauthAuthorizePageProps {
  onNavigate?: ((url: string) => void) | undefined;
}

export function OauthAuthorizePage({ onNavigate }: OauthAuthorizePageProps = {}) {
  const { configured, session, loading, signOut } = useAuth();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [denyValidationFailed, setDenyValidationFailed] = useState(false);

  const navigateTo =
    onNavigate ??
    ((url: string) => {
      window.location.href = url;
    });

  const clientId = searchParams.get("client_id") ?? undefined;
  const redirectUri = searchParams.get("redirect_uri") ?? undefined;
  const scopeParam = searchParams.get("scope") ?? undefined;
  const stateParam = searchParams.get("state") ?? undefined;
  const codeChallenge = searchParams.get("code_challenge") ?? undefined;
  const codeChallengeMethod = searchParams.get("code_challenge_method") ?? "S256";
  const resource = searchParams.get("resource") ?? undefined;

  const clientQuery = useQuery({
    queryKey: ["oauth-client", clientId],
    queryFn: () => getOAuthClientInfo(clientId ?? ""),
    enabled: configured && clientId !== undefined && clientId !== "",
    retry: false,
  });
  const onboardingQuery = useOnboardingQuery();

  if (!configured) return <ConfigurationError />;

  if (!clientId || !redirectUri || !codeChallenge) {
    return (
      <Shell>
        <h1 className="text-lg font-semibold">Invalid authorization request</h1>
        <p className="mt-2 text-sm text-[var(--text-muted)]" role="alert">
          This authorization link is missing required parameters (client, redirect URI, or PKCE
          challenge). Return to Claude Desktop and try connecting again.
        </p>
      </Shell>
    );
  }

  if (loading) {
    return (
      <Shell>
        <LoadingState label="Checking your session…" />
      </Shell>
    );
  }

  if (!session) {
    const next = encodeURIComponent(`/oauth/authorize${location.search}`);
    return (
      <Shell>
        <h1 className="text-lg font-semibold">Sign in to authorize</h1>
        <p className="mt-2 text-sm text-[var(--text-muted)]">
          Claude Desktop is asking to connect to Outpost. Sign in with your Outpost account to
          review and approve access — Claude never sees your password or Supabase keys.
        </p>
        <span className="pixel-focus-ring mt-5 block">
          <Link
            className="pixel-step inline-flex w-full items-center justify-center bg-[var(--accent-orange)] px-4 py-2 font-mono text-[13px] font-medium tracking-[0.08em] text-[var(--surface-ink)] uppercase hover:bg-[var(--accent-orange-hover)]"
            to={`/login?next=${next}`}
          >
            Sign in to Outpost
          </Link>
        </span>
      </Shell>
    );
  }

  if (onboardingQuery.isPending || clientQuery.isPending) {
    return (
      <Shell>
        <LoadingState label="Loading authorization details…" />
      </Shell>
    );
  }

  if (clientQuery.isError) {
    return (
      <Shell>
        <ErrorState
          title="Unknown OAuth client"
          message={
            clientQuery.error instanceof Error
              ? clientQuery.error.message
              : "This client is not registered with Outpost."
          }
          onRetry={() => {
            void clientQuery.refetch();
          }}
        />
      </Shell>
    );
  }

  if (onboardingQuery.isError) {
    return (
      <Shell>
        <ErrorState
          message="Could not load your company profile."
          onRetry={() => {
            void onboardingQuery.refetch();
          }}
        />
      </Shell>
    );
  }

  const validatedRedirectUri = resolveValidatedRedirectUri(
    redirectUri,
    clientQuery.data.redirectUris,
  );
  if (!validatedRedirectUri || denyValidationFailed) {
    return (
      <Shell>
        <div
          role="alert"
          className="border border-red-300 bg-[var(--surface-card)] p-5 dark:border-red-800"
        >
          <h1 className="text-lg font-semibold">Invalid redirect URI</h1>
          <p className="mt-2 text-sm text-[var(--text-muted)]">
            This authorization request uses a redirect URI that is not registered for{" "}
            {clientQuery.data.clientName}. Outpost will not redirect you to an unverified address.
          </p>
        </div>
        <Link
          className="mt-4 inline-block text-sm font-semibold underline underline-offset-4"
          to="/dashboard"
        >
          Return to Outpost
        </Link>
      </Shell>
    );
  }

  const companyName = onboardingQuery.data.identity?.name ?? "your company";
  const accountLabel = session.user.email ?? session.user.id;
  if (onboardingQuery.data.status !== "completed") {
    return (
      <Shell>
        <h1 className="text-lg font-semibold">Finish setting up {companyName} first</h1>
        <p className="mt-2 text-sm text-[var(--text-muted)]">
          Signed in as <strong>{accountLabel}</strong>. Claude can only connect to companies that
          have completed Outpost onboarding.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <Link className="font-semibold underline underline-offset-4" to="/onboarding">
            Continue onboarding
          </Link>
          <button
            type="button"
            className="text-sm text-[var(--text-muted)] underline underline-offset-4"
            onClick={() => {
              void signOut();
            }}
          >
            Switch account
          </button>
        </div>
      </Shell>
    );
  }

  const filteredParamScopes = (scopeParam ?? "")
    .split(/\s+/)
    .filter((scope) => scope !== "" && !CLIENT_COMPAT_SCOPES.has(scope));
  const requestedScopes =
    filteredParamScopes.length > 0
      ? filteredParamScopes
      : clientQuery.data.scope.split(/\s+/).filter((scope) => scope !== "");
  const clientName = clientQuery.data.clientName;

  async function handleApprove(): Promise<void> {
    setError(null);
    setApproving(true);
    try {
      const redirectUrl = await approveOAuthAuthorization(session?.access_token ?? "", {
        clientId: clientId ?? "",
        redirectUri: validatedRedirectUri ?? "",
        scope: scopeParam,
        state: stateParam,
        codeChallenge: codeChallenge ?? "",
        codeChallengeMethod,
        resource,
      });
      navigateTo(redirectUrl);
    } catch (approveError) {
      setError(
        approveError instanceof Error
          ? approveError.message
          : "Authorization failed. Please try again.",
      );
      setApproving(false);
    }
  }

  function handleDeny(): void {
    const safeTarget = resolveValidatedRedirectUri(redirectUri, clientQuery.data?.redirectUris);
    if (!safeTarget) {
      setDenyValidationFailed(true);
      return;
    }
    const url = new URL(safeTarget);
    url.searchParams.set("error", "access_denied");
    if (stateParam) url.searchParams.set("state", stateParam);
    navigateTo(url.toString());
  }

  return (
    <Shell>
      <span className="inline-flex items-center gap-2 border border-[var(--accent-pink)] px-2.5 py-1.5 font-mono text-[11px] tracking-[0.08em] text-[var(--accent-pink)] uppercase">
        <span aria-hidden="true" className="inline-block h-2 w-2 bg-[var(--accent-pink)]" />
        Remote MCP
      </span>
      <h1 className="mt-4 text-lg font-semibold">Authorize {clientName}</h1>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border border-[var(--surface-border)] bg-[var(--surface-bg)] px-3 py-2 text-xs">
        <span>
          Outpost account: <strong>{accountLabel}</strong>
        </span>
        <button
          type="button"
          className="font-medium underline underline-offset-4"
          disabled={approving}
          onClick={() => {
            void signOut();
          }}
        >
          Switch account
        </button>
      </div>
      <p className="mt-3 text-sm text-[var(--text-muted)]">
        {clientName} will be able to act on <strong>{companyName}</strong> in Outpost with these
        permissions. Approval does not publish anything — content still needs your explicit approval
        in Outpost.
      </p>
      <ul className="mt-4 space-y-1.5">
        {requestedScopes.map((scope) => (
          <li key={scope} className="flex gap-2 text-sm">
            <span
              aria-hidden="true"
              className="mt-2 inline-block h-2 w-2 shrink-0 bg-[var(--accent-pink)]"
            />
            <span>
              <span className="font-medium">{SCOPE_LABELS[scope] ?? scope}</span>{" "}
              <code className="font-mono text-xs text-[var(--text-muted)]">{scope}</code>
            </span>
          </li>
        ))}
      </ul>
      {requestedScopes.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--text-muted)]">No scopes were requested.</p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="mt-4 border border-red-300 px-3 py-2 text-sm text-red-700 dark:border-red-800 dark:text-red-300"
        >
          {error}
        </p>
      ) : null}
      <div className="mt-6 flex gap-2">
        <Button
          variant="primary"
          className="flex-1"
          loading={approving}
          onClick={() => {
            void handleApprove();
          }}
        >
          {approving ? "Authorizing…" : "Authorize"}
        </Button>
        <Button
          disabled={approving}
          onClick={() => {
            handleDeny();
          }}
        >
          Deny
        </Button>
      </div>
      <p className="mt-4 text-xs text-[var(--text-muted)]">
        You can revoke this connection at any time by revoking the tokens issued to {clientName}{" "}
        from Outpost&rsquo;s authorization server (see docs/MCP_SETUP.md).
      </p>
    </Shell>
  );
}
