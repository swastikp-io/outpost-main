"""Single source of truth for Outpost Python specialist engine versions."""

import importlib.metadata
import tomllib
from pathlib import Path

from outpost_agents.common.contracts import SpecialistId


def _read_pyproject_version() -> str | None:
    pyproject = Path(__file__).resolve().parents[2] / "pyproject.toml"
    if not pyproject.is_file():
        return None
    try:
        parsed = tomllib.loads(pyproject.read_text(encoding="utf-8"))
    except (OSError, tomllib.TOMLDecodeError):
        return None
    project = parsed.get("project")
    if isinstance(project, dict):
        version = project.get("version")
        if isinstance(version, str) and version.strip():
            return version.strip()
    return None


def _resolve_package_version() -> str:
    from_pyproject = _read_pyproject_version()
    if from_pyproject:
        return from_pyproject
    try:
        return importlib.metadata.version("outpost-agents")
    except importlib.metadata.PackageNotFoundError:
        return "0.0.0-unknown"


SERVICE_VERSION: str = _resolve_package_version()

SPECIALIST_VERSIONS: dict[SpecialistId, str] = {
    specialist_id: SERVICE_VERSION for specialist_id in SpecialistId
}


def get_specialist_version(specialist_id: SpecialistId) -> str:
    """Return the centralized version for one specialist executable."""
    return SPECIALIST_VERSIONS.get(specialist_id, SERVICE_VERSION)
