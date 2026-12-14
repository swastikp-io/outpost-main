import type { Context, Hono } from "hono";
import {
  ContentItemSchema,
  ContentListResponseSchema,
  ContentVersionSchema,
} from "@outpost/shared";
import { z } from "zod";
import type { AuthVerifier } from "../onboarding/auth.js";
import { OnboardingDomainError } from "../onboarding/errors.js";
import { ContentDomainError } from "./errors.js";
import type { ContentService } from "./service.js";

export interface ContentDeps {
  service?: ContentService;
  auth?: AuthVerifier;
}

type ContentContext = Context<{ Variables: { requestId: string } }>;

const MAX_BODY_BYTES = 64 * 1024;

const ERROR_STATUS: Record<ContentDomainError["code"], 400 | 403 | 404 | 409 | 422> = {
  VALIDATION_FAILED: 400,
  FORBIDDEN: 403,
  COMPANY_NOT_FOUND: 404,
  CONTENT_NOT_FOUND: 404,
  INVALID_TRANSITION: 409,
};

export function registerContentRoutes(
  app: Hono<{ Variables: { requestId: string } }>,
  deps: ContentDeps,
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

  function handleDomainError(c: ContentContext, error: ContentDomainError): Response {
    const details = error.issues !== undefined ? { issues: error.issues } : undefined;
    return c.json(
      errorBody(error.code, error.message, c.get("requestId"), details),
      ERROR_STATUS[error.code],
    );
  }

  async function requireUser(
    c: ContentContext,
  ): Promise<{ userId: string; service: ContentService } | Response> {
    const requestId = c.get("requestId");
    const { service, auth } = deps;
    if (!service || !auth) {
      return c.json(
        errorBody(
          "SUPABASE_NOT_CONFIGURED",
          "Content storage is not configured. Set SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY for apps/api.",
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
      const user = await auth.verifyAccessToken(match[1] ?? "");
      return { userId: user.userId, service };
    } catch (error) {
      if (error instanceof OnboardingDomainError) {
        return c.json(errorBody("UNAUTHORIZED", error.message, requestId), 401);
      }
      throw error;
    }
  }

  async function readJsonBody(
    c: ContentContext,
  ): Promise<{ body: Record<string, unknown>; presentKeys: string[] } | Response> {
    const requestId = c.get("requestId");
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
    return { body: body as Record<string, unknown>, presentKeys: Object.keys(body) };
  }

  const PlatformQuerySchema = z.enum(["linkedin", "x"]).optional();

  app.post("/api/v1/content", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    const parsed = await readJsonBody(c);
    if (parsed instanceof Response) return parsed;
    try {
      const item = await user.service.createContent(user.userId, parsed.body);
      return c.json(ContentItemSchema.parse(item), 201);
    } catch (error) {
      if (error instanceof ContentDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.get("/api/v1/content/approved", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    const platform = PlatformQuerySchema.safeParse(c.req.query("platform") ?? undefined);
    if (!platform.success) {
      return c.json(
        errorBody("VALIDATION_FAILED", "Platform must be linkedin or x.", c.get("requestId"), {
          issues: platform.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        }),
        400,
      );
    }
    try {
      const items = await user.service.getApprovedContent(user.userId, platform.data);
      return c.json(ContentListResponseSchema.parse({ items }), 200);
    } catch (error) {
      if (error instanceof ContentDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.get("/api/v1/content", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    try {
      const paged = await user.service.searchContentPaged(user.userId, c.req.query());
      return c.json(ContentListResponseSchema.parse(paged), 200);
    } catch (error) {
      if (error instanceof ContentDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.get("/api/v1/content/:id/versions", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    try {
      const versions = await user.service.listVersions(user.userId, c.req.param("id"));
      return c.json({ versions: versions.map((v) => ContentVersionSchema.parse(v)) }, 200);
    } catch (error) {
      if (error instanceof ContentDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.get("/api/v1/content/:id", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    try {
      const item = await user.service.getContent(user.userId, c.req.param("id"));
      return c.json(ContentItemSchema.parse(item), 200);
    } catch (error) {
      if (error instanceof ContentDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.put("/api/v1/content/:id", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    const parsed = await readJsonBody(c);
    if (parsed instanceof Response) return parsed;
    try {
      const item = await user.service.updateContent(
        user.userId,
        c.req.param("id"),
        parsed.body,
        parsed.presentKeys,
      );
      return c.json(ContentItemSchema.parse(item), 200);
    } catch (error) {
      if (error instanceof ContentDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  const transitions = [
    {
      suffix: "submit",
      run: (service: ContentService, userId: string, id: string) =>
        service.submitForApproval(userId, id),
    },
    {
      suffix: "approve",
      run: (service: ContentService, userId: string, id: string) =>
        service.approveContent(userId, id),
    },
    {
      suffix: "archive",
      run: (service: ContentService, userId: string, id: string) =>
        service.archiveContent(userId, id),
    },
  ] as const;

  for (const transition of transitions) {
    app.post(`/api/v1/content/:id/${transition.suffix}`, async (c) => {
      const user = await requireUser(c);
      if (user instanceof Response) return user;
      try {
        const item = await transition.run(user.service, user.userId, c.req.param("id"));
        return c.json(ContentItemSchema.parse(item), 200);
      } catch (error) {
        if (error instanceof ContentDomainError) return handleDomainError(c, error);
        throw error;
      }
    });
  }
}
