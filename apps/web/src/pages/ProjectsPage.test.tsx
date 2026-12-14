import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Session } from "@supabase/supabase-js";
import type {
  MarketingExperiment,
  MarketingProject,
  OnboardingState,
  ProjectPerformance,
} from "@outpost/shared";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../components/AppShell.js";
import { ToastProvider } from "../components/ui/Toast.js";
import { AuthContext, type AuthContextValue } from "../lib/authContext.js";
import { ProjectsPage } from "./ProjectsPage.js";

vi.mock("../lib/onboardingApi.js", () => ({
  getOnboarding: vi.fn(),
}));

vi.mock("../lib/analyticsApi.js", () => ({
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
      this.name = "OnboardingApiError";
      this.status = status;
      this.code = code;
      this.issues = issues;
    }
  },
  issuesToFieldErrors: (issues: { field: string; message: string }[]) =>
    Object.fromEntries(issues.map((issue) => [issue.field, issue.message])),
  listProjectsPaged: vi.fn(),
  createProject: vi.fn(),
  updateProject: vi.fn(),
  getProjectPerformance: vi.fn(),
}));

import {
  createProject,
  getProjectPerformance,
  listProjectsPaged,
  updateProject,
} from "../lib/analyticsApi.js";
import { getOnboarding } from "../lib/onboardingApi.js";

const mockGetOnboarding = vi.mocked(getOnboarding);
const mockListProjectsPaged = vi.mocked(listProjectsPaged);
const mockCreateProject = vi.mocked(createProject);
const mockUpdateProject = vi.mocked(updateProject);
const mockGetProjectPerformance = vi.mocked(getProjectPerformance);

const PROJECT_ID = "00000000-0000-4000-8000-000000000601";
const EXPERIMENT_ID = "00000000-0000-4000-8000-000000000701";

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

function makeProject(overrides: Partial<MarketingProject> = {}): MarketingProject {
  return {
    id: PROJECT_ID,
    workspaceId: "00000000-0000-4000-8000-000000000011",
    companyId: "00000000-0000-4000-8000-000000000021",
    name: "Q4 Enterprise Launch",
    objective: "Drive qualified fintech demo requests",
    targetAudience: "Fintech CTOs",
    channels: ["search", "linkedin"],
    startDate: "2026-10-01",
    endDate: "2026-12-31",
    ownerId: null,
    status: "active",
    expectedOutcome: "100 qualified demos",
    actualOutcome: null,
    createdBy: "00000000-0000-4000-8000-000000000001",
    createdAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:00:00.000Z",
    ...overrides,
  };
}

function makeExperiment(): MarketingExperiment {
  return {
    id: EXPERIMENT_ID,
    workspaceId: "00000000-0000-4000-8000-000000000011",
    companyId: "00000000-0000-4000-8000-000000000021",
    projectId: PROJECT_ID,
    title: "Pricing clarity test",
    hypothesis: "Explicit tier comparison lifts demo clicks",
    description: null,
    targetSegment: null,
    channel: "linkedin",
    primaryMetric: "demo_conversion_rate",
    secondaryMetrics: [],
    successCriteria: null,
    status: "running",
    startDate: null,
    endDate: null,
    conclusion: null,
    nextAction: null,
    priorityScore: 256,
    createdBy: "00000000-0000-4000-8000-000000000001",
    createdAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:00:00.000Z",
  };
}

function makePerformance(): ProjectPerformance {
  return {
    project: makeProject(),
    experiments: [makeExperiment()],
    metrics: {},
    workflowOutcomes: [
      {
        id: "00000000-0000-4000-8000-000000000901",
        workflowRunId: null,
        workflowTaskId: null,
        outcomeType: "content_brief",
        summary: "Drafted messaging angles for Q4 launch",
        metrics: {},
        createdAt: "2026-12-12T00:00:00.000Z",
      },
    ],
    warnings: [],
  };
}

function completedOnboarding(overrides: Partial<OnboardingState> = {}): OnboardingState {
  return {
    status: "completed",
    currentStep: 5,
    companyId: "00000000-0000-4000-8000-000000000021",
    workspaceId: "00000000-0000-4000-8000-000000000011",
    workspaceRole: "member",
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

function renderProjectsPage(initialEntry = "/projects") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <AuthContext.Provider value={fakeAuth}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={[initialEntry]}>
            <Routes>
              <Route path="/onboarding" element={<p>ONBOARDING_SENTINEL</p>} />
              <Route
                path="*"
                element={
                  <AppShell>
                    <ProjectsPage />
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
  mockListProjectsPaged.mockResolvedValue({
    projects: [makeProject()],
    total: 1,
    limit: 10,
    offset: 0,
  });
  mockGetProjectPerformance.mockResolvedValue(makePerformance());
});

afterEach(() => {
  cleanup();
});

describe("ProjectsPage", () => {
  it("lists marketing projects, edits projects, and updates status", async () => {
    const updated = makeProject({ status: "completed", actualOutcome: "112 demos booked" });
    mockUpdateProject.mockResolvedValue(updated);

    renderProjectsPage();
    expect(await screen.findByText("Q4 Enterprise Launch")).toBeInTheDocument();
    expect(screen.getByText(/Fintech CTOs/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Status for Q4 Enterprise Launch"), {
      target: { value: "completed" },
    });
    await waitFor(() => {
      expect(mockUpdateProject).toHaveBeenCalledWith("test-token", PROJECT_ID, {
        status: "completed",
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Edit Q4 Enterprise Launch" }));
    const actualField = await screen.findByLabelText(/Actual outcome/);
    fireEvent.change(actualField, { target: { value: "112 demos booked" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(mockUpdateProject).toHaveBeenCalledWith(
        "test-token",
        PROJECT_ID,
        expect.objectContaining({ actualOutcome: "112 demos booked" }),
      );
    });
  });

  it("creates a project and shows details with linked experiments and workflow outcomes", async () => {
    mockCreateProject.mockResolvedValue(makeProject({ name: "Partner Co-Marketing" }));

    renderProjectsPage();
    await screen.findByText("Q4 Enterprise Launch");

    fireEvent.click(screen.getByRole("button", { name: "+ New project" }));
    fireEvent.change(await screen.findByLabelText(/Project name/), {
      target: { value: "Partner Co-Marketing" },
    });
    fireEvent.change(screen.getByLabelText(/^Objective/), {
      target: { value: "Expand partner leads" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));

    await waitFor(() => {
      expect(mockCreateProject).toHaveBeenCalledWith(
        "test-token",
        expect.objectContaining({
          name: "Partner Co-Marketing",
          objective: "Expand partner leads",
        }),
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "View details for Q4 Enterprise Launch" }));
    expect(await screen.findByText("Pricing clarity test")).toBeInTheDocument();
    expect(screen.getByText("Drafted messaging angles for Q4 launch")).toBeInTheDocument();
  });

  it("hides creation and edit actions for viewers while supporting pagination", async () => {
    mockGetOnboarding.mockResolvedValue(completedOnboarding({ workspaceRole: "viewer" }));
    mockListProjectsPaged.mockResolvedValue({
      projects: [makeProject()],
      total: 15,
      limit: 10,
      offset: 0,
    });

    renderProjectsPage();
    expect(await screen.findByText("Q4 Enterprise Launch")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "+ New project" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Edit /i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Status for Q4 Enterprise Launch")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next page (Projects pagination)" }));
    await waitFor(() => {
      expect(mockListProjectsPaged).toHaveBeenCalledWith(
        "test-token",
        expect.objectContaining({ limit: 10, offset: 10 }),
      );
    });
  });
});
