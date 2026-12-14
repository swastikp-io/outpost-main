import { describe, expect, it } from "vitest";
import {
  ApiErrorEnvelopeSchema,
  ContentStatusSchema,
  SPECIALIST_IDS,
  ServiceHealthSchema,
  SpecialistIdSchema,
} from "./schemas.js";

describe("@outpost/shared schemas", () => {
  it("defines exactly nine specialist capability identifiers", () => {
    expect(SPECIALIST_IDS).toHaveLength(9);
    expect(SpecialistIdSchema.parse("market_intelligence")).toBe("market_intelligence");
    expect(() => SpecialistIdSchema.parse("unknown_specialist")).toThrow();
  });

  it("validates service health payload with explicit no-backend-llm invariant", () => {
    const valid = ServiceHealthSchema.parse({
      service: "outpost-api",
      status: "ok",
      version: "0.1.0",
      timestamp: new Date().toISOString(),
      aiMode: "claude-desktop-mcp-no-backend-llm",
    });

    expect(valid.status).toBe("ok");
  });

  it("enforces structured error envelope and content approval statuses", () => {
    expect(ContentStatusSchema.options).toEqual([
      "draft",
      "pending_approval",
      "approved",
      "archived",
    ]);

    const err = ApiErrorEnvelopeSchema.parse({
      error: {
        code: "UNAUTHORIZED",
        message: "Missing bearer token",
        requestId: "req_123",
      },
    });
    expect(err.error.code).toBe("UNAUTHORIZED");
  });
});
