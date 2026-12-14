# ADR 0012: Analytics Provenance and Append-Only Experiment Results

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

Phase 11 connects marketing activity to business outcomes. The failure
mode to avoid is confident-looking dashboards built on invented or
silently-estimated numbers. Every metric therefore needs provenance
(source, method, period, completeness, data kind), experiments need
reproducible statistics, and attribution must never exceed the data.

## Decision

1. **Metric records carry their own audit trail.** `marketing_metrics`
   stores value + canonical unit (enforced per metric key), period,
   source/reference, calculation method, completeness, and
   `data_kind ∈ {actual, estimated, manual_entry}`. Aggregates
   (`getOverview`, snapshots) only summarize recorded rows and emit
   warnings for missing core metrics.
2. **Append-only experiment evaluations.** Recording results upserts
   variant counts and appends a computed `experiment_results` row
   (rates, lifts, two-proportion z-test p-value, sample size, method).
   The TS formula mirrors the Python `analytics_evaluator` so MCP,
   dashboard, and specialists agree numerically.
3. **Transparent prioritization.** Experiments optionally carry ICE
   inputs; `priority_score` is the computed ICE product, stored with
   the experiment rather than re-derived opaquely at read time.
4. **Workflow outcomes as first-class records.** The orchestrator writes
   a `workflow_outcomes` row on completion (best-effort), linking
   execution history to analytics instead of scraping run tables.

## Consequences

- Any number shown in the dashboard/API/MCP can be traced to a source
  row; estimates are visibly estimates.
- Experiment conclusions remain reproducible after the fact because
  each evaluation is preserved with its inputs' snapshot (variant
  counts at evaluation time live in the result row's rates/sample).
- The cost is entry discipline: metrics require source/method/kind,
  which the UI enforces with explicit fields.
