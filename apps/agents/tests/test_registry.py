import tomllib
from pathlib import Path

from fastapi.testclient import TestClient
from pytest import MonkeyPatch

from outpost_agents.common.contracts import SpecialistId
from outpost_agents.main import create_app
from outpost_agents.registry.registry import (
    execute_specialist,
    get_taxonomy_summary,
    list_specialists,
)
from outpost_agents.version import SERVICE_VERSION, get_specialist_version
from support import make_request


def test_registry_has_nine_executables_and_honest_taxonomy() -> None:
    specialists = list_specialists()
    assert len(specialists) == 9
    ids = {item.specialist_id for item in specialists}
    assert ids == set(SpecialistId)
    assert all(
        item.deterministic is True and item.uses_external_llm is False for item in specialists
    )
    assert all(item.version == SERVICE_VERSION for item in specialists)

    taxonomy = get_taxonomy_summary()
    assert taxonomy["executable_module_count"] == 9
    assert taxonomy["named_discipline_count"] == 9
    assert taxonomy["standalone_agent_per_discipline"] is False


def test_specialist_versions_match_pyproject_single_source_of_truth() -> None:
    pyproject = Path(__file__).resolve().parents[1] / "pyproject.toml"
    parsed = tomllib.loads(pyproject.read_text(encoding="utf-8"))
    assert parsed["project"]["version"] == SERVICE_VERSION
    for specialist_id in SpecialistId:
        assert get_specialist_version(specialist_id) == SERVICE_VERSION


def test_execute_specialist_is_keyerror_free_for_unknown_ids() -> None:
    result = execute_specialist("nonexistent_specialist", make_request("anything", {}))
    assert result.execution_status == "failed"
    assert any("Unknown specialist" in line for line in result.limitations)


def test_specialists_endpoint_enforces_internal_token_and_exposes_version_and_taxonomy(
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
    assert data["version"] == SERVICE_VERSION
    assert data["taxonomy"]["standalone_agent_per_discipline"] is False
