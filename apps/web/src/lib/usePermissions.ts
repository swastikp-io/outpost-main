import type { WorkspaceRole } from "@outpost/shared";
import { useOnboardingQuery } from "./useOnboarding.js";

export interface WorkspacePermissions {
  role: WorkspaceRole | undefined;
  isLoading: boolean;
  canWrite: boolean;
  canApprove: boolean;
  canManageWorkspace: boolean;
  isViewer: boolean;
}

export function permissionsForRole(
  role: WorkspaceRole | null | undefined,
  isLoading = false,
): WorkspacePermissions {
  const normalized = role ?? undefined;
  const canWrite = normalized === "owner" || normalized === "admin" || normalized === "member";
  const canApprove = normalized === "owner" || normalized === "admin";
  return {
    role: normalized,
    isLoading,
    canWrite,
    canApprove,
    canManageWorkspace: canApprove,
    isViewer: normalized === "viewer",
  };
}

export function roleDisplayLabel(role: WorkspaceRole | undefined): string {
  if (!role) return "Unknown";
  return role.charAt(0).toUpperCase() + role.slice(1);
}

/**
 * Derives UI action visibility from the server-authoritative `workspaceRole`
 * returned by `/api/v1/onboarding`. Fails closed until loaded, and backend
 * authorization remains authoritative for every mutation.
 */
export function usePermissions(): WorkspacePermissions {
  const query = useOnboardingQuery();
  return permissionsForRole(query.data?.workspaceRole, query.isPending);
}
