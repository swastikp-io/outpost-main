import { z } from "zod";
import type { ChannelPerformance, HeadlineMetric, MarketingMetric } from "./analytics.js";
import { EXTRA_HEADLINE_CONTRACTS, METRIC_CONTRACTS } from "./analyticsContracts.js";

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

export const BusinessMetricsCalculationInputSchema = z
  .object({
    periodStart: dateOnly,
    periodEnd: dateOnly,
    completeness: z.enum(["complete", "partial"]).default("complete"),
    source: z.string().trim().min(1).max(200).default("manual_calculation_input"),
    spend: z.number().min(0).optional(),
    newCustomers: z.number().min(0).optional(),
    revenue: z.number().min(0).optional(),
    activeCustomers: z.number().min(0).optional(),
    arpu: z.number().min(0).optional(),
    revenuePerCustomer: z.number().min(0).optional(),
    grossMargin: z.number().gt(0).max(1).optional(),
    startingCustomers: z.number().min(0).optional(),
    churnedCustomers: z.number().min(0).optional(),
    retainedCustomers: z.number().min(0).optional(),
    mrr: z.number().min(0).optional(),
    arr: z.number().min(0).optional(),
    visitors: z.number().int().min(0).optional(),
    leads: z.number().int().min(0).optional(),
    qualifiedLeads: z.number().int().min(0).optional(),
    conversions: z.number().int().min(0).optional(),
    impressions: z.number().int().min(0).optional(),
    clicks: z.number().int().min(0).optional(),
    stageCountsAreExclusive: z.boolean().default(false),
    funnelStages: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(80),
          count: z.number().int().min(0),
        }),
      )
      .max(20)
      .optional(),
  })
  .refine((v) => v.periodEnd >= v.periodStart, {
    error: "periodEnd must be on or after periodStart",
    path: ["periodEnd"],
  })
  .refine((v) => v.leads === undefined || v.visitors === undefined || v.leads <= v.visitors, {
    error: "leads cannot exceed visitors",
    path: ["leads"],
  })
  .refine(
    (v) => v.qualifiedLeads === undefined || v.leads === undefined || v.qualifiedLeads <= v.leads,
    { error: "qualifiedLeads cannot exceed leads", path: ["qualifiedLeads"] },
  )
  .refine(
    (v) => v.conversions === undefined || v.visitors === undefined || v.conversions <= v.visitors,
    { error: "conversions cannot exceed visitors", path: ["conversions"] },
  )
  .refine(
    (v) => v.clicks === undefined || v.impressions === undefined || v.clicks <= v.impressions,
    { error: "clicks cannot exceed impressions", path: ["clicks"] },
  )
  .refine(
    (v) =>
      v.churnedCustomers === undefined ||
      v.startingCustomers === undefined ||
      v.churnedCustomers <= v.startingCustomers,
    { error: "churnedCustomers cannot exceed startingCustomers", path: ["churnedCustomers"] },
  )
  .refine(
    (v) =>
      v.retainedCustomers === undefined ||
      v.startingCustomers === undefined ||
      v.retainedCustomers <= v.startingCustomers,
    { error: "retainedCustomers cannot exceed startingCustomers", path: ["retainedCustomers"] },
  )
  .refine(
    (v) =>
      v.churnedCustomers === undefined ||
      v.retainedCustomers === undefined ||
      v.startingCustomers === undefined ||
      Math.abs(v.churnedCustomers + v.retainedCustomers - v.startingCustomers) < 1e-6,
    {
      error: "churnedCustomers + retainedCustomers must equal startingCustomers",
      path: ["retainedCustomers"],
    },
  )
  .refine(
    (v) => {
      if (!v.funnelStages || v.stageCountsAreExclusive) return true;
      for (let i = 1; i < v.funnelStages.length; i += 1) {
        const prev = v.funnelStages[i - 1];
        const curr = v.funnelStages[i];
        if (prev && curr && curr.count > prev.count) return false;
      }
      return true;
    },
    {
      error:
        "sequential funnel stage count cannot exceed prior stage count unless stageCountsAreExclusive=true",
      path: ["funnelStages"],
    },
  );
export type BusinessMetricsCalculationInput = z.infer<typeof BusinessMetricsCalculationInputSchema>;

export interface BusinessMetricsCalculationResult {
  metrics: Record<string, HeadlineMetric>;
  warnings: string[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function unavailableMetric(
  key: string,
  label: string,
  unit: string,
  formula: string,
  requiredInputs: string[],
  missingInputs: string[],
  limitations: string[],
  periodStart: string | null = null,
  periodEnd: string | null = null,
): HeadlineMetric {
  return {
    key,
    label,
    value: null,
    unit,
    status: "unavailable",
    dataKind: "unavailable",
    completeness: "unavailable",
    formula,
    requiredInputs,
    inputsUsed: [],
    missingInputs,
    periodStart,
    periodEnd,
    source: "insufficient_inputs",
    limitations,
  };
}

/**
 * Compute headline business intelligence metrics strictly from supplied complete
 * period observations. Incomplete cohorts or missing denominator/margin inputs
 * yield explicit unavailable metrics rather than estimated figures.
 */
export function calculateBusinessIntelligence(
  input: BusinessMetricsCalculationInput,
): BusinessMetricsCalculationResult {
  const warnings: string[] = [];
  const pStart = input.periodStart;
  const pEnd = input.periodEnd;

  if (input.completeness === "partial") {
    warnings.push(
      "Cohort completeness is marked 'partial'; calculated headline metrics are omitted to prevent partial-cohort distortion.",
    );
    const unavailableMap: Record<string, HeadlineMetric> = {
      cac: unavailableMetric(
        "cac",
        METRIC_CONTRACTS.cac.label,
        METRIC_CONTRACTS.cac.unit,
        METRIC_CONTRACTS.cac.formula,
        METRIC_CONTRACTS.cac.requiredInputs,
        ["complete cohort"],
        [warnings[0] ?? ""],
        pStart,
        pEnd,
      ),
      ltv: unavailableMetric(
        "ltv",
        METRIC_CONTRACTS.ltv.label,
        METRIC_CONTRACTS.ltv.unit,
        METRIC_CONTRACTS.ltv.formula,
        METRIC_CONTRACTS.ltv.requiredInputs,
        ["complete cohort"],
        [warnings[0] ?? ""],
        pStart,
        pEnd,
      ),
      mrr: unavailableMetric(
        "mrr",
        METRIC_CONTRACTS.mrr.label,
        METRIC_CONTRACTS.mrr.unit,
        METRIC_CONTRACTS.mrr.formula,
        METRIC_CONTRACTS.mrr.requiredInputs,
        ["complete cohort"],
        [warnings[0] ?? ""],
        pStart,
        pEnd,
      ),
      arr: unavailableMetric(
        "arr",
        METRIC_CONTRACTS.arr.label,
        METRIC_CONTRACTS.arr.unit,
        METRIC_CONTRACTS.arr.formula,
        METRIC_CONTRACTS.arr.requiredInputs,
        ["complete cohort"],
        [warnings[0] ?? ""],
        pStart,
        pEnd,
      ),
      churn_rate: unavailableMetric(
        "churn_rate",
        METRIC_CONTRACTS.churn_rate.label,
        METRIC_CONTRACTS.churn_rate.unit,
        METRIC_CONTRACTS.churn_rate.formula,
        METRIC_CONTRACTS.churn_rate.requiredInputs,
        ["complete cohort"],
        [warnings[0] ?? ""],
        pStart,
        pEnd,
      ),
      customer_retention: unavailableMetric(
        "customer_retention",
        METRIC_CONTRACTS.customer_retention.label,
        METRIC_CONTRACTS.customer_retention.unit,
        METRIC_CONTRACTS.customer_retention.formula,
        METRIC_CONTRACTS.customer_retention.requiredInputs,
        ["complete cohort"],
        [warnings[0] ?? ""],
        pStart,
        pEnd,
      ),
      conversion: unavailableMetric(
        "conversion",
        EXTRA_HEADLINE_CONTRACTS.conversion.label,
        EXTRA_HEADLINE_CONTRACTS.conversion.unit,
        EXTRA_HEADLINE_CONTRACTS.conversion.formula,
        EXTRA_HEADLINE_CONTRACTS.conversion.requiredInputs,
        ["complete cohort"],
        [warnings[0] ?? ""],
        pStart,
        pEnd,
      ),
      funnel: unavailableMetric(
        "funnel",
        EXTRA_HEADLINE_CONTRACTS.funnel.label,
        EXTRA_HEADLINE_CONTRACTS.funnel.unit,
        EXTRA_HEADLINE_CONTRACTS.funnel.formula,
        EXTRA_HEADLINE_CONTRACTS.funnel.requiredInputs,
        ["complete cohort"],
        [warnings[0] ?? ""],
        pStart,
        pEnd,
      ),
      roas: unavailableMetric(
        "roas",
        EXTRA_HEADLINE_CONTRACTS.roas.label,
        EXTRA_HEADLINE_CONTRACTS.roas.unit,
        EXTRA_HEADLINE_CONTRACTS.roas.formula,
        EXTRA_HEADLINE_CONTRACTS.roas.requiredInputs,
        ["complete cohort"],
        [warnings[0] ?? ""],
        pStart,
        pEnd,
      ),
    };
    return { metrics: unavailableMap, warnings };
  }

  // 1. CAC
  let cac: HeadlineMetric;
  if (input.spend !== undefined && input.newCustomers !== undefined && input.newCustomers > 0) {
    cac = {
      key: "cac",
      label: METRIC_CONTRACTS.cac.label,
      value: round2(input.spend / input.newCustomers),
      unit: METRIC_CONTRACTS.cac.unit,
      status: "calculated",
      dataKind: "calculated",
      completeness: "complete",
      formula: "spend / new_customers",
      requiredInputs: METRIC_CONTRACTS.cac.requiredInputs,
      inputsUsed: [`spend=${String(input.spend)}`, `new_customers=${String(input.newCustomers)}`],
      missingInputs: [],
      periodStart: pStart,
      periodEnd: pEnd,
      source: input.source,
      limitations: [METRIC_CONTRACTS.cac.limitations],
    };
  } else {
    const missing: string[] = [];
    if (input.spend === undefined) missing.push("spend");
    if (input.newCustomers === undefined || input.newCustomers <= 0)
      missing.push("newCustomers (> 0)");
    cac = unavailableMetric(
      "cac",
      METRIC_CONTRACTS.cac.label,
      METRIC_CONTRACTS.cac.unit,
      METRIC_CONTRACTS.cac.formula,
      METRIC_CONTRACTS.cac.requiredInputs,
      missing,
      [METRIC_CONTRACTS.cac.limitations],
      pStart,
      pEnd,
    );
  }

  // 2. MRR & ARR
  let effectiveMrr: number | null = null;
  let mrrMetric: HeadlineMetric;
  if (input.activeCustomers !== undefined && input.arpu !== undefined) {
    effectiveMrr = round2(input.activeCustomers * input.arpu);
    mrrMetric = {
      key: "mrr",
      label: METRIC_CONTRACTS.mrr.label,
      value: effectiveMrr,
      unit: METRIC_CONTRACTS.mrr.unit,
      status: "calculated",
      dataKind: "calculated",
      completeness: "complete",
      formula: "active_customers * arpu",
      requiredInputs: METRIC_CONTRACTS.mrr.requiredInputs,
      inputsUsed: [
        `active_customers=${String(input.activeCustomers)}`,
        `arpu=${String(input.arpu)}`,
      ],
      missingInputs: [],
      periodStart: pStart,
      periodEnd: pEnd,
      source: input.source,
      limitations: [METRIC_CONTRACTS.mrr.limitations],
    };
  } else if (input.mrr !== undefined) {
    effectiveMrr = input.mrr;
    mrrMetric = {
      key: "mrr",
      label: METRIC_CONTRACTS.mrr.label,
      value: input.mrr,
      unit: METRIC_CONTRACTS.mrr.unit,
      status: "user_recorded",
      dataKind: "actual",
      completeness: "complete",
      formula: "Supplied MRR input",
      requiredInputs: METRIC_CONTRACTS.mrr.requiredInputs,
      inputsUsed: [`mrr=${String(input.mrr)}`],
      missingInputs: [],
      periodStart: pStart,
      periodEnd: pEnd,
      source: input.source,
      limitations: [METRIC_CONTRACTS.mrr.limitations],
    };
  } else if (input.arr !== undefined) {
    effectiveMrr = round2(input.arr / 12);
    mrrMetric = {
      key: "mrr",
      label: METRIC_CONTRACTS.mrr.label,
      value: effectiveMrr,
      unit: METRIC_CONTRACTS.mrr.unit,
      status: "calculated",
      dataKind: "calculated",
      completeness: "complete",
      formula: "arr / 12",
      requiredInputs: METRIC_CONTRACTS.mrr.requiredInputs,
      inputsUsed: [`arr=${String(input.arr)}`],
      missingInputs: [],
      periodStart: pStart,
      periodEnd: pEnd,
      source: input.source,
      limitations: [METRIC_CONTRACTS.mrr.limitations],
    };
  } else {
    mrrMetric = unavailableMetric(
      "mrr",
      METRIC_CONTRACTS.mrr.label,
      METRIC_CONTRACTS.mrr.unit,
      METRIC_CONTRACTS.mrr.formula,
      METRIC_CONTRACTS.mrr.requiredInputs,
      ["activeCustomers + arpu (or mrr / arr)"],
      [METRIC_CONTRACTS.mrr.limitations],
      pStart,
      pEnd,
    );
  }

  let arrMetric: HeadlineMetric;
  if (effectiveMrr !== null) {
    arrMetric = {
      key: "arr",
      label: METRIC_CONTRACTS.arr.label,
      value: round2(effectiveMrr * 12),
      unit: METRIC_CONTRACTS.arr.unit,
      status: "calculated",
      dataKind: "calculated",
      completeness: "complete",
      formula: "mrr * 12",
      requiredInputs: METRIC_CONTRACTS.arr.requiredInputs,
      inputsUsed: [`mrr=${String(effectiveMrr)}`],
      missingInputs: [],
      periodStart: pStart,
      periodEnd: pEnd,
      source: input.source,
      limitations: [METRIC_CONTRACTS.arr.limitations],
    };
  } else if (input.arr !== undefined) {
    arrMetric = {
      key: "arr",
      label: METRIC_CONTRACTS.arr.label,
      value: input.arr,
      unit: METRIC_CONTRACTS.arr.unit,
      status: "user_recorded",
      dataKind: "actual",
      completeness: "complete",
      formula: "Supplied ARR input",
      requiredInputs: METRIC_CONTRACTS.arr.requiredInputs,
      inputsUsed: [`arr=${String(input.arr)}`],
      missingInputs: [],
      periodStart: pStart,
      periodEnd: pEnd,
      source: input.source,
      limitations: [METRIC_CONTRACTS.arr.limitations],
    };
  } else {
    arrMetric = unavailableMetric(
      "arr",
      METRIC_CONTRACTS.arr.label,
      METRIC_CONTRACTS.arr.unit,
      METRIC_CONTRACTS.arr.formula,
      METRIC_CONTRACTS.arr.requiredInputs,
      ["mrr"],
      [METRIC_CONTRACTS.arr.limitations],
      pStart,
      pEnd,
    );
  }

  // 3. Churn & Retention
  let effectiveChurn: number | null = null;
  let churnMetric: HeadlineMetric;
  let retentionMetric: HeadlineMetric;
  if (
    input.startingCustomers !== undefined &&
    input.startingCustomers > 0 &&
    (input.churnedCustomers !== undefined || input.retainedCustomers !== undefined)
  ) {
    const churned =
      input.churnedCustomers ?? input.startingCustomers - (input.retainedCustomers ?? 0);
    const retained =
      input.retainedCustomers ?? input.startingCustomers - (input.churnedCustomers ?? 0);
    effectiveChurn = round4(churned / input.startingCustomers);
    const retentionValue = round4(retained / input.startingCustomers);
    churnMetric = {
      key: "churn_rate",
      label: METRIC_CONTRACTS.churn_rate.label,
      value: effectiveChurn,
      unit: METRIC_CONTRACTS.churn_rate.unit,
      status: "calculated",
      dataKind: "calculated",
      completeness: "complete",
      formula: "churned_customers / starting_customers",
      requiredInputs: METRIC_CONTRACTS.churn_rate.requiredInputs,
      inputsUsed: [
        `churned_customers=${String(churned)}`,
        `starting_customers=${String(input.startingCustomers)}`,
      ],
      missingInputs: [],
      periodStart: pStart,
      periodEnd: pEnd,
      source: input.source,
      limitations: [METRIC_CONTRACTS.churn_rate.limitations],
    };
    retentionMetric = {
      key: "customer_retention",
      label: METRIC_CONTRACTS.customer_retention.label,
      value: retentionValue,
      unit: METRIC_CONTRACTS.customer_retention.unit,
      status: "calculated",
      dataKind: "calculated",
      completeness: "complete",
      formula: "retained_customers / starting_customers",
      requiredInputs: METRIC_CONTRACTS.customer_retention.requiredInputs,
      inputsUsed: [
        `retained_customers=${String(retained)}`,
        `starting_customers=${String(input.startingCustomers)}`,
      ],
      missingInputs: [],
      periodStart: pStart,
      periodEnd: pEnd,
      source: input.source,
      limitations: [METRIC_CONTRACTS.customer_retention.limitations],
    };
  } else {
    const missingCohort: string[] = [];
    if (input.startingCustomers === undefined || input.startingCustomers <= 0)
      missingCohort.push("startingCustomers (> 0)");
    if (input.churnedCustomers === undefined && input.retainedCustomers === undefined) {
      missingCohort.push("churnedCustomers or retainedCustomers");
    }
    churnMetric = unavailableMetric(
      "churn_rate",
      METRIC_CONTRACTS.churn_rate.label,
      METRIC_CONTRACTS.churn_rate.unit,
      METRIC_CONTRACTS.churn_rate.formula,
      METRIC_CONTRACTS.churn_rate.requiredInputs,
      missingCohort,
      [METRIC_CONTRACTS.churn_rate.limitations],
      pStart,
      pEnd,
    );
    retentionMetric = unavailableMetric(
      "customer_retention",
      METRIC_CONTRACTS.customer_retention.label,
      METRIC_CONTRACTS.customer_retention.unit,
      METRIC_CONTRACTS.customer_retention.formula,
      METRIC_CONTRACTS.customer_retention.requiredInputs,
      missingCohort,
      [METRIC_CONTRACTS.customer_retention.limitations],
      pStart,
      pEnd,
    );
  }

  // 4. LTV (only with explicit ARPU, grossMargin, and churn > 0)
  const resolvedArpu =
    input.revenuePerCustomer ??
    input.arpu ??
    (input.revenue !== undefined && input.activeCustomers !== undefined && input.activeCustomers > 0
      ? input.revenue / input.activeCustomers
      : effectiveMrr !== null && input.activeCustomers !== undefined && input.activeCustomers > 0
        ? effectiveMrr / input.activeCustomers
        : undefined);
  let ltvMetric: HeadlineMetric;
  if (
    resolvedArpu !== undefined &&
    resolvedArpu > 0 &&
    input.grossMargin !== undefined &&
    effectiveChurn !== null &&
    effectiveChurn > 0
  ) {
    ltvMetric = {
      key: "ltv",
      label: METRIC_CONTRACTS.ltv.label,
      value: round2((resolvedArpu * input.grossMargin) / effectiveChurn),
      unit: METRIC_CONTRACTS.ltv.unit,
      status: "calculated",
      dataKind: "calculated",
      completeness: "complete",
      formula: "(revenue_per_customer * gross_margin) / churn_rate",
      requiredInputs: METRIC_CONTRACTS.ltv.requiredInputs,
      inputsUsed: [
        `revenue_per_customer=${String(round2(resolvedArpu))}`,
        `gross_margin=${String(input.grossMargin)}`,
        `churn_rate=${String(effectiveChurn)}`,
      ],
      missingInputs: [],
      periodStart: pStart,
      periodEnd: pEnd,
      source: input.source,
      limitations: [METRIC_CONTRACTS.ltv.limitations],
    };
  } else {
    const missingLtv: string[] = [];
    if (resolvedArpu === undefined || resolvedArpu <= 0)
      missingLtv.push("revenuePerCustomer / ARPU (> 0)");
    if (input.grossMargin === undefined) missingLtv.push("grossMargin (0 < m <= 1)");
    if (effectiveChurn === null || effectiveChurn <= 0) missingLtv.push("churn_rate (> 0)");
    ltvMetric = unavailableMetric(
      "ltv",
      METRIC_CONTRACTS.ltv.label,
      METRIC_CONTRACTS.ltv.unit,
      METRIC_CONTRACTS.ltv.formula,
      METRIC_CONTRACTS.ltv.requiredInputs,
      missingLtv,
      [METRIC_CONTRACTS.ltv.limitations],
      pStart,
      pEnd,
    );
  }

  // 5. Conversion
  let conversionMetric: HeadlineMetric;
  if (input.visitors !== undefined && input.visitors > 0 && input.conversions !== undefined) {
    conversionMetric = {
      key: "conversion",
      label: EXTRA_HEADLINE_CONTRACTS.conversion.label,
      value: round4(input.conversions / input.visitors),
      unit: EXTRA_HEADLINE_CONTRACTS.conversion.unit,
      status: "calculated",
      dataKind: "calculated",
      completeness: "complete",
      formula: "conversions / visitors",
      requiredInputs: EXTRA_HEADLINE_CONTRACTS.conversion.requiredInputs,
      inputsUsed: [
        `conversions=${String(input.conversions)}`,
        `visitors=${String(input.visitors)}`,
      ],
      missingInputs: [],
      periodStart: pStart,
      periodEnd: pEnd,
      source: input.source,
      limitations: [EXTRA_HEADLINE_CONTRACTS.conversion.limitations],
    };
  } else if (input.visitors !== undefined && input.visitors > 0 && input.leads !== undefined) {
    conversionMetric = {
      key: "conversion",
      label: EXTRA_HEADLINE_CONTRACTS.conversion.label,
      value: round4(input.leads / input.visitors),
      unit: EXTRA_HEADLINE_CONTRACTS.conversion.unit,
      status: "calculated",
      dataKind: "calculated",
      completeness: "complete",
      formula: "leads / visitors",
      requiredInputs: EXTRA_HEADLINE_CONTRACTS.conversion.requiredInputs,
      inputsUsed: [`leads=${String(input.leads)}`, `visitors=${String(input.visitors)}`],
      missingInputs: [],
      periodStart: pStart,
      periodEnd: pEnd,
      source: input.source,
      limitations: [EXTRA_HEADLINE_CONTRACTS.conversion.limitations],
    };
  } else {
    const missingConv: string[] = [];
    if (input.visitors === undefined || input.visitors <= 0) missingConv.push("visitors (> 0)");
    if (input.conversions === undefined && input.leads === undefined)
      missingConv.push("conversions or leads");
    conversionMetric = unavailableMetric(
      "conversion",
      EXTRA_HEADLINE_CONTRACTS.conversion.label,
      EXTRA_HEADLINE_CONTRACTS.conversion.unit,
      EXTRA_HEADLINE_CONTRACTS.conversion.formula,
      EXTRA_HEADLINE_CONTRACTS.conversion.requiredInputs,
      missingConv,
      [EXTRA_HEADLINE_CONTRACTS.conversion.limitations],
      pStart,
      pEnd,
    );
  }

  // 6. Funnel progression
  let funnelMetric: HeadlineMetric;
  const firstStage = input.funnelStages?.[0];
  const lastStage = input.funnelStages?.[input.funnelStages.length - 1];
  if (
    input.funnelStages &&
    input.funnelStages.length >= 2 &&
    !input.stageCountsAreExclusive &&
    firstStage &&
    lastStage &&
    firstStage.count > 0
  ) {
    funnelMetric = {
      key: "funnel",
      label: EXTRA_HEADLINE_CONTRACTS.funnel.label,
      value: round4(lastStage.count / firstStage.count),
      unit: EXTRA_HEADLINE_CONTRACTS.funnel.unit,
      status: "calculated",
      dataKind: "calculated",
      completeness: "complete",
      formula: `${lastStage.name} / ${firstStage.name}`,
      requiredInputs: EXTRA_HEADLINE_CONTRACTS.funnel.requiredInputs,
      inputsUsed: [
        `${firstStage.name}=${String(firstStage.count)}`,
        `${lastStage.name}=${String(lastStage.count)}`,
      ],
      missingInputs: [],
      periodStart: pStart,
      periodEnd: pEnd,
      source: input.source,
      limitations: [EXTRA_HEADLINE_CONTRACTS.funnel.limitations],
    };
  } else if (
    input.visitors !== undefined &&
    input.visitors > 0 &&
    input.leads !== undefined &&
    input.qualifiedLeads !== undefined
  ) {
    funnelMetric = {
      key: "funnel",
      label: EXTRA_HEADLINE_CONTRACTS.funnel.label,
      value: round4(input.qualifiedLeads / input.visitors),
      unit: EXTRA_HEADLINE_CONTRACTS.funnel.unit,
      status: "calculated",
      dataKind: "calculated",
      completeness: "complete",
      formula: "qualified_leads / visitors",
      requiredInputs: EXTRA_HEADLINE_CONTRACTS.funnel.requiredInputs,
      inputsUsed: [
        `visitors=${String(input.visitors)}`,
        `leads=${String(input.leads)}`,
        `qualified_leads=${String(input.qualifiedLeads)}`,
      ],
      missingInputs: [],
      periodStart: pStart,
      periodEnd: pEnd,
      source: input.source,
      limitations: [EXTRA_HEADLINE_CONTRACTS.funnel.limitations],
    };
  } else {
    funnelMetric = unavailableMetric(
      "funnel",
      EXTRA_HEADLINE_CONTRACTS.funnel.label,
      EXTRA_HEADLINE_CONTRACTS.funnel.unit,
      EXTRA_HEADLINE_CONTRACTS.funnel.formula,
      EXTRA_HEADLINE_CONTRACTS.funnel.requiredInputs,
      ["sequential funnelStages (>=2) or aligned visitors + leads + qualifiedLeads"],
      [EXTRA_HEADLINE_CONTRACTS.funnel.limitations],
      pStart,
      pEnd,
    );
  }

  // 7. ROAS
  let roasMetric: HeadlineMetric;
  if (input.revenue !== undefined && input.spend !== undefined && input.spend > 0) {
    roasMetric = {
      key: "roas",
      label: EXTRA_HEADLINE_CONTRACTS.roas.label,
      value: round4(input.revenue / input.spend),
      unit: EXTRA_HEADLINE_CONTRACTS.roas.unit,
      status: "calculated",
      dataKind: "calculated",
      completeness: "complete",
      formula: "revenue / spend",
      requiredInputs: EXTRA_HEADLINE_CONTRACTS.roas.requiredInputs,
      inputsUsed: [`revenue=${String(input.revenue)}`, `spend=${String(input.spend)}`],
      missingInputs: [],
      periodStart: pStart,
      periodEnd: pEnd,
      source: input.source,
      limitations: [EXTRA_HEADLINE_CONTRACTS.roas.limitations],
    };
  } else {
    const missingRoas: string[] = [];
    if (input.revenue === undefined) missingRoas.push("revenue");
    if (input.spend === undefined || input.spend <= 0) missingRoas.push("spend (> 0)");
    roasMetric = unavailableMetric(
      "roas",
      EXTRA_HEADLINE_CONTRACTS.roas.label,
      EXTRA_HEADLINE_CONTRACTS.roas.unit,
      EXTRA_HEADLINE_CONTRACTS.roas.formula,
      EXTRA_HEADLINE_CONTRACTS.roas.requiredInputs,
      missingRoas,
      [EXTRA_HEADLINE_CONTRACTS.roas.limitations],
      pStart,
      pEnd,
    );
  }

  return {
    metrics: {
      cac,
      ltv: ltvMetric,
      mrr: mrrMetric,
      arr: arrMetric,
      churn_rate: churnMetric,
      customer_retention: retentionMetric,
      conversion: conversionMetric,
      funnel: funnelMetric,
      roas: roasMetric,
    },
    warnings,
  };
}

function samePeriod(a: MarketingMetric, b: MarketingMetric): boolean {
  return a.periodStart === b.periodStart && a.periodEnd === b.periodEnd;
}

function latestCompleteByKey(metrics: MarketingMetric[]): {
  complete: Map<string, MarketingMetric>;
  partialKeys: string[];
} {
  const sorted = [...metrics].sort(
    (a, b) => b.periodEnd.localeCompare(a.periodEnd) || b.createdAt.localeCompare(a.createdAt),
  );
  const latestAny = new Map<string, MarketingMetric>();
  const complete = new Map<string, MarketingMetric>();
  for (const m of sorted) {
    if (!latestAny.has(m.metricKey)) latestAny.set(m.metricKey, m);
    if (m.completeness === "complete" && !complete.has(m.metricKey)) {
      complete.set(m.metricKey, m);
    }
  }
  const partialKeys = [...latestAny.values()]
    .filter((m) => m.completeness === "partial")
    .map((m) => m.metricKey);
  return { complete, partialKeys };
}

function fromRecorded(
  metric: MarketingMetric,
  contractFormula: string,
  limitations: string[],
): HeadlineMetric {
  return {
    key: metric.metricKey,
    label: METRIC_CONTRACTS[metric.metricKey].label,
    value: metric.value,
    unit: metric.unit,
    status: "user_recorded",
    dataKind: metric.dataKind,
    completeness: metric.completeness,
    formula: metric.calculationMethod || contractFormula,
    requiredInputs: METRIC_CONTRACTS[metric.metricKey].requiredInputs,
    inputsUsed: [`recorded:${metric.metricKey}`],
    missingInputs: [],
    periodStart: metric.periodStart,
    periodEnd: metric.periodEnd,
    source: metric.source,
    limitations: [
      `User-recorded value (${metric.dataKind}, ${metric.completeness}); not system-derived.`,
      ...limitations,
    ],
  };
}

/**
 * Derive overview headline BI tiles strictly from recorded complete metrics and
 * pairwise-complete channel rows, refusing to combine partial cohorts or
 * incompatible time periods.
 */
export function deriveOverviewHeadlineMetrics(args: {
  metrics: MarketingMetric[];
  channels: ChannelPerformance[];
}): { headlineMetrics: Record<string, HeadlineMetric>; warnings: string[] } {
  const warnings: string[] = [];
  const { complete, partialKeys } = latestCompleteByKey(args.metrics);
  const latestAny = new Map<string, MarketingMetric>();
  for (const m of [...args.metrics].sort(
    (a, b) => b.periodEnd.localeCompare(a.periodEnd) || b.createdAt.localeCompare(a.createdAt),
  )) {
    if (!latestAny.has(m.metricKey)) latestAny.set(m.metricKey, m);
  }

  if (partialKeys.length > 0) {
    warnings.push(
      `Partial completeness records excluded from derived cross-metric calculations: ${partialKeys.join(", ")}.`,
    );
  }

  const out: Record<string, HeadlineMetric> = {};

  // CAC (never fabricated without spend + new_customers; shows user-recorded if saved)
  const recordedCac = latestAny.get("cac");
  out.cac = recordedCac
    ? fromRecorded(recordedCac, METRIC_CONTRACTS.cac.formula, [METRIC_CONTRACTS.cac.limitations])
    : unavailableMetric(
        "cac",
        METRIC_CONTRACTS.cac.label,
        METRIC_CONTRACTS.cac.unit,
        METRIC_CONTRACTS.cac.formula,
        METRIC_CONTRACTS.cac.requiredInputs,
        ["spend", "new_customers (> 0)"],
        [METRIC_CONTRACTS.cac.limitations],
      );

  // LTV (never fabricated without explicit gross_margin + churn > 0 + ARPU)
  const recordedLtv = latestAny.get("ltv");
  out.ltv = recordedLtv
    ? fromRecorded(recordedLtv, METRIC_CONTRACTS.ltv.formula, [METRIC_CONTRACTS.ltv.limitations])
    : unavailableMetric(
        "ltv",
        METRIC_CONTRACTS.ltv.label,
        METRIC_CONTRACTS.ltv.unit,
        METRIC_CONTRACTS.ltv.formula,
        METRIC_CONTRACTS.ltv.requiredInputs,
        ["revenue_per_customer (> 0)", "gross_margin (0 < m <= 1)", "churn_rate (> 0)"],
        [METRIC_CONTRACTS.ltv.limitations],
      );

  // MRR & ARR
  const compMrr = complete.get("mrr");
  const compArr = complete.get("arr");
  const anyMrr = latestAny.get("mrr");
  const anyArr = latestAny.get("arr");

  if (anyMrr) {
    out.mrr = fromRecorded(anyMrr, METRIC_CONTRACTS.mrr.formula, [
      METRIC_CONTRACTS.mrr.limitations,
    ]);
  } else if (compArr) {
    out.mrr = {
      key: "mrr",
      label: METRIC_CONTRACTS.mrr.label,
      value: round2(compArr.value / 12),
      unit: METRIC_CONTRACTS.mrr.unit,
      status: "calculated",
      dataKind: "calculated",
      completeness: "complete",
      formula: "arr / 12",
      requiredInputs: METRIC_CONTRACTS.mrr.requiredInputs,
      inputsUsed: [`arr=${String(compArr.value)}`],
      missingInputs: [],
      periodStart: compArr.periodStart,
      periodEnd: compArr.periodEnd,
      source: `Derived from recorded complete ARR (${compArr.source})`,
      limitations: [METRIC_CONTRACTS.mrr.limitations],
    };
  } else {
    out.mrr = unavailableMetric(
      "mrr",
      METRIC_CONTRACTS.mrr.label,
      METRIC_CONTRACTS.mrr.unit,
      METRIC_CONTRACTS.mrr.formula,
      METRIC_CONTRACTS.mrr.requiredInputs,
      ["mrr or active_customers + arpu or complete arr"],
      [METRIC_CONTRACTS.mrr.limitations],
    );
  }

  if (anyArr) {
    out.arr = fromRecorded(anyArr, METRIC_CONTRACTS.arr.formula, [
      METRIC_CONTRACTS.arr.limitations,
    ]);
  } else if (compMrr) {
    out.arr = {
      key: "arr",
      label: METRIC_CONTRACTS.arr.label,
      value: round2(compMrr.value * 12),
      unit: METRIC_CONTRACTS.arr.unit,
      status: "calculated",
      dataKind: "calculated",
      completeness: "complete",
      formula: "mrr * 12",
      requiredInputs: METRIC_CONTRACTS.arr.requiredInputs,
      inputsUsed: [`mrr=${String(compMrr.value)}`],
      missingInputs: [],
      periodStart: compMrr.periodStart,
      periodEnd: compMrr.periodEnd,
      source: `Derived from recorded complete MRR (${compMrr.source})`,
      limitations: [METRIC_CONTRACTS.arr.limitations],
    };
  } else {
    out.arr = unavailableMetric(
      "arr",
      METRIC_CONTRACTS.arr.label,
      METRIC_CONTRACTS.arr.unit,
      METRIC_CONTRACTS.arr.formula,
      METRIC_CONTRACTS.arr.requiredInputs,
      ["complete mrr"],
      [METRIC_CONTRACTS.arr.limitations],
    );
  }

  // Churn & Retention
  const compChurn = complete.get("churn_rate");
  const compRetention = complete.get("customer_retention");
  const anyChurn = latestAny.get("churn_rate");
  const anyRetention = latestAny.get("customer_retention");

  if (anyChurn) {
    out.churn_rate = fromRecorded(anyChurn, METRIC_CONTRACTS.churn_rate.formula, [
      METRIC_CONTRACTS.churn_rate.limitations,
    ]);
  } else if (compRetention && compRetention.value >= 0 && compRetention.value <= 1) {
    out.churn_rate = {
      key: "churn_rate",
      label: METRIC_CONTRACTS.churn_rate.label,
      value: round4(1 - compRetention.value),
      unit: METRIC_CONTRACTS.churn_rate.unit,
      status: "calculated",
      dataKind: "calculated",
      completeness: "complete",
      formula: "1 - customer_retention",
      requiredInputs: METRIC_CONTRACTS.churn_rate.requiredInputs,
      inputsUsed: [`customer_retention=${String(compRetention.value)}`],
      missingInputs: [],
      periodStart: compRetention.periodStart,
      periodEnd: compRetention.periodEnd,
      source: `Derived from complete customer_retention (${compRetention.source})`,
      limitations: [METRIC_CONTRACTS.churn_rate.limitations],
    };
  } else {
    out.churn_rate = unavailableMetric(
      "churn_rate",
      METRIC_CONTRACTS.churn_rate.label,
      METRIC_CONTRACTS.churn_rate.unit,
      METRIC_CONTRACTS.churn_rate.formula,
      METRIC_CONTRACTS.churn_rate.requiredInputs,
      ["starting_customers (> 0) + churned_customers, or complete customer_retention"],
      [METRIC_CONTRACTS.churn_rate.limitations],
    );
  }

  if (anyRetention) {
    out.customer_retention = fromRecorded(
      anyRetention,
      METRIC_CONTRACTS.customer_retention.formula,
      [METRIC_CONTRACTS.customer_retention.limitations],
    );
  } else if (compChurn && compChurn.value >= 0 && compChurn.value <= 1) {
    out.customer_retention = {
      key: "customer_retention",
      label: METRIC_CONTRACTS.customer_retention.label,
      value: round4(1 - compChurn.value),
      unit: METRIC_CONTRACTS.customer_retention.unit,
      status: "calculated",
      dataKind: "calculated",
      completeness: "complete",
      formula: "1 - churn_rate",
      requiredInputs: METRIC_CONTRACTS.customer_retention.requiredInputs,
      inputsUsed: [`churn_rate=${String(compChurn.value)}`],
      missingInputs: [],
      periodStart: compChurn.periodStart,
      periodEnd: compChurn.periodEnd,
      source: `Derived from complete churn_rate (${compChurn.source})`,
      limitations: [METRIC_CONTRACTS.customer_retention.limitations],
    };
  } else {
    out.customer_retention = unavailableMetric(
      "customer_retention",
      METRIC_CONTRACTS.customer_retention.label,
      METRIC_CONTRACTS.customer_retention.unit,
      METRIC_CONTRACTS.customer_retention.formula,
      METRIC_CONTRACTS.customer_retention.requiredInputs,
      ["starting_customers (> 0) + retained_customers, or complete churn_rate"],
      [METRIC_CONTRACTS.customer_retention.limitations],
    );
  }

  // Conversion (recorded or derived from matching complete period visitors -> leads)
  const recordedConv =
    latestAny.get("lead_to_customer_conversion") ??
    latestAny.get("sales_conversion") ??
    latestAny.get("landing_page_conversion");
  const compVisitors = complete.get("visitors");
  const compLeads = complete.get("leads");
  if (recordedConv) {
    out.conversion = fromRecorded(recordedConv, METRIC_CONTRACTS[recordedConv.metricKey].formula, [
      EXTRA_HEADLINE_CONTRACTS.conversion.limitations,
    ]);
  } else if (compVisitors && compLeads) {
    if (!samePeriod(compVisitors, compLeads)) {
      warnings.push(
        `Incompatible periods for visitors (${compVisitors.periodStart}..${compVisitors.periodEnd}) and leads (${compLeads.periodStart}..${compLeads.periodEnd}); conversion rate omitted.`,
      );
      out.conversion = unavailableMetric(
        "conversion",
        EXTRA_HEADLINE_CONTRACTS.conversion.label,
        EXTRA_HEADLINE_CONTRACTS.conversion.unit,
        EXTRA_HEADLINE_CONTRACTS.conversion.formula,
        EXTRA_HEADLINE_CONTRACTS.conversion.requiredInputs,
        ["matching period bounds for visitors and leads"],
        [EXTRA_HEADLINE_CONTRACTS.conversion.limitations],
      );
    } else if (compVisitors.value <= 0 || compLeads.value > compVisitors.value) {
      if (compLeads.value > compVisitors.value) {
        warnings.push("leads exceed visitors in matching period; derived conversion rate omitted.");
      }
      out.conversion = unavailableMetric(
        "conversion",
        EXTRA_HEADLINE_CONTRACTS.conversion.label,
        EXTRA_HEADLINE_CONTRACTS.conversion.unit,
        EXTRA_HEADLINE_CONTRACTS.conversion.formula,
        EXTRA_HEADLINE_CONTRACTS.conversion.requiredInputs,
        ["visitors > 0 with leads <= visitors"],
        [EXTRA_HEADLINE_CONTRACTS.conversion.limitations],
      );
    } else {
      out.conversion = {
        key: "conversion",
        label: EXTRA_HEADLINE_CONTRACTS.conversion.label,
        value: round4(compLeads.value / compVisitors.value),
        unit: "ratio",
        status: "calculated",
        dataKind: "calculated",
        completeness: "complete",
        formula: "leads / visitors",
        requiredInputs: EXTRA_HEADLINE_CONTRACTS.conversion.requiredInputs,
        inputsUsed: [`leads=${String(compLeads.value)}`, `visitors=${String(compVisitors.value)}`],
        missingInputs: [],
        periodStart: compVisitors.periodStart,
        periodEnd: compVisitors.periodEnd,
        source: `Derived from complete visitors & leads (${compVisitors.source}, ${compLeads.source})`,
        limitations: [EXTRA_HEADLINE_CONTRACTS.conversion.limitations],
      };
    }
  } else {
    out.conversion = unavailableMetric(
      "conversion",
      EXTRA_HEADLINE_CONTRACTS.conversion.label,
      EXTRA_HEADLINE_CONTRACTS.conversion.unit,
      EXTRA_HEADLINE_CONTRACTS.conversion.formula,
      EXTRA_HEADLINE_CONTRACTS.conversion.requiredInputs,
      ["complete aligned visitors and leads (or recorded conversion rate)"],
      [EXTRA_HEADLINE_CONTRACTS.conversion.limitations],
    );
  }

  // Funnel
  const recordedFunnel = latestAny.get("funnel_conversion");
  const compQualified = complete.get("qualified_leads");
  if (recordedFunnel) {
    out.funnel = fromRecorded(recordedFunnel, METRIC_CONTRACTS.funnel_conversion.formula, [
      EXTRA_HEADLINE_CONTRACTS.funnel.limitations,
    ]);
  } else if (
    compVisitors &&
    compLeads &&
    compQualified &&
    samePeriod(compVisitors, compLeads) &&
    samePeriod(compLeads, compQualified) &&
    compVisitors.value > 0 &&
    compLeads.value <= compVisitors.value &&
    compQualified.value <= compLeads.value
  ) {
    out.funnel = {
      key: "funnel",
      label: EXTRA_HEADLINE_CONTRACTS.funnel.label,
      value: round4(compQualified.value / compVisitors.value),
      unit: "ratio",
      status: "calculated",
      dataKind: "calculated",
      completeness: "complete",
      formula: "qualified_leads / visitors",
      requiredInputs: EXTRA_HEADLINE_CONTRACTS.funnel.requiredInputs,
      inputsUsed: [
        `visitors=${String(compVisitors.value)}`,
        `leads=${String(compLeads.value)}`,
        `qualified_leads=${String(compQualified.value)}`,
      ],
      missingInputs: [],
      periodStart: compVisitors.periodStart,
      periodEnd: compVisitors.periodEnd,
      source: "Derived from aligned complete visitors -> leads -> qualified_leads",
      limitations: [EXTRA_HEADLINE_CONTRACTS.funnel.limitations],
    };
  } else {
    out.funnel = unavailableMetric(
      "funnel",
      EXTRA_HEADLINE_CONTRACTS.funnel.label,
      EXTRA_HEADLINE_CONTRACTS.funnel.unit,
      EXTRA_HEADLINE_CONTRACTS.funnel.formula,
      EXTRA_HEADLINE_CONTRACTS.funnel.requiredInputs,
      ["aligned complete visitors, leads, qualified_leads (or funnel_conversion)"],
      [EXTRA_HEADLINE_CONTRACTS.funnel.limitations],
    );
  }

  // ROAS (pairwise-complete across channel_performance)
  let totalChannelSpend = 0;
  let totalChannelRevenue = 0;
  let completeRoasChannels = 0;
  let excludedRoasChannels = 0;
  for (const ch of args.channels) {
    if (ch.spend !== null && ch.revenue !== null) {
      completeRoasChannels += 1;
      totalChannelSpend += ch.spend;
      totalChannelRevenue += ch.revenue;
    } else if (ch.spend !== null || ch.revenue !== null) {
      excludedRoasChannels += 1;
    }
  }
  if (excludedRoasChannels > 0) {
    warnings.push(
      `Channel ROAS excluded ${String(excludedRoasChannels)} incomplete channel record(s) missing spend or revenue.`,
    );
  }
  if (completeRoasChannels > 0 && totalChannelSpend > 0) {
    out.roas = {
      key: "roas",
      label: EXTRA_HEADLINE_CONTRACTS.roas.label,
      value: round4(totalChannelRevenue / totalChannelSpend),
      unit: EXTRA_HEADLINE_CONTRACTS.roas.unit,
      status: "calculated",
      dataKind: "calculated",
      completeness: "complete",
      formula: "sum(channel.revenue) / sum(channel.spend) across complete channel records",
      requiredInputs: EXTRA_HEADLINE_CONTRACTS.roas.requiredInputs,
      inputsUsed: [
        `complete_channels=${String(completeRoasChannels)}`,
        `spend=${String(round2(totalChannelSpend))}`,
        `revenue=${String(round2(totalChannelRevenue))}`,
      ],
      missingInputs: [],
      periodStart: args.channels[0]?.periodStart ?? null,
      periodEnd: args.channels[0]?.periodEnd ?? null,
      source: "Channel performance ledger (pairwise complete)",
      limitations: [EXTRA_HEADLINE_CONTRACTS.roas.limitations],
    };
  } else {
    out.roas = unavailableMetric(
      "roas",
      EXTRA_HEADLINE_CONTRACTS.roas.label,
      EXTRA_HEADLINE_CONTRACTS.roas.unit,
      EXTRA_HEADLINE_CONTRACTS.roas.formula,
      EXTRA_HEADLINE_CONTRACTS.roas.requiredInputs,
      ["channel records with spend (> 0) and revenue"],
      [EXTRA_HEADLINE_CONTRACTS.roas.limitations],
    );
  }

  return { headlineMetrics: out, warnings };
}
