import {
  AnalyticsOverviewSchema,
  ChannelListResponseSchema,
  ChannelPerformanceSchema,
  ExperimentListResponseSchema,
  ExperimentResultSchema,
  ExperimentVariantSchema,
  HeadlineMetricSchema,
  MarketingExperimentSchema,
  MarketingMetricSchema,
  MarketingProjectSchema,
  MetricListResponseSchema,
  MetricSnapshotSchema,
  ProjectListResponseSchema,
  ProjectPerformanceSchema,
  SnapshotListResponseSchema,
  type AnalyticsOverview,
  type BusinessMetricsCalculationResult,
  type ChannelListResponse,
  type ChannelPerformance,
  type ExperimentListResponse,
  type ExperimentResult,
  type ExperimentVariant,
  type MarketingExperiment,
  type MarketingMetric,
  type MarketingProject,
  type MetricListResponse,
  type MetricSnapshot,
  type ProjectListResponse,
  type ProjectPerformance,
  type ProjectStatus,
  type SnapshotListResponse,
} from "@outpost/shared";
import { z } from "zod";
import { webEnv } from "./env.js";
import { issuesToFieldErrors, OnboardingApiError } from "./onboardingApi.js";

export { issuesToFieldErrors, OnboardingApiError };

async function requestJson(token: string, path: string, init?: RequestInit): Promise<unknown> {
  let response: Response;
  const headers = new Headers(init?.headers);
  headers.set("authorization", `Bearer ${token}`);
  if (init?.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  try {
    response = await fetch(`${webEnv.VITE_API_BASE_URL}${path}`, { ...init, headers });
  } catch {
    throw new OnboardingApiError(
      0,
      "NETWORK_ERROR",
      "Could not reach the Outpost API. Check that apps/api is running.",
    );
  }
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const envelope = z
      .object({
        error: z.object({
          code: z.string(),
          message: z.string(),
          details: z.unknown().optional(),
        }),
      })
      .safeParse(json);
    if (envelope.success) {
      const details = envelope.data.error.details;
      const issues =
        typeof details === "object" && details !== null && "issues" in details
          ? (details as { issues: { path: string; message: string }[] }).issues.map((issue) => ({
              field: issue.path,
              message: issue.message,
            }))
          : [];
      throw new OnboardingApiError(
        response.status,
        envelope.data.error.code,
        envelope.data.error.message,
        issues,
      );
    }
    throw new OnboardingApiError(
      response.status,
      "UNEXPECTED_ERROR",
      `Request failed with status ${String(response.status)}.`,
    );
  }
  return json;
}

export interface AnalyticsRange {
  from?: string | undefined;
  to?: string | undefined;
}

export interface AnalyticsListFilter {
  limit?: number | undefined;
  offset?: number | undefined;
  status?: ProjectStatus | undefined;
  projectId?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
}

function buildAnalyticsQuery(filter: AnalyticsListFilter): string {
  const params = new URLSearchParams();
  if (filter.limit !== undefined) params.set("limit", String(filter.limit));
  if (filter.offset !== undefined) params.set("offset", String(filter.offset));
  if (filter.status !== undefined) params.set("status", filter.status);
  if (filter.projectId !== undefined) params.set("projectId", filter.projectId);
  if (filter.from !== undefined && filter.from !== "") params.set("from", filter.from);
  if (filter.to !== undefined && filter.to !== "") params.set("to", filter.to);
  const str = params.toString();
  return str ? `?${str}` : "";
}

export async function getOverview(
  token: string,
  range: AnalyticsRange,
): Promise<AnalyticsOverview> {
  const params = new URLSearchParams();
  if (range.from) params.set("from", range.from);
  if (range.to) params.set("to", range.to);
  const suffix = params.toString() ? `?${params.toString()}` : "";
  const json = await requestJson(token, `/api/v1/analytics/overview${suffix}`);
  return AnalyticsOverviewSchema.parse(json);
}

export async function listProjectsPaged(
  token: string,
  filter: AnalyticsListFilter = {},
): Promise<ProjectListResponse> {
  const json = await requestJson(token, `/api/v1/analytics/projects${buildAnalyticsQuery(filter)}`);
  return ProjectListResponseSchema.parse(json);
}

export async function listProjects(token: string): Promise<MarketingProject[]> {
  const result = await listProjectsPaged(token, { limit: 100, offset: 0 });
  return result.projects;
}

export async function createProject(
  token: string,
  payload: Record<string, unknown>,
): Promise<MarketingProject> {
  const json = await requestJson(token, "/api/v1/analytics/projects", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return MarketingProjectSchema.parse(json);
}

export async function updateProject(
  token: string,
  projectId: string,
  payload: Record<string, unknown>,
): Promise<MarketingProject> {
  const json = await requestJson(token, `/api/v1/analytics/projects/${projectId}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
  return MarketingProjectSchema.parse(json);
}

export async function getProjectPerformance(
  token: string,
  projectId: string,
): Promise<ProjectPerformance> {
  const json = await requestJson(token, `/api/v1/analytics/projects/${projectId}/performance`);
  return ProjectPerformanceSchema.parse(json);
}

export async function listExperimentsPaged(
  token: string,
  filter: AnalyticsListFilter = {},
): Promise<ExperimentListResponse> {
  const json = await requestJson(
    token,
    `/api/v1/analytics/experiments${buildAnalyticsQuery(filter)}`,
  );
  return ExperimentListResponseSchema.parse(json);
}

export async function listExperiments(token: string): Promise<MarketingExperiment[]> {
  const result = await listExperimentsPaged(token, { limit: 100, offset: 0 });
  return result.experiments;
}

export async function createExperiment(
  token: string,
  payload: Record<string, unknown>,
): Promise<MarketingExperiment> {
  const json = await requestJson(token, "/api/v1/analytics/experiments", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return MarketingExperimentSchema.parse(json);
}

export interface RecordedExperiment {
  experiment: MarketingExperiment;
  result: ExperimentResult;
  variants: ExperimentVariant[];
}

export async function recordExperimentResults(
  token: string,
  experimentId: string,
  payload: Record<string, unknown>,
): Promise<RecordedExperiment> {
  const json = await requestJson(token, `/api/v1/analytics/experiments/${experimentId}/results`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return z
    .object({
      experiment: MarketingExperimentSchema,
      result: ExperimentResultSchema,
      variants: z.array(ExperimentVariantSchema),
    })
    .parse(json);
}

export interface ExperimentResultsPayload {
  experiment: MarketingExperiment;
  variants: ExperimentVariant[];
  results: ExperimentResult[];
}

export async function getExperimentResults(
  token: string,
  experimentId: string,
): Promise<ExperimentResultsPayload> {
  const json = await requestJson(token, `/api/v1/analytics/experiments/${experimentId}/results`);
  return z
    .object({
      experiment: MarketingExperimentSchema,
      variants: z.array(ExperimentVariantSchema),
      results: z.array(ExperimentResultSchema),
    })
    .parse(json);
}

export async function upsertExperimentVariants(
  token: string,
  experimentId: string,
  payload: Record<string, unknown>,
): Promise<{ experiment: MarketingExperiment; variants: ExperimentVariant[] }> {
  const json = await requestJson(token, `/api/v1/analytics/experiments/${experimentId}/variants`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
  return z
    .object({
      experiment: MarketingExperimentSchema,
      variants: z.array(ExperimentVariantSchema),
    })
    .parse(json);
}

export async function listMetricsPaged(
  token: string,
  filter: AnalyticsListFilter = {},
): Promise<MetricListResponse> {
  const json = await requestJson(
    token,
    `/api/v1/analytics/metrics${buildAnalyticsQuery({ limit: 20, offset: 0, ...filter })}`,
  );
  return MetricListResponseSchema.parse(json);
}

export async function listMetrics(token: string): Promise<MarketingMetric[]> {
  const result = await listMetricsPaged(token, { limit: 20, offset: 0 });
  return result.metrics;
}

export async function createMetric(
  token: string,
  payload: Record<string, unknown>,
): Promise<MarketingMetric> {
  const json = await requestJson(token, "/api/v1/analytics/metrics", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return MarketingMetricSchema.parse(json);
}

export async function listChannelPerformancePaged(
  token: string,
  filter: AnalyticsListFilter = {},
): Promise<ChannelListResponse> {
  const json = await requestJson(token, `/api/v1/analytics/channels${buildAnalyticsQuery(filter)}`);
  return ChannelListResponseSchema.parse(json);
}

export async function upsertChannelPerformance(
  token: string,
  payload: Record<string, unknown>,
): Promise<ChannelPerformance> {
  const json = await requestJson(token, "/api/v1/analytics/channels", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return ChannelPerformanceSchema.parse(json);
}

export async function listSnapshotsPaged(
  token: string,
  filter: AnalyticsListFilter = {},
): Promise<SnapshotListResponse> {
  const json = await requestJson(
    token,
    `/api/v1/analytics/snapshots${buildAnalyticsQuery(filter)}`,
  );
  return SnapshotListResponseSchema.parse(json);
}

export async function listSnapshots(token: string): Promise<MetricSnapshot[]> {
  const result = await listSnapshotsPaged(token, { limit: 20, offset: 0 });
  return result.snapshots;
}

export async function generateSnapshot(
  token: string,
  range: { from: string; to: string },
): Promise<MetricSnapshot> {
  const json = await requestJson(token, "/api/v1/analytics/snapshots/generate", {
    method: "POST",
    body: JSON.stringify(range),
  });
  return MetricSnapshotSchema.parse(json);
}

export async function calculateMetrics(
  token: string,
  payload: Record<string, unknown>,
): Promise<BusinessMetricsCalculationResult> {
  const json = await requestJson(token, "/api/v1/analytics/calculate", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return z
    .object({
      metrics: z.record(z.string(), HeadlineMetricSchema),
      warnings: z.array(z.string()),
    })
    .parse(json);
}
