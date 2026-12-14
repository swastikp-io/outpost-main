import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "./authContext.js";
import {
  calculateMetrics,
  createExperiment,
  createMetric,
  createProject,
  generateSnapshot,
  getExperimentResults,
  getOverview,
  getProjectPerformance,
  listChannelPerformancePaged,
  listExperiments,
  listExperimentsPaged,
  listMetrics,
  listMetricsPaged,
  listProjects,
  listProjectsPaged,
  listSnapshots,
  listSnapshotsPaged,
  recordExperimentResults,
  updateProject,
  upsertChannelPerformance,
  upsertExperimentVariants,
  type AnalyticsListFilter,
  type AnalyticsRange,
} from "./analyticsApi.js";

function useToken(): string {
  const { session } = useAuth();
  return session?.access_token ?? "";
}

function useInvalidateAnalytics() {
  const token = useToken();
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: ["analytics", token] });
}

export function useAnalyticsOverview(range: AnalyticsRange) {
  const token = useToken();
  return useQuery({
    queryKey: ["analytics", token, "overview", range] as const,
    queryFn: () => getOverview(token, range),
    enabled: token !== "",
    retry: false,
  });
}

export function useProjects() {
  const token = useToken();
  return useQuery({
    queryKey: ["analytics", token, "projects"] as const,
    queryFn: () => listProjects(token),
    enabled: token !== "",
    retry: false,
  });
}

export function useProjectsPaged(filter: AnalyticsListFilter) {
  const token = useToken();
  return useQuery({
    queryKey: ["analytics", token, "projects-paged", filter] as const,
    queryFn: () => listProjectsPaged(token, filter),
    enabled: token !== "",
    retry: false,
  });
}

export function useExperiments() {
  const token = useToken();
  return useQuery({
    queryKey: ["analytics", token, "experiments"] as const,
    queryFn: () => listExperiments(token),
    enabled: token !== "",
    retry: false,
  });
}

export function useExperimentsPaged(filter: AnalyticsListFilter) {
  const token = useToken();
  return useQuery({
    queryKey: ["analytics", token, "experiments-paged", filter] as const,
    queryFn: () => listExperimentsPaged(token, filter),
    enabled: token !== "",
    retry: false,
  });
}

export function useExperimentResults(experimentId: string | null) {
  const token = useToken();
  return useQuery({
    queryKey: ["analytics", token, "experiment-results", experimentId] as const,
    queryFn: () => getExperimentResults(token, experimentId ?? ""),
    enabled: token !== "" && experimentId !== null,
    retry: false,
  });
}

export function useRecentMetrics() {
  const token = useToken();
  return useQuery({
    queryKey: ["analytics", token, "metrics"] as const,
    queryFn: () => listMetrics(token),
    enabled: token !== "",
    retry: false,
  });
}

export function useMetricsPaged(filter: AnalyticsListFilter) {
  const token = useToken();
  return useQuery({
    queryKey: ["analytics", token, "metrics-paged", filter] as const,
    queryFn: () => listMetricsPaged(token, filter),
    enabled: token !== "",
    retry: false,
  });
}

export function useSnapshots() {
  const token = useToken();
  return useQuery({
    queryKey: ["analytics", token, "snapshots"] as const,
    queryFn: () => listSnapshots(token),
    enabled: token !== "",
    retry: false,
  });
}

export function useSnapshotsPaged(filter: AnalyticsListFilter) {
  const token = useToken();
  return useQuery({
    queryKey: ["analytics", token, "snapshots-paged", filter] as const,
    queryFn: () => listSnapshotsPaged(token, filter),
    enabled: token !== "",
    retry: false,
  });
}

export function useChannelsPaged(filter: AnalyticsListFilter) {
  const token = useToken();
  return useQuery({
    queryKey: ["analytics", token, "channels-paged", filter] as const,
    queryFn: () => listChannelPerformancePaged(token, filter),
    enabled: token !== "",
    retry: false,
  });
}

export function useProjectPerformance(projectId: string | null) {
  const token = useToken();
  return useQuery({
    queryKey: ["analytics", token, "project-performance", projectId] as const,
    queryFn: () => getProjectPerformance(token, projectId ?? ""),
    enabled: token !== "" && projectId !== null,
    retry: false,
  });
}

export function useCreateProject() {
  const token = useToken();
  const invalidate = useInvalidateAnalytics();
  return useMutation({
    mutationFn: (payload: Record<string, unknown>) => createProject(token, payload),
    onSuccess: invalidate,
  });
}

export function useUpdateProject() {
  const token = useToken();
  const invalidate = useInvalidateAnalytics();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Record<string, unknown> }) =>
      updateProject(token, id, payload),
    onSuccess: invalidate,
  });
}

export function useCreateExperiment() {
  const token = useToken();
  const invalidate = useInvalidateAnalytics();
  return useMutation({
    mutationFn: (payload: Record<string, unknown>) => createExperiment(token, payload),
    onSuccess: invalidate,
  });
}

export function useUpsertExperimentVariants() {
  const token = useToken();
  const invalidate = useInvalidateAnalytics();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Record<string, unknown> }) =>
      upsertExperimentVariants(token, id, payload),
    onSuccess: invalidate,
  });
}

export function useRecordExperimentResults() {
  const token = useToken();
  const invalidate = useInvalidateAnalytics();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Record<string, unknown> }) =>
      recordExperimentResults(token, id, payload),
    onSuccess: invalidate,
  });
}

export function useCreateMetric() {
  const token = useToken();
  const invalidate = useInvalidateAnalytics();
  return useMutation({
    mutationFn: (payload: Record<string, unknown>) => createMetric(token, payload),
    onSuccess: invalidate,
  });
}

export function useUpsertChannel() {
  const token = useToken();
  const invalidate = useInvalidateAnalytics();
  return useMutation({
    mutationFn: (payload: Record<string, unknown>) => upsertChannelPerformance(token, payload),
    onSuccess: invalidate,
  });
}

export function useGenerateSnapshot() {
  const token = useToken();
  const invalidate = useInvalidateAnalytics();
  return useMutation({
    mutationFn: (range: { from: string; to: string }) => generateSnapshot(token, range),
    onSuccess: invalidate,
  });
}

export function useCalculateMetrics() {
  const token = useToken();
  return useMutation({
    mutationFn: (payload: Record<string, unknown>) => calculateMetrics(token, payload),
  });
}
