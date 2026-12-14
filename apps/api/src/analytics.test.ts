import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseApiEnv } from "@outpost/config";
import {
  calculateBusinessIntelligence,
  CreateExperimentInputSchema,
  RecordExperimentResultsInputSchema,
  type MarketingProject,
} from "@outpost/shared";
import { describe, expect, it } from "vitest";
import { AnalyticsService, twoProportionPValue } from "./analytics/service.js";
import type { AnalyticsTenant } from "./analytics/repository.js";
import { createApp } from "./app.js";
import type { AuthVerifier } from "./onboarding/auth.js";
import { OnboardingDomainError } from "./onboarding/errors.js";
import { CO_A, InMemoryAnalyticsRepository, USER_B, WS_A } from "./testing/fakes.js";

const MEMBER = "00000000-0000-4000-8000-000000000005";
const VIEWER = "00000000-0000-4000-8000-000000000006";

class TestAnalyticsRepository extends InMemoryAnalyticsRepository {
  override resolveTenant(userId: string): Promise<AnalyticsTenant | null> {
    if (userId === MEMBER) {
      return Promise.resolve({ workspaceId: WS_A, companyId: CO_A, role: "member" });
    }
    if (userId === VIEWER) {
      return Promise.resolve({ workspaceId: WS_A, companyId: CO_A, role: "viewer" });
    }
    return super.resolveTenant(userId);
  }
}

function makeService() {
  const repository = new TestAnalyticsRepository();
  let seq = 600;
  const service = new AnalyticsService(repository, {
    now: () => new Date(Date.UTC(2026, 11, 11)),
    newId: () => `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`,
  });
  return { service, repository };
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code });
}

describe("AnalyticsService projects", () => {
  it("creates and reads projects with tenant isolation", async () => {
    const { service } = makeService();
    const project = await service.createProject(MEMBER, {
      name: "Launch",
      objective: "Pipeline",
      channels: ["search"],
      startDate: "2026-12-01",
      endDate: "2026-12-31",
    });
    expect(project.status).toBe("planned");
    expect((await service.getProject(MEMBER, project.id)).name).toBe("Launch");
    await expectCode(service.getProject(USER_B, project.id), "WORKFLOW_NOT_FOUND");
    await expectCode(
      service.createProject(MEMBER, {
        name: "Bad",
        objective: "x",
        startDate: "2026-12-31",
        endDate: "2026-12-01",
      }),
      "VALIDATION_FAILED",
    );
    await expectCode(service.createProject(VIEWER, { name: "Nope", objective: "x" }), "FORBIDDEN");
  });
});

describe("AnalyticsService experiments", () => {
  it("computes ICE priority and records results with lift and significance", async () => {
    const { service } = makeService();
    const experiment = await service.createExperiment(MEMBER, {
      title: "Onboarding checklist",
      hypothesis: "Checklist increases activation",
      primaryMetric: "activation_rate",
      channel: "linkedin",
      impact: 8,
      confidence: 8,
      ease: 5,
    });
    expect(experiment.priorityScore).toBe(320);

    const recorded = await service.recordExperimentResults(MEMBER, experiment.id, {
      control: { visitors: 1000, conversions: 100 },
      variant: { visitors: 1000, conversions: 130 },
      conclusion: "Ship it",
      nextAction: "Roll out to all",
    });
    expect(recorded.result.controlRate).toBe(0.1);
    expect(recorded.result.variantRate).toBe(0.13);
    expect(recorded.result.relativeLift).toBe(0.3);
    expect(recorded.result.pValue).not.toBeNull();
    expect(recorded.result.significant).toBe((recorded.result.pValue ?? 1) < 0.05);
    expect(recorded.experiment.conclusion).toBe("Ship it");
    expect(recorded.variants.map((v) => v.name).sort()).toEqual(["control", "variant"]);

    const fetched = await service.getExperimentResults(MEMBER, experiment.id);
    expect(fetched.results).toHaveLength(1);
  });

  it("matches the Python z-test value and omits p-value on unsupported tiny samples", () => {
    const p = twoProportionPValue(1000, 100, 1000, 130);
    expect(p).not.toBeNull();
    expect(p ?? 1).toBeGreaterThan(0.03);
    expect(p ?? 1).toBeLessThan(0.045);

    expect(twoProportionPValue(5, 0, 5, 5)).toBeNull();
    expect(twoProportionPValue(0, 0, 100, 10)).toBeNull();
  });

  it("rejects impossible counts and foreign experiments", async () => {
    const { service } = makeService();
    const experiment = await service.createExperiment(MEMBER, {
      title: "T",
      hypothesis: "H",
      primaryMetric: "signup_rate",
    });
    await expectCode(
      service.recordExperimentResults(MEMBER, experiment.id, {
        control: { visitors: 10, conversions: 11 },
        variant: { visitors: 10, conversions: 1 },
      }),
      "VALIDATION_FAILED",
    );
    await expectCode(service.getExperimentResults(USER_B, experiment.id), "WORKFLOW_NOT_FOUND");
  });
});

describe("AnalyticsService metrics and overview", () => {
  it("stores provenance and surfaces only recorded metrics", async () => {
    const { service } = makeService();
    const project = await service.createProject(MEMBER, { name: "P", objective: "Growth" });
    await service.createMetric(MEMBER, {
      projectId: project.id,
      metricKey: "visitors",
      value: 10000,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      source: "GA4 export",
      calculationMethod: "sessions count",
      dataKind: "actual",
    });
    await service.createMetric(MEMBER, {
      projectId: project.id,
      metricKey: "cac",
      value: 42.5,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      source: "finance sheet",
      calculationMethod: "spend / new customers",
      dataKind: "estimated",
      completeness: "partial",
    });

    const overview = await service.getOverview(MEMBER, {});
    expect(overview.metrics.visitors?.value).toBe(10000);
    expect(overview.metrics.cac?.dataKind).toBe("estimated");
    expect(overview.metrics.mrr).toBeUndefined();
    expect(overview.warnings.some((w) => w.includes("mrr"))).toBe(true);

    const performance = await service.getProjectPerformance(MEMBER, project.id);
    expect(Object.keys(performance.metrics).sort()).toEqual(["cac", "visitors"]);
  });

  it("rejects unit mismatches and bad periods", async () => {
    const { service } = makeService();
    await expectCode(
      service.createMetric(MEMBER, {
        metricKey: "visitors",
        value: 10,
        unit: "usd",
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        source: "x",
        calculationMethod: "y",
        dataKind: "actual",
      }),
      "VALIDATION_FAILED",
    );
    await expectCode(
      service.createMetric(MEMBER, {
        metricKey: "leads",
        value: 10,
        periodStart: "2026-11-30",
        periodEnd: "2026-11-01",
        source: "x",
        calculationMethod: "y",
        dataKind: "manual_entry",
      }),
      "VALIDATION_FAILED",
    );
  });

  it("generates snapshots from latest values in range", async () => {
    const { service } = makeService();
    await service.createMetric(MEMBER, {
      metricKey: "mrr",
      value: 1000,
      periodStart: "2026-10-01",
      periodEnd: "2026-10-31",
      source: "billing",
      calculationMethod: "sum subscriptions",
      dataKind: "actual",
    });
    await service.createMetric(MEMBER, {
      metricKey: "mrr",
      value: 1500,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      source: "billing",
      calculationMethod: "sum subscriptions",
      dataKind: "actual",
    });
    const snapshot = await service.generateSnapshot(MEMBER, {
      from: "2026-11-01",
      to: "2026-11-30",
    });
    const metrics = snapshot.metrics as { mrr?: { value: number } };
    expect(metrics.mrr?.value).toBe(1500);
  });

  it("upserts channel performance per period", async () => {
    const { service } = makeService();
    const first = await service.upsertChannelPerformance(MEMBER, {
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
    });
    const second = await service.upsertChannelPerformance(MEMBER, {
      channel: "search",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      spend: 1200,
      source: "ads export",
      dataKind: "actual",
    });
    expect(second.id).toBe(first.id);
    expect(second.spend).toBe(1200);
    expect(await service.listChannelPerformance(MEMBER)).toHaveLength(1);
  });
});

describe("analytics HTTP routes", () => {
  it("runs the project -> experiment -> results -> overview flow with auth boundaries", async () => {
    const { service } = makeService();
    const auth: AuthVerifier = {
      verifyAccessToken: (token: string) =>
        token === "token-member"
          ? Promise.resolve({ userId: MEMBER, email: null })
          : token === "token-outsider"
            ? Promise.resolve({ userId: USER_B, email: null })
            : Promise.reject(new OnboardingDomainError("UNAUTHORIZED", "Invalid token.")),
    };
    const app = createApp({
      env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }),
      analytics: { service, auth },
    });
    const headers = { authorization: "Bearer token-member", "content-type": "application/json" };

    expect((await app.request("/api/v1/analytics/overview")).status).toBe(401);

    const projectRes = await app.request("/api/v1/analytics/projects", {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "Launch", objective: "Pipeline" }),
    });
    expect(projectRes.status).toBe(201);
    const project = (await projectRes.json()) as MarketingProject;

    const experimentRes = await app.request("/api/v1/analytics/experiments", {
      method: "POST",
      headers,
      body: JSON.stringify({
        projectId: project.id,
        title: "Checklist test",
        hypothesis: "Checklist lifts activation",
        primaryMetric: "activation_rate",
      }),
    });
    expect(experimentRes.status).toBe(201);
    const experiment = (await experimentRes.json()) as { id: string };

    const resultsRes = await app.request(`/api/v1/analytics/experiments/${experiment.id}/results`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        control: { visitors: 500, conversions: 50 },
        variant: { visitors: 500, conversions: 65 },
      }),
    });
    expect(resultsRes.status).toBe(200);
    const recorded = (await resultsRes.json()) as { result: { variantRate: number } };
    expect(recorded.result.variantRate).toBe(0.13);

    const overviewRes = await app.request("/api/v1/analytics/overview", {
      headers: { authorization: "Bearer token-member" },
    });
    expect(overviewRes.status).toBe(200);

    const variantsRes = await app.request(
      `/api/v1/analytics/experiments/${experiment.id}/variants`,
      {
        method: "PUT",
        headers,
        body: JSON.stringify({
          variants: [{ name: "variant_c", visitors: 150, conversions: 24 }],
        }),
      },
    );
    expect(variantsRes.status).toBe(200);

    const contractsRes = await app.request("/api/v1/analytics/contracts", {
      headers: { authorization: "Bearer token-member" },
    });
    expect(contractsRes.status).toBe(200);

    const calcRes = await app.request("/api/v1/analytics/calculate", {
      method: "POST",
      headers,
      body: JSON.stringify({
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        completeness: "complete",
        spend: 4000,
        newCustomers: 100,
      }),
    });
    expect(calcRes.status).toBe(200);
    const calcPayload = (await calcRes.json()) as {
      metrics: { cac?: { value: number | null } };
    };
    expect(calcPayload.metrics.cac?.value).toBe(40);

    const foreign = await app.request(`/api/v1/analytics/projects/${project.id}`, {
      headers: { authorization: "Bearer token-outsider" },
    });
    expect(foreign.status).toBe(404);
  });

  it("returns 503 when unconfigured", async () => {
    const bare = createApp({ env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }) });
    const res = await bare.request("/api/v1/analytics/overview", {
      headers: { authorization: "Bearer token-member" },
    });
    expect(res.status).toBe(503);
  });
});

interface SharedValidationFixtures {
  ice_valid: {
    label: string;
    impact: number;
    confidence: number;
    ease: number;
    expected_ice: number;
  }[];
  ice_invalid: { label: string; [key: string]: unknown }[];
  experiment_arms_valid: {
    label: string;
    control: { visitors: number; conversions: number };
    variant: { visitors: number; conversions: number };
    expected_significant: boolean;
    expected_significance_supported: boolean;
  }[];
  experiment_arms_invalid: {
    label: string;
    control: { visitors: number; conversions: number };
    variant: { visitors: number; conversions: number };
  }[];
  business_intelligence_cases: {
    label: string;
    input: Record<string, unknown>;
    expected: Record<string, number | null>;
  }[];
}

const sharedFixtures = JSON.parse(
  readFileSync(
    resolve(process.cwd(), "../../packages/shared/fixtures/analytics-validation-fixtures.json"),
    "utf8",
  ),
) as SharedValidationFixtures;

describe("shared TypeScript and Python validation fixtures parity", () => {
  it.each(sharedFixtures.ice_valid)(
    "accepts valid ICE fixture $label with identical score",
    async (row) => {
      const parsed = CreateExperimentInputSchema.safeParse({
        title: `Hypothesis ${row.label}`,
        hypothesis: "Expected improvement",
        primaryMetric: "conversion_rate",
        impact: row.impact,
        confidence: row.confidence,
        ease: row.ease,
      });
      expect(parsed.success).toBe(true);
      const { service } = makeService();
      const created = await service.createExperiment(MEMBER, {
        title: `Hypothesis ${row.label}`,
        hypothesis: "Expected improvement",
        primaryMetric: "conversion_rate",
        impact: row.impact,
        confidence: row.confidence,
        ease: row.ease,
      });
      expect(created.priorityScore).toBe(row.expected_ice);
    },
  );

  it.each(sharedFixtures.ice_invalid)("rejects invalid ICE fixture $label", (row) => {
    const parsed = CreateExperimentInputSchema.safeParse({
      title: `Hypothesis ${row.label}`,
      hypothesis: "Expected improvement",
      primaryMetric: "conversion_rate",
      impact: row.impact,
      confidence: row.confidence,
      ease: row.ease,
    });
    expect(parsed.success).toBe(false);
  });

  it.each(sharedFixtures.experiment_arms_valid)(
    "matches Python significance expectations for valid arm fixture $label",
    async (row) => {
      expect(RecordExperimentResultsInputSchema.safeParse(row).success).toBe(true);
      const { service } = makeService();
      const exp = await service.createExperiment(MEMBER, {
        title: `Exp ${row.label}`,
        hypothesis: "H",
        primaryMetric: "conversion_rate",
      });
      const recorded = await service.recordExperimentResults(MEMBER, exp.id, {
        control: row.control,
        variant: row.variant,
      });
      expect(recorded.result.significant).toBe(row.expected_significant);
      expect(recorded.result.pValue !== null).toBe(row.expected_significance_supported);
    },
  );

  it.each(sharedFixtures.experiment_arms_invalid)("rejects invalid arm fixture $label", (row) => {
    expect(RecordExperimentResultsInputSchema.safeParse(row).success).toBe(false);
  });

  it.each(sharedFixtures.business_intelligence_cases)(
    "matches Python outputs on business intelligence fixture $label",
    async (row) => {
      const { service } = makeService();
      const computed = await service.calculateMetrics(MEMBER, row.input);
      for (const [metricKey, expectedValue] of Object.entries(row.expected)) {
        const entry = computed.metrics[metricKey];
        expect(entry?.value ?? null).toBe(expectedValue);
        if (expectedValue === null) {
          expect(entry?.status).toBe("unavailable");
        }
      }
    },
  );

  it("excludes partial cohorts and incompatible periods from overview calculations", async () => {
    const { service } = makeService();
    await service.createMetric(MEMBER, {
      metricKey: "visitors",
      value: 1000,
      periodStart: "2026-10-01",
      periodEnd: "2026-10-31",
      source: "GA4",
      calculationMethod: "sessions",
      dataKind: "actual",
      completeness: "complete",
    });
    await service.createMetric(MEMBER, {
      metricKey: "leads",
      value: 100,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      source: "CRM",
      calculationMethod: "leads",
      dataKind: "actual",
      completeness: "complete",
    });
    await service.createMetric(MEMBER, {
      metricKey: "mrr",
      value: 5000,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      source: "billing",
      calculationMethod: "sum",
      dataKind: "actual",
      completeness: "partial",
    });

    const overview = await service.getOverview(MEMBER, {});
    expect(overview.headlineMetrics?.conversion?.status).toBe("unavailable");
    expect(overview.headlineMetrics?.arr?.status).toBe("unavailable");
    expect(overview.warnings.some((w) => w.includes("Incompatible periods"))).toBe(true);
    expect(overview.warnings.some((w) => w.includes("Partial completeness"))).toBe(true);
  });

  it("derives ARR from complete MRR and supports variant upsert, calculate, and project edit", async () => {
    const { service } = makeService();
    const project = await service.createProject(MEMBER, {
      name: "Launch",
      objective: "Pipeline",
    });
    const edited = await service.updateProject(MEMBER, project.id, {
      status: "completed",
      actualOutcome: "120 leads",
    });
    expect(edited.status).toBe("completed");
    expect(edited.actualOutcome).toBe("120 leads");

    await service.createMetric(MEMBER, {
      metricKey: "mrr",
      value: 5000,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      source: "billing",
      calculationMethod: "stripe sum",
      dataKind: "actual",
      completeness: "complete",
    });
    const overview = await service.getOverview(MEMBER, {});
    expect(overview.headlineMetrics?.mrr?.status).toBe("user_recorded");
    expect(overview.headlineMetrics?.arr?.status).toBe("calculated");
    expect(overview.headlineMetrics?.arr?.value).toBe(60000);
    expect(overview.headlineMetrics?.ltv?.status).toBe("unavailable");

    const exp = await service.createExperiment(MEMBER, {
      title: "Pricing test",
      hypothesis: "Test tier clarity",
      primaryMetric: "signup_rate",
      projectId: project.id,
    });
    const updatedVariants = await service.upsertExperimentVariants(MEMBER, exp.id, {
      variants: [
        { name: "control", description: "Original", visitors: 100, conversions: 10 },
        { name: "variant_b", description: "New copy", visitors: 100, conversions: 18 },
      ],
    });
    expect(updatedVariants.variants).toHaveLength(2);
    const directCalc = calculateBusinessIntelligence({
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      completeness: "complete",
      source: "test",
      stageCountsAreExclusive: false,
      spend: 1000,
      newCustomers: 20,
    });
    expect(directCalc.metrics.cac?.value).toBe(50);
    expect(directCalc.metrics.ltv?.value).toBeNull();
    expect(service.getContracts().contracts.ltv.calculationCategory).toBe(
      "calculated_when_inputs_present",
    );
  });

  it("paginates analytics lists, includes company workflowOutcomes on project performance, and enforces viewer blocks on HTTP", async () => {
    const { service, repository } = makeService();
    repository.outcomes.push({
      companyId: "00000000-0000-4000-8000-000000000021",
      outcome: {
        id: "00000000-0000-4000-8000-000000000951",
        workflowRunId: null,
        workflowTaskId: null,
        outcomeType: "content_brief",
        summary: "Generated launch messaging recommendations.",
        metrics: { leadsGoal: 50 },
        createdAt: "2026-12-11T00:00:00.000Z",
      },
    });
    const auth: AuthVerifier = {
      verifyAccessToken: (token: string) =>
        token === "token-member"
          ? Promise.resolve({ userId: MEMBER, email: null })
          : token === "token-viewer"
            ? Promise.resolve({ userId: VIEWER, email: null })
            : Promise.reject(new OnboardingDomainError("UNAUTHORIZED", "Invalid token.")),
    };
    const app = createApp({
      env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }),
      analytics: { service, auth },
    });
    const memberHeaders = {
      authorization: "Bearer token-member",
      "content-type": "application/json",
    };

    const createdProjects: MarketingProject[] = [];
    for (const idx of [1, 2, 3]) {
      const res = await app.request("/api/v1/analytics/projects", {
        method: "POST",
        headers: memberHeaders,
        body: JSON.stringify({ name: `Project ${String(idx)}`, objective: "Growth" }),
      });
      expect(res.status).toBe(201);
      createdProjects.push((await res.json()) as MarketingProject);
    }

    const pageRes = await app.request("/api/v1/analytics/projects?limit=2&offset=1", {
      headers: { authorization: "Bearer token-viewer" },
    });
    expect(pageRes.status).toBe(200);
    const page = (await pageRes.json()) as {
      projects: MarketingProject[];
      total: number;
      limit: number;
      offset: number;
    };
    expect(page.total).toBe(3);
    expect(page.limit).toBe(2);
    expect(page.offset).toBe(1);
    expect(page.projects).toHaveLength(2);

    const targetProject = createdProjects[0];
    if (!targetProject) throw new Error("expected project");
    const perfRes = await app.request(
      `/api/v1/analytics/projects/${targetProject.id}/performance`,
      {
        headers: { authorization: "Bearer token-viewer" },
      },
    );
    expect(perfRes.status).toBe(200);
    const perf = (await perfRes.json()) as {
      workflowOutcomes?: { summary: string }[];
    };
    expect(perf.workflowOutcomes?.[0]?.summary).toBe("Generated launch messaging recommendations.");

    const viewerCreate = await app.request("/api/v1/analytics/projects", {
      method: "POST",
      headers: { authorization: "Bearer token-viewer", "content-type": "application/json" },
      body: JSON.stringify({ name: "Blocked", objective: "Nope" }),
    });
    expect(viewerCreate.status).toBe(403);
  });

  it("reaches item 51+ across analytics and projects lists without cross-company leaks and logs audits", async () => {
    const { service, repository } = makeService();

    for (let i = 1; i <= 55; i += 1) {
      await service.createProject(MEMBER, { name: `A Project ${String(i)}`, objective: "Growth" });
      await service.createExperiment(MEMBER, {
        title: `A Exp ${String(i)}`,
        hypothesis: "H",
        primaryMetric: "leads",
      });
      await service.createMetric(MEMBER, {
        metricKey: "visitors",
        value: i * 10,
        unit: "count",
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        source: "analytics",
        calculationMethod: "sum",
        dataKind: "actual",
      });
      await service.generateSnapshot(MEMBER, { from: "2026-11-01", to: "2026-11-30" });
      await service.upsertChannelPerformance(MEMBER, {
        channel: `ch-${String(i)}`,
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        spend: 100,
        source: "ads",
        dataKind: "actual",
      });
    }

    // Company B records must never bleed into Company A pagination.
    await service.createProject(USER_B, { name: "B Secret Project", objective: "Other" });
    await service.createExperiment(USER_B, {
      title: "B Secret Exp",
      hypothesis: "H",
      primaryMetric: "leads",
    });

    const p3 = await service.listProjectsPaged(MEMBER, { limit: 20, offset: 40 });
    expect(p3.total).toBe(55);
    expect(p3.projects).toHaveLength(15);
    expect(p3.projects.every((p) => p.companyId === CO_A)).toBe(true);

    const e3 = await service.listExperimentsPaged(MEMBER, { limit: 20, offset: 40 });
    expect(e3.total).toBe(55);
    expect(e3.experiments).toHaveLength(15);
    expect(e3.experiments.every((e) => e.companyId === CO_A)).toBe(true);

    const m3 = await service.listMetricsPaged(MEMBER, { limit: 20, offset: 40 });
    expect(m3.total).toBe(55);
    expect(m3.metrics).toHaveLength(15);
    expect(m3.metrics.every((m) => m.companyId === CO_A)).toBe(true);

    const s3 = await service.listSnapshotsPaged(MEMBER, { limit: 20, offset: 40 });
    expect(s3.total).toBe(55);
    expect(s3.snapshots).toHaveLength(15);
    expect(s3.snapshots.every((s) => s.companyId === CO_A)).toBe(true);

    const c3 = await service.listChannelPerformancePaged(MEMBER, { limit: 20, offset: 40 });
    expect(c3.total).toBe(55);
    expect(c3.channels).toHaveLength(15);
    expect(c3.channels.every((c) => c.companyId === CO_A)).toBe(true);

    expect(repository.audits.some((a) => a.action === "project.created")).toBe(true);
    expect(repository.audits.some((a) => a.action === "experiment.created")).toBe(true);
    expect(repository.audits.some((a) => a.action === "metric_snapshot.generated")).toBe(true);
  });
});
