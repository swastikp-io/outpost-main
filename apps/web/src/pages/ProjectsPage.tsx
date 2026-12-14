import { type MarketingProject, type ProjectStatus } from "@outpost/shared";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { PROJECT_STATUSES } from "../components/analytics/analyticsFormat.js";
import {
  ProjectFormDialog,
  ProjectPerformanceModal,
} from "../components/analytics/ProjectDialogs.js";
import { Button } from "../components/ui/Button.js";
import { Pagination } from "../components/ui/Pagination.js";
import { SectionCard } from "../components/ui/Section.js";
import { EmptyState, ErrorState, LoadingState } from "../components/ui/States.js";
import { useToast } from "../components/ui/toastContext.js";
import { OnboardingApiError } from "../lib/analyticsApi.js";
import { useProjectsPaged, useUpdateProject } from "../lib/useAnalytics.js";
import { usePermissions } from "../lib/usePermissions.js";

const PAGE_SIZE = 10;

function parsePage(raw: string | null): number {
  const num = Number.parseInt(raw ?? "1", 10);
  return Number.isFinite(num) && num >= 1 ? num : 1;
}

function parseStatus(raw: string | null): ProjectStatus | undefined {
  return PROJECT_STATUSES.find((status) => status === raw);
}

const STATUS_BADGE_CLASSES: Record<ProjectStatus, string> = {
  planned: "border-[var(--surface-border)] text-[var(--text-muted)]",
  active: "border-emerald-300 text-emerald-800 dark:border-emerald-800 dark:text-emerald-200",
  paused: "border-amber-300 text-amber-800 dark:border-amber-800 dark:text-amber-200",
  completed: "border-sky-300 text-sky-800 dark:border-sky-800 dark:text-sky-200",
  cancelled: "border-red-300 text-red-700 dark:border-red-800 dark:text-red-300",
};

export function ProjectsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const page = parsePage(searchParams.get("page"));
  const statusFilter = parseStatus(searchParams.get("status"));
  const offset = (page - 1) * PAGE_SIZE;

  const { canWrite, isViewer } = usePermissions();
  const toast = useToast();
  const projectsQuery = useProjectsPaged({
    limit: PAGE_SIZE,
    offset,
    ...(statusFilter ? { status: statusFilter } : {}),
  });
  const updateProject = useUpdateProject();

  const [projectDialog, setProjectDialog] = useState<
    { mode: "create" } | { mode: "edit"; project: MarketingProject } | null
  >(null);
  const [inspectingProject, setInspectingProject] = useState<MarketingProject | null>(null);

  const projects = projectsQuery.data?.projects ?? [];
  const total = projectsQuery.data?.total ?? projects.length;

  function updateQuery(next: { page?: number; status?: ProjectStatus | "" }) {
    const params = new URLSearchParams(searchParams);
    if (next.status !== undefined) {
      if (next.status === "") params.delete("status");
      else params.set("status", next.status);
    }
    if (next.page !== undefined) {
      if (next.page <= 1) params.delete("page");
      else params.set("page", String(next.page));
    }
    setSearchParams(params);
  }

  async function handleStatusChange(project: MarketingProject, nextStatus: ProjectStatus) {
    try {
      await updateProject.mutateAsync({ id: project.id, payload: { status: nextStatus } });
      toast.push(`Project "${project.name}" marked ${nextStatus}.`);
    } catch (error) {
      toast.push(
        error instanceof OnboardingApiError ? error.message : "Could not update project status.",
        "error",
      );
    }
  }

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Marketing projects</h1>
          <p className="mt-1 max-w-prose text-sm text-[var(--text-muted)]">
            Track initiatives, update lifecycle statuses, and inspect linked experiments and recent
            workflow outcomes. Projects here share the same backend records shown in{" "}
            <Link to="/analytics" className="text-[var(--accent-color)] hover:underline">
              Analytics
            </Link>
            .
          </p>
        </div>
        {canWrite ? (
          <Button
            variant="primary"
            onClick={() => {
              setProjectDialog({ mode: "create" });
            }}
          >
            + New project
          </Button>
        ) : null}
      </header>

      {isViewer ? (
        <p className="border border-[var(--surface-border)] bg-[var(--surface-card)] px-4 py-2.5 text-sm text-[var(--text-muted)]">
          Signed in with view-only workspace access. Project creation and status updates are
          disabled.
        </p>
      ) : null}

      <SectionCard
        title="Projects"
        description="Status reflects your explicit lifecycle state without synthetic completion estimates."
        action={
          <div className="flex items-center gap-2">
            <label htmlFor="projects-status-filter" className="text-xs text-[var(--text-muted)]">
              Status
            </label>
            <select
              id="projects-status-filter"
              value={statusFilter ?? ""}
              onChange={(event) => {
                updateQuery({
                  status: event.target.value as ProjectStatus | "",
                  page: 1,
                });
              }}
              className="border border-[var(--surface-border)] bg-[var(--surface-bg)] px-2.5 py-1.5 text-sm"
            >
              <option value="">All statuses</option>
              {PROJECT_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </div>
        }
      >
        {projectsQuery.isPending ? (
          <LoadingState label="Loading marketing projects…" />
        ) : projectsQuery.isError ? (
          <ErrorState
            message={projectsQuery.error.message || "Could not load marketing projects."}
            onRetry={() => {
              void projectsQuery.refetch();
            }}
          />
        ) : projects.length === 0 ? (
          <EmptyState
            title="No marketing projects yet"
            description={
              statusFilter
                ? `No projects match the "${statusFilter}" status filter.`
                : "Create your first marketing project to track campaigns, link experiments, and review outcomes."
            }
          >
            {statusFilter ? (
              <Button
                onClick={() => {
                  updateQuery({ status: "", page: 1 });
                }}
              >
                Clear filter
              </Button>
            ) : canWrite ? (
              <Button
                variant="primary"
                onClick={() => {
                  setProjectDialog({ mode: "create" });
                }}
              >
                Create project
              </Button>
            ) : null}
          </EmptyState>
        ) : (
          <div className="space-y-4">
            <div className="space-y-3">
              {projects.map((project) => (
                <article key={project.id} className="border border-[var(--surface-border)] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold">{project.name}</h2>
                        <span
                          className={`inline-block border px-2 py-0.5 text-xs font-medium ${STATUS_BADGE_CLASSES[project.status]}`}
                        >
                          {project.status}
                        </span>
                      </div>
                      <p className="text-sm text-[var(--text-muted)]">{project.objective}</p>
                      <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-xs text-[var(--text-muted)]">
                        {project.targetAudience ? (
                          <div>
                            <dt className="inline font-medium">Audience:</dt>{" "}
                            <dd className="inline">{project.targetAudience}</dd>
                          </div>
                        ) : null}
                        {project.channels.length > 0 ? (
                          <div>
                            <dt className="inline font-medium">Channels:</dt>{" "}
                            <dd className="inline">{project.channels.join(", ")}</dd>
                          </div>
                        ) : null}
                        {project.startDate || project.endDate ? (
                          <div>
                            <dt className="inline font-medium">Schedule:</dt>{" "}
                            <dd className="inline">
                              {project.startDate ?? "—"} to {project.endDate ?? "—"}
                            </dd>
                          </div>
                        ) : null}
                        {project.expectedOutcome ? (
                          <div>
                            <dt className="inline font-medium">Expected:</dt>{" "}
                            <dd className="inline">{project.expectedOutcome}</dd>
                          </div>
                        ) : null}
                        {project.actualOutcome ? (
                          <div>
                            <dt className="inline font-medium">Actual:</dt>{" "}
                            <dd className="inline">{project.actualOutcome}</dd>
                          </div>
                        ) : null}
                      </dl>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {canWrite ? (
                        <select
                          aria-label={`Status for ${project.name}`}
                          value={project.status}
                          disabled={updateProject.isPending}
                          onChange={(event) => {
                            void handleStatusChange(project, event.target.value as ProjectStatus);
                          }}
                          className="border border-[var(--surface-border)] bg-[var(--surface-bg)] px-2.5 py-1.5 text-xs"
                        >
                          {PROJECT_STATUSES.map((status) => (
                            <option key={status} value={status}>
                              {status}
                            </option>
                          ))}
                        </select>
                      ) : null}
                      {canWrite ? (
                        <Button
                          aria-label={`Edit ${project.name}`}
                          onClick={() => {
                            setProjectDialog({ mode: "edit", project });
                          }}
                        >
                          Edit
                        </Button>
                      ) : null}
                      <Button
                        aria-label={`View details for ${project.name}`}
                        onClick={() => {
                          setInspectingProject(project);
                        }}
                      >
                        Details &amp; experiments
                      </Button>
                    </div>
                  </div>
                </article>
              ))}
            </div>

            <Pagination
              total={total}
              limit={PAGE_SIZE}
              offset={offset}
              label="Projects pagination"
              onOffsetChange={(nextOffset) => {
                updateQuery({ page: Math.floor(nextOffset / PAGE_SIZE) + 1 });
              }}
            />
          </div>
        )}
      </SectionCard>

      {projectDialog ? (
        <ProjectFormDialog
          mode={projectDialog.mode}
          {...(projectDialog.mode === "edit" ? { project: projectDialog.project } : {})}
          onClose={() => {
            setProjectDialog(null);
          }}
        />
      ) : null}

      {inspectingProject ? (
        <ProjectPerformanceModal
          project={inspectingProject}
          onClose={() => {
            setInspectingProject(null);
          }}
        />
      ) : null}
    </div>
  );
}
