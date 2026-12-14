"""Common execution contracts shared by every specialist.

Every specialist accepts an ``ExecutionRequest`` and returns an
``ExecutionResult``. The structured input is validated per-specialist with
Pydantic; the envelope itself is identical across all nine registered
specialist executables so the TypeScript backend (and MCP) can dispatch
generically.
"""

from enum import StrEnum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class SpecialistId(StrEnum):
    """Canonical executable identifiers matching packages/shared SPECIALIST_IDS."""

    MARKET_INTELLIGENCE = "market_intelligence"
    POSITIONING_ARCHITECT = "positioning_architect"
    TECHNICAL_TRANSLATOR = "technical_translator"
    DISTRIBUTION_STRATEGIST = "distribution_strategist"
    LINKEDIN_SPECIALIST = "linkedin_specialist"
    X_SPECIALIST = "x_specialist"
    CONTENT_AUDITOR = "content_auditor"
    WORKFLOW_PLANNER = "workflow_planner"
    ANALYTICS_EVALUATOR = "analytics_evaluator"


class ExecutionStatus(StrEnum):
    SUCCEEDED = "succeeded"
    FAILED = "failed"


class EvidenceSource(BaseModel):
    """A pointer to caller-provided input backing one or more specific output claims."""

    model_config = ConfigDict(extra="forbid")

    reference: str = Field(min_length=1)
    source_type: str = Field(default="provided_input", min_length=1)
    note: str = ""
    supported_claims: list[str] = Field(default_factory=list)


class ExecutionRequest(BaseModel):
    """Envelope every specialist execution receives."""

    model_config = ConfigDict(extra="forbid")

    company_id: str = Field(min_length=1)
    task_id: str = Field(min_length=1)
    task_type: str = Field(min_length=1)
    structured_input: dict[str, Any] = Field(default_factory=dict)
    company_context_reference: dict[str, Any] = Field(default_factory=dict)
    execution_metadata: dict[str, Any] = Field(default_factory=dict)


class SpecialistOutput(BaseModel):
    """What a specialist's `run` returns before envelope assembly."""

    structured_output: dict[str, Any] = Field(default_factory=dict)
    evidence_sources: list[EvidenceSource] = Field(default_factory=list)
    assumptions: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    recommendations: list[str] = Field(default_factory=list)
    metrics: dict[str, float | int] = Field(default_factory=dict)


class ExecutionResult(BaseModel):
    """Envelope every specialist execution returns."""

    model_config = ConfigDict(extra="forbid")

    execution_status: ExecutionStatus
    specialist_name: str
    task_id: str
    structured_output: dict[str, Any] = Field(default_factory=dict)
    evidence_sources: list[EvidenceSource] = Field(default_factory=list)
    assumptions: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    recommendations: list[str] = Field(default_factory=list)
    execution_metrics: dict[str, float | int] = Field(default_factory=dict)


class SpecialistDescriptor(BaseModel):
    """Public metadata describing one deterministic Outpost executable module."""

    model_config = ConfigDict(extra="forbid")

    specialist_id: SpecialistId
    display_name: str = Field(min_length=1)
    purpose: str = Field(min_length=1)
    version: str = ""
    disciplines: list[str] = Field(default_factory=list)
    supporting_modules: list[str] = Field(default_factory=list)
    task_types: list[str] = Field(default_factory=list)
    deterministic: bool = True
    uses_external_llm: bool = False
