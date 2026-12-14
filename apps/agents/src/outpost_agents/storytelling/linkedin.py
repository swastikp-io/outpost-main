"""LinkedIn format specialist: deterministic structure scoring (no rewriting)."""

import re

from pydantic import Field

from outpost_agents.common.base import BaseSpecialist, SpecialistInput, require_fields
from outpost_agents.common.context import CompanyContextRef
from outpost_agents.common.contracts import (
    SpecialistDescriptor,
    SpecialistId,
    SpecialistOutput,
)
from outpost_agents.common.evidence import EvidenceClaim, select_relevant_evidence
from outpost_agents.common.text import clamp_score, clean_list, sentence_count, word_count

CTA_HINTS = (
    "learn more",
    "see how",
    "try",
    "join",
    "book",
    "register",
    "download",
    "comment below",
)


def _normalize_hashtag(tag: str) -> str:
    cleaned = tag.strip()
    if not cleaned:
        return ""
    return cleaned if cleaned.startswith("#") else f"#{cleaned}"


class LinkedInInput(SpecialistInput):
    body: str = Field(min_length=1)
    hashtags: list[str] = Field(default_factory=list)


class LinkedInSpecialist(BaseSpecialist):
    descriptor = SpecialistDescriptor(
        specialist_id=SpecialistId.LINKEDIN_SPECIALIST,
        display_name="LinkedIn Specialist",
        purpose="Scores LinkedIn post structure, hook, readability, and format fit.",
        disciplines=["Technical Storytelling and Copywriting"],
    )
    task_types = ("linkedin_post_review",)
    input_model = LinkedInInput

    def run(
        self,
        task_type: str,
        parsed_input: SpecialistInput,
        context: CompanyContextRef,
    ) -> SpecialistOutput:
        assert isinstance(parsed_input, LinkedInInput)
        body = parsed_input.body.strip()
        require_fields(task_type, body=body)
        lines = [line for line in body.split("\n") if line.strip()]
        first_line = lines[0] if lines else ""
        inline_hashtags = re.findall(r"#\w+", body)
        supplied_hashtags = [
            normalized
            for item in clean_list(parsed_input.hashtags)
            if (normalized := _normalize_hashtag(item))
        ]
        hashtags = clean_list([*inline_hashtags, *supplied_hashtags])
        issues: list[str] = []
        recommendations: list[str] = []

        score = 100.0
        words = word_count(body)
        if words > 300:
            score -= 15
            issues.append(f"Long for LinkedIn feed scanning: {words} words (guideline <=300).")
        if len(first_line) > 120:
            score -= 20
            issues.append("Hook line exceeds 120 characters; the first 1-2 lines carry the post.")
        if not (first_line.rstrip().endswith("?") or re.search(r"\d", first_line)):
            score -= 10
            issues.append("Hook has no question or concrete number to stop the scroll.")
        if len(lines) < 3:
            score -= 10
            issues.append("Very short post: add line breaks/context for LinkedIn's format.")
        if len(hashtags) > 5:
            score -= 10
            issues.append(f"{len(hashtags)} hashtags; keep <=5 or move to the end.")
        lowered = body.lower()
        if not any(hint in lowered for hint in CTA_HINTS):
            score -= 10
            issues.append("No recognizable call-to-action phrase found.")
            recommendations.append("End with a single explicit CTA (e.g. 'See how it works ->').")
        avg_sentence = round(words / sentence_count(body), 1) if body else 0.0
        if avg_sentence > 25:
            score -= 10
            issues.append(
                f"Long average sentences ({avg_sentence} words); shorten for readability."
            )

        claims = [
            EvidenceClaim(
                claim_key="linkedin_post_review",
                summary="Deterministic LinkedIn structure, hook, hashtag, and readability rubric",
                keywords=frozenset({"linkedin", "post", "social", "cta", "hashtag", "copy"}),
            )
        ]
        evidence_selection = select_relevant_evidence(
            input_references=parsed_input.evidence_references,
            context_references=context.evidence_references,
            claims=claims,
            used_context=False,
        )
        limitations = ["Does not evaluate truthfulness, brand claims, or expected reach."]
        if evidence_selection.omitted_irrelevant > 0:
            limitations.append(
                f"Omitted {evidence_selection.omitted_irrelevant} unrelated evidence reference(s) "
                "that did not match the LinkedIn post rubric."
            )

        return SpecialistOutput(
            structured_output={
                "score": clamp_score(score),
                "word_count": words,
                "character_count": len(body),
                "line_count": len(lines),
                "hook": first_line,
                "hashtag_count": len(hashtags),
                "hashtags": hashtags,
                "average_sentence_words": avg_sentence,
                "issues": issues,
            },
            evidence_sources=evidence_selection.sources,
            assumptions=[
                "Scoring is a deterministic format rubric, not audience-performance data."
            ],
            limitations=limitations,
            recommendations=recommendations
            or ["Structure is sound; Claude can draft the final copy within these constraints."],
            metrics={"word_count": words, "score": clamp_score(score)},
        )
