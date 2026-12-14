# Marketing Analytics & Business Intelligence

Analytics connects marketing activity to measurable outcomes with explicit
calculation contracts, provenance-carrying metric records, experiment tracking
with computed statistical results, and dashboards that visibly separate
user-recorded numbers from calculated metrics. Missing or incomplete inputs
are never converted into synthetic figures.

## 1. Data model

Migration `20261211180000_marketing_analytics.sql` (all tenant-scoped):

| Table                   | Purpose                                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `marketing_projects`    | Name, objective, audience, channels, dates, owner, status, expected/actual outcome                                                          |
| `marketing_experiments` | Project link, hypothesis, description, segment, channel, primary/secondary metrics, success criteria, dates, conclusion, ICE priority score |
| `experiment_variants`   | Per-arm visitors/conversions (unique per experiment+name)                                                                                   |
| `experiment_results`    | Append-only computed evaluations (rates, lift, p-value, significance, sample size, method)                                                  |
| `marketing_metrics`     | One recorded value: metric_key, value, canonical unit, period, source (+reference), calculation_method, data_kind, completeness             |
| `metric_snapshots`      | Generated point-in-time summaries from complete/recorded period entries                                                                     |
| `channel_performance`   | Per-channel spend/impressions/clicks/conversions/revenue per period                                                                         |
| `workflow_outcomes`     | Completed workflow records (written by the orchestrator on completion)                                                                      |

## 2. Calculation contracts & integrity rules

Every one of the 23 canonical metric keys defines an explicit contract in
`packages/shared/src/analyticsContracts.ts` (required inputs, formula, unit,
period policy, source expectation, completeness requirement, and limitations).
All non-negative metric contracts reject values `< 0`; all ratio contracts enforce
values in `[0, 1]`; conversions cannot exceed visitors/sessions; clicks cannot
exceed impressions; and partial cohorts are excluded from derived metrics.

| Headline Area        | Calculated Formula When Complete Inputs Exist                                      | Otherwise                                                     |
| -------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `cac`                | `spend / new_customers` (`new_customers > 0`, matching period)                     | `user_recorded` if supplied, else `unavailable`               |
| `ltv`                | `(revenue_per_customer * gross_margin) / churn_rate` (`margin` & `churn > 0` req.) | `user_recorded` if supplied, else `unavailable` (never faked) |
| `mrr`                | `active_customers * arpu` or `arr / 12` (complete)                                 | `user_recorded` if supplied, else `unavailable`               |
| `arr`                | `mrr * 12` (complete `mrr`)                                                        | `user_recorded` if supplied, else `unavailable`               |
| `churn_rate`         | `churned_customers / starting_customers` or `1 - customer_retention` (complete)    | `user_recorded` if supplied, else `unavailable`               |
| `customer_retention` | `retained_customers / starting_customers` or `1 - churn_rate` (complete)           | `user_recorded` if supplied, else `unavailable`               |
| `conversion`         | `conversions / visitors` or `leads / visitors` (matching complete period)          | `user_recorded` conversion key, else `unavailable`            |
| `funnel`             | `terminal_stage / entry_stage` or aligned `qualified_leads / visitors`             | `user_recorded` `funnel_conversion`, else `unavailable`       |
| `roas`               | `sum(channel.revenue) / sum(channel.spend)` (pairwise-complete channels)           | `unavailable`                                                 |

- **Statistical testing:** `twoProportionPValue` (TypeScript) and
  `_z_two_proportion_pvalue` (Python) return `null`/`None` (`significant = false`)
  when either arm has `0` visitors or expected cell counts under the pooled
  null fall below `5`.
- **Cross-period & partial protection:** `deriveOverviewHeadlineMetrics` refuses to
  combine metrics whose `[periodStart, periodEnd]` differ or whose
  `completeness` is `"partial"`, emitting explicit overview warnings instead.

## 3. HTTP & Service Endpoints (`apps/api/src/analytics/`)

- `GET /api/v1/analytics/overview` (returns recorded metrics + derived `headlineMetrics` provenance map + warnings)
- `GET/POST/PUT /api/v1/analytics/projects`, `GET /api/v1/analytics/projects/:id/performance`
- `GET/POST /api/v1/analytics/experiments`, `PUT /api/v1/analytics/experiments/:id/variants`, `GET/POST /api/v1/analytics/experiments/:id/results`
- `GET/POST /api/v1/analytics/metrics`
- `GET /api/v1/analytics/snapshots`, `POST /api/v1/analytics/snapshots/generate`
- `GET/POST /api/v1/analytics/channels`
- `GET /api/v1/analytics/contracts`, `POST /api/v1/analytics/calculate`

## 4. Surfaces

- **Dashboard** `/analytics` and `/projects`: KPI tiles with explicit
  **`User-recorded`** vs **`Calculated`** vs **`Unavailable`** provenance
  badges, headline BI derivation status, interactive **Calculate metrics** and
  **Metric contracts** dialogs, paginated channel performance with CTR,
  paginated experiments with project linking + **Results & variants**
  history/management dialog, shared project creation/editing & performance
  dialogs across `/projects` and `/analytics` (factual status/dates/outcomes
  with **no synthetic progress bars**, linked experiments, and recent
  company-level workflow outcomes), snapshot listing and generation, and recent
  metric provenance records with role-aware action visibility.
