from outpost_agents.analytics.analytics_evaluator import AnalyticsEvaluatorSpecialist
from support import make_request


def test_metrics_calculation() -> None:
    specialist = AnalyticsEvaluatorSpecialist()
    result = specialist.execute(
        make_request(
            "metrics_calculation",
            {
                "periods": [
                    {
                        "period": "2026-11",
                        "sessions": 10000,
                        "conversions": 200,
                        "spend": 4000,
                        "revenue": 80000,
                        "new_customers": 100,
                        "active_customers": 500,
                        "churned_customers": 10,
                    }
                ]
            },
        )
    )
    assert result.execution_status == "succeeded"
    row = result.structured_output["periods"][0]
    assert row["conversion_rate"] == 0.02
    assert row["cac"] == 40.0
    assert row["revenue_per_active_customer"] == 160.0
    assert result.structured_output["aggregate"]["roas"] == 20.0
    assert "completeness_policy" in result.structured_output


def test_audit_aggregate_excludes_incomplete_periods_from_denominator() -> None:
    specialist = AnalyticsEvaluatorSpecialist()
    result = specialist.execute(
        make_request(
            "metrics_calculation",
            {
                "periods": [
                    {"period": "Period 1", "sessions": 1000},
                    {"period": "Period 2", "sessions": 1000, "conversions": 100},
                ]
            },
        )
    )
    assert result.execution_status == "succeeded"
    assert result.structured_output["aggregate"]["conversion_rate"] == 0.10
    assert any(
        "excluded 1 incomplete period" in w
        for w in result.structured_output["data_quality_warnings"]
    )


def test_pairwise_completeness_for_cac_and_roas() -> None:
    specialist = AnalyticsEvaluatorSpecialist()
    result = specialist.execute(
        make_request(
            "metrics_calculation",
            {
                "periods": [
                    {"period": "2026-10", "spend": 5000, "revenue": 10000},
                    {"period": "2026-11", "spend": 1000, "new_customers": 10, "revenue": 4000},
                ]
            },
        )
    )
    assert result.execution_status == "succeeded"
    # CAC uses only complete pair 2026-11 (1000 / 10 = 100), never 6000 / 10.
    assert result.structured_output["aggregate"]["cac"] == 100.0
    # ROAS uses both complete spend+revenue periods ((10000 + 4000) / (5000 + 1000)).
    assert result.structured_output["aggregate"]["roas"] == 2.3333


def test_missing_data_warnings_never_fabricated() -> None:
    specialist = AnalyticsEvaluatorSpecialist()
    result = specialist.execute(
        make_request(
            "metrics_calculation",
            {"periods": [{"period": "2026-11", "sessions": 1000}]},
        )
    )
    assert result.execution_status == "succeeded"
    row = result.structured_output["periods"][0]
    assert "conversion_rate" not in row
    assert result.structured_output["data_quality_warnings"]


def test_rejects_conversions_exceeding_sessions_or_visitors_and_negative_counts() -> None:
    specialist = AnalyticsEvaluatorSpecialist()

    bad_period = specialist.execute(
        make_request(
            "metrics_calculation",
            {"periods": [{"period": "2026-11", "sessions": 100, "conversions": 120}]},
        )
    )
    assert bad_period.execution_status == "failed"

    bad_arm = specialist.execute(
        make_request(
            "experiment_evaluation",
            {
                "control": {"visitors": 50, "conversions": 60},
                "variant": {"visitors": 50, "conversions": 10},
            },
        )
    )
    assert bad_arm.execution_status == "failed"

    negative_count = specialist.execute(
        make_request(
            "metrics_calculation",
            {"periods": [{"period": "2026-11", "sessions": -10, "conversions": 0}]},
        )
    )
    assert negative_count.execution_status == "failed"

    bool_count = specialist.execute(
        make_request(
            "experiment_evaluation",
            {
                "control": {"visitors": True, "conversions": 0},
                "variant": {"visitors": 100, "conversions": 10},
            },
        )
    )
    assert bool_count.execution_status == "failed"


def test_experiment_evaluation_and_small_sample_significance_guard() -> None:
    specialist = AnalyticsEvaluatorSpecialist()
    result = specialist.execute(
        make_request(
            "experiment_evaluation",
            {
                "control": {"visitors": 1000, "conversions": 100},
                "variant": {"visitors": 1000, "conversions": 130},
            },
        )
    )
    assert result.execution_status == "succeeded"
    experiment = result.structured_output["experiment"]
    assert experiment["control_rate"] == 0.1
    assert experiment["variant_rate"] == 0.13
    assert experiment["relative_lift"] == 0.3
    assert experiment["p_value_two_sided"] is not None
    assert experiment["significance_supported"] is True

    unsupported = specialist.execute(
        make_request(
            "experiment_evaluation",
            {
                "control": {"visitors": 5, "conversions": 0},
                "variant": {"visitors": 5, "conversions": 5},
            },
        )
    )
    assert unsupported.execution_status == "succeeded"
    small_exp = unsupported.structured_output["experiment"]
    assert small_exp["p_value_two_sided"] is None
    assert small_exp["significance_supported"] is False
    assert small_exp["significant_at_0_05"] is False


def test_experiment_requires_arms() -> None:
    specialist = AnalyticsEvaluatorSpecialist()
    result = specialist.execute(make_request("experiment_evaluation", {}))
    assert result.execution_status == "failed"


def test_ltv_mrr_arr_churn_retention_and_partial_cohort_exclusion() -> None:
    specialist = AnalyticsEvaluatorSpecialist()

    complete_res = specialist.execute(
        make_request(
            "metrics_calculation",
            {
                "periods": [
                    {
                        "period": "2026-10",
                        "completeness": "partial",
                        "sessions": 1000,
                        "conversions": 10,
                        "mrr": 999999,
                    },
                    {
                        "period": "2026-11",
                        "completeness": "complete",
                        "sessions": 1000,
                        "conversions": 100,
                        "spend": 4000,
                        "new_customers": 100,
                        "revenue": 100000,
                        "active_customers": 500,
                        "starting_customers": 500,
                        "churned_customers": 25,
                        "gross_margin": 0.8,
                        "mrr": 100000,
                    },
                ]
            },
        )
    )
    assert complete_res.execution_status == "succeeded"
    agg = complete_res.structured_output["aggregate"]
    assert agg["conversion_rate"] == 0.1
    assert agg["cac"] == 40.0
    assert agg["mrr"] == 100000.0
    assert agg["arr"] == 1200000.0
    assert agg["churn_rate"] == 0.05
    assert agg["customer_retention"] == 0.95
    complete_row = complete_res.structured_output["periods"][1]
    assert complete_row["ltv"] == 3200.0

    # Zero churn or missing gross margin refuses to fabricate LTV.
    no_churn = specialist.execute(
        make_request(
            "metrics_calculation",
            {
                "periods": [
                    {
                        "period": "2026-11",
                        "revenue": 100000,
                        "active_customers": 500,
                        "starting_customers": 500,
                        "churned_customers": 0,
                        "gross_margin": 0.8,
                    }
                ]
            },
        )
    )
    assert "ltv" not in no_churn.structured_output["periods"][0]

    # Impossible churn > starting rejected cleanly.
    bad_churn = specialist.execute(
        make_request(
            "metrics_calculation",
            {
                "periods": [
                    {
                        "period": "2026-11",
                        "starting_customers": 100,
                        "churned_customers": 120,
                    }
                ]
            },
        )
    )
    assert bad_churn.execution_status == "failed"
