import type { AuthChangeEvent, Session, User } from "@supabase/supabase-js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockSupabase, state } = vi.hoisted(() => {
  const internalState = {
    listener: null as ((event: AuthChangeEvent, session: Session | null) => void) | null,
  };
  const auth = {
    initialize: vi.fn(),
    getSession: vi.fn(),
    onAuthStateChange: vi.fn((cb: (event: AuthChangeEvent, session: Session | null) => void) => {
      internalState.listener = cb;
      return {
        data: {
          subscription: {
            unsubscribe: vi.fn(),
          },
        },
      };
    }),
    signInWithPassword: vi.fn(),
    signUp: vi.fn(),
    signOut: vi.fn(),
    resetPasswordForEmail: vi.fn(),
    updateUser: vi.fn(),
    exchangeCodeForSession: vi.fn(),
    verifyOtp: vi.fn(),
    resend: vi.fn(),
  };
  return {
    mockSupabase: { auth },
    state: internalState,
  };
});

vi.mock("../lib/supabase.js", () => ({
  supabase: mockSupabase,
  isSupabaseConfigured: true,
}));

import { AppRoutes } from "../App.js";
import { AuthProvider } from "../lib/auth.js";
import { useAuth } from "../lib/authContext.js";

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "user-123",
    aud: "authenticated",
    app_metadata: { provider: "email", providers: ["email"] },
    user_metadata: {},
    created_at: "2026-01-01T00:00:00Z",
    email: "founder@acme.test",
    email_confirmed_at: "2026-01-01T00:05:00Z",
    ...overrides,
  };
}

function makeSession(userOverrides: Partial<User> = {}): Session {
  return {
    access_token: "test-access-token",
    refresh_token: "test-refresh-token",
    expires_in: 3600,
    token_type: "bearer",
    user: makeUser(userOverrides),
  };
}

function renderAuthRoute(initialEntry: string, options: { strictMode?: boolean } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const tree = (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
  return render(options.strictMode ? <StrictMode>{tree}</StrictMode> : tree);
}

beforeEach(() => {
  state.listener = null;
  mockSupabase.auth.initialize.mockResolvedValue({ error: null });
  mockSupabase.auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
  mockSupabase.auth.signInWithPassword.mockResolvedValue({
    data: { user: null, session: null },
    error: null,
  });
  mockSupabase.auth.signUp.mockResolvedValue({
    data: { user: null, session: null },
    error: null,
  });
  mockSupabase.auth.signOut.mockResolvedValue({ error: null });
  mockSupabase.auth.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
  mockSupabase.auth.updateUser.mockResolvedValue({ data: { user: makeUser() }, error: null });
  mockSupabase.auth.exchangeCodeForSession.mockResolvedValue({
    data: { session: makeSession(), user: makeUser(), redirectType: null },
    error: null,
  });
  mockSupabase.auth.verifyOtp.mockResolvedValue({
    data: { session: makeSession(), user: makeUser() },
    error: null,
  });
  mockSupabase.auth.resend.mockResolvedValue({ data: { user: null, session: null }, error: null });

  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          status: "completed",
          completedAt: "2026-01-01T00:10:00Z",
          companyId: "company-1",
        }),
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Authentication completion journeys", () => {
  it("exposes a Forgot password? link on LoginPage pointing to /auth/forgot-password", async () => {
    renderAuthRoute("/login");

    const forgotLink = await screen.findByRole("link", { name: "Forgot password?" });
    expect(forgotLink).toHaveAttribute("href", "/auth/forgot-password");

    fireEvent.click(forgotLink);
    expect(await screen.findByRole("heading", { name: "Reset your password" })).toBeInTheDocument();
  });

  it("calls resetPasswordForEmail with /auth/reset-password redirect and validates email syntax", async () => {
    renderAuthRoute("/auth/forgot-password");

    const emailInput = await screen.findByLabelText("Email");
    fireEvent.change(emailInput, { target: { value: "not-an-email" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a valid email address.");
    expect(mockSupabase.auth.resetPasswordForEmail).not.toHaveBeenCalled();

    fireEvent.change(emailInput, { target: { value: "founder@acme.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));

    await waitFor(() => {
      expect(mockSupabase.auth.resetPasswordForEmail).toHaveBeenCalledWith("founder@acme.test", {
        redirectTo: `${window.location.origin}/auth/reset-password`,
      });
    });

    expect(await screen.findByRole("status")).toHaveTextContent(
      "If an account exists for that email address, we sent password reset instructions.",
    );
  });

  it("does not enumerate registered accounts when resetPasswordForEmail returns User not found", async () => {
    mockSupabase.auth.resetPasswordForEmail.mockResolvedValueOnce({
      data: {},
      error: { message: "User not found", status: 400 },
    });

    renderAuthRoute("/auth/forgot-password");

    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "unknown@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "If an account exists for that email address, we sent password reset instructions.",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders /auth/reset-password error state when no recovery session exists", async () => {
    renderAuthRoute("/auth/reset-password");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/missing or has expired/i);
    expect(screen.getByRole("link", { name: "Request a new reset link" })).toHaveAttribute(
      "href",
      "/auth/forgot-password",
    );
  });

  it("validates new password rules and calls Supabase updateUser on /auth/reset-password", async () => {
    const recoverySession = makeSession();
    mockSupabase.auth.getSession.mockResolvedValue({
      data: { session: recoverySession },
      error: null,
    });

    renderAuthRoute("/auth/reset-password");

    const newPasswordInput = await screen.findByLabelText(/New password/);
    const confirmInput = screen.getByLabelText("Confirm new password");

    fireEvent.change(newPasswordInput, { target: { value: "short" } });
    fireEvent.change(confirmInput, { target: { value: "short" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Password must be at least 8 characters.",
    );
    expect(mockSupabase.auth.updateUser).not.toHaveBeenCalled();

    fireEvent.change(newPasswordInput, { target: { value: "strong-password-123" } });
    fireEvent.change(confirmInput, { target: { value: "different-password-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Passwords do not match.");
    expect(mockSupabase.auth.updateUser).not.toHaveBeenCalled();

    fireEvent.change(confirmInput, { target: { value: "strong-password-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));

    await waitFor(() => {
      expect(mockSupabase.auth.updateUser).toHaveBeenCalledWith({
        password: "strong-password-123",
      });
    });

    expect(await screen.findByRole("status")).toHaveTextContent("Your password has been updated.");
  });

  it("shows update error on /auth/reset-password when updateUser fails", async () => {
    mockSupabase.auth.getSession.mockResolvedValue({
      data: { session: makeSession() },
      error: null,
    });
    mockSupabase.auth.updateUser.mockResolvedValueOnce({
      data: { user: null },
      error: { message: "New password should be different from the old password." },
    });

    renderAuthRoute("/auth/reset-password");

    fireEvent.change(await screen.findByLabelText(/New password/), {
      target: { value: "existing-password-123" },
    });
    fireEvent.change(screen.getByLabelText("Confirm new password"), {
      target: { value: "existing-password-123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "New password should be different from the old password.",
    );
  });

  it("handles valid token_hash recovery links on /auth/callback under StrictMode without duplicate verifyOtp", async () => {
    mockSupabase.auth.verifyOtp.mockResolvedValueOnce({
      data: { session: makeSession(), user: makeUser() },
      error: null,
    });

    renderAuthRoute("/auth/callback?token_hash=hash-rec-1&type=recovery", { strictMode: true });

    await waitFor(() => {
      expect(mockSupabase.auth.verifyOtp).toHaveBeenCalledTimes(1);
    });
    expect(mockSupabase.auth.verifyOtp).toHaveBeenCalledWith({
      token_hash: "hash-rec-1",
      type: "recovery",
    });

    expect(await screen.findByRole("heading", { name: "Set a new password" })).toBeInTheDocument();
  });

  it("handles valid signup token_hash confirmation on /auth/callback and redirects toward onboarding", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: "not_started" }),
      }),
    );

    renderAuthRoute("/auth/callback?token_hash=hash-signup-1&type=signup");

    await waitFor(() => {
      expect(mockSupabase.auth.verifyOtp).toHaveBeenCalledWith({
        token_hash: "hash-signup-1",
        type: "signup",
      });
    });

    await waitFor(() => {
      expect(
        screen.queryByRole("heading", { name: "Completing authentication" }),
      ).not.toBeInTheDocument();
    });
  });

  it("exchanges PKCE code on /auth/callback and routes recovery flows to /auth/reset-password", async () => {
    mockSupabase.auth.exchangeCodeForSession.mockResolvedValueOnce({
      data: { session: makeSession(), user: makeUser(), redirectType: "recovery" },
      error: null,
    });

    renderAuthRoute("/auth/callback?code=pkce-code-123");

    await waitFor(() => {
      expect(mockSupabase.auth.exchangeCodeForSession).toHaveBeenCalledWith("pkce-code-123");
    });
    expect(await screen.findByRole("heading", { name: "Set a new password" })).toBeInTheDocument();
  });

  it("displays an expired-link error on /auth/callback and never silently redirects to /", async () => {
    renderAuthRoute(
      "/auth/callback#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired",
    );

    expect(
      await screen.findByRole("heading", { name: "Completing authentication" }),
    ).toBeInTheDocument();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/invalid or has expired/i);
    expect(screen.getByRole("link", { name: "Request password reset" })).toHaveAttribute(
      "href",
      "/auth/forgot-password",
    );
    expect(screen.getByRole("link", { name: "Back to sign in" })).toHaveAttribute("href", "/login");
  });

  it("displays an error on /auth/callback when link credentials are invalid or missing without redirecting to /", async () => {
    mockSupabase.auth.verifyOtp.mockResolvedValueOnce({
      data: { session: null, user: null },
      error: { message: "Token has expired or is invalid", code: "otp_expired" },
    });

    renderAuthRoute("/auth/callback?token_hash=bad-token&type=signup");

    expect(await screen.findByRole("alert")).toHaveTextContent(/invalid or has expired/i);
    expect(screen.getByRole("heading", { name: "Completing authentication" })).toBeInTheDocument();
  });

  it("does not silently redirect to / when /auth/callback has no parameters", async () => {
    renderAuthRoute("/auth/callback");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /missing verification credentials or has expired/i,
    );
    expect(screen.getByRole("heading", { name: "Completing authentication" })).toBeInTheDocument();
  });

  it("passes /auth/callback emailRedirectTo on registration and respects unconfirmed user confirmation state", async () => {
    mockSupabase.auth.signUp.mockResolvedValueOnce({
      data: {
        user: makeUser({ email_confirmed_at: null as unknown as string }),
        session: null,
      },
      error: null,
    });

    renderAuthRoute("/register");

    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "new@acme.test" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "super-secret-123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    await waitFor(() => {
      expect(mockSupabase.auth.signUp).toHaveBeenCalledWith({
        email: "new@acme.test",
        password: "super-secret-123",
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
        },
      });
    });

    expect(await screen.findByRole("status")).toHaveTextContent(/Check your email to confirm/i);

    fireEvent.click(screen.getByRole("button", { name: "Resend confirmation email" }));
    await waitFor(() => {
      expect(mockSupabase.auth.resend).toHaveBeenCalledWith({
        type: "signup",
        email: "new@acme.test",
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
        },
      });
    });
  });

  it("handles implicit PASSWORD_RECOVERY event on /auth/callback and redirects to /auth/reset-password", async () => {
    const recoverySession = makeSession();
    mockSupabase.auth.getSession.mockResolvedValueOnce({
      data: { session: null },
      error: null,
    });

    renderAuthRoute("/auth/callback#access_token=implicit-jwt&type=recovery");

    await waitFor(() => {
      expect(state.listener).not.toBeNull();
    });
    state.listener?.("PASSWORD_RECOVERY", recoverySession);

    expect(await screen.findByRole("heading", { name: "Set a new password" })).toBeInTheDocument();
  });

  it("supports sign-in error + resend confirmation and sign-out", async () => {
    mockSupabase.auth.signInWithPassword.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: { message: "Email not confirmed" },
    });

    function SessionHarness() {
      const { session, signOut } = useAuth();
      return (
        <div>
          <span data-testid="session-email">{session?.user.email ?? "signed-out"}</span>
          <button
            type="button"
            onClick={() => {
              void signOut();
            }}
          >
            Sign out
          </button>
        </div>
      );
    }

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <MemoryRouter initialEntries={["/login"]}>
            <Routes>
              <Route path="*" element={<SessionHarness />} />
            </Routes>
            <AppRoutes />
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    );

    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "unconfirmed@acme.test" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password-123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Email not confirmed");
    const resendButton = screen.getByRole("button", { name: "Resend confirmation email" });
    fireEvent.click(resendButton);

    await waitFor(() => {
      expect(mockSupabase.auth.resend).toHaveBeenCalledWith({
        type: "signup",
        email: "unconfirmed@acme.test",
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
        },
      });
    });

    // Now test sign-out when authenticated
    mockSupabase.auth.signInWithPassword.mockResolvedValueOnce({
      data: { session: makeSession(), user: makeUser() },
      error: null,
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => {
      expect(screen.getByTestId("session-email")).toHaveTextContent("founder@acme.test");
    });

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => {
      expect(mockSupabase.auth.signOut).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("session-email")).toHaveTextContent("signed-out");
    });
  });
});
