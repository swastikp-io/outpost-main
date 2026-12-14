import { describe, expect, it } from "vitest";
import { MEMORY_TYPES, MemorySearchInputSchema, SaveMemoryInputSchema } from "./content.js";

describe("company memory schemas", () => {
  it("defines the 12 memory categories", () => {
    expect(MEMORY_TYPES).toHaveLength(12);
    expect(MEMORY_TYPES).toContain("brand_voice");
    expect(MEMORY_TYPES).toContain("experiment_finding");
  });

  it("sanitizes save inputs and defaults approval to unverified via service", () => {
    const parsed = SaveMemoryInputSchema.parse({
      memoryType: "competitor_intelligence",
      title: "  Rival   pricing  ",
      content: " Rival charges $49/mo. ",
      confidence: 0.7,
    });
    expect(parsed.title).toBe("Rival pricing");
    expect(parsed.content).toBe("Rival charges $49/mo.");
    expect(parsed.approvalStatus).toBeUndefined();
  });

  it("rejects invalid types, confidence, and empty content", () => {
    expect(
      SaveMemoryInputSchema.safeParse({ memoryType: "gossip", title: "x", content: "y" }).success,
    ).toBe(false);
    expect(
      SaveMemoryInputSchema.safeParse({
        memoryType: "company_fact",
        title: "x",
        content: "y",
        confidence: 1.5,
      }).success,
    ).toBe(false);
    expect(
      SaveMemoryInputSchema.safeParse({ memoryType: "company_fact", title: "x", content: "  " })
        .success,
    ).toBe(false);
    expect(
      SaveMemoryInputSchema.safeParse({
        memoryType: "company_fact",
        title: "x",
        content: "y",
        approvalStatus: "rejected",
      }).success,
    ).toBe(false);
  });

  it("parses search filters with boolean includeOutdated handling", () => {
    expect(MemorySearchInputSchema.parse({}).includeOutdated).toBe(false);
    expect(MemorySearchInputSchema.parse({ includeOutdated: "true" }).includeOutdated).toBe(true);
    expect(MemorySearchInputSchema.parse({ includeOutdated: "false" }).includeOutdated).toBe(false);
    expect(MemorySearchInputSchema.parse({ limit: "5" }).limit).toBe(5);
    expect(MemorySearchInputSchema.safeParse({ approvalStatus: "maybe" }).success).toBe(false);
  });
});
