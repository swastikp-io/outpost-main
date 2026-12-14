from outpost_agents.research.market_intelligence import MarketIntelligenceSpecialist
from support import make_request


def test_icp_segmentation_and_opportunity() -> None:
    specialist = MarketIntelligenceSpecialist()
    result = specialist.execute(
        make_request(
            "icp_analysis",
            {
                "target_industries": ["Fintech", "Healthtech"],
                "buyer_roles": ["CTO", "VP Sales"],
                "customer_pain_points": ["Slow onboarding"],
                "purchase_triggers": ["New team formed"],
                "competitors": ["BetaCorp"],
                "evidence_references": ["synthetic-research-1"],
            },
        )
    )
    assert result.execution_status == "succeeded"
    profiles = result.structured_output["icp_profiles"]
    assert len(profiles) == 4  # 2 industries x 2 roles
    assert result.structured_output["competitor_saturation"]["competitor_count"] == 1
    assert [e.reference for e in result.evidence_sources] == [
        "synthetic-context-1",
        "synthetic-research-1",
    ]


def test_missing_inputs_flagged_not_fabricated() -> None:
    specialist = MarketIntelligenceSpecialist()
    result = specialist.execute(
        make_request(
            "icp_analysis",
            {"target_industries": ["Fintech"], "buyer_roles": ["CTO"]},
            context={},
        )
    )
    assert result.execution_status == "succeeded"
    assert any("pain points" in limitation.lower() for limitation in result.limitations)
    assert result.structured_output["pain_point_matrix"] == []


def test_failure_handling_missing_required() -> None:
    specialist = MarketIntelligenceSpecialist()
    result = specialist.execute(make_request("icp_analysis", {}, context={}))
    assert result.execution_status == "failed"
    assert result.limitations


def test_unsupported_task_fails_cleanly() -> None:
    specialist = MarketIntelligenceSpecialist()
    result = specialist.execute(make_request("interview_people", {}))
    assert result.execution_status == "failed"
    assert "Unsupported task_type" in result.limitations[0]
