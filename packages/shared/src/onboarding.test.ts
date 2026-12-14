import { describe, expect, it } from "vitest";
import {
  collectOnboardingCompletionIssues,
  CompanyAttributesSchema,
  CompanyIdentityDraftSchema,
  CompanyIdentitySchema,
  IcpDraftSchema,
  IcpSchema,
  MarketingContextDraftSchema,
  ProductUnderstandingDraftSchema,
  SocialPresenceSchema,
} from "./onboarding.js";

describe("company onboarding schemas", () => {
  it("normalizes bare domains to https URLs and trims whitespace", () => {
    const parsed = CompanyIdentitySchema.parse({
      name: "  Acme   Inc  ",
      websiteUrl: "acme.com",
      industry: " SaaS ",
      stage: "seed",
    });
    expect(parsed.name).toBe("Acme Inc");
    expect(parsed.websiteUrl).toBe("https://acme.com/");
    expect(parsed.industry).toBe("SaaS");
  });

  it("rejects malformed URLs, credentialed URLs, and non-http schemes", () => {
    const base = { name: "Acme", industry: "SaaS", stage: "seed" };
    expect(CompanyIdentitySchema.safeParse({ ...base, websiteUrl: "not a url" }).success).toBe(
      false,
    );
    expect(
      CompanyIdentitySchema.safeParse({ ...base, websiteUrl: "https://user:pass@acme.com" })
        .success,
    ).toBe(false);
    expect(CompanyIdentitySchema.safeParse({ ...base, websiteUrl: "ftp://acme.com" }).success).toBe(
      false,
    );
    expect(CompanyIdentitySchema.safeParse({ ...base, websiteUrl: "acme" }).success).toBe(false);
  });

  it("enforces required fields at full tier but allows partial drafts", () => {
    expect(CompanyIdentitySchema.safeParse({ name: "Acme" }).success).toBe(false);
    expect(CompanyIdentityDraftSchema.parse({ name: "Acme" }).stage).toBeUndefined();
    expect(CompanyIdentityDraftSchema.safeParse({}).success).toBe(false);
    expect(CompanyIdentityDraftSchema.safeParse({ name: "x".repeat(121) }).success).toBe(false);
  });

  it("draft schemas accept empty strings for optional fields (clearing a field)", () => {
    expect(ProductUnderstandingDraftSchema.parse({ whatBuild: "", coreFeatures: "" })).toEqual({
      coreFeatures: [],
    });
    expect(IcpDraftSchema.parse({ targetIndustries: "", buyerRoles: "  " }).buyerRoles).toEqual([]);
    expect(MarketingContextDraftSchema.parse({ positioning: "   " }).positioning).toBeUndefined();
    expect(MarketingContextDraftSchema.safeParse({ positioning: "x".repeat(2001) }).success).toBe(
      false,
    );
  });

  it("validates stage and company size enums", () => {
    const base = { name: "Acme", websiteUrl: "https://acme.com", industry: "SaaS" };
    expect(CompanyIdentitySchema.safeParse({ ...base, stage: "unicorn" }).success).toBe(false);
    expect(
      IcpSchema.safeParse({
        targetIndustries: ["Fintech"],
        buyerRoles: ["CTO"],
        customerPainPoints: ["Slow onboarding"],
        companySizes: ["huge"],
      }).success,
    ).toBe(false);
  });

  it("cleans lists: trims, drops empties, de-duplicates case-insensitively", () => {
    const parsed = IcpSchema.parse({
      targetIndustries: " Fintech, SaaS\nfintech,, Healthcare ",
      buyerRoles: ["CTO", " cto ", "Head of Sales"],
      customerPainPoints: ["Slow onboarding"],
    });
    expect(parsed.targetIndustries).toEqual(["Fintech", "SaaS", "Healthcare"]);
    expect(parsed.buyerRoles).toEqual(["CTO", "Head of Sales"]);
  });

  it("rejects oversized inputs", () => {
    expect(
      IcpSchema.safeParse({
        targetIndustries: Array.from({ length: 21 }, (_, i) => `Industry ${String(i)}`),
        buyerRoles: ["CTO"],
        customerPainPoints: ["Pain"],
      }).success,
    ).toBe(false);
    expect(
      CompanyIdentitySchema.safeParse({
        name: "Acme",
        websiteUrl: `https://${"a".repeat(600)}.com`,
        industry: "SaaS",
        stage: "seed",
      }).success,
    ).toBe(false);
  });

  it("only accepts LinkedIn hosts for linkedinUrl and X/Twitter hosts for xUrl", () => {
    expect(
      SocialPresenceSchema.parse({ linkedinUrl: "linkedin.com/company/acme" }).linkedinUrl,
    ).toBe("https://linkedin.com/company/acme");
    expect(SocialPresenceSchema.safeParse({ linkedinUrl: "https://x.com/acme" }).success).toBe(
      false,
    );
    expect(SocialPresenceSchema.parse({ xUrl: "https://twitter.com/acme" }).xUrl).toBe(
      "https://twitter.com/acme",
    );
    expect(SocialPresenceSchema.parse({}).linkedinUrl).toBeUndefined();
  });

  it("caps flexible attributes by key count and serialized size", () => {
    expect(
      CompanyAttributesSchema.safeParse(
        Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${String(i)}`, i])),
      ).success,
    ).toBe(false);
    expect(CompanyAttributesSchema.safeParse({ blob: "x".repeat(9000) }).success).toBe(false);
    expect(CompanyAttributesSchema.parse({ tone: "direct" })).toEqual({ tone: "direct" });
  });

  it("collects completion issues per step and field", () => {
    const issues = collectOnboardingCompletionIssues({
      identity: { name: "Acme" },
      product: null,
      icp: null,
      marketing: null,
      social: null,
    });
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((issue) => issue.step >= 1)).toBe(true);
    expect(issues.some((issue) => issue.step === 1 && issue.field === "websiteUrl")).toBe(true);
    // Product is step 3 in the new order; social (step 2) never blocks.
    expect(issues.some((issue) => issue.step === 3)).toBe(true);
    expect(issues.some((issue) => issue.step === 2)).toBe(false);
  });

  it("reports no issues for a complete profile", () => {
    const issues = collectOnboardingCompletionIssues({
      identity: {
        name: "Acme",
        websiteUrl: "https://acme.com",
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
        marketingObjectives: ["_pipeline"],
        competitors: undefined,
        acquisitionChannels: undefined,
        businessGoals: undefined,
      },
      social: {},
    });
    expect(issues).toEqual([]);
  });
});
