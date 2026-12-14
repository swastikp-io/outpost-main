"""Deterministic experiment scoring (ICE / RICE) with unified bounds.

Canonical scale aligned with packages/shared/src/analytics.ts:
    - impact:     0 to 10 inclusive
    - confidence: 0 to 10 inclusive
    - ease:       0 to 10 inclusive
    ICE  = Impact × Confidence × Ease (range 0 to 1000)
    RICE = (Reach × Impact × Confidence) / Effort (person-weeks, effort > 0)

Missing or out-of-range inputs are rejected with ValueError instead of being
silently coerced to 0 or evaluated under incompatible scales.
"""

import math
from dataclasses import dataclass

ICE_SCALE_MIN = 0.0
ICE_SCALE_MAX = 10.0
ICE_SCALE_NAME = "0-10"


@dataclass(frozen=True)
class ScoredHypothesis:
    title: str
    ice: float
    rice: float | None
    rationale_inputs: dict[str, float]


def _validate_ice_dimension(value: object, field_name: str) -> float:
    if value is None:
        raise ValueError(f"Missing required ICE field '{field_name}' (expected 0-10).")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"ICE field '{field_name}' must be a finite number in 0-10.")
    numeric = float(value)
    if not math.isfinite(numeric):
        raise ValueError(f"ICE field '{field_name}' must be finite.")
    if numeric < ICE_SCALE_MIN or numeric > ICE_SCALE_MAX:
        raise ValueError(
            f"ICE field '{field_name}' ({numeric}) is out of range; expected {ICE_SCALE_NAME}."
        )
    return numeric


def _validate_non_negative_number(value: object, field_name: str) -> float:
    if value is None or isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"Field '{field_name}' must be a finite non-negative number.")
    numeric = float(value)
    if not math.isfinite(numeric) or numeric < 0.0:
        raise ValueError(f"Field '{field_name}' ({numeric}) must be non-negative.")
    return numeric


def ice_score(impact: float, confidence: float, ease: float) -> float:
    i = _validate_ice_dimension(impact, "impact")
    c = _validate_ice_dimension(confidence, "confidence")
    e = _validate_ice_dimension(ease, "ease")
    return round(i * c * e, 2)


def rice_score(reach: float, impact: float, confidence: float, effort_person_weeks: float) -> float:
    r = _validate_non_negative_number(reach, "reach")
    i = _validate_ice_dimension(impact, "impact")
    c = _validate_ice_dimension(confidence, "confidence")
    effort = _validate_non_negative_number(effort_person_weeks, "effort_person_weeks")
    if effort <= 0.0:
        raise ValueError("Field 'effort_person_weeks' must be greater than 0.")
    return round((r * i * c) / effort, 2)


def prioritize(
    hypotheses: list[dict[str, object]],
) -> list[ScoredHypothesis]:
    """Validate, score, and rank hypotheses on the unified 0-10 ICE scale."""
    scored: list[ScoredHypothesis] = []
    for index, raw in enumerate(hypotheses):
        raw_title = raw.get("title")
        if not isinstance(raw_title, str) or not raw_title.strip():
            raise ValueError(f"Hypothesis at index {index} must have a non-empty 'title'.")
        title = raw_title.strip()

        declared_scale = raw.get("scale") or raw.get("ice_scale") or raw.get("confidence_scale")
        if declared_scale is not None and declared_scale != ICE_SCALE_NAME:
            raise ValueError(
                f"Hypothesis '{title}': incompatible scale '{declared_scale}'; "
                f"only '{ICE_SCALE_NAME}' is supported across TypeScript and Python."
            )

        impact = _validate_ice_dimension(raw.get("impact"), "impact")
        confidence = _validate_ice_dimension(raw.get("confidence"), "confidence")
        ease = _validate_ice_dimension(raw.get("ease"), "ease")

        raw_reach = raw.get("reach")
        raw_effort = raw.get("effort_person_weeks")
        rice: float | None = None
        rationale_inputs: dict[str, float] = {
            "impact": impact,
            "confidence": confidence,
            "ease": ease,
        }
        if raw_reach is not None or raw_effort is not None:
            if raw_reach is None or raw_effort is None:
                raise ValueError(
                    f"Hypothesis '{title}': provide both 'reach' and 'effort_person_weeks' "
                    "to compute RICE, or omit both for ICE-only scoring."
                )
            reach = _validate_non_negative_number(raw_reach, "reach")
            effort = _validate_non_negative_number(raw_effort, "effort_person_weeks")
            rice = rice_score(reach, impact, confidence, effort)
            rationale_inputs["reach"] = reach
            rationale_inputs["effort_person_weeks"] = effort

        scored.append(
            ScoredHypothesis(
                title=title,
                ice=ice_score(impact, confidence, ease),
                rice=rice,
                rationale_inputs=rationale_inputs,
            )
        )
    scored.sort(key=lambda item: (item.rice is None, -(item.rice or 0.0), -item.ice))
    return scored
