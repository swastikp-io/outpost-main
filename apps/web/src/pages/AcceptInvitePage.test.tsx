import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Session } from "@supabase/supabase-js";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "../components/ui/Toast.js";
import { AuthContext, type AuthContextValue } from "../lib/authContext.js";
import { OnboardingApiError } from "../lib/onboardingApi.js";
import { AcceptInvitePage } from "./AcceptInvitePage.js";

vi.mock("../lib/workspaceInvitationsApi.js", () => ({
  listWorkspaceInvitations: vi.fn(),
  createWorkspaceInvitation: vi.fn(),
  revokeWorkspaceInvitation: vi.fn(),
  acceptWorkspaceInvitation: vi.fn(),
}));

import { acceptWorkspaceInvitation } from "../lib/workspaceInvitationsApi.js";

const mockAcceptInvitation = vi.mocked(acceptWorkspaceInvitation);

function makeAuth(session: Session | null): AuthContextValue {
  return {
    configured: true,
    session,
    loading: false,
    signIn: vi.fn().mockResolvedValue(null),
    signUp: vi.fn().mockResolvedValue({ error: null, needsConfirmation: false }),
    signOut: vi.fn().mockResolvedValue(undefined),
    updatePassword: vi.fn().mockResolvedValue({ error: null }),
  };
}

function renderAcceptInvite(initialEntry: string, session: Session | null) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <AuthContext.Provider value={makeAuth(session)}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={[initialEntry]}>
            <Routes>
              <Route path="/" element={<p>DASHBOARD_HOME</p>} />
              <Route path="/accept-invite" element={<AcceptInvitePage />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthContext.Provider>,
  );
}

const signedInSession = {
  access_token: "invitee-token",
  user: { id: "00000000-0000-4000-8000-000000000050", email: "invitee@acme.com" },
} as unknown as Session;

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe("AcceptInvitePage", () => {
  it("prompts logged-out visitors to sign in or register while preserving the invite token", () => {
    renderAcceptInvite("/accept-invite?token=invite_token_secret_123456", null);
    const signInLink = screen.getByRole("link", { name: "Sign in to accept" });
    const registerLink = screen.getByRole("link", { name: "Create account" });
    expect(signInLink).toHaveAttribute(
      "href",
      `/login?next=${encodeURIComponent("/accept-invite?token=invite_token_secret_123456")}`,
    );
    expect(registerLink).toHaveAttribute(
      "href",
      `/register?next=${encodeURIComponent("/accept-invite?token=invite_token_secret_123456")}`,
    );
  });

  it("accepts a valid invitation and redirects to the dashboard", async () => {
    mockAcceptInvitation.mockResolvedValue({
      workspaceId: "00000000-0000-4000-8000-000000000011",
      workspaceName: "Acme Workspace",
      role: "member",
      invitation: {
        id: "00000000-0000-4000-8000-000000000091",
        workspaceId: "00000000-0000-4000-8000-000000000011",
        email: "invitee@acme.com",
        role: "member",
        status: "accepted",
        invitedByUserId: null,
        expiresAt: "2026-12-21T00:00:00.000Z",
        acceptedAt: "2026-12-14T00:00:00.000Z",
        acceptedByUserId: "00000000-0000-4000-8000-000000000050",
        revokedAt: null,
        createdAt: "2026-12-14T00:00:00.000Z",
      },
    });

    renderAcceptInvite("/accept-invite?token=invite_token_secret_123456", signedInSession);
    fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }));

    await waitFor(() => {
      expect(mockAcceptInvitation).toHaveBeenCalledWith(
        "invitee-token",
        "invite_token_secret_123456",
      );
    });
    expect(await screen.findByText("DASHBOARD_HOME")).toBeInTheDocument();
  });

  it("displays an alert when acceptance fails due to expiry or mismatch", async () => {
    mockAcceptInvitation.mockRejectedValue(
      new OnboardingApiError(410, "INVITATION_EXPIRED", "This workspace invitation has expired."),
    );

    renderAcceptInvite("/accept-invite?token=expired_token_secret_12345", signedInSession);
    fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This workspace invitation has expired.",
    );
    expect(screen.queryByText("DASHBOARD_HOME")).not.toBeInTheDocument();
  });
});
