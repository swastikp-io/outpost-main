import { Link } from "react-router";
import { EmptyState } from "../components/ui/States.js";

function PlaceholderPage({
  title,
  intro,
  emptyTitle,
  emptyDescription,
  nextPhase,
}: {
  title: string;
  intro: string;
  emptyTitle: string;
  emptyDescription: string;
  nextPhase: string;
}) {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <p className="mt-1 max-w-prose text-sm text-[var(--text-muted)]">{intro}</p>
      </header>
      <EmptyState title={emptyTitle} description={emptyDescription}>
        <p className="text-sm text-[var(--text-muted)]">
          This arrives in {nextPhase}. Nothing here is editable yet.{" "}
          <Link className="font-medium underline underline-offset-4" to="/company-context">
            Review your company context
          </Link>{" "}
          in the meantime.
        </p>
      </EmptyState>
    </div>
  );
}

export function ProjectsPage() {
  return (
    <PlaceholderPage
      title="Marketing projects"
      intro="Coordinated go-to-market initiatives built from your company context."
      emptyTitle="No marketing projects yet"
      emptyDescription="Projects are not available yet. This section will list planned initiatives once workflow orchestration ships."
      nextPhase="a later phase"
    />
  );
}
