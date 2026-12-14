"""Specialist — Workflow sequencing, sales funnel analysis, community plans.

This executable combines workflow sequencing (topological order) with two
embedded domain analytical sub-modules: sales funnel analysis
(``sales.funnel``) and community activation planning (``community.ecosystem``).
No step, lead, win probability, or metric is ever invented.
"""

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from outpost_agents.common.base import BaseSpecialist, SpecialistInput, require_fields
from outpost_agents.common.context import CompanyContextRef
from outpost_agents.common.contracts import (
    SpecialistDescriptor,
    SpecialistId,
    SpecialistOutput,
)
from outpost_agents.common.evidence import EvidenceClaim, select_relevant_evidence
from outpost_agents.community.ecosystem import (
    activation_calendar,
    build_ecosystem_map,
    engagement_rates,
)
from outpost_agents.sales.funnel import bottleneck, evaluate_pipeline_value, stage_conversions


def _reject_bool_num(value: object) -> object:
    if isinstance(value, bool):
        raise ValueError("Boolean values are not valid numeric quantities.")
    return value


class StepInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1)
    title: str = ""
    depends_on: list[str] = Field(default_factory=list)


class StageInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    name: str = Field(min_length=1)
    count: int = Field(ge=0)
    win_probability: float | None = Field(default=None, ge=0.0, le=1.0)
    deal_value: float | None = Field(default=None, ge=0.0)

    @field_validator("count", "win_probability", "deal_value", mode="before")
    @classmethod
    def _reject_bool(cls, value: object) -> object:
        return _reject_bool_num(value)


class LeadInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1)
    attributes: dict[str, str] = Field(default_factory=dict)


class CriterionInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    criterion: str = Field(min_length=1)
    points: int = Field(ge=0)

    @field_validator("points", mode="before")
    @classmethod
    def _reject_bool(cls, value: object) -> object:
        return _reject_bool_num(value)


class WorkflowPlannerInput(SpecialistInput):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    steps: list[StepInput] = Field(default_factory=list)
    stages: list[StageInput] = Field(default_factory=list)
    stage_counts_are_exclusive: bool = False
    average_deal_value: float | None = Field(default=None, ge=0)
    qualification_criteria: list[CriterionInput] = Field(default_factory=list)
    leads: list[LeadInput] = Field(default_factory=list)
    community_groups: list[str] = Field(default_factory=list)
    partners: list[str] = Field(default_factory=list)
    owned_channels: list[str] = Field(default_factory=list)
    community_members: int | None = Field(default=None, ge=0)
    community_active_members: int | None = Field(default=None, ge=0)
    community_contributions: int | None = Field(default=None, ge=0)

    @field_validator(
        "average_deal_value",
        "community_members",
        "community_active_members",
        "community_contributions",
        mode="before",
    )
    @classmethod
    def _reject_bool_fields(cls, value: object) -> object:
        return _reject_bool_num(value)

    @model_validator(mode="after")
    def _validate_community_bounds(self) -> "WorkflowPlannerInput":
        if (
            self.community_members is not None
            and self.community_active_members is not None
            and self.community_active_members > self.community_members
        ):
            raise ValueError(
                f"community_active_members ({self.community_active_members}) cannot exceed "
                f"community_members ({self.community_members})."
            )
        return self


def topological_order(steps: list[StepInput]) -> tuple[list[str], list[str]]:
    """Kahn's algorithm; returns (ordered_ids, cycle_members)."""
    indegree = {step.id: 0 for step in steps}
    graph: dict[str, list[str]] = {step.id: [] for step in steps}
    for step in steps:
        for dependency in step.depends_on:
            if dependency in graph:
                graph[dependency].append(step.id)
                indegree[step.id] += 1
    queue = sorted(step_id for step_id, degree in indegree.items() if degree == 0)
    ordered: list[str] = []
    while queue:
        current = queue.pop(0)
        ordered.append(current)
        for nxt in sorted(graph[current]):
            indegree[nxt] -= 1
            if indegree[nxt] == 0:
                queue.append(nxt)
        queue.sort()
    remaining = sorted(step_id for step_id, degree in indegree.items() if degree > 0)
    return ordered, remaining


class WorkflowPlannerSpecialist(BaseSpecialist):
    descriptor = SpecialistDescriptor(
        specialist_id=SpecialistId.WORKFLOW_PLANNER,
        display_name="Workflow, Sales and Community Planner",
        purpose=(
            "Sequences workflow steps and embeds deterministic sales funnel "
            "analysis and community activation planning modules."
        ),
        disciplines=[
            "Workflow Sequencing",
            "B2B Sales and Revenue Understanding",
            "Community and Ecosystem Marketing",
        ],
        supporting_modules=[
            "outpost_agents.sales.funnel",
            "outpost_agents.community.ecosystem",
        ],
    )
    task_types = ("workflow_sequence", "sales_funnel_analysis", "community_plan")
    input_model = WorkflowPlannerInput

    def run(
        self,
        task_type: str,
        parsed_input: SpecialistInput,
        context: CompanyContextRef,
    ) -> SpecialistOutput:
        assert isinstance(parsed_input, WorkflowPlannerInput)
        data = parsed_input
        limitations: list[str] = []

        order: list[str] = []
        cycles: list[str] = []
        if data.steps:
            order, cycles = topological_order(data.steps)
            if cycles:
                limitations.append("Dependency cycle detected among: " + ", ".join(cycles) + ".")

        stages_payload = [s.model_dump() for s in data.stages]
        conversions = stage_conversions(
            stages_payload,
            stage_counts_are_exclusive=data.stage_counts_are_exclusive,
        )
        bottleneck_step = bottleneck(conversions)
        valuation = evaluate_pipeline_value(
            stages_payload,
            data.average_deal_value,
            stage_counts_are_exclusive=data.stage_counts_are_exclusive,
        )
        if task_type == "sales_funnel_analysis":
            require_fields(task_type, stages=data.stages)
        if data.stage_counts_are_exclusive and data.stages:
            limitations.append(
                "Stage conversion rates omitted: stage_counts_are_exclusive=True represents "
                "concurrent open-stage counts rather than sequential cohort transitions."
            )
        if (task_type == "sales_funnel_analysis" or data.stages) and valuation.limitation:
            limitations.append(valuation.limitation)

        scored_leads: list[dict[str, object]] = []
        for lead in data.leads:
            matched = [
                criterion.criterion
                for criterion in data.qualification_criteria
                if criterion.criterion in lead.attributes
                and lead.attributes[criterion.criterion].strip() != ""
            ]
            score = sum(
                criterion.points
                for criterion in data.qualification_criteria
                if criterion.criterion in matched
            )
            scored_leads.append({"lead": lead.name, "score": score, "matched_criteria": matched})
        scored_leads.sort(key=lambda row: -(row["score"] if isinstance(row["score"], int) else 0))

        ecosystem = build_ecosystem_map(data.community_groups, data.partners, data.owned_channels)
        calendar = activation_calendar(data.community_groups) if data.community_groups else []
        rates = engagement_rates(
            data.community_members, data.community_active_members, data.community_contributions
        )
        if task_type == "community_plan":
            require_fields(task_type, community_groups=data.community_groups)

        claims: list[EvidenceClaim] = []
        if data.steps:
            claims.append(
                EvidenceClaim(
                    claim_key="workflow_sequence",
                    summary="Dependency-ordered execution steps",
                    keywords=frozenset({"workflow", "step", "steps", "dependency", "plan"}),
                )
            )
        if data.stages or data.leads:
            claims.append(
                EvidenceClaim(
                    claim_key="sales_funnel_analysis",
                    summary="Observed funnel conversions, pipeline valuation, and lead scoring",
                    keywords=frozenset(
                        {"sales", "funnel", "pipeline", "deal", "deals", "crm", "lead", "leads"}
                    ),
                )
            )
        if data.community_groups or data.partners or data.owned_channels:
            claims.append(
                EvidenceClaim(
                    claim_key="community_plan",
                    summary="Community ecosystem map, activation calendar, and engagement rates",
                    keywords=frozenset(
                        {"community", "ecosystem", "partner", "partners", "member", "members"}
                    ),
                )
            )

        evidence_selection = select_relevant_evidence(
            input_references=data.evidence_references,
            context_references=context.evidence_references,
            claims=claims,
            used_context=False,
        )
        if evidence_selection.omitted_irrelevant > 0:
            limitations.append(
                f"Omitted {evidence_selection.omitted_irrelevant} unrelated evidence reference(s) "
                "that did not match workflow/funnel/community outputs."
            )

        return SpecialistOutput(
            structured_output={
                "ordered_step_ids": order,
                "cycle_steps": cycles,
                "funnel": {
                    "stages": stages_payload,
                    "stage_counts_are_exclusive": data.stage_counts_are_exclusive,
                    "conversions": [
                        {
                            "from_stage": c.from_stage,
                            "to_stage": c.to_stage,
                            "from_count": c.from_count,
                            "to_count": c.to_count,
                            "conversion_rate": c.conversion_rate,
                        }
                        for c in conversions
                    ],
                    "bottleneck": (
                        {
                            "from_stage": bottleneck_step.from_stage,
                            "to_stage": bottleneck_step.to_stage,
                            "conversion_rate": bottleneck_step.conversion_rate,
                        }
                        if bottleneck_step
                        else None
                    ),
                    "expected_pipeline_value": valuation.expected_value,
                    "pipeline_valuation_model": valuation.model,
                    "pipeline_stage_breakdown": valuation.stage_breakdown,
                },
                "qualification": {
                    "criteria": [c.model_dump() for c in data.qualification_criteria],
                    "scored_leads": scored_leads,
                },
                "community": {
                    "ecosystem_map": ecosystem,
                    "activation_calendar": calendar,
                    "engagement_rates": rates,
                },
            },
            evidence_sources=evidence_selection.sources,
            assumptions=[
                "Stage counts, win probabilities, and lead attributes are caller-provided "
                "observations; win probabilities are never invented when absent."
            ],
            limitations=limitations or ["Outputs cover only provided steps/stages/groups."],
            recommendations=[
                "Fix the bottleneck stage first; it caps every downstream conversion."
                if bottleneck_step
                else (
                    "Provide exclusive open-stage counts, deal values, and win probabilities "
                    "to compute probability-weighted expected pipeline value."
                ),
                "Keep qualification criteria in the CRM so scores stay reproducible.",
            ]
            if task_type == "sales_funnel_analysis"
            else ["Run activation touches on cadence; measure with provided counters."],
            metrics={
                "step_count": len(data.steps),
                "stage_count": len(data.stages),
                "lead_count": len(scored_leads),
                "cycle_count": len(cycles),
            },
        )
