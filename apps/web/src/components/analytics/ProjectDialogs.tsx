import {
  CreateProjectInputSchema,
  METRIC_LABELS,
  UpdateProjectInputSchema,
  type MarketingProject,
} from "@outpost/shared";
import { formatMetricValue, PROJECT_STATUSES } from "./analyticsFormat.js";
import { useState, type ReactNode, type SubmitEvent } from "react";
import { Link } from "react-router";
import type { z } from "zod";
import { issuesToFieldErrors, OnboardingApiError } from "../../lib/analyticsApi.js";
import {
  useCreateProject,
  useProjectPerformance,
  useUpdateProject,
} from "../../lib/useAnalytics.js";
import { Button } from "../ui/Button.js";
import { SelectField, TextField, type FieldErrors } from "../ui/Field.js";
import { Modal } from "../ui/Modal.js";
import { DetailList, DetailRow } from "../ui/Section.js";
import { ErrorState, LoadingState } from "../ui/States.js";
import { useToast } from "../ui/toastContext.js";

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

function ModalShell({
  title,
  description,
  saving,
  submitLabel,
  onClose,
  children,
  formId = "project-editor-form",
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

export function ProjectFormDialog({
  mode,
  project,
  onClose,
}: {
  mode: "create" | "edit";
  project?: MarketingProject;
  onClose: () => void;
}) {
  const [errors, setErrors] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const toast = useToast();
  const createProject = useCreateProject();
  const updateProject = useUpdateProject();
  const [values, setValues] = useState({
    name: project?.name ?? "",
    objective: project?.objective ?? "",
    targetAudience: project?.targetAudience ?? "",
    channels: project?.channels.join(", ") ?? "",
    status: project?.status ?? "planned",
    startDate: project?.startDate ?? "",
    endDate: project?.endDate ?? "",
    expectedOutcome: project?.expectedOutcome ?? "",
    actualOutcome: project?.actualOutcome ?? "",
  });

  const set = (field: keyof typeof values) => (value: string) => {
    setValues((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== field)));
  };
  const saving = createProject.isPending || updateProject.isPending;

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const parsedChannels = values.channels
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0);

    const payload: Record<string, unknown> =
      mode === "edit"
        ? {
            name: values.name,
            objective: values.objective,
            targetAudience: values.targetAudience.trim() ? values.targetAudience : null,
            channels: parsedChannels,
            status: values.status,
            startDate: values.startDate || null,
            endDate: values.endDate || null,
            expectedOutcome: values.expectedOutcome.trim() ? values.expectedOutcome : null,
            actualOutcome: values.actualOutcome.trim() ? values.actualOutcome : null,
          }
        : {
            name: values.name,
            objective: values.objective,
            channels: parsedChannels,
            status: values.status,
            ...(values.targetAudience.trim() ? { targetAudience: values.targetAudience } : {}),
            ...(values.startDate ? { startDate: values.startDate } : {}),
            ...(values.endDate ? { endDate: values.endDate } : {}),
            ...(values.expectedOutcome.trim() ? { expectedOutcome: values.expectedOutcome } : {}),
            ...(values.actualOutcome.trim() ? { actualOutcome: values.actualOutcome } : {}),
          };

    const parsed = parsePayload(
      mode === "edit" ? UpdateProjectInputSchema : CreateProjectInputSchema,
      payload,
    );
    if (!parsed.ok) {
      setErrors(parsed.errors);
      return;
    }
    try {
      if (mode === "edit" && project) {
        await updateProject.mutateAsync({ id: project.id, payload });
        toast.push("Project updated.");
      } else {
        await createProject.mutateAsync(payload);
        toast.push("Project created.");
      }
      onClose();
    } catch (error) {
      if (error instanceof OnboardingApiError) {
        setErrors(issuesToFieldErrors(error.issues));
        setBanner(error.message);
      } else {
        setBanner("Saving failed. Please try again.");
      }
    }
  }

  return (
    <ModalShell
      title={mode === "edit" ? `Edit project: ${project?.name ?? ""}` : "New project"}
      saving={saving}
      submitLabel={mode === "edit" ? "Save changes" : "Create project"}
      onClose={onClose}
    >
      <form
        id="project-editor-form"
        noValidate
        className="space-y-4"
        onSubmit={(e) => void handleSubmit(e)}
      >
        {banner ? (
          <p
            role="alert"
            className="mb-4 border border-red-300 px-3 py-2 text-sm text-red-700 dark:border-red-800 dark:text-red-300"
          >
            {banner} Your changes are preserved — fix them and save again.
          </p>
        ) : null}
        <TextField
          id="project-name"
          label="Project name"
          required
          value={values.name}
          onChange={set("name")}
          error={errors.name}
        />
        <TextField
          id="project-objective"
          label="Objective"
          required
          textarea
          rows={3}
          value={values.objective}
          onChange={set("objective")}
          error={errors.objective}
        />
        <TextField
          id="project-audience"
          label="Target audience"
          value={values.targetAudience}
          onChange={set("targetAudience")}
          error={errors.targetAudience}
        />
        <TextField
          id="project-channels"
          label="Channels"
          hint="Comma-separated (e.g. search, linkedin, email)"
          value={values.channels}
          onChange={set("channels")}
          error={errors.channels}
        />
        <SelectField
          id="project-status"
          label="Status"
          value={values.status}
          onChange={set("status")}
          error={errors.status}
        >
          {PROJECT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </SelectField>
        <div className="grid grid-cols-2 gap-3">
          <TextField
            id="project-start"
            label="Start date"
            type="date"
            value={values.startDate}
            onChange={set("startDate")}
            error={errors.startDate}
          />
          <TextField
            id="project-end"
            label="End date"
            type="date"
            value={values.endDate}
            onChange={set("endDate")}
            error={errors.endDate}
          />
        </div>
        <TextField
          id="project-expected"
          label="Expected outcome"
          textarea
          rows={2}
          value={values.expectedOutcome}
          onChange={set("expectedOutcome")}
          error={errors.expectedOutcome}
        />
        <TextField
          id="project-actual"
          label="Actual outcome"
          textarea
          rows={2}
          value={values.actualOutcome}
          onChange={set("actualOutcome")}
          error={errors.actualOutcome}
        />
      </form>
    </ModalShell>
  );
}

export function ProjectPerformanceModal({
  project,
  onClose,
}: {
  project: MarketingProject;
  onClose: () => void;
}) {
  const performanceQuery = useProjectPerformance(project.id);

  return (
    <Modal open title={`Project details: ${project.name}`} onClose={onClose}>
      {performanceQuery.isPending ? (
        <LoadingState label="Loading project performance…" />
      ) : performanceQuery.isError ? (
        <ErrorState message="Could not load project performance." />
      ) : (
        <div className="space-y-5">
          <DetailList>
            <DetailRow label="Objective" value={performanceQuery.data.project.objective} />
            <DetailRow label="Status" value={performanceQuery.data.project.status} />
            <DetailRow
              label="Target audience"
              value={performanceQuery.data.project.targetAudience}
            />
            <DetailRow
              label="Channels"
              value={
                performanceQuery.data.project.channels.length > 0
                  ? performanceQuery.data.project.channels.join(", ")
                  : null
              }
            />
            <DetailRow
              label="Dates"
              value={
                performanceQuery.data.project.startDate || performanceQuery.data.project.endDate
                  ? `${performanceQuery.data.project.startDate ?? "—"} to ${performanceQuery.data.project.endDate ?? "—"}`
                  : null
              }
            />
            <DetailRow
              label="Expected outcome"
              value={performanceQuery.data.project.expectedOutcome}
            />
            <DetailRow label="Actual outcome" value={performanceQuery.data.project.actualOutcome} />
          </DetailList>

          <div>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Linked experiments ({String(performanceQuery.data.experiments.length)})
              </h3>
              <Link to="/analytics" className="text-xs text-[var(--accent-color)] hover:underline">
                Open in analytics
              </Link>
            </div>
            {performanceQuery.data.experiments.length === 0 ? (
              <p className="mt-1 text-sm text-[var(--text-muted)]">
                No experiments linked to this project yet.
              </p>
            ) : (
              <ul className="mt-2 space-y-2">
                {performanceQuery.data.experiments.map((exp) => (
                  <li
                    key={exp.id}
                    className="border border-[var(--surface-border)] px-3 py-2 text-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">{exp.title}</span>
                      <span className="text-xs text-[var(--text-muted)]">{exp.status}</span>
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                      {exp.hypothesis} · {exp.primaryMetric}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {Object.keys(performanceQuery.data.metrics).length > 0 ? (
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Recorded project metrics
              </h3>
              <DetailList>
                {Object.entries(performanceQuery.data.metrics).map(([key, metric]) => (
                  <DetailRow
                    key={key}
                    label={(METRIC_LABELS as Record<string, string>)[key] ?? key}
                    value={`${formatMetricValue(metric.value, metric.unit)} · user-recorded (${metric.dataKind}, ${metric.completeness})`}
                  />
                ))}
              </DetailList>
            </div>
          ) : null}

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Recent company workflow outcomes
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Workflow outcomes are stored at the company level across all projects.
            </p>
            {!performanceQuery.data.workflowOutcomes ||
            performanceQuery.data.workflowOutcomes.length === 0 ? (
              <p className="mt-1 text-sm text-[var(--text-muted)]">
                No workflow outcomes recorded yet.
              </p>
            ) : (
              <ul className="mt-2 space-y-2">
                {performanceQuery.data.workflowOutcomes.map((outcome) => (
                  <li
                    key={outcome.id}
                    className="border border-[var(--surface-border)] px-3 py-2 text-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                      <span className="font-mono">{outcome.outcomeType}</span>
                      <span>{new Date(outcome.createdAt).toLocaleDateString()}</span>
                    </div>
                    <p className="mt-1 text-sm">{outcome.summary}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {performanceQuery.data.warnings.map((warning) => (
            <p key={warning} className="text-sm text-amber-700 dark:text-amber-300">
              {warning}
            </p>
          ))}
        </div>
      )}
    </Modal>
  );
}
