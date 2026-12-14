import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AcceptWorkspaceInvitationResponse,
  CreateWorkspaceInvitationInput,
  CreateWorkspaceInvitationResponse,
  OnboardingState,
  OnboardingStepId,
  WorkspaceInvitation,
  WorkspaceSettings,
} from "@outpost/shared";
import { useAuth } from "./authContext.js";
import {
  getOnboarding,
  getWorkspaceSettings,
  saveOnboardingStep,
  updateWorkspaceName,
} from "./onboardingApi.js";
import {
  acceptWorkspaceInvitation,
  createWorkspaceInvitation,
  listWorkspaceInvitations,
  revokeWorkspaceInvitation,
} from "./workspaceInvitationsApi.js";

export function onboardingQueryKey(token: string) {
  return ["onboarding", token] as const;
}

/** Single cache entry for the whole onboarding/company state, shared by shell + pages. */
export function useOnboardingQuery() {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  return useQuery({
    queryKey: onboardingQueryKey(token),
    queryFn: () => getOnboarding(token),
    enabled: token !== "",
    retry: false,
  });
}

export interface SaveStepInput {
  step: OnboardingStepId;
  payload: Record<string, unknown>;
}

/**
 * Saves one onboarding section through the authenticated API. On success the
 * returned (server-authoritative) state replaces the cache entry immediately,
 * so every mounted page updates without a refetch flicker.
 */
export function useSaveOnboardingStep() {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const queryClient = useQueryClient();
  return useMutation<OnboardingState, unknown, SaveStepInput>({
    mutationFn: ({ step, payload }) => saveOnboardingStep(token, step, payload),
    onSuccess: (state) => {
      queryClient.setQueryData(onboardingQueryKey(token), state);
    },
  });
}

export function workspaceSettingsQueryKey(token: string) {
  return ["workspace-settings", token] as const;
}

export function useWorkspaceSettingsQuery() {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  return useQuery({
    queryKey: workspaceSettingsQueryKey(token),
    queryFn: () => getWorkspaceSettings(token),
    enabled: token !== "",
    retry: false,
  });
}

export function useUpdateWorkspaceName() {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const queryClient = useQueryClient();
  return useMutation<WorkspaceSettings, unknown, string>({
    mutationFn: (workspaceName) => updateWorkspaceName(token, workspaceName),
    onSuccess: (settings) => {
      queryClient.setQueryData(workspaceSettingsQueryKey(token), settings);
      void queryClient.invalidateQueries({ queryKey: onboardingQueryKey(token) });
    },
  });
}

export function workspaceInvitationsQueryKey(token: string) {
  return ["workspace-invitations", token] as const;
}

export function useWorkspaceInvitationsQuery(enabled = true) {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  return useQuery<WorkspaceInvitation[]>({
    queryKey: workspaceInvitationsQueryKey(token),
    queryFn: () => listWorkspaceInvitations(token),
    enabled: Boolean(token) && enabled,
  });
}

export function useCreateWorkspaceInvitation() {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const queryClient = useQueryClient();
  return useMutation<CreateWorkspaceInvitationResponse, Error, CreateWorkspaceInvitationInput>({
    mutationFn: (input) => createWorkspaceInvitation(token, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workspaceInvitationsQueryKey(token) });
    },
  });
}

export function useRevokeWorkspaceInvitation() {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const queryClient = useQueryClient();
  return useMutation<WorkspaceInvitation, Error, string>({
    mutationFn: (invitationId) => revokeWorkspaceInvitation(token, invitationId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workspaceInvitationsQueryKey(token) });
    },
  });
}

export function useAcceptWorkspaceInvitation() {
  const { session } = useAuth();
  const token = session?.access_token ?? "";
  const queryClient = useQueryClient();
  return useMutation<AcceptWorkspaceInvitationResponse, Error, string>({
    mutationFn: (inviteToken) => acceptWorkspaceInvitation(token, inviteToken),
    onSuccess: () => {
      void queryClient.invalidateQueries();
    },
  });
}
