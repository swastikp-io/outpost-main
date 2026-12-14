import {
  CreateWorkspaceInvitationInputSchema,
  UpdateWorkspaceSettingsInputSchema,
  type InviteRole,
} from "@outpost/shared";
import { useEffect, useState, type SubmitEvent } from "react";
import { Link } from "react-router";
import { Button } from "../components/ui/Button.js";
import {
  FieldError,
  inputClass,
  inputErr,
  inputOk,
  TextField,
  type FieldErrors,
} from "../components/ui/Field.js";
import { DetailList, DetailRow, SectionCard } from "../components/ui/Section.js";
import { ErrorState, LoadingState } from "../components/ui/States.js";
import { useToast } from "../components/ui/toastContext.js";
import { useAuth } from "../lib/authContext.js";
import { issuesToFieldErrors, OnboardingApiError } from "../lib/onboardingApi.js";
import {
  useCreateWorkspaceInvitation,
  useOnboardingQuery,
  useRevokeWorkspaceInvitation,
  useUpdateWorkspaceName,
  useWorkspaceInvitationsQuery,
  useWorkspaceSettingsQuery,
} from "../lib/useOnboarding.js";
import { roleDisplayLabel, usePermissions } from "../lib/usePermissions.js";

export function SettingsPage() {
  const { session, signOut, updatePassword } = useAuth();
  const toast = useToast();
  const onboardingQuery = useOnboardingQuery();
  const workspaceQuery = useWorkspaceSettingsQuery();
  const updateWorkspaceName = useUpdateWorkspaceName();
  const permissions = usePermissions();
  const canManage = permissions.canManageWorkspace;
  const invitationsQuery = useWorkspaceInvitationsQuery(canManage);
  const createInvitation = useCreateWorkspaceInvitation();
  const revokeInvitation = useRevokeWorkspaceInvitation();

  const [workspaceName, setWorkspaceName] = useState("");
  const [workspaceErrors, setWorkspaceErrors] = useState<FieldErrors>({});
  const [workspaceErrorBanner, setWorkspaceErrorBanner] = useState<string | null>(null);

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<InviteRole>("member");
  const [inviteFieldErrors, setInviteFieldErrors] = useState<FieldErrors>({});
  const [inviteErrorBanner, setInviteErrorBanner] = useState<string | null>(null);
  const [createdInviteUrl, setCreatedInviteUrl] = useState<string | null>(null);
  const [createdInviteEmail, setCreatedInviteEmail] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSaved, setPasswordSaved] = useState<string | null>(null);
  const [passwordSaving, setPasswordSaving] = useState(false);

  const state = onboardingQuery.data;

  useEffect(() => {
    const resolved = workspaceQuery.data?.workspaceName ?? state?.workspaceName;
    if (resolved) setWorkspaceName(resolved);
  }, [workspaceQuery.data?.workspaceName, state?.workspaceName]);

  if (!state) return null;

  async function handleWorkspaceSubmit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setWorkspaceErrors({});
    setWorkspaceErrorBanner(null);

    const parsed = UpdateWorkspaceSettingsInputSchema.safeParse({ workspaceName });
    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.join(".");
        if (key && !(key in next)) next[key] = issue.message;
      }
      setWorkspaceErrors(next);
      return;
    }

    try {
      await updateWorkspaceName.mutateAsync(parsed.data.workspaceName);
      toast.push("Workspace settings updated.");
    } catch (error) {
      if (error instanceof OnboardingApiError) {
        setWorkspaceErrors(issuesToFieldErrors(error.issues));
        setWorkspaceErrorBanner(error.message);
      } else {
        setWorkspaceErrorBanner("Could not update workspace settings.");
      }
    }
  }

  async function handlePasswordSubmit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setPasswordError(null);
    setPasswordSaved(null);

    if (newPassword.length < 8) {
      setPasswordError("Password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("Passwords do not match.");
      return;
    }

    setPasswordSaving(true);
    try {
      if (!updatePassword) {
        setPasswordError("Password updates are not configured.");
        return;
      }
      const result = await updatePassword(newPassword);
      if (result.error) {
        setPasswordError(result.error);
        return;
      }
      setNewPassword("");
      setConfirmPassword("");
      setPasswordSaved("Your password has been updated.");
      toast.push("Password updated.");
    } finally {
      setPasswordSaving(false);
    }
  }

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="mt-1 max-w-prose text-sm text-[var(--text-muted)]">
          Account credentials and workspace configuration for your Outpost team.
        </p>
      </header>

      <SectionCard
        title="Account"
        description="Your signed-in identity and workspace access level."
      >
        <DetailList>
          <DetailRow label="Signed in as" value={session?.user.email ?? undefined} />
          <DetailRow label="User ID" value={session?.user.id} />
          <DetailRow label="Workspace role" value={roleDisplayLabel(permissions.role)} />
        </DetailList>

        <form
          noValidate
          className="mt-6 max-w-md space-y-4 border-t border-[var(--surface-border)] pt-5"
          onSubmit={(e) => void handlePasswordSubmit(e)}
        >
          <h3 className="text-sm font-semibold">Change password</h3>
          {passwordError ? (
            <p
              role="alert"
              className="border border-red-300 px-3 py-2 text-sm text-red-700 dark:border-red-800 dark:text-red-300"
            >
              {passwordError}
            </p>
          ) : null}
          {passwordSaved ? (
            <p className="border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
              {passwordSaved}
            </p>
          ) : null}
          <TextField
            id="settings-new-password"
            label="New password"
            type="password"
            hint="Minimum 8 characters."
            value={newPassword}
            onChange={(value) => {
              setNewPassword(value);
              setPasswordError(null);
            }}
          />
          <TextField
            id="settings-confirm-password"
            label="Confirm new password"
            type="password"
            value={confirmPassword}
            onChange={(value) => {
              setConfirmPassword(value);
              setPasswordError(null);
            }}
          />
          <Button type="submit" loading={passwordSaving}>
            {passwordSaving ? "Updating password…" : "Update password"}
          </Button>
        </form>
      </SectionCard>

      <SectionCard
        title="Workspace"
        description={
          canManage
            ? "Owners and admins can rename this workspace."
            : "Workspace configuration is read-only for your role."
        }
      >
        <DetailList>
          <DetailRow label="Company" value={state.identity?.name} />
          <DetailRow
            label="Workspace name"
            value={workspaceQuery.data?.workspaceName ?? state.workspaceName}
          />
          <DetailRow label="Company ID" value={state.companyId ?? undefined} />
          <DetailRow label="Workspace ID" value={state.workspaceId ?? undefined} />
          <DetailRow
            label="Onboarding"
            value={
              state.status === "completed"
                ? `Completed${state.initializedAt ? ` · ${new Date(state.initializedAt).toLocaleDateString()}` : ""}`
                : state.status
            }
          />
        </DetailList>

        {canManage ? (
          <form
            noValidate
            className="mt-6 max-w-md space-y-4 border-t border-[var(--surface-border)] pt-5"
            onSubmit={(e) => void handleWorkspaceSubmit(e)}
          >
            {workspaceErrorBanner ? (
              <p
                role="alert"
                className="border border-red-300 px-3 py-2 text-sm text-red-700 dark:border-red-800 dark:text-red-300"
              >
                {workspaceErrorBanner}
              </p>
            ) : null}
            <TextField
              id="settings-workspace-name"
              label="Workspace name"
              required
              value={workspaceName}
              error={workspaceErrors.workspaceName}
              onChange={(value) => {
                setWorkspaceName(value);
                setWorkspaceErrors({});
              }}
            />
            <Button type="submit" variant="primary" loading={updateWorkspaceName.isPending}>
              {updateWorkspaceName.isPending ? "Saving…" : "Save workspace name"}
            </Button>
          </form>
        ) : null}
      </SectionCard>

      <SectionCard
        title="Workspace members"
        description={
          canManage
            ? "Current memberships and team invitations for this workspace."
            : "Current memberships attached to this workspace."
        }
      >
        {workspaceQuery.isPending ? (
          <LoadingState label="Loading workspace members…" />
        ) : workspaceQuery.isError ? (
          <ErrorState
            message={workspaceQuery.error.message || "Could not load workspace members."}
            onRetry={() => {
              void workspaceQuery.refetch();
            }}
          />
        ) : (
          <div className="space-y-2">
            {workspaceQuery.data.members.map((member) => (
              <div
                key={member.userId}
                className="flex flex-wrap items-center justify-between gap-2 border border-[var(--surface-border)] px-3 py-2 text-sm"
              >
                <span className="font-mono text-xs">{member.userId}</span>
                <div className="flex items-center gap-3 text-xs text-[var(--text-muted)]">
                  <span>{roleDisplayLabel(member.role)}</span>
                  <span>Joined {new Date(member.createdAt).toLocaleDateString()}</span>
                </div>
              </div>
            ))}
          </div>
        )}

        {canManage ? (
          <div className="mt-6 border-t border-[var(--surface-border)] pt-5">
            <h3 className="text-sm font-semibold">Invite teammate</h3>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Create a 7-day invitation link for a teammate to join this workspace directly.
            </p>
            <form
              noValidate
              className="mt-4 space-y-4"
              onSubmit={(e: SubmitEvent<HTMLFormElement>) => {
                e.preventDefault();
                setInviteFieldErrors({});
                setInviteErrorBanner(null);
                const parsed = CreateWorkspaceInvitationInputSchema.safeParse({
                  email: inviteEmail.trim(),
                  role: inviteRole,
                });
                if (!parsed.success) {
                  setInviteFieldErrors(
                    Object.fromEntries(
                      parsed.error.issues.map((issue) => [
                        issue.path.join(".") || "email",
                        issue.message,
                      ]),
                    ),
                  );
                  return;
                }
                void (async () => {
                  try {
                    const created = await createInvitation.mutateAsync(parsed.data);
                    const origin = typeof window !== "undefined" ? window.location.origin : "";
                    const invitePath = `/accept-invite?token=${encodeURIComponent(created.token)}`;
                    setCreatedInviteUrl(origin ? `${origin}${invitePath}` : invitePath);
                    setCreatedInviteEmail(created.invitation.email);
                    setInviteEmail("");
                    toast.push(`Invitation created for ${created.invitation.email}.`);
                  } catch (err) {
                    if (err instanceof OnboardingApiError) {
                      setInviteFieldErrors(issuesToFieldErrors(err.issues));
                      setInviteErrorBanner(err.message);
                    } else {
                      setInviteErrorBanner("Could not create workspace invitation.");
                    }
                  }
                })();
              }}
            >
              {inviteErrorBanner ? (
                <p
                  role="alert"
                  className="border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300"
                >
                  {inviteErrorBanner}
                </p>
              ) : null}

              <div className="grid gap-4 sm:grid-cols-[1fr_180px]">
                <TextField
                  id="invite-email"
                  label="Teammate email"
                  type="email"
                  value={inviteEmail}
                  onChange={setInviteEmail}
                  error={inviteFieldErrors.email}
                  placeholder="teammate@company.com"
                  required
                />
                <label className="block text-sm font-medium" htmlFor="invite-role">
                  Role
                  <select
                    id="invite-role"
                    value={inviteRole}
                    onChange={(e) => {
                      setInviteRole(e.target.value as InviteRole);
                    }}
                    aria-invalid={inviteFieldErrors.role ? true : undefined}
                    className={`${inputClass} ${inviteFieldErrors.role ? inputErr : inputOk}`}
                  >
                    <option value="viewer">Viewer</option>
                    <option value="member">Member</option>
                    {permissions.role === "owner" ? <option value="admin">Admin</option> : null}
                  </select>
                  <FieldError id="invite-role-error" message={inviteFieldErrors.role} />
                </label>
              </div>

              <Button type="submit" disabled={createInvitation.isPending}>
                {createInvitation.isPending ? "Creating invitation…" : "Create invitation"}
              </Button>
            </form>

            {createdInviteUrl ? (
              <div
                role="status"
                className="mt-4 border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm"
              >
                <p className="font-medium text-emerald-800 dark:text-emerald-200">
                  One-time invitation link for {createdInviteEmail}
                </p>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Copy and share this link securely. The token is not shown again after you leave
                  this page.
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <input
                    readOnly
                    aria-label="One-time invitation link"
                    value={createdInviteUrl}
                    className="min-w-0 flex-1 border border-[var(--surface-border)] bg-[var(--surface-card)] px-2.5 py-1.5 font-mono text-xs"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      void (async () => {
                        try {
                          await navigator.clipboard.writeText(createdInviteUrl);
                          toast.push("Invitation link copied.");
                        } catch {
                          toast.push("Select and copy the link from the box.");
                        }
                      })();
                    }}
                  >
                    Copy link
                  </Button>
                </div>
              </div>
            ) : null}

            <div className="mt-6">
              <h3 className="text-sm font-semibold">Invitations</h3>
              {invitationsQuery.isPending ? (
                <LoadingState label="Loading workspace invitations…" />
              ) : invitationsQuery.isError ? (
                <ErrorState
                  message={invitationsQuery.error.message || "Could not load invitations."}
                  onRetry={() => {
                    void invitationsQuery.refetch();
                  }}
                />
              ) : invitationsQuery.data.length === 0 ? (
                <p className="mt-2 text-xs text-[var(--text-muted)]">
                  No workspace invitations created yet.
                </p>
              ) : (
                <div className="mt-3 space-y-2">
                  {invitationsQuery.data.map((invite) => (
                    <div
                      key={invite.id}
                      className="flex flex-wrap items-center justify-between gap-2 border border-[var(--surface-border)] px-3 py-2 text-sm"
                    >
                      <div>
                        <p className="font-medium">{invite.email}</p>
                        <p className="text-xs text-[var(--text-muted)]">
                          {roleDisplayLabel(invite.role)} · {invite.status} · Expires{" "}
                          {new Date(invite.expiresAt).toLocaleDateString()}
                        </p>
                      </div>
                      {invite.status === "pending" ? (
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={revokingId === invite.id}
                          onClick={() => {
                            setRevokingId(invite.id);
                            setInviteErrorBanner(null);
                            void (async () => {
                              try {
                                await revokeInvitation.mutateAsync(invite.id);
                                toast.push(`Revoked invitation for ${invite.email}.`);
                              } catch (err) {
                                if (err instanceof OnboardingApiError) {
                                  setInviteErrorBanner(err.message);
                                } else {
                                  setInviteErrorBanner("Could not revoke invitation.");
                                }
                              } finally {
                                setRevokingId(null);
                              }
                            })();
                          }}
                        >
                          {revokingId === invite.id ? "Revoking…" : "Revoke"}
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <p className="mt-4 text-xs text-[var(--text-muted)]">
            Only workspace owners and admins can invite or revoke teammates.
          </p>
        )}
      </SectionCard>

      <SectionCard title="Company & session">
        <div className="flex flex-wrap gap-2">
          {permissions.canWrite ? (
            <>
              <Link
                className="inline-flex items-center border border-[var(--surface-border)] bg-[var(--surface-card)] px-4 py-2 text-sm hover:bg-[var(--surface-bg)]"
                to="/company-context"
              >
                Edit company context
              </Link>
              <Link
                className="inline-flex items-center border border-[var(--surface-border)] bg-[var(--surface-card)] px-4 py-2 text-sm hover:bg-[var(--surface-bg)]"
                to="/onboarding?edit=1"
              >
                Review onboarding answers
              </Link>
            </>
          ) : null}
          <Link
            className="inline-flex items-center border border-[var(--surface-border)] bg-[var(--surface-card)] px-4 py-2 text-sm hover:bg-[var(--surface-bg)]"
            to="/projects"
          >
            Marketing projects
          </Link>
          <Link
            className="inline-flex items-center border border-[var(--surface-border)] bg-[var(--surface-card)] px-4 py-2 text-sm hover:bg-[var(--surface-bg)]"
            to="/system"
          >
            System status
          </Link>
        </div>
        <div className="mt-6 border-t border-[var(--surface-border)] pt-4">
          <Button
            onClick={() => {
              void signOut();
            }}
          >
            Sign out
          </Button>
        </div>
      </SectionCard>
    </div>
  );
}
