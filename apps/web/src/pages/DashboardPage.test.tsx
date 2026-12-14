import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Session } from "@supabase/supabase-js";
import type { OnboardingState } from "@outpost/shared";
import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../components/AppShell.js";
import { ProtectedRoute } from "../components/ProtectedRoute.js";
import { ToastProvider } from "../components/ui/Toast.js";
import { AuthContext, type AuthContextValue } from "../lib/authContext.js";
import { DashboardPage } from "./DashboardPage.js";
import { SocialsPage } from "./SocialsPage.js";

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

import { getOnboarding } from "../lib/onboardingApi.js";

const mockGet = vi.mocked(getOnboarding);

const fakeSession = {
  access_token: "test-token",
  user: { id: "user-1", email: "founder@acme.com" },
} as unknown as Session;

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

function completedState(overrides: Partial<OnboardingState> = {}): OnboardingState {
  return {
    status: "completed",
    currentStep: 5,
    companyId: "00000000-0000-4000-8000-000000000002",
    workspaceId: "00000000-0000-4000-8000-000000000001",
    workspaceRole: "owner",
    profileInitialized: true,
    initializedAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:00:00.000Z",
    identity: {
      name: "Acme",
      websiteUrl: "https://acme.com/",
      description: "Widget software for fintech teams.",
      industry: "SaaS",
      stage: "seed",
    },
    product: {
      whatBuild: "Widgets",
      problemSolved: "Slow onboarding",
      coreFeatures: ["Fast setup"],
      customerBenefits: undefined,
    },
    icp: {
      targetIndustries: ["Fintech"],
      buyerRoles: ["CTO"],
      customerPainPoints: ["Slow onboarding"],
      geographicMarkets: undefined,
      decisionMakers: undefined,
      purchaseTriggers: undefined,
    },
    marketing: {
      positioning: "Fast widgets",
      marketingObjectives: ["Pipeline"],
      competitors: undefined,
      acquisitionChannels: undefined,
      businessGoals: undefined,
    },
    social: { linkedinUrl: "https://www.linkedin.com/company/acme" },
    attributes: {},
    ...overrides,
  };
}

function renderWithShell(page: ReactElement, auth: AuthContextValue = makeAuth(fakeSession)) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <AuthContext.Provider value={auth}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={["/dashboard"]}>
            <Routes>
              <Route path="/onboarding" element={<p>ONBOARDING_SENTINEL</p>} />
              <Route path="/login" element={<p>LOGIN_SENTINEL</p>} />
              <Route path="*" element={<AppShell>{page}</AppShell>} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthContext.Provider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe("company dashboard", () => {
  it("loads and renders the overview from the backend state", async () => {
    mockGet.mockResolvedValue(completedState());
    renderWithShell(<DashboardPage />);

    expect(await screen.findByRole("heading", { name: "Acme" })).toBeInTheDocument();
    expect(screen.getByText(/Widget software for fintech teams/)).toBeInTheDocument();
    expect(screen.getByText(/SaaS.*Seed/)).toBeInTheDocument();
    expect(screen.getByText("Widgets")).toBeInTheDocument();
    expect(screen.getByText("Fintech")).toBeInTheDocument();
    expect(screen.getByText("Pipeline")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "https://www.linkedin.com/company/acme" }),
    ).toHaveAttribute("href", "https://www.linkedin.com/company/acme");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).not.toBeNull();
    expect(mockGet).toHaveBeenCalledWith("test-token");
  });

  it("renders the Claude Desktop quick-start card and copies the prompt", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    mockGet.mockResolvedValue(completedState());
    renderWithShell(<DashboardPage />);

    expect(
      await screen.findByRole("heading", {
        name: "Sharpen your positioning & context with Claude",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Claude Desktop · MCP/)).toBeInTheDocument();
    expect(screen.getByText(/get_company_context/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Copy prompt" }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        "Review my Outpost company profile using get_company_context, ask me 3 sharp questions to tighten our positioning and ICP, and update my company context once I confirm.",
      );
    });
    expect(await screen.findByText(/Prompt copied/)).toBeInTheDocument();
  });

  it("shows a loading state while the profile is being fetched", async () => {
    mockGet.mockReturnValue(new Promise<OnboardingState>(() => undefined));
    renderWithShell(<DashboardPage />);
    expect(await screen.findByText(/Loading your company/)).toBeInTheDocument();
  });

  it("shows an error state with retry when retrieval fails", async () => {
    mockGet.mockRejectedValue(new Error("boom"));
    renderWithShell(<DashboardPage />);
    expect(await screen.findByText(/Could not load your company profile/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("redirects incomplete onboarding back to the wizard", async () => {
    mockGet.mockResolvedValue(
      completedState({ status: "in_progress", profileInitialized: false, initializedAt: null }),
    );
    renderWithShell(<DashboardPage />);
    expect(await screen.findByText("ONBOARDING_SENTINEL")).toBeInTheDocument();
  });

  it("toggles the mobile navigation drawer", async () => {
    mockGet.mockResolvedValue(completedState());
    renderWithShell(<DashboardPage />);
    await screen.findByRole("heading", { name: "Acme" });

    const menuButton = screen.getByRole("button", { name: "Open navigation" });
    expect(menuButton).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(menuButton);
    expect(screen.getByRole("button", { name: "Close navigation" })).toBeInTheDocument();
    expect(screen.getAllByText("Company overview").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Marketing memory").length).toBeGreaterThan(0);
  });

  it("renders social profile links and empty values on the socials page", async () => {
    mockGet.mockResolvedValue(completedState());
    renderWithShell(<SocialsPage />);
    expect(await screen.findByRole("heading", { name: "Socials" })).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "https://www.linkedin.com/company/acme" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Not provided").length).toBeGreaterThan(0);
  });

  it("enforces the authentication boundary on protected routes", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <AuthContext.Provider value={makeAuth(null)}>
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={["/dashboard"]}>
            <Routes>
              <Route path="/login" element={<p>LOGIN_SENTINEL</p>} />
              <Route
                path="/dashboard"
                element={
                  <ProtectedRoute>
                    <p>SECRET_CONTENT</p>
                  </ProtectedRoute>
                }
              />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </AuthContext.Provider>,
    );
    expect(screen.getByText("LOGIN_SENTINEL")).toBeInTheDocument();
    expect(screen.queryByText("SECRET_CONTENT")).not.toBeInTheDocument();
  });
});
