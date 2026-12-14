"""Base specialist execution contract.

Subclasses declare an input model and implement ``run``; the template
method ``execute`` handles task routing, input validation, evidence
filtering, metrics, exception sanitization, and failure isolation so every
specialist behaves identically at the envelope level.
"""

import time
from abc import ABC, abstractmethod
from typing import TypeVar

from pydantic import BaseModel, ConfigDict, ValidationError

from outpost_agents.common.context import CompanyContextRef
from outpost_agents.common.contracts import (
    ExecutionRequest,
    ExecutionResult,
    ExecutionStatus,
    SpecialistDescriptor,
    SpecialistId,
    SpecialistOutput,
)
from outpost_agents.common.evidence import collect_allowed_references, filter_evidence
from outpost_agents.common.log import get_logger, log_event
from outpost_agents.version import get_specialist_version

InputModel = TypeVar("InputModel", bound=BaseModel)
logger = get_logger("outpost_agents.specialists")


class SpecialistInput(BaseModel):
    """Common input fields every specialist input model accepts."""

    model_config = ConfigDict(extra="forbid")

    evidence_references: list[str] = []


class BaseSpecialist(ABC):
    """Deterministic specialist. No external LLM calls, ever."""

    descriptor: SpecialistDescriptor
    task_types: tuple[str, ...] = ()
    input_model: type[SpecialistInput]

    def describe(self) -> SpecialistDescriptor:
        return self.descriptor.model_copy(
            update={
                "version": get_specialist_version(self.descriptor.specialist_id),
                "task_types": list(self.task_types),
            }
        )

    def execute(self, request: ExecutionRequest) -> ExecutionResult:
        """Run one task through validation -> execution -> envelope assembly."""
        started = time.perf_counter()
        specialist_name = self.descriptor.specialist_id.value

        def failed(
            limitations: list[str], metrics: dict[str, float | int] | None = None
        ) -> ExecutionResult:
            merged: dict[str, float | int] = {
                "duration_ms": round((time.perf_counter() - started) * 1000, 2),
                **(metrics or {}),
            }
            log_event(
                logger,
                "specialist.execution_failed",
                specialist=specialist_name,
                task_id=request.task_id,
                task_type=request.task_type,
                company_id=request.company_id,
            )
            return ExecutionResult(
                execution_status=ExecutionStatus.FAILED,
                specialist_name=specialist_name,
                task_id=request.task_id,
                limitations=limitations,
                execution_metrics=merged,
            )

        if request.task_type not in self.task_types:
            return failed(
                [
                    f"Unsupported task_type '{request.task_type}' for {specialist_name}. "
                    f"Supported: {', '.join(self.task_types) or 'none'}."
                ]
            )

        try:
            parsed = self.input_model.model_validate(request.structured_input)
        except ValidationError as error:
            details = "; ".join(
                f"{'.'.join(str(part) for part in issue['loc'])}: {issue['msg']}"
                for issue in error.errors()
            )
            return failed([f"Invalid structured_input: {details}"])

        context = CompanyContextRef.from_reference(request.company_context_reference)
        allowed = collect_allowed_references(request.structured_input, context.evidence_references)

        try:
            output = self.run(request.task_type, parsed, context)
        except ValueError as error:
            return failed([str(error)])
        except Exception as error:  # noqa: BLE001 - sanitize internal errors across boundary
            log_event(
                logger,
                "specialist.unhandled_exception",
                specialist=specialist_name,
                task_id=request.task_id,
                task_type=request.task_type,
                company_id=request.company_id,
                error_type=type(error).__name__,
            )
            return failed(["Specialist execution failed due to an internal processing error."])

        kept_evidence, dropped = filter_evidence(output.evidence_sources, allowed)
        limitations = list(output.limitations)
        if context.parse_failed:
            limitations.append(
                "Provided company_context_reference failed schema validation and was ignored."
            )
        if dropped > 0:
            limitations.append(
                f"{dropped} cited evidence reference(s) were omitted because they were "
                "not present in the provided inputs."
            )
        if not allowed and not kept_evidence:
            limitations.append(
                "No evidence references were provided; outputs summarize only the "
                "structured inputs and context reference."
            )
        elif allowed and not kept_evidence:
            limitations.append(
                "No provided evidence references matched the output claims for this execution."
            )
        missing = context.missing_sections()
        assumptions = list(output.assumptions)
        if missing:
            assumptions.append(
                "Company context sections absent from the reference: " + ", ".join(missing) + "."
            )

        metrics = {
            **output.metrics,
            "duration_ms": round((time.perf_counter() - started) * 1000, 2),
            "evidence_cited": len(kept_evidence),
            "evidence_dropped": dropped,
        }
        log_event(
            logger,
            "specialist.execution_succeeded",
            specialist=specialist_name,
            task_id=request.task_id,
            task_type=request.task_type,
            company_id=request.company_id,
        )
        return ExecutionResult(
            execution_status=ExecutionStatus.SUCCEEDED,
            specialist_name=specialist_name,
            task_id=request.task_id,
            structured_output=output.structured_output,
            evidence_sources=kept_evidence,
            assumptions=assumptions,
            limitations=limitations,
            recommendations=output.recommendations,
            execution_metrics=metrics,
        )

    @abstractmethod
    def run(
        self,
        task_type: str,
        parsed_input: SpecialistInput,
        context: CompanyContextRef,
    ) -> SpecialistOutput:
        """Execute the specialist's deterministic logic."""
        raise NotImplementedError


def require_fields(task: str, **fields: object) -> None:
    """Raise ValueError listing any required fields that are empty."""
    missing = [
        name for name, value in fields.items() if value is None or value == "" or value == []
    ]
    if missing:
        raise ValueError(f"Task '{task}' requires input field(s): {', '.join(missing)}.")


# Re-exported for specialist modules.
SpecialistIdType = SpecialistId
