"""Technical storytelling and embedded AI product literacy specialist.

Translates caller-provided technical features into benefit structures
and maps AI product capabilities/terminology using strictly caller-provided
definitions. Final natural-language copy remains Claude's responsibility.
"""

from pydantic import BaseModel, ConfigDict, Field

from outpost_agents.ai_literacy.capabilities import capability_matrix, terminology_coverage
from outpost_agents.common.base import BaseSpecialist, SpecialistInput, require_fields
from outpost_agents.common.context import CompanyContextRef
from outpost_agents.common.contracts import (
    SpecialistDescriptor,
    SpecialistId,
    SpecialistOutput,
)
from outpost_agents.common.evidence import EvidenceClaim, select_relevant_evidence
from outpost_agents.common.text import clean_list


class FeatureInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1)
    description: str = ""
    buyer_outcome: str = ""
    technical_mechanism: str = ""


class TechnicalTranslatorInput(SpecialistInput):
    features: list[FeatureInput] = Field(default_factory=list)
    core_features: list[str] = Field(default_factory=list)
    customer_benefits: list[str] = Field(default_factory=list)
    glossary: dict[str, str] = Field(default_factory=dict)
    target_audience_role: str = ""


class TechnicalTranslatorSpecialist(BaseSpecialist):
    descriptor = SpecialistDescriptor(
        specialist_id=SpecialistId.TECHNICAL_TRANSLATOR,
        display_name="Technical Storytelling and AI Literacy",
        purpose=(
            "Translates provided technical features into benefit structures "
            "and embeds AI product capability/terminology mapping."
        ),
        disciplines=[
            "Technical Storytelling and Copywriting",
            "AI Product and Technical Literacy",
        ],
        supporting_modules=["outpost_agents.ai_literacy.capabilities"],
    )
    task_types = ("feature_translation", "ai_capability_mapping")
    input_model = TechnicalTranslatorInput

    def run(
        self,
        task_type: str,
        parsed_input: SpecialistInput,
        context: CompanyContextRef,
    ) -> SpecialistOutput:
        assert isinstance(parsed_input, TechnicalTranslatorInput)
        data = parsed_input

        features_raw: list[dict[str, object]] = [f.model_dump() for f in data.features]
        used_context = False
        if not features_raw:
            explicit_core = clean_list(data.core_features)
            context_core = clean_list(context.product.core_features if context.product else [])
            core = explicit_core or context_core

            explicit_benefits = clean_list(data.customer_benefits)
            context_benefits = clean_list(
                context.product.customer_benefits if context.product else []
            )
            benefits = explicit_benefits or context_benefits
            used_context = bool(
                (not explicit_core and context_core) or (not explicit_benefits and context_benefits)
            )
            features_raw = [
                {
                    "name": name,
                    "description": "",
                    "buyer_outcome": benefits[index] if index < len(benefits) else "",
                    "technical_mechanism": "",
                }
                for index, name in enumerate(core)
            ]
        require_fields(task_type, features=features_raw)

        matrix = capability_matrix(features_raw)
        coverage = terminology_coverage(
            [
                " ".join(
                    [
                        str(row.get("capability", "")),
                        str(row.get("description", "")),
                        str(row.get("technical_mechanism", "")),
                    ]
                ).strip()
                for row in matrix
            ],
            data.glossary,
        )

        explanations: list[dict[str, object]] = []
        missing_mechanism_count = 0
        for row in matrix:
            if not row["technical_mechanism"]:
                missing_mechanism_count += 1
            explanations.append(
                {
                    "feature": row["capability"],
                    "structure": {
                        "problem": row["description"] or None,
                        "mechanism": row["technical_mechanism"] or None,
                        "outcome": row["buyer_outcome"] or None,
                    },
                    "missing_parts": [
                        key
                        for key, value in (
                            ("problem", row["description"]),
                            ("mechanism", row["technical_mechanism"]),
                            ("outcome", row["buyer_outcome"]),
                        )
                        if not value
                    ],
                }
            )

        raw_unexplained = coverage.get("unexplained_terms")
        unexplained_terms = (
            [str(term) for term in raw_unexplained] if isinstance(raw_unexplained, list) else []
        )
        limitations = [
            "Explanation structures reorganize provided text only; mechanisms "
            "and outcomes not present in inputs are marked missing, not invented."
        ]
        if unexplained_terms:
            limitations.append(
                "Terminology appears in product text without a provided definition: "
                + ", ".join(unexplained_terms)
                + "."
            )
        if task_type == "ai_capability_mapping" and missing_mechanism_count > 0:
            limitations.append(
                f"{missing_mechanism_count} capability row(s) omit technical_mechanism; "
                "AI implementation details must be supplied rather than inferred."
            )

        claims = [
            EvidenceClaim(
                claim_key="feature_benefit_map",
                summary="Normalized product feature-to-outcome capability map",
                keywords=frozenset({"feature", "features", "capability", "product", "technical"}),
                uses_context=used_context,
            ),
            EvidenceClaim(
                claim_key="terminology_coverage",
                summary="Glossary coverage and unexplained technical acronym audit",
                keywords=frozenset({"ai", "glossary", "rag", "llm", "terminology", "technical"}),
            ),
        ]
        evidence_selection = select_relevant_evidence(
            input_references=data.evidence_references,
            context_references=context.evidence_references,
            claims=claims,
            used_context=used_context,
        )
        if evidence_selection.omitted_irrelevant > 0:
            limitations.append(
                f"Omitted {evidence_selection.omitted_irrelevant} unrelated evidence reference(s) "
                "that did not match technical storytelling or capability claims."
            )

        structured_output: dict[str, object] = {
            "task_focus": task_type,
            "feature_benefit_map": matrix,
            "terminology_coverage": coverage,
            "explanation_structures": explanations,
            "messaging_brief": {
                "audience_role": data.target_audience_role or None,
                "features_to_lead_with": [row["capability"] for row in matrix],
                "note": "Claude generates final copy from these structures.",
            },
        }
        recommendations = (
            [
                "Supply technical_mechanism and glossary definitions from engineering docs.",
                "Resolve every unexplained acronym before publishing AI capability claims.",
            ]
            if task_type == "ai_capability_mapping"
            else [
                "Supply definitions for unexplained terms before publishing copy.",
                "Fill missing problem/mechanism/outcome fields from product docs, not guesses.",
            ]
        )

        return SpecialistOutput(
            structured_output=structured_output,
            evidence_sources=evidence_selection.sources,
            assumptions=[
                "Buyer outcomes and mechanisms are taken as-is; unprovided ones stay empty."
            ],
            limitations=limitations,
            recommendations=recommendations,
            metrics={
                "feature_count": len(matrix),
                "unexplained_term_count": len(unexplained_terms),
                "missing_mechanism_count": missing_mechanism_count,
            },
        )
