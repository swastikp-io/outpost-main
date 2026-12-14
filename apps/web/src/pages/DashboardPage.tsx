import { Link } from "react-router";
import {
  DetailLinkRow,
  DetailList,
  DetailListRow,
  DetailRow,
  SectionCard,
} from "../components/ui/Section.js";
import { Button } from "../components/ui/Button.js";
import { SectionEyebrow } from "../components/ui/SectionEyebrow.js";
import { useToast } from "../components/ui/toastContext.js";
import { formatStage, getProfileCompletion } from "../lib/profileCompletion.js";
import { useOnboardingQuery } from "../lib/useOnboarding.js";
import { usePermissions } from "../lib/usePermissions.js";

const editLinkClass =
  "inline-flex items-center border border-[var(--surface-border)] bg-[var(--surface-card)] px-4 py-2 text-sm hover:bg-[var(--surface-bg)]";

/** Maps profile-completion missing-field labels to their editor deep link. */
const MISSING_FIELD_TARGETS: Record<string, string> = {
  "Company name": "/company-context?edit=identity",
  "Company website": "/company-context?edit=identity",
  "Company description": "/company-context?edit=identity",
  Industry: "/company-context?edit=identity",
  "Company stage": "/company-context?edit=identity",
  "What you build": "/company-context?edit=product",
  "Problem solved": "/company-context?edit=product",
  "Core features": "/company-context?edit=product",
  "Customer benefits": "/company-context?edit=product",
  Differentiation: "/company-context?edit=product",
  "Target industries": "/company-context?edit=icp",
  "Company sizes": "/company-context?edit=icp",
  "Geographic markets": "/company-context?edit=icp",
  "Buyer roles": "/company-context?edit=icp",
  "Decision-makers": "/company-context?edit=icp",
  "Customer pain points": "/company-context?edit=icp",
  "Purchase triggers": "/company-context?edit=icp",
  Positioning: "/company-context?edit=positioning",
  Competitors: "/company-context?edit=competitors",
  "Marketing objectives": "/company-context?edit=objectives",
  "Acquisition channels": "/company-context?edit=channelsGoals",
  "Business goals": "/company-context?edit=channelsGoals",
  "LinkedIn profile": "/company-context?edit=social",
  "X profile": "/company-context?edit=social",
};

function kindJoin(parts: (string | undefined)[]): string {
  return parts.filter((part) => part !== undefined && part !== "").join(" · ");
}

const CLAUDE_QUICK_START_PROMPT =
  "Review my Outpost company profile using get_company_context, ask me 3 sharp questions to tighten our positioning and ICP, and update my company context once I confirm.";

export function DashboardPage() {
  const query = useOnboardingQuery();
  const { canWrite } = usePermissions();
  const toast = useToast();

  async function copyClaudePrompt(): Promise<void> {
    try {
      await navigator.clipboard.writeText(CLAUDE_QUICK_START_PROMPT);
      toast.push("Prompt copied — paste it into Claude Desktop.");
    } catch {
      toast.push("Could not copy the prompt. Select the text above and copy it manually.", "error");
    }
  }
  const state = query.data;
  if (!state) return null;

  const { identity, product, icp, marketing, social } = state;
  const completion = getProfileCompletion(state);
  const meta = kindJoin([identity?.industry, formatStage(identity?.stage)]);

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <SectionEyebrow label="[01] Company overview" />
          <h1 className="mt-3 text-2xl font-bold tracking-tight">
            {identity?.name ?? "Your company"}
          </h1>
          {meta ? <p className="mt-1 text-sm text-[var(--text-muted)]">{meta}</p> : null}
          {identity?.description ? (
            <p className="mt-3 max-w-prose text-sm whitespace-pre-line">{identity.description}</p>
          ) : (
            <p className="mt-3 text-sm text-[var(--text-muted)]">No company description yet.</p>
          )}
        </div>
        <span className="inline-flex items-center gap-2 border border-[var(--surface-ink)] bg-[var(--surface-ink)] px-2.5 py-1.5 font-mono text-[11px] tracking-[0.08em] text-[var(--accent-pink)] uppercase">
          <span aria-hidden="true" className="inline-block h-2 w-2 bg-[var(--accent-pink)]" />
          Remote MCP ready
        </span>
      </header>

      <SectionCard
        eyebrow="Claude Desktop · MCP"
        title="Sharpen your positioning & context with Claude"
        description="Claude Desktop connects to Outpost over Remote MCP to read and update this company profile. Paste this prompt into Claude Desktop to start."
      >
        <pre className="overflow-x-auto border border-[var(--surface-border)] bg-[var(--surface-bg)] p-3 font-mono text-xs whitespace-pre-wrap">
          {CLAUDE_QUICK_START_PROMPT}
        </pre>
        <div className="mt-3">
          <Button
            variant="secondary"
            onClick={() => {
              void copyClaudePrompt();
            }}
          >
            Copy prompt
          </Button>
        </div>
      </SectionCard>

      <SectionCard title="Profile depth">
        <p className="font-mono text-[11px] tracking-[0.08em] text-[var(--text-muted)] uppercase">
          Profile depth (24 fields)
        </p>
        <p className="mt-2 text-sm">
          <span className="font-mono text-xl font-semibold text-[var(--accent-color)]">
            {completion.percent}%
          </span>{" "}
          <span className="text-[var(--text-muted)]">
            · {completion.filled}/{completion.total} populated
          </span>
        </p>
        <div
          className="mt-3 h-2 overflow-hidden bg-[var(--surface-ink)]"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={completion.percent}
          aria-label={`Company profile ${String(completion.percent)}% complete`}
        >
          <div
            className="h-full bg-[var(--accent-orange)]"
            style={{ width: `${String(completion.percent)}%` }}
          />
        </div>
        <p className="mt-3 text-xs text-[var(--text-muted)]">
          {state.profileInitialized
            ? `Onboarding completed${state.initializedAt ? ` on ${new Date(state.initializedAt).toLocaleDateString()}` : ""}. `
            : ""}
          {completion.missing.length > 0 ? (
            <>
              Still to add:{" "}
              {completion.missing.map((label, index) => (
                <span key={label}>
                  <Link
                    className="font-medium text-[var(--text-primary)] underline underline-offset-4"
                    to={MISSING_FIELD_TARGETS[label] ?? "/company-context"}
                  >
                    {label}
                  </Link>
                  {index < completion.missing.length - 1 ? ", " : ""}
                </span>
              ))}
              .{" "}
            </>
          ) : (
            "All profile fields are filled in. "
          )}
          <Link className="font-medium underline underline-offset-4" to="/company-context">
            Review company context
          </Link>
        </p>
      </SectionCard>

      <SectionCard
        title="Identity"
        action={
          canWrite ? (
            <Link className={editLinkClass} to="/company-context?edit=identity">
              Edit
            </Link>
          ) : undefined
        }
      >
        <DetailList>
          <DetailLinkRow label="Website" url={identity?.websiteUrl} />
          <DetailRow label="Industry" value={identity?.industry} />
          <DetailRow label="Company stage" value={formatStage(identity?.stage)} />
        </DetailList>
      </SectionCard>

      <SectionCard
        title="Product summary"
        action={
          canWrite ? (
            <Link className={editLinkClass} to="/company-context?edit=product">
              Edit
            </Link>
          ) : undefined
        }
      >
        <DetailList>
          <DetailRow label="What you build" value={product?.whatBuild} />
          <DetailRow label="Problem solved" value={product?.problemSolved} />
          <DetailListRow label="Core features" values={product?.coreFeatures} />
          <DetailRow label="Differentiation" value={product?.differentiation} />
        </DetailList>
      </SectionCard>

      <SectionCard
        title="Ideal customer profile"
        action={
          canWrite ? (
            <Link className={editLinkClass} to="/company-context?edit=icp">
              Edit
            </Link>
          ) : undefined
        }
      >
        <DetailList>
          <DetailListRow label="Target industries" values={icp?.targetIndustries} />
          <DetailListRow label="Buyer roles" values={icp?.buyerRoles} />
          <DetailListRow label="Pain points" values={icp?.customerPainPoints} />
          <DetailListRow label="Company sizes" values={icp?.companySizes} />
          <DetailListRow label="Geographic markets" values={icp?.geographicMarkets} />
        </DetailList>
      </SectionCard>

      <SectionCard
        title="Marketing objectives"
        action={
          canWrite ? (
            <Link className={editLinkClass} to="/company-context?edit=objectives">
              Edit
            </Link>
          ) : undefined
        }
      >
        <DetailList>
          <DetailRow label="Positioning" value={marketing?.positioning} />
          <DetailListRow label="Objectives" values={marketing?.marketingObjectives} />
        </DetailList>
      </SectionCard>

      <SectionCard
        title="Social profiles"
        description="Profile links only — no social publishing connection is implied."
        action={
          canWrite ? (
            <Link className={editLinkClass} to="/socials">
              Manage
            </Link>
          ) : undefined
        }
      >
        <DetailList>
          <DetailLinkRow label="LinkedIn" url={social?.linkedinUrl} />
          <DetailLinkRow label="X" url={social?.xUrl} />
        </DetailList>
      </SectionCard>
    </div>
  );
}
