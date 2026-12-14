import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ChannelPerformanceSchema,
  ExperimentResultSchema,
  ExperimentVariantSchema,
  MarketingExperimentSchema,
  MarketingMetricSchema,
  MarketingProjectSchema,
  MetricSnapshotSchema,
  WorkflowOutcomeSchema,
  type ChannelPerformance,
  type ExperimentResult,
  type ExperimentVariant,
  type MarketingExperiment,
  type MarketingMetric,
  type MarketingProject,
  type MetricSnapshot,
  type ProjectStatus,
  type WorkflowOutcome,
  type WorkspaceRole,
} from "@outpost/shared";
import { normalizeTimestamp } from "../timestamps.js";
import type {
  AnalyticsAuditRecord,
  AnalyticsPageResult,
  AnalyticsRepository,
  AnalyticsTenant,
  MetricListFilter,
} from "./repository.js";

type Row = Record<string, unknown>;

function toProject(r: Row): MarketingProject {
  return MarketingProjectSchema.parse({
    id: r.id,
    workspaceId: r.workspace_id,
    companyId: r.company_id,
    name: r.name,
    objective: r.objective,
    targetAudience: r.target_audience,
    channels: r.channels ?? [],
    startDate: r.start_date,
    endDate: r.end_date,
    ownerId: r.owner_id,
    status: r.status,
    expectedOutcome: r.expected_outcome,
    actualOutcome: r.actual_outcome,
    createdBy: r.created_by,
    createdAt: normalizeTimestamp(r.created_at),
    updatedAt: normalizeTimestamp(r.updated_at),
  });
}
function projectColumns(p: MarketingProject): Record<string, unknown> {
  return {
    id: p.id,
    workspace_id: p.workspaceId,
    company_id: p.companyId,
    name: p.name,
    objective: p.objective,
    target_audience: p.targetAudience,
    channels: p.channels,
    start_date: p.startDate,
    end_date: p.endDate,
    owner_id: p.ownerId,
    status: p.status,
    expected_outcome: p.expectedOutcome,
    actual_outcome: p.actualOutcome,
    created_by: p.createdBy,
    created_at: p.createdAt,
    updated_at: p.updatedAt,
  };
}
function toExperiment(r: Row): MarketingExperiment {
  return MarketingExperimentSchema.parse({
    id: r.id,
    workspaceId: r.workspace_id,
    companyId: r.company_id,
    projectId: r.project_id,
    title: r.title,
    hypothesis: r.hypothesis,
    description: r.description,
    targetSegment: r.target_segment,
    channel: r.channel,
    primaryMetric: r.primary_metric,
    secondaryMetrics: r.secondary_metrics ?? [],
    successCriteria: r.success_criteria,
    status: r.status,
    startDate: r.start_date,
    endDate: r.end_date,
    conclusion: r.conclusion,
    nextAction: r.next_action,
    priorityScore: r.priority_score === null ? null : Number(r.priority_score),
    createdBy: r.created_by,
    createdAt: normalizeTimestamp(r.created_at),
    updatedAt: normalizeTimestamp(r.updated_at),
  });
}
function experimentColumns(e: MarketingExperiment): Record<string, unknown> {
  return {
    id: e.id,
    workspace_id: e.workspaceId,
    company_id: e.companyId,
    project_id: e.projectId,
    title: e.title,
    hypothesis: e.hypothesis,
    description: e.description,
    target_segment: e.targetSegment,
    channel: e.channel,
    primary_metric: e.primaryMetric,
    secondary_metrics: e.secondaryMetrics,
    success_criteria: e.successCriteria,
    status: e.status,
    start_date: e.startDate,
    end_date: e.endDate,
    conclusion: e.conclusion,
    next_action: e.nextAction,
    priority_score: e.priorityScore,
    created_by: e.createdBy,
    created_at: e.createdAt,
    updated_at: e.updatedAt,
  };
}
function toVariant(r: Row): ExperimentVariant {
  return ExperimentVariantSchema.parse({
    id: r.id,
    experimentId: r.experiment_id,
    name: r.name,
    description: r.description,
    visitors: r.visitors,
    conversions: r.conversions,
    createdAt: normalizeTimestamp(r.created_at),
    updatedAt: normalizeTimestamp(r.updated_at),
  });
}
function variantColumns(v: ExperimentVariant, e: MarketingExperiment): Record<string, unknown> {
  return {
    id: v.id,
    experiment_id: v.experimentId,
    workspace_id: e.workspaceId,
    company_id: e.companyId,
    name: v.name,
    description: v.description,
    visitors: v.visitors,
    conversions: v.conversions,
    created_at: v.createdAt,
    updated_at: v.updatedAt,
  };
}
function toResult(r: Row): ExperimentResult {
  const num = (key: string) => (r[key] === null ? null : Number(r[key]));
  return ExperimentResultSchema.parse({
    id: r.id,
    experimentId: r.experiment_id,
    controlRate: num("control_rate"),
    variantRate: num("variant_rate"),
    absoluteLift: num("absolute_lift"),
    relativeLift: num("relative_lift"),
    pValue: num("p_value"),
    significant: r.significant,
    sampleSize: r.sample_size,
    method: r.method,
    createdAt: normalizeTimestamp(r.created_at),
  });
}
function toMetric(r: Row): MarketingMetric {
  return MarketingMetricSchema.parse({
    id: r.id,
    workspaceId: r.workspace_id,
    companyId: r.company_id,
    projectId: r.project_id,
    experimentId: r.experiment_id,
    metricKey: r.metric_key,
    value: Number(r.value),
    unit: r.unit,
    periodStart: r.period_start,
    periodEnd: r.period_end,
    source: r.source,
    sourceReference: r.source_reference,
    calculationMethod: r.calculation_method,
    dataKind: r.data_kind,
    completeness: r.completeness,
    recordedBy: r.recorded_by,
    createdAt: normalizeTimestamp(r.created_at),
    updatedAt: normalizeTimestamp(r.updated_at),
  });
}
function metricColumns(m: MarketingMetric): Record<string, unknown> {
  return {
    id: m.id,
    workspace_id: m.workspaceId,
    company_id: m.companyId,
    project_id: m.projectId,
    experiment_id: m.experimentId,
    metric_key: m.metricKey,
    value: m.value,
    unit: m.unit,
    period_start: m.periodStart,
    period_end: m.periodEnd,
    source: m.source,
    source_reference: m.sourceReference,
    calculation_method: m.calculationMethod,
    data_kind: m.dataKind,
    completeness: m.completeness,
    recorded_by: m.recordedBy,
    created_at: m.createdAt,
    updated_at: m.updatedAt,
  };
}
function toChannel(r: Row): ChannelPerformance {
  const num = (key: string) => (r[key] === null ? null : Number(r[key]));
  return ChannelPerformanceSchema.parse({
    id: r.id,
    workspaceId: r.workspace_id,
    companyId: r.company_id,
    channel: r.channel,
    periodStart: r.period_start,
    periodEnd: r.period_end,
    spend: num("spend"),
    impressions: num("impressions"),
    clicks: num("clicks"),
    conversions: num("conversions"),
    revenue: num("revenue"),
    source: r.source,
    dataKind: r.data_kind,
    createdAt: normalizeTimestamp(r.created_at),
    updatedAt: normalizeTimestamp(r.updated_at),
  });
}
function toSnapshot(r: Row): MetricSnapshot {
  return MetricSnapshotSchema.parse({
    id: r.id,
    workspaceId: r.workspace_id,
    companyId: r.company_id,
    periodStart: r.period_start,
    periodEnd: r.period_end,
    metrics: r.metrics,
    generatedBy: r.generated_by,
    createdAt: normalizeTimestamp(r.created_at),
  });
}
function toWorkflowOutcome(r: Row): WorkflowOutcome {
  return WorkflowOutcomeSchema.parse({
    id: r.id,
    workflowRunId: r.workflow_run_id,
    workflowTaskId: r.workflow_task_id,
    outcomeType: r.outcome_type,
    summary: r.summary,
    metrics: r.metrics ?? {},
    createdAt: normalizeTimestamp(r.created_at),
  });
}

/** Supabase-backed analytics repository (service-role client, tenant-scoped). */
export class SupabaseAnalyticsRepository implements AnalyticsRepository {
  constructor(private readonly client: SupabaseClient) {}

  async resolveTenant(userId: string): Promise<AnalyticsTenant | null> {
    const membership = await this.client
      .from("workspace_members")
      .select("workspace_id, role")
      .eq("user_id", userId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (membership.error) throw membership.error;
    if (!membership.data) return null;
    const workspaceId = membership.data.workspace_id as string;
    const company = await this.client
      .from("companies")
      .select("id")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (company.error) throw company.error;
    if (!company.data) return null;
    return {
      workspaceId,
      companyId: company.data.id as string,
      role: membership.data.role as WorkspaceRole,
    };
  }

  async insertProject(project: MarketingProject): Promise<MarketingProject> {
    const result = await this.client
      .from("marketing_projects")
      .insert(projectColumns(project))
      .select("*")
      .single();
    if (result.error) throw result.error;
    return toProject(result.data as Row);
  }
  async findProject(ws: string, co: string, id: string): Promise<MarketingProject | null> {
    const result = await this.client
      .from("marketing_projects")
      .select("*")
      .eq("id", id)
      .eq("workspace_id", ws)
      .eq("company_id", co)
      .maybeSingle();
    if (result.error) throw result.error;
    return result.data ? toProject(result.data as Row) : null;
  }
  async listProjects(ws: string, co: string): Promise<MarketingProject[]> {
    const result = await this.client
      .from("marketing_projects")
      .select("*")
      .eq("workspace_id", ws)
      .eq("company_id", co)
      .order("created_at", { ascending: false });
    if (result.error) throw result.error;
    return (result.data as Row[]).map(toProject);
  }
  async listProjectsPaged(
    ws: string,
    co: string,
    limit: number,
    offset: number,
    status?: ProjectStatus,
  ): Promise<AnalyticsPageResult<MarketingProject>> {
    let query = this.client
      .from("marketing_projects")
      .select("*", { count: "exact" })
      .eq("workspace_id", ws)
      .eq("company_id", co)
      .order("created_at", { ascending: false });
    if (status !== undefined) query = query.eq("status", status);
    const result = await query.range(offset, offset + limit - 1);
    if (result.error) throw result.error;
    return {
      items: (result.data as Row[]).map(toProject),
      total: result.count ?? 0,
    };
  }
  async updateProject(project: MarketingProject): Promise<MarketingProject> {
    const result = await this.client
      .from("marketing_projects")
      .update(projectColumns(project))
      .eq("id", project.id)
      .select("*")
      .single();
    if (result.error) throw result.error;
    return toProject(result.data as Row);
  }

  async insertExperiment(
    experiment: MarketingExperiment,
    variants: ExperimentVariant[],
  ): Promise<MarketingExperiment> {
    const result = await this.client
      .from("marketing_experiments")
      .insert(experimentColumns(experiment))
      .select("*")
      .single();
    if (result.error) throw result.error;
    if (variants.length > 0) {
      const v = await this.client
        .from("experiment_variants")
        .insert(variants.map((variant) => variantColumns(variant, experiment)));
      if (v.error) throw v.error;
    }
    return toExperiment(result.data as Row);
  }
  async findExperiment(ws: string, co: string, id: string): Promise<MarketingExperiment | null> {
    const result = await this.client
      .from("marketing_experiments")
      .select("*")
      .eq("id", id)
      .eq("workspace_id", ws)
      .eq("company_id", co)
      .maybeSingle();
    if (result.error) throw result.error;
    return result.data ? toExperiment(result.data as Row) : null;
  }
  async listExperiments(
    ws: string,
    co: string,
    projectId?: string,
  ): Promise<MarketingExperiment[]> {
    let query = this.client
      .from("marketing_experiments")
      .select("*")
      .eq("workspace_id", ws)
      .eq("company_id", co)
      .order("created_at", { ascending: false });
    if (projectId !== undefined) query = query.eq("project_id", projectId);
    const result = await query;
    if (result.error) throw result.error;
    return (result.data as Row[]).map(toExperiment);
  }
  async listExperimentsPaged(
    ws: string,
    co: string,
    limit: number,
    offset: number,
    projectId?: string,
  ): Promise<AnalyticsPageResult<MarketingExperiment>> {
    let query = this.client
      .from("marketing_experiments")
      .select("*", { count: "exact" })
      .eq("workspace_id", ws)
      .eq("company_id", co)
      .order("created_at", { ascending: false });
    if (projectId !== undefined) query = query.eq("project_id", projectId);
    const result = await query.range(offset, offset + limit - 1);
    if (result.error) throw result.error;
    return {
      items: (result.data as Row[]).map(toExperiment),
      total: result.count ?? 0,
    };
  }
  async updateExperiment(experiment: MarketingExperiment): Promise<MarketingExperiment> {
    const result = await this.client
      .from("marketing_experiments")
      .update(experimentColumns(experiment))
      .eq("id", experiment.id)
      .select("*")
      .single();
    if (result.error) throw result.error;
    return toExperiment(result.data as Row);
  }
  async listVariants(ws: string, co: string, experimentId: string): Promise<ExperimentVariant[]> {
    const result = await this.client
      .from("experiment_variants")
      .select("*")
      .eq("experiment_id", experimentId)
      .eq("workspace_id", ws)
      .eq("company_id", co)
      .order("created_at", { ascending: true });
    if (result.error) throw result.error;
    return (result.data as Row[]).map(toVariant);
  }
  async upsertVariants(variants: ExperimentVariant[]): Promise<ExperimentVariant[]> {
    const first = variants[0];
    if (!first) return [];
    // Tenancy keys come from the parent experiment row (denormalized).
    const exp = await this.client
      .from("marketing_experiments")
      .select("workspace_id, company_id")
      .eq("id", first.experimentId)
      .single();
    if (exp.error) throw exp.error;
    const tenant = {
      workspaceId: exp.data.workspace_id as string,
      companyId: exp.data.company_id as string,
    } as MarketingExperiment;
    const result = await this.client
      .from("experiment_variants")
      .upsert(
        variants.map((variant) => variantColumns(variant, tenant)),
        {
          onConflict: "experiment_id,name",
        },
      )
      .select("*");
    if (result.error) throw result.error;
    return (result.data as Row[]).map(toVariant);
  }
  async insertExperimentResult(resultRow: ExperimentResult): Promise<ExperimentResult> {
    const exp = await this.client
      .from("marketing_experiments")
      .select("workspace_id, company_id")
      .eq("id", resultRow.experimentId)
      .single();
    if (exp.error) throw exp.error;
    const result = await this.client
      .from("experiment_results")
      .insert({
        id: resultRow.id,
        experiment_id: resultRow.experimentId,
        workspace_id: exp.data.workspace_id as string,
        company_id: exp.data.company_id as string,
        control_rate: resultRow.controlRate,
        variant_rate: resultRow.variantRate,
        absolute_lift: resultRow.absoluteLift,
        relative_lift: resultRow.relativeLift,
        p_value: resultRow.pValue,
        significant: resultRow.significant,
        sample_size: resultRow.sampleSize,
        method: resultRow.method,
        created_at: resultRow.createdAt,
      })
      .select("*")
      .single();
    if (result.error) throw result.error;
    return toResult(result.data as Row);
  }
  async listExperimentResults(
    ws: string,
    co: string,
    experimentId: string,
  ): Promise<ExperimentResult[]> {
    const result = await this.client
      .from("experiment_results")
      .select("*")
      .eq("experiment_id", experimentId)
      .eq("workspace_id", ws)
      .eq("company_id", co)
      .order("created_at", { ascending: false });
    if (result.error) throw result.error;
    return (result.data as Row[]).map(toResult);
  }

  async insertMetric(metric: MarketingMetric): Promise<MarketingMetric> {
    const result = await this.client
      .from("marketing_metrics")
      .insert(metricColumns(metric))
      .select("*")
      .single();
    if (result.error) throw result.error;
    return toMetric(result.data as Row);
  }
  async listMetrics(ws: string, co: string, filter: MetricListFilter): Promise<MarketingMetric[]> {
    let query = this.client
      .from("marketing_metrics")
      .select("*")
      .eq("workspace_id", ws)
      .eq("company_id", co)
      .order("period_end", { ascending: false })
      .order("created_at", { ascending: false });
    if (filter.projectId !== undefined) query = query.eq("project_id", filter.projectId);
    if (filter.experimentId !== undefined) query = query.eq("experiment_id", filter.experimentId);
    if (filter.metricKey !== undefined) query = query.eq("metric_key", filter.metricKey);
    if (filter.from !== undefined) query = query.gte("period_end", filter.from);
    if (filter.to !== undefined) query = query.lte("period_start", filter.to);
    query = query.range(filter.offset, filter.offset + filter.limit - 1);
    const result = await query;
    if (result.error) throw result.error;
    return (result.data as Row[]).map(toMetric);
  }
  async listMetricsPaged(
    ws: string,
    co: string,
    filter: MetricListFilter,
  ): Promise<AnalyticsPageResult<MarketingMetric>> {
    let query = this.client
      .from("marketing_metrics")
      .select("*", { count: "exact" })
      .eq("workspace_id", ws)
      .eq("company_id", co)
      .order("period_end", { ascending: false })
      .order("created_at", { ascending: false });
    if (filter.projectId !== undefined) query = query.eq("project_id", filter.projectId);
    if (filter.experimentId !== undefined) query = query.eq("experiment_id", filter.experimentId);
    if (filter.metricKey !== undefined) query = query.eq("metric_key", filter.metricKey);
    if (filter.from !== undefined) query = query.gte("period_end", filter.from);
    if (filter.to !== undefined) query = query.lte("period_start", filter.to);
    query = query.range(filter.offset, filter.offset + filter.limit - 1);
    const result = await query;
    if (result.error) throw result.error;
    return {
      items: (result.data as Row[]).map(toMetric),
      total: result.count ?? 0,
    };
  }

  async insertSnapshot(snapshot: MetricSnapshot): Promise<MetricSnapshot> {
    const result = await this.client
      .from("metric_snapshots")
      .insert({
        id: snapshot.id,
        workspace_id: snapshot.workspaceId,
        company_id: snapshot.companyId,
        period_start: snapshot.periodStart,
        period_end: snapshot.periodEnd,
        metrics: snapshot.metrics,
        generated_by: snapshot.generatedBy,
        created_at: snapshot.createdAt,
      })
      .select("*")
      .single();
    if (result.error) throw result.error;
    return toSnapshot(result.data as Row);
  }
  async listSnapshots(ws: string, co: string, limit: number): Promise<MetricSnapshot[]> {
    const result = await this.client
      .from("metric_snapshots")
      .select("*")
      .eq("workspace_id", ws)
      .eq("company_id", co)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (result.error) throw result.error;
    return (result.data as Row[]).map(toSnapshot);
  }
  async listSnapshotsPaged(
    ws: string,
    co: string,
    limit: number,
    offset: number,
  ): Promise<AnalyticsPageResult<MetricSnapshot>> {
    const result = await this.client
      .from("metric_snapshots")
      .select("*", { count: "exact" })
      .eq("workspace_id", ws)
      .eq("company_id", co)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (result.error) throw result.error;
    return {
      items: (result.data as Row[]).map(toSnapshot),
      total: result.count ?? 0,
    };
  }

  async upsertChannelPerformance(row: ChannelPerformance): Promise<ChannelPerformance> {
    const result = await this.client
      .from("channel_performance")
      .upsert(
        {
          id: row.id,
          workspace_id: row.workspaceId,
          company_id: row.companyId,
          channel: row.channel,
          period_start: row.periodStart,
          period_end: row.periodEnd,
          spend: row.spend,
          impressions: row.impressions,
          clicks: row.clicks,
          conversions: row.conversions,
          revenue: row.revenue,
          source: row.source,
          data_kind: row.dataKind,
          created_at: row.createdAt,
          updated_at: row.updatedAt,
        },
        { onConflict: "company_id,channel,period_start,period_end" },
      )
      .select("*")
      .single();
    if (result.error) throw result.error;
    return toChannel(result.data as Row);
  }
  async listChannelPerformance(
    ws: string,
    co: string,
    from?: string,
    to?: string,
  ): Promise<ChannelPerformance[]> {
    let query = this.client
      .from("channel_performance")
      .select("*")
      .eq("workspace_id", ws)
      .eq("company_id", co)
      .order("period_start", { ascending: false });
    if (from !== undefined) query = query.gte("period_end", from);
    if (to !== undefined) query = query.lte("period_start", to);
    const result = await query;
    if (result.error) throw result.error;
    return (result.data as Row[]).map(toChannel);
  }
  async listChannelPerformancePaged(
    ws: string,
    co: string,
    limit: number,
    offset: number,
    from?: string,
    to?: string,
  ): Promise<AnalyticsPageResult<ChannelPerformance>> {
    let query = this.client
      .from("channel_performance")
      .select("*", { count: "exact" })
      .eq("workspace_id", ws)
      .eq("company_id", co)
      .order("period_start", { ascending: false });
    if (from !== undefined) query = query.gte("period_end", from);
    if (to !== undefined) query = query.lte("period_start", to);
    const result = await query.range(offset, offset + limit - 1);
    if (result.error) throw result.error;
    return {
      items: (result.data as Row[]).map(toChannel),
      total: result.count ?? 0,
    };
  }

  async listWorkflowOutcomes(ws: string, co: string, limit = 10): Promise<WorkflowOutcome[]> {
    const result = await this.client
      .from("workflow_outcomes")
      .select("*")
      .eq("workspace_id", ws)
      .eq("company_id", co)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (result.error) throw result.error;
    return (result.data as Row[]).map(toWorkflowOutcome);
  }

  async recordAudit(audit: AnalyticsAuditRecord): Promise<void> {
    const result = await this.client.from("audit_logs").insert({
      workspace_id: audit.workspaceId,
      company_id: audit.companyId,
      actor_user_id: audit.actorUserId,
      action: audit.action,
      metadata: audit.metadata,
    });
    if (result.error) throw result.error;
  }
}
