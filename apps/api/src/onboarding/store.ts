import type {
  AcceptWorkspaceInvitationResponse,
  CreateWorkspaceInvitationInput,
  CreateWorkspaceInvitationResponse,
  OnboardingState,
  OnboardingStepId,
  WorkspaceInvitation,
  WorkspaceSettings,
} from "@outpost/shared";

/**
 * Persistence boundary for company onboarding. Implementations must derive
 * the caller's workspace from server-side membership records keyed by
 * `userId` — never from client-supplied workspace/company identifiers.
 */
export interface SaveOnboardingStepOptions {
  expectedUpdatedAt?: string | null;
}

export interface OnboardingStore {
  load(userId: string): Promise<OnboardingState>;
  saveStep(
    userId: string,
    step: OnboardingStepId,
    data: Record<string, unknown>,
    presentKeys: readonly string[],
    options?: SaveOnboardingStepOptions,
  ): Promise<OnboardingState>;
  complete(userId: string): Promise<OnboardingState>;
  getWorkspaceSettings?(userId: string): Promise<WorkspaceSettings>;
  updateWorkspaceName?(userId: string, workspaceName: string): Promise<WorkspaceSettings>;
  listInvitations?(userId: string): Promise<WorkspaceInvitation[]>;
  createInvitation?(
    userId: string,
    input: CreateWorkspaceInvitationInput,
  ): Promise<CreateWorkspaceInvitationResponse>;
  revokeInvitation?(userId: string, invitationId: string): Promise<WorkspaceInvitation>;
  acceptInvitation?(
    userId: string,
    userEmail: string | null,
    token: string,
  ): Promise<AcceptWorkspaceInvitationResponse>;
}

/**
 * Merges a validated step payload into the previously stored section.
 * Keys the client explicitly sent (even when they sanitized to "empty") win;
 * keys that were not sent keep their stored values. Explicitly cleared text
 * fields (parsed as `undefined`) remove the stored value.
 */
export function mergeSection(
  existing: Record<string, unknown> | null,
  data: Record<string, unknown>,
  presentKeys: readonly string[],
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...(existing ?? {}) };
  for (const key of presentKeys) {
    const value = data[key];
    if (value === undefined) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- key is a validated schema field name
      delete merged[key];
    } else {
      merged[key] = value;
    }
  }
  return merged;
}

export function nextCurrentStep(
  currentStep: number,
  savedStep: OnboardingStepId,
  stepNowComplete: boolean,
): number {
  if (stepNowComplete) {
    return Math.min(5, Math.max(currentStep, savedStep + 1));
  }
  return Math.max(currentStep, savedStep);
}
