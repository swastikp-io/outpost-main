import type {
  ChannelPerformance,
  ExperimentResult,
  ExperimentVariant,
  MarketingExperiment,
  MarketingMetric,
  MarketingProject,
  MetricSnapshot,
  ProjectStatus,
  WorkflowOutcome,
  WorkspaceRole,
} from "@outpost/shared";

export interface AnalyticsTenant {
  workspaceId: string;
  companyId: string;
  role: WorkspaceRole;
}

export interface MetricListFilter {
  projectId?: string | undefined;
  experimentId?: string | undefined;
  metricKey?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  limit: number;
  offset: number;
}

export interface AnalyticsPageResult<T> {
  items: T[];
  total: number;
}

export interface AnalyticsAuditRecord {
  workspaceId: string;
  companyId: string;
  actorUserId: string | null;
  action: string;
  metadata: Record<string, unknown>;
}

/** Persistence port for marketing analytics (tenant-scoped). */
export interface AnalyticsRepository {
  resolveTenant(userId: string): Promise<AnalyticsTenant | null>;
  recordAudit?(audit: AnalyticsAuditRecord): Promise<void>;
  insertProject(project: MarketingProject): Promise<MarketingProject>;
  findProject(
    workspaceId: string,
    companyId: string,
    projectId: string,
  ): Promise<MarketingProject | null>;
  listProjects(workspaceId: string, companyId: string): Promise<MarketingProject[]>;
  listProjectsPaged?(
    workspaceId: string,
    companyId: string,
    limit: number,
    offset: number,
    status?: ProjectStatus,
  ): Promise<AnalyticsPageResult<MarketingProject>>;
  updateProject(project: MarketingProject): Promise<MarketingProject>;
  insertExperiment(
    experiment: MarketingExperiment,
    variants: ExperimentVariant[],
  ): Promise<MarketingExperiment>;
  findExperiment(
    workspaceId: string,
    companyId: string,
    experimentId: string,
  ): Promise<MarketingExperiment | null>;
  listExperiments(
    workspaceId: string,
    companyId: string,
    projectId?: string,
  ): Promise<MarketingExperiment[]>;
  listExperimentsPaged?(
    workspaceId: string,
    companyId: string,
    limit: number,
    offset: number,
    projectId?: string,
  ): Promise<AnalyticsPageResult<MarketingExperiment>>;
  updateExperiment(experiment: MarketingExperiment): Promise<MarketingExperiment>;
  listVariants(
    workspaceId: string,
    companyId: string,
    experimentId: string,
  ): Promise<ExperimentVariant[]>;
  upsertVariants(variants: ExperimentVariant[]): Promise<ExperimentVariant[]>;
  insertExperimentResult(result: ExperimentResult): Promise<ExperimentResult>;
  listExperimentResults(
    workspaceId: string,
    companyId: string,
    experimentId: string,
  ): Promise<ExperimentResult[]>;
  insertMetric(metric: MarketingMetric): Promise<MarketingMetric>;
  listMetrics(
    workspaceId: string,
    companyId: string,
    filter: MetricListFilter,
  ): Promise<MarketingMetric[]>;
  listMetricsPaged?(
    workspaceId: string,
    companyId: string,
    filter: MetricListFilter,
  ): Promise<AnalyticsPageResult<MarketingMetric>>;
  insertSnapshot(snapshot: MetricSnapshot): Promise<MetricSnapshot>;
  listSnapshots(workspaceId: string, companyId: string, limit: number): Promise<MetricSnapshot[]>;
  listSnapshotsPaged?(
    workspaceId: string,
    companyId: string,
    limit: number,
    offset: number,
  ): Promise<AnalyticsPageResult<MetricSnapshot>>;
  upsertChannelPerformance(row: ChannelPerformance): Promise<ChannelPerformance>;
  listChannelPerformance(
    workspaceId: string,
    companyId: string,
    from?: string,
    to?: string,
  ): Promise<ChannelPerformance[]>;
  listChannelPerformancePaged?(
    workspaceId: string,
    companyId: string,
    limit: number,
    offset: number,
    from?: string,
    to?: string,
  ): Promise<AnalyticsPageResult<ChannelPerformance>>;
  listWorkflowOutcomes?(
    workspaceId: string,
    companyId: string,
    limit?: number,
  ): Promise<WorkflowOutcome[]>;
}
