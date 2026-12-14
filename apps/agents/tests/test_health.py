from fastapi.testclient import TestClient

from outpost_agents.main import create_app


def test_healthz_reports_deterministic_invariant() -> None:
    client = TestClient(create_app())
    response = client.get("/healthz")

    assert response.status_code == 200
    payload = response.json()
    assert payload["service"] == "outpost-agents"
    assert payload["status"] == "ok"
    assert payload["deterministic_only"] is True
    assert payload["external_llm_enabled"] is False


def test_production_disables_fastapi_documentation(monkeypatch) -> None:
    monkeypatch.setenv("AGENTS_ENV", "production")
    client = TestClient(create_app())
    assert client.get("/docs").status_code == 404
    assert client.get("/openapi.json").status_code == 404
