"""Deterministic sales funnel arithmetic.

Observed stage counts yield stage-to-stage conversion rates and the
funnel bottleneck only for sequential/cumulative funnel progressions.
Probability-weighted expected pipeline value is computed strictly from
mutually-exclusive stage counts, caller-supplied win probabilities in
[0, 1], and deal values — never by summing cumulative funnel stages
that count the same leads repeatedly, and never from invented win rates.
"""

import math
from dataclasses import dataclass


@dataclass(frozen=True)
class StageConversion:
    from_stage: str
    to_stage: str
    from_count: int
    to_count: int
    conversion_rate: float | None


@dataclass(frozen=True)
class PipelineValuation:
    expected_value: float | None
    model: str
    limitation: str | None
    stage_breakdown: list[dict[str, object]]


def _require_non_negative_int(value: object, field_name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ValueError(f"{field_name} must be a non-negative integer.")
    return value


def _parse_optional_non_negative_float(value: object, field_name: str) -> float | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{field_name} must be numeric.")
    numeric = float(value)
    if not math.isfinite(numeric) or numeric < 0:
        raise ValueError(f"{field_name} must be finite and non-negative.")
    return numeric


def _parse_optional_probability(value: object, field_name: str) -> float | None:
    numeric = _parse_optional_non_negative_float(value, field_name)
    if numeric is not None and numeric > 1.0:
        raise ValueError(f"{field_name} must be between 0.0 and 1.0.")
    return numeric


def stage_conversions(
    stages: list[dict[str, object]],
    *,
    stage_counts_are_exclusive: bool = False,
) -> list[StageConversion]:
    """Compute consecutive stage conversion rates from sequential funnel stages."""
    parsed: list[tuple[str, int]] = []
    for index, stage in enumerate(stages):
        name = str(stage.get("name", "")).strip()
        if not name:
            raise ValueError(f"Stage at index {index} must have a non-empty name.")
        count = _require_non_negative_int(stage.get("count"), f"Stage '{name}' count")
        parsed.append((name, count))

    if stage_counts_are_exclusive:
        return []

    conversions: list[StageConversion] = []
    for (from_name, from_count), (to_name, to_count) in zip(parsed, parsed[1:], strict=False):
        if to_count > from_count:
            raise ValueError(
                f"Funnel stage '{to_name}' count ({to_count}) cannot exceed prior stage "
                f"'{from_name}' count ({from_count}) unless stage_counts_are_exclusive=True."
            )
        rate = round(to_count / from_count, 4) if from_count > 0 else None
        conversions.append(StageConversion(from_name, to_name, from_count, to_count, rate))
    return conversions


def bottleneck(conversions: list[StageConversion]) -> StageConversion | None:
    """The lowest observed conversion step (None when fewer than 2 rated stages)."""
    rated = [c for c in conversions if c.conversion_rate is not None]
    if not rated:
        return None
    return min(rated, key=lambda c: c.conversion_rate if c.conversion_rate is not None else 0.0)


def evaluate_pipeline_value(
    stages: list[dict[str, object]],
    average_deal_value: float | None,
    *,
    stage_counts_are_exclusive: bool = False,
) -> PipelineValuation:
    """Evaluate expected pipeline value without double-counting leads across stages."""
    default_value = _parse_optional_non_negative_float(average_deal_value, "average_deal_value")

    normalized: list[tuple[str, int, float | None, float | None]] = []
    for index, stage in enumerate(stages):
        name = str(stage.get("name", "")).strip()
        if not name:
            raise ValueError(f"Stage at index {index} must have a non-empty name.")
        count = _require_non_negative_int(stage.get("count"), f"Stage '{name}' count")
        win_prob = _parse_optional_probability(
            stage.get("win_probability"), f"Stage '{name}' win_probability"
        )
        deal_value = _parse_optional_non_negative_float(
            stage.get("deal_value"), f"Stage '{name}' deal_value"
        )
        normalized.append((name, count, win_prob, deal_value))

    if not normalized:
        return PipelineValuation(
            expected_value=None,
            model="insufficient_inputs",
            limitation="No pipeline stages provided; expected pipeline value omitted.",
            stage_breakdown=[],
        )

    if not stage_counts_are_exclusive:
        return PipelineValuation(
            expected_value=None,
            model="omitted_cumulative_funnel_stages",
            limitation=(
                "Expected pipeline value omitted: cumulative funnel stage counts are not additive "
                "across stages (summing them would double-count the same leads). Supply mutually "
                "exclusive stage counts (stage_counts_are_exclusive=True), per-stage "
                "win_probability in [0, 1], and deal value."
            ),
            stage_breakdown=[],
        )

    if default_value is not None and default_value <= 0:
        default_value = None

    total = 0.0
    breakdown: list[dict[str, object]] = []
    for name, count, win_prob, stage_value in normalized:
        effective_value = stage_value if stage_value is not None else default_value
        if count == 0:
            breakdown.append(
                {
                    "stage": name,
                    "count": 0,
                    "deal_value": effective_value,
                    "win_probability": win_prob,
                    "weighted_value": 0.0,
                }
            )
            continue
        if effective_value is None or effective_value <= 0:
            return PipelineValuation(
                expected_value=None,
                model="insufficient_stage_inputs",
                limitation=(
                    f"Expected pipeline value omitted: stage '{name}' has {count} deal(s) "
                    "but lacks a positive deal value."
                ),
                stage_breakdown=[],
            )
        if win_prob is None:
            return PipelineValuation(
                expected_value=None,
                model="insufficient_stage_inputs",
                limitation=(
                    f"Expected pipeline value omitted: stage '{name}' has {count} deal(s) "
                    "but is missing win_probability in [0, 1]."
                ),
                stage_breakdown=[],
            )
        weighted = round(count * effective_value * win_prob, 2)
        total += weighted
        breakdown.append(
            {
                "stage": name,
                "count": count,
                "deal_value": effective_value,
                "win_probability": win_prob,
                "weighted_value": weighted,
            }
        )

    return PipelineValuation(
        expected_value=round(total, 2),
        model="probability_weighted_exclusive_stages",
        limitation=None,
        stage_breakdown=breakdown,
    )


def expected_pipeline_value(
    stages: list[dict[str, object]],
    average_deal_value: float | None,
    *,
    stage_counts_are_exclusive: bool = False,
) -> float | None:
    """Compute weighted expected pipeline value when mutually-exclusive inputs permit."""
    return evaluate_pipeline_value(
        stages,
        average_deal_value,
        stage_counts_are_exclusive=stage_counts_are_exclusive,
    ).expected_value
