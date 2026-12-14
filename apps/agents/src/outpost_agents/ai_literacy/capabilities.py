"""AI product capability mapping grounded only in caller-provided terms.

Terminology explanations come exclusively from definitions the caller
supplied; terms that appear in product text without a supplied definition
are reported as unexplained rather than glossed over with invented
definitions. No product architecture is inferred.
"""

from outpost_agents.common.text import clean_list


def capability_matrix(
    features: list[dict[str, object]],
) -> list[dict[str, object]]:
    """Normalize caller-provided features into capability rows."""
    rows: list[dict[str, object]] = []
    for feature in features:
        name = str(feature.get("name", "")).strip()
        if not name:
            continue
        rows.append(
            {
                "capability": name,
                "description": str(feature.get("description", "")).strip(),
                "buyer_outcome": str(feature.get("buyer_outcome", "")).strip(),
                "technical_mechanism": str(feature.get("technical_mechanism", "")).strip(),
            }
        )
    return rows


def terminology_coverage(
    texts: list[str],
    glossary: dict[str, str],
) -> dict[str, object]:
    """Which glossary terms appear in texts, and which used terms lack definitions."""
    used: set[str] = set()
    for text in texts:
        lowered = text.lower()
        for term in glossary:
            if term.lower() in lowered:
                used.add(term)
    explained = [{"term": term, "definition": glossary[term]} for term in sorted(used)]
    known = set(glossary)
    # Terms in ALL-CAPS-ish product shorthand (e.g. "RAG", "LLM") without definitions.
    import re

    unexplained = sorted(
        {
            token
            for text in texts
            for token in re.findall(r"[A-Za-z]{2,}", text)
            if token.isupper()
            and token not in known
            and token.lower() not in {k.lower() for k in known}
        }
    )
    return {
        "explained_terms": explained,
        "unexplained_terms": clean_list(unexplained),
        "unused_glossary_terms": sorted(known - used),
    }
