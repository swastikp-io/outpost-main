import type { Context, Hono } from "hono";
import { z } from "zod";
import {
  AnalyticsOverviewSchema,
  ChannelListResponseSchema,
  ChannelPerformanceSchema,
  ExperimentListResponseSchema,
  ExperimentResultSchema,
  ExperimentVariantSchema,
  MarketingExperimentSchema,
  MarketingMetricSchema,
  MarketingProjectSchema,
  MetricListResponseSchema,
  MetricSnapshotSchema,
  ProjectListResponseSchema,
  ProjectPerformanceSchema,
  SnapshotListResponseSchema,
} from "@outpost/shared";
import { WorkflowDomainError } from "../workflows/repository.js";
import type { AuthVerifier } from "../onboarding/auth.js";
import { OnboardingDomainError } from "../onboarding/errors.js";
import type { AnalyticsService } from "./service.js";

export interface AnalyticsRoutesDeps {
  service?: AnalyticsService | undefined;
  auth?: AuthVerifier | undefined;
}

type AnalyticsContext = Context<{ Variables: { requestId: string } }>;

const ERROR_STATUS: Record<WorkflowDomainError["code"], number> = {
  VALIDATION_FAILED: 400,
  FORBIDDEN: 403,
  COMPANY_NOT_FOUND: 404,
  WORKFLOW_NOT_FOUND: 404,
  INVALID_TRANSITION: 409,
};

const SnapshotRangeSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export function registerAnalyticsRoutes(
  app: Hono<{ Variables: { requestId: string } }>,
  deps: AnalyticsRoutesDeps,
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

  function handleDomainError(c: AnalyticsContext, error: WorkflowDomainError): Response {
    const details = error.issues !== undefined ? { issues: error.issues } : undefined;
    return c.json(
      errorBody(error.code, error.message, c.get("requestId"), details),
      ERROR_STATUS[error.code] as 400,
    );
  }

  async function requireUser(
    c: AnalyticsContext,
  ): Promise<{ userId: string; service: AnalyticsService } | Response> {
    const requestId = c.get("requestId");
    if (!deps.service || !deps.auth) {
      return c.json(
        errorBody(
          "ANALYTICS_NOT_CONFIGURED",
          "Analytics is not configured on this server.",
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

  async function readJsonBody(c: AnalyticsContext): Promise<Record<string, unknown> | Response> {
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

  type Handler = (
    c: AnalyticsContext,
    userId: string,
    service: AnalyticsService,
  ) => Promise<Response>;

  function route(method: "get" | "post" | "put", path: string, handler: Handler): void {
    const run = async (c: AnalyticsContext) => {
      const user = await requireUser(c);
      if (user instanceof Response) return user;
      try {
        return await handler(c, user.userId, user.service);
      } catch (error) {
        if (error instanceof WorkflowDomainError) return handleDomainError(c, error);
        throw error;
      }
    };
    if (method === "get") app.get(path, run);
    else if (method === "post") app.post(path, run);
    else app.put(path, run);
  }

  route("get", "/api/v1/analytics/overview", async (c, userId, service) => {
    const overview = await service.getOverview(userId, {
      from: c.req.query("from"),
      to: c.req.query("to"),
    });
    return c.json(AnalyticsOverviewSchema.parse(overview), 200);
  });

  route("get", "/api/v1/analytics/projects", async (c, userId, service) => {
    const page = await service.listProjectsPaged(userId, c.req.query());
    return c.json(ProjectListResponseSchema.parse(page), 200);
  });
  route("post", "/api/v1/analytics/projects", async (c, userId, service) => {
    const body = await readJsonBody(c);
    if (body instanceof Response) return body;
    const project = await service.createProject(userId, body);
    return c.json(MarketingProjectSchema.parse(project), 201);
  });
  route("get", "/api/v1/analytics/projects/:id/performance", async (c, userId, service) => {
    const performance = await service.getProjectPerformance(userId, c.req.param("id") ?? "");
    return c.json(ProjectPerformanceSchema.parse(performance), 200);
  });
  route("get", "/api/v1/analytics/projects/:id", async (c, userId, service) => {
    const project = await service.getProject(userId, c.req.param("id") ?? "");
    return c.json(MarketingProjectSchema.parse(project), 200);
  });
  route("put", "/api/v1/analytics/projects/:id", async (c, userId, service) => {
    const body = await readJsonBody(c);
    if (body instanceof Response) return body;
    const project = await service.updateProject(userId, c.req.param("id") ?? "", body);
    return c.json(MarketingProjectSchema.parse(project), 200);
  });

  route("get", "/api/v1/analytics/experiments", async (c, userId, service) => {
    const page = await service.listExperimentsPaged(userId, c.req.query());
    return c.json(ExperimentListResponseSchema.parse(page), 200);
  });
  route("post", "/api/v1/analytics/experiments", async (c, userId, service) => {
    const body = await readJsonBody(c);
    if (body instanceof Response) return body;
    const experiment = await service.createExperiment(userId, body);
    return c.json(MarketingExperimentSchema.parse(experiment), 201);
  });
  route("get", "/api/v1/analytics/experiments/:id/results", async (c, userId, service) => {
    const data = await service.getExperimentResults(userId, c.req.param("id") ?? "");
    return c.json(
      {
        experiment: MarketingExperimentSchema.parse(data.experiment),
        variants: data.variants.map((v) => ExperimentVariantSchema.parse(v)),
        results: data.results.map((r) => ExperimentResultSchema.parse(r)),
      },
      200,
    );
  });
  route("post", "/api/v1/analytics/experiments/:id/results", async (c, userId, service) => {
    const body = await readJsonBody(c);
    if (body instanceof Response) return body;
    const recorded = await service.recordExperimentResults(userId, c.req.param("id") ?? "", body);
    return c.json(
      {
        experiment: MarketingExperimentSchema.parse(recorded.experiment),
        result: ExperimentResultSchema.parse(recorded.result),
        variants: recorded.variants.map((v) => ExperimentVariantSchema.parse(v)),
      },
      200,
    );
  });
  route("put", "/api/v1/analytics/experiments/:id/variants", async (c, userId, service) => {
    const body = await readJsonBody(c);
    if (body instanceof Response) return body;
    const updated = await service.upsertExperimentVariants(userId, c.req.param("id") ?? "", body);
    return c.json(
      {
        experiment: MarketingExperimentSchema.parse(updated.experiment),
        variants: updated.variants.map((v) => ExperimentVariantSchema.parse(v)),
      },
      200,
    );
  });
  route("get", "/api/v1/analytics/experiments/:id", async (c, userId, service) => {
    const experiment = await service.getExperiment(userId, c.req.param("id") ?? "");
    return c.json(MarketingExperimentSchema.parse(experiment), 200);
  });

  route("get", "/api/v1/analytics/metrics", async (c, userId, service) => {
    const page = await service.listMetricsPaged(userId, c.req.query());
    return c.json(MetricListResponseSchema.parse(page), 200);
  });
  route("post", "/api/v1/analytics/metrics", async (c, userId, service) => {
    const body = await readJsonBody(c);
    if (body instanceof Response) return body;
    const metric = await service.createMetric(userId, body);
    return c.json(MarketingMetricSchema.parse(metric), 201);
  });

  route("post", "/api/v1/analytics/snapshots/generate", async (c, userId, service) => {
    const body = await readJsonBody(c);
    if (body instanceof Response) return body;
    const parsed = SnapshotRangeSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        errorBody("VALIDATION_FAILED", "Snapshot range failed validation.", c.get("requestId")),
        400,
      );
    }
    const snapshot = await service.generateSnapshot(userId, parsed.data);
    return c.json(MetricSnapshotSchema.parse(snapshot), 201);
  });
  route("get", "/api/v1/analytics/snapshots", async (c, userId, service) => {
    const page = await service.listSnapshotsPaged(userId, c.req.query());
    return c.json(SnapshotListResponseSchema.parse(page), 200);
  });

  route("get", "/api/v1/analytics/channels", async (c, userId, service) => {
    const page = await service.listChannelPerformancePaged(userId, c.req.query());
    return c.json(ChannelListResponseSchema.parse(page), 200);
  });
  route("post", "/api/v1/analytics/channels", async (c, userId, service) => {
    const body = await readJsonBody(c);
    if (body instanceof Response) return body;
    const channel = await service.upsertChannelPerformance(userId, body);
    return c.json(ChannelPerformanceSchema.parse(channel), 200);
  });

  route("get", "/api/v1/analytics/contracts", (_c, _userId, service) => {
    return Promise.resolve(_c.json(service.getContracts(), 200));
  });
  route("post", "/api/v1/analytics/calculate", async (c, userId, service) => {
    const body = await readJsonBody(c);
    if (body instanceof Response) return body;
    const result = await service.calculateMetrics(userId, body);
    return c.json(result, 200);
  });
}
