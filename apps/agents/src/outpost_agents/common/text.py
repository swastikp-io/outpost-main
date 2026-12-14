"""Small deterministic text helpers shared by specialists."""

import re

STOP_WORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "by",
        "for",
        "from",
        "has",
        "in",
        "into",
        "is",
        "it",
        "its",
        "of",
        "on",
        "or",
        "our",
        "that",
        "the",
        "their",
        "they",
        "this",
        "to",
        "with",
        "you",
        "your",
    }
)


def tokenize(text: str) -> set[str]:
    """Lowercase alphanumeric tokens minus stop words."""
    return {
        token
        for token in re.findall(r"[a-z0-9]+", text.lower())
        if len(token) > 2 and token not in STOP_WORDS
    }


def token_overlap_ratio(a: str, b: str) -> float:
    """Jaccard similarity of token sets; 0.0 when either side is empty."""
    left = tokenize(a)
    right = tokenize(b)
    union = left | right
    if not union:
        return 0.0
    return round(len(left & right) / len(union), 4)


def word_count(text: str) -> int:
    return len([word for word in re.findall(r"\S+", text) if word.strip()])


def sentence_count(text: str) -> int:
    return max(1, len([part for part in re.split(r"[.!?]+", text) if part.strip()]))


def clean_list(values: list[str]) -> list[str]:
    """Trim, drop empties, de-duplicate case-insensitively, preserve order."""
    seen: set[str] = set()
    out: list[str] = []
    for value in values:
        cleaned = " ".join(value.split()).strip()
        if not cleaned:
            continue
        key = cleaned.lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(cleaned)
    return out


def clamp_score(value: float, low: float = 0.0, high: float = 100.0) -> float:
    return round(max(low, min(high, value)), 2)
