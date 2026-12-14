"""Specialist — Go-to-market strategy with embedded ICE/RICE experiment scoring.

Launch/channel planning uses only caller-provided channel economics;
experiment backlog ranking delegates to the supporting ``growth.scoring``
module under the unified 0-10 ICE scale. No channel performance is invented.
"""

from pydantic import BaseModel, ConfigDict, Field, field_validator

from outpost_agents.common.base import BaseSpecialist, SpecialistInput, require_fields
from outpost_agents.common.context import CompanyContextRef
from outpost_agents.common.contracts import (
    SpecialistDescriptor,
    SpecialistId,
    SpecialistOutput,
)
from outpost_agents.common.evidence import EvidenceClaim, select_relevant_evidence
from outpost_agents.common.text import clean_list
from outpost_agents.growth.scoring import ICE_SCALE_NAME, prioritize


class ChannelInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    name: str = Field(min_length=1)
    monthly_cost: float | None = Field(default=None, ge=0)
    expected_reach: float | None = Field(default=None, ge=0)
    priority: int | None = None

    @field_validator("monthly_cost", "expected_reach", "priority", mode="before")
    @classmethod
    def _reject_bool(cls, value: object) -> object:
        if isinstance(value, bool):
            raise ValueError("Boolean values are not valid numeric inputs.")
        return value


class DistributionInput(SpecialistInput):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    channels: list[ChannelInput] = Field(default_factory=list)
    segments: list[str] = Field(default_factory=list)
    launch_milestones: list[str] = Field(default_factory=list)
    hypotheses: list[dict[str, object]] = Field(default_factory=list)


class DistributionStrategistSpecialist(BaseSpecialist):
    descriptor = SpecialistDescriptor(
        specialist_id=SpecialistId.DISTRIBUTION_STRATEGIST,
        display_name="Go-to-Market and Growth Strategy",
        purpose=(
            "Builds launch calendars and channel matrices from provided economics, "
            "and ranks growth hypotheses via the supporting ICE/RICE module."
        ),
        disciplines=[
            "Go-to-Market Strategy",
            "Growth Marketing and Experimentation",
        ],
        supporting_modules=["outpost_agents.growth.scoring"],
    )
    task_types = ("gtm_plan", "growth_experiment_prioritization")
    input_model = DistributionInput

    def _channel_matrix(self, channels: list[ChannelInput]) -> list[dict[str, object]]:
        rows: list[dict[str, object]] = []
        for channel in channels:
            efficiency = None
            if channel.monthly_cost and channel.expected_reach:
                efficiency = round(channel.expected_reach / channel.monthly_cost, 4)
            rows.append(
                {
                    "channel": channel.name,
                    "monthly_cost": channel.monthly_cost,
                    "expected_reach": channel.expected_reach,
                    "reach_per_dollar": efficiency,
                    "priority": channel.priority,
                }
            )
        rows.sort(
            key=lambda row: (
                row["priority"] is None,
                row["priority"] if isinstance(row["priority"], int) else 999,
                -(row["reach_per_dollar"] or 0.0),  # type: ignore[operator]
            )
        )
        return rows

    def run(
        self,
        task_type: str,
        parsed_input: SpecialistInput,
        context: CompanyContextRef,
    ) -> SpecialistOutput:
        assert isinstance(parsed_input, DistributionInput)
        data = parsed_input
        channels = data.channels
        explicit_segments = clean_list(data.segments)
        context_segments = clean_list(context.icp.target_industries if context.icp else [])
        used_context = not explicit_segments and bool(context_segments)
        segments = explicit_segments or context_segments

        if task_type == "gtm_plan":
            require_fields(task_type, channels=[c.name for c in channels])
        else:
            require_fields(task_type, hypotheses=data.hypotheses)

        matrix = self._channel_matrix(channels)
        total_cost = sum(c.monthly_cost or 0.0 for c in channels)
        risks: list[str] = []
        if total_cost > 0:
            for channel in channels:
                if channel.monthly_cost and channel.monthly_cost / total_cost > 0.7:
                    risks.append(
                        f"Budget concentration risk: {channel.name} is "
                        f"{round(channel.monthly_cost / total_cost * 100)}% of planned spend."
                    )
        if not segments:
            risks.append("No target segments provided; sequencing assumes the whole declared ICP.")

        milestones = clean_list(data.launch_milestones)
        calendar = [
            {
                "week_offset": index * 2,
                "milestone": milestone,
                "segments": segments,
            }
            for index, milestone in enumerate(milestones)
        ]
        if channels and not calendar:
            calendar = [
                {
                    "week_offset": 0,
                    "milestone": f"Launch on primary channel: {channels[0].name}",
                    "segments": segments,
                },
                {
                    "week_offset": 4,
                    "milestone": "Review economics; reallocate from weakest channel",
                    "segments": segments,
                },
            ]

        ranked = (
            prioritize(data.hypotheses) if task_type == "growth_experiment_prioritization" else []
        )
        backlog = [
            {
                "rank": index + 1,
                "title": item.title,
                "ice": item.ice,
                "rice": item.rice,
                "inputs": item.rationale_inputs,
                "test_plan": (
                    f"Run {item.title} against a holdout; pre-register primary metric; "
                    "evaluate with analytics_evaluator before scaling."
                ),
            }
            for index, item in enumerate(ranked)
        ]

        claims: list[EvidenceClaim] = []
        if channels:
            claims.append(
                EvidenceClaim(
                    claim_key="gtm_channel_plan",
                    summary="Channel economics matrix and launch calendar",
                    keywords=frozenset(
                        {"gtm", "channel", "channels", "launch", "milestone", "budget", "reach"}
                    ),
                    uses_context=used_context,
                )
            )
        if backlog:
            claims.append(
                EvidenceClaim(
                    claim_key="growth_experiment_backlog",
                    summary="ICE/RICE prioritized growth experiment backlog",
                    keywords=frozenset(
                        {"growth", "ice", "rice", "prioritization", "experiment", "hypothesis"}
                    ),
                )
            )
        if not claims:
            claims.append(
                EvidenceClaim(
                    claim_key="gtm_strategy",
                    summary="GTM distribution plan",
                    keywords=frozenset({"gtm", "strategy", "segment", "channel"}),
                    uses_context=used_context,
                )
            )

        evidence_selection = select_relevant_evidence(
            input_references=data.evidence_references,
            context_references=context.evidence_references,
            claims=claims,
            used_context=used_context,
        )

        limitations = (
            risks + ["Sequencing is a template; validate against capacity first."]
            if task_type == "gtm_plan"
            else [
                "ICE/RICE inputs are caller estimates on the "
                f"{ICE_SCALE_NAME} scale; ranking depends on those estimates."
            ]
        )
        if evidence_selection.omitted_irrelevant > 0:
            limitations.append(
                f"Omitted {evidence_selection.omitted_irrelevant} unrelated evidence reference(s) "
                "that did not match GTM/experiment outputs."
            )

        return SpecialistOutput(
            structured_output={
                "channel_matrix": matrix,
                "launch_calendar": calendar,
                "risks": risks,
                "experiment_backlog": backlog,
                "ice_scale": ICE_SCALE_NAME,
                "segments": segments,
                "planned_monthly_spend": round(total_cost, 2) if total_cost else None,
            },
            evidence_sources=evidence_selection.sources,
            assumptions=[
                f"ICE uses the unified {ICE_SCALE_NAME} scale across Impact, Confidence, and Ease.",
                "Channel/hypothesis scores are caller estimates, not observed results.",
            ],
            limitations=limitations,
            recommendations=["Instrument primary metrics before launch to evaluate milestones."]
            + (
                ["Start with the top-ranked experiment and pre-register its success metric."]
                if backlog
                else []
            ),
            metrics={
                "channel_count": len(channels),
                "milestone_count": len(calendar),
                "experiment_count": len(backlog),
            },
        )
