import {
  BusinessMetricsCalculationInputSchema,
  HEADLINE_METRIC_KEYS,
  METRIC_CONTRACTS,
  METRIC_KEYS,
  METRIC_LABELS,
  METRIC_UNITS,
  CreateExperimentInputSchema,
  CreateMetricInputSchema,
  RecordExperimentResultsInputSchema,
  UpsertChannelPerformanceInputSchema,
  UpsertExperimentVariantsInputSchema,
  type AnalyticsOverview,
  type HeadlineMetric,
  type MarketingExperiment,
  type MarketingProject,
  type MetricKey,
} from "@outpost/shared";
import { useState, type ReactNode, type SubmitEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { type z } from "zod";
import { formatMetricValue } from "../components/analytics/analyticsFormat.js";
import {
  ProjectFormDialog,
  ProjectPerformanceModal,
} from "../components/analytics/ProjectDialogs.js";
import { Button } from "../components/ui/Button.js";
import { SelectField, TextField, type FieldErrors } from "../components/ui/Field.js";
import { Modal } from "../components/ui/Modal.js";
import { Pagination } from "../components/ui/Pagination.js";
import { DetailList, DetailRow, SectionCard } from "../components/ui/Section.js";
import { EmptyState, ErrorState, LoadingState } from "../components/ui/States.js";
import { useToast } from "../components/ui/toastContext.js";
import { issuesToFieldErrors, OnboardingApiError } from "../lib/analyticsApi.js";
import {
  useAnalyticsOverview,
  useCalculateMetrics,
  useChannelsPaged,
  useCreateExperiment,
  useCreateMetric,
  useExperimentResults,
  useExperimentsPaged,
  useGenerateSnapshot,
  useMetricsPaged,
  useProjects,
  useProjectsPaged,
  useRecordExperimentResults,
  useSnapshotsPaged,
  useUpsertChannel,
  useUpsertExperimentVariants,
} from "../lib/useAnalytics.js";
import { usePermissions } from "../lib/usePermissions.js";

const SECTION_PAGE_SIZE = 10;

function parsePageParam(raw: string | null): number {
  const num = Number.parseInt(raw ?? "1", 10);
  return Number.isFinite(num) && num >= 1 ? num : 1;
}

function parsePayload(
  schema: z.ZodType,
  payload: Record<string, unknown>,
): { ok: boolean; errors: FieldErrors } {
  const result = schema.safeParse(payload);
  if (result.success) return { ok: true, errors: {} };
  const errors: FieldErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path.join(".");
    if (field !== "" && !(field in errors)) errors[field] = issue.message;
  }
  return { ok: false, errors };
}

function EditorModal({
  title,
  description,
  saving,
  submitLabel,
  onClose,
  children,
  formId = "analytics-editor-form",
}: {
  title: string;
  description?: string;
  saving: boolean;
  submitLabel: string;
  onClose: () => void;
  children: ReactNode;
  formId?: string;
}) {
  return (
    <Modal
      open
      title={title}
      {...(description ? { description } : {})}
      onClose={onClose}
      busy={saving}
      footer={
        <>
          <Button
            disabled={saving}
            onClick={() => {
              onClose();
            }}
          >
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={saving}>
            {saving ? "Saving…" : submitLabel}
          </Button>
        </>
      }
    >
      {children}
    </Modal>
  );
}

function ErrorBanner({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="mb-4 border border-red-300 px-3 py-2 text-sm text-red-700 dark:border-red-800 dark:text-red-300"
    >
      {message} Your changes are preserved — fix them and save again.
    </p>
  );
}

function ProvenanceBadge({
  status,
  dataKind,
}: {
  status: "calculated" | "user_recorded" | "unavailable";
  dataKind: string;
}) {
  const classes =
    status === "calculated"
      ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
      : status === "user_recorded"
        ? "border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-200"
        : "border-[var(--surface-border)] bg-[var(--surface-card)] text-[var(--text-muted)]";
  const label =
    status === "calculated"
      ? "Calculated"
      : status === "user_recorded"
        ? `User-recorded (${dataKind})`
        : "Unavailable";
  return (
    <span className={`inline-block border px-1.5 py-0.5 text-[11px] font-medium ${classes}`}>
      {label}
    </span>
  );
}

function useEditorState() {
  const [errors, setErrors] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const toast = useToast();
  function clearField(field: string): void {
    setErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== field)));
  }
  function handleError(error: unknown): void {
    if (error instanceof OnboardingApiError) {
      setErrors(issuesToFieldErrors(error.issues));
      setBanner(error.message);
    } else {
      setBanner("Saving failed. Please try again.");
    }
  }
  return { errors, setErrors, banner, setBanner, clearField, handleError, toast };
}

function Bar({ value, max, label }: { value: number; max: number; label: string }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  return (
    <div className="mt-1.5 h-2 overflow-hidden bg-[var(--surface-border)]" aria-label={label}>
      <div className="h-full bg-[var(--accent-orange)]" style={{ width: `${String(pct)}%` }} />
    </div>
  );
}

const CORE_METRICS: MetricKey[] = [
  "visitors",
  "leads",
  "qualified_leads",
  "cac",
  "mrr",
  "arr",
  "churn_rate",
  "posts_published",
];

export function AnalyticsPage() {
  const toast = useToast();
  const { canWrite } = usePermissions();
  const [searchParams, setSearchParams] = useSearchParams();
  const channelsPage = parsePageParam(searchParams.get("channelsPage"));
  const experimentsPage = parsePageParam(searchParams.get("experimentsPage"));
  const projectsPage = parsePageParam(searchParams.get("projectsPage"));
  const snapshotsPage = parsePageParam(searchParams.get("snapshotsPage"));
  const metricsPage = parsePageParam(searchParams.get("metricsPage"));

  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [projectDialog, setProjectDialog] = useState<
    { mode: "create" } | { mode: "edit"; project: MarketingProject } | null
  >(null);
  const [showExperimentForm, setShowExperimentForm] = useState(false);
  const [recordingExperiment, setRecordingExperiment] = useState<MarketingExperiment | null>(null);
  const [inspectingExperiment, setInspectingExperiment] = useState<MarketingExperiment | null>(
    null,
  );
  const [showMetricForm, setShowMetricForm] = useState(false);
  const [showChannelForm, setShowChannelForm] = useState(false);
  const [showCalculator, setShowCalculator] = useState(false);
  const [showContracts, setShowContracts] = useState(false);
  const [performanceProject, setPerformanceProject] = useState<MarketingProject | null>(null);

  function setSectionPage(param: string, nextPage: number): void {
    const params = new URLSearchParams(searchParams);
    if (nextPage <= 1) params.delete(param);
    else params.set(param, String(nextPage));
    setSearchParams(params);
  }

  const range = {
    ...(fromDate ? { from: fromDate } : {}),
    ...(toDate ? { to: toDate } : {}),
  };
  const overviewQuery = useAnalyticsOverview(range);
  const allProjectsQuery = useProjects();
  const channelsPagedQuery = useChannelsPaged({
    limit: SECTION_PAGE_SIZE,
    offset: (channelsPage - 1) * SECTION_PAGE_SIZE,
    ...range,
  });
  const experimentsPagedQuery = useExperimentsPaged({
    limit: SECTION_PAGE_SIZE,
    offset: (experimentsPage - 1) * SECTION_PAGE_SIZE,
  });
  const projectsPagedQuery = useProjectsPaged({
    limit: SECTION_PAGE_SIZE,
    offset: (projectsPage - 1) * SECTION_PAGE_SIZE,
  });
  const snapshotsPagedQuery = useSnapshotsPaged({
    limit: SECTION_PAGE_SIZE,
    offset: (snapshotsPage - 1) * SECTION_PAGE_SIZE,
  });
  const metricsPagedQuery = useMetricsPaged({
    limit: SECTION_PAGE_SIZE,
    offset: (metricsPage - 1) * SECTION_PAGE_SIZE,
  });
  const snapshotMutation = useGenerateSnapshot();

  const overview: AnalyticsOverview | undefined = overviewQuery.data;
  const allProjects = allProjectsQuery.data ?? [];
  const projectsById = new Map(allProjects.map((p) => [p.id, p]));

  const channels = channelsPagedQuery.data?.channels ?? overview?.channels ?? [];
  const channelsTotal = channelsPagedQuery.data?.total ?? channels.length;
  const experiments = experimentsPagedQuery.data?.experiments ?? [];
  const experimentsTotal = experimentsPagedQuery.data?.total ?? experiments.length;
  const projects = projectsPagedQuery.data?.projects ?? [];
  const projectsTotal = projectsPagedQuery.data?.total ?? projects.length;
  const snapshots = snapshotsPagedQuery.data?.snapshots ?? [];
  const snapshotsTotal = snapshotsPagedQuery.data?.total ?? snapshots.length;
  const recentMetrics = metricsPagedQuery.data?.metrics ?? [];
  const metricsTotal = metricsPagedQuery.data?.total ?? recentMetrics.length;
  const maxRevenue = Math.max(0, ...channels.map((c) => c.revenue ?? 0));
  const maxSpend = Math.max(0, ...channels.map((c) => c.spend ?? 0));

  async function handleSnapshot(): Promise<void> {
    if (!fromDate || !toDate) {
      toast.push("Pick a from/to range first, then generate the snapshot.", "error");
      return;
    }
    try {
      await snapshotMutation.mutateAsync({ from: fromDate, to: toDate });
      toast.push("Snapshot generated.");
    } catch (error) {
      toast.push(error instanceof OnboardingApiError ? error.message : "Snapshot failed.", "error");
    }
  }

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Marketing analytics</h1>
          <p className="mt-1 max-w-prose text-sm text-[var(--text-muted)]">
            Recorded metrics with source and completeness — user-recorded figures are visibly
            separated from calculated metrics, and missing inputs never yield invented estimates.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() => {
              setShowCalculator(true);
            }}
          >
            Calculate metrics
          </Button>
          <Button
            onClick={() => {
              setShowContracts(true);
            }}
          >
            Metric contracts
          </Button>
          {canWrite ? (
            <Button
              disabled={snapshotMutation.isPending}
              onClick={() => {
                void handleSnapshot();
              }}
            >
              {snapshotMutation.isPending ? "Generating…" : "Generate snapshot"}
            </Button>
          ) : null}
          <Button
            onClick={() => {
              void overviewQuery.refetch();
            }}
          >
            Refresh
          </Button>
        </div>
      </header>

      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          id="analytics-from"
          label="From"
          type="date"
          value={fromDate}
          onChange={setFromDate}
        />
        <TextField id="analytics-to" label="To" type="date" value={toDate} onChange={setToDate} />
      </div>

      {overviewQuery.isPending ? (
        <LoadingState label="Loading marketing performance…" />
      ) : overviewQuery.isError ? (
        <ErrorState
          message={
            overviewQuery.error instanceof OnboardingApiError
              ? overviewQuery.error.message
              : "Could not load marketing analytics."
          }
          onRetry={() => {
            void overviewQuery.refetch();
          }}
        />
      ) : overview ? (
        <>
          {overview.warnings.length > 0 ? (
            <div
              role="note"
              className="border border-amber-300 px-3 py-2 text-sm text-amber-800 dark:border-amber-700 dark:text-amber-200"
            >
              <span className="font-medium">Data gaps: </span>
              {overview.warnings.join(" ")}
            </div>
          ) : null}

          <SectionCard
            title="Performance overview"
            description="Recorded KPI slots show user-supplied provenance; derived metrics compute only when complete compatible inputs exist."
          >
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {CORE_METRICS.map((key) => {
                const metric = overview.metrics[key];
                const derived = overview.headlineMetrics?.[key];
                return (
                  <div
                    key={key}
                    className="border border-[var(--surface-border)] bg-[var(--surface-bg)] p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <p className="text-xs font-medium text-[var(--text-muted)]">
                        {METRIC_LABELS[key]}
                      </p>
                      {metric ? (
                        <ProvenanceBadge status="user_recorded" dataKind={metric.dataKind} />
                      ) : derived ? (
                        <ProvenanceBadge status={derived.status} dataKind={derived.dataKind} />
                      ) : null}
                    </div>
                    {metric ? (
                      <>
                        <p className="mt-1 text-xl font-semibold">
                          {formatMetricValue(metric.value, metric.unit)}
                        </p>
                        <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                          {metric.periodStart} → {metric.periodEnd} · {metric.dataKind} ·{" "}
                          {metric.completeness} · {metric.source}
                        </p>
                      </>
                    ) : derived && derived.value !== null ? (
                      <>
                        <p className="mt-1 text-xl font-semibold">
                          {formatMetricValue(derived.value, derived.unit)}
                        </p>
                        <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                          Formula: {derived.formula} · {derived.source}
                        </p>
                      </>
                    ) : (
                      <p className="mt-1 text-sm text-[var(--text-muted)]">Not recorded</p>
                    )}
                  </div>
                );
              })}
            </div>
            {overview.headlineMetrics ? (
              <div className="mt-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Headline BI derivation status
                </p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {HEADLINE_METRIC_KEYS.map((key) => {
                    const entry: HeadlineMetric | undefined = overview.headlineMetrics?.[key];
                    if (!entry) return null;
                    return (
                      <div
                        key={key}
                        className="border border-[var(--surface-border)] p-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{entry.label}</span>
                          <ProvenanceBadge status={entry.status} dataKind={entry.dataKind} />
                        </div>
                        <p className="mt-1 font-medium">
                          {entry.value !== null
                            ? formatMetricValue(entry.value, entry.unit)
                            : "Unavailable"}
                        </p>
                        <p className="mt-0.5 text-[var(--text-muted)]">
                          {entry.value !== null
                            ? `Formula: ${entry.formula}`
                            : `Requires: ${entry.missingInputs.join(", ") || entry.requiredInputs.join(", ")}`}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
            <p className="mt-3 text-xs text-[var(--text-muted)]">
              Projects by status: {JSON.stringify(overview.projectsByStatus)} · Experiments by
              status: {JSON.stringify(overview.experimentsByStatus)}
            </p>
          </SectionCard>

          <SectionCard
            title="Channel performance"
            description="Spend vs revenue per recorded channel period. Bars scale to the largest value in view."
            action={
              canWrite ? (
                <Button
                  onClick={() => {
                    setShowChannelForm(true);
                  }}
                >
                  Record channel
                </Button>
              ) : null
            }
          >
            {channels.length === 0 ? (
              <EmptyState
                title="No channel performance recorded"
                description="Record spend/impressions/conversions per channel to see acquisition economics here."
              />
            ) : (
              <div className="space-y-4">
                <ul className="space-y-4">
                  {channels.map((channel) => (
                    <li key={channel.id} className="border border-[var(--surface-border)] p-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="text-sm font-semibold">{channel.channel}</p>
                        <p className="text-xs text-[var(--text-muted)]">
                          {channel.periodStart} → {channel.periodEnd} · {channel.dataKind} ·{" "}
                          {channel.source}
                        </p>
                      </div>
                      <div className="mt-2 grid gap-2 text-xs text-[var(--text-muted)] sm:grid-cols-4">
                        <span>
                          Spend:{" "}
                          {channel.spend === null ? "—" : formatMetricValue(channel.spend, "usd")}
                        </span>
                        <span>
                          Revenue:{" "}
                          {channel.revenue === null
                            ? "—"
                            : formatMetricValue(channel.revenue, "usd")}
                        </span>
                        <span>
                          CTR:{" "}
                          {channel.impressions && channel.clicks !== null
                            ? formatMetricValue(channel.clicks / channel.impressions, "ratio")
                            : "—"}
                        </span>
                        <span>Conversions: {channel.conversions ?? "—"}</span>
                      </div>
                      {channel.revenue !== null ? (
                        <Bar
                          value={channel.revenue}
                          max={maxRevenue}
                          label={`Revenue for ${channel.channel}`}
                        />
                      ) : null}
                      {channel.spend !== null ? (
                        <p className="mt-1 text-xs text-[var(--text-muted)]">
                          Spend share{" "}
                          {formatMetricValue(maxSpend > 0 ? channel.spend / maxSpend : 0, "ratio")}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
                <Pagination
                  total={channelsTotal}
                  limit={SECTION_PAGE_SIZE}
                  offset={(channelsPage - 1) * SECTION_PAGE_SIZE}
                  label="Channels pagination"
                  onOffsetChange={(nextOffset) => {
                    setSectionPage("channelsPage", Math.floor(nextOffset / SECTION_PAGE_SIZE) + 1);
                  }}
                />
              </div>
            )}
          </SectionCard>

          <SectionCard
            title="Experiments"
            description="Planned and measured experiments with variants, history, lift, and significance."
            action={
              canWrite ? (
                <Button
                  onClick={() => {
                    setShowExperimentForm(true);
                  }}
                >
                  New experiment
                </Button>
              ) : null
            }
          >
            {experiments.length === 0 ? (
              <EmptyState
                title="No experiments yet"
                description="Create a planned experiment with a hypothesis and primary metric, then record visitor/conversion counts to compute results."
              />
            ) : (
              <div className="space-y-4">
                <ul className="space-y-3">
                  {experiments.map((experiment) => {
                    const linkedProject = experiment.projectId
                      ? projectsById.get(experiment.projectId)
                      : undefined;
                    return (
                      <li key={experiment.id} className="border border-[var(--surface-border)] p-3">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <p className="text-sm font-semibold">{experiment.title}</p>
                          <p className="text-xs text-[var(--text-muted)]">
                            {experiment.status}
                            {experiment.priorityScore !== null
                              ? ` · ICE ${String(experiment.priorityScore)}`
                              : ""}
                          </p>
                        </div>
                        <p className="mt-1 text-sm text-[var(--text-muted)]">
                          {experiment.hypothesis}
                        </p>
                        <p className="mt-1 text-xs text-[var(--text-muted)]">
                          Primary metric: {experiment.primaryMetric}
                          {linkedProject ? ` · Project: ${linkedProject.name}` : ""}
                          {experiment.channel ? ` · Channel: ${experiment.channel}` : ""}
                          {experiment.conclusion ? ` · Conclusion: ${experiment.conclusion}` : ""}
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {canWrite ? (
                            <Button
                              aria-label={`Record results for ${experiment.title}`}
                              onClick={() => {
                                setRecordingExperiment(experiment);
                              }}
                            >
                              Record results
                            </Button>
                          ) : null}
                          <Button
                            aria-label={`View results and variants for ${experiment.title}`}
                            onClick={() => {
                              setInspectingExperiment(experiment);
                            }}
                          >
                            Results &amp; variants
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <Pagination
                  total={experimentsTotal}
                  limit={SECTION_PAGE_SIZE}
                  offset={(experimentsPage - 1) * SECTION_PAGE_SIZE}
                  label="Experiments pagination"
                  onOffsetChange={(nextOffset) => {
                    setSectionPage(
                      "experimentsPage",
                      Math.floor(nextOffset / SECTION_PAGE_SIZE) + 1,
                    );
                  }}
                />
              </div>
            )}
          </SectionCard>

          <SectionCard
            title="Projects"
            description="Marketing projects with recorded status, dates, and outcomes (no synthetic completion estimates)."
            action={
              <div className="flex flex-wrap items-center gap-2">
                <Link to="/projects" className="text-xs text-[var(--accent-color)] hover:underline">
                  Open Projects workspace
                </Link>
                {canWrite ? (
                  <Button
                    onClick={() => {
                      setProjectDialog({ mode: "create" });
                    }}
                  >
                    New project
                  </Button>
                ) : null}
              </div>
            }
          >
            {projects.length === 0 ? (
              <EmptyState
                title="No marketing projects yet"
                description="Create a project to group experiments, metrics, and outcomes."
              />
            ) : (
              <div className="space-y-4">
                <ul className="space-y-3">
                  {projects.map((project) => (
                    <li key={project.id} className="border border-[var(--surface-border)] p-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="text-sm font-semibold">{project.name}</p>
                        <p className="text-xs font-medium text-[var(--text-muted)]">
                          Status: {project.status}
                        </p>
                      </div>
                      <p className="mt-1 text-sm text-[var(--text-muted)]">{project.objective}</p>
                      <p className="mt-1 text-xs text-[var(--text-muted)]">
                        {project.startDate || project.endDate
                          ? `Window: ${project.startDate ?? "—"} → ${project.endDate ?? "—"}`
                          : "Dates not set"}
                        {project.actualOutcome
                          ? ` · Actual outcome: ${project.actualOutcome}`
                          : project.expectedOutcome
                            ? ` · Expected outcome: ${project.expectedOutcome}`
                            : " · Outcome not recorded yet"}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button
                          aria-label={`View performance for ${project.name}`}
                          onClick={() => {
                            setPerformanceProject(project);
                          }}
                        >
                          View performance
                        </Button>
                        {canWrite ? (
                          <Button
                            aria-label={`Edit project ${project.name}`}
                            onClick={() => {
                              setProjectDialog({ mode: "edit", project });
                            }}
                          >
                            Edit project
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
                <Pagination
                  total={projectsTotal}
                  limit={SECTION_PAGE_SIZE}
                  offset={(projectsPage - 1) * SECTION_PAGE_SIZE}
                  label="Analytics projects pagination"
                  onOffsetChange={(nextOffset) => {
                    setSectionPage("projectsPage", Math.floor(nextOffset / SECTION_PAGE_SIZE) + 1);
                  }}
                />
              </div>
            )}
          </SectionCard>

          <SectionCard
            title="Snapshots"
            description="Point-in-time metric summaries captured from recorded periods."
          >
            {snapshots.length === 0 ? (
              <EmptyState
                title="No snapshots generated yet"
                description="Select a From/To date range above and click Generate snapshot to save a dated summary."
              />
            ) : (
              <div className="space-y-4">
                <ul className="space-y-3">
                  {snapshots.map((snapshot) => {
                    const entries = Object.entries(snapshot.metrics);
                    return (
                      <li key={snapshot.id} className="border border-[var(--surface-border)] p-3">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <p className="text-sm font-semibold">
                            {snapshot.periodStart} → {snapshot.periodEnd}
                          </p>
                          <p className="text-xs text-[var(--text-muted)]">
                            Generated by {snapshot.generatedBy} · {snapshot.createdAt.slice(0, 10)}
                          </p>
                        </div>
                        {entries.length === 0 ? (
                          <p className="mt-1 text-xs text-[var(--text-muted)]">
                            No recorded metrics in this period.
                          </p>
                        ) : (
                          <div className="mt-2 flex flex-wrap gap-3 text-xs text-[var(--text-muted)]">
                            {entries.map(([key, raw]) => {
                              const item = raw as {
                                value?: number;
                                unit?: string;
                                dataKind?: string;
                              };
                              const formatted =
                                typeof item.value === "number" && typeof item.unit === "string"
                                  ? formatMetricValue(item.value, item.unit)
                                  : "—";
                              return (
                                <span key={key}>
                                  <span className="font-medium text-[var(--text-primary)]">
                                    {(METRIC_LABELS as Record<string, string>)[key] ?? key}:
                                  </span>{" "}
                                  {formatted}
                                  {item.dataKind ? ` (${item.dataKind})` : ""}
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <Pagination
                  total={snapshotsTotal}
                  limit={SECTION_PAGE_SIZE}
                  offset={(snapshotsPage - 1) * SECTION_PAGE_SIZE}
                  label="Snapshots pagination"
                  onOffsetChange={(nextOffset) => {
                    setSectionPage("snapshotsPage", Math.floor(nextOffset / SECTION_PAGE_SIZE) + 1);
                  }}
                />
              </div>
            )}
          </SectionCard>

          <SectionCard
            title="Recent metric records"
            description="Latest user-recorded values with explicit source and method provenance."
            action={
              canWrite ? (
                <Button
                  onClick={() => {
                    setShowMetricForm(true);
                  }}
                >
                  Record metric
                </Button>
              ) : null
            }
          >
            {recentMetrics.length === 0 ? (
              <EmptyState
                title="No metrics recorded"
                description="Record a metric with its source and calculation method — actual, estimated, or manual — and it will appear here and in the overview."
              />
            ) : (
              <div className="space-y-4">
                <DetailList>
                  {recentMetrics.map((metric) => (
                    <DetailRow
                      key={metric.id}
                      label={`${METRIC_LABELS[metric.metricKey]} (${metric.periodStart} → ${metric.periodEnd})`}
                      value={`${formatMetricValue(metric.value, metric.unit)} · user-recorded (${metric.dataKind}, ${metric.completeness}) · ${metric.source}`}
                    />
                  ))}
                </DetailList>
                <Pagination
                  total={metricsTotal}
                  limit={SECTION_PAGE_SIZE}
                  offset={(metricsPage - 1) * SECTION_PAGE_SIZE}
                  label="Metrics pagination"
                  onOffsetChange={(nextOffset) => {
                    setSectionPage("metricsPage", Math.floor(nextOffset / SECTION_PAGE_SIZE) + 1);
                  }}
                />
              </div>
            )}
          </SectionCard>
        </>
      ) : null}

      {projectDialog ? (
        <ProjectFormDialog
          mode={projectDialog.mode}
          {...(projectDialog.mode === "edit" ? { project: projectDialog.project } : {})}
          onClose={() => {
            setProjectDialog(null);
          }}
        />
      ) : null}
      {showExperimentForm ? (
        <ExperimentFormDialog
          projects={allProjects}
          onClose={() => {
            setShowExperimentForm(false);
          }}
        />
      ) : null}
      {recordingExperiment ? (
        <RecordResultsDialog
          experiment={recordingExperiment}
          onClose={() => {
            setRecordingExperiment(null);
          }}
        />
      ) : null}
      {inspectingExperiment ? (
        <ExperimentResultsDialog
          experiment={inspectingExperiment}
          onClose={() => {
            setInspectingExperiment(null);
          }}
        />
      ) : null}
      {showMetricForm ? (
        <MetricFormDialog
          projects={allProjects}
          onClose={() => {
            setShowMetricForm(false);
          }}
        />
      ) : null}
      {showChannelForm ? (
        <ChannelFormDialog
          onClose={() => {
            setShowChannelForm(false);
          }}
        />
      ) : null}
      {showCalculator ? (
        <BusinessCalculatorDialog
          onClose={() => {
            setShowCalculator(false);
          }}
        />
      ) : null}
      {showContracts ? (
        <MetricContractsDialog
          onClose={() => {
            setShowContracts(false);
          }}
        />
      ) : null}
      {performanceProject ? (
        <ProjectPerformanceModal
          project={performanceProject}
          onClose={() => {
            setPerformanceProject(null);
          }}
        />
      ) : null}
    </div>
  );
}

function ExperimentFormDialog({
  projects,
  onClose,
}: {
  projects: MarketingProject[];
  onClose: () => void;
}) {
  const editor = useEditorState();
  const createExperiment = useCreateExperiment();
  const [values, setValues] = useState({
    projectId: "",
    title: "",
    hypothesis: "",
    primaryMetric: "",
    channel: "",
    impact: "",
    confidence: "",
    ease: "",
    controlName: "control",
    controlDescription: "",
    variantName: "variant",
    variantDescription: "",
    includeInitialVariants: false,
  });
  const set = (field: keyof typeof values) => (value: string) => {
    setValues((prev) => ({ ...prev, [field]: value }));
    editor.clearField(field);
  };
  async function handleSubmit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const num = (v: string) => (v.trim() === "" ? undefined : Number(v));
    const variants = values.includeInitialVariants
      ? [
          {
            name: values.controlName.trim(),
            ...(values.controlDescription.trim()
              ? { description: values.controlDescription.trim() }
              : {}),
            visitors: 0,
            conversions: 0,
          },
          {
            name: values.variantName.trim(),
            ...(values.variantDescription.trim()
              ? { description: values.variantDescription.trim() }
              : {}),
            visitors: 0,
            conversions: 0,
          },
        ]
      : undefined;

    const payload: Record<string, unknown> = {
      ...(values.projectId ? { projectId: values.projectId } : {}),
      title: values.title,
      hypothesis: values.hypothesis,
      primaryMetric: values.primaryMetric,
      ...(values.channel ? { channel: values.channel } : {}),
      ...(num(values.impact) !== undefined ? { impact: num(values.impact) } : {}),
      ...(num(values.confidence) !== undefined ? { confidence: num(values.confidence) } : {}),
      ...(num(values.ease) !== undefined ? { ease: num(values.ease) } : {}),
      ...(variants ? { variants } : {}),
    };
    const parsed = parsePayload(CreateExperimentInputSchema, payload);
    if (!parsed.ok) {
      editor.setErrors(parsed.errors);
      return;
    }
    try {
      await createExperiment.mutateAsync(payload);
      editor.toast.push("Experiment created as planned.");
      onClose();
    } catch (error) {
      editor.handleError(error);
    }
  }
  return (
    <EditorModal
      title="New experiment"
      saving={createExperiment.isPending}
      submitLabel="Create experiment"
      onClose={onClose}
    >
      <form
        id="analytics-editor-form"
        noValidate
        className="space-y-4"
        onSubmit={(e) => void handleSubmit(e)}
      >
        <ErrorBanner message={editor.banner} />
        {projects.length > 0 ? (
          <SelectField
            id="exp-project"
            label="Project (optional)"
            value={values.projectId}
            onChange={set("projectId")}
            error={editor.errors.projectId}
          >
            <option value="">None</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </SelectField>
        ) : null}
        <TextField
          id="exp-title"
          label="Title"
          required
          value={values.title}
          onChange={set("title")}
          error={editor.errors.title}
        />
        <TextField
          id="exp-hypothesis"
          label="Hypothesis"
          required
          textarea
          rows={3}
          value={values.hypothesis}
          onChange={set("hypothesis")}
          error={editor.errors.hypothesis}
        />
        <TextField
          id="exp-metric"
          label="Primary metric"
          required
          value={values.primaryMetric}
          onChange={set("primaryMetric")}
          error={editor.errors.primaryMetric}
          hint="e.g. activation_rate"
        />
        <TextField
          id="exp-channel"
          label="Channel"
          value={values.channel}
          onChange={set("channel")}
          error={editor.errors.channel}
        />
        <div className="grid grid-cols-3 gap-3">
          <TextField
            id="exp-impact"
            label="Impact (0-10)"
            type="number"
            value={values.impact}
            onChange={set("impact")}
            error={editor.errors.impact}
          />
          <TextField
            id="exp-confidence"
            label="Confidence (0-10)"
            type="number"
            value={values.confidence}
            onChange={set("confidence")}
            error={editor.errors.confidence}
          />
          <TextField
            id="exp-ease"
            label="Ease (0-10)"
            type="number"
            value={values.ease}
            onChange={set("ease")}
            error={editor.errors.ease}
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={values.includeInitialVariants}
            onChange={(e) => {
              setValues((prev) => ({ ...prev, includeInitialVariants: e.target.checked }));
            }}
          />
          <span>Define initial variants (control &amp; variant)</span>
        </label>
        {values.includeInitialVariants ? (
          <div className="grid grid-cols-2 gap-3 border border-[var(--surface-border)] p-3">
            <TextField
              id="exp-var-control"
              label="Control variant name"
              value={values.controlName}
              onChange={set("controlName")}
              error={editor.errors["variants.0.name"]}
            />
            <TextField
              id="exp-var-control-desc"
              label="Control description"
              value={values.controlDescription}
              onChange={set("controlDescription")}
            />
            <TextField
              id="exp-var-treatment"
              label="Test variant name"
              value={values.variantName}
              onChange={set("variantName")}
              error={editor.errors["variants.1.name"]}
            />
            <TextField
              id="exp-var-treatment-desc"
              label="Test variant description"
              value={values.variantDescription}
              onChange={set("variantDescription")}
            />
          </div>
        ) : null}
      </form>
    </EditorModal>
  );
}

function ExperimentResultsDialog({
  experiment,
  onClose,
}: {
  experiment: MarketingExperiment;
  onClose: () => void;
}) {
  const editor = useEditorState();
  const query = useExperimentResults(experiment.id);
  const upsertVariants = useUpsertExperimentVariants();
  const [variantForm, setVariantForm] = useState({
    name: "",
    description: "",
    visitors: "0",
    conversions: "0",
  });
  const set = (field: keyof typeof variantForm) => (value: string) => {
    setVariantForm((prev) => ({ ...prev, [field]: value }));
    editor.clearField(field);
  };

  async function handleVariantSave(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const visitorsNum = Number(variantForm.visitors);
    const conversionsNum = Number(variantForm.conversions);
    const payload = {
      variants: [
        {
          name: variantForm.name,
          ...(variantForm.description.trim()
            ? { description: variantForm.description.trim() }
            : {}),
          visitors: visitorsNum,
          conversions: conversionsNum,
        },
      ],
    };
    const parsed = parsePayload(UpsertExperimentVariantsInputSchema, payload);
    if (!parsed.ok) {
      const nextErrors: FieldErrors = {};
      if (parsed.errors["variants.0.name"]) nextErrors.name = parsed.errors["variants.0.name"];
      if (parsed.errors["variants.0.visitors"])
        nextErrors.visitors = parsed.errors["variants.0.visitors"];
      if (parsed.errors["variants.0.conversions"])
        nextErrors.conversions = parsed.errors["variants.0.conversions"];
      editor.setErrors(nextErrors);
      return;
    }
    try {
      await upsertVariants.mutateAsync({ id: experiment.id, payload });
      editor.toast.push("Variant saved.");
      setVariantForm({ name: "", description: "", visitors: "0", conversions: "0" });
    } catch (error) {
      editor.handleError(error);
    }
  }

  return (
    <Modal
      open
      title={`Results & variants: ${experiment.title}`}
      description="Recorded arm variants and append-only statistical evaluations."
      onClose={onClose}
    >
      {query.isPending ? (
        <LoadingState label="Loading experiment history…" />
      ) : query.isError ? (
        <ErrorState message="Could not load experiment history." />
      ) : (
        <div className="space-y-6">
          <div>
            <h2 className="text-sm font-semibold">Variants</h2>
            {query.data.variants.length === 0 ? (
              <p className="mt-1 text-xs text-[var(--text-muted)]">No variants defined yet.</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {query.data.variants.map((variant) => (
                  <li
                    key={variant.id}
                    className="border border-[var(--surface-border)] p-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{variant.name}</span>
                      <span>
                        {variant.conversions} / {variant.visitors} (
                        {variant.visitors > 0
                          ? formatMetricValue(variant.conversions / variant.visitors, "ratio")
                          : "—"}
                        )
                      </span>
                    </div>
                    {variant.description ? (
                      <p className="mt-0.5 text-[var(--text-muted)]">{variant.description}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}

            <form
              noValidate
              className="mt-3 space-y-3 border border-[var(--surface-border)] p-3"
              onSubmit={(e) => void handleVariantSave(e)}
            >
              <p className="text-xs font-semibold">Add or update variant</p>
              <ErrorBanner message={editor.banner} />
              <div className="grid grid-cols-2 gap-2">
                <TextField
                  id="variant-name"
                  label="Variant name"
                  required
                  value={variantForm.name}
                  onChange={set("name")}
                  error={editor.errors.name}
                  placeholder="e.g. variant_b"
                />
                <TextField
                  id="variant-desc"
                  label="Description"
                  value={variantForm.description}
                  onChange={set("description")}
                />
                <TextField
                  id="variant-visitors"
                  label="Visitors"
                  type="number"
                  value={variantForm.visitors}
                  onChange={set("visitors")}
                  error={editor.errors.visitors}
                />
                <TextField
                  id="variant-conversions"
                  label="Conversions"
                  type="number"
                  value={variantForm.conversions}
                  onChange={set("conversions")}
                  error={editor.errors.conversions}
                />
              </div>
              <Button type="submit" variant="secondary" loading={upsertVariants.isPending}>
                {upsertVariants.isPending ? "Saving variant…" : "Save variant"}
              </Button>
            </form>
          </div>

          <div>
            <h2 className="text-sm font-semibold">Evaluation history</h2>
            {query.data.results.length === 0 ? (
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                No results recorded for this experiment yet.
              </p>
            ) : (
              <ul className="mt-2 space-y-2">
                {query.data.results.map((res) => (
                  <li key={res.id} className="border border-[var(--surface-border)] p-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">
                        Control{" "}
                        {res.controlRate !== null
                          ? formatMetricValue(res.controlRate, "ratio")
                          : "—"}{" "}
                        vs Variant{" "}
                        {res.variantRate !== null
                          ? formatMetricValue(res.variantRate, "ratio")
                          : "—"}
                      </span>
                      <span
                        className={
                          res.significant
                            ? "font-semibold text-emerald-700 dark:text-emerald-300"
                            : "text-[var(--text-muted)]"
                        }
                      >
                        {res.significant
                          ? "Significant (p < 0.05)"
                          : res.pValue === null
                            ? "Sample insufficient for significance"
                            : "Not statistically significant"}
                      </span>
                    </div>
                    <p className="mt-1 text-[var(--text-muted)]">
                      Lift:{" "}
                      {res.relativeLift !== null
                        ? formatMetricValue(res.relativeLift, "ratio")
                        : "—"}{" "}
                      · p={res.pValue ?? "—"} · n={res.sampleSize} · {res.method} ·{" "}
                      {res.createdAt.slice(0, 10)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

function RecordResultsDialog({
  experiment,
  onClose,
}: {
  experiment: MarketingExperiment;
  onClose: () => void;
}) {
  const editor = useEditorState();
  const record = useRecordExperimentResults();
  const [values, setValues] = useState({
    controlVisitors: "",
    controlConversions: "",
    variantVisitors: "",
    variantConversions: "",
    conclusion: "",
    nextAction: "",
  });
  const set = (field: keyof typeof values) => (value: string) => {
    setValues((prev) => ({ ...prev, [field]: value }));
    editor.clearField(field);
  };
  async function handleSubmit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const payload: Record<string, unknown> = {
      control: {
        visitors: Number(values.controlVisitors),
        conversions: Number(values.controlConversions),
      },
      variant: {
        visitors: Number(values.variantVisitors),
        conversions: Number(values.variantConversions),
      },
      ...(values.conclusion ? { conclusion: values.conclusion } : {}),
      ...(values.nextAction ? { nextAction: values.nextAction } : {}),
    };
    const parsed = parsePayload(RecordExperimentResultsInputSchema, payload);
    if (!parsed.ok) {
      editor.setErrors(parsed.errors);
      return;
    }
    try {
      const recorded = await record.mutateAsync({ id: experiment.id, payload });
      const rate = recorded.result.variantRate;
      editor.toast.push(
        rate === null
          ? "Results recorded."
          : `Results recorded: variant rate ${formatMetricValue(rate, "ratio")}, p=${String(recorded.result.pValue ?? "—")}.`,
      );
      onClose();
    } catch (error) {
      editor.handleError(error);
    }
  }
  return (
    <EditorModal
      title={`Record results: ${experiment.title}`}
      description="Counts are stored as supplied; lift and significance are computed when sample assumptions hold."
      saving={record.isPending}
      submitLabel="Record results"
      onClose={onClose}
    >
      <form
        id="analytics-editor-form"
        noValidate
        className="space-y-4"
        onSubmit={(e) => void handleSubmit(e)}
      >
        <ErrorBanner message={editor.banner} />
        <div className="grid grid-cols-2 gap-3">
          <TextField
            id="res-control-visitors"
            label="Control visitors"
            required
            type="number"
            value={values.controlVisitors}
            onChange={set("controlVisitors")}
            error={editor.errors["control.visitors"]}
          />
          <TextField
            id="res-control-conversions"
            label="Control conversions"
            required
            type="number"
            value={values.controlConversions}
            onChange={set("controlConversions")}
            error={editor.errors["control.conversions"]}
          />
          <TextField
            id="res-variant-visitors"
            label="Variant visitors"
            required
            type="number"
            value={values.variantVisitors}
            onChange={set("variantVisitors")}
            error={editor.errors["variant.visitors"]}
          />
          <TextField
            id="res-variant-conversions"
            label="Variant conversions"
            required
            type="number"
            value={values.variantConversions}
            onChange={set("variantConversions")}
            error={editor.errors["variant.conversions"]}
          />
        </div>
        <TextField
          id="res-conclusion"
          label="Conclusion"
          textarea
          rows={2}
          value={values.conclusion}
          onChange={set("conclusion")}
          error={editor.errors.conclusion}
        />
        <TextField
          id="res-next"
          label="Next action"
          value={values.nextAction}
          onChange={set("nextAction")}
          error={editor.errors.nextAction}
        />
      </form>
    </EditorModal>
  );
}

function MetricFormDialog({
  projects,
  onClose,
}: {
  projects: MarketingProject[];
  onClose: () => void;
}) {
  const editor = useEditorState();
  const createMetric = useCreateMetric();
  const [values, setValues] = useState({
    metricKey: "visitors",
    value: "",
    periodStart: "",
    periodEnd: "",
    source: "",
    calculationMethod: "",
    dataKind: "actual",
    completeness: "complete",
    projectId: "",
  });
  const set = (field: keyof typeof values) => (value: string) => {
    setValues((prev) => ({ ...prev, [field]: value }));
    editor.clearField(field);
  };
  async function handleSubmit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const payload: Record<string, unknown> = {
      metricKey: values.metricKey,
      value: Number(values.value),
      periodStart: values.periodStart,
      periodEnd: values.periodEnd,
      source: values.source,
      calculationMethod: values.calculationMethod,
      dataKind: values.dataKind,
      completeness: values.completeness,
      ...(values.projectId ? { projectId: values.projectId } : {}),
    };
    const parsed = parsePayload(CreateMetricInputSchema, payload);
    if (!parsed.ok) {
      editor.setErrors(parsed.errors);
      return;
    }
    try {
      await createMetric.mutateAsync(payload);
      editor.toast.push("Metric recorded.");
      onClose();
    } catch (error) {
      editor.handleError(error);
    }
  }
  return (
    <EditorModal
      title="Record a metric"
      saving={createMetric.isPending}
      submitLabel="Record metric"
      onClose={onClose}
    >
      <form
        id="analytics-editor-form"
        noValidate
        className="space-y-4"
        onSubmit={(e) => void handleSubmit(e)}
      >
        <ErrorBanner message={editor.banner} />
        <SelectField
          id="metric-key"
          label="Metric"
          required
          value={values.metricKey}
          onChange={set("metricKey")}
          error={editor.errors.metricKey}
        >
          {METRIC_KEYS.map((key) => (
            <option key={key} value={key}>
              {METRIC_LABELS[key]} ({METRIC_UNITS[key]})
            </option>
          ))}
        </SelectField>
        <TextField
          id="metric-value"
          label="Value"
          required
          type="number"
          value={values.value}
          onChange={set("value")}
          error={editor.errors.value}
          hint={METRIC_CONTRACTS[values.metricKey as MetricKey].formula}
        />
        <div className="grid grid-cols-2 gap-3">
          <TextField
            id="metric-from"
            label="Period from"
            required
            type="date"
            value={values.periodStart}
            onChange={set("periodStart")}
            error={editor.errors.periodStart}
          />
          <TextField
            id="metric-to"
            label="Period to"
            required
            type="date"
            value={values.periodEnd}
            onChange={set("periodEnd")}
            error={editor.errors.periodEnd}
          />
        </div>
        <TextField
          id="metric-source"
          label="Source"
          required
          value={values.source}
          onChange={set("source")}
          error={editor.errors.source}
          hint="e.g. GA4 export, billing system, manual count"
        />
        <TextField
          id="metric-method"
          label="Calculation method"
          required
          value={values.calculationMethod}
          onChange={set("calculationMethod")}
          error={editor.errors.calculationMethod}
        />
        <SelectField
          id="metric-kind"
          label="Data kind"
          value={values.dataKind}
          onChange={set("dataKind")}
          error={editor.errors.dataKind}
        >
          <option value="actual">Actual (measured)</option>
          <option value="estimated">Estimated</option>
          <option value="manual_entry">Manually entered</option>
        </SelectField>
        <SelectField
          id="metric-completeness"
          label="Completeness"
          value={values.completeness}
          onChange={set("completeness")}
          error={editor.errors.completeness}
        >
          <option value="complete">Complete</option>
          <option value="partial">Partial</option>
        </SelectField>
        {projects.length > 0 ? (
          <SelectField
            id="metric-project"
            label="Project (optional)"
            value={values.projectId}
            onChange={set("projectId")}
            error={editor.errors.projectId}
          >
            <option value="">None</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </SelectField>
        ) : null}
      </form>
    </EditorModal>
  );
}

function ChannelFormDialog({ onClose }: { onClose: () => void }) {
  const editor = useEditorState();
  const upsertChannel = useUpsertChannel();
  const [values, setValues] = useState({
    channel: "",
    periodStart: "",
    periodEnd: "",
    spend: "",
    impressions: "",
    clicks: "",
    conversions: "",
    revenue: "",
    source: "",
    dataKind: "actual",
  });
  const set = (field: keyof typeof values) => (value: string) => {
    setValues((prev) => ({ ...prev, [field]: value }));
    editor.clearField(field);
  };
  async function handleSubmit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const numOrUndef = (v: string) => (v.trim() === "" ? undefined : Number(v));
    const intOrUndef = (v: string) => (v.trim() === "" ? undefined : Math.round(Number(v)));
    const payload: Record<string, unknown> = {
      channel: values.channel,
      periodStart: values.periodStart,
      periodEnd: values.periodEnd,
      source: values.source,
      dataKind: values.dataKind,
      ...(numOrUndef(values.spend) !== undefined ? { spend: numOrUndef(values.spend) } : {}),
      ...(intOrUndef(values.impressions) !== undefined
        ? { impressions: intOrUndef(values.impressions) }
        : {}),
      ...(intOrUndef(values.clicks) !== undefined ? { clicks: intOrUndef(values.clicks) } : {}),
      ...(intOrUndef(values.conversions) !== undefined
        ? { conversions: intOrUndef(values.conversions) }
        : {}),
      ...(numOrUndef(values.revenue) !== undefined ? { revenue: numOrUndef(values.revenue) } : {}),
    };
    const parsed = parsePayload(UpsertChannelPerformanceInputSchema, payload);
    if (!parsed.ok) {
      editor.setErrors(parsed.errors);
      return;
    }
    try {
      await upsertChannel.mutateAsync(payload);
      editor.toast.push("Channel performance saved.");
      onClose();
    } catch (error) {
      editor.handleError(error);
    }
  }
  return (
    <EditorModal
      title="Record channel performance"
      saving={upsertChannel.isPending}
      submitLabel="Save channel"
      onClose={onClose}
    >
      <form
        id="analytics-editor-form"
        noValidate
        className="space-y-4"
        onSubmit={(e) => void handleSubmit(e)}
      >
        <ErrorBanner message={editor.banner} />
        <TextField
          id="channel-name"
          label="Channel"
          required
          value={values.channel}
          onChange={set("channel")}
          error={editor.errors.channel}
          placeholder="e.g. search, linkedin"
        />
        <div className="grid grid-cols-2 gap-3">
          <TextField
            id="channel-from"
            label="Period from"
            required
            type="date"
            value={values.periodStart}
            onChange={set("periodStart")}
            error={editor.errors.periodStart}
          />
          <TextField
            id="channel-to"
            label="Period to"
            required
            type="date"
            value={values.periodEnd}
            onChange={set("periodEnd")}
            error={editor.errors.periodEnd}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextField
            id="channel-spend"
            label="Spend"
            type="number"
            value={values.spend}
            onChange={set("spend")}
            error={editor.errors.spend}
          />
          <TextField
            id="channel-revenue"
            label="Revenue"
            type="number"
            value={values.revenue}
            onChange={set("revenue")}
            error={editor.errors.revenue}
          />
          <TextField
            id="channel-impressions"
            label="Impressions"
            type="number"
            value={values.impressions}
            onChange={set("impressions")}
            error={editor.errors.impressions}
          />
          <TextField
            id="channel-clicks"
            label="Clicks"
            type="number"
            value={values.clicks}
            onChange={set("clicks")}
            error={editor.errors.clicks}
          />
          <TextField
            id="channel-conversions"
            label="Conversions"
            type="number"
            value={values.conversions}
            onChange={set("conversions")}
            error={editor.errors.conversions}
          />
        </div>
        <TextField
          id="channel-source"
          label="Source"
          required
          value={values.source}
          onChange={set("source")}
          error={editor.errors.source}
        />
        <SelectField
          id="channel-kind"
          label="Data kind"
          value={values.dataKind}
          onChange={set("dataKind")}
          error={editor.errors.dataKind}
        >
          <option value="actual">Actual (measured)</option>
          <option value="estimated">Estimated</option>
          <option value="manual_entry">Manually entered</option>
        </SelectField>
      </form>
    </EditorModal>
  );
}

function BusinessCalculatorDialog({ onClose }: { onClose: () => void }) {
  const editor = useEditorState();
  const calc = useCalculateMetrics();
  const [values, setValues] = useState({
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    completeness: "complete",
    spend: "",
    newCustomers: "",
    revenue: "",
    activeCustomers: "",
    arpu: "",
    grossMargin: "",
    startingCustomers: "",
    churnedCustomers: "",
    mrr: "",
    visitors: "",
    leads: "",
    conversions: "",
  });
  const set = (field: keyof typeof values) => (value: string) => {
    setValues((prev) => ({ ...prev, [field]: value }));
    editor.clearField(field);
  };

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const optNum = (v: string) => (v.trim() === "" ? undefined : Number(v));
    const optInt = (v: string) => (v.trim() === "" ? undefined : Math.round(Number(v)));
    const payload: Record<string, unknown> = {
      periodStart: values.periodStart,
      periodEnd: values.periodEnd,
      completeness: values.completeness,
      ...(optNum(values.spend) !== undefined ? { spend: optNum(values.spend) } : {}),
      ...(optNum(values.newCustomers) !== undefined
        ? { newCustomers: optNum(values.newCustomers) }
        : {}),
      ...(optNum(values.revenue) !== undefined ? { revenue: optNum(values.revenue) } : {}),
      ...(optNum(values.activeCustomers) !== undefined
        ? { activeCustomers: optNum(values.activeCustomers) }
        : {}),
      ...(optNum(values.arpu) !== undefined ? { arpu: optNum(values.arpu) } : {}),
      ...(optNum(values.grossMargin) !== undefined
        ? { grossMargin: optNum(values.grossMargin) }
        : {}),
      ...(optNum(values.startingCustomers) !== undefined
        ? { startingCustomers: optNum(values.startingCustomers) }
        : {}),
      ...(optNum(values.churnedCustomers) !== undefined
        ? { churnedCustomers: optNum(values.churnedCustomers) }
        : {}),
      ...(optNum(values.mrr) !== undefined ? { mrr: optNum(values.mrr) } : {}),
      ...(optInt(values.visitors) !== undefined ? { visitors: optInt(values.visitors) } : {}),
      ...(optInt(values.leads) !== undefined ? { leads: optInt(values.leads) } : {}),
      ...(optInt(values.conversions) !== undefined
        ? { conversions: optInt(values.conversions) }
        : {}),
    };
    const parsed = parsePayload(BusinessMetricsCalculationInputSchema, payload);
    if (!parsed.ok) {
      editor.setErrors(parsed.errors);
      return;
    }
    try {
      await calc.mutateAsync(payload);
    } catch (error) {
      editor.handleError(error);
    }
  }

  return (
    <EditorModal
      title="Calculate business intelligence metrics"
      description="Computes CAC, LTV, MRR, ARR, churn, retention, conversion, and ROAS strictly from matching complete inputs."
      saving={calc.isPending}
      submitLabel="Calculate"
      onClose={onClose}
    >
      <form
        id="analytics-editor-form"
        noValidate
        className="space-y-4"
        onSubmit={(e) => void handleSubmit(e)}
      >
        <ErrorBanner message={editor.banner} />
        <div className="grid grid-cols-3 gap-2">
          <TextField
            id="calc-start"
            label="Period from"
            required
            type="date"
            value={values.periodStart}
            onChange={set("periodStart")}
            error={editor.errors.periodStart}
          />
          <TextField
            id="calc-end"
            label="Period to"
            required
            type="date"
            value={values.periodEnd}
            onChange={set("periodEnd")}
            error={editor.errors.periodEnd}
          />
          <SelectField
            id="calc-completeness"
            label="Completeness"
            value={values.completeness}
            onChange={set("completeness")}
          >
            <option value="complete">Complete</option>
            <option value="partial">Partial</option>
          </SelectField>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextField
            id="calc-spend"
            label="Acquisition spend ($)"
            type="number"
            value={values.spend}
            onChange={set("spend")}
            error={editor.errors.spend}
          />
          <TextField
            id="calc-new-customers"
            label="New customers"
            type="number"
            value={values.newCustomers}
            onChange={set("newCustomers")}
            error={editor.errors.newCustomers}
          />
          <TextField
            id="calc-active-customers"
            label="Active customers"
            type="number"
            value={values.activeCustomers}
            onChange={set("activeCustomers")}
          />
          <TextField
            id="calc-arpu"
            label="ARPU ($/mo)"
            type="number"
            value={values.arpu}
            onChange={set("arpu")}
          />
          <TextField
            id="calc-margin"
            label="Gross margin (0-1)"
            type="number"
            value={values.grossMargin}
            onChange={set("grossMargin")}
            error={editor.errors.grossMargin}
          />
          <TextField
            id="calc-starting-customers"
            label="Starting customers"
            type="number"
            value={values.startingCustomers}
            onChange={set("startingCustomers")}
          />
          <TextField
            id="calc-churned-customers"
            label="Churned customers"
            type="number"
            value={values.churnedCustomers}
            onChange={set("churnedCustomers")}
            error={editor.errors.churnedCustomers}
          />
          <TextField
            id="calc-revenue"
            label="Period revenue ($)"
            type="number"
            value={values.revenue}
            onChange={set("revenue")}
          />
          <TextField
            id="calc-visitors"
            label="Visitors"
            type="number"
            value={values.visitors}
            onChange={set("visitors")}
          />
          <TextField
            id="calc-conversions"
            label="Conversions"
            type="number"
            value={values.conversions}
            onChange={set("conversions")}
            error={editor.errors.conversions}
          />
        </div>
        {calc.data ? (
          <div className="space-y-2 border border-[var(--surface-border)] p-3 text-xs">
            <p className="font-semibold">Calculated output</p>
            {calc.data.warnings.map((w) => (
              <p key={w} className="text-amber-700 dark:text-amber-300">
                {w}
              </p>
            ))}
            {Object.values(calc.data.metrics).map((entry) => (
              <div key={entry.key} className="flex items-center justify-between gap-2">
                <span>
                  {entry.label}:{" "}
                  <span className="font-semibold">
                    {entry.value !== null
                      ? formatMetricValue(entry.value, entry.unit)
                      : `Unavailable (${entry.missingInputs.join(", ")})`}
                  </span>
                </span>
                <ProvenanceBadge status={entry.status} dataKind={entry.dataKind} />
              </div>
            ))}
          </div>
        ) : null}
      </form>
    </EditorModal>
  );
}

function MetricContractsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal
      open
      title="Metric calculation contracts"
      description="Required inputs, formulas, units, completeness rules, and limitations for every metric."
      onClose={onClose}
    >
      <ul className="max-h-96 space-y-3 overflow-y-auto pr-1 text-xs">
        {METRIC_KEYS.map((key) => {
          const c = METRIC_CONTRACTS[key];
          return (
            <li key={key} className="border border-[var(--surface-border)] p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  {c.label} ({c.unit})
                </span>
                <span className="bg-[var(--surface-bg)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
                  {c.calculationCategory === "calculated_when_inputs_present"
                    ? "Calculated when inputs present"
                    : "User-recorded"}
                </span>
              </div>
              <p className="mt-1">
                <span className="font-medium">Formula:</span> {c.formula}
              </p>
              <p className="text-[var(--text-muted)]">
                Required inputs: {c.requiredInputs.join("; ")} · Policy: {c.periodPolicy}
              </p>
              <p className="text-[var(--text-muted)]">
                Completeness: {c.completenessRequirement} · Source: {c.dataSource}
              </p>
              <p className="text-[var(--text-muted)]">Limitations: {c.limitations}</p>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
