import { randomUUID } from "node:crypto";
import type { Context, Hono } from "hono";
import { SPECIALIST_IDS, type OnboardingState, type SpecialistId } from "@outpost/shared";
import { z } from "zod";
import type { AuthVerifier } from "../onboarding/auth.js";
import { OnboardingDomainError } from "../onboarding/errors.js";
import type { OnboardingStore } from "../onboarding/store.js";
import { AgentsClientError, type AgentsClientLike } from "./client.js";

export interface AgentsRoutesDeps {
  client?: AgentsClientLike | undefined;
  auth?: AuthVerifier | undefined;
  onboarding?: OnboardingStore | undefined;
}

type AgentsContext = Context<{ Variables: { requestId: string } }>;

const ExecuteBodySchema = z.object({
  taskId: z.string().min(1).optional(),
  taskType: z.string().min(1),
  structuredInput: z.record(z.string(), z.unknown()).default({}),
  evidenceReferences: z.array(z.string()).optional(),
});

/** Maps onboarding state sections to the Python snake_case context reference. */
export function contextReferenceFromState(
  state: OnboardingState,
  evidenceReferences: string[] = [],
): Record<string, unknown> {
  return {
    company_name: state.identity?.name ?? null,
    industry: state.identity?.industry ?? null,
    stage: state.identity?.stage ?? null,
    description: state.identity?.description ?? null,
    product: state.product
      ? {
          what_build: state.product.whatBuild ?? null,
          problem_solved: state.product.problemSolved ?? null,
          core_features: state.product.coreFeatures ?? [],
          customer_benefits: state.product.customerBenefits ?? [],
          differentiation: state.product.differentiation ?? null,
        }
      : null,
    icp: state.icp
      ? {
          target_industries: state.icp.targetIndustries ?? [],
          company_sizes: state.icp.companySizes ?? [],
          geographic_markets: state.icp.geographicMarkets ?? [],
          buyer_roles: state.icp.buyerRoles ?? [],
          decision_makers: state.icp.decisionMakers ?? [],
          customer_pain_points: state.icp.customerPainPoints ?? [],
          purchase_triggers: state.icp.purchaseTriggers ?? [],
        }
      : null,
    marketing: state.marketing
      ? {
          positioning: state.marketing.positioning ?? null,
          competitors: state.marketing.competitors ?? [],
          marketing_objectives: state.marketing.marketingObjectives ?? [],
          acquisition_channels: state.marketing.acquisitionChannels ?? [],
          business_goals: state.marketing.businessGoals ?? [],
        }
      : null,
    evidence_references: evidenceReferences,
  };
}

export function registerAgentsRoutes(
  app: Hono<{ Variables: { requestId: string } }>,
  deps: AgentsRoutesDeps,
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

  async function requireUser(
    c: AgentsContext,
  ): Promise<{ userId: string; client: AgentsClientLike } | Response> {
    const requestId = c.get("requestId");
    if (!deps.client || !deps.auth || !deps.onboarding) {
      return c.json(
        errorBody(
          "AGENTS_NOT_CONFIGURED",
          "The agents service client is not configured on this server.",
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
      return { userId: user.userId, client: deps.client };
    } catch (error) {
      if (error instanceof OnboardingDomainError) {
        return c.json(errorBody("UNAUTHORIZED", error.message, requestId), 401);
      }
      throw error;
    }
  }

  function handleAgentsError(c: AgentsContext, error: unknown): Response {
    if (error instanceof AgentsClientError) {
      const status = error.status >= 400 && error.status < 600 ? error.status : 502;
      return c.json(
        errorBody("AGENTS_UNAVAILABLE", error.message, c.get("requestId")),
        status as 502,
      );
    }
    throw error;
  }

  app.get("/api/v1/agents/specialists", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    try {
      const specialists = await user.client.listSpecialists();
      return c.json({ specialists }, 200);
    } catch (error) {
      return handleAgentsError(c, error);
    }
  });

  app.post("/api/v1/agents/:id/execute", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    const requestId = c.get("requestId");
    const specialistId = c.req.param("id");
    if (!(SPECIALIST_IDS as readonly string[]).includes(specialistId)) {
      return c.json(errorBody("VALIDATION_FAILED", "Unknown specialist id.", requestId), 400);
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
    const parsed = ExecuteBodySchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        errorBody("VALIDATION_FAILED", "Execution request failed validation.", requestId, {
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        }),
        400,
      );
    }

    const onboarding = deps.onboarding;
    if (!onboarding) {
      return c.json(
        errorBody("AGENTS_NOT_CONFIGURED", "Onboarding store unavailable.", requestId),
        503,
      );
    }
    const state = await onboarding.load(user.userId);
    if (!state.companyId) {
      return c.json(
        errorBody("COMPANY_NOT_FOUND", "No company exists for this user yet.", requestId),
        404,
      );
    }

    try {
      const result = await user.client.execute(specialistId as SpecialistId, {
        companyId: state.companyId,
        taskId: parsed.data.taskId ?? randomUUID(),
        taskType: parsed.data.taskType,
        structuredInput: parsed.data.structuredInput,
        companyContextReference: contextReferenceFromState(
          state,
          parsed.data.evidenceReferences ?? [],
        ),
        executionMetadata: { source: "outpost-api" },
      });
      return c.json(result, 200);
    } catch (error) {
      return handleAgentsError(c, error);
    }
  });
}
