import { describe, expect, it } from "vitest";
import {
  ContentItemSchema,
  ContentSearchInputSchema,
  CreateContentInputSchema,
  UpdateContentInputSchema,
} from "./content.js";

describe("social content schemas", () => {
  it("defaults contentType to post and sanitizes the body", () => {
    const parsed = CreateContentInputSchema.parse({
      platform: "linkedin",
      body: "  Hello\nworld  \n",
    });
    expect(parsed.contentType).toBe("post");
    expect(parsed.body).toBe("Hello\nworld");
  });

  it("rejects empty and oversized bodies and invalid enums", () => {
    expect(CreateContentInputSchema.safeParse({ platform: "linkedin", body: "   " }).success).toBe(
      false,
    );
    expect(
      CreateContentInputSchema.safeParse({ platform: "linkedin", body: "x".repeat(10001) }).success,
    ).toBe(false);
    expect(CreateContentInputSchema.safeParse({ platform: "tiktok", body: "hi" }).success).toBe(
      false,
    );
    expect(
      CreateContentInputSchema.safeParse({
        platform: "x",
        body: "hi",
        contentType: "podcast",
      }).success,
    ).toBe(false);
  });

  it("clears empty optional references to undefined", () => {
    const parsed = CreateContentInputSchema.parse({
      platform: "x",
      body: "hi",
      sourceConversationId: "  ",
      campaignReference: " launch-2026 ",
    });
    expect(parsed.sourceConversationId).toBeUndefined();
    expect(parsed.campaignReference).toBe("launch-2026");
  });

  it("parses partial updates (the service enforces non-empty updates)", () => {
    expect(UpdateContentInputSchema.parse({}).body).toBeUndefined();
    expect(UpdateContentInputSchema.parse({ body: "new" }).body).toBe("new");
    // Explicit clear: empty reference sanitizes to undefined.
    expect(
      UpdateContentInputSchema.parse({ campaignReference: "" }).campaignReference,
    ).toBeUndefined();
  });

  it("coerces search inputs with defaults", () => {
    const parsed = ContentSearchInputSchema.parse({ q: "  ", limit: "10" });
    expect(parsed.limit).toBe(10);
    expect(parsed.offset).toBe(0);
    expect(parsed.q).toBeUndefined();
    expect(ContentSearchInputSchema.safeParse({ limit: "500" }).success).toBe(false);
    expect(ContentSearchInputSchema.safeParse({ offset: "-1" }).success).toBe(false);
  });

  it("validates a full content item", () => {
    const item = ContentItemSchema.parse({
      id: "00000000-0000-4000-8000-000000000101",
      workspaceId: "00000000-0000-4000-8000-000000000011",
      companyId: "00000000-0000-4000-8000-000000000021",
      platform: "x",
      body: "Ship it",
      contentType: "thread",
      status: "approved",
      approvedAt: "2026-12-11T00:00:00.000Z",
      approvedBy: "00000000-0000-4000-8000-000000000001",
      sourceConversationId: null,
      campaignReference: "launch",
      currentVersion: 3,
      createdBy: "00000000-0000-4000-8000-000000000001",
      createdAt: "2026-12-11T00:00:00.000Z",
      updatedAt: "2026-12-11T00:00:00.000Z",
    });
    expect(item.status).toBe("approved");
  });
});
