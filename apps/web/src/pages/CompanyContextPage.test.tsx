import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Session } from "@supabase/supabase-js";
import type { OnboardingState } from "@outpost/shared";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../components/AppShell.js";
import { ToastProvider } from "../components/ui/Toast.js";
import { AuthContext, type AuthContextValue } from "../lib/authContext.js";
import { CompanyContextPage } from "./CompanyContextPage.js";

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
      this.name = "OnboardingApiError";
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

import { getOnboarding, OnboardingApiError, saveOnboardingStep } from "../lib/onboardingApi.js";

const mockGet = vi.mocked(getOnboarding);
const mockSave = vi.mocked(saveOnboardingStep);

const fakeAuth: AuthContextValue = {
  configured: true,
  session: {
    access_token: "test-token",
    user: { id: "user-1", email: "founder@acme.com" },
  } as unknown as Session,
  loading: false,
  signIn: vi.fn().mockResolvedValue(null),
  signUp: vi.fn().mockResolvedValue({ error: null, needsConfirmation: false }),
  signOut: vi.fn().mockResolvedValue(undefined),
};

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
      description: "Widget software.",
      industry: "SaaS",
      stage: "seed",
    },
    product: {
      whatBuild: "Widgets",
      problemSolved: "Slow onboarding",
      coreFeatures: undefined,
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
      competitors: ["Beta"],
      marketingObjectives: ["Pipeline"],
      acquisitionChannels: undefined,
      businessGoals: undefined,
    },
    social: {},
    attributes: {},
    ...overrides,
  };
}

function renderContextPage(path = "/company-context") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <AuthContext.Provider value={fakeAuth}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route path="/onboarding" element={<p>ONBOARDING_SENTINEL</p>} />
              <Route
                path="*"
                element={
                  <AppShell>
                    <CompanyContextPage />
                  </AppShell>
                }
              />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthContext.Provider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGet.mockResolvedValue(completedState());
});

afterEach(() => {
  cleanup();
});

describe("company context management", () => {
  it("renders editable sections with stored values", async () => {
    renderContextPage();
    expect(await screen.findByText("Fast widgets")).toBeInTheDocument();
    expect(screen.getByText("Beta")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Company identity" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Positioning" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Social profiles" })).toBeInTheDocument();
  });

  it("saves an edit through the backend and closes the dialog with a toast", async () => {
    mockSave.mockResolvedValue({
      ...completedState(),
      marketing: {
        positioning: "Widgets for modern finance teams",
        competitors: ["Beta"],
        marketingObjectives: ["Pipeline"],
        acquisitionChannels: undefined,
        businessGoals: undefined,
      },
    });
    renderContextPage();

    fireEvent.click(await screen.findByRole("button", { name: "Edit Positioning" }));
    const field = await screen.findByLabelText(/Current positioning/);
    fireEvent.change(field, { target: { value: "Widgets for modern finance teams" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(mockSave).toHaveBeenCalledWith("test-token", 4, {
        positioning: "Widgets for modern finance teams",
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(await screen.findByText("Changes saved.")).toBeInTheDocument();
    expect(await screen.findByText("Widgets for modern finance teams")).toBeInTheDocument();
  });

  it("keeps the dialog and user input intact when the server rejects the save", async () => {
    mockSave.mockRejectedValue(
      new OnboardingApiError(400, "VALIDATION_FAILED", "Server rejected this positioning.", [
        { field: "positioning", message: "Positioning looks like a URL." },
      ]),
    );
    renderContextPage();

    fireEvent.click(await screen.findByRole("button", { name: "Edit Positioning" }));
    const field = await screen.findByLabelText(/Current positioning/);
    fireEvent.change(field, { target: { value: "Typed but unsaved" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByText("Server rejected this positioning.")).toBeInTheDocument();
    expect(screen.getByText("Positioning looks like a URL.")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText(/Current positioning/)).toHaveValue("Typed but unsaved");
  });

  it("validates locally and does not call the API for invalid edits", async () => {
    renderContextPage();

    fireEvent.click(await screen.findByRole("button", { name: "Edit Positioning" }));
    const field = await screen.findByLabelText(/Current positioning/);
    fireEvent.change(field, { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByText("Positioning is required.")).toBeInTheDocument();
    expect(mockSave).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("opens the requested editor from the ?edit= deep link", async () => {
    renderContextPage("/company-context?edit=identity");
    expect(
      await screen.findByRole("dialog", { name: /Edit company identity/ }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Company name/)).toHaveValue("Acme");
  });

  it("hides section edit controls for workspace viewers", async () => {
    mockGet.mockResolvedValue(completedState({ workspaceRole: "viewer" }));
    renderContextPage();
    expect(await screen.findByRole("heading", { name: "Company context" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Edit/i })).not.toBeInTheDocument();
  });
});
