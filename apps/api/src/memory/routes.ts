import type { Context, Hono } from "hono";
import { CompanyMemoryEntrySchema, MemoryListResponseSchema } from "@outpost/shared";
import { ContentDomainError } from "../content/errors.js";
import type { AuthVerifier } from "../onboarding/auth.js";
import { OnboardingDomainError } from "../onboarding/errors.js";
import type { MemoryService } from "./service.js";

export interface MemoryDeps {
  service?: MemoryService | undefined;
  auth?: AuthVerifier | undefined;
}

type MemoryContext = Context<{ Variables: { requestId: string } }>;

const EntryListSchema = MemoryListResponseSchema;

const ERROR_STATUS: Record<ContentDomainError["code"], number> = {
  VALIDATION_FAILED: 400,
  FORBIDDEN: 403,
  COMPANY_NOT_FOUND: 404,
  CONTENT_NOT_FOUND: 404,
  INVALID_TRANSITION: 409,
};

export function registerMemoryRoutes(
  app: Hono<{ Variables: { requestId: string } }>,
  deps: MemoryDeps,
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

  function handleDomainError(c: MemoryContext, error: ContentDomainError): Response {
    const details = error.issues !== undefined ? { issues: error.issues } : undefined;
    return c.json(
      errorBody(error.code, error.message, c.get("requestId"), details),
      ERROR_STATUS[error.code] as 400,
    );
  }

  async function requireUser(
    c: MemoryContext,
  ): Promise<{ userId: string; service: MemoryService } | Response> {
    const requestId = c.get("requestId");
    if (!deps.service || !deps.auth) {
      return c.json(
        errorBody(
          "SUPABASE_NOT_CONFIGURED",
          "Memory storage is not configured. Set SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY for apps/api.",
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

  async function readJsonBody(
    c: MemoryContext,
  ): Promise<{ body: Record<string, unknown>; presentKeys: string[] } | Response> {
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
    return { body: body as Record<string, unknown>, presentKeys: Object.keys(body) };
  }

  app.get("/api/v1/memory/brand-context", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    try {
      const entries = await user.service.getRelevantBrandContext(user.userId, {
        q: c.req.query("q"),
      });
      return c.json(EntryListSchema.parse({ entries }), 200);
    } catch (error) {
      if (error instanceof ContentDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.get("/api/v1/memory", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    try {
      const paged = await user.service.searchCompanyMemoryPaged(user.userId, c.req.query());
      return c.json(EntryListSchema.parse(paged), 200);
    } catch (error) {
      if (error instanceof ContentDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.post("/api/v1/memory", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    const parsed = await readJsonBody(c);
    if (parsed instanceof Response) return parsed;
    try {
      const entry = await user.service.saveCompanyMemory(user.userId, parsed.body);
      return c.json(CompanyMemoryEntrySchema.parse(entry), 201);
    } catch (error) {
      if (error instanceof ContentDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  app.put("/api/v1/memory/:id", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    const parsed = await readJsonBody(c);
    if (parsed instanceof Response) return parsed;
    try {
      const entry = await user.service.updateCompanyMemory(
        user.userId,
        c.req.param("id"),
        parsed.body,
        parsed.presentKeys,
      );
      return c.json(CompanyMemoryEntrySchema.parse(entry), 200);
    } catch (error) {
      if (error instanceof ContentDomainError) return handleDomainError(c, error);
      throw error;
    }
  });

  const transitions = [
    {
      suffix: "approve",
      run: (service: MemoryService, userId: string, id: string) =>
        service.approveMemory(userId, id),
    },
    {
      suffix: "verify",
      run: (service: MemoryService, userId: string, id: string) => service.verifyMemory(userId, id),
    },
    {
      suffix: "reject",
      run: (service: MemoryService, userId: string, id: string) => service.rejectMemory(userId, id),
    },
    {
      suffix: "archive",
      run: (service: MemoryService, userId: string, id: string) =>
        service.archiveMemory(userId, id),
    },
  ] as const;

  for (const transition of transitions) {
    app.post(`/api/v1/memory/:id/${transition.suffix}`, async (c) => {
      const user = await requireUser(c);
      if (user instanceof Response) return user;
      try {
        const entry = await transition.run(user.service, user.userId, c.req.param("id"));
        return c.json(CompanyMemoryEntrySchema.parse(entry), 200);
      } catch (error) {
        if (error instanceof ContentDomainError) return handleDomainError(c, error);
        throw error;
      }
    });
  }

  app.post("/api/v1/memory/:id/supersede", async (c) => {
    const user = await requireUser(c);
    if (user instanceof Response) return user;
    const parsed = await readJsonBody(c);
    if (parsed instanceof Response) return parsed;
    try {
      const entry = await user.service.supersedeCompanyMemory(
        user.userId,
        c.req.param("id"),
        parsed.body,
      );
      return c.json(CompanyMemoryEntrySchema.parse(entry), 201);
    } catch (error) {
      if (error instanceof ContentDomainError) return handleDomainError(c, error);
      throw error;
    }
  });
}
