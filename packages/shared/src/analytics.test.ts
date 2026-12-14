import { describe, expect, it } from "vitest";
import {
  CreateExperimentInputSchema,
  CreateMetricInputSchema,
  RecordExperimentResultsInputSchema,
  UpsertChannelPerformanceInputSchema,
} from "./analytics.js";

describe("@outpost/shared analytics validation contracts", () => {
  it("enforces unified 0-10 ICE bounds and complete triplet on experiment creation", () => {
    expect(
      CreateExperimentInputSchema.safeParse({
        title: "Valid ICE",
        hypothesis: "Expected outcome",
        primaryMetric: "signup_rate",
        impact: 8,
        confidence: 8,
        ease: 5,
      }).success,
    ).toBe(true);

    expect(
      CreateExperimentInputSchema.safeParse({
        title: "Incompatible percent scale",
        hypothesis: "H",
        primaryMetric: "signup_rate",
        impact: 8,
        confidence: 80,
        ease: 5,
      }).success,
    ).toBe(false);

    expect(
      CreateExperimentInputSchema.safeParse({
        title: "Partial ICE triplet",
        hypothesis: "H",
        primaryMetric: "signup_rate",
        impact: 8,
        confidence: 8,
      }).success,
    ).toBe(false);
  });

  it("rejects conversions exceeding visitors, clicks exceeding impressions, negative metrics, and out-of-range ratios", () => {
    expect(
      RecordExperimentResultsInputSchema.safeParse({
        control: { visitors: 10, conversions: 11 },
        variant: { visitors: 10, conversions: 2 },
      }).success,
    ).toBe(false);

    expect(
      CreateMetricInputSchema.safeParse({
        metricKey: "visitors",
        value: -10,
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        source: "GA4",
        calculationMethod: "sessions",
        dataKind: "actual",
      }).success,
    ).toBe(false);

    expect(
      CreateMetricInputSchema.safeParse({
        metricKey: "funnel_conversion",
        value: 1.25,
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        source: "GA4",
        calculationMethod: "conversions / sessions",
        dataKind: "actual",
      }).success,
    ).toBe(false);

    expect(
      UpsertChannelPerformanceInputSchema.safeParse({
        channel: "search",
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        impressions: 100,
        clicks: 150,
        source: "ads",
        dataKind: "actual",
      }).success,
    ).toBe(false);

    expect(
      CreateExperimentInputSchema.safeParse({
        title: "Variant check",
        hypothesis: "H",
        primaryMetric: "signup_rate",
        variants: [{ name: "v1", visitors: 10, conversions: 12 }],
      }).success,
    ).toBe(false);
  });
});
