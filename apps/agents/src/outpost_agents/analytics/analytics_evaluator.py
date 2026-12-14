"""Marketing analytics and business intelligence specialist.

Every metric is computed strictly from caller-provided observations.
Completeness policy:
    1. Aggregate ratios (`conversion_rate`, `cac`, `revenue_per_session`,
       `roas`, `churn_rate`, `customer_retention`) use pairwise-complete
       period filtering across ``completeness == 'complete'`` periods only.
       Each aggregate sums its numerator and denominator strictly across
       complete periods where BOTH fields are non-null, preventing incomplete
       periods or partial cohorts from distorting denominators.
    2. LTV is computed ONLY when complete observations supply positive ARPU
       (``revenue / active_customers`` or explicit ``revenue_per_customer``),
       explicit ``gross_margin`` in ``(0, 1]``, and observed positive
       ``churn_rate > 0``. Missing inputs yield omitted metrics and warnings.
"""

import math
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from outpost_agents.common.base import BaseSpecialist, SpecialistInput, require_fields
from outpost_agents.common.context import CompanyContextRef
from outpost_agents.common.contracts import (
    SpecialistDescriptor,
    SpecialistId,
    SpecialistOutput,
)
from outpost_agents.common.evidence import EvidenceClaim, select_relevant_evidence

COMPLETENESS_POLICY = (
    "Pairwise-complete-period aggregation: each aggregate ratio sums numerator "
    "and denominator only over complete periods where both fields are present, "
    "excluding incomplete and partial-completeness periods rather than diluting denominators."
)


class PeriodInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    period: str = Field(min_length=1)
    completeness: Literal["complete", "partial"] = "complete"
    sessions: float | None = Field(default=None, ge=0)
    conversions: float | None = Field(default=None, ge=0)
    spend: float | None = Field(default=None, ge=0)
    revenue: float | None = Field(default=None, ge=0)
    new_customers: float | None = Field(default=None, ge=0)
    active_customers: float | None = Field(default=None, ge=0)
    starting_customers: float | None = Field(default=None, ge=0)
    churned_customers: float | None = Field(default=None, ge=0)
    retained_customers: float | None = Field(default=None, ge=0)
    revenue_per_customer: float | None = Field(default=None, ge=0)
    gross_margin: float | None = Field(default=None, gt=0.0, le=1.0)
    mrr: float | None = Field(default=None, ge=0)
    arr: float | None = Field(default=None, ge=0)

    @field_validator(
        "sessions",
        "conversions",
        "spend",
        "revenue",
        "new_customers",
        "active_customers",
        "starting_customers",
        "churned_customers",
        "retained_customers",
        "revenue_per_customer",
        "gross_margin",
        "mrr",
        "arr",
        mode="before",
    )
    @classmethod
    def _reject_bool_numbers(cls, value: object) -> object:
        if isinstance(value, bool):
            raise ValueError("Boolean values are not valid numeric counts or amounts.")
        return value

    @model_validator(mode="after")
    def _validate_consistency(self) -> "PeriodInput":
        if (
            self.sessions is not None
            and self.conversions is not None
            and self.conversions > self.sessions
        ):
            raise ValueError(
                f"Period '{self.period}': conversions ({self.conversions}) "
                f"cannot exceed sessions ({self.sessions})."
            )
        if (
            self.starting_customers is not None
            and self.churned_customers is not None
            and self.churned_customers > self.starting_customers
        ):
            raise ValueError(
                f"Period '{self.period}': churned_customers ({self.churned_customers}) "
                f"cannot exceed starting_customers ({self.starting_customers})."
            )
        if (
            self.starting_customers is not None
            and self.retained_customers is not None
            and self.retained_customers > self.starting_customers
        ):
            raise ValueError(
                f"Period '{self.period}': retained_customers ({self.retained_customers}) "
                f"cannot exceed starting_customers ({self.starting_customers})."
            )
        if (
            self.starting_customers is not None
            and self.churned_customers is not None
            and self.retained_customers is not None
            and abs((self.churned_customers + self.retained_customers) - self.starting_customers)
            >= 1e-6
        ):
            raise ValueError(
                f"Period '{self.period}': churned_customers + retained_customers "
                "must equal starting_customers."
            )
        return self


class ArmInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    visitors: int = Field(ge=0)
    conversions: int = Field(ge=0)

    @field_validator("visitors", "conversions", mode="before")
    @classmethod
    def _reject_bool_int(cls, value: object) -> object:
        if isinstance(value, bool):
            raise ValueError("Boolean values are not valid integer counts.")
        return value

    @model_validator(mode="after")
    def _validate_conversions_within_visitors(self) -> "ArmInput":
        if self.conversions > self.visitors:
            raise ValueError(
                f"conversions ({self.conversions}) cannot exceed visitors ({self.visitors})."
            )
        return self


class AnalyticsInput(SpecialistInput):
    periods: list[PeriodInput] = Field(default_factory=list)
    control: ArmInput | None = None
    variant: ArmInput | None = None


def _z_two_proportion_pvalue(n1: int, c1: int, n2: int, c2: int) -> float | None:
    """Two-sided normal-approximation p-value when large-sample assumptions hold.

    Returns None when either arm has zero visitors, counts exceed visitors,
    or expected cell counts under the pooled null are below 5 (where a normal
    approximation z-test produces misleading p-values).
    """
    if n1 <= 0 or n2 <= 0 or c1 < 0 or c2 < 0 or c1 > n1 or c2 > n2:
        return None
    p1 = c1 / n1
    p2 = c2 / n2
    pooled = (c1 + c2) / (n1 + n2)
    if pooled <= 0.0 or pooled >= 1.0:
        return 1.0
    min_expected = min(
        n1 * pooled,
        n1 * (1.0 - pooled),
        n2 * pooled,
        n2 * (1.0 - pooled),
    )
    if min_expected < 5.0:
        return None
    variance = pooled * (1.0 - pooled) * (1.0 / n1 + 1.0 / n2)
    if variance <= 0.0:
        return 1.0
    z_score = abs(p1 - p2) / math.sqrt(variance)
    return round(math.erfc(z_score / math.sqrt(2)), 6)


def _accumulate_pairwise_ratio(
    periods: list[PeriodInput],
    numerator_field: str,
    denominator_field: str,
    metric_name: str,
    precision: int,
    warnings: list[str],
) -> float | None:
    numerator_sum = 0.0
    denominator_sum = 0.0
    complete_periods = 0
    excluded_incomplete = 0

    for period in periods:
        if period.completeness != "complete":
            excluded_incomplete += 1
            continue
        num = getattr(period, numerator_field)
        den = getattr(period, denominator_field)
        if num is None or den is None:
            if num is not None or den is not None:
                excluded_incomplete += 1
            continue
        complete_periods += 1
        numerator_sum += num
        denominator_sum += den

    if excluded_incomplete > 0:
        warnings.append(
            f"Aggregate {metric_name}: excluded {excluded_incomplete} incomplete period(s) "
            f"missing '{numerator_field}' or '{denominator_field}' or marked partial."
        )
    if complete_periods == 0 or denominator_sum <= 0.0:
        return None
    return round(numerator_sum / denominator_sum, precision)


class AnalyticsEvaluatorSpecialist(BaseSpecialist):
    descriptor = SpecialistDescriptor(
        specialist_id=SpecialistId.ANALYTICS_EVALUATOR,
        display_name="Marketing Analytics and Business Intelligence",
        purpose=(
            "Computes KPI/funnel/experiment metrics from provided observations "
            "using pairwise-complete aggregates and explicit data-quality warnings."
        ),
        disciplines=["Marketing Analytics and Business Intelligence", "Experiment Evaluation"],
    )
    task_types = ("metrics_calculation", "experiment_evaluation")
    input_model = AnalyticsInput

    def run(
        self,
        task_type: str,
        parsed_input: SpecialistInput,
        context: CompanyContextRef,
    ) -> SpecialistOutput:
        assert isinstance(parsed_input, AnalyticsInput)
        data = parsed_input
        if task_type == "metrics_calculation":
            require_fields(task_type, periods=data.periods)
        else:
            require_fields(task_type, control=data.control, variant=data.variant)

        warnings: list[str] = []
        rows: list[dict[str, Any]] = []
        for period in data.periods:
            row: dict[str, Any] = {
                "period": period.period,
                "completeness": period.completeness,
            }
            if period.completeness == "partial":
                warnings.append(
                    f"Period {period.period}: marked partial; excluded from aggregate BI ratios."
                )
            if period.sessions is not None and period.conversions is not None:
                if period.sessions > 0:
                    row["conversion_rate"] = round(period.conversions / period.sessions, 4)
                else:
                    row["conversion_rate"] = None
                    warnings.append(
                        f"Period {period.period}: sessions is 0; conversion_rate omitted."
                    )
            if period.spend is not None and period.new_customers is not None:
                if period.new_customers > 0:
                    row["cac"] = round(period.spend / period.new_customers, 2)
                else:
                    row["cac"] = None
                    warnings.append(f"Period {period.period}: new_customers is 0; cac omitted.")
            if period.revenue is not None and period.active_customers is not None:
                if period.active_customers > 0:
                    row["revenue_per_active_customer"] = round(
                        period.revenue / period.active_customers, 2
                    )
                else:
                    row["revenue_per_active_customer"] = None
                    warnings.append(
                        f"Period {period.period}: active_customers is 0; "
                        "revenue_per_active_customer omitted."
                    )
            if period.churned_customers is not None and period.active_customers is not None:
                if period.active_customers > 0:
                    row["churn_rate_proxy"] = round(
                        period.churned_customers / period.active_customers, 4
                    )
                else:
                    row["churn_rate_proxy"] = None
                    warnings.append(
                        f"Period {period.period}: active_customers is 0; churn_rate_proxy omitted."
                    )

            period_churn: float | None = None
            if period.starting_customers is not None and period.starting_customers > 0:
                if period.churned_customers is not None:
                    period_churn = round(period.churned_customers / period.starting_customers, 4)
                    row["churn_rate"] = period_churn
                    row["customer_retention"] = round(1.0 - period_churn, 4)
                elif period.retained_customers is not None:
                    retention = round(period.retained_customers / period.starting_customers, 4)
                    period_churn = round(1.0 - retention, 4)
                    row["customer_retention"] = retention
                    row["churn_rate"] = period_churn

            resolved_arpu = period.revenue_per_customer
            if (
                resolved_arpu is None
                and period.revenue is not None
                and period.active_customers is not None
                and period.active_customers > 0
            ):
                resolved_arpu = period.revenue / period.active_customers

            if (
                period.completeness == "complete"
                and resolved_arpu is not None
                and resolved_arpu > 0
                and period.gross_margin is not None
                and period_churn is not None
                and period_churn > 0
            ):
                row["ltv"] = round((resolved_arpu * period.gross_margin) / period_churn, 2)

            if period.mrr is not None:
                row["mrr"] = round(period.mrr, 2)
                if period.completeness == "complete":
                    row["arr"] = round(period.mrr * 12, 2)
            elif period.arr is not None:
                row["arr"] = round(period.arr, 2)
                if period.completeness == "complete":
                    row["mrr"] = round(period.arr / 12, 2)

            missing = [
                field
                for field in ("sessions", "conversions", "spend", "revenue", "new_customers")
                if getattr(period, field) is None
            ]
            if missing:
                warnings.append(
                    f"Period {period.period}: missing {', '.join(missing)} - metrics omitted."
                )
            rows.append(row)

        aggregate: dict[str, Any] = {}
        if data.periods:
            conv_rate = _accumulate_pairwise_ratio(
                data.periods, "conversions", "sessions", "conversion_rate", 4, warnings
            )
            if conv_rate is not None:
                aggregate["conversion_rate"] = conv_rate

            cac = _accumulate_pairwise_ratio(
                data.periods, "spend", "new_customers", "cac", 2, warnings
            )
            if cac is not None:
                aggregate["cac"] = cac

            rev_per_session = _accumulate_pairwise_ratio(
                data.periods, "revenue", "sessions", "revenue_per_session", 2, warnings
            )
            if rev_per_session is not None:
                aggregate["revenue_per_session"] = rev_per_session

            roas = _accumulate_pairwise_ratio(data.periods, "revenue", "spend", "roas", 4, warnings)
            if roas is not None:
                aggregate["roas"] = roas

            churn_agg = _accumulate_pairwise_ratio(
                data.periods, "churned_customers", "starting_customers", "churn_rate", 4, warnings
            )
            if churn_agg is not None:
                aggregate["churn_rate"] = churn_agg
                aggregate["customer_retention"] = round(1.0 - churn_agg, 4)

            latest_complete = next(
                (p for p in reversed(data.periods) if p.completeness == "complete"), None
            )
            if latest_complete is not None:
                if latest_complete.mrr is not None:
                    aggregate["mrr"] = round(latest_complete.mrr, 2)
                    aggregate["arr"] = round(latest_complete.mrr * 12, 2)
                elif latest_complete.arr is not None:
                    aggregate["arr"] = round(latest_complete.arr, 2)
                    aggregate["mrr"] = round(latest_complete.arr / 12, 2)
        else:
            warnings.append("No periods provided; aggregate metrics omitted.")

        experiment: dict[str, Any] | None = None
        if data.control is not None and data.variant is not None:
            control, variant = data.control, data.variant
            control_rate = (
                round(control.conversions / control.visitors, 4) if control.visitors > 0 else None
            )
            variant_rate = (
                round(variant.conversions / variant.visitors, 4) if variant.visitors > 0 else None
            )
            lift_abs = (
                round(variant_rate - control_rate, 4)
                if control_rate is not None and variant_rate is not None
                else None
            )
            lift_rel = None
            if control_rate is not None and control_rate != 0.0 and variant_rate is not None:
                lift_rel = round((variant_rate - control_rate) / control_rate, 4)
            p_value = _z_two_proportion_pvalue(
                control.visitors, control.conversions, variant.visitors, variant.conversions
            )
            if control.visitors == 0 or variant.visitors == 0:
                warnings.append(
                    "Zero visitors in at least one arm; statistical significance omitted."
                )
            elif p_value is None:
                warnings.append(
                    "Normal-approximation z-test omitted: expected cell count < 5 "
                    "does not support statistical significance claims."
                )
            elif control.visitors < 100 or variant.visitors < 100:
                warnings.append(
                    "Small samples (<100 visitors in an arm): treat the result as directional only."
                )
            experiment = {
                "control_rate": control_rate,
                "variant_rate": variant_rate,
                "absolute_lift": lift_abs,
                "relative_lift": lift_rel,
                "p_value_two_sided": p_value,
                "significance_supported": p_value is not None,
                "significant_at_0_05": (p_value is not None and p_value < 0.05),
                "method": "two-proportion z-test (normal approximation)",
            }

        claims: list[EvidenceClaim] = []
        if data.periods:
            claims.append(
                EvidenceClaim(
                    claim_key="period_and_aggregate_metrics",
                    summary="Per-period and pairwise-complete aggregate KPI ratios",
                    keywords=frozenset(
                        {
                            "analytics",
                            "metric",
                            "metrics",
                            "ga4",
                            "session",
                            "sessions",
                            "conversion",
                            "roas",
                            "cac",
                            "ltv",
                            "mrr",
                            "arr",
                            "churn",
                            "retention",
                            "revenue",
                            "period",
                        }
                    ),
                )
            )
        if experiment is not None:
            claims.append(
                EvidenceClaim(
                    claim_key="experiment_evaluation",
                    summary="A/B experiment conversion rates, lift, and significance",
                    keywords=frozenset(
                        {"experiment", "ab", "variant", "control", "lift", "test", "conversion"}
                    ),
                )
            )

        evidence_selection = select_relevant_evidence(
            input_references=data.evidence_references,
            context_references=context.evidence_references,
            claims=claims,
            used_context=False,
        )
        limitations = list(warnings)
        if evidence_selection.omitted_irrelevant > 0:
            limitations.append(
                f"Omitted {evidence_selection.omitted_irrelevant} unrelated evidence reference(s) "
                "that did not support the computed analytics outputs."
            )

        return SpecialistOutput(
            structured_output={
                "periods": rows,
                "aggregate": aggregate,
                "completeness_policy": COMPLETENESS_POLICY,
                "experiment": experiment,
                "data_quality_warnings": warnings,
                "metric_definitions": {
                    "conversion_rate": "conversions / sessions (complete pairs only in aggregate)",
                    "cac": "spend / new_customers (complete pairs only in aggregate)",
                    "revenue_per_session": "revenue / sessions (complete pairs only in aggregate)",
                    "revenue_per_active_customer": "revenue / active_customers (proxy)",
                    "churn_rate": "churned_customers / starting_customers (complete cohort)",
                    "customer_retention": "1 - churn_rate (complete cohort)",
                    "ltv": (
                        "(revenue_per_customer * gross_margin) / churn_rate "
                        "(when complete >0 inputs provided)"
                    ),
                    "mrr": "monthly recurring revenue (complete observation or arr / 12)",
                    "arr": "mrr * 12 (complete observation)",
                    "churn_rate_proxy": "churned / active_customers (proxy)",
                    "roas": "revenue / spend (complete pairs only in aggregate)",
                },
            },
            evidence_sources=evidence_selection.sources,
            assumptions=[
                COMPLETENESS_POLICY,
                "LTV is computed only when complete observations provide positive ARPU, "
                "explicit gross_margin in (0, 1], and churn_rate > 0.",
            ],
            limitations=limitations
            or ["Metrics cover only provided periods; no seasonality/attribution model."],
            recommendations=[
                "Supply missing period fields before drawing trend conclusions.",
                "Pre-register the primary metric and sample size for experiments.",
            ],
            metrics={
                "period_count": len(data.periods),
                "warning_count": len(warnings),
            },
        )
