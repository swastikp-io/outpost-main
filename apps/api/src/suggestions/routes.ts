import type { Context, Hono } from "hono";
import { SuggestionListResponseSchema, SuggestionSchema } from "@outpost/shared";
import { WorkflowDomainError } from "../workflows/repository.js";
import type { AuthVerifier } from "../onboarding/auth.js";
import { OnboardingDomainError } from "../onboarding/errors.js";
import type { SuggestionService } from "./service.js";

export interface SuggestionRoutesDeps {
  service?: SuggestionService | undefined;
  auth?: AuthVerifier | undefined;
}

type SuggestionContext = Context<{ Variables: { requestId: string } }>;

const ERROR_STATUS: Record<WorkflowDomainError["code"], number> = {
  VALIDATION_FAILED: 400,
  FORBIDDEN: 403,
  COMPANY_NOT_FOUND: 404,
  WORKFLOW_NOT_FOUND: 404,
  INVALID_TRANSITION: 409,
};

const ListResponseSchema = SuggestionListResponseSchema;

export function registerSuggestionRoutes(
  app: Hono<{ Variables: { requestId: string } }>,
  deps: SuggestionRoutesDeps,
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

  function handleDomainError(c: SuggestionContext, error: WorkflowDomainError): Response {
    const details = error.issues !== undefined ? { issues: error.issues } : undefined;
    return c.json(
      errorBody(error.code, error.message, c.get("requestId"), details),
      ERROR_STATUS[error.code] as 400,
    );
  }

  async function requireUser(
    c: SuggestionContext,
  ): Promise<{ userId: string; service: SuggestionService } | Response> {
    const requestId = c.get("requestId");
    if (!deps.service || !deps.auth) {
      return c.json(
        errorBody(
          "SUGGESTIONS_NOT_CONFIGURED",
          "Suggestions are not configured on this server.",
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
      return { userId: user.userId, service: deps.service };
    } catch (error) {
      if (error instanceof OnboardingDomainError) {
        return c.json(errorBody("UNAUTHORIZED", error.message, requestId), 401);
      }
      throw error;
    }
  }

  app.get("/api/v1/suggestions", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    try {
      const paged = await user.service.listSuggestionsPaged(user.userId, c.req.query());
      return c.json(ListResponseSchema.parse(paged), 200);
    } catch (error) {
      if (error instanceof WorkflowDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.post("/api/v1/suggestions/refresh", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    try {
      const suggestions = await user.service.refreshSuggestions(user.userId);
      return c.json(ListResponseSchema.parse({ suggestions }), 200);
    } catch (error) {
      if (error instanceof WorkflowDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  const actions = [
    {
      suffix: "dismiss",
      run: (s: SuggestionService, u: string, id: string) => s.dismissSuggestion(u, id),
    },
    {
      suffix: "complete",
      run: (s: SuggestionService, u: string, id: string) => s.completeSuggestion(u, id),
    },
  ] as const;

  for (const action of actions) {
    app.post(`/api/v1/suggestions/:id/${action.suffix}`, async (c) => {
      const user = await requireUser(c);
      if (user instanceof Response) return user;
      try {
        const suggestion = await action.run(user.service, user.userId, c.req.param("id"));
        return c.json(SuggestionSchema.parse(suggestion), 200);
      } catch (error) {
        if (error instanceof WorkflowDomainError) return handleDomainError(c, error);
        throw error;
      }
    });
  }
}
