import type {
  OnboardingState,
  SpecialistExecutionResult,
  SpecialistId,
  WorkflowDefinitionSummary,
  WorkflowType,
} from "@outpost/shared";

export type WorkflowStepKind = "specialist" | "synthesis" | "memory" | "approval";

export type TaskRecoveryPolicy = "idempotent_requeue" | "fail_if_ambiguous";

export interface StepBuildContext {
  state: OnboardingState;
  input: Record<string, unknown>;
  outputs: Map<string, SpecialistExecutionResult>;
}

export interface WorkflowStepDef {
  key: string;
  kind: WorkflowStepKind;
  specialistId?: SpecialistId | undefined;
  taskType: string | ((ctx: StepBuildContext) => string);
  dependsOn: string[];
  recoveryPolicy?: TaskRecoveryPolicy | undefined;
  buildInput?: (ctx: StepBuildContext) => Record<string, unknown>;
}

export interface WorkflowDefinition {
  type: WorkflowType;
  label: string;
  description: string;
  steps: WorkflowStepDef[];
}

function icpSnake(state: OnboardingState): Record<string, unknown> {
  return {
    target_industries: state.icp?.targetIndustries ?? [],
    buyer_roles: state.icp?.buyerRoles ?? [],
    decision_makers: state.icp?.decisionMakers ?? [],
    customer_pain_points: state.icp?.customerPainPoints ?? [],
    purchase_triggers: state.icp?.purchaseTriggers ?? [],
    company_sizes: state.icp?.companySizes ?? [],
    geographic_markets: state.icp?.geographicMarkets ?? [],
    competitors: state.marketing?.competitors ?? [],
  };
}

function featureList(
  state: OnboardingState,
  input: Record<string, unknown>,
): Record<string, unknown>[] {
  const provided = input.features;
  if (Array.isArray(provided)) return provided as Record<string, unknown>[];
  const core = state.product?.coreFeatures ?? [];
  const benefits = state.product?.customerBenefits ?? [];
  return core.map((name, index) => ({
    name,
    description: state.product?.problemSolved ?? "",
    buyer_outcome: benefits[index] ?? "",
  }));
}

function positioningSnake(
  state: OnboardingState,
  input: Record<string, unknown>,
): Record<string, unknown> {
  const competitors = Array.isArray(input.competitors)
    ? (input.competitors as Record<string, unknown>[])
    : (state.marketing?.competitors ?? []).map((name) => ({ name }));
  return {
    positioning: state.marketing?.positioning ?? "",
    differentiators: state.product?.differentiation ? [state.product.differentiation] : [],
    customer_benefits: state.product?.customerBenefits ?? [],
    target_audience: (state.icp?.buyerRoles ?? []).join(", "),
    category: state.identity?.industry ?? "",
    competitors,
  };
}

function synthesisStep(key: string, dependsOn: string[]): WorkflowStepDef {
  return { key, kind: "synthesis", taskType: "synthesis", dependsOn };
}

export const WORKFLOW_DEFINITIONS: Record<WorkflowType, WorkflowDefinition> = {
  market_opportunity_analysis: {
    type: "market_opportunity_analysis",
    label: "Market opportunity analysis",
    description:
      "Market intelligence + AI product literacy + positioning, synthesized into an opportunity report.",
    steps: [
      {
        key: "market",
        kind: "specialist",
        specialistId: "market_intelligence",
        taskType: "icp_analysis",
        dependsOn: [],
        buildInput: ({ state }) => icpSnake(state),
      },
      {
        key: "ai_literacy",
        kind: "specialist",
        specialistId: "technical_translator",
        taskType: "ai_capability_mapping",
        dependsOn: [],
        buildInput: ({ state, input }) => ({
          features: featureList(state, input),
          glossary: input.glossary ?? {},
        }),
      },
      {
        key: "positioning",
        kind: "specialist",
        specialistId: "positioning_architect",
        taskType: "competitive_matrix",
        dependsOn: ["market"],
        buildInput: ({ state, input }) => positioningSnake(state, input),
      },
      synthesisStep("synthesis", ["ai_literacy", "positioning"]),
    ],
  },
  company_positioning: {
    type: "company_positioning",
    label: "Company positioning",
    description:
      "Market evidence → competitor analysis → positioning → technical storytelling structure.",
    steps: [
      {
        key: "market",
        kind: "specialist",
        specialistId: "market_intelligence",
        taskType: "opportunity_report",
        dependsOn: [],
        buildInput: ({ state }) => icpSnake(state),
      },
      {
        key: "competitors",
        kind: "specialist",
        specialistId: "positioning_architect",
        taskType: "competitive_matrix",
        dependsOn: ["market"],
        buildInput: ({ state, input }) => positioningSnake(state, input),
      },
      {
        key: "positioning",
        kind: "specialist",
        specialistId: "positioning_architect",
        taskType: "positioning_analysis",
        dependsOn: ["competitors"],
        buildInput: ({ state, input }) => positioningSnake(state, input),
      },
      {
        key: "storytelling",
        kind: "specialist",
        specialistId: "technical_translator",
        taskType: "feature_translation",
        dependsOn: ["positioning"],
        buildInput: ({ state, input }) => ({
          features: featureList(state, input),
          target_audience_role: (state.icp?.buyerRoles ?? [])[0] ?? "",
        }),
      },
    ],
  },
  gtm_strategy: {
    type: "gtm_strategy",
    label: "GTM strategy",
    description:
      "Market + positioning feed a GTM plan, with growth experiments and measurement in parallel.",
    steps: [
      {
        key: "market",
        kind: "specialist",
        specialistId: "market_intelligence",
        taskType: "icp_analysis",
        dependsOn: [],
        buildInput: ({ state }) => icpSnake(state),
      },
      {
        key: "positioning",
        kind: "specialist",
        specialistId: "positioning_architect",
        taskType: "positioning_analysis",
        dependsOn: ["market"],
        buildInput: ({ state, input }) => positioningSnake(state, input),
      },
      {
        key: "gtm",
        kind: "specialist",
        specialistId: "distribution_strategist",
        taskType: "gtm_plan",
        dependsOn: ["positioning"],
        buildInput: ({ state, input }) => ({
          channels: Array.isArray(input.channels)
            ? input.channels
            : (state.marketing?.acquisitionChannels ?? []).map((name) => ({ name })),
          segments: state.icp?.targetIndustries ?? [],
          launch_milestones: input.launchMilestones ?? [],
        }),
      },
      {
        key: "growth",
        kind: "specialist",
        specialistId: "distribution_strategist",
        taskType: "growth_experiment_prioritization",
        dependsOn: ["gtm"],
        buildInput: ({ input }) => ({ hypotheses: input.hypotheses ?? [] }),
      },
      {
        key: "measurement",
        kind: "specialist",
        specialistId: "analytics_evaluator",
        taskType: "metrics_calculation",
        dependsOn: ["gtm"],
        buildInput: ({ input }) => ({ periods: input.periods ?? [] }),
      },
    ],
  },
  content_strategy: {
    type: "content_strategy",
    label: "Content strategy",
    description:
      "Memory retrieval → storytelling → positioning validation → brief → human review gate.",
    steps: [
      {
        key: "memory",
        kind: "memory",
        taskType: "memory_retrieval",
        dependsOn: [],
      },
      {
        key: "storytelling",
        kind: "specialist",
        specialistId: "technical_translator",
        taskType: "feature_translation",
        dependsOn: ["memory"],
        buildInput: ({ state, input }) => ({ features: featureList(state, input) }),
      },
      {
        key: "validation",
        kind: "specialist",
        specialistId: "content_auditor",
        taskType: "content_audit",
        dependsOn: ["storytelling"],
        buildInput: ({ outputs }) => {
          const translation = outputs.get("storytelling");
          const map =
            (translation?.structuredOutput.feature_benefit_map as
              { capability?: string; buyer_outcome?: string }[] | undefined) ?? [];
          return {
            body: map
              .map((row) => `${row.capability ?? ""}: ${row.buyer_outcome ?? ""}`)
              .join("\n"),
            voice_rules: [],
            prohibited_claims: [],
            required_terms: [],
          };
        },
      },
      synthesisStep("brief", ["validation"]),
      {
        key: "human_review",
        kind: "approval",
        taskType: "human_review",
        dependsOn: ["brief"],
      },
    ],
  },
  growth_experiment: {
    type: "growth_experiment",
    label: "Growth experiment",
    description:
      "Hypotheses → sales funnel → prioritization → measurement framework → results tracking plan.",
    steps: [
      {
        key: "hypotheses",
        kind: "specialist",
        specialistId: "distribution_strategist",
        taskType: "growth_experiment_prioritization",
        dependsOn: [],
        buildInput: ({ input }) => ({ hypotheses: input.hypotheses ?? [] }),
      },
      {
        key: "sales_funnel",
        kind: "specialist",
        specialistId: "workflow_planner",
        taskType: "sales_funnel_analysis",
        dependsOn: ["hypotheses"],
        buildInput: ({ input }) => ({
          stages: input.stages ?? [],
          ...(input.stageCountsAreExclusive !== undefined
            ? { stage_counts_are_exclusive: input.stageCountsAreExclusive }
            : {}),
          average_deal_value: input.averageDealValue ?? null,
          qualification_criteria: input.qualificationCriteria ?? [],
          leads: input.leads ?? [],
        }),
      },
      {
        key: "prioritization",
        kind: "specialist",
        specialistId: "distribution_strategist",
        taskType: "growth_experiment_prioritization",
        dependsOn: ["sales_funnel"],
        buildInput: ({ input }) => ({ hypotheses: input.hypotheses ?? [] }),
      },
      {
        key: "measurement",
        kind: "specialist",
        specialistId: "analytics_evaluator",
        taskType: inputHasExperimentData,
        dependsOn: ["prioritization"],
        buildInput: ({ input }) => measurementInput(input),
      },
      synthesisStep("results_tracking", ["measurement"]),
    ],
  },
};

function inputHasExperimentData(ctx: StepBuildContext): string {
  return ctx.input.control && ctx.input.variant ? "experiment_evaluation" : "metrics_calculation";
}

function measurementInput(input: Record<string, unknown>): Record<string, unknown> {
  if (input.control && input.variant) {
    return { control: input.control, variant: input.variant };
  }
  return { periods: input.periods ?? [] };
}

for (const definition of Object.values(WORKFLOW_DEFINITIONS)) {
  const keys = new Set(definition.steps.map((step) => step.key));
  for (const step of definition.steps) {
    for (const dependency of step.dependsOn) {
      if (!keys.has(dependency)) {
        throw new Error(
          `Workflow ${definition.type} step ${step.key} depends on unknown step ${dependency}`,
        );
      }
    }
  }
}

export function summarizeWorkflowDefinitions(): WorkflowDefinitionSummary[] {
  return Object.values(WORKFLOW_DEFINITIONS).map((definition) => ({
    type: definition.type,
    label: definition.label,
    description: definition.description,
    hasApprovalCheckpoint: definition.steps.some((step) => step.kind === "approval"),
    steps: definition.steps.map((step) => ({
      key: step.key,
      kind: step.kind,
      specialistId: step.specialistId ?? null,
      taskType: typeof step.taskType === "string" ? step.taskType : "dynamic_measurement",
      dependsOn: [...step.dependsOn],
    })),
  }));
}
