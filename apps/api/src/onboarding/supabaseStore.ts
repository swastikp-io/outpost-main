import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  AcceptWorkspaceInvitationResponseSchema,
  collectOnboardingCompletionIssues,
  CreateWorkspaceInvitationResponseSchema,
  OnboardingStateSchema,
  WorkspaceInvitationSchema,
  WorkspaceSettingsSchema,
  type AcceptWorkspaceInvitationResponse,
  type CreateWorkspaceInvitationInput,
  type CreateWorkspaceInvitationResponse,
  type OnboardingState,
  type OnboardingStepId,
  type WorkspaceInvitation,
  type WorkspaceRole,
  type WorkspaceSettings,
} from "@outpost/shared";
import { OnboardingDomainError } from "./errors.js";
import type { OnboardingStore, SaveOnboardingStepOptions } from "./store.js";

interface CompanyRow {
  id: string;
  workspace_id: string;
  name: string;
  website_url: string | null;
  description: string | null;
  industry: string | null;
  stage: string | null;
  onboarding_status: "not_started" | "in_progress" | "completed";
  current_step: number;
  profile_initialized: boolean;
  initialized_at: string | null;
  updated_at: string | null;
}

type ContextRow = Record<string, unknown> & { company_id: string; attributes: unknown };

interface RpcOnboardingPayload {
  workspaceId: string;
  workspaceRole: WorkspaceRole;
  workspaceName: string;
  company: CompanyRow | null;
  context: ContextRow | null;
}

interface EnsureWorkspacePayload {
  workspaceId: string;
  role: WorkspaceRole;
  workspaceName: string;
}

interface InvitationRow {
  id: string;
  workspace_id: string;
  email: string;
  role: string;
  invited_by_user_id: string | null;
  expires_at: string;
  accepted_at: string | null;
  accepted_by_user_id: string | null;
  revoked_at: string | null;
  created_at: string;
}

interface AcceptInvitationPayload {
  workspaceId: string;
  workspaceName: string;
  role: string;
  invitation: InvitationRow;
}

const DEFAULT_INVITATION_TTL_DAYS = 7;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function invitationStatus(row: InvitationRow, nowMs: number): WorkspaceInvitation["status"] {
  if (row.revoked_at) return "revoked";
  if (row.accepted_at) return "accepted";
  if (Date.parse(row.expires_at) <= nowMs) return "expired";
  return "pending";
}

function invitationFromRow(row: InvitationRow, nowMs = Date.now()): WorkspaceInvitation {
  const expiresAt = toIsoTimestamp(row.expires_at) ?? row.expires_at;
  const acceptedAt = toIsoTimestamp(row.accepted_at);
  const revokedAt = toIsoTimestamp(row.revoked_at);
  const createdAt = toIsoTimestamp(row.created_at) ?? row.created_at;
  return WorkspaceInvitationSchema.parse({
    id: row.id,
    workspaceId: row.workspace_id,
    email: row.email,
    role: row.role,
    status: invitationStatus(
      { ...row, expires_at: expiresAt, accepted_at: acceptedAt, revoked_at: revokedAt },
      nowMs,
    ),
    invitedByUserId: row.invited_by_user_id,
    expiresAt,
    acceptedAt,
    acceptedByUserId: row.accepted_by_user_id,
    revokedAt,
    createdAt,
  });
}

const SECTION_COLUMNS: Record<
  Exclude<OnboardingStepId, 1>,
  { field: string; column: string; kind: "text" | "list" }[]
> = {
  2: [
    { field: "linkedinUrl", column: "linkedin_url", kind: "text" },
    { field: "xUrl", column: "x_url", kind: "text" },
  ],
  3: [
    { field: "whatBuild", column: "what_build", kind: "text" },
    { field: "problemSolved", column: "problem_solved", kind: "text" },
    { field: "coreFeatures", column: "core_features", kind: "list" },
    { field: "customerBenefits", column: "customer_benefits", kind: "list" },
    { field: "differentiation", column: "differentiation", kind: "text" },
  ],
  4: [
    { field: "targetIndustries", column: "target_industries", kind: "list" },
    { field: "companySizes", column: "company_sizes", kind: "list" },
    { field: "geographicMarkets", column: "geographic_markets", kind: "list" },
    { field: "buyerRoles", column: "buyer_roles", kind: "list" },
    { field: "decisionMakers", column: "decision_makers", kind: "list" },
    { field: "customerPainPoints", column: "customer_pain_points", kind: "list" },
    { field: "purchaseTriggers", column: "purchase_triggers", kind: "list" },
  ],
  5: [
    { field: "positioning", column: "positioning", kind: "text" },
    { field: "competitors", column: "competitors", kind: "list" },
    { field: "marketingObjectives", column: "marketing_objectives", kind: "list" },
    { field: "acquisitionChannels", column: "acquisition_channels", kind: "list" },
    { field: "businessGoals", column: "business_goals", kind: "list" },
  ],
};

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

function toIsoTimestamp(value: string | null | undefined): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toISOString();
}

function mapOnboardingError(error: unknown): never {
  if (error instanceof OnboardingDomainError) throw error;
  if (isUniqueViolation(error)) {
    throw new OnboardingDomainError(
      "DUPLICATE_COMPANY",
      "A company with this name already exists in your workspace.",
    );
  }
  const rawCode =
    typeof error === "object" && error !== null && "code" in error
      ? (error as { code?: unknown }).code
      : undefined;
  const rawMessage =
    typeof error === "object" && error !== null && "message" in error
      ? (error as { message?: unknown }).message
      : undefined;
  const code = typeof rawCode === "string" || typeof rawCode === "number" ? String(rawCode) : "";
  const message = typeof rawMessage === "string" ? rawMessage : "";

  if (message.startsWith("INVITATION_NOT_FOUND:")) {
    throw new OnboardingDomainError(
      "INVITATION_NOT_FOUND",
      message.replace(/^INVITATION_NOT_FOUND:\s*/, "") || "Invitation was not found.",
    );
  }
  if (message.startsWith("INVITATION_REVOKED:")) {
    throw new OnboardingDomainError(
      "INVITATION_REVOKED",
      message.replace(/^INVITATION_REVOKED:\s*/, "") || "This invitation has been revoked.",
    );
  }
  if (message.startsWith("INVITATION_EXPIRED:")) {
    throw new OnboardingDomainError(
      "INVITATION_EXPIRED",
      message.replace(/^INVITATION_EXPIRED:\s*/, "") || "This invitation has expired.",
    );
  }
  if (message.startsWith("INVALID_TRANSITION:")) {
    throw new OnboardingDomainError(
      "INVALID_TRANSITION",
      message.replace(/^INVALID_TRANSITION:\s*/, "") || "Invitation transition is invalid.",
    );
  }
  if (message.startsWith("VALIDATION_FAILED:")) {
    throw new OnboardingDomainError(
      "VALIDATION_FAILED",
      message.replace(/^VALIDATION_FAILED:\s*/, "") || "Request failed validation.",
    );
  }
  if (message.startsWith("FORBIDDEN:") || code === "42501") {
    throw new OnboardingDomainError(
      "FORBIDDEN",
      message.replace(/^FORBIDDEN:\s*/, "") ||
        "Your workspace role is read-only and cannot modify company context.",
    );
  }
  if (message.startsWith("COMPANY_NOT_FOUND:") || code === "P0002") {
    throw new OnboardingDomainError(
      "COMPANY_NOT_FOUND",
      message.replace(/^COMPANY_NOT_FOUND:\s*/, "") || "No company exists yet.",
    );
  }
  if (message.startsWith("CONFLICT:")) {
    throw new OnboardingDomainError(
      "CONFLICT",
      message.replace(/^CONFLICT:\s*/, "") ||
        "Onboarding state was updated concurrently. Reload and retry.",
    );
  }
  if (message.startsWith("ONBOARDING_INCOMPLETE:")) {
    throw new OnboardingDomainError(
      "ONBOARDING_INCOMPLETE",
      message.replace(/^ONBOARDING_INCOMPLETE:\s*/, "") ||
        "Onboarding is incomplete. Resolve the highlighted fields and try again.",
    );
  }
  if (error instanceof Error) throw error;
  throw new Error(code ? `${code}: ${message}` : message || "Supabase onboarding request failed.");
}

function sectionRecordFromRow(
  row: ContextRow | null,
  step: Exclude<OnboardingStepId, 1>,
): Record<string, unknown> | null {
  if (!row) return null;
  const record: Record<string, unknown> = {};
  for (const { field, column, kind } of SECTION_COLUMNS[step]) {
    const value = row[column];
    if (kind === "text") {
      if (typeof value === "string" && value !== "") record[field] = value;
    } else if (Array.isArray(value) && value.length > 0) {
      record[field] = value;
    }
  }
  return Object.keys(record).length > 0 ? record : null;
}

function identityRecordFromRow(company: CompanyRow): Record<string, unknown> {
  const record: Record<string, unknown> = { name: company.name };
  if (company.website_url) record.websiteUrl = company.website_url;
  if (company.description) record.description = company.description;
  if (company.industry) record.industry = company.industry;
  if (company.stage) record.stage = company.stage;
  return record;
}

function stateFromPayload(payload: RpcOnboardingPayload): OnboardingState {
  const company = payload.company;
  if (!company) {
    return OnboardingStateSchema.parse({
      status: "not_started",
      currentStep: 1,
      companyId: null,
      workspaceId: payload.workspaceId,
      workspaceName: payload.workspaceName,
      workspaceRole: payload.workspaceRole,
      profileInitialized: false,
      initializedAt: null,
      updatedAt: null,
      identity: null,
      product: null,
      icp: null,
      marketing: null,
      social: null,
      attributes: {},
    });
  }
  const context = payload.context;
  const attributes =
    context && typeof context.attributes === "object" && context.attributes !== null
      ? (context.attributes as Record<string, unknown>)
      : {};
  return OnboardingStateSchema.parse({
    status: company.onboarding_status,
    currentStep: company.current_step,
    companyId: company.id,
    workspaceId: payload.workspaceId,
    workspaceName: payload.workspaceName,
    workspaceRole: payload.workspaceRole,
    profileInitialized: company.profile_initialized,
    initializedAt: toIsoTimestamp(company.initialized_at),
    updatedAt: toIsoTimestamp(company.updated_at),
    identity: identityRecordFromRow(company),
    product: sectionRecordFromRow(context, 3),
    icp: sectionRecordFromRow(context, 4),
    marketing: sectionRecordFromRow(context, 5),
    social: sectionRecordFromRow(context, 2),
    attributes,
  });
}

/**
 * Supabase-backed onboarding store. Runs with the service-role client and
 * executes atomic PostgreSQL RPC functions (`ensure_user_workspace`,
 * `load_onboarding_state`, `save_onboarding_step`, `complete_onboarding`) so
 * tenant provisioning, step persistence + progress updates, and idempotent
 * completion commit transactionally without client-supplied tenant ids.
 */
export class SupabaseOnboardingStore implements OnboardingStore {
  constructor(private readonly client: SupabaseClient) {}

  private async callRpc<T>(fnName: string, params: Record<string, unknown>): Promise<T> {
    const { data, error } = (await this.client.rpc(fnName, params)) as {
      data: unknown;
      error: unknown;
    };
    if (error) mapOnboardingError(error);
    return data as T;
  }

  private resolveMembership(userId: string): Promise<EnsureWorkspacePayload> {
    return this.callRpc<EnsureWorkspacePayload>("ensure_user_workspace", {
      p_user_id: userId,
    });
  }

  async load(userId: string): Promise<OnboardingState> {
    const payload = await this.callRpc<RpcOnboardingPayload>("load_onboarding_state", {
      p_user_id: userId,
    });
    return stateFromPayload(payload);
  }

  async saveStep(
    userId: string,
    step: OnboardingStepId,
    data: Record<string, unknown>,
    presentKeys: readonly string[],
    options?: SaveOnboardingStepOptions,
  ): Promise<OnboardingState> {
    const payload = await this.callRpc<RpcOnboardingPayload>("save_onboarding_step", {
      p_user_id: userId,
      p_step: step,
      p_data: data,
      p_present_keys: [...presentKeys],
      p_expected_updated_at: options?.expectedUpdatedAt ?? null,
    });
    return stateFromPayload(payload);
  }

  async complete(userId: string): Promise<OnboardingState> {
    const state = await this.load(userId);
    if (state.workspaceRole === "viewer") {
      throw new OnboardingDomainError(
        "FORBIDDEN",
        "Your workspace role is read-only and cannot complete onboarding.",
      );
    }
    if (!state.companyId || !state.workspaceId) {
      throw new OnboardingDomainError(
        "COMPANY_NOT_FOUND",
        "No company exists yet. Complete step 1 first.",
      );
    }
    const issues = collectOnboardingCompletionIssues(state);
    if (issues.length > 0) {
      throw new OnboardingDomainError(
        "ONBOARDING_INCOMPLETE",
        "Onboarding is incomplete. Resolve the highlighted fields and try again.",
        issues,
      );
    }

    const payload = await this.callRpc<RpcOnboardingPayload>("complete_onboarding", {
      p_user_id: userId,
    });
    return stateFromPayload(payload);
  }

  async getWorkspaceSettings(userId: string): Promise<WorkspaceSettings> {
    const { workspaceId, role, workspaceName } = await this.resolveMembership(userId);
    const membersResult = await this.client
      .from("workspace_members")
      .select("user_id, role, created_at")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: true });
    if (membersResult.error) throw membersResult.error;
    return WorkspaceSettingsSchema.parse({
      workspaceId,
      workspaceName,
      role,
      members: (membersResult.data as { user_id: string; role: string; created_at: string }[]).map(
        (row) => ({
          userId: row.user_id,
          role: row.role,
          createdAt: toIsoTimestamp(row.created_at) ?? row.created_at,
        }),
      ),
    });
  }

  async updateWorkspaceName(userId: string, workspaceName: string): Promise<WorkspaceSettings> {
    const { workspaceId, role } = await this.resolveMembership(userId);
    if (role !== "owner" && role !== "admin") {
      throw new OnboardingDomainError(
        "FORBIDDEN",
        "Only workspace owners or admins can update workspace settings.",
      );
    }
    const updated = await this.client
      .from("workspaces")
      .update({ name: workspaceName })
      .eq("id", workspaceId)
      .select("id")
      .single();
    if (updated.error) throw updated.error;

    const companyResult = await this.client
      .from("companies")
      .select("id")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (companyResult.error) throw companyResult.error;

    const audit = await this.client.from("audit_logs").insert({
      workspace_id: workspaceId,
      company_id: (companyResult.data as { id?: string } | null)?.id ?? null,
      actor_user_id: userId,
      action: "workspace.renamed",
      metadata: {
        resourceType: "workspace",
        resourceId: workspaceId,
        workspaceName,
      },
    });
    if (audit.error) throw audit.error;
    return this.getWorkspaceSettings(userId);
  }

  async listInvitations(userId: string): Promise<WorkspaceInvitation[]> {
    const { workspaceId, role } = await this.resolveMembership(userId);
    if (role !== "owner" && role !== "admin") {
      throw new OnboardingDomainError(
        "FORBIDDEN",
        "Only workspace owners or admins can view workspace invitations.",
      );
    }
    const result = await this.client
      .from("workspace_invitations")
      .select(
        "id, workspace_id, email, role, invited_by_user_id, expires_at, accepted_at, accepted_by_user_id, revoked_at, created_at",
      )
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false });
    if (result.error) throw result.error;
    return (result.data as InvitationRow[]).map((row) => invitationFromRow(row));
  }

  async createInvitation(
    userId: string,
    input: CreateWorkspaceInvitationInput,
  ): Promise<CreateWorkspaceInvitationResponse> {
    const token = randomBytes(32).toString("base64url");
    const tokenHash = hashInvitationToken(token);
    const ttlDays = input.expiresInDays ?? DEFAULT_INVITATION_TTL_DAYS;
    const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000).toISOString();

    const row = await this.callRpc<InvitationRow>("create_workspace_invitation", {
      p_actor_user_id: userId,
      p_email: input.email,
      p_role: input.role,
      p_token_hash: tokenHash,
      p_expires_at: expiresAt,
    });
    return CreateWorkspaceInvitationResponseSchema.parse({
      invitation: invitationFromRow(row),
      token,
    });
  }

  async revokeInvitation(userId: string, invitationId: string): Promise<WorkspaceInvitation> {
    if (!UUID_PATTERN.test(invitationId)) {
      throw new OnboardingDomainError("INVITATION_NOT_FOUND", "Invitation was not found.");
    }
    const row = await this.callRpc<InvitationRow>("revoke_workspace_invitation", {
      p_actor_user_id: userId,
      p_invitation_id: invitationId,
    });
    return invitationFromRow(row);
  }

  async acceptInvitation(
    userId: string,
    userEmail: string | null,
    token: string,
  ): Promise<AcceptWorkspaceInvitationResponse> {
    const tokenHash = hashInvitationToken(token);
    const payload = await this.callRpc<AcceptInvitationPayload>("accept_workspace_invitation", {
      p_user_id: userId,
      p_user_email: userEmail ?? "",
      p_token_hash: tokenHash,
    });
    return AcceptWorkspaceInvitationResponseSchema.parse({
      workspaceId: payload.workspaceId,
      workspaceName: payload.workspaceName,
      role: payload.role,
      invitation: invitationFromRow(payload.invitation),
    });
  }
}
