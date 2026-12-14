from outpost_agents.positioning.positioning_architect import PositioningArchitectSpecialist
from support import make_request


def test_competitive_matrix_and_hypotheses() -> None:
    specialist = PositioningArchitectSpecialist()
    result = specialist.execute(
        make_request(
            "competitive_matrix",
            {
                "positioning": "Fastest onboarding for fintech teams",
                "differentiators": ["Setup in minutes"],
                "customer_benefits": ["Onboard in minutes"],
                "competitors": [{"name": "BetaCorp", "positioning": "Enterprise onboarding suite"}],
            },
        )
    )
    assert result.execution_status == "succeeded"
    matrix = result.structured_output["competitive_matrix"]
    assert matrix[0]["competitor"] == "BetaCorp"
    hypotheses = result.structured_output["differentiation_hypotheses"]
    assert hypotheses[0]["status"] == "hypothesis_requires_validation"
    assert result.structured_output["messaging_hierarchy"]["positioning"]


def test_positioning_from_context_when_input_empty() -> None:
    specialist = PositioningArchitectSpecialist()
    result = specialist.execute(make_request("positioning_analysis", {}))
    assert result.execution_status == "succeeded"


def test_competitor_differentiators_contribute_to_overlap_analysis() -> None:
    specialist = PositioningArchitectSpecialist()
    result = specialist.execute(
        make_request(
            "competitive_matrix",
            {
                "positioning": "Zero config onboarding for fintech teams",
                "differentiators": ["Zero config setup"],
                "competitors": [
                    {
                        "name": "BetaCorp",
                        "positioning": "Enterprise analytics",
                        "differentiators": ["Zero config deployment"],
                    }
                ],
            },
        )
    )
    assert result.execution_status == "succeeded"
    hyp = result.structured_output["differentiation_hypotheses"][0]
    assert "overlap" in hyp["basis"]


def test_missing_positioning_fails() -> None:
    specialist = PositioningArchitectSpecialist()
    result = specialist.execute(make_request("positioning_analysis", {}, context={}))
    assert result.execution_status == "failed"
