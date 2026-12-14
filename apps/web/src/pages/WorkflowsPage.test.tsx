import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Session } from "@supabase/supabase-js";
import type {
  WorkflowDefinitionSummary,
  WorkflowRun,
  WorkflowStatusResponse,
} from "@outpost/shared";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "../components/ui/Toast.js";
import { AuthContext, type AuthContextValue } from "../lib/authContext.js";
import { WorkflowsPage } from "./WorkflowsPage.js";

vi.mock("../lib/onboardingApi.js", () => ({
  getOnboarding: vi.fn(),
}));

vi.mock("../lib/workflowsApi.js", () => {
  class OnboardingApiError extends Error {
    readonly status: number;
    readonly code: string;
    readonly issues: { field: string; message: string }[];
    constructor(status: number, code: string, message: string) {
      super(message);
      this.status = status;
      this.code = code;
      this.issues = [];
    }
  }
  return {
    OnboardingApiError,
    issuesToFieldErrors: () => ({}),
    listWorkflowDefinitions: vi.fn(),
    listWorkflowRuns: vi.fn(),
    getWorkflowStatus: vi.fn(),
    getWorkflowResults: vi.fn(),
    startWorkflow: vi.fn(),
    pauseWorkflow: vi.fn(),
    resumeWorkflow: vi.fn(),
    cancelWorkflow: vi.fn(),
  };
});

import { getOnboarding } from "../lib/onboardingApi.js";
import {
  cancelWorkflow,
  getWorkflowResults,
  getWorkflowStatus,
  listWorkflowDefinitions,
  listWorkflowRuns,
  pauseWorkflow,
  resumeWorkflow,
  startWorkflow,
} from "../lib/workflowsApi.js";

const mockGetOnboarding = vi.mocked(getOnboarding);

const mockDefs = vi.mocked(listWorkflowDefinitions);
const mockRuns = vi.mocked(listWorkflowRuns);
const mockStatus = vi.mocked(getWorkflowStatus);
const mockResults = vi.mocked(getWorkflowResults);
const mockStart = vi.mocked(startWorkflow);
const mockPause = vi.mocked(pauseWorkflow);
const mockResume = vi.mocked(resumeWorkflow);
const mockCancel = vi.mocked(cancelWorkflow);

const fakeSession = {
  access_token: "test-token",
  user: { id: "00000000-0000-4000-8000-000000000001", email: "founder@acme.com" },
} as unknown as Session;

const authValue: AuthContextValue = {
  configured: true,
  session: fakeSession,
  loading: false,
  signIn: vi.fn().mockResolvedValue(null),
  signUp: vi.fn().mockResolvedValue({ error: null, needsConfirmation: false }),
  signOut: vi.fn().mockResolvedValue(undefined),
};

const definitions: WorkflowDefinitionSummary[] = [
  {
    type: "content_strategy",
    label: "Content strategy",
    description: "Memory retrieval -> storytelling -> validation -> brief -> human review gate.",
    hasApprovalCheckpoint: true,
    steps: [
      {
        key: "memory",
        kind: "memory",
        specialistId: null,
        taskType: "memory_retrieval",
        dependsOn: [],
      },
      {
        key: "brief",
        kind: "synthesis",
        specialistId: null,
        taskType: "synthesis",
        dependsOn: ["memory"],
      },
      {
        key: "human_review",
        kind: "approval",
        specialistId: null,
        taskType: "human_review",
        dependsOn: ["brief"],
      },
    ],
  },
  {
    type: "company_positioning",
    label: "Company positioning",
    description: "Market evidence -> competitors -> positioning -> storytelling.",
    hasApprovalCheckpoint: false,
    steps: [
      {
        key: "market",
        kind: "specialist",
        specialistId: "market_intelligence",
        taskType: "opportunity_report",
        dependsOn: [],
      },
    ],
  },
];

const sampleRunId = "00000000-0000-4000-8000-000000000111";

function makeDetail(status: WorkflowRun["status"]): WorkflowStatusResponse {
  return {
    run: {
      id: sampleRunId,
      workspaceId: "00000000-0000-4000-8000-000000000001",
      companyId: "00000000-0000-4000-8000-000000000002",
      workflowType: "content_strategy",
      status,
      input: { topic: "Enterprise trust" },
      idempotencyKey: "key-1",
      maxAttemptsPerTask: 3,
      createdBy: "00000000-0000-4000-8000-000000000001",
      errorMessage: null,
      startedAt: "2026-12-14T00:00:00.000Z",
      finishedAt: status === "completed" ? "2026-12-14T00:05:00.000Z" : null,
      createdAt: "2026-12-14T00:00:00.000Z",
      updatedAt: "2026-12-14T00:01:00.000Z",
    },
    tasks: [
      {
        id: "00000000-0000-4000-8000-000000000201",
        runId: sampleRunId,
        stepKey: "brief",
        specialistId: null,
        taskType: "synthesis",
        status: "succeeded",
        dependsOn: [],
        structuredInput: { topic: "Enterprise trust" },
        output: {
          executionStatus: "succeeded",
          specialistName: "synthesis",
          taskId: "00000000-0000-4000-8000-000000000201",
          structuredOutput: { headline: "SOC2 proof brief" },
          evidenceSources: [],
          assumptions: [],
          limitations: [],
          recommendations: ["Cite audit log immutability."],
          executionMetrics: { duration_ms: 4 },
        },
        attempts: 1,
        errorMessage: null,
        startedAt: "2026-12-14T00:00:01.000Z",
        finishedAt: "2026-12-14T00:00:02.000Z",
        createdAt: "2026-12-14T00:00:00.000Z",
        updatedAt: "2026-12-14T00:00:02.000Z",
      },
      {
        id: "00000000-0000-4000-8000-000000000202",
        runId: sampleRunId,
        stepKey: "human_review",
        specialistId: null,
        taskType: "human_review",
        status: status === "completed" ? "succeeded" : "awaiting_approval",
        dependsOn: ["brief"],
        structuredInput: {},
        output: null,
        attempts: 0,
        errorMessage: null,
        startedAt: null,
        finishedAt: status === "completed" ? "2026-12-14T00:05:00.000Z" : null,
        createdAt: "2026-12-14T00:00:00.000Z",
        updatedAt: "2026-12-14T00:01:00.000Z",
      },
    ],
    auditLogs: [
      {
        id: "00000000-0000-4000-8000-000000000301",
        workspaceId: "00000000-0000-4000-8000-000000000001",
        companyId: "00000000-0000-4000-8000-000000000002",
        actorUserId: "00000000-0000-4000-8000-000000000001",
        action: "workflow.awaiting_approval",
        metadata: { runId: sampleRunId },
        createdAt: "2026-12-14T00:01:00.000Z",
      },
    ],
  };
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <AuthContext.Provider value={authValue}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter>
            <WorkflowsPage />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthContext.Provider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetOnboarding.mockResolvedValue({
    status: "completed",
    currentStep: 5,
    companyId: "00000000-0000-4000-8000-000000000002",
    workspaceId: "00000000-0000-4000-8000-000000000001",
    workspaceRole: "owner",
    profileInitialized: true,
    initializedAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:00:00.000Z",
    identity: null,
    product: null,
    icp: null,
    marketing: null,
    social: null,
    attributes: {},
  });
  mockDefs.mockResolvedValue(definitions);
});

afterEach(() => {
  cleanup();
});

describe("WorkflowsPage", () => {
  it("renders empty state and starts a new workflow from API definitions", async () => {
    const emptyRuns = mockRuns.mockResolvedValue([]);
    const started = makeDetail("running");
    mockStart.mockResolvedValue(started);
    mockStatus.mockResolvedValue(started);

    renderPage();
    expect(await screen.findByText("No workflow runs yet")).toBeInTheDocument();

    const startButtons = screen.getAllByRole("button", { name: "Start workflow" });
    const firstBtn = startButtons[0];
    if (!firstBtn) throw new Error("missing start button");
    fireEvent.click(firstBtn);

    expect(await screen.findByText("Start marketing workflow")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Focus topic/), { target: { value: "AI security" } });
    fireEvent.change(screen.getByLabelText(/Idempotency key/), { target: { value: "run-sec-1" } });

    emptyRuns.mockResolvedValue([started.run]);
    const submitBtn = screen.getAllByRole("button", { name: "Start workflow" }).at(-1);
    if (!submitBtn) throw new Error("missing submit button");
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(mockStart).toHaveBeenCalledWith(
        "test-token",
        expect.objectContaining({
          workflowType: "content_strategy",
          idempotencyKey: "run-sec-1",
          maxAttemptsPerTask: 2,
          start: true,
          input: { topic: "AI security" },
        }),
      );
    });
  });

  it("displays factual progress, task details, results, audit logs, and approval checkpoint controls", async () => {
    const awaiting = makeDetail("awaiting_approval");
    mockRuns.mockResolvedValue([awaiting.run]);
    mockStatus.mockResolvedValue(awaiting);
    mockResults.mockResolvedValue(awaiting);
    mockResume.mockResolvedValue(makeDetail("completed"));

    renderPage();

    expect(await screen.findByText("Step progress: 1 of 2 steps succeeded")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
    expect(screen.getByText("Approval checkpoint: human_review")).toBeInTheDocument();
    expect(screen.getByText("workflow.awaiting_approval")).toBeInTheDocument();

    // Expand task details for "brief".
    const detailBtn = screen.getAllByRole("button", { name: "Task details" })[0];
    if (!detailBtn) throw new Error("missing task details button");
    fireEvent.click(detailBtn);
    expect(screen.getByText(/Cite audit log immutability/)).toBeInTheDocument();
    expect(screen.getByText(/SOC2 proof brief/)).toBeInTheDocument();

    // Load results view via GET /workflows/:id/results.
    fireEvent.click(screen.getByRole("button", { name: "Load results" }));
    await waitFor(() => {
      expect(mockResults).toHaveBeenCalledWith("test-token", sampleRunId);
    });

    // Submit approval decision with note.
    fireEvent.change(screen.getByLabelText(/Review note/), {
      target: { value: "Approved by CMO" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Approve checkpoint" }));

    await waitFor(() => {
      expect(mockResume).toHaveBeenCalledWith("test-token", sampleRunId, {
        approved: true,
        note: "Approved by CMO",
      });
    });
  });

  it("supports pause, resume, confirmed cancellation, and status filtering", async () => {
    const running = makeDetail("running");
    mockRuns.mockResolvedValue([running.run]);
    mockStatus.mockResolvedValue(running);
    mockPause.mockResolvedValue(makeDetail("paused"));
    mockResume.mockResolvedValue(running);
    mockCancel.mockResolvedValue(makeDetail("cancelled"));

    renderPage();
    expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() => {
      expect(mockPause).toHaveBeenCalledWith("test-token", sampleRunId);
    });

    fireEvent.click(screen.getByRole("button", { name: "Cancel workflow" }));
    expect(await screen.findByText("Cancel workflow run?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirm cancel" }));
    await waitFor(() => {
      expect(mockCancel).toHaveBeenCalledWith("test-token", sampleRunId);
    });

    fireEvent.change(screen.getByLabelText("Filter by status"), { target: { value: "completed" } });
    await waitFor(() => {
      expect(mockRuns).toHaveBeenCalledWith("test-token", { status: "completed" });
    });
  });

  it("hides workflow mutations for workspace viewers", async () => {
    mockGetOnboarding.mockResolvedValue({
      status: "completed",
      currentStep: 5,
      companyId: "00000000-0000-4000-8000-000000000002",
      workspaceId: "00000000-0000-4000-8000-000000000001",
      workspaceRole: "viewer",
      profileInitialized: true,
      initializedAt: "2026-12-11T00:00:00.000Z",
      updatedAt: "2026-12-11T00:00:00.000Z",
      identity: null,
      product: null,
      icp: null,
      marketing: null,
      social: null,
      attributes: {},
    });
    const awaiting = makeDetail("awaiting_approval");
    mockRuns.mockResolvedValue([awaiting.run]);
    mockStatus.mockResolvedValue(awaiting);

    renderPage();
    expect(await screen.findByText("Approval checkpoint: human_review")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start workflow" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve checkpoint" })).not.toBeInTheDocument();
  });
});
