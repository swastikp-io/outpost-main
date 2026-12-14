# Outpost Python Specialist Executables

Deterministic execution modules in `apps/agents`. They provide
structured research, calculation, validation, and scoring — **no LLM
calls, no Anthropic SDK, no external network calls**. Claude Desktop
(via MCP) remains the reasoning and language-generation layer; Python
executables return structured outputs with claim-linked evidence,
assumptions, and explicit limitations. Python has no Supabase
credentials: all data arrives scoped inside the request envelope from
the TypeScript backend.

## 1. Taxonomy: Executables vs Disciplines vs Supporting Tasks

Outpost registers **nine executable modules** in `SPECIALISTS` (`registry/registry.py`), which do **not** map one-to-one to nine standalone single-discipline agents:

- **Dedicated single-discipline executables (3):** `market_intelligence`, `positioning_architect`, `analytics_evaluator` (also supports experiment evaluation).
- **Channel / storytelling family executables (4 executables under 1 discipline):** `technical_translator`, `linkedin_specialist`, `x_specialist`, `content_auditor` under **Technical storytelling & copy**.
- **Embedded disciplines inside multi-purpose executables (4 named disciplines delivered via supporting analytical modules and task types rather than separate executables):**
  - **Growth & experimentation (`growth/scoring.py`)** runs inside `distribution_strategist` (`growth_experiment_prioritization`) and statistical experiment evaluation inside `analytics_evaluator` (`experiment_evaluation`).
  - **B2B sales & revenue (`sales/funnel.py`)** runs inside `workflow_planner` (`sales_funnel_analysis`).
  - **Community & ecosystem (`community/ecosystem.py`)** runs inside `workflow_planner` (`community_plan`).
  - **AI product & technical literacy (`ai_literacy/capabilities.py`)** runs inside `technical_translator` (`ai_capability_mapping`).
- **Supporting orchestration task (plumbing, not a separate marketing discipline):** `workflow_sequence` topological step scheduling inside `workflow_planner`.

| Discipline / Task                     | Delivery Mode                               | Executable ID (`registry.py`)                                                    | Supporting Module             | Task Type(s)                                                                    |
| ------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------- |
| Market intelligence & psychology      | Dedicated executable                        | `market_intelligence`                                                            | —                             | `icp_analysis`, `opportunity_report`                                            |
| Positioning & differentiation         | Dedicated executable                        | `positioning_architect`                                                          | —                             | `positioning_analysis`, `competitive_matrix`                                    |
| Technical storytelling & copy         | Multi-executable family (4 modules)         | `technical_translator`, `linkedin_specialist`, `x_specialist`, `content_auditor` | —                             | `feature_translation`, `linkedin_post_review`, `x_post_review`, `content_audit` |
| Go-to-market strategy                 | Shared executable                           | `distribution_strategist`                                                        | —                             | `gtm_plan`                                                                      |
| Growth & experimentation              | Embedded supporting module + analytics task | `distribution_strategist`, `analytics_evaluator`                                 | `growth/scoring.py`           | `growth_experiment_prioritization`, `experiment_evaluation`                     |
| B2B sales & revenue                   | Embedded supporting module & task           | `workflow_planner`                                                               | `sales/funnel.py`             | `sales_funnel_analysis`                                                         |
| Community & ecosystem                 | Embedded supporting module & task           | `workflow_planner`                                                               | `community/ecosystem.py`      | `community_plan`                                                                |
| AI product & technical literacy       | Embedded supporting module & task           | `technical_translator`                                                           | `ai_literacy/capabilities.py` | `ai_capability_mapping`                                                         |
| Marketing analytics & BI              | Dedicated executable                        | `analytics_evaluator`                                                            | —                             | `metrics_calculation`                                                           |
| Workflow sequencing (supporting task) | Orchestration plumbing                      | `workflow_planner`                                                               | —                             | `workflow_sequence`                                                             |

## 2. Common Contract & Versioning

- **Single version source of truth:** `apps/agents/pyproject.toml` exposed via `outpost_agents/version.py` (`SERVICE_VERSION` and `SPECIALIST_VERSIONS`) populates `/healthz`, FastAPI app metadata, `/specialists`, and each `SpecialistDescriptor.version`.
- **Envelope:** `ExecutionRequest {company_id, task_id, task_type, structured_input, company_context_reference, execution_metadata}` -> `ExecutionResult {execution_status, specialist_name, task_id, structured_output, evidence_sources, assumptions, limitations, recommendations, execution_metrics}`.
- **Safe validation & exception isolation (`common/base.py`):** Unsupported task types, invalid inputs, and domain `ValueError` rejections return `execution_status="failed"` with clear validation limitations. Unexpected internal exceptions are logged by error type internally and sanitized to `"Specialist execution failed due to an internal processing error."` across the API boundary.
- **Claim-scoped evidence integrity (`common/evidence.py`):** References are restricted to provided inputs/context via `filter_evidence` AND matched per-claim by `select_relevant_evidence`. Unused context or unrelated domain references are excluded rather than attached to every claim via `cite_all`.

## 3. Mathematical & Validation Guarantees

- **Analytics (`analytics/analytics_evaluator.py`) completeness policy:** Aggregate ratios (`conversion_rate`, `cac`, `revenue_per_session`, `roas`) use **pairwise-complete period aggregation**, summing numerator and denominator strictly across periods where **both** fields are present (e.g., Period 1 `sessions=1000, conversions=None` + Period 2 `sessions=1000, conversions=100` -> `100 / 1000 = 0.10`, excluding incomplete Period 1 rather than diluting the denominator). Excluded incomplete periods and zero denominators produce explicit data-quality warnings. `conversions > sessions` and `conversions > visitors` are rejected. Two-proportion z-tests omit `p_value` (`significance_supported = False`, `significant_at_0_05 = False`) when expected cell counts are below `5` or arms have `0` visitors.
- **Expected pipeline valuation (`sales/funnel.py`):** Cumulative funnel stage counts overlap across sequential stages and are **never** summed together (which would double-count leads). `expected_pipeline_value` is computed strictly as $\sum (\text{count}_s \times \text{deal\_value}_s \times \text{win\_probability}_s)$ when `stage_counts_are_exclusive=True` and every populated stage has a positive deal value and caller-supplied `win_probability` in `[0, 1]`; insufficient inputs return `None` with an explicit limitation. Sequential funnels (`stage_counts_are_exclusive=False`) reject `to_count > from_count`.
- **ICE / RICE scoring (`growth/scoring.py` & `packages/shared/src/analytics.ts`):** Impact, Confidence, and Ease share the identical documented **`0–10` inclusive scale** in both TypeScript and Python. Missing values, non-finite numbers, booleans, negative values, values `> 10`, or incompatible declared scales are rejected rather than coerced to `0`.
- **Community engagement (`community/ecosystem.py`):** Negative counts and `community_active_members > community_members` are rejected.

## 4. HTTP + TypeScript Integration

Endpoints (`X-Outpost-Internal-Token` required when configured or in production): `GET /healthz`, `GET /specialists`, `GET /specialists/{id}`, `POST /specialists/{id}/execute`.

TypeScript (`@outpost/shared` + `apps/api/src/analytics/` + `apps/api/src/agents/`): shares exact `[0, 10]` ICE bounds, all-or-nothing ICE inputs on experiment creation, `conversions <= visitors`, `clicks <= impressions`, non-negative / `[0, 1]` ratio metric checks, and identical expected-cell-count significance guards (`minExpected >= 5`).
