"""Shared synthetic fixtures. All data here is fabricated test data."""

from typing import Any

from outpost_agents.common.contracts import ExecutionRequest

# Clearly synthetic identifiers/data used across the suite.
SYNTHETIC_COMPANY_ID = "synthetic-company-001"


def synthetic_context() -> dict[str, Any]:
    return {
        "company_name": "Synthetic Co (test fixture)",
        "industry": "SaaS",
        "stage": "seed",
        "product": {
            "what_build": "Synthetic widget platform",
            "problem_solved": "Slow synthetic onboarding",
            "core_features": ["Fast setup", "Usage analytics"],
            "customer_benefits": ["Onboard in minutes"],
            "differentiation": "Setup in minutes, not weeks",
        },
        "icp": {
            "target_industries": ["Fintech"],
            "buyer_roles": ["CTO"],
            "customer_pain_points": ["Slow onboarding"],
            "purchase_triggers": ["New team formed"],
        },
        "marketing": {
            "positioning": "Fastest synthetic onboarding for fintech teams",
            "competitors": ["BetaCorp"],
            "marketing_objectives": ["Pipeline"],
        },
        "evidence_references": ["synthetic-context-1"],
    }


def make_request(
    task_type: str,
    structured_input: dict[str, Any] | None = None,
    *,
    context: dict[str, Any] | None = None,
    task_id: str = "task-1",
) -> ExecutionRequest:
    return ExecutionRequest(
        company_id=SYNTHETIC_COMPANY_ID,
        task_id=task_id,
        task_type=task_type,
        structured_input=structured_input or {},
        company_context_reference=synthetic_context() if context is None else context,
        execution_metadata={"source": "pytest-synthetic"},
    )
