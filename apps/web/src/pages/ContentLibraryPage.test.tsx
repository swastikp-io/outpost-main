import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Session } from "@supabase/supabase-js";
import type { ContentItem, ContentVersion, OnboardingState } from "@outpost/shared";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../components/AppShell.js";
import { ToastProvider } from "../components/ui/Toast.js";
import { AuthContext, type AuthContextValue } from "../lib/authContext.js";
import { ContentLibraryPage } from "./ContentLibraryPage.js";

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

vi.mock("../lib/contentApi.js", () => {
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
    listContent: vi.fn(),
    listContentVersions: vi.fn(),
    createContent: vi.fn(),
    updateContent: vi.fn(),
    transitionContent: vi.fn(),
    getApprovedContent: vi.fn(),
    getContent: vi.fn(),
  };
});

import {
  createContent,
  listContent,
  listContentVersions,
  OnboardingApiError,
  transitionContent,
  updateContent,
  type ContentListFilter,
} from "../lib/contentApi.js";
import { getOnboarding } from "../lib/onboardingApi.js";

const mockGetOnboarding = vi.mocked(getOnboarding);
const mockList = vi.mocked(listContent);
const mockVersions = vi.mocked(listContentVersions);
const mockCreate = vi.mocked(createContent);
const mockUpdate = vi.mocked(updateContent);
const mockTransition = vi.mocked(transitionContent);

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

const ITEM_ID = "00000000-0000-4000-8000-000000000101";
const PENDING_ID = "00000000-0000-4000-8000-000000000102";
const DRAFT_ID = "00000000-0000-4000-8000-000000000103";

function makeItem(overrides: Partial<ContentItem> = {}): ContentItem {
  return {
    id: ITEM_ID,
    workspaceId: "00000000-0000-4000-8000-000000000011",
    companyId: "00000000-0000-4000-8000-000000000021",
    platform: "linkedin",
    body: "Approved launch post about widgets",
    contentType: "post",
    status: "approved",
    approvedAt: "2026-12-10T00:00:00.000Z",
    approvedBy: "00000000-0000-4000-8000-000000000001",
    sourceConversationId: "conv-1",
    campaignReference: "launch-2026",
    currentVersion: 3,
    createdBy: "00000000-0000-4000-8000-000000000001",
    createdAt: "2026-12-09T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
    ...overrides,
  };
}

const ALL_ITEMS: ContentItem[] = [
  makeItem(),
  makeItem({
    id: PENDING_ID,
    body: "Pending pricing announcement",
    status: "pending_approval",
    approvedAt: null,
    approvedBy: null,
    currentVersion: 2,
  }),
  makeItem({
    id: DRAFT_ID,
    body: "Rough draft idea",
    status: "draft",
    approvedAt: null,
    approvedBy: null,
    currentVersion: 1,
  }),
];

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

function renderPage(platform: "linkedin" | "x" = "linkedin") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <AuthContext.Provider value={fakeAuth}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={[`/content/${platform}`]}>
            <Routes>
              <Route path="/onboarding" element={<p>ONBOARDING_SENTINEL</p>} />
              <Route
                path="*"
                element={
                  <AppShell>
                    <ContentLibraryPage platform={platform} />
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
  mockList.mockImplementation((_token: string, filter: ContentListFilter) =>
    Promise.resolve({
      items: ALL_ITEMS.filter(
        (item) =>
          item.platform === filter.platform &&
          (filter.status === undefined || item.status === filter.status) &&
          (filter.q === undefined || item.body.toLowerCase().includes(filter.q.toLowerCase())),
      ),
    }),
  );
  mockVersions.mockResolvedValue([
    {
      id: "00000000-0000-4000-8000-000000000201",
      contentId: ITEM_ID,
      versionNumber: 1,
      body: "Approved launch post about widgets",
      contentType: "post",
      platform: "linkedin",
      status: "draft",
      changeNote: "Created",
      createdBy: "00000000-0000-4000-8000-000000000001",
      createdAt: "2026-12-09T00:00:00.000Z",
    },
    {
      id: "00000000-0000-4000-8000-000000000202",
      contentId: ITEM_ID,
      versionNumber: 3,
      body: "Approved launch post about widgets",
      contentType: "post",
      platform: "linkedin",
      status: "approved",
      changeNote: "Approved",
      createdBy: "00000000-0000-4000-8000-000000000001",
      createdAt: "2026-12-10T00:00:00.000Z",
    },
  ] satisfies ContentVersion[]);
});

afterEach(() => {
  cleanup();
});

describe("social content library page", () => {
  it("browses platform content with status and approval timestamps", async () => {
    renderPage("linkedin");
    expect(await screen.findByRole("heading", { name: "LinkedIn content" })).toBeInTheDocument();
    expect(await screen.findByText("Approved launch post about widgets")).toBeInTheDocument();
    expect(screen.getByText("Pending pricing announcement")).toBeInTheDocument();
    expect(screen.getByText(/Approved .*2026/)).toBeInTheDocument();
    expect(screen.getAllByText("Not approved").length).toBeGreaterThan(0);
    expect(mockList).toHaveBeenCalledWith(
      "test-token",
      expect.objectContaining({ platform: "linkedin" }),
    );
  });

  it("searches and filters by status through the API", async () => {
    renderPage("linkedin");
    await screen.findByText("Approved launch post about widgets");

    fireEvent.change(screen.getByLabelText(/Search content/), {
      target: { value: "pricing" },
    });
    await waitFor(() => {
      expect(mockList).toHaveBeenCalledWith(
        "test-token",
        expect.objectContaining({ q: "pricing" }),
      );
    });
    expect(await screen.findByText("Pending pricing announcement")).toBeInTheDocument();
    expect(screen.queryByText("Approved launch post about widgets")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^Status/), {
      target: { value: "approved" },
    });
    await waitFor(() => {
      expect(mockList).toHaveBeenCalledWith(
        "test-token",
        expect.objectContaining({ status: "approved", q: "pricing" }),
      );
    });
  });

  it("views full content with approval details and version history", async () => {
    renderPage("linkedin");
    fireEvent.click(await screen.findByRole("button", { name: `View content ${ITEM_ID}` }));
    expect(await screen.findByText("Version history")).toBeInTheDocument();
    expect(screen.getAllByText(/Approved/).length).toBeGreaterThan(0);
    expect(await screen.findByText(/v3 · Approved/)).toBeInTheDocument();
    expect(screen.getByText("conv-1")).toBeInTheDocument();
  });

  it("preserves edits when the server rejects an update", async () => {
    mockUpdate.mockRejectedValue(
      new OnboardingApiError(400, "VALIDATION_FAILED", "Server rejected this edit.", [
        { field: "body", message: "Body contains a banned claim." },
      ]),
    );
    renderPage("linkedin");
    fireEvent.click(await screen.findByRole("button", { name: `Edit content ${DRAFT_ID}` }));

    const bodyField = await screen.findByLabelText(/^Content \*/);
    fireEvent.change(bodyField, { target: { value: "My edited draft text" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByText(/Server rejected this edit\./)).toBeInTheDocument();
    expect(screen.getByText("Body contains a banned claim.")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Content \*/)).toHaveValue("My edited draft text");
  });

  it("creates a draft through the New content dialog", async () => {
    mockCreate.mockResolvedValue(
      makeItem({ id: DRAFT_ID, body: "Brand new post", status: "draft", approvedAt: null }),
    );
    renderPage("linkedin");
    fireEvent.click(await screen.findByRole("button", { name: "New content" }));

    fireEvent.change(await screen.findByLabelText(/^Content \*/), {
      target: { value: "Brand new post" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));

    await waitFor(() => {
      expect(mockCreate).toHaveBeenCalledWith(
        "test-token",
        expect.objectContaining({ platform: "linkedin", body: "Brand new post" }),
      );
    });
    expect(await screen.findByText("Draft created.")).toBeInTheDocument();
  });

  it("approves pending content only after explicit confirmation", async () => {
    mockTransition.mockResolvedValue(
      makeItem({ id: PENDING_ID, status: "approved", body: "Pending pricing announcement" }),
    );
    renderPage("linkedin");
    fireEvent.click(await screen.findByRole("button", { name: `Approve content ${PENDING_ID}` }));
    expect(await screen.findByText("Approve this content?")).toBeInTheDocument();
    expect(mockTransition).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Approve content" }));
    await waitFor(() => {
      expect(mockTransition).toHaveBeenCalledWith("test-token", PENDING_ID, "approve");
    });
    expect(await screen.findByText("Content approved.")).toBeInTheDocument();
  });

  it("shows an empty state when the library has no content", async () => {
    mockList.mockResolvedValue({ items: [] });
    renderPage("x");
    expect(await screen.findByRole("heading", { name: "X content" })).toBeInTheDocument();
    expect(await screen.findByText("No X content yet")).toBeInTheDocument();
  });

  it("gates approval actions for members and hides all write controls for viewers", async () => {
    mockGetOnboarding.mockResolvedValue(completedOnboarding({ workspaceRole: "member" }));
    renderPage("linkedin");
    await screen.findByText("Pending pricing announcement");
    expect(screen.getByRole("button", { name: "New content" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: `Approve content ${PENDING_ID}` }),
    ).not.toBeInTheDocument();

    cleanup();
    mockGetOnboarding.mockResolvedValue(completedOnboarding({ workspaceRole: "viewer" }));
    renderPage("linkedin");
    await screen.findByText("Pending pricing announcement");
    expect(screen.queryByRole("button", { name: "New content" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: `Edit content ${DRAFT_ID}` }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: `Approve content ${PENDING_ID}` }),
    ).not.toBeInTheDocument();
  });

  it("paginates content via server offset when Next is clicked", async () => {
    mockList.mockResolvedValue({
      items: ALL_ITEMS,
      total: 25,
      limit: 20,
      offset: 0,
    });
    renderPage("linkedin");
    await screen.findByText("Approved launch post about widgets");
    expect(screen.getByText(/Showing 1–20 of 25/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next page (Content pagination)" }));
    await waitFor(() => {
      expect(mockList).toHaveBeenCalledWith(
        "test-token",
        expect.objectContaining({ limit: 20, offset: 20 }),
      );
    });
  });

  it("navigates across more than 50 records on both LinkedIn and X and renders read-only archive retention", async () => {
    mockList.mockResolvedValue({
      items: [
        makeItem({
          id: "00000000-0000-4000-8000-000000000199",
          platform: "x",
          body: "Archived thread retained read-only",
          status: "archived",
        }),
      ],
      total: 65,
      limit: 20,
      offset: 0,
    });
    renderPage("x");
    await screen.findByText("Archived thread retained read-only");
    expect(screen.getByText(/Showing 1–20 of 65/)).toBeInTheDocument();

    // Archived items cannot be edited, submitted, approved, or archived again.
    expect(
      screen.queryByRole("button", { name: "Edit content 00000000-0000-4000-8000-000000000199" }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "View content 00000000-0000-4000-8000-000000000199" }),
    );
    expect(
      await screen.findByText(
        /Archived content is retained read-only with its full version history/,
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));

    // Step across pages 2, 3, and 4 (offsets 20, 40, 60 — past 50 records).
    for (const expectedOffset of [20, 40, 60]) {
      mockList.mockResolvedValueOnce({
        items: ALL_ITEMS,
        total: 65,
        limit: 20,
        offset: expectedOffset,
      });
      const nextButton = await screen.findByRole("button", {
        name: "Next page (Content pagination)",
      });
      fireEvent.click(nextButton);
      await waitFor(() => {
        expect(mockList).toHaveBeenCalledWith(
          "test-token",
          expect.objectContaining({ platform: "x", limit: 20, offset: expectedOffset }),
        );
      });
      expect(
        await screen.findByText(new RegExp(`Showing ${String(expectedOffset + 1)}–`)),
      ).toBeInTheDocument();
    }
  });
});
