import { useMemo, useState } from "react";
import type {
  WorkflowDefinitionSummary,
  WorkflowRun,
  WorkflowStatus,
  WorkflowTask,
  WorkflowType,
} from "@outpost/shared";
import { Button } from "../components/ui/Button.js";
import { FieldError, TextField, inputClass, inputOk } from "../components/ui/Field.js";
import { Modal } from "../components/ui/Modal.js";
import { SectionCard } from "../components/ui/Section.js";
import { EmptyState, ErrorState, LoadingState } from "../components/ui/States.js";
import { useToast } from "../components/ui/toastContext.js";
import { usePermissions } from "../lib/usePermissions.js";
import {
  useCancelWorkflow,
  usePauseWorkflow,
  useResumeWorkflow,
  useStartWorkflow,
  useWorkflowDefinitions,
  useWorkflowResults,
  useWorkflowRunDetail,
  useWorkflowRuns,
} from "../lib/useWorkflows.js";
import { OnboardingApiError } from "../lib/workflowsApi.js";

const TERMINAL_STATUSES = new Set<WorkflowStatus>(["completed", "failed", "cancelled"]);

function statusTone(status: string): string {
  switch (status) {
    case "completed":
    case "succeeded":
      return "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300";
    case "running":
      return "border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300";
    case "awaiting_approval":
      return "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300";
    case "paused":
    case "planned":
    case "created":
    case "pending":
      return "border-[var(--surface-border)] bg-[var(--surface-bg)] text-[var(--text-muted)]";
    case "failed":
      return "border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300";
    default:
      return "border-[var(--surface-border)] bg-[var(--surface-bg)] text-[var(--text-muted)]";
  }
}

function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex items-center border px-2 py-0.5 text-xs font-medium capitalize ${statusTone(status)}`}
    >
      {status.replace(/_/g, " ")}
    </span>
  );
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "Not yet";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString();
}

function definitionLabel(
  definitions: WorkflowDefinitionSummary[] | undefined,
  type: WorkflowType,
): string {
  return definitions?.find((item) => item.type === type)?.label ?? type.replace(/_/g, " ");
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof OnboardingApiError) return error.message;
  if (error instanceof Error) return error.message;
  return fallback;
}

function StartWorkflowDialog({
  open,
  definitions,
  onClose,
  onStarted,
}: {
  open: boolean;
  definitions: WorkflowDefinitionSummary[];
  onClose: () => void;
  onStarted: (runId: string) => void;
}) {
  const { push } = useToast();
  const startMutation = useStartWorkflow();
  const defaultType = definitions[0]?.type ?? "market_opportunity_analysis";

  const [workflowType, setWorkflowType] = useState<WorkflowType>(defaultType);
  const [topic, setTopic] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [maxAttempts, setMaxAttempts] = useState("2");
  const [extraJson, setExtraJson] = useState("{}");
  const [startImmediately, setStartImmediately] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [jsonError, setJsonError] = useState<string | null>(null);

  const selectedDef = definitions.find((d) => d.type === workflowType) ?? definitions[0];
  const resolvedWorkflowType = selectedDef?.type ?? workflowType;

  async function handleSubmit() {
    setFormError(null);
    setJsonError(null);

    let parsedExtra: Record<string, unknown> = {};
    const trimmedJson = extraJson.trim();
    if (trimmedJson !== "") {
      try {
        const candidate: unknown = JSON.parse(trimmedJson);
        if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
          setJsonError("Input JSON must be an object (e.g. {}).");
          return;
        }
        parsedExtra = candidate as Record<string, unknown>;
      } catch {
        setJsonError("Input JSON is not valid JSON.");
        return;
      }
    }

    const attemptsNum = Number(maxAttempts);
    if (!Number.isInteger(attemptsNum) || attemptsNum < 1 || attemptsNum > 5) {
      setFormError("Max attempts per task must be a whole number from 1 to 5.");
      return;
    }

    const mergedInput: Record<string, unknown> = {
      ...parsedExtra,
      ...(topic.trim() !== "" ? { topic: topic.trim() } : {}),
    };

    try {
      const created = await startMutation.mutateAsync({
        workflowType: resolvedWorkflowType,
        input: mergedInput,
        ...(idempotencyKey.trim() !== "" ? { idempotencyKey: idempotencyKey.trim() } : {}),
        maxAttemptsPerTask: attemptsNum,
        start: startImmediately,
      });
      push(startImmediately ? "Workflow started" : "Workflow planned", "success");
      onStarted(created.run.id);
      onClose();
    } catch (error) {
      setFormError(errorMessage(error, "Could not start workflow."));
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={startMutation.isPending}
      title="Start marketing workflow"
      description="Create a durable persisted workflow run over the five registered specialist pipelines."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={startMutation.isPending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="start-workflow-form"
            loading={startMutation.isPending}
          >
            {startImmediately ? "Start workflow" : "Create planned run"}
          </Button>
        </>
      }
    >
      <form
        id="start-workflow-form"
        onSubmit={(event) => {
          event.preventDefault();
          void handleSubmit();
        }}
        className="space-y-4"
      >
        {formError ? <ErrorState message={formError} /> : null}

        <label className="block text-sm font-medium" htmlFor="wf-type">
          Workflow definition
          <select
            id="wf-type"
            value={resolvedWorkflowType}
            onChange={(e) => {
              setWorkflowType(e.target.value as WorkflowType);
            }}
            className={`${inputClass} ${inputOk}`}
          >
            {definitions.map((def) => (
              <option key={def.type} value={def.type}>
                {def.label}
              </option>
            ))}
          </select>
        </label>

        {selectedDef ? (
          <div className="border border-[var(--surface-border)] bg-[var(--surface-bg)] p-3 text-xs">
            <p className="text-[var(--text-primary)]">{selectedDef.description}</p>
            <p className="mt-2 font-medium text-[var(--text-muted)]">
              Steps ({String(selectedDef.steps.length)}):{" "}
              {selectedDef.steps.map((s) => s.key).join(" -> ")}
              {selectedDef.hasApprovalCheckpoint ? " (includes human review gate)" : ""}
            </p>
          </div>
        ) : null}

        <TextField
          id="wf-topic"
          label="Focus topic (optional)"
          value={topic}
          onChange={setTopic}
          placeholder="e.g. Q1 enterprise launch messaging"
          hint="Used by memory retrieval and contextual steps when provided."
        />

        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            id="wf-idempotency"
            label="Idempotency key (optional)"
            value={idempotencyKey}
            onChange={setIdempotencyKey}
            placeholder="e.g. q1-launch-gtm"
            hint="Prevents duplicate runs for identical submissions."
          />
          <TextField
            id="wf-max-attempts"
            label="Max attempts per task (1–5)"
            type="number"
            value={maxAttempts}
            onChange={setMaxAttempts}
            hint="Retries use bounded exponential backoff."
          />
        </div>

        <label className="block text-sm font-medium" htmlFor="wf-extra-json">
          Additional structured input (JSON)
          <textarea
            id="wf-extra-json"
            rows={3}
            value={extraJson}
            onChange={(e) => {
              setExtraJson(e.target.value);
            }}
            className={`${inputClass} ${jsonError ? "border-red-500 bg-[var(--surface-card)]" : inputOk} font-mono text-xs`}
          />
          <FieldError id="wf-extra-json-error" message={jsonError ?? undefined} />
        </label>

        <label className="flex items-center gap-2 text-sm" htmlFor="wf-start-now">
          <input
            id="wf-start-now"
            type="checkbox"
            checked={startImmediately}
            onChange={(e) => {
              setStartImmediately(e.target.checked);
            }}
          />
          Start execution immediately
        </label>
      </form>
    </Modal>
  );
}

function TaskDetailRow({ task, maxAttempts }: { task: WorkflowTask; maxAttempts: number }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <li className="border border-[var(--surface-border)] bg-[var(--surface-bg)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm font-semibold">{task.stepKey}</span>
          <StatusBadge status={task.status} />
          <span className="text-xs text-[var(--text-muted)]">
            {task.specialistId ?? "internal"} · {task.taskType}
          </span>
        </div>
        <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
          <span>
            Attempts: {String(task.attempts)}/{String(maxAttempts)}
          </span>
          <Button
            variant="ghost"
            aria-expanded={expanded}
            onClick={() => {
              setExpanded((prev) => !prev);
            }}
            className="px-2 py-1 text-xs"
          >
            {expanded ? "Hide details" : "Task details"}
          </Button>
        </div>
      </div>

      {task.dependsOn.length > 0 ? (
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          Depends on: <span className="font-mono">{task.dependsOn.join(", ")}</span>
        </p>
      ) : null}

      {task.errorMessage ? (
        <p className="mt-1 text-xs font-medium text-[var(--text-error)]">{task.errorMessage}</p>
      ) : null}

      {expanded ? (
        <div className="mt-3 space-y-3 border-t border-[var(--surface-border)] pt-3 text-xs">
          <div className="grid gap-2 text-[var(--text-muted)] sm:grid-cols-2">
            <div>Started: {formatDateTime(task.startedAt)}</div>
            <div>Finished: {formatDateTime(task.finishedAt)}</div>
          </div>

          <div>
            <p className="font-medium text-[var(--text-primary)]">Structured input</p>
            <pre className="mt-1 max-h-40 overflow-auto border border-[var(--surface-border)] bg-[var(--surface-card)] p-2 font-mono text-[11px]">
              {JSON.stringify(task.structuredInput, null, 2)}
            </pre>
          </div>

          {task.output ? (
            <div className="space-y-2">
              {task.output.recommendations.length > 0 ? (
                <div>
                  <p className="font-medium text-[var(--text-primary)]">Recommendations</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[var(--text-primary)]">
                    {task.output.recommendations.map((rec) => (
                      <li key={rec}>{rec}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {task.output.limitations.length > 0 ? (
                <div>
                  <p className="font-medium text-amber-700 dark:text-amber-300">Limitations</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-amber-700 dark:text-amber-300">
                    {task.output.limitations.map((lim) => (
                      <li key={lim}>{lim}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <div>
                <p className="font-medium text-[var(--text-primary)]">Structured output</p>
                <pre className="mt-1 max-h-56 overflow-auto border border-[var(--surface-border)] bg-[var(--surface-card)] p-2 font-mono text-[11px]">
                  {JSON.stringify(task.output.structuredOutput, null, 2)}
                </pre>
              </div>
            </div>
          ) : (
            <p className="text-[var(--text-muted)]">No output recorded yet.</p>
          )}
        </div>
      ) : null}
    </li>
  );
}

function RunInspector({
  runId,
  definitions,
}: {
  runId: string;
  definitions: WorkflowDefinitionSummary[];
}) {
  const { push } = useToast();
  const { canWrite } = usePermissions();
  const detailQuery = useWorkflowRunDetail(runId);
  const pauseMutation = usePauseWorkflow();
  const resumeMutation = useResumeWorkflow();
  const cancelMutation = useCancelWorkflow();

  const [showResults, setShowResults] = useState(false);
  const [approvalNote, setApprovalNote] = useState("");
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const detail = detailQuery.data;
  const run = detail?.run;
  const resultsQuery = useWorkflowResults(runId, showResults || run?.status === "completed");

  if (detailQuery.isPending) {
    return <LoadingState label="Loading workflow run…" />;
  }
  if (detailQuery.isError) {
    return (
      <ErrorState
        message={errorMessage(detailQuery.error, "Could not load workflow run.")}
        onRetry={() => void detailQuery.refetch()}
      />
    );
  }
  if (!detail) return null;

  const { tasks, auditLogs = [] } = detail;
  const maxAttempts = detail.run.maxAttemptsPerTask ?? 2;
  const totalSteps = tasks.length;
  const succeededSteps = tasks.filter((t) => t.status === "succeeded").length;
  const progressPercent = totalSteps > 0 ? Math.round((succeededSteps / totalSteps) * 100) : 0;
  const awaitingGate = tasks.find((t) => t.status === "awaiting_approval");
  const isTerminal = TERMINAL_STATUSES.has(detail.run.status);
  const canPause =
    detail.run.status === "running" ||
    detail.run.status === "planned" ||
    detail.run.status === "created";
  const canResume =
    detail.run.status === "paused" ||
    detail.run.status === "planned" ||
    detail.run.status === "created";
  const busy = pauseMutation.isPending || resumeMutation.isPending || cancelMutation.isPending;

  async function handlePause() {
    setActionError(null);
    try {
      await pauseMutation.mutateAsync(runId);
      push("Workflow paused", "success");
    } catch (error) {
      setActionError(errorMessage(error, "Could not pause workflow."));
    }
  }

  async function handleResume() {
    setActionError(null);
    try {
      await resumeMutation.mutateAsync({ runId });
      push("Workflow resumed", "success");
    } catch (error) {
      setActionError(errorMessage(error, "Could not resume workflow."));
    }
  }

  async function handleApprovalDecision(approved: boolean) {
    setActionError(null);
    try {
      await resumeMutation.mutateAsync({
        runId,
        approved,
        ...(approvalNote.trim() !== "" ? { note: approvalNote.trim() } : {}),
      });
      setApprovalNote("");
      push(approved ? "Approval checkpoint granted" : "Workflow rejected and cancelled", "success");
    } catch (error) {
      setActionError(errorMessage(error, "Could not submit approval decision."));
    }
  }

  async function handleConfirmCancel() {
    setActionError(null);
    try {
      await cancelMutation.mutateAsync(runId);
      setCancelConfirmOpen(false);
      push("Workflow cancelled", "success");
    } catch (error) {
      setActionError(errorMessage(error, "Could not cancel workflow."));
    }
  }

  const resultsData = resultsQuery.data;

  return (
    <SectionCard
      title={definitionLabel(definitions, detail.run.workflowType)}
      description={`Run ${detail.run.id}`}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={detail.run.status} />
          {canWrite && canPause ? (
            <Button
              variant="secondary"
              disabled={busy}
              loading={pauseMutation.isPending}
              onClick={() => void handlePause()}
            >
              Pause
            </Button>
          ) : null}
          {canWrite && canResume ? (
            <Button
              variant="primary"
              disabled={busy}
              loading={resumeMutation.isPending}
              onClick={() => void handleResume()}
            >
              Resume
            </Button>
          ) : null}
          {canWrite && !isTerminal ? (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setCancelConfirmOpen(true);
              }}
            >
              Cancel workflow
            </Button>
          ) : null}
        </div>
      }
    >
      <div className="space-y-6">
        {actionError ? <ErrorState message={actionError} /> : null}

        {detail.run.errorMessage ? (
          <div className="border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300">
            {detail.run.errorMessage}
          </div>
        ) : null}

        <div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-medium">
              Step progress: {String(succeededSteps)} of {String(totalSteps)} steps succeeded
            </span>
            <span className="text-xs text-[var(--text-muted)]">
              Max attempts/task: {String(maxAttempts)}
              {detail.run.idempotencyKey ? ` · Key: ${detail.run.idempotencyKey}` : ""}
            </span>
          </div>
          <div
            className="mt-2 h-2 overflow-hidden bg-[var(--surface-border)]"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={totalSteps}
            aria-valuenow={succeededSteps}
            aria-label={`${String(succeededSteps)} of ${String(totalSteps)} workflow tasks succeeded`}
          >
            <div
              className="h-full bg-[var(--accent-orange)] transition-all"
              style={{ width: `${String(progressPercent)}%` }}
            />
          </div>
          <dl className="mt-3 grid gap-2 text-xs text-[var(--text-muted)] sm:grid-cols-3">
            <div>Created: {formatDateTime(detail.run.createdAt)}</div>
            <div>Started: {formatDateTime(detail.run.startedAt)}</div>
            <div>Finished: {formatDateTime(detail.run.finishedAt)}</div>
          </dl>
        </div>

        {detail.run.status === "awaiting_approval" && awaitingGate ? (
          <div className="border border-amber-300 bg-amber-50/70 p-4 dark:border-amber-800 dark:bg-amber-950/40">
            <h3 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
              Approval checkpoint: {awaitingGate.stepKey}
            </h3>
            <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">
              This workflow is paused for human review. Approving records your decision and
              completes the workflow; rejecting cancels the run cleanly without modifying earlier
              completed steps.
            </p>
            {canWrite ? (
              <div className="mt-3 space-y-3">
                <TextField
                  id="wf-approval-note"
                  label="Review note (optional)"
                  value={approvalNote}
                  onChange={setApprovalNote}
                  placeholder="Record approval context or rejection reason"
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    disabled={busy}
                    loading={resumeMutation.isPending}
                    onClick={() => void handleApprovalDecision(true)}
                  >
                    Approve checkpoint
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void handleApprovalDecision(false)}
                  >
                    Reject & cancel run
                  </Button>
                </div>
              </div>
            ) : (
              <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">
                View-only role: a workspace member, admin, or owner must resolve this checkpoint.
              </p>
            )}
          </div>
        ) : null}

        <div>
          <h3 className="text-sm font-semibold">Tasks ({String(tasks.length)})</h3>
          <ul className="mt-2 space-y-2">
            {tasks.map((task) => (
              <TaskDetailRow key={task.id} task={task} maxAttempts={maxAttempts} />
            ))}
          </ul>
        </div>

        <div className="border-t border-[var(--surface-border)] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Workflow results</h3>
            <Button
              variant="secondary"
              onClick={() => {
                setShowResults((prev) => !prev);
              }}
            >
              {showResults ? "Hide results snapshot" : "Load results"}
            </Button>
          </div>
          {showResults || detail.run.status === "completed" ? (
            resultsQuery.isPending ? (
              <div className="mt-2">
                <LoadingState label="Loading results…" />
              </div>
            ) : resultsQuery.isError ? (
              <div className="mt-2">
                <ErrorState
                  message={errorMessage(resultsQuery.error, "Could not load workflow results.")}
                  onRetry={() => void resultsQuery.refetch()}
                />
              </div>
            ) : resultsData ? (
              <div className="mt-2 space-y-2">
                {resultsData.tasks.filter((t) => t.status === "succeeded" && t.output).length ===
                0 ? (
                  <p className="text-xs text-[var(--text-muted)]">
                    No succeeded task deliverables persisted for this run yet.
                  </p>
                ) : (
                  resultsData.tasks
                    .filter((t) => t.status === "succeeded" && t.output)
                    .map((task) => (
                      <div
                        key={task.id}
                        className="border border-[var(--surface-border)] bg-[var(--surface-bg)] p-3 text-xs"
                      >
                        <p className="font-mono font-semibold">{task.stepKey}</p>
                        <pre className="mt-1 max-h-48 overflow-auto font-mono text-[11px]">
                          {JSON.stringify(task.output?.structuredOutput ?? {}, null, 2)}
                        </pre>
                      </div>
                    ))
                )}
              </div>
            ) : null
          ) : null}
        </div>

        <div className="border-t border-[var(--surface-border)] pt-4">
          <h3 className="text-sm font-semibold">Audit log ({String(auditLogs.length)})</h3>
          {auditLogs.length === 0 ? (
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              No audit events recorded for this run yet.
            </p>
          ) : (
            <ul className="mt-2 space-y-1.5 text-xs">
              {auditLogs.map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 border border-[var(--surface-border)] px-3 py-1.5"
                >
                  <span className="font-mono font-medium">{entry.action}</span>
                  <span className="text-[var(--text-muted)]">
                    {formatDateTime(entry.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <Modal
        open={cancelConfirmOpen}
        onClose={() => {
          setCancelConfirmOpen(false);
        }}
        busy={cancelMutation.isPending}
        title="Cancel workflow run?"
        description="Pending and awaiting tasks will be cancelled immediately, and active specialist HTTP calls will be aborted."
        footer={
          <>
            <Button
              variant="secondary"
              disabled={cancelMutation.isPending}
              onClick={() => {
                setCancelConfirmOpen(false);
              }}
            >
              Keep running
            </Button>
            <Button
              variant="primary"
              loading={cancelMutation.isPending}
              onClick={() => void handleConfirmCancel()}
            >
              Confirm cancel
            </Button>
          </>
        }
      >
        <p className="text-sm text-[var(--text-muted)]">
          Already completed task outputs remain inspectable, and cancellation is recorded in the
          audit log.
        </p>
      </Modal>
    </SectionCard>
  );
}

export function WorkflowsPage() {
  const { canWrite } = usePermissions();
  const [statusFilter, setStatusFilter] = useState<WorkflowStatus | "">("");
  const [typeFilter, setTypeFilter] = useState<WorkflowType | "">("");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [startOpen, setStartOpen] = useState(false);

  const filter = useMemo(
    () => ({
      ...(statusFilter !== "" ? { status: statusFilter } : {}),
      ...(typeFilter !== "" ? { workflowType: typeFilter } : {}),
    }),
    [statusFilter, typeFilter],
  );

  const defsQuery = useWorkflowDefinitions();
  const runsQuery = useWorkflowRuns(filter);

  const definitions = defsQuery.data ?? [];
  const runs: WorkflowRun[] = runsQuery.data ?? [];
  const effectiveSelectedId =
    selectedRunId && runs.some((r) => r.id === selectedRunId)
      ? selectedRunId
      : (runs[0]?.id ?? null);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Workflows</h1>
          <p className="mt-1 max-w-prose text-sm text-[var(--text-muted)]">
            Durable multi-specialist workflows with retry backoff, restart recovery, approval
            checkpoints, and full audit history.
          </p>
        </div>
        {canWrite ? (
          <Button
            variant="primary"
            disabled={defsQuery.isPending || defsQuery.isError}
            onClick={() => {
              setStartOpen(true);
            }}
          >
            Start workflow
          </Button>
        ) : null}
      </header>

      <SectionCard
        title="Workflow runs"
        description="Runs persist across restarts and share state between the dashboard and MCP."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs font-medium" htmlFor="wf-filter-type">
              <span className="sr-only">Filter by workflow type</span>
              <select
                id="wf-filter-type"
                aria-label="Filter by workflow type"
                value={typeFilter}
                onChange={(e) => {
                  setTypeFilter(e.target.value as WorkflowType | "");
                }}
                className="border border-[var(--surface-border)] bg-[var(--surface-card)] px-2.5 py-1.5 text-xs"
              >
                <option value="">All workflows</option>
                {definitions.map((def) => (
                  <option key={def.type} value={def.type}>
                    {def.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium" htmlFor="wf-filter-status">
              <span className="sr-only">Filter by status</span>
              <select
                id="wf-filter-status"
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as WorkflowStatus | "");
                }}
                className="border border-[var(--surface-border)] bg-[var(--surface-card)] px-2.5 py-1.5 text-xs"
              >
                <option value="">All statuses</option>
                <option value="running">Running</option>
                <option value="awaiting_approval">Awaiting approval</option>
                <option value="paused">Paused</option>
                <option value="planned">Planned</option>
                <option value="completed">Completed</option>
                <option value="failed">Failed</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </label>
          </div>
        }
      >
        {defsQuery.isError ? (
          <ErrorState
            message={errorMessage(defsQuery.error, "Could not load workflow definitions.")}
            onRetry={() => void defsQuery.refetch()}
          />
        ) : runsQuery.isPending ? (
          <LoadingState label="Loading workflows…" />
        ) : runsQuery.isError ? (
          <ErrorState
            message={errorMessage(runsQuery.error, "Could not load workflow runs.")}
            onRetry={() => void runsQuery.refetch()}
          />
        ) : runs.length === 0 ? (
          <EmptyState
            title="No workflow runs yet"
            description="Start a marketing workflow to coordinate the deterministic specialist pipeline."
          >
            <Button
              variant="primary"
              onClick={() => {
                setStartOpen(true);
              }}
            >
              Start workflow
            </Button>
          </EmptyState>
        ) : (
          <ul className="space-y-2">
            {runs.map((run) => {
              const selected = run.id === effectiveSelectedId;
              return (
                <li
                  key={run.id}
                  className={`flex flex-wrap items-center justify-between gap-3 border px-4 py-3 ${
                    selected
                      ? "border-[var(--accent-color)] bg-[var(--surface-bg)]"
                      : "border-[var(--surface-border)]"
                  }`}
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">
                        {definitionLabel(definitions, run.workflowType)}
                      </span>
                      <StatusBadge status={run.status} />
                    </div>
                    <p className="mt-1 text-xs text-[var(--text-muted)]">
                      Created {formatDateTime(run.createdAt)} · Max attempts:{" "}
                      {String(run.maxAttemptsPerTask ?? 2)}
                    </p>
                  </div>
                  <Button
                    variant={selected ? "primary" : "secondary"}
                    onClick={() => {
                      setSelectedRunId(run.id);
                    }}
                  >
                    {selected ? "Inspecting" : "Inspect"}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>

      {effectiveSelectedId ? (
        <RunInspector runId={effectiveSelectedId} definitions={definitions} />
      ) : null}

      <StartWorkflowDialog
        open={startOpen}
        definitions={definitions}
        onClose={() => {
          setStartOpen(false);
        }}
        onStarted={(newId) => {
          setSelectedRunId(newId);
        }}
      />
    </div>
  );
}
