import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Session } from "@supabase/supabase-js";
import type {
  AnalyticsOverview,
  MarketingExperiment,
  MarketingMetric,
  MarketingProject,
  MetricSnapshot,
  OnboardingState,
} from "@outpost/shared";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../components/AppShell.js";
import { ToastProvider } from "../components/ui/Toast.js";
import { AuthContext, type AuthContextValue } from "../lib/authContext.js";
import { AnalyticsPage } from "./AnalyticsPage.js";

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
  getOverview: vi.fn(),
  listProjects: vi.fn(),
  listProjectsPaged: vi.fn(),
  listExperiments: vi.fn(),
  listExperimentsPaged: vi.fn(),
  getExperimentResults: vi.fn(),
  upsertExperimentVariants: vi.fn(),
  listMetrics: vi.fn(),
  listMetricsPaged: vi.fn(),
  listSnapshots: vi.fn(),
  listSnapshotsPaged: vi.fn(),
  listChannelPerformancePaged: vi.fn(),
  getProjectPerformance: vi.fn(),
  createProject: vi.fn(),
  updateProject: vi.fn(),
  createExperiment: vi.fn(),
  recordExperimentResults: vi.fn(),
  createMetric: vi.fn(),
  upsertChannelPerformance: vi.fn(),
  generateSnapshot: vi.fn(),
  calculateMetrics: vi.fn(),
}));

import { getOnboarding } from "../lib/onboardingApi.js";
import {
  createExperiment,
  getExperimentResults,
  getOverview,
  listChannelPerformancePaged,
  listExperimentsPaged,
  listMetricsPaged,
  listProjects,
  listProjectsPaged,
  listSnapshotsPaged,
  recordExperimentResults,
  updateProject,
  upsertExperimentVariants,
} from "../lib/analyticsApi.js";

const mockGetOnboarding = vi.mocked(getOnboarding);
const mockOverview = vi.mocked(getOverview);
const mockListProjects = vi.mocked(listProjects);
const mockListProjectsPaged = vi.mocked(listProjectsPaged);
const mockListExperiments = vi.mocked(listExperimentsPaged);
const mockGetExperimentResults = vi.mocked(getExperimentResults);
const mockUpsertVariants = vi.mocked(upsertExperimentVariants);
const mockListMetrics = vi.mocked(listMetricsPaged);
const mockListSnapshots = vi.mocked(listSnapshotsPaged);
const mockListChannels = vi.mocked(listChannelPerformancePaged);
const mockRecordResults = vi.mocked(recordExperimentResults);
const mockUpdateProject = vi.mocked(updateProject);
const mockCreateExperiment = vi.mocked(createExperiment);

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

const PROJECT_ID = "00000000-0000-4000-8000-000000000601";
const EXPERIMENT_ID = "00000000-0000-4000-8000-000000000701";

function makeProject(): MarketingProject {
  return {
    id: PROJECT_ID,
    workspaceId: "00000000-0000-4000-8000-000000000011",
    companyId: "00000000-0000-4000-8000-000000000021",
    name: "Launch",
    objective: "Pipeline",
    targetAudience: null,
    channels: ["search"],
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    ownerId: null,
    status: "active",
    expectedOutcome: "100 leads",
    actualOutcome: null,
    createdBy: "00000000-0000-4000-8000-000000000001",
    createdAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:00:00.000Z",
  };
}

function makeExperiment(): MarketingExperiment {
  return {
    id: EXPERIMENT_ID,
    workspaceId: "00000000-0000-4000-8000-000000000011",
    companyId: "00000000-0000-4000-8000-000000000021",
    projectId: PROJECT_ID,
    title: "Onboarding checklist test",
    hypothesis: "Checklist lifts activation",
    description: null,
    targetSegment: null,
    channel: "linkedin",
    primaryMetric: "activation_rate",
    secondaryMetrics: [],
    successCriteria: null,
    status: "running",
    startDate: null,
    endDate: null,
    conclusion: null,
    nextAction: null,
    priorityScore: 320,
    createdBy: "00000000-0000-4000-8000-000000000001",
    createdAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:00:00.000Z",
  };
}

function makeSnapshot(): MetricSnapshot {
  return {
    id: "00000000-0000-4000-8000-000000000888",
    workspaceId: "00000000-0000-4000-8000-000000000011",
    companyId: "00000000-0000-4000-8000-000000000021",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    metrics: {
      visitors: {
        value: 10000,
        unit: "count",
        dataKind: "actual",
      },
    },
    generatedBy: "system",
    createdAt: "2026-12-01T00:00:00.000Z",
  };
}

function makeOverview(): AnalyticsOverview {
  return {
    period: { from: null, to: null },
    metrics: {
      visitors: {
        value: 10000,
        unit: "count",
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        source: "GA4 export",
        dataKind: "actual",
        completeness: "complete",
      },
      cac: {
        value: 42.5,
        unit: "usd",
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        source: "finance sheet",
        dataKind: "estimated",
        completeness: "partial",
      },
    },
    headlineMetrics: {
      cac: {
        key: "cac",
        label: "CAC",
        value: 42.5,
        unit: "usd",
        status: "user_recorded",
        dataKind: "estimated",
        completeness: "partial",
        formula: "spend / new_customers",
        requiredInputs: ["spend", "new_customers"],
        inputsUsed: ["recorded:cac"],
        missingInputs: [],
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        source: "finance sheet",
        limitations: ["User-recorded value (estimated, partial); not system-derived."],
      },
      arr: {
        key: "arr",
        label: "ARR",
        value: 60000,
        unit: "usd_per_year",
        status: "calculated",
        dataKind: "calculated",
        completeness: "complete",
        formula: "mrr * 12",
        requiredInputs: ["mrr (complete)"],
        inputsUsed: ["mrr=5000"],
        missingInputs: [],
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        source: "Derived from recorded complete MRR",
        limitations: [],
      },
      ltv: {
        key: "ltv",
        label: "LTV",
        value: null,
        unit: "usd",
        status: "unavailable",
        dataKind: "unavailable",
        completeness: "unavailable",
        formula: "(revenue_per_customer * gross_margin) / churn_rate",
        requiredInputs: ["revenue_per_customer (> 0)", "gross_margin", "churn_rate (> 0)"],
        inputsUsed: [],
        missingInputs: ["gross_margin", "churn_rate (> 0)"],
        periodStart: null,
        periodEnd: null,
        source: "insufficient_inputs",
        limitations: ["Not calculated without gross_margin and positive churn_rate."],
      },
    },
    projectsByStatus: { active: 1 },
    experimentsByStatus: { running: 1 },
    channels: [
      {
        id: "00000000-0000-4000-8000-000000000801",
        workspaceId: "00000000-0000-4000-8000-000000000011",
        companyId: "00000000-0000-4000-8000-000000000021",
        channel: "search",
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        spend: 1000,
        impressions: 10000,
        clicks: 200,
        conversions: 20,
        revenue: 4000,
        source: "ads export",
        dataKind: "actual",
        createdAt: "2026-12-11T00:00:00.000Z",
        updatedAt: "2026-12-11T00:00:00.000Z",
      },
    ],
    warnings: ["No mrr metric recorded for this period."],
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
          <MemoryRouter initialEntries={["/analytics"]}>
            <Routes>
              <Route path="/onboarding" element={<p>ONBOARDING_SENTINEL</p>} />
              <Route
                path="*"
                element={
                  <AppShell>
                    <AnalyticsPage />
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
  const overview = makeOverview();
  mockOverview.mockResolvedValue(overview);
  mockListProjects.mockResolvedValue([makeProject()]);
  mockListProjectsPaged.mockResolvedValue({
    projects: [makeProject()],
    total: 1,
    limit: 10,
    offset: 0,
  });
  mockListExperiments.mockResolvedValue({
    experiments: [makeExperiment()],
    total: 1,
    limit: 10,
    offset: 0,
  });
  mockListMetrics.mockResolvedValue({ metrics: [], total: 0, limit: 10, offset: 0 });
  mockListSnapshots.mockResolvedValue({
    snapshots: [makeSnapshot()],
    total: 1,
    limit: 10,
    offset: 0,
  });
  mockListChannels.mockResolvedValue({
    channels: overview.channels,
    total: overview.channels.length,
    limit: 10,
    offset: 0,
  });
  mockGetExperimentResults.mockResolvedValue({
    experiment: makeExperiment(),
    variants: [
      {
        id: "00000000-0000-4000-8000-000000000910",
        experimentId: EXPERIMENT_ID,
        name: "control",
        description: "Baseline",
        visitors: 1000,
        conversions: 100,
        createdAt: "2026-12-11T00:00:00.000Z",
        updatedAt: "2026-12-11T00:00:00.000Z",
      },
    ],
    results: [
      {
        id: "00000000-0000-4000-8000-000000000901",
        experimentId: EXPERIMENT_ID,
        controlRate: 0.1,
        variantRate: 0.13,
        absoluteLift: 0.03,
        relativeLift: 0.3,
        pValue: 0.035,
        significant: true,
        sampleSize: 2000,
        method: "two-proportion z-test (normal approximation)",
        createdAt: "2026-12-11T00:00:00.000Z",
      },
    ],
  });
});

afterEach(() => {
  cleanup();
});

describe("marketing analytics dashboard", () => {
  it("renders KPI tiles separating user-recorded, calculated, and unavailable metrics", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { name: "Marketing analytics" })).toBeInTheDocument();
    expect(await screen.findByText("10,000")).toBeInTheDocument();
    expect(screen.getByText(/GA4 export/)).toBeInTheDocument();
    expect(screen.getAllByText(/User-recorded \(actual\)/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Calculated").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\$60,000/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Unavailable").length).toBeGreaterThan(0);
    expect(screen.getByText(/No mrr metric recorded/)).toBeInTheDocument();
    expect(screen.getByText("MRR")).toBeInTheDocument();
    expect(screen.getAllByText("Not recorded").length).toBeGreaterThan(0);
  });

  it("shows channel performance with computed CTR", async () => {
    renderPage();
    expect(await screen.findByText("search")).toBeInTheDocument();
    expect(screen.getByText(/CTR: 2%/)).toBeInTheDocument();
  });

  it("records experiment results through the dialog", async () => {
    mockRecordResults.mockResolvedValue({
      experiment: makeExperiment(),
      result: {
        id: "00000000-0000-4000-8000-000000000901",
        experimentId: EXPERIMENT_ID,
        controlRate: 0.1,
        variantRate: 0.13,
        absoluteLift: 0.03,
        relativeLift: 0.3,
        pValue: 0.035,
        significant: true,
        sampleSize: 2000,
        method: "two-proportion z-test (normal approximation)",
        createdAt: "2026-12-11T00:00:00.000Z",
      },
      variants: [],
    });
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", { name: "Record results for Onboarding checklist test" }),
    );
    fireEvent.change(await screen.findByLabelText(/Control visitors/), {
      target: { value: "1000" },
    });
    fireEvent.change(screen.getByLabelText(/Control conversions/), {
      target: { value: "100" },
    });
    fireEvent.change(screen.getByLabelText(/Variant visitors/), {
      target: { value: "1000" },
    });
    fireEvent.change(screen.getByLabelText(/Variant conversions/), {
      target: { value: "130" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Record results" }));
    await waitFor(() => {
      expect(mockRecordResults).toHaveBeenCalledWith(
        "test-token",
        EXPERIMENT_ID,
        expect.objectContaining({
          control: { visitors: 1000, conversions: 100 },
          variant: { visitors: 1000, conversions: 130 },
        }),
      );
    });
  });

  it("renders factual project metadata without fabricated progress bars and supports editing", async () => {
    const edited = { ...makeProject(), status: "completed" as const, actualOutcome: "140 leads" };
    mockUpdateProject.mockResolvedValue(edited);

    renderPage();
    expect(await screen.findByText("Launch")).toBeInTheDocument();
    expect(screen.getByText("Pipeline")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Progress signal/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Status: active/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View performance for Launch" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Edit project Launch" }));
    fireEvent.change(await screen.findByLabelText(/Actual outcome/), {
      target: { value: "140 leads" },
    });
    fireEvent.change(screen.getByLabelText(/Status/), {
      target: { value: "completed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(mockUpdateProject).toHaveBeenCalledWith(
        "test-token",
        PROJECT_ID,
        expect.objectContaining({
          status: "completed",
          actualOutcome: "140 leads",
        }),
      );
    });
  });

  it("retrieves experiment results history and manages variants", async () => {
    mockUpsertVariants.mockResolvedValue({
      experiment: makeExperiment(),
      variants: [],
    });

    renderPage();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "View results and variants for Onboarding checklist test",
      }),
    );

    expect(await screen.findByText(/Significant \(p < 0.05\)/)).toBeInTheDocument();
    expect(screen.getByText(/Control 10% vs Variant 13%/)).toBeInTheDocument();
    expect(mockGetExperimentResults).toHaveBeenCalledWith("test-token", EXPERIMENT_ID);

    fireEvent.change(screen.getByLabelText(/Variant name/), {
      target: { value: "variant_b" },
    });
    fireEvent.change(screen.getByLabelText(/^Visitors$/), {
      target: { value: "200" },
    });
    fireEvent.change(screen.getByLabelText(/^Conversions$/), {
      target: { value: "30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save variant" }));

    await waitFor(() => {
      expect(mockUpsertVariants).toHaveBeenCalledWith("test-token", EXPERIMENT_ID, {
        variants: [{ name: "variant_b", visitors: 200, conversions: 30 }],
      });
    });
  });

  it("supports project linking from New experiment form and lists snapshots", async () => {
    mockCreateExperiment.mockResolvedValue(makeExperiment());
    renderPage();

    expect(await screen.findByText(/Generated by system/)).toBeInTheDocument();
    expect(screen.getByText("2026-11-01 → 2026-11-30")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "New experiment" }));
    fireEvent.change(await screen.findByLabelText(/Project \(optional\)/), {
      target: { value: PROJECT_ID },
    });
    fireEvent.change(screen.getByLabelText(/Title/), {
      target: { value: "CTA color test" },
    });
    fireEvent.change(screen.getByLabelText(/Hypothesis/), {
      target: { value: "Higher contrast increases clicks" },
    });
    fireEvent.change(screen.getByLabelText(/Primary metric/), {
      target: { value: "click_through_rate" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create experiment" }));

    await waitFor(() => {
      expect(mockCreateExperiment).toHaveBeenCalledWith(
        "test-token",
        expect.objectContaining({
          projectId: PROJECT_ID,
          title: "CTA color test",
        }),
      );
    });
  });

  it("shows recent user-recorded metric provenance and metric contracts", async () => {
    const sampleMetric: MarketingMetric = {
      id: "00000000-0000-4000-8000-000000000950",
      workspaceId: "00000000-0000-4000-8000-000000000011",
      companyId: "00000000-0000-4000-8000-000000000021",
      projectId: PROJECT_ID,
      experimentId: null,
      metricKey: "visitors",
      value: 1200,
      unit: "count",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      source: "GA4",
      sourceReference: null,
      calculationMethod: "sessions",
      dataKind: "manual_entry",
      completeness: "complete",
      recordedBy: null,
      createdAt: "2026-12-11T00:00:00.000Z",
      updatedAt: "2026-12-11T00:00:00.000Z",
    };
    mockListMetrics.mockResolvedValue({
      metrics: [sampleMetric],
      total: 1,
      limit: 10,
      offset: 0,
    });

    renderPage();
    expect(await screen.findByText(/user-recorded \(manual_entry, complete\)/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Metric contracts" }));
    expect(
      await screen.findByRole("heading", { name: "Metric calculation contracts" }),
    ).toBeInTheDocument();
  });

  it("shows useful empty states when nothing is recorded", async () => {
    mockOverview.mockResolvedValue({
      period: { from: null, to: null },
      metrics: {},
      projectsByStatus: {},
      experimentsByStatus: {},
      channels: [],
      warnings: ["No marketing metrics recorded yet."],
    });
    mockListProjects.mockResolvedValue([]);
    mockListProjectsPaged.mockResolvedValue({ projects: [], total: 0, limit: 10, offset: 0 });
    mockListExperiments.mockResolvedValue({ experiments: [], total: 0, limit: 10, offset: 0 });
    mockListSnapshots.mockResolvedValue({ snapshots: [], total: 0, limit: 10, offset: 0 });
    mockListChannels.mockResolvedValue({ channels: [], total: 0, limit: 10, offset: 0 });
    renderPage();
    expect(await screen.findByText("No experiments yet")).toBeInTheDocument();
    expect(screen.getByText("No marketing projects yet")).toBeInTheDocument();
    expect(screen.getByText("No channel performance recorded")).toBeInTheDocument();
    expect(screen.getByText("No snapshots generated yet")).toBeInTheDocument();
  });

  it("hides analytics mutation actions for viewers and supports section pagination", async () => {
    mockGetOnboarding.mockResolvedValue(completedOnboarding({ workspaceRole: "viewer" }));
    mockListProjectsPaged.mockResolvedValue({
      projects: [makeProject()],
      total: 15,
      limit: 10,
      offset: 0,
    });
    renderPage();
    expect(
      await screen.findByRole("button", { name: "View performance for Launch" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New project" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New experiment" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Record metric" })).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Next page (Analytics projects pagination)" }),
    );
    await waitFor(() => {
      expect(mockListProjectsPaged).toHaveBeenCalledWith(
        "test-token",
        expect.objectContaining({ limit: 10, offset: 10 }),
      );
    });
  });
});
