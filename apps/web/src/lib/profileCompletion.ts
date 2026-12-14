import { COMPANY_STAGES, type CompanyStage, type OnboardingState } from "@outpost/shared";

export function formatStage(stage: string | undefined): string {
  if (!stage) return "";
  return COMPANY_STAGES.find((option) => option.value === (stage as CompanyStage))?.label ?? stage;
}

export interface ProfileCompletion {
  filled: number;
  total: number;
  percent: number;
  /** Human-readable labels for fields that are still empty. */
  missing: string[];
}

function hasText(value: string | undefined): boolean {
  return typeof value === "string" && value.trim() !== "";
}

function hasList(value: string[] | undefined): boolean {
  return Array.isArray(value) && value.length > 0;
}

/** Counts filled fields across all five onboarding sections (24 fields total). */
export function getProfileCompletion(state: OnboardingState): ProfileCompletion {
  const checks: { label: string; filled: boolean }[] = [
    { label: "Company name", filled: hasText(state.identity?.name) },
    { label: "Company website", filled: hasText(state.identity?.websiteUrl) },
    { label: "Company description", filled: hasText(state.identity?.description) },
    { label: "Industry", filled: hasText(state.identity?.industry) },
    { label: "Company stage", filled: hasText(state.identity?.stage) },
    { label: "What you build", filled: hasText(state.product?.whatBuild) },
    { label: "Problem solved", filled: hasText(state.product?.problemSolved) },
    { label: "Core features", filled: hasList(state.product?.coreFeatures) },
    { label: "Customer benefits", filled: hasList(state.product?.customerBenefits) },
    { label: "Differentiation", filled: hasText(state.product?.differentiation) },
    { label: "Target industries", filled: hasList(state.icp?.targetIndustries) },
    { label: "Company sizes", filled: hasList(state.icp?.companySizes) },
    { label: "Geographic markets", filled: hasList(state.icp?.geographicMarkets) },
    { label: "Buyer roles", filled: hasList(state.icp?.buyerRoles) },
    { label: "Decision-makers", filled: hasList(state.icp?.decisionMakers) },
    { label: "Customer pain points", filled: hasList(state.icp?.customerPainPoints) },
    { label: "Purchase triggers", filled: hasList(state.icp?.purchaseTriggers) },
    { label: "Positioning", filled: hasText(state.marketing?.positioning) },
    { label: "Competitors", filled: hasList(state.marketing?.competitors) },
    { label: "Marketing objectives", filled: hasList(state.marketing?.marketingObjectives) },
    { label: "Acquisition channels", filled: hasList(state.marketing?.acquisitionChannels) },
    { label: "Business goals", filled: hasList(state.marketing?.businessGoals) },
    { label: "LinkedIn profile", filled: hasText(state.social?.linkedinUrl) },
    { label: "X profile", filled: hasText(state.social?.xUrl) },
  ];
  const filled = checks.filter((check) => check.filled).length;
  const total = checks.length;
  return {
    filled,
    total,
    percent: Math.round((filled / total) * 100),
    missing: checks.filter((check) => !check.filled).map((check) => check.label),
  };
}
