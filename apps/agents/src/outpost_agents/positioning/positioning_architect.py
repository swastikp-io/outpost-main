"""Positioning and differentiation specialist.

Builds competitive matrices and messaging hierarchies from provided
positioning/differentiator inputs. Positioning statements are emitted as
*labeled hypotheses* assembled deterministically from provided facts.
"""

from pydantic import BaseModel, ConfigDict, Field

from outpost_agents.common.base import BaseSpecialist, SpecialistInput, require_fields
from outpost_agents.common.context import CompanyContextRef
from outpost_agents.common.contracts import (
    SpecialistDescriptor,
    SpecialistId,
    SpecialistOutput,
)
from outpost_agents.common.evidence import EvidenceClaim, select_relevant_evidence
from outpost_agents.common.text import clean_list, token_overlap_ratio, tokenize


class CompetitorInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1)
    positioning: str = ""
    differentiators: list[str] = Field(default_factory=list)


class PositioningInput(SpecialistInput):
    positioning: str = ""
    differentiators: list[str] = Field(default_factory=list)
    customer_benefits: list[str] = Field(default_factory=list)
    target_audience: str = ""
    category: str = ""
    competitors: list[CompetitorInput] = Field(default_factory=list)


class PositioningArchitectSpecialist(BaseSpecialist):
    descriptor = SpecialistDescriptor(
        specialist_id=SpecialistId.POSITIONING_ARCHITECT,
        display_name="Positioning and Differentiation",
        purpose=(
            "Compares competitor positioning, identifies differentiation "
            "hypotheses from provided differentiators, and structures messaging."
        ),
        disciplines=["Positioning and Differentiation"],
    )
    task_types = ("positioning_analysis", "competitive_matrix")
    input_model = PositioningInput

    def run(
        self,
        task_type: str,
        parsed_input: SpecialistInput,
        context: CompanyContextRef,
    ) -> SpecialistOutput:
        assert isinstance(parsed_input, PositioningInput)
        data = parsed_input
        explicit_positioning = data.positioning.strip()
        positioning = explicit_positioning or (
            context.marketing.positioning
            if context.marketing and context.marketing.positioning
            else ""
        )
        explicit_benefits = clean_list(data.customer_benefits)
        benefits = explicit_benefits or clean_list(
            context.product.customer_benefits if context.product else []
        )
        explicit_diffs = clean_list(data.differentiators)
        differentiators = explicit_diffs or clean_list(
            [context.product.differentiation]
            if context.product and context.product.differentiation
            else []
        )
        competitors = data.competitors or [
            CompetitorInput(name=name)
            for name in clean_list(context.marketing.competitors if context.marketing else [])
        ]
        used_context = bool(
            (not explicit_positioning and positioning)
            or (not explicit_benefits and benefits)
            or (not explicit_diffs and differentiators)
            or (not data.competitors and competitors)
            or (not data.target_audience.strip() and context.icp and context.icp.buyer_roles)
            or (not data.category.strip() and context.industry)
        )
        require_fields(task_type, positioning=positioning)

        our_tokens = tokenize(positioning)
        matrix: list[dict[str, object]] = []
        claimed_terms: set[str] = set()
        for competitor in competitors:
            competitor_diff_list = clean_list(competitor.differentiators)
            competitor_text = " ".join([competitor.positioning, *competitor_diff_list]).strip()
            competitor_tokens = tokenize(competitor_text)
            claimed_terms |= competitor_tokens
            matrix.append(
                {
                    "competitor": competitor.name,
                    "positioning": competitor.positioning or None,
                    "term_overlap_with_us": token_overlap_ratio(positioning, competitor_text),
                    "their_differentiators": competitor_diff_list,
                    "shared_terms": sorted(our_tokens & competitor_tokens),
                }
            )

        hypotheses = [
            {
                "differentiator": differentiator,
                "basis": (
                    "terms appear in no competitor positioning or differentiators provided"
                    if not (tokenize(differentiator) & claimed_terms)
                    else "terms overlap competitor claims — needs sharper proof"
                ),
                "status": "hypothesis_requires_validation",
            }
            for differentiator in differentiators
        ]

        audience = data.target_audience.strip() or (
            ", ".join(context.icp.buyer_roles) if context.icp else ""
        )
        category = data.category.strip() or (context.industry or "")
        primary_benefit = benefits[0] if benefits else ""
        statement: str | None = None
        if primary_benefit:
            statement = (
                f"For {audience or 'our target customers'} who need {primary_benefit}, "
                f"we are the {category or 'option'} built around "
                f"{differentiators[0] if differentiators else 'their stated priorities'}."
            )

        hierarchy = {
            "positioning": positioning,
            "primary_benefit": primary_benefit or None,
            "supporting_benefits": benefits[1:],
            "proof_differentiators": differentiators,
            "audience": audience or None,
            "category": category or None,
        }

        claims = [
            EvidenceClaim(
                claim_key="messaging_hierarchy",
                summary="Positioning statement hypothesis and messaging hierarchy",
                keywords=frozenset({"positioning", "messaging", "hierarchy", "benefit", "value"}),
                uses_context=used_context,
            )
        ]
        if matrix:
            claims.append(
                EvidenceClaim(
                    claim_key="competitive_matrix",
                    summary="Competitor positioning and differentiator overlap matrix",
                    keywords=frozenset(
                        {"competitor", "competitors", "differentiation", "positioning"}
                    ),
                    uses_context=used_context,
                )
            )

        evidence_selection = select_relevant_evidence(
            input_references=data.evidence_references,
            context_references=context.evidence_references,
            claims=claims,
            used_context=used_context,
        )

        limitations = [
            "Differentiation hypotheses are derived from text overlap only; "
            "they require market/customer validation."
        ]
        if not competitors:
            limitations.append("No competitors provided; matrix covers only our positioning.")
        if not differentiators:
            limitations.append("No differentiators provided; hypotheses list is empty.")
        if evidence_selection.omitted_irrelevant > 0:
            limitations.append(
                f"Omitted {evidence_selection.omitted_irrelevant} unrelated evidence reference(s) "
                "that did not match positioning/competitive claims."
            )

        return SpecialistOutput(
            structured_output={
                "positioning_statement_hypothesis": statement,
                "competitive_matrix": matrix,
                "differentiation_hypotheses": hypotheses,
                "messaging_hierarchy": hierarchy,
            },
            evidence_sources=evidence_selection.sources,
            assumptions=["Term overlap is a lexical proxy, not perception research."],
            limitations=limitations,
            recommendations=[
                "Test the positioning hypothesis in sales calls and landing-page experiments.",
                "Back every claimed differentiator with concrete proof or metrics.",
            ],
            metrics={
                "competitor_count": len(matrix),
                "hypothesis_count": len(hypotheses),
            },
        )
