import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Session } from "@supabase/supabase-js";
import type { OnboardingState, Suggestion } from "@outpost/shared";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../components/AppShell.js";
import { ToastProvider } from "../components/ui/Toast.js";
import { AuthContext, type AuthContextValue } from "../lib/authContext.js";
import { MarketingSuggestionsPage } from "./MarketingSuggestionsPage.js";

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

vi.mock("../lib/suggestionsApi.js", () => ({
  OnboardingApiError: class extends Error {
    readonly status: number;
    readonly code: string;
    readonly issues: { field: string; message: string }[];
    constructor(
      status: number,
      code: string,
      message: string,
      issues: { field: string; message: string }[] = [],
    ) {
      super(message);
      this.status = status;
      this.code = code;
      this.issues = issues;
    }
  },
  issuesToFieldErrors: (issues: { field: string; message: string }[]) =>
    Object.fromEntries(issues.map((issue) => [issue.field, issue.message])),
  listSuggestions: vi.fn(),
  listSuggestionsPaged: vi.fn(),
  refreshSuggestions: vi.fn(),
  dismissSuggestion: vi.fn(),
  completeSuggestion: vi.fn(),
}));

import { getOnboarding } from "../lib/onboardingApi.js";
import {
  dismissSuggestion,
  listSuggestionsPaged,
  refreshSuggestions,
} from "../lib/suggestionsApi.js";

const mockGetOnboarding = vi.mocked(getOnboarding);
const mockList = vi.mocked(listSuggestionsPaged);
const mockRefresh = vi.mocked(refreshSuggestions);
const mockDismiss = vi.mocked(dismissSuggestion);

const fakeAuth: AuthContextValue = {
  configured: true,
  session: {
    access_token: "test-token",
    user: { id: "00000000-0000-4000-8000-000000000001", email: "founder@acme.com" },
  } as unknown as Session,
  loading: false,
  signIn: vi.fn().mockResolvedValue(null),
  signUp: vi.fn().mockResolvedValue({ error: null, needsConfirmation: false }),
  signOut: vi.fn().mockResolvedValue(undefined),
};

const SUGGESTION_ID = "00000000-0000-4000-8000-000000000501";

function makeSuggestion(overrides: Partial<Suggestion> = {}): Suggestion {
  return {
    id: SUGGESTION_ID,
    companyId: "00000000-0000-4000-8000-000000000021",
    workspaceId: "00000000-0000-4000-8000-000000000011",
    title: "Define the current positioning",
    description: "No positioning statement is stored for the company.",
    suggestedPrompt: "Run a positioning exercise for Acme using our Fintech ICP.",
    category: "positioning",
    rationale: "Positioning anchors content and GTM advice.",
    priority: 90,
    status: "active",
    dedupeKey: "abc123",
    contextSignature: "sig-1",
    evidence: ["No positioning statement recorded"],
    relatedProjectId: null,
    relatedWorkflowId: null,
    generatedAt: "2026-12-11T00:00:00.000Z",
    dismissedAt: null,
    completedAt: null,
    createdAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:00:00.000Z",
    ...overrides,
  };
}

function completedOnboarding(overrides: Partial<OnboardingState> = {}): OnboardingState {
  return {
    status: "completed",
    currentStep: 5,
    companyId: "00000000-0000-4000-8000-000000000021",
    workspaceId: "00000000-0000-4000-8000-000000000011",
    workspaceRole: "owner",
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
    ...overrides,
  };
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <AuthContext.Provider value={fakeAuth}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={["/suggestions"]}>
            <Routes>
              <Route path="/onboarding" element={<p>ONBOARDING_SENTINEL</p>} />
              <Route
                path="*"
                element={
                  <AppShell>
                    <MarketingSuggestionsPage />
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

let clipboardWriteText = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
  vi.clearAllMocks();
  mockGetOnboarding.mockResolvedValue(completedOnboarding());
  mockList.mockResolvedValue({
    suggestions: [makeSuggestion()],
    total: 1,
    limit: 20,
    offset: 0,
  });
  mockRefresh.mockResolvedValue([makeSuggestion()]);
  mockDismiss.mockResolvedValue(makeSuggestion({ status: "dismissed" }));
  clipboardWriteText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: clipboardWriteText },
    configurable: true,
  });
});

afterEach(() => {
  cleanup();
});

describe("marketing suggestions dashboard", () => {
  it("renders personalized suggestions with rationale and prompt", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { name: "Suggestions" })).toBeInTheDocument();
    expect(await screen.findByText("Define the current positioning")).toBeInTheDocument();
    expect(screen.getByText(/Positioning anchors content/)).toBeInTheDocument();
    expect(screen.getByText(/Run a positioning exercise for Acme/)).toBeInTheDocument();
    expect(screen.getByText(/No positioning statement recorded/)).toBeInTheDocument();
    expect(mockList).toHaveBeenCalledWith(
      "test-token",
      expect.objectContaining({ status: "active" }),
    );
  });

  it("copies the suggested prompt for Claude", async () => {
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "Copy prompt for Define the current positioning" }),
    );
    await waitFor(() => {
      expect(clipboardWriteText).toHaveBeenCalledWith(
        expect.stringContaining("Run a positioning exercise for Acme"),
      );
    });
    expect(await screen.findByText("Prompt copied — paste it into Claude.")).toBeInTheDocument();
  });

  it("dismisses a suggestion through the API", async () => {
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Dismiss suggestion Define the current positioning",
      }),
    );
    await waitFor(() => {
      expect(mockDismiss).toHaveBeenCalledWith("test-token", SUGGESTION_ID);
    });
    expect(
      await screen.findByText("Suggestion dismissed. It won't be regenerated."),
    ).toBeInTheDocument();
  });

  it("refreshes suggestions on demand", async () => {
    renderPage();
    await screen.findByText("Define the current positioning");
    fireEvent.click(screen.getByRole("button", { name: "Refresh suggestions" }));
    await waitFor(() => {
      expect(mockRefresh).toHaveBeenCalledWith("test-token");
    });
  });

  it("shows a caught-up empty state when there are no active suggestions", async () => {
    mockList.mockResolvedValue({ suggestions: [], total: 0, limit: 20, offset: 0 });
    renderPage();
    expect(await screen.findByText("You're caught up")).toBeInTheDocument();
  });

  it("hides mutation controls for viewers while keeping copy prompt available, and paginates", async () => {
    mockGetOnboarding.mockResolvedValue(completedOnboarding({ workspaceRole: "viewer" }));
    mockList.mockResolvedValue({
      suggestions: [makeSuggestion()],
      total: 25,
      limit: 20,
      offset: 0,
    });
    renderPage();
    expect(
      await screen.findByRole("button", { name: "Copy prompt for Define the current positioning" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Refresh suggestions" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Dismiss suggestion Define the current positioning" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next page (Suggestions pagination)" }));
    await waitFor(() => {
      expect(mockList).toHaveBeenCalledWith(
        "test-token",
        expect.objectContaining({ limit: 20, offset: 20 }),
      );
    });
  });
});
