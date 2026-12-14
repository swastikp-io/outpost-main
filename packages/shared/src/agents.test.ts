import { describe, expect, it } from "vitest";
import {
  AgentSpecialistDescriptorSchema,
  SpecialistExecutionRequestSchema,
  SpecialistExecutionResultSchema,
} from "./agents.js";

describe("specialist execution contracts (shared)", () => {
  it("parses an execution request with defaults", () => {
    const parsed = SpecialistExecutionRequestSchema.parse({
      companyId: "co-1",
      taskId: "task-1",
      taskType: "metrics_calculation",
    });
    expect(parsed.structuredInput).toEqual({});
    expect(parsed.companyContextReference).toEqual({});
  });

  it("parses an execution result", () => {
    const parsed = SpecialistExecutionResultSchema.parse({
      executionStatus: "succeeded",
      specialistName: "analytics_evaluator",
      taskId: "task-1",
      structuredOutput: { aggregate: {} },
      evidenceSources: [{ reference: "ref-1", sourceType: "provided_input", note: "" }],
      assumptions: [],
      limitations: [],
      recommendations: [],
      executionMetrics: { duration_ms: 1 },
    });
    expect(parsed.executionStatus).toBe("succeeded");
  });

  it("parses a descriptor and rejects unknown specialist ids", () => {
    const parsed = AgentSpecialistDescriptorSchema.parse({
      specialistId: "market_intelligence",
      displayName: "Market Intelligence",
      purpose: "Structures ICP.",
      taskTypes: ["icp_analysis"],
      deterministic: true,
      usesExternalLlm: false,
    });
    expect(parsed.deterministic).toBe(true);
    expect(
      AgentSpecialistDescriptorSchema.safeParse({ ...parsed, specialistId: "growth_guru" }).success,
    ).toBe(false);
  });
});
