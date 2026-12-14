import { z } from "zod";
import { METRIC_LABELS, METRIC_UNITS, type MetricKey } from "./analytics.js";

export const MetricCalculationCategorySchema = z.enum([
  "calculated_when_inputs_present",
  "recorded_only",
]);
export type MetricCalculationCategory = z.infer<typeof MetricCalculationCategorySchema>;

export const MetricCalculationContractSchema = z.object({
  metricKey: z.string().min(1),
  label: z.string().min(1),
  unit: z.string().min(1),
  allowNegative: z.boolean(),
  calculationCategory: MetricCalculationCategorySchema,
  requiredInputs: z.array(z.string()),
  formula: z.string().min(1),
  periodPolicy: z.string().min(1),
  dataSource: z.string().min(1),
  completenessRequirement: z.string().min(1),
  limitations: z.string().min(1),
});
export type MetricCalculationContract = z.infer<typeof MetricCalculationContractSchema>;

function contract(
  metricKey: MetricKey,
  spec: Omit<MetricCalculationContract, "metricKey" | "label" | "unit" | "allowNegative"> & {
    allowNegative?: boolean;
  },
): MetricCalculationContract {
  return {
    metricKey,
    label: METRIC_LABELS[metricKey],
    unit: METRIC_UNITS[metricKey],
    allowNegative: spec.allowNegative ?? false,
    calculationCategory: spec.calculationCategory,
    requiredInputs: spec.requiredInputs,
    formula: spec.formula,
    periodPolicy: spec.periodPolicy,
    dataSource: spec.dataSource,
    completenessRequirement: spec.completenessRequirement,
    limitations: spec.limitations,
  };
}

/**
 * Explicit calculation and provenance contract for every canonical metric key.
 * No metric may be synthesized silently when required inputs or completeness
 * guarantees are missing.
 */
export const METRIC_CONTRACTS: Record<MetricKey, MetricCalculationContract> = {
  visitors: contract("visitors", {
    calculationCategory: "recorded_only",
    requiredInputs: ["observed_visitors (>= 0)"],
    formula: "Direct recorded count of unique/session visits in the declared period",
    periodPolicy: "Bounded calendar window [periodStart, periodEnd]",
    dataSource: "Web analytics export (e.g. GA4, Plausible, server logs)",
    completenessRequirement: "Full period capture required for rate denominators",
    limitations: "Count semantics (sessions vs unique visitors) follow the declared source.",
  }),
  leads: contract("leads", {
    calculationCategory: "recorded_only",
    requiredInputs: ["observed_leads (>= 0)"],
    formula: "Direct recorded count of leads captured in period",
    periodPolicy: "Bounded calendar window [periodStart, periodEnd]",
    dataSource: "CRM / form capture export",
    completenessRequirement: "Must share period bounds when used with visitors for conversion",
    limitations: "Lead quality varies unless qualified separately.",
  }),
  qualified_leads: contract("qualified_leads", {
    calculationCategory: "recorded_only",
    requiredInputs: ["observed_qualified_leads (>= 0)"],
    formula: "Direct recorded count meeting declared SQL/MQL qualification criteria",
    periodPolicy: "Bounded calendar window [periodStart, periodEnd]",
    dataSource: "CRM qualification stage ledger",
    completenessRequirement: "Cannot exceed total leads when measured on the same cohort",
    limitations: "Depends on consistent CRM qualification definitions across periods.",
  }),
  cac: contract("cac", {
    calculationCategory: "calculated_when_inputs_present",
    requiredInputs: ["spend (>= 0, period-aligned)", "new_customers (> 0, same period)"],
    formula: "spend / new_customers",
    periodPolicy: "Same complete [periodStart, periodEnd] for spend and new_customers",
    dataSource: "Acquisition spend ledger + billing new-customer count",
    completenessRequirement:
      "completeness='complete' and new_customers > 0; partial periods excluded",
    limitations:
      "Lags between spend and conversion are not modeled without multi-touch cohort windows.",
  }),
  channel_acquisition_cost: contract("channel_acquisition_cost", {
    calculationCategory: "calculated_when_inputs_present",
    requiredInputs: ["channel_spend (>= 0)", "channel_new_customers (> 0, same period)"],
    formula: "channel_spend / channel_new_customers",
    periodPolicy: "Matching [periodStart, periodEnd] per channel",
    dataSource: "Ad platform spend + CRM channel attribution",
    completenessRequirement:
      "Requires channel-attributed new customers > 0; otherwise user-recorded",
    limitations: "Sensitive to single-channel attribution boundaries.",
  }),
  lead_to_customer_conversion: contract("lead_to_customer_conversion", {
    calculationCategory: "calculated_when_inputs_present",
    requiredInputs: ["new_customers (0 <= n <= leads)", "leads (> 0, same period)"],
    formula: "new_customers / leads (ratio in [0, 1])",
    periodPolicy: "Same complete [periodStart, periodEnd] cohort",
    dataSource: "CRM + billing customer records",
    completenessRequirement: "Requires completeness='complete' and leads > 0",
    limitations: "Assumes conversion occurs inside the measured cohort period.",
  }),
  landing_page_conversion: contract("landing_page_conversion", {
    calculationCategory: "calculated_when_inputs_present",
    requiredInputs: ["conversions (0 <= c <= visitors)", "visitors (> 0, same period)"],
    formula: "conversions / visitors (ratio in [0, 1])",
    periodPolicy: "Same complete [periodStart, periodEnd] window",
    dataSource: "Landing page analytics / experiment arm counts",
    completenessRequirement: "Conversions cannot exceed visitors; partial periods excluded",
    limitations: "Captures micro/page conversion only, not downstream closed revenue.",
  }),
  funnel_conversion: contract("funnel_conversion", {
    calculationCategory: "calculated_when_inputs_present",
    requiredInputs: ["sequential funnel stage counts (to_count <= from_count, starting count > 0)"],
    formula: "terminal_stage_count / entry_stage_count (ratio in [0, 1])",
    periodPolicy: "Same cohort / aligned funnel window",
    dataSource: "Sequential CRM funnel stages or aligned visitors->leads->qualified_leads",
    completenessRequirement: "Cumulative stages must be monotonic with non-zero top of funnel",
    limitations: "Cross-stage lags can skew snapshot ratios if cohorts are unaligned.",
  }),
  sales_conversion: contract("sales_conversion", {
    calculationCategory: "calculated_when_inputs_present",
    requiredInputs: ["closed_won_deals (0 <= w <= opportunities)", "qualified_opportunities (> 0)"],
    formula: "closed_won_deals / qualified_opportunities (ratio in [0, 1])",
    periodPolicy: "Matching complete period [periodStart, periodEnd]",
    dataSource: "CRM pipeline closed-won and opportunity records",
    completenessRequirement: "completeness='complete' with denominator > 0",
    limitations: "Snapshot close rates do not separate deal-cycle age without cohort dates.",
  }),
  mrr: contract("mrr", {
    calculationCategory: "calculated_when_inputs_present",
    requiredInputs: ["active_customers (>= 0) AND arpu (>= 0), OR complete arr"],
    formula: "active_customers * arpu (or arr / 12 when complete ARR is supplied)",
    periodPolicy: "End-of-period recurring billing run-rate [periodStart, periodEnd]",
    dataSource: "Recurring subscription billing ledger",
    completenessRequirement: "Requires completeness='complete'; excludes one-time setup/services",
    limitations: "Normalized monthly recurring run-rate; excludes non-recurring fees.",
  }),
  arr: contract("arr", {
    calculationCategory: "calculated_when_inputs_present",
    requiredInputs: ["mrr (>= 0, complete)"],
    formula: "mrr * 12",
    periodPolicy: "Annualized run-rate matching the complete MRR period",
    dataSource: "Derived strictly from complete MRR (or caller-recorded billing ledger)",
    completenessRequirement: "Requires complete non-negative MRR",
    limitations:
      "Assumes current recurring base continues across 12 months without churn/expansion.",
  }),
  revenue_per_customer: contract("revenue_per_customer", {
    calculationCategory: "calculated_when_inputs_present",
    requiredInputs: ["recurring_or_period_revenue (>= 0)", "active_customers (> 0, same period)"],
    formula: "revenue / active_customers",
    periodPolicy: "Same complete [periodStart, periodEnd]",
    dataSource: "Billing revenue + active customer ledger",
    completenessRequirement: "completeness='complete' and active_customers > 0",
    limitations: "Average across customers may mask plan tier dispersion.",
  }),
  ltv: contract("ltv", {
    calculationCategory: "calculated_when_inputs_present",
    requiredInputs: [
      "revenue_per_customer (> 0)",
      "gross_margin (0 < gross_margin <= 1)",
      "churn_rate (0 < churn_rate <= 1)",
    ],
    formula: "(revenue_per_customer * gross_margin) / churn_rate",
    periodPolicy: "Aligned period unit between ARPU and churn_rate under complete cohort status",
    dataSource: "Billing ARPU + finance gross margin + observed logo churn",
    completenessRequirement:
      "Refused/unavailable unless ALL three inputs exist with churn_rate > 0 and complete cohort",
    limitations:
      "Steady-state formula assumes constant churn/margin; empirical cohort retention curves preferred.",
  }),
  revenue_attribution: contract("revenue_attribution", {
    calculationCategory: "recorded_only",
    requiredInputs: ["attributed_revenue (>= 0)"],
    formula: "Caller-supplied attributed revenue under a stated attribution model",
    periodPolicy: "Bounded calendar window [periodStart, periodEnd]",
    dataSource: "Attribution report / CRM campaign influence export",
    completenessRequirement: "Must state the attribution rule in calculationMethod",
    limitations: "Cannot validate multi-touch attribution weights from summary totals alone.",
  }),
  customer_retention: contract("customer_retention", {
    calculationCategory: "calculated_when_inputs_present",
    requiredInputs: [
      "starting_customers (> 0) AND (retained_customers OR churned_customers), OR complete churn_rate",
    ],
    formula: "retained_customers / starting_customers (or 1 - churn_rate, ratio in [0, 1])",
    periodPolicy: "Exact same cohort window [periodStart, periodEnd]",
    dataSource: "Subscription customer cohort ledger",
    completenessRequirement:
      "Requires completeness='complete', starting_customers > 0, retained <= starting",
    limitations:
      "Logo retention count only; net dollar retention requires expansion/contraction data.",
  }),
  churn_rate: contract("churn_rate", {
    calculationCategory: "calculated_when_inputs_present",
    requiredInputs: [
      "starting_customers (> 0) AND churned_customers (0 <= c <= starting), OR complete customer_retention",
    ],
    formula: "churned_customers / starting_customers (or 1 - customer_retention, ratio in [0, 1])",
    periodPolicy: "Exact same cohort window [periodStart, periodEnd]",
    dataSource: "Subscription cancellations vs starting customer cohort",
    completenessRequirement:
      "Requires completeness='complete', starting_customers > 0, churned <= starting",
    limitations: "Does not account for mid-period joins unless cohort-isolated.",
  }),
  expansion_revenue: contract("expansion_revenue", {
    calculationCategory: "recorded_only",
    requiredInputs: ["expansion_usd (>= 0)"],
    formula: "Recorded upgrade/seat expansion recurring or period revenue",
    periodPolicy: "Bounded period [periodStart, periodEnd]",
    dataSource: "Billing upgrade ledger",
    completenessRequirement: "Recorded directly with source provenance",
    limitations: "Gross expansion excludes contraction/churn unless paired separately.",
  }),
  cohort_retention_rate: contract("cohort_retention_rate", {
    calculationCategory: "recorded_only",
    requiredInputs: ["cohort_retained_count (<= initial)", "initial_cohort_size (> 0)"],
    formula: "cohort_retained / initial_cohort_size (ratio in [0, 1])",
    periodPolicy: "Fixed cohort age interval (e.g. Month N)",
    dataSource: "Cohort retention table export",
    completenessRequirement: "Ratio must stay in [0, 1] for declared complete cohort",
    limitations: "Requires longitudinal customer IDs not stored in summary metrics.",
  }),
  posts_published: contract("posts_published", {
    calculationCategory: "recorded_only",
    requiredInputs: ["published_post_count (>= 0)"],
    formula: "Count of published posts within [periodStart, periodEnd]",
    periodPolicy: "Bounded calendar window [periodStart, periodEnd]",
    dataSource: "Outpost content library / social scheduler",
    completenessRequirement: "Non-negative integer/count",
    limitations: "Output volume alone does not measure distribution or conversion impact.",
  }),
  impressions: contract("impressions", {
    calculationCategory: "recorded_only",
    requiredInputs: ["observed_impressions (>= 0)"],
    formula: "Direct recorded count of content or ad impressions",
    periodPolicy: "Bounded calendar window [periodStart, periodEnd]",
    dataSource: "Social / ad platform analytics export",
    completenessRequirement: "Non-negative count; clicks cannot exceed impressions on channels",
    limitations: "Platform definitions of impressions vary by channel.",
  }),
  engagement_rate: contract("engagement_rate", {
    calculationCategory: "recorded_only",
    requiredInputs: ["engagements (<= denominator)", "impressions_or_followers (> 0)"],
    formula: "engagements / base_impressions_or_reach (ratio in [0, 1])",
    periodPolicy: "Bounded calendar window [periodStart, periodEnd]",
    dataSource: "Social platform analytics",
    completenessRequirement:
      "Ratio in [0, 1]; must document numerator/denominator in calculationMethod",
    limitations: "Cross-platform averages are incompatible without weighting.",
  }),
  click_through_rate: contract("click_through_rate", {
    calculationCategory: "calculated_when_inputs_present",
    requiredInputs: ["clicks (0 <= clicks <= impressions)", "impressions (> 0)"],
    formula: "clicks / impressions (ratio in [0, 1])",
    periodPolicy: "Pairwise-complete channel observations in matching date range",
    dataSource: "Channel performance ledger",
    completenessRequirement:
      "Excludes channels missing either clicks or impressions or impressions=0",
    limitations: "Measures click engagement only, not post-click conversion.",
  }),
  content_assisted_conversions: contract("content_assisted_conversions", {
    calculationCategory: "recorded_only",
    requiredInputs: ["assisted_conversions (>= 0)"],
    formula: "Count of conversions with recorded content touchpoints",
    periodPolicy: "Bounded calendar window [periodStart, periodEnd]",
    dataSource: "Analytics attribution / UTM assist report",
    completenessRequirement: "Non-negative count with declared assist lookback window",
    limitations: "Multi-touch attribution credit depends on lookback rules.",
  }),
};

export const EXTRA_HEADLINE_CONTRACTS: Record<
  "funnel" | "roas" | "conversion",
  {
    label: string;
    unit: string;
    formula: string;
    requiredInputs: string[];
    limitations: string;
  }
> = {
  conversion: {
    label: "Conversion rate",
    unit: "ratio",
    formula: "conversions / base_visits_or_leads (ratio in [0, 1])",
    requiredInputs: ["conversions_or_leads (<= base)", "visitors (> 0, same complete period)"],
    limitations:
      "Refuses to mix numerator and denominator from different periods or partial cohorts.",
  },
  funnel: {
    label: "Funnel progression",
    unit: "ratio",
    formula: "terminal_stage_count / entry_stage_count (over monotonic sequential stages)",
    requiredInputs: [
      "aligned complete stages (e.g. visitors -> leads -> qualified_leads) or sequential funnel stages",
    ],
    limitations:
      "Cumulative stages require non-zero entry counts and matching period/cohort bounds.",
  },
  roas: {
    label: "ROAS",
    unit: "ratio_usd",
    formula: "attributed_revenue / ad_spend (pairwise-complete channel observations)",
    requiredInputs: ["revenue (>= 0, complete)", "spend (> 0, matching complete observation)"],
    limitations: "Gross return on spend does not subtract COGS or fulfillment costs.",
  },
};
