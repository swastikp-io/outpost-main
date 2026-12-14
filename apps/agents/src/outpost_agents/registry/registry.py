"""Specialist registry: discovery, capability taxonomy, and dispatch.

Outpost registers **nine executable specialist modules** in ``SPECIALISTS``.
They do NOT correspond one-to-one with nine standalone single-discipline agents:

- **Storytelling & Copywriting** spans four registered channel/review
  executables (``technical_translator``, ``linkedin_specialist``,
  ``x_specialist``, ``content_auditor``).
- **Four named marketing disciplines** are embedded as task types backed by
  supporting analytical modules inside other executables rather than running as
  independent agents:
    * Growth & Experimentation (``outpost_agents.growth.scoring``) -> inside
      ``distribution_strategist`` (task ``growth_experiment_prioritization``)
      and ``analytics_evaluator`` (task ``experiment_evaluation``)
    * B2B Sales & Revenue (``outpost_agents.sales.funnel``) -> inside
      ``workflow_planner`` (task ``sales_funnel_analysis``)
    * Community & Ecosystem (``outpost_agents.community.ecosystem``) -> inside
      ``workflow_planner`` (task ``community_plan``)
    * AI Product & Technical Literacy (``outpost_agents.ai_literacy.capabilities``)
      -> inside ``technical_translator`` (task ``ai_capability_mapping``)
- **Supporting analytical tasks** (such as ``workflow_sequence`` dependency
  scheduling inside ``workflow_planner``) provide deterministic orchestration
  primitives rather than separate marketing disciplines.
"""

from dataclasses import dataclass

from outpost_agents.analytics.analytics_evaluator import AnalyticsEvaluatorSpecialist
from outpost_agents.common.base import BaseSpecialist
from outpost_agents.common.contracts import (
    ExecutionRequest,
    ExecutionResult,
    ExecutionStatus,
    SpecialistDescriptor,
    SpecialistId,
)
from outpost_agents.gtm.distribution_strategist import DistributionStrategistSpecialist
from outpost_agents.gtm.workflow_planner import WorkflowPlannerSpecialist
from outpost_agents.positioning.positioning_architect import PositioningArchitectSpecialist
from outpost_agents.research.market_intelligence import MarketIntelligenceSpecialist
from outpost_agents.storytelling.content_auditor import ContentAuditorSpecialist
from outpost_agents.storytelling.linkedin import LinkedInSpecialist
from outpost_agents.storytelling.technical_translator import TechnicalTranslatorSpecialist
from outpost_agents.storytelling.x import XSpecialist
from outpost_agents.version import SERVICE_VERSION


@dataclass(frozen=True)
class DisciplineMapping:
    """Explicit mapping from a named marketing discipline to its executable/task."""

    discipline: str
    executable_ids: tuple[SpecialistId, ...]
    task_types: tuple[str, ...]
    supporting_modules: tuple[str, ...]
    delivery_mode: str


CAPABILITY_TAXONOMY: tuple[DisciplineMapping, ...] = (
    DisciplineMapping(
        discipline="Market Intelligence and Customer Psychology",
        executable_ids=(SpecialistId.MARKET_INTELLIGENCE,),
        task_types=("icp_analysis", "opportunity_report"),
        supporting_modules=(),
        delivery_mode="dedicated_executable",
    ),
    DisciplineMapping(
        discipline="Positioning and Differentiation",
        executable_ids=(SpecialistId.POSITIONING_ARCHITECT,),
        task_types=("positioning_analysis", "competitive_matrix"),
        supporting_modules=(),
        delivery_mode="dedicated_executable",
    ),
    DisciplineMapping(
        discipline="Technical Storytelling and Copywriting",
        executable_ids=(
            SpecialistId.TECHNICAL_TRANSLATOR,
            SpecialistId.LINKEDIN_SPECIALIST,
            SpecialistId.X_SPECIALIST,
            SpecialistId.CONTENT_AUDITOR,
        ),
        task_types=(
            "feature_translation",
            "linkedin_post_review",
            "x_post_review",
            "content_audit",
        ),
        supporting_modules=(),
        delivery_mode="multi_executable_family",
    ),
    DisciplineMapping(
        discipline="Go-to-Market Strategy",
        executable_ids=(SpecialistId.DISTRIBUTION_STRATEGIST,),
        task_types=("gtm_plan",),
        supporting_modules=(),
        delivery_mode="shared_executable",
    ),
    DisciplineMapping(
        discipline="Growth Marketing and Experimentation",
        executable_ids=(
            SpecialistId.DISTRIBUTION_STRATEGIST,
            SpecialistId.ANALYTICS_EVALUATOR,
        ),
        task_types=("growth_experiment_prioritization", "experiment_evaluation"),
        supporting_modules=("outpost_agents.growth.scoring",),
        delivery_mode="embedded_supporting_module_and_task",
    ),
    DisciplineMapping(
        discipline="B2B Sales and Revenue Understanding",
        executable_ids=(SpecialistId.WORKFLOW_PLANNER,),
        task_types=("sales_funnel_analysis",),
        supporting_modules=("outpost_agents.sales.funnel",),
        delivery_mode="embedded_supporting_module_and_task",
    ),
    DisciplineMapping(
        discipline="Community and Ecosystem Marketing",
        executable_ids=(SpecialistId.WORKFLOW_PLANNER,),
        task_types=("community_plan",),
        supporting_modules=("outpost_agents.community.ecosystem",),
        delivery_mode="embedded_supporting_module_and_task",
    ),
    DisciplineMapping(
        discipline="AI Product and Technical Literacy",
        executable_ids=(SpecialistId.TECHNICAL_TRANSLATOR,),
        task_types=("ai_capability_mapping",),
        supporting_modules=("outpost_agents.ai_literacy.capabilities",),
        delivery_mode="embedded_supporting_module_and_task",
    ),
    DisciplineMapping(
        discipline="Marketing Analytics and Business Intelligence",
        executable_ids=(SpecialistId.ANALYTICS_EVALUATOR,),
        task_types=("metrics_calculation",),
        supporting_modules=(),
        delivery_mode="dedicated_executable",
    ),
)

SUPPORTING_ANALYTICAL_TASKS: tuple[dict[str, object], ...] = (
    {
        "task_type": "workflow_sequence",
        "executable_id": SpecialistId.WORKFLOW_PLANNER.value,
        "role": "orchestration_plumbing_topological_ordering",
    },
)

SPECIALISTS: dict[SpecialistId, BaseSpecialist] = {
    SpecialistId.MARKET_INTELLIGENCE: MarketIntelligenceSpecialist(),
    SpecialistId.POSITIONING_ARCHITECT: PositioningArchitectSpecialist(),
    SpecialistId.TECHNICAL_TRANSLATOR: TechnicalTranslatorSpecialist(),
    SpecialistId.DISTRIBUTION_STRATEGIST: DistributionStrategistSpecialist(),
    SpecialistId.LINKEDIN_SPECIALIST: LinkedInSpecialist(),
    SpecialistId.X_SPECIALIST: XSpecialist(),
    SpecialistId.CONTENT_AUDITOR: ContentAuditorSpecialist(),
    SpecialistId.WORKFLOW_PLANNER: WorkflowPlannerSpecialist(),
    SpecialistId.ANALYTICS_EVALUATOR: AnalyticsEvaluatorSpecialist(),
}


def list_specialists() -> list[SpecialistDescriptor]:
    """Return descriptors for all nine registered executable modules."""
    return [specialist.describe() for specialist in SPECIALISTS.values()]


def get_taxonomy_summary() -> dict[str, object]:
    """Describe executable modules vs named marketing disciplines vs supporting tasks."""
    return {
        "version": SERVICE_VERSION,
        "executable_module_count": len(SPECIALISTS),
        "named_discipline_count": len(CAPABILITY_TAXONOMY),
        "standalone_agent_per_discipline": False,
        "disciplines": [
            {
                "discipline": item.discipline,
                "executable_ids": [eid.value for eid in item.executable_ids],
                "task_types": list(item.task_types),
                "supporting_modules": list(item.supporting_modules),
                "delivery_mode": item.delivery_mode,
            }
            for item in CAPABILITY_TAXONOMY
        ],
        "supporting_tasks": list(SUPPORTING_ANALYTICAL_TASKS),
    }


def get_specialist(specialist_id: SpecialistId) -> BaseSpecialist | None:
    return SPECIALISTS.get(specialist_id)


def execute_specialist(
    specialist_id: SpecialistId | str,
    request: ExecutionRequest,
) -> ExecutionResult:
    """Dispatch one execution cleanly without raising KeyError on unknown IDs."""
    try:
        resolved_id = (
            specialist_id
            if isinstance(specialist_id, SpecialistId)
            else SpecialistId(specialist_id)
        )
    except ValueError:
        resolved_id = None
    specialist = get_specialist(resolved_id) if resolved_id is not None else None
    if specialist is None:
        return ExecutionResult(
            execution_status=ExecutionStatus.FAILED,
            specialist_name=str(specialist_id),
            task_id=request.task_id,
            limitations=[f"Unknown specialist executable '{specialist_id}'."],
        )
    return specialist.execute(request)
