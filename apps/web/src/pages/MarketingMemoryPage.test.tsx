import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Session } from "@supabase/supabase-js";
import type { CompanyMemoryEntry, OnboardingState } from "@outpost/shared";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../components/AppShell.js";
import { ToastProvider } from "../components/ui/Toast.js";
import { AuthContext, type AuthContextValue } from "../lib/authContext.js";
import { MarketingMemoryPage } from "./MarketingMemoryPage.js";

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

vi.mock("../lib/memoryApi.js", () => ({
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
  listMemory: vi.fn(),
  listMemoryPaged: vi.fn(),
  createMemory: vi.fn(),
  updateMemory: vi.fn(),
  transitionMemory: vi.fn(),
  supersedeMemory: vi.fn(),
}));

import { getOnboarding } from "../lib/onboardingApi.js";
import {
  createMemory,
  listMemoryPaged,
  OnboardingApiError,
  transitionMemory,
  updateMemory,
  type MemoryListFilter,
} from "../lib/memoryApi.js";

const mockGetOnboarding = vi.mocked(getOnboarding);
const mockList = vi.mocked(listMemoryPaged);
const mockCreate = vi.mocked(createMemory);
const mockUpdate = vi.mocked(updateMemory);
const mockTransition = vi.mocked(transitionMemory);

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

const ENTRY_ID = "00000000-0000-4000-8000-000000000401";

function makeEntry(overrides: Partial<CompanyMemoryEntry> = {}): CompanyMemoryEntry {
  return {
    id: ENTRY_ID,
    memoryType: "brand_voice",
    title: "Direct tone",
    content: "Direct, plain-spoken, no hype words.",
    source: "workshop-notes",
    sourceReference: "brand-workshop-2026-11",
    confidence: 0.9,
    approvalStatus: "unverified",
    supersedesId: null,
    supersededBy: null,
    lastAccessedAt: null,
    expirationAt: null,
    archivedAt: null,
    createdBy: "00000000-0000-4000-8000-000000000001",
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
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
          <MemoryRouter initialEntries={["/marketing-memory"]}>
            <Routes>
              <Route path="/onboarding" element={<p>ONBOARDING_SENTINEL</p>} />
              <Route
                path="*"
                element={
                  <AppShell>
                    <MarketingMemoryPage />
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
  mockGetOnboarding.mockResolvedValue(completedOnboarding());
  mockList.mockImplementation((_token: string, filter: MemoryListFilter) => {
    const entries = [
      makeEntry(),
      makeEntry({
        id: "00000000-0000-4000-8000-000000000402",
        memoryType: "competitor_intelligence",
        title: "Beta pricing",
        content: "Beta charges $49/mo.",
        approvalStatus: "verified",
      }),
    ].filter(
      (entry) =>
        (filter.memoryType === undefined || entry.memoryType === filter.memoryType) &&
        (filter.approvalStatus === undefined || entry.approvalStatus === filter.approvalStatus) &&
        (filter.q === undefined ||
          filter.q === "" ||
          entry.title.toLowerCase().includes(filter.q.toLowerCase()) ||
          entry.content.toLowerCase().includes(filter.q.toLowerCase()) ||
          (entry.source?.toLowerCase().includes(filter.q.toLowerCase()) ?? false) ||
          (entry.sourceReference?.toLowerCase().includes(filter.q.toLowerCase()) ?? false)),
    );
    return Promise.resolve({
      entries,
      total: entries.length,
      limit: filter.limit ?? 20,
      offset: filter.offset ?? 0,
    });
  });
});

afterEach(() => {
  cleanup();
});

describe("marketing memory dashboard", () => {
  it("browses memories with source, confidence, and approval status", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { name: "Marketing memory" })).toBeInTheDocument();
    expect(await screen.findByText("Direct tone")).toBeInTheDocument();
    expect(screen.getAllByText(/Unverified hypothesis/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/workshop-notes/).length).toBeGreaterThan(0);
    expect(screen.getByText("Beta pricing")).toBeInTheDocument();
    expect(mockList).toHaveBeenCalledWith("test-token", expect.objectContaining({ limit: 20 }));
  });

  it("filters by type through the API", async () => {
    renderPage();
    await screen.findByText("Direct tone");
    fireEvent.change(screen.getByLabelText(/^Type/), {
      target: { value: "competitor_intelligence" },
    });
    await waitFor(() => {
      expect(mockList).toHaveBeenCalledWith(
        "test-token",
        expect.objectContaining({ memoryType: "competitor_intelligence" }),
      );
    });
    expect(await screen.findByText("Beta pricing")).toBeInTheDocument();
    expect(screen.queryByText("Direct tone")).not.toBeInTheDocument();
  });

  it("approves a proposed insight only after confirmation", async () => {
    mockTransition.mockResolvedValue(makeEntry({ approvalStatus: "user_approved" }));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Approve memory Direct tone" }));
    expect(await screen.findByText("Approve this insight?")).toBeInTheDocument();
    expect(mockTransition).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Approve insight" }));
    await waitFor(() => {
      expect(mockTransition).toHaveBeenCalledWith("test-token", ENTRY_ID, "approve");
    });
    expect(await screen.findByText("Insight approved.")).toBeInTheDocument();
  });

  it("preserves edits when the server rejects an update", async () => {
    mockUpdate.mockRejectedValue(
      new OnboardingApiError(400, "VALIDATION_FAILED", "Server rejected this edit.", [
        { field: "content", message: "Content is too promotional." },
      ]),
    );
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Edit memory Direct tone" }));
    const contentField = await screen.findByLabelText(/^Content \*/);
    fireEvent.change(contentField, { target: { value: "Edited voice rule" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/Server rejected this edit\./)).toBeInTheDocument();
    expect(screen.getByText("Content is too promotional.")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Content \*/)).toHaveValue("Edited voice rule");
  });

  it("creates a new memory as unverified by default", async () => {
    mockCreate.mockResolvedValue(makeEntry({ title: "New insight", approvalStatus: "unverified" }));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "New memory" }));
    fireEvent.change(await screen.findByLabelText(/^Title \*/), {
      target: { value: "New insight" },
    });
    fireEvent.change(screen.getByLabelText(/^Content \*/), {
      target: { value: "Something we learned." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save memory" }));
    await waitFor(() => {
      expect(mockCreate).toHaveBeenCalledWith(
        "test-token",
        expect.objectContaining({ title: "New insight", memoryType: "company_fact" }),
      );
    });
    expect(await screen.findByText("Memory saved as unverified.")).toBeInTheDocument();
  });

  it("shows provenance in the view dialog", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "View memory Direct tone" }));
    expect(await screen.findByText("brand-workshop-2026-11")).toBeInTheDocument();
    expect(screen.getAllByText(/90%/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/unverified hypothesis/i).length).toBeGreaterThan(0);
  });

  it("hides Verify for members, hides all mutations for viewers, and paginates memory", async () => {
    mockGetOnboarding.mockResolvedValue(completedOnboarding({ workspaceRole: "member" }));
    renderPage();
    await screen.findByText("Direct tone");
    expect(screen.getByRole("button", { name: "Approve memory Direct tone" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Verify memory Direct tone" }),
    ).not.toBeInTheDocument();

    cleanup();
    mockGetOnboarding.mockResolvedValue(completedOnboarding({ workspaceRole: "viewer" }));
    mockList.mockResolvedValue({
      entries: [makeEntry()],
      total: 25,
      limit: 20,
      offset: 0,
    });
    renderPage();
    await screen.findByText("Direct tone");
    expect(screen.queryByRole("button", { name: "New memory" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Approve memory Direct tone" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next page (Memory pagination)" }));
    await waitFor(() => {
      expect(mockList).toHaveBeenCalledWith(
        "test-token",
        expect.objectContaining({ limit: 20, offset: 20 }),
      );
    });
  });
});
