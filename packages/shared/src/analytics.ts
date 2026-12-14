import { z } from "zod";

/**
 * Shared analytics contracts: marketing projects, experiments, metric
 * records with provenance, snapshots, and channel performance. Units are
 * canonical per metric key — a record whose unit disagrees is rejected.
 */

export const METRIC_KEYS = [
  "visitors",
  "leads",
  "qualified_leads",
  "cac",
  "channel_acquisition_cost",
  "lead_to_customer_conversion",
  "landing_page_conversion",
  "funnel_conversion",
  "sales_conversion",
  "mrr",
  "arr",
  "revenue_per_customer",
  "ltv",
  "revenue_attribution",
  "customer_retention",
  "churn_rate",
  "expansion_revenue",
  "cohort_retention_rate",
  "posts_published",
  "impressions",
  "engagement_rate",
  "click_through_rate",
  "content_assisted_conversions",
] as const;
export const MetricKeySchema = z.enum(METRIC_KEYS);
export type MetricKey = z.infer<typeof MetricKeySchema>;

export const METRIC_UNITS: Record<MetricKey, string> = {
  visitors: "count",
  leads: "count",
  qualified_leads: "count",
  cac: "usd",
  channel_acquisition_cost: "usd",
  lead_to_customer_conversion: "ratio",
  landing_page_conversion: "ratio",
  funnel_conversion: "ratio",
  sales_conversion: "ratio",
  mrr: "usd_per_month",
  arr: "usd_per_year",
  revenue_per_customer: "usd",
  ltv: "usd",
  revenue_attribution: "usd",
  customer_retention: "ratio",
  churn_rate: "ratio",
  expansion_revenue: "usd",
  cohort_retention_rate: "ratio",
  posts_published: "count",
  impressions: "count",
  engagement_rate: "ratio",
  click_through_rate: "ratio",
  content_assisted_conversions: "count",
};

export const METRIC_LABELS: Record<MetricKey, string> = {
  visitors: "Visitors",
  leads: "Leads",
  qualified_leads: "Qualified leads",
  cac: "CAC",
  channel_acquisition_cost: "Channel acquisition cost",
  lead_to_customer_conversion: "Lead-to-customer conversion",
  landing_page_conversion: "Landing page conversion",
  funnel_conversion: "Funnel conversion",
  sales_conversion: "Sales conversion",
  mrr: "MRR",
  arr: "ARR",
  revenue_per_customer: "Revenue per customer",
  ltv: "LTV",
  revenue_attribution: "Revenue attribution",
  customer_retention: "Customer retention",
  churn_rate: "Churn rate",
  expansion_revenue: "Expansion revenue",
  cohort_retention_rate: "Cohort retention rate",
  posts_published: "Posts published",
  impressions: "Impressions",
  engagement_rate: "Engagement rate",
  click_through_rate: "Click-through rate",
  content_assisted_conversions: "Content-assisted conversions",
};

export const MetricDataKindSchema = z.enum(["actual", "estimated", "manual_entry"]);
export type MetricDataKind = z.infer<typeof MetricDataKindSchema>;

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

export const ProjectStatusSchema = z.enum([
  "planned",
  "active",
  "paused",
  "completed",
  "cancelled",
]);
export type ProjectStatus = z.infer<typeof ProjectStatusSchema>;

export const MarketingProjectSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  companyId: z.uuid(),
  name: z.string().min(1).max(200),
  objective: z.string().min(1).max(1000),
  targetAudience: z.string().max(500).nullable(),
  channels: z.array(z.string()).max(20),
  startDate: dateOnly.nullable(),
  endDate: dateOnly.nullable(),
  ownerId: z.uuid().nullable(),
  status: ProjectStatusSchema,
  expectedOutcome: z.string().max(1000).nullable(),
  actualOutcome: z.string().max(1000).nullable(),
  createdBy: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type MarketingProject = z.infer<typeof MarketingProjectSchema>;

const projectDatesRefine = (v: {
  startDate?: string | null | undefined;
  endDate?: string | null | undefined;
}) => !v.startDate || !v.endDate || v.endDate >= v.startDate;

export const CreateProjectInputSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    objective: z.string().trim().min(1).max(1000),
    targetAudience: z.string().trim().max(500).optional(),
    channels: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
    startDate: dateOnly.optional(),
    endDate: dateOnly.optional(),
    ownerId: z.uuid().optional(),
    status: ProjectStatusSchema.optional(),
    expectedOutcome: z.string().trim().max(1000).optional(),
    actualOutcome: z.string().trim().max(1000).optional(),
  })
  .refine(projectDatesRefine, {
    error: "endDate must be on or after startDate",
    path: ["endDate"],
  });
export type CreateProjectInput = z.infer<typeof CreateProjectInputSchema>;

export const UpdateProjectInputSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    objective: z.string().trim().min(1).max(1000).optional(),
    targetAudience: z.string().trim().max(500).nullable().optional(),
    channels: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    startDate: dateOnly.nullable().optional(),
    endDate: dateOnly.nullable().optional(),
    ownerId: z.uuid().nullable().optional(),
    status: ProjectStatusSchema.optional(),
    expectedOutcome: z.string().trim().max(1000).nullable().optional(),
    actualOutcome: z.string().trim().max(1000).nullable().optional(),
  })
  .refine(projectDatesRefine, {
    error: "endDate must be on or after startDate",
    path: ["endDate"],
  });
export type UpdateProjectInput = z.infer<typeof UpdateProjectInputSchema>;

export const ExperimentStatusSchema = z.enum([
  "planned",
  "running",
  "paused",
  "completed",
  "cancelled",
]);
export type ExperimentStatus = z.infer<typeof ExperimentStatusSchema>;

export const ExperimentVariantSchema = z.object({
  id: z.uuid(),
  experimentId: z.uuid(),
  name: z.string().min(1).max(80),
  description: z.string().max(500).nullable(),
  visitors: z.number().int().min(0),
  conversions: z.number().int().min(0),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ExperimentVariant = z.infer<typeof ExperimentVariantSchema>;

export const MarketingExperimentSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  companyId: z.uuid(),
  projectId: z.uuid().nullable(),
  title: z.string().min(1).max(200),
  hypothesis: z.string().min(1).max(2000),
  description: z.string().max(2000).nullable(),
  targetSegment: z.string().max(500).nullable(),
  channel: z.string().max(80).nullable(),
  primaryMetric: z.string().min(1).max(80),
  secondaryMetrics: z.array(z.string()).max(10),
  successCriteria: z.string().max(1000).nullable(),
  status: ExperimentStatusSchema,
  startDate: dateOnly.nullable(),
  endDate: dateOnly.nullable(),
  conclusion: z.string().max(1000).nullable(),
  nextAction: z.string().max(1000).nullable(),
  priorityScore: z.number().nullable(),
  createdBy: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type MarketingExperiment = z.infer<typeof MarketingExperimentSchema>;

export const ExperimentWithVariantsSchema = MarketingExperimentSchema.extend({
  variants: z.array(ExperimentVariantSchema),
});
export type ExperimentWithVariants = z.infer<typeof ExperimentWithVariantsSchema>;

export const CreateExperimentInputSchema = z
  .object({
    projectId: z.uuid().optional(),
    title: z.string().trim().min(1).max(200),
    hypothesis: z.string().trim().min(1).max(2000),
    description: z.string().trim().max(2000).optional(),
    targetSegment: z.string().trim().max(500).optional(),
    channel: z.string().trim().max(80).optional(),
    primaryMetric: z.string().trim().min(1).max(80),
    secondaryMetrics: z.array(z.string()).max(10).default([]),
    successCriteria: z.string().trim().max(1000).optional(),
    status: ExperimentStatusSchema.optional(),
    startDate: dateOnly.optional(),
    endDate: dateOnly.optional(),
    /** ICE inputs (0-10 inclusive on each dimension) used to compute priority_score. */
    impact: z.number().min(0).max(10).optional(),
    confidence: z.number().min(0).max(10).optional(),
    ease: z.number().min(0).max(10).optional(),
    variants: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(80),
            description: z.string().max(500).optional(),
            visitors: z.number().int().min(0).default(0),
            conversions: z.number().int().min(0).default(0),
          })
          .refine((v) => v.conversions <= v.visitors, {
            error: "conversions cannot exceed visitors",
            path: ["conversions"],
          }),
      )
      .max(10)
      .optional(),
  })
  .refine(projectDatesRefine, {
    error: "endDate must be on or after startDate",
    path: ["endDate"],
  })
  .refine(
    (v) => {
      const provided = [v.impact, v.confidence, v.ease].filter((x) => x !== undefined).length;
      return provided === 0 || provided === 3;
    },
    {
      error: "impact, confidence, and ease (0-10) must all be provided together",
      path: ["impact"],
    },
  );
export type CreateExperimentInput = z.infer<typeof CreateExperimentInputSchema>;

const ExperimentArmCountsSchema = z
  .object({
    visitors: z.number().int().min(0),
    conversions: z.number().int().min(0),
  })
  .refine((v) => v.conversions <= v.visitors, {
    error: "conversions cannot exceed visitors",
    path: ["conversions"],
  });

export const RecordExperimentResultsInputSchema = z.object({
  control: ExperimentArmCountsSchema,
  variant: ExperimentArmCountsSchema,
  conclusion: z.string().trim().max(1000).optional(),
  nextAction: z.string().trim().max(1000).optional(),
});
export type RecordExperimentResultsInput = z.infer<typeof RecordExperimentResultsInputSchema>;

export const UpsertExperimentVariantsInputSchema = z
  .object({
    variants: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(80),
            description: z.string().trim().max(500).optional(),
            visitors: z.number().int().min(0).default(0),
            conversions: z.number().int().min(0).default(0),
          })
          .refine((v) => v.conversions <= v.visitors, {
            error: "conversions cannot exceed visitors",
            path: ["conversions"],
          }),
      )
      .min(1)
      .max(10),
  })
  .refine(
    (v) => {
      const names = v.variants.map((item) => item.name.toLowerCase());
      return new Set(names).size === names.length;
    },
    { error: "variant names must be unique within an experiment", path: ["variants"] },
  );
export type UpsertExperimentVariantsInput = z.infer<typeof UpsertExperimentVariantsInputSchema>;

export const ExperimentResultSchema = z.object({
  id: z.uuid(),
  experimentId: z.uuid(),
  controlRate: z.number().nullable(),
  variantRate: z.number().nullable(),
  absoluteLift: z.number().nullable(),
  relativeLift: z.number().nullable(),
  pValue: z.number().nullable(),
  significant: z.boolean(),
  sampleSize: z.number().int().min(0),
  method: z.string(),
  createdAt: z.iso.datetime(),
});
export type ExperimentResult = z.infer<typeof ExperimentResultSchema>;

export const MarketingMetricSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  companyId: z.uuid(),
  projectId: z.uuid().nullable(),
  experimentId: z.uuid().nullable(),
  metricKey: MetricKeySchema,
  value: z.number(),
  unit: z.string().min(1).max(40),
  periodStart: dateOnly,
  periodEnd: dateOnly,
  source: z.string().min(1).max(200),
  sourceReference: z.string().max(500).nullable(),
  calculationMethod: z.string().min(1).max(500),
  dataKind: MetricDataKindSchema,
  completeness: z.enum(["complete", "partial"]),
  recordedBy: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type MarketingMetric = z.infer<typeof MarketingMetricSchema>;

export const CreateMetricInputSchema = z
  .object({
    projectId: z.uuid().optional(),
    experimentId: z.uuid().optional(),
    metricKey: MetricKeySchema,
    value: z.number(),
    unit: z.string().min(1).max(40).optional(),
    periodStart: dateOnly,
    periodEnd: dateOnly,
    source: z.string().trim().min(1).max(200),
    sourceReference: z.string().trim().max(500).optional(),
    calculationMethod: z.string().trim().min(1).max(500),
    dataKind: MetricDataKindSchema,
    completeness: z.enum(["complete", "partial"]).default("complete"),
  })
  .refine((v) => v.periodEnd >= v.periodStart, {
    error: "periodEnd must be on or after periodStart",
    path: ["periodEnd"],
  })
  .refine((v) => v.unit === undefined || v.unit === METRIC_UNITS[v.metricKey], {
    error: "unit must match the canonical unit for this metric",
    path: ["unit"],
  })
  .refine((v) => v.value >= 0, {
    error: "metric value cannot be negative",
    path: ["value"],
  })
  .refine((v) => METRIC_UNITS[v.metricKey] !== "ratio" || (v.value >= 0 && v.value <= 1), {
    error: "ratio metrics must be between 0 and 1",
    path: ["value"],
  });
export type CreateMetricInput = z.infer<typeof CreateMetricInputSchema>;

export const ChannelPerformanceSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  companyId: z.uuid(),
  channel: z.string().min(1).max(80),
  periodStart: dateOnly,
  periodEnd: dateOnly,
  spend: z.number().nullable(),
  impressions: z.number().int().nullable(),
  clicks: z.number().int().nullable(),
  conversions: z.number().int().nullable(),
  revenue: z.number().nullable(),
  source: z.string().min(1).max(200),
  dataKind: MetricDataKindSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ChannelPerformance = z.infer<typeof ChannelPerformanceSchema>;

export const UpsertChannelPerformanceInputSchema = z
  .object({
    channel: z.string().trim().min(1).max(80),
    periodStart: dateOnly,
    periodEnd: dateOnly,
    spend: z.number().min(0).optional(),
    impressions: z.number().int().min(0).optional(),
    clicks: z.number().int().min(0).optional(),
    conversions: z.number().int().min(0).optional(),
    revenue: z.number().min(0).optional(),
    source: z.string().trim().min(1).max(200),
    dataKind: MetricDataKindSchema,
  })
  .refine((v) => v.periodEnd >= v.periodStart, {
    error: "periodEnd must be on or after periodStart",
    path: ["periodEnd"],
  })
  .refine(
    (v) => v.clicks === undefined || v.impressions === undefined || v.clicks <= v.impressions,
    {
      error: "clicks cannot exceed impressions",
      path: ["clicks"],
    },
  );
export type UpsertChannelPerformanceInput = z.infer<typeof UpsertChannelPerformanceInputSchema>;

export const MetricSnapshotSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  companyId: z.uuid(),
  periodStart: dateOnly,
  periodEnd: dateOnly,
  metrics: z.record(z.string(), z.unknown()),
  generatedBy: z.enum(["system", "specialist", "manual"]),
  createdAt: z.iso.datetime(),
});
export type MetricSnapshot = z.infer<typeof MetricSnapshotSchema>;

export const HEADLINE_METRIC_KEYS = [
  "cac",
  "ltv",
  "mrr",
  "arr",
  "churn_rate",
  "customer_retention",
  "conversion",
  "funnel",
  "roas",
] as const;
export type HeadlineMetricKey = (typeof HEADLINE_METRIC_KEYS)[number];

export const HeadlineMetricStatusSchema = z.enum(["calculated", "user_recorded", "unavailable"]);
export type HeadlineMetricStatus = z.infer<typeof HeadlineMetricStatusSchema>;

export const HeadlineMetricSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  value: z.number().nullable(),
  unit: z.string().min(1),
  status: HeadlineMetricStatusSchema,
  dataKind: z.union([MetricDataKindSchema, z.enum(["calculated", "unavailable"])]),
  completeness: z.enum(["complete", "partial", "unavailable"]),
  formula: z.string().min(1),
  requiredInputs: z.array(z.string()),
  inputsUsed: z.array(z.string()),
  missingInputs: z.array(z.string()),
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
  source: z.string().min(1),
  limitations: z.array(z.string()),
});
export type HeadlineMetric = z.infer<typeof HeadlineMetricSchema>;

export const AnalyticsOverviewSchema = z.object({
  period: z.object({ from: dateOnly.nullable(), to: dateOnly.nullable() }),
  metrics: z.record(
    z.string(),
    z.object({
      value: z.number(),
      unit: z.string(),
      periodStart: dateOnly,
      periodEnd: dateOnly,
      source: z.string(),
      dataKind: MetricDataKindSchema,
      completeness: z.enum(["complete", "partial"]),
    }),
  ),
  headlineMetrics: z.record(z.string(), HeadlineMetricSchema).optional(),
  projectsByStatus: z.record(z.string(), z.number().int()),
  experimentsByStatus: z.record(z.string(), z.number().int()),
  channels: z.array(ChannelPerformanceSchema),
  warnings: z.array(z.string()),
});
export type AnalyticsOverview = z.infer<typeof AnalyticsOverviewSchema>;

export const WorkflowOutcomeSchema = z.object({
  id: z.uuid(),
  workflowRunId: z.uuid().nullable(),
  workflowTaskId: z.uuid().nullable(),
  outcomeType: z.string().min(1),
  summary: z.string().min(1),
  metrics: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
});
export type WorkflowOutcome = z.infer<typeof WorkflowOutcomeSchema>;

export const AnalyticsPaginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
export type AnalyticsPagination = z.infer<typeof AnalyticsPaginationSchema>;

export const ProjectListResponseSchema = z.object({
  projects: z.array(MarketingProjectSchema),
  total: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).optional(),
  offset: z.number().int().min(0).optional(),
});
export type ProjectListResponse = z.infer<typeof ProjectListResponseSchema>;

export const ExperimentListResponseSchema = z.object({
  experiments: z.array(MarketingExperimentSchema),
  total: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).optional(),
  offset: z.number().int().min(0).optional(),
});
export type ExperimentListResponse = z.infer<typeof ExperimentListResponseSchema>;

export const MetricListResponseSchema = z.object({
  metrics: z.array(MarketingMetricSchema),
  total: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).optional(),
  offset: z.number().int().min(0).optional(),
});
export type MetricListResponse = z.infer<typeof MetricListResponseSchema>;

export const SnapshotListResponseSchema = z.object({
  snapshots: z.array(MetricSnapshotSchema),
  total: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).optional(),
  offset: z.number().int().min(0).optional(),
});
export type SnapshotListResponse = z.infer<typeof SnapshotListResponseSchema>;

export const ChannelListResponseSchema = z.object({
  channels: z.array(ChannelPerformanceSchema),
  total: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).optional(),
  offset: z.number().int().min(0).optional(),
});
export type ChannelListResponse = z.infer<typeof ChannelListResponseSchema>;

export const ProjectPerformanceSchema = z.object({
  project: MarketingProjectSchema,
  experiments: z.array(MarketingExperimentSchema),
  metrics: z.record(
    z.string(),
    z.object({
      value: z.number(),
      unit: z.string(),
      periodStart: dateOnly,
      periodEnd: dateOnly,
      source: z.string(),
      dataKind: MetricDataKindSchema,
      completeness: z.enum(["complete", "partial"]),
    }),
  ),
  workflowOutcomes: z.array(WorkflowOutcomeSchema).optional(),
  warnings: z.array(z.string()),
});
export type ProjectPerformance = z.infer<typeof ProjectPerformanceSchema>;
