"""Evidence integrity and claim-relevance filtering helpers.

Specialists may only cite evidence references the caller actually provided
(in ``structured_input.evidence_references`` or
``company_context_reference.evidence_references``). Rather than attaching
every available reference blindly, ``select_relevant_evidence`` binds each
kept citation to the specific output claims it supports and excludes
references that belong to unrelated domains or unused context.
"""

import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from outpost_agents.common.contracts import EvidenceSource


@dataclass(frozen=True)
class EvidenceClaim:
    """One output claim/section produced during a specialist execution."""

    claim_key: str
    summary: str
    keywords: frozenset[str] = frozenset()
    uses_context: bool = False


@dataclass(frozen=True)
class EvidenceSelection:
    """Selected relevant citations paired with count of excluded irrelevant refs."""

    sources: list[EvidenceSource]
    omitted_irrelevant: int = 0


_DOMAIN_PREFIXES: dict[str, frozenset[str]] = {
    "analytics": frozenset(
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
        }
    ),
    "experiment": frozenset({"experiment", "ab", "variant", "control", "lift", "hypothesis"}),
    "sales": frozenset({"sales", "funnel", "pipeline", "deal", "deals", "crm", "lead", "leads"}),
    "community": frozenset({"community", "ecosystem", "partner", "partners", "member", "members"}),
    "linkedin": frozenset({"linkedin", "social", "post", "cta", "hashtag"}),
    "x": frozenset({"x", "twitter", "tweet", "thread"}),
    "content": frozenset({"audit", "voice", "claim", "compliance", "copy", "brand"}),
    "positioning": frozenset({"positioning", "competitor", "competitors", "differentiation"}),
    "research": frozenset({"market", "icp", "interview", "pain", "trigger", "research"}),
    "gtm": frozenset({"gtm", "channel", "channels", "launch", "milestone", "budget", "reach"}),
    "growth": frozenset({"growth", "ice", "rice", "prioritization", "experiment"}),
    "ai": frozenset({"ai", "glossary", "feature", "capability", "rag", "llm", "technical"}),
    "unrelated": frozenset({"payroll", "hr", "invoice", "legal", "lease", "tax", "compliance"}),
}

_ALL_DOMAIN_TOKENS: frozenset[str] = frozenset().union(*_DOMAIN_PREFIXES.values())


def _evidence_tokens(text: str) -> set[str]:
    return {tok for tok in re.findall(r"[a-z0-9]+", text.lower()) if len(tok) >= 2}


def _explicit_domain_tag(reference: str) -> str | None:
    if ":" not in reference:
        return None
    prefix = reference.split(":", 1)[0].strip().lower()
    return prefix or None


def collect_allowed_references(
    structured_input: dict[str, Any],
    context_references: list[str],
) -> set[str]:
    allowed = {ref.strip() for ref in context_references if ref.strip()}
    raw = structured_input.get("evidence_references")
    if isinstance(raw, list):
        for item in raw:
            if isinstance(item, str) and item.strip():
                allowed.add(item.strip())
    return allowed


def filter_evidence(
    cited: list[EvidenceSource],
    allowed: set[str],
) -> tuple[list[EvidenceSource], int]:
    """Keep only citations present in the allow-list; count the rest."""
    kept = [source for source in cited if source.reference in allowed]
    return kept, len(cited) - len(kept)


def select_relevant_evidence(
    *,
    input_references: Sequence[str],
    context_references: Sequence[str],
    claims: Sequence[EvidenceClaim],
    used_context: bool,
) -> EvidenceSelection:
    """Bind provided evidence references only to specific claims they actually support."""
    if not claims:
        total_supplied = len(
            {r.strip() for r in [*input_references, *context_references] if r.strip()}
        )
        return EvidenceSelection(sources=[], omitted_irrelevant=total_supplied)

    input_set = {r.strip() for r in input_references if r.strip()}
    context_set = {r.strip() for r in context_references if r.strip()}
    all_claim_tokens: set[str] = set()
    claim_token_map: list[tuple[EvidenceClaim, set[str]]] = []
    for claim in claims:
        tokens = (
            set(claim.keywords)
            | _evidence_tokens(claim.claim_key)
            | _evidence_tokens(claim.summary)
        )
        all_claim_tokens |= tokens
        claim_token_map.append((claim, tokens))

    foreign_tokens = _ALL_DOMAIN_TOKENS - all_claim_tokens

    sources: list[EvidenceSource] = []
    omitted_irrelevant = 0
    for reference in sorted(input_set | context_set):
        in_input = reference in input_set
        in_context = reference in context_set

        if not in_input and in_context and not used_context:
            omitted_irrelevant += 1
            continue

        ref_tokens = _evidence_tokens(reference)
        domain_tag = _explicit_domain_tag(reference)

        matched = [
            claim
            for claim, c_tokens in claim_token_map
            if (in_input or (in_context and used_context)) and bool(ref_tokens & c_tokens)
        ]
        if matched:
            claim_keys = [c.claim_key for c in matched]
            sources.append(
                EvidenceSource(
                    reference=reference,
                    source_type="provided_input" if in_input else "company_context",
                    note=f"Supports {', '.join(claim_keys)}: {matched[0].summary}",
                    supported_claims=claim_keys,
                )
            )
            continue

        # Explicit prefix matching no claim domain (e.g. "hr:..." on analytics) is irrelevant.
        if domain_tag is not None and domain_tag not in all_claim_tokens:
            omitted_irrelevant += 1
            continue

        # Reference carries recognized foreign-domain keywords unrelated to this execution.
        if ref_tokens & foreign_tokens:
            omitted_irrelevant += 1
            continue

        # Generic opaque caller reference supplied explicitly for this task or used context.
        if in_input:
            primary = claims[0]
            sources.append(
                EvidenceSource(
                    reference=reference,
                    source_type="provided_input",
                    note=f"Supports {primary.claim_key}: {primary.summary}",
                    supported_claims=[primary.claim_key],
                )
            )
        elif in_context and used_context:
            context_claims = [c for c in claims if c.uses_context] or [claims[0]]
            claim_keys = [c.claim_key for c in context_claims]
            sources.append(
                EvidenceSource(
                    reference=reference,
                    source_type="company_context",
                    note=f"Supports {', '.join(claim_keys)} via context reference.",
                    supported_claims=claim_keys,
                )
            )
        else:
            omitted_irrelevant += 1

    return EvidenceSelection(sources=sources, omitted_irrelevant=omitted_irrelevant)
