import { randomUUID } from "node:crypto";
import {
  AnalyticsOverviewSchema,
  AnalyticsPaginationSchema,
  BusinessMetricsCalculationInputSchema,
  calculateBusinessIntelligence,
  CreateExperimentInputSchema,
  CreateMetricInputSchema,
  CreateProjectInputSchema,
  deriveOverviewHeadlineMetrics,
  METRIC_CONTRACTS,
  METRIC_UNITS,
  ProjectPerformanceSchema,
  ProjectStatusSchema,
  RecordExperimentResultsInputSchema,
  UpdateProjectInputSchema,
  UpsertChannelPerformanceInputSchema,
  UpsertExperimentVariantsInputSchema,
  type AnalyticsOverview,
  type BusinessMetricsCalculationResult,
  type ChannelPerformance,
  type ExperimentResult,
  type ExperimentVariant,
  type MarketingExperiment,
  type MarketingMetric,
  type MarketingProject,
  type MetricCalculationContract,
  type MetricKey,
  type MetricSnapshot,
  type ProjectPerformance,
  type WorkspaceRole,
} from "@outpost/shared";
import { z } from "zod";
import { WorkflowDomainError } from "../workflows/repository.js";
import type { AnalyticsRepository, AnalyticsTenant } from "./repository.js";

const WRITE_ROLES: WorkspaceRole[] = ["owner", "admin", "member"];

export interface AnalyticsServiceOptions {
  now?: () => Date;
  newId?: () => string;
}

function validationError(error: z.ZodError): WorkflowDomainError {
  return new WorkflowDomainError(
    "VALIDATION_FAILED",
    "Request failed validation.",
    error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
  );
}

function iceScore(impact: number, confidence: number, ease: number): number {
  return Math.round(impact * confidence * ease * 100) / 100;
}

/** Two-proportion z-test (normal approximation), matching the Python evaluator. */
export function twoProportionPValue(n1: number, c1: number, n2: number, c2: number): number | null {
  if (
    !Number.isFinite(n1) ||
    !Number.isFinite(n2) ||
    !Number.isFinite(c1) ||
    !Number.isFinite(c2) ||
    n1 <= 0 ||
    n2 <= 0 ||
    c1 < 0 ||
    c2 < 0 ||
    c1 > n1 ||
    c2 > n2
  ) {
    return null;
  }
  const p1 = c1 / n1;
  const p2 = c2 / n2;
  const pooled = (c1 + c2) / (n1 + n2);
  if (pooled <= 0 || pooled >= 1) return 1;
  const minExpected = Math.min(n1 * pooled, n1 * (1 - pooled), n2 * pooled, n2 * (1 - pooled));
  if (minExpected < 5) return null;
  const variance = pooled * (1 - pooled) * (1 / n1 + 1 / n2);
  if (variance <= 0) return 1;
  const zScore = Math.abs(p1 - p2) / Math.sqrt(variance);
  // erfc(z/sqrt(2)) via erf approximation
  const p = erfc(zScore / Math.SQRT2);
  return Math.round(p * 1e6) / 1e6;
}

function erfc(x: number): number {
  // Abramowitz-Stegun 7.1.26 approximation for erf, |error| <= 1.5e-7.
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly =
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  const erf = 1 - poly * Math.exp(-ax * ax);
  return x < 0 ? 1 + erf : 1 - erf;
}

type LatestMetric = AnalyticsOverview["metrics"][string];

/**
 * Business-level analytics service. Metrics are stored exactly as
 * recorded (value, unit, period, source, method, completeness, data
 * kind) and aggregates only ever summarize recorded values — missing
 * data becomes warnings, never numbers.
 */
export class AnalyticsService {
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(
    private readonly repository: AnalyticsRepository,
    options: AnalyticsServiceOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? randomUUID;
  }

  private async access(userId: string): Promise<AnalyticsTenant> {
    const tenant = await this.repository.resolveTenant(userId);
    if (!tenant) {
      throw new WorkflowDomainError(
        "COMPANY_NOT_FOUND",
        "No company workspace exists for this user yet.",
      );
    }
    return tenant;
  }

  private requireWrite(tenant: AnalyticsTenant): void {
    if (!WRITE_ROLES.includes(tenant.role)) {
      throw new WorkflowDomainError(
        "FORBIDDEN",
        "Your workspace role does not permit this operation.",
      );
    }
  }

  private async findProjectOrThrow(
    tenant: AnalyticsTenant,
    projectId: string,
  ): Promise<MarketingProject> {
    const project = await this.repository.findProject(
      tenant.workspaceId,
      tenant.companyId,
      projectId,
    );
    if (!project) throw new WorkflowDomainError("WORKFLOW_NOT_FOUND", "Project not found.");
    return project;
  }

  private async findExperimentOrThrow(
    tenant: AnalyticsTenant,
    experimentId: string,
  ): Promise<MarketingExperiment> {
    const experiment = await this.repository.findExperiment(
      tenant.workspaceId,
      tenant.companyId,
      experimentId,
    );
    if (!experiment) throw new WorkflowDomainError("WORKFLOW_NOT_FOUND", "Experiment not found.");
    return experiment;
  }

  // -- Projects ---------------------------------------------------------------
  async createProject(userId: string, rawInput: unknown): Promise<MarketingProject> {
    const tenant = await this.access(userId);
    this.requireWrite(tenant);
    const parsed = CreateProjectInputSchema.safeParse(rawInput);
    if (!parsed.success) throw validationError(parsed.error);
    const at = this.now();
    const created = await this.repository.insertProject({
      id: this.newId(),
      workspaceId: tenant.workspaceId,
      companyId: tenant.companyId,
      name: parsed.data.name,
      objective: parsed.data.objective,
      targetAudience: parsed.data.targetAudience ?? null,
      channels: parsed.data.channels,
      startDate: parsed.data.startDate ?? null,
      endDate: parsed.data.endDate ?? null,
      ownerId: parsed.data.ownerId ?? null,
      status: parsed.data.status ?? "planned",
      expectedOutcome: parsed.data.expectedOutcome ?? null,
      actualOutcome: parsed.data.actualOutcome ?? null,
      createdBy: userId,
      createdAt: at.toISOString(),
      updatedAt: at.toISOString(),
    });
    await this.repository.recordAudit?.({
      workspaceId: tenant.workspaceId,
      companyId: tenant.companyId,
      actorUserId: userId,
      action: "project.created",
      metadata: {
        resourceType: "marketing_project",
        resourceId: created.id,
        status: created.status,
      },
    });
    return created;
  }

  async listProjects(userId: string): Promise<MarketingProject[]> {
    const tenant = await this.access(userId);
    return this.repository.listProjects(tenant.workspaceId, tenant.companyId);
  }

  async listProjectsPaged(
    userId: string,
    rawQuery: unknown,
  ): Promise<{ projects: MarketingProject[]; total: number; limit: number; offset: number }> {
    const tenant = await this.access(userId);
    const parsed = ProjectListQuerySchema.safeParse(rawQuery ?? {});
    if (!parsed.success) throw validationError(parsed.error);
    const { limit, offset, status } = parsed.data;
    if (this.repository.listProjectsPaged) {
      const page = await this.repository.listProjectsPaged(
        tenant.workspaceId,
        tenant.companyId,
        limit,
        offset,
        status,
      );
      return { projects: page.items, total: page.total, limit, offset };
    }
    const all = await this.repository.listProjects(tenant.workspaceId, tenant.companyId);
    const filtered = status ? all.filter((project) => project.status === status) : all;
    return {
      projects: filtered.slice(offset, offset + limit),
      total: filtered.length,
      limit,
      offset,
    };
  }

  async getProject(userId: string, projectId: string): Promise<MarketingProject> {
    const tenant = await this.access(userId);
    return this.findProjectOrThrow(tenant, projectId);
  }

  async updateProject(
    userId: string,
    projectId: string,
    rawInput: unknown,
  ): Promise<MarketingProject> {
    const tenant = await this.access(userId);
    this.requireWrite(tenant);
    const parsed = UpdateProjectInputSchema.safeParse(rawInput);
    if (!parsed.success) throw validationError(parsed.error);
    const current = await this.findProjectOrThrow(tenant, projectId);
    const next: MarketingProject = {
      ...current,
      ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
      ...(parsed.data.objective !== undefined ? { objective: parsed.data.objective } : {}),
      ...(parsed.data.targetAudience !== undefined
        ? { targetAudience: parsed.data.targetAudience }
        : {}),
      ...(parsed.data.channels !== undefined ? { channels: parsed.data.channels } : {}),
      ...(parsed.data.startDate !== undefined ? { startDate: parsed.data.startDate } : {}),
      ...(parsed.data.endDate !== undefined ? { endDate: parsed.data.endDate } : {}),
      ...(parsed.data.ownerId !== undefined ? { ownerId: parsed.data.ownerId } : {}),
      ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
      ...(parsed.data.expectedOutcome !== undefined
        ? { expectedOutcome: parsed.data.expectedOutcome }
        : {}),
      ...(parsed.data.actualOutcome !== undefined
        ? { actualOutcome: parsed.data.actualOutcome }
        : {}),
      updatedAt: this.now().toISOString(),
    };
    if (next.startDate && next.endDate && next.endDate < next.startDate) {
      throw new WorkflowDomainError("VALIDATION_FAILED", "endDate must be on or after startDate.", [
        { path: "endDate", message: "endDate must be on or after startDate" },
      ]);
    }
    const updated = await this.repository.updateProject(next);
    await this.repository.recordAudit?.({
      workspaceId: tenant.workspaceId,
      companyId: tenant.companyId,
      actorUserId: userId,
      action: "project.updated",
      metadata: {
        resourceType: "marketing_project",
        resourceId: updated.id,
        status: updated.status,
      },
    });
    return updated;
  }

  async getProjectPerformance(userId: string, projectId: string): Promise<ProjectPerformance> {
    const tenant = await this.access(userId);
    const project = await this.findProjectOrThrow(tenant, projectId);
    const [experiments, metrics, workflowOutcomes] = await Promise.all([
      this.repository.listExperiments(tenant.workspaceId, tenant.companyId, projectId),
      this.repository.listMetrics(tenant.workspaceId, tenant.companyId, {
        projectId,
        limit: 500,
        offset: 0,
      }),
      this.repository.listWorkflowOutcomes
        ? this.repository.listWorkflowOutcomes(tenant.workspaceId, tenant.companyId, 10)
        : Promise.resolve([]),
    ]);
    const warnings: string[] = [];
    if (metrics.length === 0) warnings.push("No metrics recorded for this project yet.");
    return ProjectPerformanceSchema.parse({
      project,
      experiments,
      metrics: latestByKey(metrics),
      workflowOutcomes,
      warnings,
    });
  }

  // -- Experiments --------------------------------------------------------------
  async createExperiment(userId: string, rawInput: unknown): Promise<MarketingExperiment> {
    const tenant = await this.access(userId);
    this.requireWrite(tenant);
    const parsed = CreateExperimentInputSchema.safeParse(rawInput);
    if (!parsed.success) throw validationError(parsed.error);
    const data = parsed.data;
    if (data.projectId) {
      await this.findProjectOrThrow(tenant, data.projectId);
    }
    const at = this.now();
    const experiment: MarketingExperiment = {
      id: this.newId(),
      workspaceId: tenant.workspaceId,
      companyId: tenant.companyId,
      projectId: data.projectId ?? null,
      title: data.title,
      hypothesis: data.hypothesis,
      description: data.description ?? null,
      targetSegment: data.targetSegment ?? null,
      channel: data.channel ?? null,
      primaryMetric: data.primaryMetric,
      secondaryMetrics: data.secondaryMetrics,
      successCriteria: data.successCriteria ?? null,
      status: data.status ?? "planned",
      startDate: data.startDate ?? null,
      endDate: data.endDate ?? null,
      conclusion: null,
      nextAction: null,
      priorityScore:
        data.impact !== undefined && data.confidence !== undefined && data.ease !== undefined
          ? iceScore(data.impact, data.confidence, data.ease)
          : null,
      createdBy: userId,
      createdAt: at.toISOString(),
      updatedAt: at.toISOString(),
    };
    const variants: ExperimentVariant[] = (data.variants ?? []).map((variant) => ({
      id: this.newId(),
      experimentId: experiment.id,
      name: variant.name,
      description: variant.description ?? null,
      visitors: variant.visitors,
      conversions: variant.conversions,
      createdAt: at.toISOString(),
      updatedAt: at.toISOString(),
    }));
    const created = await this.repository.insertExperiment(experiment, variants);
    await this.repository.recordAudit?.({
      workspaceId: tenant.workspaceId,
      companyId: tenant.companyId,
      actorUserId: userId,
      action: "experiment.created",
      metadata: {
        resourceType: "marketing_experiment",
        resourceId: created.id,
        projectId: created.projectId,
        primaryMetric: created.primaryMetric,
        status: created.status,
      },
    });
    return created;
  }

  async listExperiments(userId: string, projectId?: string): Promise<MarketingExperiment[]> {
    const tenant = await this.access(userId);
    return this.repository.listExperiments(tenant.workspaceId, tenant.companyId, projectId);
  }

  async listExperimentsPaged(
    userId: string,
    rawQuery: unknown,
  ): Promise<{ experiments: MarketingExperiment[]; total: number; limit: number; offset: number }> {
    const tenant = await this.access(userId);
    const parsed = ExperimentListQuerySchema.safeParse(rawQuery ?? {});
    if (!parsed.success) throw validationError(parsed.error);
    const { limit, offset, projectId } = parsed.data;
    if (this.repository.listExperimentsPaged) {
      const page = await this.repository.listExperimentsPaged(
        tenant.workspaceId,
        tenant.companyId,
        limit,
        offset,
        projectId,
      );
      return { experiments: page.items, total: page.total, limit, offset };
    }
    const all = await this.repository.listExperiments(
      tenant.workspaceId,
      tenant.companyId,
      projectId,
    );
    return {
      experiments: all.slice(offset, offset + limit),
      total: all.length,
      limit,
      offset,
    };
  }

  async getExperiment(userId: string, experimentId: string): Promise<MarketingExperiment> {
    const tenant = await this.access(userId);
    return this.findExperimentOrThrow(tenant, experimentId);
  }

  async recordExperimentResults(
    userId: string,
    experimentId: string,
    rawInput: unknown,
  ): Promise<{
    experiment: MarketingExperiment;
    result: ExperimentResult;
    variants: ExperimentVariant[];
  }> {
    const tenant = await this.access(userId);
    this.requireWrite(tenant);
    const parsed = RecordExperimentResultsInputSchema.safeParse(rawInput);
    if (!parsed.success) throw validationError(parsed.error);
    const experiment = await this.findExperimentOrThrow(tenant, experimentId);
    const { control, variant } = parsed.data;
    if (control.conversions > control.visitors || variant.conversions > variant.visitors) {
      throw new WorkflowDomainError("VALIDATION_FAILED", "Conversions cannot exceed visitors.", [
        { path: "conversions", message: "conversions must be <= visitors" },
      ]);
    }

    const at = this.now();
    const existing = await this.repository.listVariants(
      tenant.workspaceId,
      tenant.companyId,
      experimentId,
    );
    const byName = new Map(existing.map((v) => [v.name, v]));
    const upserts: ExperimentVariant[] = (["control", "variant"] as const).map((name) => {
      const counts = name === "control" ? control : variant;
      const found = byName.get(name);
      return {
        id: found?.id ?? this.newId(),
        experimentId: experiment.id,
        name,
        description: found?.description ?? null,
        visitors: counts.visitors,
        conversions: counts.conversions,
        createdAt: found?.createdAt ?? at.toISOString(),
        updatedAt: at.toISOString(),
      };
    });
    const variants = await this.repository.upsertVariants(upserts);

    const controlRate =
      control.visitors > 0 ? round4(control.conversions / control.visitors) : null;
    const variantRate =
      variant.visitors > 0 ? round4(variant.conversions / variant.visitors) : null;
    const pValue = twoProportionPValue(
      control.visitors,
      control.conversions,
      variant.visitors,
      variant.conversions,
    );
    const result: ExperimentResult = {
      id: this.newId(),
      experimentId: experiment.id,
      controlRate,
      variantRate,
      absoluteLift:
        controlRate !== null && variantRate !== null ? round4(variantRate - controlRate) : null,
      relativeLift:
        controlRate !== null && controlRate !== 0 && variantRate !== null
          ? round4((variantRate - controlRate) / controlRate)
          : null,
      pValue,
      significant: pValue !== null && pValue < 0.05,
      sampleSize: control.visitors + variant.visitors,
      method: "two-proportion z-test (normal approximation)",
      createdAt: at.toISOString(),
    };
    const savedResult = await this.repository.insertExperimentResult(result);

    let updatedExperiment = experiment;
    if (parsed.data.conclusion !== undefined || parsed.data.nextAction !== undefined) {
      updatedExperiment = await this.repository.updateExperiment({
        ...experiment,
        ...(parsed.data.conclusion !== undefined ? { conclusion: parsed.data.conclusion } : {}),
        ...(parsed.data.nextAction !== undefined ? { nextAction: parsed.data.nextAction } : {}),
        updatedAt: at.toISOString(),
      });
    }
    await this.repository.recordAudit?.({
      workspaceId: tenant.workspaceId,
      companyId: tenant.companyId,
      actorUserId: userId,
      action: "experiment.results_recorded",
      metadata: {
        resourceType: "marketing_experiment",
        resourceId: updatedExperiment.id,
        resultId: savedResult.id,
        sampleSize: savedResult.sampleSize,
        significant: savedResult.significant,
      },
    });
    return { experiment: updatedExperiment, result: savedResult, variants };
  }

  async upsertExperimentVariants(
    userId: string,
    experimentId: string,
    rawInput: unknown,
  ): Promise<{ experiment: MarketingExperiment; variants: ExperimentVariant[] }> {
    const tenant = await this.access(userId);
    this.requireWrite(tenant);
    const parsed = UpsertExperimentVariantsInputSchema.safeParse(rawInput);
    if (!parsed.success) throw validationError(parsed.error);
    const experiment = await this.findExperimentOrThrow(tenant, experimentId);
    const at = this.now();
    const existing = await this.repository.listVariants(
      tenant.workspaceId,
      tenant.companyId,
      experimentId,
    );
    const byName = new Map(existing.map((v) => [v.name.toLowerCase(), v]));
    const upserts: ExperimentVariant[] = parsed.data.variants.map((variant) => {
      const found = byName.get(variant.name.toLowerCase());
      return {
        id: found?.id ?? this.newId(),
        experimentId: experiment.id,
        name: variant.name,
        description: variant.description ?? null,
        visitors: variant.visitors,
        conversions: variant.conversions,
        createdAt: found?.createdAt ?? at.toISOString(),
        updatedAt: at.toISOString(),
      };
    });
    await this.repository.upsertVariants(upserts);
    const variants = await this.repository.listVariants(
      tenant.workspaceId,
      tenant.companyId,
      experimentId,
    );
    await this.repository.recordAudit?.({
      workspaceId: tenant.workspaceId,
      companyId: tenant.companyId,
      actorUserId: userId,
      action: "experiment.variants_updated",
      metadata: {
        resourceType: "marketing_experiment",
        resourceId: experiment.id,
        variantCount: variants.length,
      },
    });
    return { experiment, variants };
  }

  async getExperimentResults(
    userId: string,
    experimentId: string,
  ): Promise<{
    experiment: MarketingExperiment;
    variants: ExperimentVariant[];
    results: ExperimentResult[];
  }> {
    const tenant = await this.access(userId);
    const experiment = await this.findExperimentOrThrow(tenant, experimentId);
    const [variants, results] = await Promise.all([
      this.repository.listVariants(tenant.workspaceId, tenant.companyId, experimentId),
      this.repository.listExperimentResults(tenant.workspaceId, tenant.companyId, experimentId),
    ]);
    return { experiment, variants, results };
  }

  // -- Metrics ------------------------------------------------------------------
  async createMetric(userId: string, rawInput: unknown): Promise<MarketingMetric> {
    const tenant = await this.access(userId);
    this.requireWrite(tenant);
    const parsed = CreateMetricInputSchema.safeParse(rawInput);
    if (!parsed.success) throw validationError(parsed.error);
    const data = parsed.data;
    if (data.projectId) await this.findProjectOrThrow(tenant, data.projectId);
    if (data.experimentId) await this.findExperimentOrThrow(tenant, data.experimentId);
    const at = this.now();
    return this.repository.insertMetric({
      id: this.newId(),
      workspaceId: tenant.workspaceId,
      companyId: tenant.companyId,
      projectId: data.projectId ?? null,
      experimentId: data.experimentId ?? null,
      metricKey: data.metricKey,
      value: data.value,
      unit: data.unit ?? METRIC_UNITS[data.metricKey],
      periodStart: data.periodStart,
      periodEnd: data.periodEnd,
      source: data.source,
      sourceReference: data.sourceReference ?? null,
      calculationMethod: data.calculationMethod,
      dataKind: data.dataKind,
      completeness: data.completeness,
      recordedBy: userId,
      createdAt: at.toISOString(),
      updatedAt: at.toISOString(),
    });
  }

  async listMetrics(userId: string, rawFilter: unknown): Promise<MarketingMetric[]> {
    const tenant = await this.access(userId);
    const parsed = MetricFilterSchema.safeParse(rawFilter ?? {});
    if (!parsed.success) throw validationError(parsed.error);
    return this.repository.listMetrics(tenant.workspaceId, tenant.companyId, parsed.data);
  }

  async listMetricsPaged(
    userId: string,
    rawFilter: unknown,
  ): Promise<{ metrics: MarketingMetric[]; total: number; limit: number; offset: number }> {
    const tenant = await this.access(userId);
    const parsed = MetricFilterSchema.safeParse(rawFilter ?? {});
    if (!parsed.success) throw validationError(parsed.error);
    const { limit, offset } = parsed.data;
    if (this.repository.listMetricsPaged) {
      const page = await this.repository.listMetricsPaged(
        tenant.workspaceId,
        tenant.companyId,
        parsed.data,
      );
      return { metrics: page.items, total: page.total, limit, offset };
    }
    const full = await this.repository.listMetrics(tenant.workspaceId, tenant.companyId, {
      ...parsed.data,
      limit: 500,
      offset: 0,
    });
    return {
      metrics: full.slice(offset, offset + limit),
      total: full.length,
      limit,
      offset,
    };
  }

  async generateSnapshot(
    userId: string,
    range: { from: string; to: string },
  ): Promise<MetricSnapshot> {
    const tenant = await this.access(userId);
    this.requireWrite(tenant);
    const metrics = await this.repository.listMetrics(tenant.workspaceId, tenant.companyId, {
      from: range.from,
      to: range.to,
      limit: 500,
      offset: 0,
    });
    const snapshot = await this.repository.insertSnapshot({
      id: this.newId(),
      workspaceId: tenant.workspaceId,
      companyId: tenant.companyId,
      periodStart: range.from,
      periodEnd: range.to,
      metrics: latestByKey(metrics),
      generatedBy: "system",
      createdAt: this.now().toISOString(),
    });
    await this.repository.recordAudit?.({
      workspaceId: tenant.workspaceId,
      companyId: tenant.companyId,
      actorUserId: userId,
      action: "metric_snapshot.generated",
      metadata: {
        resourceType: "metric_snapshot",
        resourceId: snapshot.id,
        periodStart: snapshot.periodStart,
        periodEnd: snapshot.periodEnd,
      },
    });
    return snapshot;
  }

  async listSnapshots(userId: string): Promise<MetricSnapshot[]> {
    const tenant = await this.access(userId);
    return this.repository.listSnapshots(tenant.workspaceId, tenant.companyId, 20);
  }

  async listSnapshotsPaged(
    userId: string,
    rawQuery: unknown,
  ): Promise<{ snapshots: MetricSnapshot[]; total: number; limit: number; offset: number }> {
    const tenant = await this.access(userId);
    const parsed = AnalyticsPaginationSchema.safeParse(rawQuery ?? {});
    if (!parsed.success) throw validationError(parsed.error);
    const { limit, offset } = parsed.data;
    if (this.repository.listSnapshotsPaged) {
      const page = await this.repository.listSnapshotsPaged(
        tenant.workspaceId,
        tenant.companyId,
        limit,
        offset,
      );
      return { snapshots: page.items, total: page.total, limit, offset };
    }
    const all = await this.repository.listSnapshots(tenant.workspaceId, tenant.companyId, 500);
    return {
      snapshots: all.slice(offset, offset + limit),
      total: all.length,
      limit,
      offset,
    };
  }

  // -- Channels -------------------------------------------------------------------
  async upsertChannelPerformance(userId: string, rawInput: unknown): Promise<ChannelPerformance> {
    const tenant = await this.access(userId);
    this.requireWrite(tenant);
    const parsed = UpsertChannelPerformanceInputSchema.safeParse(rawInput);
    if (!parsed.success) throw validationError(parsed.error);
    const at = this.now();
    return this.repository.upsertChannelPerformance({
      id: this.newId(),
      workspaceId: tenant.workspaceId,
      companyId: tenant.companyId,
      channel: parsed.data.channel,
      periodStart: parsed.data.periodStart,
      periodEnd: parsed.data.periodEnd,
      spend: parsed.data.spend ?? null,
      impressions: parsed.data.impressions ?? null,
      clicks: parsed.data.clicks ?? null,
      conversions: parsed.data.conversions ?? null,
      revenue: parsed.data.revenue ?? null,
      source: parsed.data.source,
      dataKind: parsed.data.dataKind,
      createdAt: at.toISOString(),
      updatedAt: at.toISOString(),
    });
  }

  async listChannelPerformance(
    userId: string,
    from?: string,
    to?: string,
  ): Promise<ChannelPerformance[]> {
    const tenant = await this.access(userId);
    return this.repository.listChannelPerformance(tenant.workspaceId, tenant.companyId, from, to);
  }

  async listChannelPerformancePaged(
    userId: string,
    rawQuery: unknown,
  ): Promise<{ channels: ChannelPerformance[]; total: number; limit: number; offset: number }> {
    const tenant = await this.access(userId);
    const parsed = ChannelListQuerySchema.safeParse(rawQuery ?? {});
    if (!parsed.success) throw validationError(parsed.error);
    const { limit, offset, from, to } = parsed.data;
    if (this.repository.listChannelPerformancePaged) {
      const page = await this.repository.listChannelPerformancePaged(
        tenant.workspaceId,
        tenant.companyId,
        limit,
        offset,
        from,
        to,
      );
      return { channels: page.items, total: page.total, limit, offset };
    }
    const all = await this.repository.listChannelPerformance(
      tenant.workspaceId,
      tenant.companyId,
      from,
      to,
    );
    return {
      channels: all.slice(offset, offset + limit),
      total: all.length,
      limit,
      offset,
    };
  }

  // -- Overview ---------------------------------------------------------------------
  async getOverview(
    userId: string,
    range: { from?: string | undefined; to?: string | undefined } = {},
  ): Promise<AnalyticsOverview> {
    const tenant = await this.access(userId);
    const [metrics, projects, experiments, channels] = await Promise.all([
      this.repository.listMetrics(tenant.workspaceId, tenant.companyId, {
        from: range.from,
        to: range.to,
        limit: 500,
        offset: 0,
      }),
      this.repository.listProjects(tenant.workspaceId, tenant.companyId),
      this.repository.listExperiments(tenant.workspaceId, tenant.companyId),
      this.repository.listChannelPerformance(
        tenant.workspaceId,
        tenant.companyId,
        range.from,
        range.to,
      ),
    ]);
    const derived = deriveOverviewHeadlineMetrics({ metrics, channels });
    const warnings: string[] = [];
    if (metrics.length === 0) {
      warnings.push(
        "No marketing metrics recorded yet — overview metrics are empty, not zero-valued estimates.",
      );
    }
    const present = new Set(metrics.map((m) => m.metricKey));
    for (const core of ["visitors", "leads", "cac", "mrr"] as const) {
      if (!present.has(core)) warnings.push(`No ${core} metric recorded for this period.`);
    }
    for (const derivedWarning of derived.warnings) {
      if (!warnings.includes(derivedWarning)) warnings.push(derivedWarning);
    }
    return AnalyticsOverviewSchema.parse({
      period: { from: range.from ?? null, to: range.to ?? null },
      metrics: latestByKey(metrics),
      headlineMetrics: derived.headlineMetrics,
      projectsByStatus: countByStatus(projects.map((p) => p.status)),
      experimentsByStatus: countByStatus(experiments.map((e) => e.status)),
      channels,
      warnings,
    });
  }

  async calculateMetrics(
    userId: string,
    rawInput: unknown,
  ): Promise<BusinessMetricsCalculationResult> {
    await this.access(userId);
    const parsed = BusinessMetricsCalculationInputSchema.safeParse(rawInput);
    if (!parsed.success) throw validationError(parsed.error);
    return calculateBusinessIntelligence(parsed.data);
  }

  getContracts(): { contracts: Record<MetricKey, MetricCalculationContract> } {
    return { contracts: METRIC_CONTRACTS };
  }
}

const ProjectListQuerySchema = AnalyticsPaginationSchema.extend({
  status: ProjectStatusSchema.optional(),
});

const ExperimentListQuerySchema = AnalyticsPaginationSchema.extend({
  projectId: z.uuid().optional(),
});

const ChannelListQuerySchema = AnalyticsPaginationSchema.extend({
  from: z.string().optional(),
  to: z.string().optional(),
});

const MetricFilterSchema = z.object({
  projectId: z.uuid().optional(),
  experimentId: z.uuid().optional(),
  metricKey: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function countByStatus(statuses: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const status of statuses) counts[status] = (counts[status] ?? 0) + 1;
  return counts;
}

function latestByKey(metrics: MarketingMetric[]): Record<string, LatestMetric> {
  const sorted = [...metrics].sort(
    (a, b) => b.periodEnd.localeCompare(a.periodEnd) || b.createdAt.localeCompare(a.createdAt),
  );
  const out: Record<string, LatestMetric> = {};
  for (const metric of sorted) {
    if (out[metric.metricKey]) continue;
    out[metric.metricKey] = {
      value: metric.value,
      unit: metric.unit,
      periodStart: metric.periodStart,
      periodEnd: metric.periodEnd,
      source: metric.source,
      dataKind: metric.dataKind,
      completeness: metric.completeness,
    };
  }
  return out;
}

export type { MetricKey };
