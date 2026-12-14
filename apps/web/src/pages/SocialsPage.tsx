import { useState } from "react";
import { Button } from "../components/ui/Button.js";
import { DetailLinkRow, DetailList, SectionCard } from "../components/ui/Section.js";
import { useOnboardingQuery } from "../lib/useOnboarding.js";
import { usePermissions } from "../lib/usePermissions.js";
import { SectionEditorDialog } from "./contextEditors.js";

export function SocialsPage() {
  const query = useOnboardingQuery();
  const { canWrite } = usePermissions();
  const [editing, setEditing] = useState(false);
  const state = query.data;
  if (!state) return null;

  const editButton = canWrite ? (
    <Button
      aria-label="Edit social profiles"
      onClick={() => {
        setEditing(true);
      }}
    >
      Edit
    </Button>
  ) : null;

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Socials</h1>
        <p className="mt-1 max-w-prose text-sm text-[var(--text-muted)]">
          Company profile links Outpost keeps on record. These are profile URLs only — Outpost does
          not publish to LinkedIn or X on your behalf.
        </p>
      </header>

      <SectionCard
        id="linkedin"
        title="LinkedIn"
        description="Company LinkedIn profile URL."
        action={editButton}
      >
        <DetailList>
          <DetailLinkRow label="LinkedIn" url={state.social?.linkedinUrl} />
        </DetailList>
      </SectionCard>

      <SectionCard id="x" title="X" description="Company X profile URL." action={editButton}>
        <DetailList>
          <DetailLinkRow label="X" url={state.social?.xUrl} />
        </DetailList>
      </SectionCard>

      {editing ? (
        <SectionEditorDialog
          section="social"
          state={state}
          onClose={() => {
            setEditing(false);
          }}
        />
      ) : null}
    </div>
  );
}
