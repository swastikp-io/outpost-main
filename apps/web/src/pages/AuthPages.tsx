import { useEffect, useMemo, useRef, useState, type ReactNode, type SubmitEvent } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router";
import { ConfigurationError } from "../components/ProtectedRoute.js";
import { PixelMark, PixelScatter } from "../components/PixelMark.js";
import { Button } from "../components/ui/Button.js";
import { SectionEyebrow } from "../components/ui/SectionEyebrow.js";
import { useAuth, type AuthCallbackResult } from "../lib/authContext.js";
import {
  formatAuthCallbackError,
  parseAuthCallbackParams,
  peekInitialAuthLocation,
} from "../lib/authUrl.js";

const inputClass =
  "mt-1 w-full border border-[var(--surface-border)] bg-[var(--surface-bg)] px-3 py-2 font-sans text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]";

const GENERIC_RESET_SENT_MESSAGE =
  "If an account exists for that email address, we sent password reset instructions. Check your inbox and spam folder.";

const GENERIC_RESEND_CONFIRMATION_MESSAGE =
  "If an unconfirmed account exists for that email address, we sent a new confirmation link.";

function AuthShell({
  title,
  children,
  footer,
}: {
  title: string;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <div className="outpost-dark relative min-h-screen overflow-hidden bg-[var(--surface-ink)] text-[var(--text-primary)]">
      <div className="absolute top-0 left-0 h-44 w-60 opacity-80">
        <PixelScatter corner="top-left" seed={7} />
      </div>
      <div className="absolute right-0 bottom-0 h-44 w-60 opacity-80">
        <PixelScatter corner="bottom-right" seed={19} />
      </div>
      <div className="relative mx-auto max-w-md px-6 py-16">
        <p className="flex items-center justify-center gap-2.5">
          <PixelMark size={20} />
          <span className="font-display text-base font-semibold tracking-tight">Outpost</span>
        </p>
        <div className="mt-6 border border-[var(--surface-border)] bg-[var(--surface-card)] p-6">
          <SectionEyebrow label="Workspace access" />
          <h1 className="mt-3 text-xl font-bold tracking-tight">{title}</h1>
          <div className="mt-4">{children}</div>
        </div>
        <p className="mt-4 text-center text-sm text-[var(--text-muted)]">{footer}</p>
      </div>
    </div>
  );
}

function EmailPasswordFields({
  email,
  setEmail,
  password,
  setPassword,
  passwordHint,
  passwordAutoComplete = "current-password",
  passwordHeaderExtra,
}: {
  email: string;
  setEmail: (value: string) => void;
  password: string;
  setPassword: (value: string) => void;
  passwordHint?: string;
  passwordAutoComplete?: "current-password" | "new-password";
  passwordHeaderExtra?: ReactNode;
}) {
  return (
    <>
      <label
        className="block font-mono text-xs font-medium tracking-[0.08em] text-[var(--text-muted)] uppercase"
        htmlFor="auth-email"
      >
        Email
        <input
          id="auth-email"
          className={inputClass}
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
          }}
        />
      </label>
      <div className="mt-4">
        <div className="flex items-center justify-between gap-2">
          <label
            className="font-mono text-xs font-medium tracking-[0.08em] text-[var(--text-muted)] uppercase"
            htmlFor="auth-password"
          >
            Password
          </label>
          {passwordHeaderExtra}
        </div>
        <input
          id="auth-password"
          className={inputClass}
          type="password"
          autoComplete={passwordAutoComplete}
          required
          minLength={8}
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
          }}
        />
        {passwordHint ? (
          <span className="mt-1 block text-xs font-normal text-[var(--text-muted)]">
            {passwordHint}
          </span>
        ) : null}
      </div>
    </>
  );
}

function safeNextPath(searchParams: URLSearchParams): string {
  const next = searchParams.get("next");
  if (next && next.startsWith("/") && !next.startsWith("//")) return next;
  return "/";
}

function isValidEmailFormat(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function getEffectiveAuthParams(pathname: string, search: string, hash: string) {
  const parsed = parseAuthCallbackParams(search, hash);
  if (parsed.hasCallbackParams) {
    return { parsed, search, hash };
  }
  const snapshot = peekInitialAuthLocation();
  if (snapshot?.pathname === pathname) {
    const snapshotParsed = parseAuthCallbackParams(snapshot.search, snapshot.hash);
    if (snapshotParsed.hasCallbackParams) {
      return {
        parsed: snapshotParsed,
        search: snapshot.search,
        hash: snapshot.hash,
      };
    }
  }
  return { parsed, search, hash };
}

export function LoginPage() {
  const { configured, session, loading, signIn, resendConfirmation } = useAuth();
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [resendNotice, setResendNotice] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  if (!configured) return <ConfigurationError />;
  if (!loading && session) return <Navigate to={safeNextPath(searchParams)} replace />;

  const needsEmailConfirmation =
    error !== null && error.toLowerCase().includes("not confirmed") && email.trim().length > 0;

  async function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    setResendNotice(null);
    const message = await signIn(email.trim(), password);
    setSubmitting(false);
    // On success the session state change renders <Navigate to="/" /> above,
    // which routes to onboarding or the dashboard based on completion.
    if (message) setError(message);
  }

  async function onResendConfirmation() {
    if (!resendConfirmation || !email.trim()) return;
    setResending(true);
    const result = await resendConfirmation(email.trim());
    setResending(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setResendNotice(GENERIC_RESEND_CONFIRMATION_MESSAGE);
  }

  return (
    <AuthShell
      title="Sign in to Outpost"
      footer={
        <>
          New to Outpost?{" "}
          <Link className="font-semibold underline underline-offset-4" to="/register">
            Create an account
          </Link>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          void onSubmit(event);
        }}
        noValidate
      >
        <EmailPasswordFields
          email={email}
          setEmail={setEmail}
          password={password}
          setPassword={setPassword}
          passwordHeaderExtra={
            <Link
              className="text-xs font-medium text-[var(--text-muted)] underline underline-offset-4 hover:text-[var(--text-primary)]"
              to="/auth/forgot-password"
            >
              Forgot password?
            </Link>
          }
        />
        {error ? (
          <p
            className="mt-3 border border-[var(--accent-orange)] px-3 py-2 text-sm font-medium text-[var(--text-error)]"
            role="alert"
          >
            {error}
          </p>
        ) : null}
        {needsEmailConfirmation && resendConfirmation ? (
          <div className="mt-3">
            <Button
              variant="secondary"
              type="button"
              loading={resending}
              onClick={() => {
                void onResendConfirmation();
              }}
            >
              {resending ? "Sending confirmation…" : "Resend confirmation email"}
            </Button>
          </div>
        ) : null}
        {resendNotice ? (
          <p className="mt-3 text-sm text-[var(--text-muted)]" role="status">
            {resendNotice}
          </p>
        ) : null}
        <Button variant="primary" block type="submit" loading={submitting} className="mt-5">
          {submitting ? "Signing in…" : "Sign in"}
        </Button>
      </form>
    </AuthShell>
  );
}

export function RegisterPage() {
  const { configured, session, loading, signUp, resendConfirmation } = useAuth();
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resendNotice, setResendNotice] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  if (!configured) return <ConfigurationError />;
  if (!loading && session) {
    const next = safeNextPath(searchParams);
    return <Navigate to={next === "/" ? "/onboarding" : next} replace />;
  }

  async function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setResendNotice(null);
    const result = await signUp(email.trim(), password);
    setSubmitting(false);
    if (result.error) {
      setError(result.error);
    } else if (result.needsConfirmation) {
      setNotice("Check your email to confirm your address, then sign in to continue onboarding.");
    }
  }

  async function onResendConfirmation() {
    if (!resendConfirmation || !email.trim()) return;
    setResending(true);
    const result = await resendConfirmation(email.trim());
    setResending(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setResendNotice(GENERIC_RESEND_CONFIRMATION_MESSAGE);
  }

  return (
    <AuthShell
      title="Create your Outpost account"
      footer={
        <>
          Already have an account?{" "}
          <Link className="font-semibold underline underline-offset-4" to="/login">
            Sign in
          </Link>
        </>
      }
    >
      {notice ? (
        <div className="border border-[var(--border-line)] bg-[var(--surface-bg)] p-4">
          <p className="text-sm text-[var(--text-muted)]" role="status">
            {notice}
          </p>
          {email.trim() ? <p className="mt-2 font-mono text-sm">{email.trim()}</p> : null}
          {resendNotice ? (
            <p className="mt-3 text-sm text-[var(--text-muted)]" role="status">
              {resendNotice}
            </p>
          ) : null}
          {error ? (
            <p className="mt-3 text-sm font-medium text-[var(--text-error)]" role="alert">
              {error}
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Link
              className="inline-block text-sm font-semibold underline underline-offset-4"
              to="/login"
            >
              Go to sign in
            </Link>
            {resendConfirmation && email.trim() ? (
              <Button
                variant="secondary"
                type="button"
                loading={resending}
                onClick={() => {
                  void onResendConfirmation();
                }}
              >
                {resending ? "Sending…" : "Resend confirmation email"}
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            void onSubmit(event);
          }}
          noValidate
        >
          <EmailPasswordFields
            email={email}
            setEmail={setEmail}
            password={password}
            setPassword={setPassword}
            passwordAutoComplete="new-password"
            passwordHint="Use at least 8 characters."
          />
          {error ? (
            <p className="mt-3 text-sm font-medium text-[var(--text-error)]" role="alert">
              {error}
            </p>
          ) : null}
          <Button variant="primary" block type="submit" loading={submitting} className="mt-5">
            {submitting ? "Creating account…" : "Create account"}
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const { configured, requestPasswordReset } = useAuth();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  if (!configured) return <ConfigurationError />;

  async function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = email.trim();
    if (!isValidEmailFormat(trimmed)) {
      setError("Enter a valid email address.");
      return;
    }
    if (!requestPasswordReset) {
      setError("Password reset is not available right now.");
      return;
    }
    setSubmitting(true);
    setError(null);
    const result = await requestPasswordReset(trimmed);
    setSubmitting(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setSubmitted(true);
  }

  return (
    <AuthShell
      title="Reset your password"
      footer={
        <>
          Remembered your password?{" "}
          <Link className="font-semibold underline underline-offset-4" to="/login">
            Sign in
          </Link>
        </>
      }
    >
      {submitted ? (
        <div>
          <p className="text-sm text-[var(--text-muted)]" role="status">
            {GENERIC_RESET_SENT_MESSAGE}
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Link className="text-sm font-semibold underline underline-offset-4" to="/login">
              Back to sign in
            </Link>
            <Button
              variant="secondary"
              type="button"
              onClick={() => {
                setSubmitted(false);
                setError(null);
              }}
            >
              Send another link
            </Button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            void onSubmit(event);
          }}
          noValidate
        >
          <p className="text-sm text-[var(--text-muted)]">
            Enter the email address for your Outpost account and we will send password reset
            instructions.
          </p>
          <label
            className="mt-4 block font-mono text-xs font-medium tracking-[0.08em] text-[var(--text-muted)] uppercase"
            htmlFor="forgot-email"
          >
            Email
            <input
              id="forgot-email"
              className={inputClass}
              type="email"
              autoComplete="email"
              required
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "forgot-error" : undefined}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
              }}
            />
          </label>
          {error ? (
            <p
              id="forgot-error"
              className="mt-3 text-sm font-medium text-[var(--text-error)]"
              role="alert"
            >
              {error}
            </p>
          ) : null}
          <Button variant="primary" block type="submit" loading={submitting} className="mt-5">
            {submitting ? "Sending reset link…" : "Send reset link"}
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const {
    configured,
    session,
    loading,
    authInitError,
    updatePassword,
    exchangeCodeForSession,
    verifyEmailOtp,
    clearPasswordRecovery,
  } = useAuth();
  const location = useLocation();
  const effective = useMemo(
    () => getEffectiveAuthParams(location.pathname, location.search, location.hash),
    [location.pathname, location.search, location.hash],
  );
  const { parsed } = effective;

  const urlError =
    parsed.error || parsed.errorCode || parsed.errorDescription
      ? formatAuthCallbackError({
          error: parsed.error,
          errorCode: parsed.errorCode,
          errorDescription: parsed.errorDescription,
        })
      : null;

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [verifyingLink, setVerifyingLink] = useState(
    Boolean(!urlError && !authInitError && (parsed.tokenHash ?? parsed.code)),
  );
  const [submitting, setSubmitting] = useState(false);
  const [succeeded, setSucceeded] = useState(false);
  const verifyPromiseRef = useRef<{ key: string; promise: Promise<AuthCallbackResult> } | null>(
    null,
  );

  useEffect(() => {
    if (!configured || urlError || authInitError) {
      setVerifyingLink(false);
      return;
    }

    if (parsed.tokenHash) {
      if (!parsed.type || parsed.type !== "recovery") {
        setLinkError("This password reset link is invalid or unsupported.");
        setVerifyingLink(false);
        return;
      }
      if (!verifyEmailOtp) {
        setVerifyingLink(false);
        return;
      }
      const key = `otp:${parsed.tokenHash}:${parsed.type}`;
      let active = true;
      setVerifyingLink(true);
      if (verifyPromiseRef.current?.key !== key) {
        verifyPromiseRef.current = {
          key,
          promise: verifyEmailOtp(parsed.tokenHash, parsed.type),
        };
      }
      void verifyPromiseRef.current.promise.then((res) => {
        if (!active) return;
        if (res.error) setLinkError(res.error);
        setVerifyingLink(false);
      });
      return () => {
        active = false;
      };
    }

    if (parsed.code) {
      if (loading) return;
      if (session) {
        setVerifyingLink(false);
        return;
      }
      if (!exchangeCodeForSession) {
        setVerifyingLink(false);
        return;
      }
      const key = `code:${parsed.code}`;
      let active = true;
      setVerifyingLink(true);
      if (verifyPromiseRef.current?.key !== key) {
        verifyPromiseRef.current = {
          key,
          promise: exchangeCodeForSession(parsed.code),
        };
      }
      void verifyPromiseRef.current.promise.then((res) => {
        if (!active) return;
        if (res.error) setLinkError(res.error);
        setVerifyingLink(false);
      });
      return () => {
        active = false;
      };
    }

    setVerifyingLink(false);
    return undefined;
  }, [
    configured,
    urlError,
    authInitError,
    parsed.tokenHash,
    parsed.type,
    parsed.code,
    loading,
    session,
    verifyEmailOtp,
    exchangeCodeForSession,
  ]);

  if (!configured) return <ConfigurationError />;

  const activeSessionError = urlError ?? linkError ?? authInitError ?? null;

  async function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (newPassword.length < 8) {
      setFormError("Password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setFormError("Passwords do not match.");
      return;
    }
    if (!updatePassword) {
      setFormError("Password update is not available right now.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    const result = await updatePassword(newPassword);
    setSubmitting(false);
    if (result.error) {
      setFormError(result.error);
      return;
    }
    clearPasswordRecovery?.();
    setSucceeded(true);
  }

  return (
    <AuthShell
      title="Set a new password"
      footer={
        <>
          Need a fresh reset link?{" "}
          <Link className="font-semibold underline underline-offset-4" to="/auth/forgot-password">
            Request password reset
          </Link>
        </>
      }
    >
      {succeeded ? (
        <div>
          <p className="text-sm text-[var(--text-muted)]" role="status">
            Your password has been updated. You can now continue to your Outpost workspace.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Link
              className="text-sm font-semibold underline underline-offset-4"
              to="/"
              onClick={() => {
                clearPasswordRecovery?.();
              }}
            >
              Continue to Outpost
            </Link>
            <Link
              className="text-sm font-medium text-[var(--text-muted)] underline underline-offset-4 hover:text-[var(--text-primary)]"
              to="/login"
            >
              Sign in
            </Link>
          </div>
        </div>
      ) : activeSessionError ? (
        <div>
          <p className="text-sm font-medium text-[var(--text-error)]" role="alert">
            {activeSessionError}
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Link
              className="text-sm font-semibold underline underline-offset-4"
              to="/auth/forgot-password"
            >
              Request a new reset link
            </Link>
            <Link
              className="text-sm font-medium text-[var(--text-muted)] underline underline-offset-4 hover:text-[var(--text-primary)]"
              to="/login"
            >
              Back to sign in
            </Link>
          </div>
        </div>
      ) : loading || verifyingLink ? (
        <p className="text-sm text-[var(--text-muted)]" role="status">
          Verifying password reset link…
        </p>
      ) : !session ? (
        <div>
          <p className="text-sm font-medium text-[var(--text-error)]" role="alert">
            Your password reset link is missing or has expired. Request a new reset link to set a
            new password.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Link
              className="text-sm font-semibold underline underline-offset-4"
              to="/auth/forgot-password"
            >
              Request a new reset link
            </Link>
            <Link
              className="text-sm font-medium text-[var(--text-muted)] underline underline-offset-4 hover:text-[var(--text-primary)]"
              to="/login"
            >
              Back to sign in
            </Link>
          </div>
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            void onSubmit(event);
          }}
          noValidate
        >
          <label className="block text-sm font-medium" htmlFor="reset-password">
            New password
            <input
              id="reset-password"
              className={inputClass}
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              aria-invalid={formError ? true : undefined}
              aria-describedby={
                formError ? "reset-password-hint reset-form-error" : "reset-password-hint"
              }
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
              }}
            />
            <span
              id="reset-password-hint"
              className="mt-1 block text-xs font-normal text-[var(--text-muted)]"
            >
              Use at least 8 characters.
            </span>
          </label>
          <label className="mt-4 block text-sm font-medium" htmlFor="reset-password-confirm">
            Confirm new password
            <input
              id="reset-password-confirm"
              className={inputClass}
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              aria-invalid={formError ? true : undefined}
              aria-describedby={formError ? "reset-form-error" : undefined}
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
              }}
            />
          </label>
          {formError ? (
            <p
              id="reset-form-error"
              className="mt-3 text-sm font-medium text-[var(--text-error)]"
              role="alert"
            >
              {formError}
            </p>
          ) : null}
          <Button variant="primary" block type="submit" loading={submitting} className="mt-5">
            {submitting ? "Updating password…" : "Update password"}
          </Button>
        </form>
      )}
    </AuthShell>
  );
}

export function AuthCallbackPage() {
  const {
    configured,
    session,
    loading,
    isPasswordRecovery,
    authInitError,
    exchangeCodeForSession,
    verifyEmailOtp,
  } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const effective = useMemo(
    () => getEffectiveAuthParams(location.pathname, location.search, location.hash),
    [location.pathname, location.search, location.hash],
  );
  const { parsed, search } = effective;
  const searchParams = useMemo(() => new URLSearchParams(search), [search]);
  const nextDestination = safeNextPath(searchParams);

  const [callbackError, setCallbackError] = useState<string | null>(null);
  const callbackPromiseRef = useRef<{ key: string; promise: Promise<AuthCallbackResult> } | null>(
    null,
  );

  const urlError =
    parsed.error || parsed.errorCode || parsed.errorDescription
      ? formatAuthCallbackError({
          error: parsed.error,
          errorCode: parsed.errorCode,
          errorDescription: parsed.errorDescription,
        })
      : null;

  useEffect(() => {
    if (!configured) return;

    if (urlError) {
      setCallbackError(urlError);
      return;
    }

    if (authInitError) {
      setCallbackError(authInitError);
      return;
    }

    if (parsed.tokenHash) {
      if (!parsed.type) {
        setCallbackError("This authentication link is missing its verification type.");
        return;
      }
      if (!verifyEmailOtp) {
        setCallbackError("Email link verification is unavailable.");
        return;
      }
      const otpType = parsed.type;
      const key = `otp:${parsed.tokenHash}:${otpType}`;
      let active = true;
      if (callbackPromiseRef.current?.key !== key) {
        callbackPromiseRef.current = {
          key,
          promise: verifyEmailOtp(parsed.tokenHash, otpType),
        };
      }
      void callbackPromiseRef.current.promise.then((res) => {
        if (!active) return;
        if (res.error) {
          setCallbackError(res.error);
          return;
        }
        const target =
          res.recovery || otpType === "recovery" ? "/auth/reset-password" : nextDestination;
        void navigate(target, { replace: true });
      });
      return () => {
        active = false;
      };
    }

    if (parsed.code) {
      if (loading) return;
      if (session) {
        const target =
          isPasswordRecovery || parsed.type === "recovery"
            ? "/auth/reset-password"
            : nextDestination;
        void navigate(target, { replace: true });
        return;
      }
      if (!exchangeCodeForSession) {
        setCallbackError("Code exchange is unavailable.");
        return;
      }
      const key = `code:${parsed.code}`;
      let active = true;
      if (callbackPromiseRef.current?.key !== key) {
        callbackPromiseRef.current = {
          key,
          promise: exchangeCodeForSession(parsed.code),
        };
      }
      void callbackPromiseRef.current.promise.then((res) => {
        if (!active) return;
        if (res.error) {
          setCallbackError(res.error);
          return;
        }
        const target =
          res.recovery || parsed.type === "recovery" ? "/auth/reset-password" : nextDestination;
        void navigate(target, { replace: true });
      });
      return () => {
        active = false;
      };
    }

    if (loading) return;

    if (!parsed.hasCallbackParams) {
      setCallbackError(
        "This authentication link is missing verification credentials or has expired.",
      );
      return;
    }

    if (session) {
      const target =
        isPasswordRecovery || parsed.type === "recovery" ? "/auth/reset-password" : nextDestination;
      void navigate(target, { replace: true });
      return;
    }

    setCallbackError("This authentication link is invalid or has expired.");
    return undefined;
  }, [
    configured,
    urlError,
    authInitError,
    parsed.tokenHash,
    parsed.type,
    parsed.code,
    parsed.hasCallbackParams,
    loading,
    session,
    isPasswordRecovery,
    verifyEmailOtp,
    exchangeCodeForSession,
    navigate,
    nextDestination,
  ]);

  if (!configured) return <ConfigurationError />;

  return (
    <AuthShell
      title="Completing authentication"
      footer={
        <>
          Need another link?{" "}
          <Link className="font-semibold underline underline-offset-4" to="/auth/forgot-password">
            Reset password
          </Link>
        </>
      }
    >
      {callbackError ? (
        <div>
          <p className="text-sm font-medium text-[var(--text-error)]" role="alert">
            {callbackError}
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Link
              className="text-sm font-semibold underline underline-offset-4"
              to="/auth/forgot-password"
            >
              Request password reset
            </Link>
            <Link
              className="text-sm font-medium text-[var(--text-muted)] underline underline-offset-4 hover:text-[var(--text-primary)]"
              to="/login"
            >
              Back to sign in
            </Link>
            <Link
              className="text-sm font-medium text-[var(--text-muted)] underline underline-offset-4 hover:text-[var(--text-primary)]"
              to="/register"
            >
              Create account
            </Link>
          </div>
        </div>
      ) : (
        <p className="text-sm text-[var(--text-muted)]" role="status">
          Verifying your authentication link…
        </p>
      )}
    </AuthShell>
  );
}
