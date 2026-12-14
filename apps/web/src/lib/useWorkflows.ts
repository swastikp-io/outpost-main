import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { StartWorkflowInput, WorkflowStatusResponse, WorkflowType } from "@outpost/shared";
import { useAuth } from "./authContext.js";
import {
  cancelWorkflow,
  getWorkflowResults,
  getWorkflowStatus,
  listWorkflowDefinitions,
  listWorkflowRuns,
  pauseWorkflow,
  resumeWorkflow,
  startWorkflow,
  type WorkflowListFilter,
} from "./workflowsApi.js";

function useToken(): string {
  const { session } = useAuth();
  return session?.access_token ?? "";
}

const ACTIVE_RUN_STATUSES = new Set(["created", "planned", "running"]);

export function useWorkflowDefinitions() {
  const token = useToken();
  return useQuery({
    queryKey: ["workflows", token, "definitions"] as const,
    queryFn: () => listWorkflowDefinitions(token),
    enabled: token !== "",
    retry: false,
  });
}

export function useWorkflowRuns(filter: WorkflowListFilter = {}) {
  const token = useToken();
  return useQuery({
    queryKey: ["workflows", token, "list", filter] as const,
    queryFn: () => listWorkflowRuns(token, filter),
    enabled: token !== "",
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.some((run) => ACTIVE_RUN_STATUSES.has(run.status)) ? 2000 : false,
  });
}

export function useWorkflowRunDetail(runId: string | null) {
  const token = useToken();
  return useQuery({
    queryKey: ["workflows", token, "detail", runId] as const,
    queryFn: () => getWorkflowStatus(token, runId ?? ""),
    enabled: token !== "" && runId !== null,
    retry: false,
    refetchInterval: (query) => {
      const status = query.state.data?.run.status;
      return status !== undefined && ACTIVE_RUN_STATUSES.has(status) ? 2000 : false;
    },
  });
}

export function useWorkflowResults(runId: string | null, enabled: boolean) {
  const token = useToken();
  return useQuery({
    queryKey: ["workflows", token, "results", runId] as const,
    queryFn: () => getWorkflowResults(token, runId ?? ""),
    enabled: token !== "" && runId !== null && enabled,
    retry: false,
  });
}

function useInvalidateWorkflows() {
  const token = useToken();
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: ["workflows", token] });
}

export function useStartWorkflow() {
  const token = useToken();
  const invalidate = useInvalidateWorkflows();
  return useMutation<
    WorkflowStatusResponse,
    unknown,
    Partial<StartWorkflowInput> & { workflowType: WorkflowType }
  >({
    mutationFn: (payload) => startWorkflow(token, payload),
    onSuccess: invalidate,
  });
}

export function usePauseWorkflow() {
  const token = useToken();
  const invalidate = useInvalidateWorkflows();
  return useMutation<WorkflowStatusResponse, unknown, string>({
    mutationFn: (runId) => pauseWorkflow(token, runId),
    onSuccess: invalidate,
  });
}

export function useResumeWorkflow() {
  const token = useToken();
  const invalidate = useInvalidateWorkflows();
  return useMutation<
    WorkflowStatusResponse,
    unknown,
    { runId: string; approved?: boolean; note?: string }
  >({
    mutationFn: ({ runId, ...payload }) => resumeWorkflow(token, runId, payload),
    onSuccess: invalidate,
  });
}

export function useCancelWorkflow() {
  const token = useToken();
  const invalidate = useInvalidateWorkflows();
  return useMutation<WorkflowStatusResponse, unknown, string>({
    mutationFn: (runId) => cancelWorkflow(token, runId),
    onSuccess: invalidate,
  });
}
