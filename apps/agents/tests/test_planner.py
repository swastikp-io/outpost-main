from outpost_agents.gtm.workflow_planner import WorkflowPlannerSpecialist
from support import make_request


def test_workflow_sequence_topological() -> None:
    specialist = WorkflowPlannerSpecialist()
    result = specialist.execute(
        make_request(
            "workflow_sequence",
            {
                "steps": [
                    {"id": "launch", "depends_on": ["beta"]},
                    {"id": "beta", "depends_on": ["build"]},
                    {"id": "build"},
                ]
            },
        )
    )
    assert result.execution_status == "succeeded"
    assert result.structured_output["ordered_step_ids"] == ["build", "beta", "launch"]


def test_cycle_detection() -> None:
    specialist = WorkflowPlannerSpecialist()
    result = specialist.execute(
        make_request(
            "workflow_sequence",
            {"steps": [{"id": "a", "depends_on": ["b"]}, {"id": "b", "depends_on": ["a"]}]},
        )
    )
    assert result.structured_output["cycle_steps"] == ["a", "b"]
    assert any("cycle" in line.lower() for line in result.limitations)


def test_cumulative_funnel_omits_pipeline_value_with_limitation_instead_of_double_counting() -> (
    None
):
    specialist = WorkflowPlannerSpecialist()
    result = specialist.execute(
        make_request(
            "sales_funnel_analysis",
            {
                "stages": [
                    {"name": "Leads", "count": 1000},
                    {"name": "Qualified", "count": 400},
                    {"name": "Closed", "count": 40},
                ],
                "average_deal_value": 5000,
                "qualification_criteria": [
                    {"criterion": "budget", "points": 30},
                    {"criterion": "timeline", "points": 20},
                ],
                "leads": [
                    {"name": "Lead A", "attributes": {"budget": "yes", "timeline": "Q1"}},
                    {"name": "Lead B", "attributes": {"budget": "yes"}},
                ],
            },
        )
    )
    assert result.execution_status == "succeeded"
    funnel = result.structured_output["funnel"]
    assert funnel["bottleneck"]["to_stage"] == "Closed"
    assert funnel["expected_pipeline_value"] is None
    assert funnel["pipeline_valuation_model"] == "omitted_cumulative_funnel_stages"
    assert any("double-count" in line.lower() for line in result.limitations)
    scored = result.structured_output["qualification"]["scored_leads"]
    assert scored[0]["lead"] == "Lead A"
    assert scored[0]["score"] == 50


def test_exclusive_pipeline_stages_compute_probability_weighted_value() -> None:
    specialist = WorkflowPlannerSpecialist()
    result = specialist.execute(
        make_request(
            "sales_funnel_analysis",
            {
                "stage_counts_are_exclusive": True,
                "average_deal_value": 5000,
                "stages": [
                    {"name": "Proposal", "count": 20, "win_probability": 0.4},
                    {
                        "name": "Negotiation",
                        "count": 10,
                        "win_probability": 0.7,
                        "deal_value": 8000,
                    },
                ],
            },
        )
    )
    assert result.execution_status == "succeeded"
    funnel = result.structured_output["funnel"]
    # (20 * 5000 * 0.4) + (10 * 8000 * 0.7) = 40,000 + 56,000 = 96,000
    assert funnel["expected_pipeline_value"] == 96000.0
    assert funnel["pipeline_valuation_model"] == "probability_weighted_exclusive_stages"


def test_exclusive_pipeline_missing_win_probability_returns_limitation() -> None:
    specialist = WorkflowPlannerSpecialist()
    result = specialist.execute(
        make_request(
            "sales_funnel_analysis",
            {
                "stage_counts_are_exclusive": True,
                "average_deal_value": 5000,
                "stages": [{"name": "Proposal", "count": 20}],
            },
        )
    )
    assert result.execution_status == "succeeded"
    funnel = result.structured_output["funnel"]
    assert funnel["expected_pipeline_value"] is None
    assert any("missing win_probability" in line for line in result.limitations)


def test_funnel_and_community_reject_impossible_counts_and_probabilities() -> None:
    specialist = WorkflowPlannerSpecialist()

    exceeding_funnel = specialist.execute(
        make_request(
            "sales_funnel_analysis",
            {
                "stages": [
                    {"name": "Leads", "count": 50},
                    {"name": "Qualified", "count": 80},
                ]
            },
        )
    )
    assert exceeding_funnel.execution_status == "failed"

    bad_prob = specialist.execute(
        make_request(
            "sales_funnel_analysis",
            {
                "stage_counts_are_exclusive": True,
                "stages": [{"name": "Proposal", "count": 10, "win_probability": 1.2}],
            },
        )
    )
    assert bad_prob.execution_status == "failed"

    bad_community = specialist.execute(
        make_request(
            "community_plan",
            {
                "community_groups": ["Builders"],
                "community_members": 50,
                "community_active_members": 80,
            },
        )
    )
    assert bad_community.execution_status == "failed"


def test_community_plan_engagement_rates() -> None:
    specialist = WorkflowPlannerSpecialist()
    result = specialist.execute(
        make_request(
            "community_plan",
            {
                "community_groups": ["Builders"],
                "partners": ["Synthetic Partner Org"],
                "community_members": 200,
                "community_active_members": 50,
                "community_contributions": 100,
            },
        )
    )
    assert result.execution_status == "succeeded"
    community = result.structured_output["community"]
    assert community["engagement_rates"]["activation_rate"] == 0.25
    assert community["activation_calendar"]


def test_community_missing_groups_fails() -> None:
    specialist = WorkflowPlannerSpecialist()
    result = specialist.execute(make_request("community_plan", {}))
    assert result.execution_status == "failed"
