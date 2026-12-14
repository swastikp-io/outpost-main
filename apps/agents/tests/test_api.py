from fastapi.testclient import TestClient
from pytest import MonkeyPatch

from outpost_agents.main import create_app
from support import SYNTHETIC_COMPANY_ID, synthetic_context


def test_specialists_endpoint_enforces_internal_token_when_configured(
    monkeypatch: MonkeyPatch,
) -> None:
    monkeypatch.setenv("AGENTS_INTERNAL_TOKEN", "test-internal-secret")
    client = TestClient(create_app())

    unauthorized = client.get("/specialists")
    assert unauthorized.status_code == 401

    authorized = client.get(
        "/specialists",
        headers={"X-Outpost-Internal-Token": "test-internal-secret"},
    )
    assert authorized.status_code == 200
    data = authorized.json()
    assert data["count"] == 9
    assert all(item["task_types"] for item in data["specialists"] if item["specialist_id"])


def test_execute_endpoint_success_and_validation_modes(monkeypatch: MonkeyPatch) -> None:
    monkeypatch.setenv("AGENTS_INTERNAL_TOKEN", "test-internal-secret")
    client = TestClient(create_app())
    headers = {"X-Outpost-Internal-Token": "test-internal-secret"}

    ok = client.post(
        "/specialists/analytics_evaluator/execute",
        headers=headers,
        json={
            "company_id": SYNTHETIC_COMPANY_ID,
            "task_id": "task-api-1",
            "task_type": "metrics_calculation",
            "structured_input": {
                "periods": [{"period": "2026-11", "sessions": 1000, "conversions": 50}]
            },
            "company_context_reference": synthetic_context(),
            "execution_metadata": {},
        },
    )
    assert ok.status_code == 200
    payload = ok.json()
    assert payload["execution_status"] == "succeeded"
    assert payload["specialist_name"] == "analytics_evaluator"
    assert payload["structured_output"]["periods"][0]["conversion_rate"] == 0.05

    invalid = client.post(
        "/specialists/linkedin_specialist/execute",
        headers=headers,
        json={
            "company_id": SYNTHETIC_COMPANY_ID,
            "task_id": "task-api-2",
            "task_type": "linkedin_post_review",
            "structured_input": {"body": 123},
            "company_context_reference": {},
            "execution_metadata": {},
        },
    )
    assert invalid.status_code == 200
    assert invalid.json()["execution_status"] == "failed"

    missing_envelope = client.post(
        "/specialists/linkedin_specialist/execute",
        headers=headers,
        json={"task_type": "linkedin_post_review"},
    )
    assert missing_envelope.status_code == 422

    unauthenticated = client.post(
        "/specialists/linkedin_specialist/execute",
        json={
            "company_id": SYNTHETIC_COMPANY_ID,
            "task_id": "task-api-3",
            "task_type": "linkedin_post_review",
            "structured_input": {"body": "hi"},
            "company_context_reference": {},
            "execution_metadata": {},
        },
    )
    assert unauthenticated.status_code == 401


def test_production_mode_fails_closed_when_internal_token_missing(
    monkeypatch: MonkeyPatch,
) -> None:
    monkeypatch.setenv("AGENTS_ENV", "production")
    monkeypatch.delenv("AGENTS_INTERNAL_TOKEN", raising=False)
    client = TestClient(create_app())

    response = client.get("/specialists")
    assert response.status_code == 503
    assert "Internal service token" in response.json()["detail"]
