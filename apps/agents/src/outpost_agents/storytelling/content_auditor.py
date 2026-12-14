"""Content auditor: claim/voice consistency against provided rules only."""

from pydantic import BaseModel, ConfigDict, Field

from outpost_agents.common.base import BaseSpecialist, SpecialistInput, require_fields
from outpost_agents.common.context import CompanyContextRef
from outpost_agents.common.contracts import (
    SpecialistDescriptor,
    SpecialistId,
    SpecialistOutput,
)
from outpost_agents.common.evidence import EvidenceClaim, select_relevant_evidence
from outpost_agents.common.text import clamp_score, clean_list


class VoiceRuleInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rule: str = Field(min_length=1)
    keywords: list[str] = Field(default_factory=list)


class ContentAuditorInput(SpecialistInput):
    body: str = Field(min_length=1)
    voice_rules: list[VoiceRuleInput] = Field(default_factory=list)
    prohibited_claims: list[str] = Field(default_factory=list)
    required_terms: list[str] = Field(default_factory=list)


class ContentAuditorSpecialist(BaseSpecialist):
    descriptor = SpecialistDescriptor(
        specialist_id=SpecialistId.CONTENT_AUDITOR,
        display_name="Content Auditor",
        purpose="Audits copy against provided voice rules and prohibited claims.",
        disciplines=["Technical Storytelling and Copywriting"],
    )
    task_types = ("content_audit",)
    input_model = ContentAuditorInput

    def run(
        self,
        task_type: str,
        parsed_input: SpecialistInput,
        context: CompanyContextRef,
    ) -> SpecialistOutput:
        assert isinstance(parsed_input, ContentAuditorInput)
        body = parsed_input.body.strip()
        require_fields(task_type, body=body)
        lowered = body.lower()

        violations: list[dict[str, object]] = []
        for claim in clean_list(parsed_input.prohibited_claims):
            if claim.lower() in lowered:
                violations.append({"type": "prohibited_claim", "detail": claim})

        missing_terms = [
            term for term in clean_list(parsed_input.required_terms) if term.lower() not in lowered
        ]
        for term in missing_terms:
            violations.append({"type": "missing_required_term", "detail": term})

        voice_checks: list[dict[str, object]] = []
        for rule in parsed_input.voice_rules:
            hits = [kw for kw in clean_list(rule.keywords) if kw.lower() in lowered]
            voice_checks.append(
                {
                    "rule": rule.rule,
                    "matched_keywords": hits,
                    "status": "supported" if hits or not rule.keywords else "no_evidence_in_text",
                }
            )

        competitors = clean_list(context.marketing.competitors if context.marketing else [])
        competitor_mentions = [name for name in competitors if name.lower() in lowered]
        used_context = bool(competitors)

        score = clamp_score(100 - 20 * len(violations))
        recommendations: list[str] = []
        if violations:
            recommendations.append("Remove or substantiate every flagged claim before approval.")
        if missing_terms:
            recommendations.append(
                "Add the missing required terms naturally or drop them from the brief."
            )
        if not recommendations:
            recommendations.append(
                "Copy passes the provided rules; still needs human approval before use."
            )

        claims = [
            EvidenceClaim(
                claim_key="content_audit",
                summary="Prohibited claims, required terms, and voice rule keyword audit",
                keywords=frozenset(
                    {"audit", "voice", "claim", "compliance", "copy", "brand", "competitor"}
                ),
                uses_context=used_context,
            )
        ]
        evidence_selection = select_relevant_evidence(
            input_references=parsed_input.evidence_references,
            context_references=context.evidence_references,
            claims=claims,
            used_context=used_context,
        )
        limitations = ["Cannot verify truth - only lexical presence vs provided lists."]
        if evidence_selection.omitted_irrelevant > 0:
            limitations.append(
                f"Omitted {evidence_selection.omitted_irrelevant} unrelated evidence reference(s) "
                "that did not match brand/copy audit criteria."
            )

        return SpecialistOutput(
            structured_output={
                "score": score,
                "violations": violations,
                "voice_rule_checks": voice_checks,
                "competitor_mentions": competitor_mentions,
                "missing_required_terms": missing_terms,
            },
            evidence_sources=evidence_selection.sources,
            assumptions=["Checks are lexical vs provided rules; tone needs human review."],
            limitations=limitations,
            recommendations=recommendations,
            metrics={"violation_count": len(violations), "score": score},
        )
