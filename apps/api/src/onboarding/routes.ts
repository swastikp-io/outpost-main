import type { Context, Hono } from "hono";
import {
  AcceptWorkspaceInvitationInputSchema,
  AcceptWorkspaceInvitationResponseSchema,
  CreateWorkspaceInvitationInputSchema,
  CreateWorkspaceInvitationResponseSchema,
  getOnboardingStepSchema,
  ONBOARDING_STEP_IDS,
  OnboardingStateSchema,
  UpdateWorkspaceSettingsInputSchema,
  WebsiteAutofillInputSchema,
  WebsiteAutofillResultSchema,
  WorkspaceInvitationListResponseSchema,
  WorkspaceInvitationSchema,
  WorkspaceSettingsSchema,
  type OnboardingStepId,
  type WebsiteAutofillResult,
} from "@outpost/shared";
import type { AuthVerifier } from "./auth.js";
import { fetchWebsiteMetadata } from "./autofill.js";
import { OnboardingDomainError } from "./errors.js";
import type { OnboardingStore } from "./store.js";

export interface OnboardingDeps {
  store?: OnboardingStore;
  auth?: AuthVerifier;
  /** Website metadata fetcher; defaults to the SSRF-guarded deterministic parser. */
  autofill?: ((websiteUrl: string) => Promise<WebsiteAutofillResult>) | undefined;
}

const MAX_BODY_BYTES = 32 * 1024;

const DOMAIN_ERROR_STATUS: Record<
  OnboardingDomainError["code"],
  400 | 401 | 403 | 404 | 409 | 410 | 422
> = {
  VALIDATION_FAILED: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  INVITATION_NOT_FOUND: 404,
  COMPANY_NOT_FOUND: 409,
  DUPLICATE_COMPANY: 409,
  CONFLICT: 409,
  INVALID_TRANSITION: 409,
  INVITATION_REVOKED: 409,
  INVITATION_EXPIRED: 410,
  ONBOARDING_INCOMPLETE: 422,
};

function isStepId(value: string): value is `${OnboardingStepId}` {
  return (ONBOARDING_STEP_IDS as readonly number[]).includes(Number(value));
}

type OnboardingContext = Context<{ Variables: { requestId: string } }>;

export function registerOnboardingRoutes(
  app: Hono<{ Variables: { requestId: string } }>,
  deps: OnboardingDeps,
): void {
  const unavailable = (c: OnboardingContext, requestId: string) =>
    c.json(
      {
        error: {
          code: "SUPABASE_NOT_CONFIGURED",
          message:
            "Onboarding storage is not configured. Set SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY for apps/api.",
          requestId,
        },
      },
      503,
    );

  const errorBody = (code: string, message: string, requestId: string, details?: unknown) => ({
    error: {
      code,
      message,
      requestId,
      ...(details !== undefined ? { details } : {}),
    },
  });

  async function requireUser(
    c: OnboardingContext,
  ): Promise<{ userId: string; email: string | null; store: OnboardingStore } | Response> {
    const requestId = c.get("requestId");
    const { store, auth } = deps;
    if (!store || !auth) return unavailable(c, requestId);
    const header = c.req.header("authorization") ?? "";
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    if (!match) {
      return c.json(errorBody("UNAUTHORIZED", "Missing Bearer access token.", requestId), 401);
    }
    try {
      const user = await auth.verifyAccessToken(match[1] ?? "");
      return { userId: user.userId, email: user.email, store };
    } catch (error) {
      if (error instanceof OnboardingDomainError) {
        return c.json(errorBody(error.code, error.message, requestId), 401);
      }
      throw error;
    }
  }

  function handleDomainError(c: OnboardingContext, error: OnboardingDomainError): Response {
    const details = error.issues !== undefined ? { issues: error.issues } : undefined;
    return c.json(
      errorBody(error.code, error.message, c.get("requestId"), details),
      DOMAIN_ERROR_STATUS[error.code],
    );
  }

  app.get("/api/v1/onboarding", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    try {
      const state = await user.store.load(user.userId);
      return c.json(OnboardingStateSchema.parse(state), 200);
    } catch (error) {
      if (error instanceof OnboardingDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.post("/api/v1/onboarding/autofill-website", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    const requestId = c.get("requestId");

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(
        errorBody("VALIDATION_FAILED", "Request body must be valid JSON.", requestId),
        400,
      );
    }
    const parsed = WebsiteAutofillInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        errorBody("VALIDATION_FAILED", "Website URL is invalid.", requestId, {
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        }),
        400,
      );
    }

    const fetcher = deps.autofill ?? fetchWebsiteMetadata;
    const result = await fetcher(parsed.data.websiteUrl).catch(() => ({
      suggestedName: null,
      suggestedDescription: null,
      suggestedLinkedinUrl: null,
      suggestedXUrl: null,
    }));
    return c.json(WebsiteAutofillResultSchema.parse(result), 200);
  });

  app.get("/api/v1/company", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    try {
      const state = await user.store.load(user.userId);
      if (!state.companyId) {
        return c.json(
          errorBody(
            "COMPANY_NOT_FOUND",
            "No company has been created for this user yet.",
            c.get("requestId"),
          ),
          404,
        );
      }
      return c.json(OnboardingStateSchema.parse(state), 200);
    } catch (error) {
      if (error instanceof OnboardingDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.put("/api/v1/onboarding/steps/:step", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    const requestId = c.get("requestId");

    const stepParam = c.req.param("step");
    if (!isStepId(stepParam)) {
      return c.json(
        errorBody("VALIDATION_FAILED", "Step must be an integer between 1 and 5.", requestId),
        400,
      );
    }
    const step = Number(stepParam) as OnboardingStepId;

    const contentLength = Number(c.req.header("content-length") ?? "0");
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      return c.json(errorBody("PAYLOAD_TOO_LARGE", "Request body is too large.", requestId), 413);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(
        errorBody("VALIDATION_FAILED", "Request body must be valid JSON.", requestId),
        400,
      );
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return c.json(
        errorBody("VALIDATION_FAILED", "Request body must be a JSON object.", requestId),
        400,
      );
    }

    const schema = getOnboardingStepSchema(step, "draft");
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        errorBody("VALIDATION_FAILED", "Step data failed validation.", requestId, {
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        }),
        400,
      );
    }

    const expectedUpdatedAtHeader = c.req.header("x-expected-updated-at")?.trim();
    if (expectedUpdatedAtHeader !== undefined && expectedUpdatedAtHeader !== "") {
      if (Number.isNaN(Date.parse(expectedUpdatedAtHeader))) {
        return c.json(
          errorBody(
            "VALIDATION_FAILED",
            "x-expected-updated-at header must be a valid ISO timestamp.",
            requestId,
          ),
          400,
        );
      }
    }

    try {
      const saveOptions =
        expectedUpdatedAtHeader && expectedUpdatedAtHeader !== ""
          ? { expectedUpdatedAt: new Date(expectedUpdatedAtHeader).toISOString() }
          : undefined;
      const state = await user.store.saveStep(
        user.userId,
        step,
        parsed.data as Record<string, unknown>,
        Object.keys(body),
        saveOptions,
      );
      return c.json(OnboardingStateSchema.parse(state), 200);
    } catch (error) {
      if (error instanceof OnboardingDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.post("/api/v1/onboarding/complete", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    try {
      const state = await user.store.complete(user.userId);
      return c.json(OnboardingStateSchema.parse(state), 200);
    } catch (error) {
      if (error instanceof OnboardingDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.get("/api/v1/workspace", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    if (!user.store.getWorkspaceSettings) {
      return unavailable(c, c.get("requestId"));
    }
    try {
      const settings = await user.store.getWorkspaceSettings(user.userId);
      return c.json(WorkspaceSettingsSchema.parse(settings), 200);
    } catch (error) {
      if (error instanceof OnboardingDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.patch("/api/v1/workspace", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    if (!user.store.updateWorkspaceName) {
      return unavailable(c, c.get("requestId"));
    }
    const requestId = c.get("requestId");
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(
        errorBody("VALIDATION_FAILED", "Request body must be valid JSON.", requestId),
        400,
      );
    }
    const parsed = UpdateWorkspaceSettingsInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        errorBody("VALIDATION_FAILED", "Workspace update failed validation.", requestId, {
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        }),
        400,
      );
    }
    try {
      const settings = await user.store.updateWorkspaceName(user.userId, parsed.data.workspaceName);
      return c.json(WorkspaceSettingsSchema.parse(settings), 200);
    } catch (error) {
      if (error instanceof OnboardingDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.get("/api/v1/workspace/invitations", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    if (!user.store.listInvitations) {
      return unavailable(c, c.get("requestId"));
    }
    try {
      const invitations = await user.store.listInvitations(user.userId);
      return c.json(WorkspaceInvitationListResponseSchema.parse({ invitations }), 200);
    } catch (error) {
      if (error instanceof OnboardingDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.post("/api/v1/workspace/invitations", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    if (!user.store.createInvitation) {
      return unavailable(c, c.get("requestId"));
    }
    const requestId = c.get("requestId");
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(
        errorBody("VALIDATION_FAILED", "Request body must be valid JSON.", requestId),
        400,
      );
    }
    const parsed = CreateWorkspaceInvitationInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        errorBody("VALIDATION_FAILED", "Invitation failed validation.", requestId, {
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        }),
        400,
      );
    }
    try {
      const created = await user.store.createInvitation(user.userId, parsed.data);
      return c.json(CreateWorkspaceInvitationResponseSchema.parse(created), 201);
    } catch (error) {
      if (error instanceof OnboardingDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.post("/api/v1/workspace/invitations/accept", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    if (!user.store.acceptInvitation) {
      return unavailable(c, c.get("requestId"));
    }
    const requestId = c.get("requestId");
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(
        errorBody("VALIDATION_FAILED", "Request body must be valid JSON.", requestId),
        400,
      );
    }
    const parsed = AcceptWorkspaceInvitationInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        errorBody("VALIDATION_FAILED", "Invitation token is required.", requestId, {
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        }),
        400,
      );
    }
    try {
      const accepted = await user.store.acceptInvitation(
        user.userId,
        user.email,
        parsed.data.token,
      );
      return c.json(AcceptWorkspaceInvitationResponseSchema.parse(accepted), 200);
    } catch (error) {
      if (error instanceof OnboardingDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.post("/api/v1/workspace/invitations/:id/revoke", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    if (!user.store.revokeInvitation) {
      return unavailable(c, c.get("requestId"));
    }
    try {
      const revoked = await user.store.revokeInvitation(user.userId, c.req.param("id"));
      return c.json(WorkspaceInvitationSchema.parse(revoked), 200);
    } catch (error) {
      if (error instanceof OnboardingDomainError) return handleDomainError(c, error);
      throw error;
    }
  });
}
