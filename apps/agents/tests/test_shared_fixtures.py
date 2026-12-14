"""Verify TypeScript and Python agree on shared validation fixtures."""

import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from outpost_agents.analytics.analytics_evaluator import (
    AnalyticsEvaluatorSpecialist,
    AnalyticsInput,
)
from outpost_agents.growth.scoring import ice_score, prioritize
from support import make_request

FIXTURE_PATH = (
    Path(__file__).resolve().parents[3]
    / "packages"
    / "shared"
    / "fixtures"
    / "analytics-validation-fixtures.json"
)
FIXTURES: dict[str, list[dict[str, Any]]] = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))


@pytest.mark.parametrize("row", FIXTURES["ice_valid"], ids=lambda r: str(r["label"]))
def test_python_accepts_shared_valid_ice_fixtures(row: dict[str, Any]) -> None:
    computed = ice_score(row["impact"], row["confidence"], row["ease"])
    assert computed == float(row["expected_ice"])
    ranked = prioritize([{"title": str(row["label"]), **row}])
    assert ranked[0].ice == float(row["expected_ice"])


@pytest.mark.parametrize("row", FIXTURES["ice_invalid"], ids=lambda r: str(r["label"]))
def test_python_rejects_shared_invalid_ice_fixtures(row: dict[str, Any]) -> None:
    payload = {k: v for k, v in row.items() if k != "label"}
    with pytest.raises(ValueError):
        prioritize([{"title": str(row["label"]), **payload}])


@pytest.mark.parametrize("row", FIXTURES["experiment_arms_valid"], ids=lambda r: str(r["label"]))
def test_python_matches_shared_experiment_arm_fixtures(row: dict[str, Any]) -> None:
    specialist = AnalyticsEvaluatorSpecialist()
    result = specialist.execute(
        make_request(
            "experiment_evaluation",
            {"control": row["control"], "variant": row["variant"]},
        )
    )
    assert result.execution_status == "succeeded"
    exp = result.structured_output["experiment"]
    assert exp["significant_at_0_05"] is row["expected_significant"]
    assert exp["significance_supported"] is row["expected_significance_supported"]


@pytest.mark.parametrize("row", FIXTURES["experiment_arms_invalid"], ids=lambda r: str(r["label"]))
def test_python_rejects_shared_invalid_experiment_arm_fixtures(row: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        AnalyticsInput.model_validate({"control": row["control"], "variant": row["variant"]})

    specialist = AnalyticsEvaluatorSpecialist()
    result = specialist.execute(
        make_request(
            "experiment_evaluation",
            {"control": row["control"], "variant": row["variant"]},
        )
    )
    assert result.execution_status == "failed"


@pytest.mark.parametrize(
    "row", FIXTURES["business_intelligence_cases"], ids=lambda r: str(r["label"])
)
def test_python_matches_shared_business_intelligence_fixtures(row: dict[str, Any]) -> None:
    inp = row["input"]
    expected = row["expected"]
    period_payload: dict[str, Any] = {
        "period": inp["periodStart"],
        "completeness": inp["completeness"],
    }
    key_map = {
        "spend": "spend",
        "newCustomers": "new_customers",
        "revenue": "revenue",
        "activeCustomers": "active_customers",
        "grossMargin": "gross_margin",
        "startingCustomers": "starting_customers",
        "churnedCustomers": "churned_customers",
        "mrr": "mrr",
        "visitors": "sessions",
        "conversions": "conversions",
    }
    for ts_key, py_key in key_map.items():
        if ts_key in inp:
            period_payload[py_key] = inp[ts_key]

    specialist = AnalyticsEvaluatorSpecialist()
    result = specialist.execute(make_request("metrics_calculation", {"periods": [period_payload]}))
    assert result.execution_status == "succeeded"
    period_row = result.structured_output["periods"][0]
    aggregate = result.structured_output["aggregate"]

    if "cac" in expected:
        assert period_row["cac"] == expected["cac"]
        assert aggregate["cac"] == expected["cac"]
    if "ltv" in expected:
        assert period_row.get("ltv") == expected["ltv"]
    if "mrr" in expected:
        assert period_row["mrr"] == expected["mrr"]
        assert aggregate["mrr"] == expected["mrr"]
    if "arr" in expected:
        assert period_row["arr"] == expected["arr"]
        assert aggregate["arr"] == expected["arr"]
    if "churn_rate" in expected:
        assert period_row["churn_rate"] == expected["churn_rate"]
        assert aggregate["churn_rate"] == expected["churn_rate"]
    if "customer_retention" in expected:
        assert period_row["customer_retention"] == expected["customer_retention"]
        assert aggregate["customer_retention"] == expected["customer_retention"]
    if "conversion" in expected:
        assert period_row["conversion_rate"] == expected["conversion"]
        assert aggregate["conversion_rate"] == expected["conversion"]
    if "roas" in expected:
        assert aggregate["roas"] == expected["roas"]
