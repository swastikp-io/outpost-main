# ADR 0011: Deterministic Personalized Suggestions with Dedupe and Supersession

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

Phase 10 requires personalized marketing suggestions driven by each
company's actual records — explicitly not a static generic list, and not
an LLM-dependent generator. Suggestions must not repeat dismissed advice,
must refresh when contextmeaningfully changes, and must never leak one
company's data into another's prompts.

## Decision

1. **Pure rule engine.** `generateSuggestions` maps structured context
   (profile/product/ICP/marketing, memory types+statuses, approved
   content counts, workflow states) to ranked suggestions. Every prompt
   embeds only facts from that company's records; no internal IDs,
   credentials, or cross-company data can appear by construction.
2. **Signature-gated refresh.** A SHA-256 `context_signature` over the
   relevant snapshot decides regeneration: unchanged signature returns
   the existing active set; changed signature supersedes it wholesale.
3. **Permanent dedupe memory.** Each suggestion carries a
   `dedupe_key` (rule + key facts hash). Keys seen in any status
   (dismissed/completed/superseded history aside) are never regenerated;
   a partial unique index enforces one active row per key per company.
4. **Transparent lifecycle.** Dismiss/complete are explicit member+
   actions with timestamps; superseded generations stay auditable.

## Consequences

- Suggestions are reproducible and testable with computed expectations;
  two companies with different contexts provably get different prompts.
- Advice quality is bounded by recorded context — gaps become the
  suggestions themselves ("define X"), which is the intended behavior.
- Claude can layer richer free-form suggestions via MCP
  (`get_company_suggestions` grounds them) without the deterministic
  baseline depending on any model provider.
