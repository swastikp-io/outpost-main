"""Market intelligence and customer psychology specialist.

Deterministic structuring of caller-provided ICP/pain-point/competitor
inputs into segments, matrices, and coverage scores. Anything not present in
the inputs (interviews, evidence, market sizes) is reported missing — never
fabricated.
"""

from pydantic import Field

from outpost_agents.common.base import BaseSpecialist, SpecialistInput, require_fields
from outpost_agents.common.context import CompanyContextRef
from outpost_agents.common.contracts import (
    SpecialistDescriptor,
    SpecialistId,
    SpecialistOutput,
)
from outpost_agents.common.evidence import EvidenceClaim, select_relevant_evidence
from outpost_agents.common.text import clean_list


class MarketIntelligenceInput(SpecialistInput):
    target_industries: list[str] = Field(default_factory=list)
    buyer_roles: list[str] = Field(default_factory=list)
    decision_makers: list[str] = Field(default_factory=list)
    customer_pain_points: list[str] = Field(default_factory=list)
    purchase_triggers: list[str] = Field(default_factory=list)
    company_sizes: list[str] = Field(default_factory=list)
    geographic_markets: list[str] = Field(default_factory=list)
    competitors: list[str] = Field(default_factory=list)
    switching_notes: list[str] = Field(default_factory=list)


class MarketIntelligenceSpecialist(BaseSpecialist):
    descriptor = SpecialistDescriptor(
        specialist_id=SpecialistId.MARKET_INTELLIGENCE,
        display_name="Market Intelligence and Customer Psychology",
        purpose=(
            "Structures ICP segments, pain-point matrices, trigger coverage, "
            "and competitor saturation from provided market inputs."
        ),
        disciplines=["Market Intelligence and Customer Psychology"],
    )
    task_types = ("icp_analysis", "opportunity_report")
    input_model = MarketIntelligenceInput

    def run(
        self,
        task_type: str,
        parsed_input: SpecialistInput,
        context: CompanyContextRef,
    ) -> SpecialistOutput:
        assert isinstance(parsed_input, MarketIntelligenceInput)
        data = parsed_input
        industries = clean_list(data.target_industries) or clean_list(
            context.icp.target_industries if context.icp else []
        )
        roles = clean_list(data.buyer_roles) or clean_list(
            context.icp.buyer_roles if context.icp else []
        )
        pains = clean_list(data.customer_pain_points) or clean_list(
            context.icp.customer_pain_points if context.icp else []
        )
        triggers = clean_list(data.purchase_triggers) or clean_list(
            context.icp.purchase_triggers if context.icp else []
        )
        competitors = clean_list(data.competitors) or clean_list(
            context.marketing.competitors if context.marketing else []
        )
        used_context = bool(
            (context.icp is not None and (industries or roles or pains or triggers))
            or (context.marketing is not None and competitors)
            or context.company_name
        )
        require_fields(task_type, target_industries=industries, buyer_roles=roles)

        limitations: list[str] = []
        if not pains:
            limitations.append("No customer pain points provided; pain-point matrix is empty.")
        if not triggers:
            limitations.append(
                "No purchase triggers provided; trigger coverage cannot be assessed."
            )
        if not competitors:
            limitations.append("No competitors provided; saturation is reported as unknown.")
        limitations.append(
            "No customer interviews or external market evidence were provided; "
            "scores reflect input coverage only, not measured demand."
        )

        # Deterministic coverage score: breadth of declared ICP inputs.
        coverage = (
            min(len(industries), 5)
            + min(len(roles), 5)
            + min(len(pains), 5)
            + min(len(triggers), 5)
        )
        opportunity_score = round(coverage / 20 * 100, 1)

        profiles = [
            {
                "segment": f"{industry} × {role}",
                "industry": industry,
                "buyer_role": role,
                "pain_points_considered": pains,
                "opportunity_score": opportunity_score,
                "basis": "declared ICP breadth (industries/roles/pains/triggers present)",
            }
            for industry in industries
            for role in roles
        ][:25]

        matrix = [
            {
                "pain_point": pain,
                "applies_to_industries": industries,
                "relevant_triggers": triggers,
                "evidence_status": "provided_input_only",
            }
            for pain in pains
        ]

        opportunities: list[str] = []
        if pains and not triggers:
            opportunities.append(
                "Pain points are declared but no purchase triggers are recorded — "
                "capture trigger evidence before prioritizing segments."
            )
        if len(competitors) >= 5:
            opportunities.append(
                f"{len(competitors)} named competitors suggest a crowded field; "
                "differentiation evidence should lead segment selection."
            )
        if data.switching_notes:
            opportunities.append(
                f"{len(data.switching_notes)} switching note(s) provided qualify "
                "incumbent-displacement assumptions."
            )
        if not opportunities:
            opportunities.append(
                "Highest declared breadth is the top-scored segment; validate with "
                "real customer evidence before committing resources."
            )

        claims = [
            EvidenceClaim(
                claim_key="icp_profiles",
                summary="Declared ICP industry and buyer-role segment profiles",
                keywords=frozenset(
                    {"market", "icp", "research", "industry", "buyer", "segment", "interview"}
                ),
                uses_context=used_context,
            )
        ]
        if matrix:
            claims.append(
                EvidenceClaim(
                    claim_key="pain_point_matrix",
                    summary="Customer pain points and purchase triggers",
                    keywords=frozenset({"pain", "trigger", "switching", "research", "interview"}),
                    uses_context=used_context,
                )
            )
        if competitors:
            claims.append(
                EvidenceClaim(
                    claim_key="competitor_saturation",
                    summary="Declared competitor count and saturation baseline",
                    keywords=frozenset({"competitor", "competitors", "market"}),
                    uses_context=used_context,
                )
            )

        evidence_selection = select_relevant_evidence(
            input_references=data.evidence_references,
            context_references=context.evidence_references,
            claims=claims,
            used_context=used_context,
        )
        if evidence_selection.omitted_irrelevant > 0:
            limitations.append(
                f"Omitted {evidence_selection.omitted_irrelevant} unrelated evidence reference(s) "
                "that did not match market/ICP claims."
            )

        return SpecialistOutput(
            structured_output={
                "icp_profiles": profiles,
                "pain_point_matrix": matrix,
                "opportunities": opportunities,
                "competitor_saturation": {
                    "named_competitors": competitors,
                    "competitor_count": len(competitors),
                    "saturation": "unknown_no_data" if not competitors else "named_only",
                },
                "switching_notes_considered": clean_list(data.switching_notes),
                "inputs_summary": {
                    "industries": len(industries),
                    "buyer_roles": len(roles),
                    "pain_points": len(pains),
                    "purchase_triggers": len(triggers),
                },
            },
            evidence_sources=evidence_selection.sources,
            assumptions=[
                "Opportunity score measures breadth of declared ICP inputs, not market size."
            ],
            limitations=limitations,
            recommendations=[
                "Validate top ICP hypotheses with buyer interviews before spending budget.",
                "Record concrete purchase triggers per segment in company memory.",
            ],
            metrics={
                "segment_count": len(profiles),
                "pain_point_count": len(pains),
                "competitor_count": len(competitors),
            },
        )
