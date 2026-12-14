import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Session } from "@supabase/supabase-js";
import type { OnboardingState, WorkspaceInvitation, WorkspaceSettings } from "@outpost/shared";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../components/AppShell.js";
import { ToastProvider } from "../components/ui/Toast.js";
import { AuthContext, type AuthContextValue } from "../lib/authContext.js";
import { SettingsPage } from "./SettingsPage.js";

vi.mock("../lib/onboardingApi.js", () => ({
  OnboardingApiError: class extends Error {
    readonly status: number;
    readonly code: string;
    readonly issues: { field: string; message: string }[];
    constructor(
      status: number,
      code: string,
      message: string,
      issues: { field: string; message: string }[] = [],
    ) {
      super(message);
      this.name = "OnboardingApiError";
      this.status = status;
      this.code = code;
      this.issues = issues;
    }
  },
  issuesToFieldErrors: (issues: { field: string; message: string }[]) =>
    Object.fromEntries(issues.map((issue) => [issue.field, issue.message])),
  getOnboarding: vi.fn(),
  getWorkspaceSettings: vi.fn(),
  updateWorkspaceName: vi.fn(),
}));

import {
  getOnboarding,
  getWorkspaceSettings,
  OnboardingApiError,
  updateWorkspaceName,
} from "../lib/onboardingApi.js";

vi.mock("../lib/workspaceInvitationsApi.js", () => ({
  listWorkspaceInvitations: vi.fn(),
  createWorkspaceInvitation: vi.fn(),
  revokeWorkspaceInvitation: vi.fn(),
  acceptWorkspaceInvitation: vi.fn(),
}));

import {
  createWorkspaceInvitation,
  listWorkspaceInvitations,
  revokeWorkspaceInvitation,
} from "../lib/workspaceInvitationsApi.js";

const mockGetOnboarding = vi.mocked(getOnboarding);
const mockGetWorkspace = vi.mocked(getWorkspaceSettings);
const mockUpdateWorkspace = vi.mocked(updateWorkspaceName);
const mockListInvitations = vi.mocked(listWorkspaceInvitations);
const mockCreateInvitation = vi.mocked(createWorkspaceInvitation);
const mockRevokeInvitation = vi.mocked(revokeWorkspaceInvitation);

function makeAuth(updatePassword = vi.fn().mockResolvedValue({ error: null })): AuthContextValue {
  return {
    configured: true,
    session: {
      access_token: "test-token",
      user: { id: "00000000-0000-4000-8000-000000000001", email: "founder@acme.com" },
    } as unknown as Session,
    loading: false,
    signIn: vi.fn().mockResolvedValue(null),
    signUp: vi.fn().mockResolvedValue({ error: null, needsConfirmation: false }),
    signOut: vi.fn().mockResolvedValue(undefined),
    updatePassword,
  };
}

function completedState(overrides: Partial<OnboardingState> = {}): OnboardingState {
  return {
    status: "completed",
    currentStep: 5,
    companyId: "00000000-0000-4000-8000-000000000021",
    workspaceId: "00000000-0000-4000-8000-000000000011",
    workspaceName: "Acme Workspace",
    workspaceRole: "owner",
    profileInitialized: true,
    initializedAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:00:00.000Z",
    identity: {
      name: "Acme",
      websiteUrl: "https://acme.com/",
      industry: "SaaS",
      stage: "seed",
    },
    product: null,
    icp: null,
    marketing: null,
    social: null,
    attributes: {},
    ...overrides,
  };
}

function workspacePayload(role: WorkspaceSettings["role"] = "owner"): WorkspaceSettings {
  return {
    workspaceId: "00000000-0000-4000-8000-000000000011",
    workspaceName: "Acme Workspace",
    role,
    members: [
      {
        userId: "00000000-0000-4000-8000-000000000001",
        role: "owner",
        createdAt: "2026-12-10T00:00:00.000Z",
      },
      {
        userId: "00000000-0000-4000-8000-000000000004",
        role: "member",
        createdAt: "2026-12-11T00:00:00.000Z",
      },
    ],
  };
}

function renderSettings(auth: AuthContextValue = makeAuth()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <AuthContext.Provider value={auth}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <MemoryRouter initialEntries={["/settings"]}>
            <Routes>
              <Route path="/onboarding" element={<p>ONBOARDING_SENTINEL</p>} />
              <Route
                path="*"
                element={
                  <AppShell>
                    <SettingsPage />
                  </AppShell>
                }
              />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>
    </AuthContext.Provider>,
  );
}

function sampleInvitation(overrides: Partial<WorkspaceInvitation> = {}): WorkspaceInvitation {
  return {
    id: "00000000-0000-4000-8000-000000000091",
    workspaceId: "00000000-0000-4000-8000-000000000011",
    email: "teammate@acme.com",
    role: "member",
    status: "pending",
    invitedByUserId: null,
    expiresAt: "2026-12-21T00:00:00.000Z",
    acceptedAt: null,
    acceptedByUserId: null,
    revokedAt: null,
    createdAt: "2026-12-14T00:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetOnboarding.mockResolvedValue(completedState());
  mockGetWorkspace.mockResolvedValue(workspacePayload("owner"));
  mockListInvitations.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
});

describe("SettingsPage", () => {
  it("renders role, members, and allows owners to rename workspace and update password", async () => {
    const updatePassword = vi.fn().mockResolvedValue({ error: null });
    mockUpdateWorkspace.mockResolvedValue({
      ...workspacePayload("owner"),
      workspaceName: "Acme Growth Studio",
    });

    renderSettings(makeAuth(updatePassword));
    expect(await screen.findByText("00000000-0000-4000-8000-000000000004")).toBeInTheDocument();
    expect(screen.getByText("Acme Workspace")).toBeInTheDocument();

    const wsInput = screen.getByLabelText(/Workspace name/);
    fireEvent.change(wsInput, { target: { value: "Acme Growth Studio" } });
    fireEvent.click(screen.getByRole("button", { name: "Save workspace name" }));

    await waitFor(() => {
      expect(mockUpdateWorkspace).toHaveBeenCalledWith("test-token", "Acme Growth Studio");
    });

    fireEvent.change(screen.getByLabelText(/^New password/), { target: { value: "short" } });
    fireEvent.change(screen.getByLabelText(/Confirm new password/), { target: { value: "short" } });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(await screen.findByText("Password must be at least 8 characters.")).toBeInTheDocument();
    expect(updatePassword).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/^New password/), {
      target: { value: "strongerpass123" },
    });
    fireEvent.change(screen.getByLabelText(/Confirm new password/), {
      target: { value: "strongerpass123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    await waitFor(() => {
      expect(updatePassword).toHaveBeenCalledWith("strongerpass123");
    });
    expect(await screen.findByText("Your password has been updated.")).toBeInTheDocument();
  });

  it("hides workspace rename and invitation controls for non-admin members and viewers", async () => {
    mockGetOnboarding.mockResolvedValue(completedState({ workspaceRole: "viewer" }));
    mockGetWorkspace.mockResolvedValue(workspacePayload("viewer"));

    renderSettings();
    await screen.findByText("Acme Workspace");
    expect(screen.queryByRole("button", { name: "Save workspace name" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create invitation" })).not.toBeInTheDocument();
    expect(mockListInvitations).not.toHaveBeenCalled();
    expect(
      screen.getByText("Only workspace owners and admins can invite or revoke teammates."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit company context" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Update password" })).toBeInTheDocument();
  });

  it("allows owners to create invitations with a one-time link and revoke pending invitations", async () => {
    const pendingInvite = sampleInvitation({ email: "alex@acme.com", role: "admin" });
    mockListInvitations.mockResolvedValueOnce([]).mockResolvedValue([pendingInvite]);
    mockCreateInvitation.mockResolvedValue({
      invitation: pendingInvite,
      token: "secret_invite_token_value_12345",
    });
    mockRevokeInvitation.mockResolvedValue({
      ...pendingInvite,
      status: "revoked",
      revokedAt: "2026-12-14T01:00:00.000Z",
    });

    renderSettings();
    await screen.findByText("No workspace invitations created yet.");

    const roleSelect = screen.getByLabelText("Role");
    expect(roleSelect).toContainHTML('<option value="admin">Admin</option>');

    fireEvent.change(screen.getByLabelText(/Teammate email/), {
      target: { value: "alex@acme.com" },
    });
    fireEvent.change(roleSelect, { target: { value: "admin" } });
    fireEvent.click(screen.getByRole("button", { name: "Create invitation" }));

    await waitFor(() => {
      expect(mockCreateInvitation).toHaveBeenCalledWith("test-token", {
        email: "alex@acme.com",
        role: "admin",
      });
    });

    const linkInput = await screen.findByLabelText<HTMLInputElement>("One-time invitation link");
    expect(linkInput.value).toContain("/accept-invite?token=secret_invite_token_value_12345");
    expect(await screen.findByText("alex@acme.com")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Revoke" }));
    await waitFor(() => {
      expect(mockRevokeInvitation).toHaveBeenCalledWith("test-token", pendingInvite.id);
    });
  });

  it("omits admin role option when workspace manager is an admin rather than owner", async () => {
    mockGetOnboarding.mockResolvedValue(completedState({ workspaceRole: "admin" }));
    mockGetWorkspace.mockResolvedValue(workspacePayload("admin"));
    mockCreateInvitation.mockRejectedValue(
      new OnboardingApiError(403, "FORBIDDEN", "Only workspace owners can invite admins."),
    );

    renderSettings();
    const roleSelect = await screen.findByLabelText("Role");
    expect(roleSelect).not.toContainHTML('<option value="admin">Admin</option>');

    fireEvent.change(screen.getByLabelText(/Teammate email/), {
      target: { value: "viewer@acme.com" },
    });
    fireEvent.change(roleSelect, { target: { value: "viewer" } });
    fireEvent.click(screen.getByRole("button", { name: "Create invitation" }));

    expect(await screen.findByText("Only workspace owners can invite admins.")).toBeInTheDocument();
  });
});
