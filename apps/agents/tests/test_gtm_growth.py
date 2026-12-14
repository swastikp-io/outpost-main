from outpost_agents.gtm.distribution_strategist import DistributionStrategistSpecialist
from support import make_request


def test_gtm_channel_matrix_and_risk() -> None:
    specialist = DistributionStrategistSpecialist()
    result = specialist.execute(
        make_request(
            "gtm_plan",
            {
                "channels": [
                    {
                        "name": "Paid search",
                        "monthly_cost": 9000,
                        "expected_reach": 90000,
                        "priority": 1,
                    },
                    {
                        "name": "Community",
                        "monthly_cost": 1000,
                        "expected_reach": 5000,
                        "priority": 2,
                    },
                ],
                "launch_milestones": ["Beta opens", "Public launch"],
            },
        )
    )
    assert result.execution_status == "succeeded"
    matrix = result.structured_output["channel_matrix"]
    assert matrix[0]["channel"] == "Paid search"
    assert matrix[0]["reach_per_dollar"] == 10.0
    assert any("concentration" in risk for risk in result.structured_output["risks"])
    assert result.structured_output["planned_monthly_spend"] == 10000


def test_ice_rice_prioritization_unified_0_to_10_scale() -> None:
    specialist = DistributionStrategistSpecialist()
    result = specialist.execute(
        make_request(
            "growth_experiment_prioritization",
            {
                "hypotheses": [
                    {
                        "title": "Onboarding checklist",
                        "impact": 8,
                        "confidence": 8,
                        "ease": 9,
                        "reach": 1000,
                        "effort_person_weeks": 2,
                    },
                    {
                        "title": "Homepage rewrite",
                        "impact": 5,
                        "confidence": 5,
                        "ease": 3,
                        "reach": 500,
                        "effort_person_weeks": 4,
                    },
                ]
            },
        )
    )
    assert result.execution_status == "succeeded"
    backlog = result.structured_output["experiment_backlog"]
    assert backlog[0]["title"] == "Onboarding checklist"
    assert backlog[0]["ice"] == 576.0
    assert backlog[0]["rice"] == 32000.0
    assert result.structured_output["ice_scale"] == "0-10"


def test_ice_rejects_out_of_range_missing_and_incompatible_scales() -> None:
    specialist = DistributionStrategistSpecialist()

    percent_scale = specialist.execute(
        make_request(
            "growth_experiment_prioritization",
            {
                "hypotheses": [
                    {"title": "Bad scale", "impact": 8, "confidence": 80, "ease": 5},
                ]
            },
        )
    )
    assert percent_scale.execution_status == "failed"

    missing_ease = specialist.execute(
        make_request(
            "growth_experiment_prioritization",
            {
                "hypotheses": [
                    {"title": "Missing ease", "impact": 8, "confidence": 7},
                ]
            },
        )
    )
    assert missing_ease.execution_status == "failed"

    explicit_bad_scale = specialist.execute(
        make_request(
            "growth_experiment_prioritization",
            {
                "hypotheses": [
                    {
                        "title": "Declared 0-1",
                        "impact": 8,
                        "confidence": 0.8,
                        "ease": 7,
                        "scale": "0-1",
                    },
                ]
            },
        )
    )
    assert explicit_bad_scale.execution_status == "failed"


def test_gtm_requires_channels() -> None:
    specialist = DistributionStrategistSpecialist()
    result = specialist.execute(make_request("gtm_plan", {}))
    assert result.execution_status == "failed"
