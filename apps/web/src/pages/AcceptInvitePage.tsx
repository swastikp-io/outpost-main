import { useState, type SubmitEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ConfigurationError } from "../components/ProtectedRoute.js";
import { PixelMark, PixelScatter } from "../components/PixelMark.js";
import { Button } from "../components/ui/Button.js";
import { TextField } from "../components/ui/Field.js";
import { useToast } from "../components/ui/toastContext.js";
import { useAuth } from "../lib/authContext.js";
import { OnboardingApiError } from "../lib/onboardingApi.js";
import { useAcceptWorkspaceInvitation } from "../lib/useOnboarding.js";

export function AcceptInvitePage() {
  const { configured, session, loading, signOut } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const acceptInvite = useAcceptWorkspaceInvitation();

  const queryToken = searchParams.get("token") ?? "";
  const [inviteToken, setInviteToken] = useState(queryToken);
  const [error, setError] = useState<string | null>(null);

  if (!configured) return <ConfigurationError />;

  if (loading) {
    return (
      <div className="outpost-dark min-h-screen bg-[var(--surface-ink)] text-[var(--text-primary)]">
        <p className="mx-auto max-w-md px-6 py-16 text-sm text-[var(--text-muted)]" role="status">
          Loading invitation…
        </p>
      </div>
    );
  }

  const returnTarget = `/accept-invite${queryToken ? `?token=${encodeURIComponent(queryToken)}` : ""}`;
  const encodedNext = encodeURIComponent(returnTarget);

  if (!session) {
    return (
      <div className="outpost-dark relative min-h-screen overflow-hidden bg-[var(--surface-ink)] text-[var(--text-primary)]">
        <div className="absolute top-0 right-0 h-44 w-60 opacity-80">
          <PixelScatter corner="top-right" seed={11} />
        </div>
        <div className="relative mx-auto max-w-md px-6 py-16">
          <p className="flex items-center justify-center gap-2.5">
            <PixelMark size={20} />
            <span className="font-display text-base font-semibold tracking-tight">Outpost</span>
          </p>
          <div className="mt-6 border border-[var(--surface-border)] bg-[var(--surface-card)] p-6">
            <h1 className="text-xl font-bold tracking-tight">Workspace invitation</h1>
            <p className="mt-2 text-sm text-[var(--text-muted)]">
              Sign in or create an account with the invited email address to join the workspace.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <span className="pixel-focus-ring inline-block">
                <Link
                  className="pixel-step inline-flex items-center bg-[var(--accent-orange)] px-4 py-2 font-mono text-[13px] font-medium tracking-[0.08em] text-[var(--surface-ink)] uppercase hover:bg-[var(--accent-orange-hover)]"
                  to={`/login?next=${encodedNext}`}
                >
                  Sign in to accept
                </Link>
              </span>
              <Link
                className="inline-flex items-center border border-[var(--surface-border)] bg-[var(--surface-card)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--surface-bg)]"
                to={`/register?next=${encodedNext}`}
              >
                Create account
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  async function handleAccept(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    const trimmed = inviteToken.trim();
    if (trimmed.length < 16) {
      setError("Enter a valid invitation token.");
      return;
    }
    try {
      const accepted = await acceptInvite.mutateAsync(trimmed);
      toast.push(`Joined ${accepted.workspaceName} as ${accepted.role}.`);
      void navigate("/", { replace: true });
    } catch (err) {
      if (err instanceof OnboardingApiError) {
        setError(err.message);
      } else {
        setError("Could not accept invitation. Please check the link and try again.");
      }
    }
  }

  return (
    <div className="outpost-dark relative min-h-screen overflow-hidden bg-[var(--surface-ink)] text-[var(--text-primary)]">
      <div className="absolute top-0 right-0 h-44 w-60 opacity-80">
        <PixelScatter corner="top-right" seed={11} />
      </div>
      <div className="relative mx-auto max-w-md px-6 py-16">
        <p className="flex items-center justify-center gap-2.5">
          <PixelMark size={20} />
          <span className="font-display text-base font-semibold tracking-tight">Outpost</span>
        </p>
        <div className="mt-6 border border-[var(--surface-border)] bg-[var(--surface-card)] p-6">
          <h1 className="text-xl font-bold tracking-tight">Accept workspace invitation</h1>
          <p className="mt-2 text-sm text-[var(--text-muted)]">
            Signed in as{" "}
            <span className="font-medium text-[var(--text-primary)]">
              {session.user.email ?? session.user.id}
            </span>
            . Accepting assigns you directly to the inviting workspace.
          </p>
          <form noValidate className="mt-5 space-y-4" onSubmit={(e) => void handleAccept(e)}>
            {error ? (
              <p
                role="alert"
                className="border border-red-300 px-3 py-2 text-sm text-red-700 dark:border-red-800 dark:text-red-300"
              >
                {error}
              </p>
            ) : null}
            <TextField
              id="accept-invite-token"
              label="Invitation token"
              required
              value={inviteToken}
              onChange={(value) => {
                setInviteToken(value);
                setError(null);
              }}
              placeholder="Paste invitation token"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="submit" variant="primary" loading={acceptInvite.isPending}>
                {acceptInvite.isPending ? "Joining…" : "Accept invitation"}
              </Button>
              <Button
                onClick={() => {
                  void signOut();
                }}
              >
                Switch account
              </Button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
