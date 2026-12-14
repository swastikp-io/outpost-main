"""X specialist: character budgets, thread segmentation, hook checks."""

import re
from typing import Literal

from pydantic import Field

from outpost_agents.common.base import BaseSpecialist, SpecialistInput, require_fields
from outpost_agents.common.context import CompanyContextRef
from outpost_agents.common.contracts import (
    SpecialistDescriptor,
    SpecialistId,
    SpecialistOutput,
)
from outpost_agents.common.evidence import EvidenceClaim, select_relevant_evidence
from outpost_agents.common.text import clamp_score

X_POST_LIMIT = 280


class XInput(SpecialistInput):
    body: str = Field(min_length=1)
    content_type: Literal["post", "thread"] = "post"
    thread_posts: list[str] = Field(default_factory=list)


class XSpecialist(BaseSpecialist):
    descriptor = SpecialistDescriptor(
        specialist_id=SpecialistId.X_SPECIALIST,
        display_name="X Specialist",
        purpose="Validates X character budgets, thread segmentation, and hook density.",
        disciplines=["Technical Storytelling and Copywriting"],
    )
    task_types = ("x_post_review",)
    input_model = XInput

    def run(
        self,
        task_type: str,
        parsed_input: SpecialistInput,
        context: CompanyContextRef,
    ) -> SpecialistOutput:
        assert isinstance(parsed_input, XInput)
        body = parsed_input.body.strip()
        require_fields(task_type, body=body)
        posts = [p.strip() for p in parsed_input.thread_posts if p.strip()] or [body]
        is_thread = parsed_input.content_type == "thread" or len(posts) > 1
        issues: list[str] = []
        recommendations: list[str] = []
        score = 100.0

        over_limit = [i + 1 for i, post in enumerate(posts) if len(post) > X_POST_LIMIT]
        if over_limit:
            score -= 25
            issues.append(
                f"Post(s) {', '.join(str(i) for i in over_limit)} exceed {X_POST_LIMIT} characters."
            )
        if not is_thread and len(body) > X_POST_LIMIT:
            recommendations.append("Split into a thread or trim to a single post.")
        if is_thread and len(posts) < 2:
            score -= 10
            issues.append("Marked as thread but only one post supplied.")
        first = posts[0] if posts else ""
        if len(first) > 120:
            score -= 15
            issues.append("Opening post is long; front-load the hook.")
        hashtags = re.findall(r"#\w+", body)
        if len(hashtags) > 3:
            score -= 10
            issues.append(f"{len(hashtags)} hashtags; X performs best with <=3.")
        links = len(re.findall(r"https?://", body))
        if links > 2:
            score -= 10
            issues.append(f"{links} links in one post/thread body; keep <=2.")

        claims = [
            EvidenceClaim(
                claim_key="x_post_review",
                summary="Deterministic X character budget, thread segmentation, and density rubric",
                keywords=frozenset({"x", "twitter", "tweet", "thread", "post", "social"}),
            )
        ]
        evidence_selection = select_relevant_evidence(
            input_references=parsed_input.evidence_references,
            context_references=context.evidence_references,
            claims=claims,
            used_context=False,
        )
        limitations = ["Does not estimate reach or engagement."]
        if evidence_selection.omitted_irrelevant > 0:
            limitations.append(
                f"Omitted {evidence_selection.omitted_irrelevant} unrelated evidence reference(s) "
                "that did not match the X format review."
            )

        return SpecialistOutput(
            structured_output={
                "score": clamp_score(score),
                "is_thread": is_thread,
                "post_count": len(posts),
                "character_per_post": [len(post) for post in posts],
                "total_characters": sum(len(post) for post in posts),
                "hashtag_count": len(hashtags),
                "link_count": links,
                "issues": issues,
            },
            evidence_sources=evidence_selection.sources,
            assumptions=["Budgets use the 280-char limit; thread posts checked individually."],
            limitations=limitations,
            recommendations=recommendations
            or ["Within budget; Claude can finalize copy inside these constraints."],
            metrics={"post_count": len(posts), "score": clamp_score(score)},
        )
