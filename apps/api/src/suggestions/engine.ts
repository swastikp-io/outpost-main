import { createHash } from "node:crypto";
import type {
  CompanyMemoryEntry,
  ContentItem,
  OnboardingState,
  SuggestionCategory,
  WorkflowRun,
} from "@outpost/shared";

export interface GeneratedSuggestion {
  title: string;
  description: string;
  suggestedPrompt: string;
  category: SuggestionCategory;
  rationale: string;
  priority: number;
  dedupeKey: string;
  evidence: string[];
  relatedWorkflowId: string | null;
}

export interface SuggestionEngineInput {
  state: OnboardingState;
  memories: CompanyMemoryEntry[];
  approvedContent: Pick<ContentItem, "platform" | "body">[];
  workflows: Pick<WorkflowRun, "id" | "workflowType" | "status">[];
}

function dedupeKey(rule: string, facts: string): string {
  return createHash("sha256").update(`${rule}|${facts}`).digest("hex").slice(0, 32);
}

function present(value: string | undefined | null): boolean {
  return typeof value === "string" && value.trim() !== "";
}

function nonEmpty(values: string[] | undefined): string[] {
  return (values ?? []).filter((value) => value.trim() !== "");
}

/** Stable signature of the context a generation was based on. */
export function computeContextSignature(input: SuggestionEngineInput): string {
  const { state } = input;
  const snapshot = {
    identity: state.identity ?? null,
    product: state.product ?? null,
    icp: state.icp ?? null,
    marketing: state.marketing ?? null,
    social: state.social ?? null,
    memories: input.memories
      .map(
        (m) =>
          `${m.id}:${m.approvalStatus}:${m.memoryType}:${m.archivedAt ?? ""}:${m.supersededBy ?? ""}`,
      )
      .sort(),
    approved: input.approvedContent.map((c) => `${c.platform}:${c.body.slice(0, 40)}`).sort(),
    workflows: input.workflows.map((w) => `${w.workflowType}:${w.status}`).sort(),
  };
  return createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
}

/**
 * Deterministic contextual rules. Every suggestion is derived from fields
 * actually present (or verifiably absent) in the company's own records;
 * prompts embed those facts and never internal ids or credentials.
 */
export function generateSuggestions(input: SuggestionEngineInput): GeneratedSuggestion[] {
  const { state } = input;
  const out: GeneratedSuggestion[] = [];
  const add = (
    s: Omit<GeneratedSuggestion, "dedupeKey" | "relatedWorkflowId"> & {
      keyFacts: string;
      relatedWorkflowId?: string | null;
    },
  ) => {
    out.push({
      title: s.title,
      description: s.description,
      suggestedPrompt: s.suggestedPrompt,
      category: s.category,
      rationale: s.rationale,
      priority: Math.max(1, Math.min(100, Math.round(s.priority))),
      dedupeKey: dedupeKey(s.title, s.keyFacts),
      evidence: s.evidence,
      relatedWorkflowId: s.relatedWorkflowId ?? null,
    });
  };

  const textOr = (value: string | undefined, fallback: string): string => {
    const trimmed = value?.trim();
    return trimmed !== undefined && trimmed !== "" ? trimmed : fallback;
  };
  const name = textOr(state.identity?.name, "your company");
  const industry = textOr(state.identity?.industry, "your industry");
  const product = state.product;
  const icp = state.icp;
  const marketing = state.marketing;
  const competitors = nonEmpty(marketing?.competitors);
  const objectives = nonEmpty(marketing?.marketingObjectives);
  const channels = nonEmpty(marketing?.acquisitionChannels);
  const linkedinCount = input.approvedContent.filter((c) => c.platform === "linkedin").length;
  const xCount = input.approvedContent.filter((c) => c.platform === "x").length;
  const activeMemories = input.memories.filter(
    (m) => m.approvalStatus !== "rejected" && !m.archivedAt && !m.supersededBy,
  );
  const memoriesByType = (type: string) => activeMemories.filter((m) => m.memoryType === type);
  const unverifiedCount = activeMemories.filter((m) => m.approvalStatus === "unverified").length;

  // --- Missing identity/product information -------------------------------
  if (!present(state.identity?.description)) {
    add({
      keyFacts: "missing-description",
      title: "Add a one-line company description",
      description:
        "Outpost has no description of what the company does, so Claude has to guess the basics.",
      rationale:
        "Every Outpost recommendation starts from your profile; without a description, positioning and content work begins from assumptions.",
      suggestedPrompt: `Help me write a one-line description of ${name} for our Outpost profile, based on what we build and who we serve. Ask me only what's missing.`,
      category: "positioning",
      priority: 85,
      evidence: ["No company description recorded"],
    });
  }
  if (!present(state.identity?.websiteUrl)) {
    add({
      keyFacts: "missing-website",
      title: "Record the company website",
      description: "The company website is missing from the profile.",
      rationale:
        "Website context anchors competitor and messaging research; it also confirms the public face of the company to outsiders.",
      suggestedPrompt: `Update our Outpost profile: I'll give you ${name}'s website and confirm the one-line description to store with it.`,
      category: "positioning",
      priority: 40,
      evidence: ["No company website recorded"],
    });
  }
  if (!present(product?.whatBuild)) {
    add({
      keyFacts: "missing-what-build",
      title: "Clarify what the product builds",
      description: "The product summary is empty, so downstream suggestions can't be specific.",
      rationale:
        "Without a clear 'what we build', content, positioning, and sales suggestions stay generic.",
      suggestedPrompt: `Help me describe what ${name} builds in one clear sentence for ${industry} buyers. Interview me briefly, then draft it for saving to Outpost.`,
      category: "technical_storytelling",
      priority: 80,
      evidence: ["Product 'what we build' is empty"],
    });
  }
  if (!present(product?.problemSolved)) {
    add({
      keyFacts: "missing-problem",
      title: "Name the problem the product solves",
      description: "No problem statement is recorded for the product.",
      rationale:
        "Problem statements drive pain-point messaging and ICP targeting; missing ones force generic copy.",
      suggestedPrompt: `Help me state the core problem ${name} solves for ${nonEmpty(icp?.buyerRoles)[0] ?? "our buyers"} in ${industry}. Draft two options and ask which fits.`,
      category: "customer_psychology",
      priority: 80,
      evidence: ["Product problem statement is empty"],
    });
  }
  if (nonEmpty(product?.coreFeatures).length === 0) {
    add({
      keyFacts: "missing-features",
      title: "List core product features",
      description:
        "No core features are recorded, so feature-to-benefit translation has nothing to work with.",
      rationale:
        "Recorded features let Outpost map capabilities to buyer outcomes instead of inventing them.",
      suggestedPrompt: `Interview me for the 3-5 core features of ${name} and the outcome each one produces, then save them to our product profile.`,
      category: "technical_storytelling",
      priority: 65,
      evidence: ["No core features recorded"],
    });
  }
  if (nonEmpty(product?.customerBenefits).length === 0) {
    add({
      keyFacts: "missing-benefits",
      title: "Record the main customer benefits",
      description: "Customer benefits are missing from the product profile.",
      rationale:
        "Benefits are the raw material for positioning and LinkedIn/X content; without them copy defaults to feature lists.",
      suggestedPrompt: `Help me list the top customer benefits of ${name} for ${nonEmpty(icp?.buyerRoles)[0] ?? "our buyers"}, phrased as outcomes they care about.`,
      category: "technical_storytelling",
      priority: 70,
      evidence: ["No customer benefits recorded"],
    });
  }
  if (!present(product?.differentiation)) {
    add({
      keyFacts: "missing-differentiation",
      title: "Articulate what makes the product different",
      description: "Differentiation is not recorded, so positioning suggestions stay shallow.",
      rationale:
        "A recorded differentiator is what separates positioning advice from generic category advice.",
      suggestedPrompt: `Help me articulate what makes ${name} different from ${competitors[0] ?? "alternatives"}, using proof we can actually support.`,
      category: "positioning",
      priority: 75,
      evidence: ["No differentiation recorded"],
    });
  }

  // --- Positioning strength -------------------------------------------------
  const positioning = (marketing?.positioning ?? "").trim();
  if (positioning === "") {
    add({
      keyFacts: "missing-positioning",
      title: "Define the current positioning",
      description: "No positioning statement is stored for the company.",
      rationale:
        "Positioning is the anchor for content, GTM, and sales guidance; without it every artifact is improvised.",
      suggestedPrompt: `Run a positioning exercise for ${name}: use our ICP (${nonEmpty(icp?.targetIndustries).join(", ") || industry}) and competitors (${competitors.join(", ") || "to be identified"}), then draft a positioning statement for my approval.`,
      category: "positioning",
      priority: 90,
      evidence: ["No positioning statement recorded"],
    });
  } else if (positioning.length < 40) {
    add({
      keyFacts: `weak-positioning:${positioning}`,
      title: "Strengthen the positioning statement",
      description:
        "The stored positioning is very short, which limits how specifically Outpost can advise.",
      rationale:
        "Short positioning statements usually hide the audience/problem/differentiator structure that makes advice concrete.",
      suggestedPrompt: `Critique our current positioning — "${positioning}" — against our ICP and competitors, and draft a sharper version for my approval.`,
      category: "positioning",
      priority: 70,
      evidence: [`Positioning recorded but under 40 characters`],
    });
  }
  if (positioning !== "" && memoriesByType("positioning_decision").length === 0) {
    add({
      keyFacts: "no-positioning-decision-memory",
      title: "Record the positioning decision and its rationale",
      description: "Positioning exists in the profile but no decision memory explains why.",
      rationale:
        "A recorded decision (with source) prevents future content from quietly drifting away from the chosen position.",
      suggestedPrompt: `Help me record why ${name} chose its current positioning ("${positioning}") as a positioning decision memory, with the evidence behind it.`,
      category: "positioning",
      priority: 50,
      evidence: ["Positioning recorded, no positioning_decision memory"],
    });
  }

  // --- ICP gaps ---------------------------------------------------------------
  const icpGaps: {
    field: string;
    label: string;
    present: string[] | undefined;
    priority: number;
  }[] = [
    {
      field: "industries",
      label: "target industries",
      present: icp?.targetIndustries,
      priority: 85,
    },
    { field: "buyer-roles", label: "buyer roles", present: icp?.buyerRoles, priority: 85 },
    {
      field: "pain-points",
      label: "customer pain points",
      present: icp?.customerPainPoints,
      priority: 80,
    },
    {
      field: "purchase-triggers",
      label: "purchase triggers",
      present: icp?.purchaseTriggers,
      priority: 65,
    },
    { field: "company-sizes", label: "company sizes", present: icp?.companySizes, priority: 45 },
    {
      field: "geographies",
      label: "geographic markets",
      present: icp?.geographicMarkets,
      priority: 45,
    },
  ];
  for (const gap of icpGaps) {
    if (nonEmpty(gap.present).length === 0) {
      add({
        keyFacts: `icp-gap:${gap.field}`,
        title: `Define ${gap.label}`,
        description: `The ICP is missing ${gap.label}, so targeting advice stays generic.`,
        rationale: `Complete ICPs produce sharper segment, content, and sales suggestions; ${gap.label} is currently unrecorded.`,
        suggestedPrompt: `Help me define our ${gap.label} for ${name} in ${industry}. Ask targeted questions, then draft values I can approve and save.`,
        category: "customer_psychology",
        priority: gap.priority,
        evidence: [`ICP ${gap.label} not recorded`],
      });
    }
  }
  const industries = nonEmpty(icp?.targetIndustries);
  if (industries.length >= 2 && memoriesByType("icp_insight").length === 0) {
    add({
      keyFacts: `unexplored-segments:${industries.join(",")}`,
      title: "Explore your least-developed customer segment",
      description: `You target ${String(industries.length)} industries but have no recorded ICP insights to prioritize between them.`,
      rationale:
        "Segment-level insight is what turns a broad ICP list into sequenced GTM and content choices.",
      suggestedPrompt: `Compare our target segments (${industries.join(", ")}) for ${name}: which looks most underserved relative to our positioning ("${marketing?.positioning ?? "not recorded"}"), and what evidence would prove it?`,
      category: "customer_psychology",
      priority: 55,
      evidence: [
        `${String(industries.length)} target industries recorded`,
        "No icp_insight memory stored",
      ],
    });
  }

  // --- Competitors --------------------------------------------------------------
  const primaryCompetitor = competitors[0];
  if (primaryCompetitor === undefined) {
    add({
      keyFacts: "no-competitors",
      title: "Identify the main competitors",
      description: "No competitors are recorded, so differentiation advice has no anchor.",
      rationale:
        "Competitor-aware positioning and content need named alternatives to compare against.",
      suggestedPrompt: `Help me identify the main competitors for ${name} in ${industry} and record them with one-line positioning notes for each.`,
      category: "market_intelligence",
      priority: 75,
      evidence: ["No competitors recorded"],
    });
  } else {
    add({
      keyFacts: `competitor-deep-dive:${primaryCompetitor}`,
      title: `Deep-dive ${primaryCompetitor}'s positioning`,
      description: `${primaryCompetitor} is recorded as a competitor but has no intelligence stored beyond the name.`,
      rationale:
        "Knowing how the primary competitor frames itself turns differentiation from a claim into a comparison.",
      suggestedPrompt: `Analyze how ${primaryCompetitor} positions against ${name} ("${marketing?.positioning ?? "positioning not recorded"}") and save the competitor intelligence with its source.`,
      category: "market_intelligence",
      priority: 55,
      evidence: [`Competitor recorded: ${primaryCompetitor}`],
    });
    if (memoriesByType("competitor_intelligence").length === 0) {
      add({
        keyFacts: `no-competitor-memory:${primaryCompetitor}`,
        title: "Save competitor intelligence as memory",
        description:
          "Competitors are named in the profile but no competitor-intelligence memory exists.",
        rationale:
          "Memory is what Claude actually retrieves in later conversations; profile names alone don't carry the detail.",
        suggestedPrompt: `Research and save competitor intelligence memories for ${competitors.join(", ")}: positioning, strengths, gaps ${name} can exploit — each with its source.`,
        category: "market_intelligence",
        priority: 55,
        evidence: [
          `${String(competitors.length)} competitor(s) recorded`,
          "No competitor_intelligence memory",
        ],
      });
    }
  }

  // --- GTM / channels -------------------------------------------------------------
  const onlyChannel = channels[0];
  if (onlyChannel === undefined) {
    add({
      keyFacts: "no-channels",
      title: "Choose initial distribution channels",
      description: "No acquisition channels are recorded yet.",
      rationale:
        "Channel choice drives GTM sequencing and content cadence; Outpost can't prioritize without it.",
      suggestedPrompt: `Help me pick 2-3 initial acquisition channels for ${name} aimed at ${nonEmpty(icp?.buyerRoles)[0] ?? "our buyers"} in ${industry}, with rough cost/reach trade-offs for each.`,
      category: "gtm",
      priority: 80,
      evidence: ["No acquisition channels recorded"],
    });
  } else if (channels.length === 1) {
    add({
      keyFacts: `single-channel:${onlyChannel}`,
      title: `Diversify beyond ${onlyChannel}`,
      description: "All recorded acquisition flows through a single channel.",
      rationale:
        "Single-channel dependence is both a growth ceiling and a risk concentration Outpost should flag.",
      suggestedPrompt: `We currently rely on ${onlyChannel}. Help me evaluate one complementary channel for ${name} and what we'd measure in the first 30 days.`,
      category: "gtm",
      priority: 55,
      evidence: [`Only channel recorded: ${onlyChannel}`],
    });
  }

  // --- Objectives & measurement -----------------------------------------------------
  const completedGrowth = input.workflows.filter(
    (w) => w.workflowType === "growth_experiment" && w.status === "completed",
  );
  const unfinishedGrowth = input.workflows.find(
    (w) =>
      w.workflowType === "growth_experiment" &&
      ["planned", "running", "paused", "awaiting_approval"].includes(w.status),
  );
  const primaryObjective = objectives[0];
  if (primaryObjective === undefined) {
    add({
      keyFacts: "no-objectives",
      title: "Define the primary marketing objectives",
      description: "No marketing objectives are recorded, so success has no agreed target.",
      rationale: "Objectives connect every other suggestion to a measurable outcome.",
      suggestedPrompt: `Help me define 2-3 primary marketing objectives for ${name} for the next quarter, each with a measurable target.`,
      category: "marketing_analytics",
      priority: 85,
      evidence: ["No marketing objectives recorded"],
    });
  } else if (completedGrowth.length === 0) {
    add({
      keyFacts: `unmeasured-objective:${primaryObjective}`,
      title: `Set up measurement for "${primaryObjective}"`,
      description:
        "An objective is recorded but no growth experiment has completed to measure against it.",
      rationale:
        "Unmeasured objectives can't be managed; a first instrumented experiment turns the goal into evidence.",
      suggestedPrompt: `Design a first measurable experiment for ${name}'s objective "${primaryObjective}": hypothesis, primary metric, and how we'll know it worked.`,
      category: "marketing_analytics",
      priority: 65,
      evidence: [`Objective recorded: ${primaryObjective}`, "No completed growth experiment"],
    });
  }
  if (unfinishedGrowth) {
    add({
      keyFacts: `unfinished-growth:${unfinishedGrowth.status}`,
      title: "Finish the in-progress growth experiment",
      description: `A growth experiment workflow is ${unfinishedGrowth.status.replace("_", " ")} and unfinished.`,
      rationale:
        "Half-run experiments waste the setup cost; completing them converts sunk effort into a finding.",
      suggestedPrompt: `Help me finish our in-progress growth experiment workflow: check its status, complete the remaining steps, and record the outcome as memory.`,
      category: "growth",
      priority: 70,
      relatedWorkflowId: unfinishedGrowth.id,
      evidence: [`Growth experiment workflow is ${unfinishedGrowth.status}`],
    });
  }

  // --- Content gaps -------------------------------------------------------------------
  const topBenefit =
    nonEmpty(product?.customerBenefits)[0] ?? product?.problemSolved ?? "what we do";
  if (linkedinCount === 0) {
    add({
      keyFacts: "no-linkedin-approved",
      title: "Publish the first approved LinkedIn post",
      description: "The approved LinkedIn library is empty.",
      rationale:
        "An approved library is what lets Claude match tone and reuse proven angles; the first item starts that asset.",
      suggestedPrompt: `Draft a first LinkedIn post for ${name} about delivering "${topBenefit}", in our positioning ("${marketing?.positioning ?? "to be defined"}"). Present it for my approval before saving anything.`,
      category: "content",
      priority: 70,
      evidence: ["0 approved LinkedIn posts"],
    });
  }
  if (xCount === 0) {
    add({
      keyFacts: "no-x-approved",
      title: "Publish the first approved X post",
      description: "The approved X library is empty.",
      rationale:
        "X needs its own approved examples; LinkedIn successes don't automatically transfer to X format.",
      suggestedPrompt: `Draft a first X post for ${name} about "${topBenefit}" — short, sharp, one idea. Present it for my approval before saving.`,
      category: "content",
      priority: 60,
      evidence: ["0 approved X posts"],
    });
  }
  if (linkedinCount + xCount >= 1 && linkedinCount + xCount < 3) {
    add({
      keyFacts: `thin-approved-library:${String(linkedinCount + xCount)}`,
      title: "Build the approved content library",
      description: `Only ${String(linkedinCount + xCount)} approved item(s) exist across platforms.`,
      rationale:
        "A slightly deeper approved set gives Claude real style evidence instead of a single sample.",
      suggestedPrompt: `Based on our approved content so far, draft two more ${linkedinCount === 0 ? "LinkedIn" : "X"} posts for ${name} in the same voice for my approval.`,
      category: "content",
      priority: 50,
      evidence: [`${String(linkedinCount + xCount)} approved item(s) total`],
    });
  }

  // --- Memory gaps ---------------------------------------------------------------------
  if (memoriesByType("brand_voice").length === 0) {
    add({
      keyFacts: "no-brand-voice-memory",
      title: "Record the brand voice",
      description:
        "No brand-voice memory is stored, so generated copy has no durable style anchor.",
      rationale:
        "Brand-context retrieval works only if voice rules are saved as memory with a source.",
      suggestedPrompt: `Help me define ${name}'s brand voice (tone, do/don'ts, example phrases) and save it as a brand_voice memory I can approve.`,
      category: "technical_storytelling",
      priority: 65,
      evidence: ["No brand_voice memory stored"],
    });
  }
  if (memoriesByType("customer_insight").length === 0) {
    add({
      keyFacts: "no-customer-insight-memory",
      title: "Capture customer insights as memory",
      description: "No customer-insight memories are stored yet.",
      rationale:
        "Saved customer insights are what make future ICP/content suggestions specific instead of generic.",
      suggestedPrompt: `Help me turn what we know about ${nonEmpty(icp?.buyerRoles)[0] ?? "our buyers"} (pain points: ${nonEmpty(icp?.customerPainPoints).join(", ") || "not recorded"}) into customer-insight memories with sources.`,
      category: "customer_psychology",
      priority: 55,
      evidence: ["No customer_insight memory stored"],
    });
  }
  if (unverifiedCount > 0) {
    add({
      keyFacts: `unverified-memories:${String(unverifiedCount)}`,
      title: `Review ${String(unverifiedCount)} unverified ${unverifiedCount === 1 ? "memory" : "memories"}`,
      description:
        "Unverified memories are hypotheses Claude must not treat as facts until you approve them.",
      rationale: "Approving or rejecting them keeps the memory system trustworthy as it grows.",
      suggestedPrompt: `List our unverified memories with their sources and help me approve the ones that are true and reject the rest.`,
      category: "positioning",
      priority: 60,
      evidence: [
        `${String(unverifiedCount)} unverified memor${unverifiedCount === 1 ? "y" : "ies"} awaiting review`,
      ],
    });
  }

  // --- Sales & community ------------------------------------------------------------------
  if (memoriesByType("marketing_decision").length === 0 && nonEmpty(icp?.buyerRoles).length > 0) {
    add({
      keyFacts: "no-sales-framework",
      title: "Define lead qualification for your buyers",
      description: "No sales/marketing decision memory records how leads should be qualified.",
      rationale: `Qualification criteria built around ${nonEmpty(icp?.buyerRoles).join(", ")} make pipeline reviews consistent.`,
      suggestedPrompt: `Help me define lead qualification criteria for ${name} targeting ${nonEmpty(icp?.buyerRoles).join(", ")}, with simple scoring I can save as a marketing decision memory.`,
      category: "b2b_sales",
      priority: 55,
      evidence: [
        "No marketing_decision memory stored",
        `Buyer roles recorded: ${nonEmpty(icp?.buyerRoles).join(", ")}`,
      ],
    });
  }
  if (present(state.identity?.industry)) {
    add({
      keyFacts: `community:${industry}`,
      title: `Map ${industry} communities for ${name}`,
      description: "No community/ecosystem plan is recorded yet.",
      rationale:
        "Communities compound: early presence in the right industry groups lowers CAC later.",
      suggestedPrompt: `Identify 3-5 relevant ${industry} communities or partner ecosystems for ${name}, why each matters, and a first activation idea for the best fit.`,
      category: "community",
      priority: 40,
      evidence: [`Industry recorded: ${industry}`, "No community plan recorded"],
    });
  }

  out.sort((a, b) => b.priority - a.priority || a.title.localeCompare(b.title));
  return out;
}
