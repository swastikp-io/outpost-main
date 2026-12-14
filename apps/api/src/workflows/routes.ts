import type { Context, Hono } from "hono";
import { WorkflowStatusSchema, WorkflowTypeSchema } from "@outpost/shared";
import { z } from "zod";
import { WorkflowDomainError } from "./repository.js";
import type { WorkflowOrchestrator } from "./orchestrator.js";
import type { AuthVerifier } from "../onboarding/auth.js";
import { OnboardingDomainError } from "../onboarding/errors.js";

const ListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  status: WorkflowStatusSchema.optional(),
  workflowType: WorkflowTypeSchema.optional(),
});

export interface WorkflowRoutesDeps {
  orchestrator?: WorkflowOrchestrator | undefined;
  auth?: AuthVerifier | undefined;
}

type WorkflowContext = Context<{ Variables: { requestId: string } }>;

const ERROR_STATUS: Record<WorkflowDomainError["code"], number> = {
  VALIDATION_FAILED: 400,
  FORBIDDEN: 403,
  COMPANY_NOT_FOUND: 404,
  WORKFLOW_NOT_FOUND: 404,
  INVALID_TRANSITION: 409,
};

export function registerWorkflowRoutes(
  app: Hono<{ Variables: { requestId: string } }>,
  deps: WorkflowRoutesDeps,
): void {
  function errorBody(code: string, message: string, requestId: string, details?: unknown) {
    return {
      error: {
        code,
        message,
        requestId,
        ...(details !== undefined ? { details } : {}),
      },
    };
  }

  function handleDomainError(c: WorkflowContext, error: WorkflowDomainError): Response {
    const details = error.issues !== undefined ? { issues: error.issues } : undefined;
    return c.json(
      errorBody(error.code, error.message, c.get("requestId"), details),
      ERROR_STATUS[error.code] as 400,
    );
  }

  async function requireUser(
    c: WorkflowContext,
  ): Promise<{ userId: string; orchestrator: WorkflowOrchestrator } | Response> {
    const requestId = c.get("requestId");
    if (!deps.orchestrator || !deps.auth) {
      return c.json(
        errorBody(
          "WORKFLOWS_NOT_CONFIGURED",
          "Workflow orchestration is not configured.",
          requestId,
        ),
        503,
      );
    }
    const header = c.req.header("authorization") ?? "";
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    if (!match) {
      return c.json(errorBody("UNAUTHORIZED", "Missing Bearer access token.", requestId), 401);
    }
    try {
      const user = await deps.auth.verifyAccessToken(match[1] ?? "");
      return { userId: user.userId, orchestrator: deps.orchestrator };
    } catch (error) {
      if (error instanceof OnboardingDomainError) {
        return c.json(errorBody("UNAUTHORIZED", error.message, requestId), 401);
      }
      throw error;
    }
  }

  async function readJsonBody(c: WorkflowContext): Promise<Record<string, unknown> | Response> {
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
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return c.json(
        errorBody("VALIDATION_FAILED", "Request body must be a JSON object.", requestId),
        400,
      );
    }
    return body as Record<string, unknown>;
  }

  app.get("/api/v1/workflows/definitions", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    return c.json({ definitions: user.orchestrator.listDefinitions() }, 200);
  });

  app.get("/api/v1/workflows", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    const rawLimit = c.req.query("limit");
    const rawStatus = c.req.query("status");
    const rawType = c.req.query("workflowType");
    const parsed = ListQuerySchema.safeParse({
      ...(rawLimit !== undefined && rawLimit !== "" ? { limit: rawLimit } : {}),
      ...(rawStatus !== undefined && rawStatus !== "" ? { status: rawStatus } : {}),
      ...(rawType !== undefined && rawType !== "" ? { workflowType: rawType } : {}),
    });
    if (!parsed.success) {
      return c.json(
        errorBody("VALIDATION_FAILED", "Invalid workflow list filters.", c.get("requestId"), {
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        }),
        400,
      );
    }
    try {
      const runs = await user.orchestrator.listWorkflows(user.userId, parsed.data);
      return c.json({ runs }, 200);
    } catch (error) {
      if (error instanceof WorkflowDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.post("/api/v1/workflows", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    const body = await readJsonBody(c);
    if (body instanceof Response) return body;
    try {
      const snapshot = await user.orchestrator.createWorkflow(user.userId, body);
      return c.json(snapshot, snapshot.run.status === "planned" ? 201 : 200);
    } catch (error) {
      if (error instanceof WorkflowDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.get("/api/v1/workflows/:id", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    try {
      return c.json(await user.orchestrator.getStatus(user.userId, c.req.param("id")), 200);
    } catch (error) {
      if (error instanceof WorkflowDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.get("/api/v1/workflows/:id/results", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    try {
      return c.json(await user.orchestrator.getResults(user.userId, c.req.param("id")), 200);
    } catch (error) {
      if (error instanceof WorkflowDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  const actions = [
    {
      suffix: "pause",
      run: (o: WorkflowOrchestrator, u: string, id: string) => o.pauseWorkflow(u, id),
    },
    {
      suffix: "cancel",
      run: (o: WorkflowOrchestrator, u: string, id: string) => o.cancelWorkflow(u, id),
    },
  ] as const;

  for (const action of actions) {
    app.post(`/api/v1/workflows/:id/${action.suffix}`, async (c) => {
      const user = await requireUser(c);
      if (user instanceof Response) return user;
      try {
        const snapshot = await action.run(user.orchestrator, user.userId, c.req.param("id"));
        return c.json(snapshot, 200);
      } catch (error) {
        if (error instanceof WorkflowDomainError) return handleDomainError(c, error);
        throw error;
      }
    });
  }

  app.post("/api/v1/workflows/:id/resume", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    let body: Record<string, unknown> = {};
    const parsed = await readJsonBody(c).catch(() => ({}));
    if (!(parsed instanceof Response)) body = parsed;
    const approved = typeof body.approved === "boolean" ? body.approved : undefined;
    const note = typeof body.note === "string" ? body.note : undefined;
    try {
      const snapshot = await user.orchestrator.resumeWorkflow(user.userId, c.req.param("id"), {
        ...(approved !== undefined ? { approved } : {}),
        ...(note !== undefined ? { note } : {}),
      });
      return c.json(snapshot, 200);
    } catch (error) {
      if (error instanceof WorkflowDomainError) return handleDomainError(c, error);
      throw error;
    }
  });
}
