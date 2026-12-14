# ADR 0009: Deterministic Python Specialists Behind a Common Contract

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

Phase 8 needs nine marketing specialist capabilities in Python. Claude
Desktop remains the reasoning/language layer (CLAUDE.md): specialists must
be deterministic execution modules (research structure, calculations,
validation), with no LLM dependencies, no fabricated evidence or metrics,
and a uniform contract the TypeScript backend can dispatch generically.
The Phase 1 canonical specialist IDs are already a shared contract
(frontend catalog, tests), so the brief's nine capability areas map onto
those nine executables via task types rather than renumbering.

## Decision

1. **One envelope, template-method execution.** `common/base.py` owns
   routing, per-specialist Pydantic validation, evidence allow-list
   filtering, metrics, and failure isolation. Specialists implement only
   `run(task_type, parsed_input, context)`.
2. **Evidence integrity by construction.** Citations must reference
   caller-provided `evidence_references`; anything else is dropped and
   reported. Missing context is named in assumptions; missing metrics
   become data-quality warnings, never estimates.
3. **Capability mapping.** §5 growth → `distribution_strategist` +
   `growth/` scoring; §6 sales → `workflow_planner` + `sales/` funnel
   arithmetic; §7 community → `workflow_planner` + `community/`; §8 AI
   literacy → `technical_translator` + `ai_literacy/`; §3 format depth →
   `linkedin_specialist`/`x_specialist`/`content_auditor`. Directory
   layout follows the brief (`research/`, `positioning/`, `storytelling/`,
   `gtm/`, `growth/`, `sales/`, `community/`, `ai_literacy/`,
   `analytics/`, `registry/`, `common/`).
4. **Scoped internal API only.** Python receives a scoped execution
   envelope from the TypeScript backend (internal token, no Supabase
   access, no company-wide queries). The TS `AgentsClient` and the
   authenticated `/api/v1/agents/*` routes resolve tenancy from the
   onboarding record server-side.

## Consequences

- New capabilities can be added as task types without breaking the
  envelope or the frontend catalog.
- Every output is reproducible from its inputs (deterministic formulas),
  which the test suite pins with computed expectations.
- Specialist quality is bounded by input quality — deliberately: the
  services surface gaps instead of covering them with invented data.
