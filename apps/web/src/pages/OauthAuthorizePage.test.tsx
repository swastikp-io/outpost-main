import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Session } from "@supabase/supabase-js";
import type { OnboardingState } from "@outpost/shared";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../lib/authContext.js";
import { OauthAuthorizePage } from "./OauthAuthorizePage.js";

vi.mock("../lib/onboardingApi.js", () => {
  class OnboardingApiError extends Error {
    readonly status: number;
    readonly code: string;
    readonly issues: { step?: number; field: string; message: string }[];
    constructor(
      status: number,
      code: string,
      message: string,
      issues: { step?: number; field: string; message: string }[] = [],
    ) {
      super(message);
      this.status = status;
      this.code = code;
      this.issues = issues;
    }
  }
  return {
    OnboardingApiError,
    issuesToFieldErrors: (issues: { field: string; message: string }[]) =>
      Object.fromEntries(issues.map((issue) => [issue.field, issue.message])),
    getOnboarding: vi.fn(),
    saveOnboardingStep: vi.fn(),
    completeOnboarding: vi.fn(),
  };
});

vi.mock("../lib/oauthApi.js", () => ({
  getOAuthClientInfo: vi.fn(),
  approveOAuthAuthorization: vi.fn(),
}));

import { getOnboarding } from "../lib/onboardingApi.js";
import { approveOAuthAuthorization, getOAuthClientInfo } from "../lib/oauthApi.js";

const mockGetOnboarding = vi.mocked(getOnboarding);
const mockClientInfo = vi.mocked(getOAuthClientInfo);
const mockApprove = vi.mocked(approveOAuthAuthorization);

function makeAuth(session: Session | null): AuthContextValue {
  return {
    configured: true,
    session,
    loading: false,
    signIn: vi.fn().mockResolvedValue(null),
    signUp: vi.fn().mockResolvedValue({ error: null, needsConfirmation: false }),
    signOut: vi.fn().mockResolvedValue(undefined),
  };
}

const signedIn = {
  access_token: "supabase-token",
  user: { id: "00000000-0000-4000-8000-000000000001", email: "founder@acme.com" },
} as unknown as Session;

function completedState(): OnboardingState {
  return {
    status: "completed",
    currentStep: 5,
    companyId: "00000000-0000-4000-8000-000000000021",
    workspaceId: "00000000-0000-4000-8000-000000000011",
    profileInitialized: true,
    initializedAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:00:00.000Z",
    identity: {
      name: "Acme",
      websiteUrl: "https://acme.com/",
      industry: "SaaS",
      stage: "seed",
    },
    product: null,
    icp: null,
    marketing: null,
    social: null,
    attributes: {},
  };
}

const QUERY =
  "client_id=client-1&redirect_uri=http%3A%2F%2Flocalhost%3A1234%2Fcallback&response_type=code&scope=context%3Aread+content%3Apropose&state=abc&code_challenge=test-challenge-test-challenge-1234567890&code_challenge_method=S256&resource=http%3A%2F%2Flocalhost%3A8787";

function renderPage(
  auth: AuthContextValue,
  query = QUERY,
  onNavigate: (url: string) => void = vi.fn(),
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    onNavigate,
    ...render(
      <AuthContext.Provider value={auth}>
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[`/oauth/authorize?${query}`]}>
            <OauthAuthorizePage onNavigate={onNavigate} />
          </MemoryRouter>
        </QueryClientProvider>
      </AuthContext.Provider>,
    ),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetOnboarding.mockResolvedValue(completedState());
  mockClientInfo.mockResolvedValue({
    clientName: "Claude Desktop",
    scope: "context:read content:propose",
    redirectUris: ["http://localhost:1234/callback"],
  });
  mockApprove.mockResolvedValue("http://localhost:1234/callback?code=abc&state=abc");
});

afterEach(() => {
  cleanup();
});

describe("OAuth authorize consent page", () => {
  it("shows client, company, and requested scopes, then approves with the Supabase token", async () => {
    renderPage(makeAuth(signedIn));
    expect(await screen.findByText(/Authorize Claude Desktop/)).toBeInTheDocument();
    expect(screen.getByText(/founder@acme\.com/)).toBeInTheDocument();
    expect(screen.getByText(/Acme/)).toBeInTheDocument();
    expect(screen.getByText(/Read your company context/)).toBeInTheDocument();
    expect(screen.getByText(/Create and submit content drafts/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
    await waitFor(() => {
      expect(mockApprove).toHaveBeenCalledWith(
        "supabase-token",
        expect.objectContaining({
          clientId: "client-1",
          redirectUri: "http://localhost:1234/callback",
          state: "abc",
          codeChallengeMethod: "S256",
        }),
      );
    });
  });

  it("sends signed-out users to login with a safe next back to consent", async () => {
    renderPage(makeAuth(null));
    const link = await screen.findByRole("link", { name: "Sign in to Outpost" });
    expect(link).toHaveAttribute("href", expect.stringContaining("/login?next="));
    expect(decodeURIComponent(link.getAttribute("href") ?? "")).toContain("/oauth/authorize");
  });

  it("surfaces approval errors without leaving the page", async () => {
    mockApprove.mockRejectedValue(new Error("Unknown client_id."));
    renderPage(makeAuth(signedIn));
    fireEvent.click(await screen.findByRole("button", { name: "Authorize" }));
    expect(await screen.findByText("Unknown client_id.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Authorize" })).toBeInTheDocument();
  });

  it("redirects with access_denied on Deny when redirect_uri is registered", async () => {
    const onNavigate = vi.fn();
    renderPage(makeAuth(signedIn), QUERY, onNavigate);
    fireEvent.click(await screen.findByRole("button", { name: "Deny" }));
    expect(onNavigate).toHaveBeenCalledWith(
      "http://localhost:1234/callback?error=access_denied&state=abc",
    );
  });

  it("blocks consent and never redirects to an unregistered or non-standard redirect_uri", async () => {
    const evilQueries = [
      "client_id=client-1&redirect_uri=https%3A%2F%2Fevil.example%2Fphish&response_type=code&state=abc&code_challenge=test-challenge-test-challenge-1234567890&code_challenge_method=S256",
      "client_id=client-1&redirect_uri=http%3A%2F%2Flocalhost%3A1234%2Fcallback%2Fextra&response_type=code&state=abc&code_challenge=test-challenge-test-challenge-1234567890&code_challenge_method=S256",
      "client_id=client-1&redirect_uri=javascript%3Aalert(1)&response_type=code&state=abc&code_challenge=test-challenge-test-challenge-1234567890&code_challenge_method=S256",
    ];
    for (const badQuery of evilQueries) {
      const onNavigate = vi.fn();
      renderPage(makeAuth(signedIn), badQuery, onNavigate);
      expect(await screen.findByText("Invalid redirect URI")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Deny" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Authorize" })).not.toBeInTheDocument();
      expect(onNavigate).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it("maps claudeai/offline_access compat scopes to the client's registered Outpost scopes", async () => {
    mockClientInfo.mockResolvedValue({
      clientName: "claudeai",
      scope: "context:read memory:read",
      redirectUris: ["https://claude.ai/api/mcp/auth_callback"],
    });
    const compatQuery =
      "client_id=client-1&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback&response_type=code&scope=claudeai+offline_access&state=abc&code_challenge=test-challenge-test-challenge-1234567890&code_challenge_method=S256";
    renderPage(makeAuth(signedIn), compatQuery);
    expect(await screen.findByText(/Authorize claudeai/)).toBeInTheDocument();
    expect(screen.getByText(/Read your company context/)).toBeInTheDocument();
    expect(screen.getByText(/Read your company memory/)).toBeInTheDocument();
    expect(screen.queryByText("claudeai", { selector: "code" })).not.toBeInTheDocument();
  });

  it("shows a safe local error page when client redirect URIs cannot be established", async () => {
    mockClientInfo.mockResolvedValue({
      clientName: "Claude Desktop",
      scope: "context:read",
      redirectUris: [],
    });
    const onNavigate = vi.fn();
    renderPage(makeAuth(signedIn), QUERY, onNavigate);
    expect(await screen.findByText("Invalid redirect URI")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Deny" })).not.toBeInTheDocument();
    expect(onNavigate).not.toHaveBeenCalled();
  });
});
