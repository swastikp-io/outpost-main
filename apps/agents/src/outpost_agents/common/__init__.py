"""Shared contracts and helpers for all specialists."""

from outpost_agents.common.base import BaseSpecialist, SpecialistInput, require_fields
from outpost_agents.common.context import CompanyContextRef
from outpost_agents.common.contracts import (
    EvidenceSource,
    ExecutionRequest,
    ExecutionResult,
    ExecutionStatus,
    SpecialistDescriptor,
    SpecialistId,
    SpecialistOutput,
)

__all__ = [
    "BaseSpecialist",
    "CompanyContextRef",
    "EvidenceSource",
    "ExecutionRequest",
    "ExecutionResult",
    "ExecutionStatus",
    "SpecialistDescriptor",
    "SpecialistId",
    "SpecialistInput",
    "SpecialistOutput",
    "require_fields",
]
