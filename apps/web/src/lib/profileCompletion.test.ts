import type { OnboardingState } from "@outpost/shared";
import { describe, expect, it } from "vitest";
import { formatStage, getProfileCompletion } from "./profileCompletion.js";

function makeState(overrides: Partial<OnboardingState> = {}): OnboardingState {
  return {
    status: "completed",
    currentStep: 5,
    companyId: "00000000-0000-4000-8000-000000000002",
    workspaceId: "00000000-0000-4000-8000-000000000001",
    profileInitialized: true,
    initializedAt: "2026-12-11T00:00:00.000Z",
    updatedAt: "2026-12-11T00:00:00.000Z",
    identity: {
      name: "Acme",
      websiteUrl: "https://acme.com/",
      industry: "SaaS",
      stage: "seed",
    },
    product: {
      whatBuild: "Widgets",
      problemSolved: "Slow widgets",
      coreFeatures: undefined,
      customerBenefits: undefined,
    },
    icp: {
      targetIndustries: ["Fintech"],
      buyerRoles: ["CTO"],
      customerPainPoints: ["Slow onboarding"],
      geographicMarkets: undefined,
      decisionMakers: undefined,
      purchaseTriggers: undefined,
    },
    marketing: {
      positioning: "Fast widgets",
      marketingObjectives: ["Pipeline"],
      competitors: undefined,
      acquisitionChannels: undefined,
      businessGoals: undefined,
    },
    social: {},
    attributes: {},
    ...overrides,
  };
}

describe("getProfileCompletion", () => {
  it("counts filled fields across all 24 profile fields", () => {
    const completion = getProfileCompletion(makeState());
    expect(completion.total).toBe(24);
    expect(completion.filled).toBe(11);
    expect(completion.percent).toBe(46);
    expect(completion.missing).toContain("Company description");
    expect(completion.missing).toContain("LinkedIn profile");
    expect(completion.missing).not.toContain("Company name");
  });

  it("reports 100% when every field is filled", () => {
    const completion = getProfileCompletion(
      makeState({
        identity: {
          name: "Acme",
          websiteUrl: "https://acme.com/",
          description: "Widgets",
          industry: "SaaS",
          stage: "seed",
        },
        product: {
          whatBuild: "Widgets",
          problemSolved: "Slow",
          coreFeatures: ["Fast"],
          customerBenefits: ["Speed"],
          differentiation: "Faster",
        },
        icp: {
          targetIndustries: ["Fintech"],
          companySizes: ["11-50"],
          geographicMarkets: ["EU"],
          buyerRoles: ["CTO"],
          decisionMakers: ["CEO"],
          customerPainPoints: ["Slow"],
          purchaseTriggers: ["Growth"],
        },
        marketing: {
          positioning: "Fast",
          competitors: ["Beta"],
          marketingObjectives: ["Pipeline"],
          acquisitionChannels: ["Search"],
          businessGoals: ["Growth"],
        },
        social: {
          linkedinUrl: "https://www.linkedin.com/company/acme",
          xUrl: "https://x.com/acme",
        },
      }),
    );
    expect(completion.percent).toBe(100);
    expect(completion.missing).toEqual([]);
  });

  it("formats stage codes to labels", () => {
    expect(formatStage("pre_seed")).toBe("Pre-seed");
    expect(formatStage(undefined)).toBe("");
    expect(formatStage("custom")).toBe("custom");
  });
});
