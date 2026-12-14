"""Cross-specialist contract tests: registry, evidence integrity, exception safety."""

import pytest

from outpost_agents.analytics.analytics_evaluator import AnalyticsEvaluatorSpecialist
from outpost_agents.common.base import BaseSpecialist, SpecialistInput
from outpost_agents.common.context import CompanyContextRef
from outpost_agents.common.contracts import (
    SpecialistDescriptor,
    SpecialistId,
    SpecialistOutput,
)
from outpost_agents.registry.registry import execute_specialist, get_specialist, list_specialists
from outpost_agents.storytelling.linkedin import LinkedInSpecialist
from support import make_request

MINIMAL_INPUTS: dict[str, tuple[str, dict[str, object]]] = {
    "market_intelligence": (
        "icp_analysis",
        {"target_industries": ["Fintech"], "buyer_roles": ["CTO"]},
    ),
    "positioning_architect": ("positioning_analysis", {}),
    "technical_translator": (
        "feature_translation",
        {"features": [{"name": "Fast setup", "description": "Setup in minutes"}]},
    ),
    "distribution_strategist": (
        "gtm_plan",
        {"channels": [{"name": "Search", "monthly_cost": 100, "expected_reach": 1000}]},
    ),
    "linkedin_specialist": ("linkedin_post_review", {"body": "Hello world. Try it."}),
    "x_specialist": ("x_post_review", {"body": "Hello world"}),
    "content_auditor": ("content_audit", {"body": "Plain copy."}),
    "workflow_planner": (
        "workflow_sequence",
        {"steps": [{"id": "only-step"}]},
    ),
    "analytics_evaluator": (
        "metrics_calculation",
        {"periods": [{"period": "2026-11", "sessions": 100, "conversions": 5}]},
    ),
}


def test_registry_has_nine_specialists_with_task_types() -> None:
    descriptors = list_specialists()
    assert len(descriptors) == 9
    assert {d.specialist_id for d in descriptors} == set(SpecialistId)
    for descriptor in descriptors:
        assert descriptor.task_types, descriptor.specialist_id
        assert descriptor.deterministic is True
        assert descriptor.uses_external_llm is False


@pytest.mark.parametrize(
    "specialist_id,task_and_input",
    list(MINIMAL_INPUTS.items()),
)
def test_every_specialist_executes_minimal_task(
    specialist_id: str, task_and_input: tuple[str, dict[str, object]]
) -> None:
    task_type, structured_input = task_and_input
    result = execute_specialist(
        SpecialistId(specialist_id), make_request(task_type, structured_input)
    )
    assert result.execution_status == "succeeded"
    assert result.specialist_name == specialist_id
    assert result.structured_output
    assert "duration_ms" in result.execution_metrics


def test_invalid_input_returns_failed_result() -> None:
    result = execute_specialist(
        SpecialistId.LINKEDIN_SPECIALIST,
        make_request("linkedin_post_review", {"body": 123}),
    )
    assert result.execution_status == "failed"
    assert result.limitations


def test_unknown_specialist_lookup() -> None:
    assert get_specialist(SpecialistId.X_SPECIALIST) is not None


def test_evidence_integrity_filters_unused_context_and_unrelated_domains() -> None:
    analytics = AnalyticsEvaluatorSpecialist()
    result = analytics.execute(
        make_request(
            "metrics_calculation",
            {
                "periods": [{"period": "2026-11", "sessions": 1000, "conversions": 100}],
                "evidence_references": [
                    "ga4-sessions-nov",
                    "linkedin:founder-post-draft",
                    "hr:payroll",
                ],
            },
            context={"evidence_references": ["synthetic-context-1"]},
        )
    )
    refs = {e.reference for e in result.evidence_sources}
    assert refs == {"ga4-sessions-nov"}
    assert result.evidence_sources[0].supported_claims == ["period_and_aggregate_metrics"]
    assert any("omitted 3 unrelated" in line.lower() for line in result.limitations)

    linkedin = LinkedInSpecialist()
    li_result = linkedin.execute(
        make_request(
            "linkedin_post_review",
            {
                "body": "How do teams deploy faster?\n\nTry it today.",
                "evidence_references": ["linkedin-draft-notes", "analytics:ga4-sessions"],
            },
        )
    )
    assert [e.reference for e in li_result.evidence_sources] == ["linkedin-draft-notes"]


def test_internal_exceptions_are_sanitized_in_execution_result() -> None:
    class _BrokenInput(SpecialistInput):
        trigger: str = "boom"

    class _CrashingSpecialist(BaseSpecialist):
        descriptor = SpecialistDescriptor(
            specialist_id=SpecialistId.CONTENT_AUDITOR,
            display_name="Crashing Test Specialist",
            purpose="Verifies exception sanitization.",
        )
        task_types = ("boom",)
        input_model = _BrokenInput

        def run(
            self,
            task_type: str,
            parsed_input: SpecialistInput,
            context: CompanyContextRef,
        ) -> SpecialistOutput:
            raise RuntimeError("secret-db-connection-string-or-internal-path")

    result = _CrashingSpecialist().execute(make_request("boom", {}))
    assert result.execution_status == "failed"
    assert result.limitations == [
        "Specialist execution failed due to an internal processing error."
    ]
    assert "secret-db-connection-string" not in " ".join(result.limitations)
