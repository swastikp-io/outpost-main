import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { Button } from "../components/ui/Button.js";
import {
  DetailLinkRow,
  DetailList,
  DetailListRow,
  DetailRow,
  SectionCard,
} from "../components/ui/Section.js";
import { formatStage, getProfileCompletion } from "../lib/profileCompletion.js";
import { useOnboardingQuery } from "../lib/useOnboarding.js";
import { usePermissions } from "../lib/usePermissions.js";
import { CONTEXT_SECTION_TITLES, type ContextSectionKey } from "../lib/contextSections.js";
import { SectionEditorDialog } from "./contextEditors.js";

const SECTION_KEYS: ContextSectionKey[] = [
  "identity",
  "product",
  "icp",
  "positioning",
  "competitors",
  "objectives",
  "channelsGoals",
  "social",
];

function isSectionKey(value: string | null): value is ContextSectionKey {
  return value !== null && (SECTION_KEYS as string[]).includes(value);
}

export function CompanyContextPage() {
  const query = useOnboardingQuery();
  const { canWrite } = usePermissions();
  const [searchParams, setSearchParams] = useSearchParams();
  const [openSection, setOpenSection] = useState<ContextSectionKey | null>(null);

  const editParam = searchParams.get("edit");
  useEffect(() => {
    if (canWrite && isSectionKey(editParam)) setOpenSection(editParam);
  }, [canWrite, editParam]);

  function closeEditor(): void {
    setOpenSection(null);
    if (searchParams.has("edit")) {
      setSearchParams({}, { replace: true });
    }
  }

  const state = query.data;
  if (!state) return null;

  const { identity, product, icp, marketing, social } = state;
  const completion = getProfileCompletion(state);

  const editButton = (key: ContextSectionKey) =>
    canWrite ? (
      <Button
        aria-label={`Edit ${CONTEXT_SECTION_TITLES[key]}`}
        onClick={() => {
          setOpenSection(key);
        }}
      >
        Edit
      </Button>
    ) : null;

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Company context</h1>
        <p className="mt-1 max-w-prose text-sm text-[var(--text-muted)]">
          The structured profile Outpost uses about {identity?.name ?? "your company"}. Changes save
          to your company record immediately ({completion.percent}% complete).
        </p>
      </header>

      <SectionCard
        title="Company identity"
        description="Name, website, and how the company describes itself."
        action={editButton("identity")}
      >
        <DetailList>
          <DetailRow label="Company name" value={identity?.name} />
          <DetailLinkRow label="Website" url={identity?.websiteUrl} />
          <DetailRow label="Description" value={identity?.description} />
          <DetailRow label="Industry" value={identity?.industry} />
          <DetailRow label="Stage" value={formatStage(identity?.stage)} />
        </DetailList>
      </SectionCard>

      <SectionCard
        title="Product information"
        description="What you build, the problem it solves, and why it wins."
        action={editButton("product")}
      >
        <DetailList>
          <DetailRow label="What you build" value={product?.whatBuild} />
          <DetailRow label="Problem solved" value={product?.problemSolved} />
          <DetailListRow label="Core features" values={product?.coreFeatures} />
          <DetailListRow label="Customer benefits" values={product?.customerBenefits} />
          <DetailRow label="Differentiation" value={product?.differentiation} />
        </DetailList>
      </SectionCard>

      <SectionCard
        title="Ideal customer profile"
        description="Who you sell to and what makes them buy."
        action={editButton("icp")}
      >
        <DetailList>
          <DetailListRow label="Target industries" values={icp?.targetIndustries} />
          <DetailListRow label="Company sizes" values={icp?.companySizes} />
          <DetailListRow label="Geographic markets" values={icp?.geographicMarkets} />
          <DetailListRow label="Buyer roles" values={icp?.buyerRoles} />
          <DetailListRow label="Decision-makers" values={icp?.decisionMakers} />
          <DetailListRow label="Customer pain points" values={icp?.customerPainPoints} />
          <DetailListRow label="Purchase triggers" values={icp?.purchaseTriggers} />
        </DetailList>
      </SectionCard>

      <SectionCard
        title="Positioning"
        description="How the company positions itself today."
        action={editButton("positioning")}
      >
        <DetailList>
          <DetailRow label="Positioning" value={marketing?.positioning} />
        </DetailList>
      </SectionCard>

      <SectionCard
        title="Competitors"
        description="The alternatives customers compare you against."
        action={editButton("competitors")}
      >
        <DetailList>
          <DetailListRow label="Main competitors" values={marketing?.competitors} />
        </DetailList>
      </SectionCard>

      <SectionCard
        title="Marketing objectives"
        description="What marketing is trying to achieve right now."
        action={editButton("objectives")}
      >
        <DetailList>
          <DetailListRow label="Marketing objectives" values={marketing?.marketingObjectives} />
        </DetailList>
      </SectionCard>

      <SectionCard
        title="Acquisition channels & business goals"
        description="Where customers come from and what the business is aiming at."
        action={editButton("channelsGoals")}
      >
        <DetailList>
          <DetailListRow label="Acquisition channels" values={marketing?.acquisitionChannels} />
          <DetailListRow label="Business goals" values={marketing?.businessGoals} />
        </DetailList>
      </SectionCard>

      <SectionCard
        title="Social profiles"
        description="Profile links only — not publishing connections."
        action={editButton("social")}
      >
        <DetailList>
          <DetailLinkRow label="LinkedIn" url={social?.linkedinUrl} />
          <DetailLinkRow label="X" url={social?.xUrl} />
        </DetailList>
      </SectionCard>

      {openSection ? (
        <SectionEditorDialog section={openSection} state={state} onClose={closeEditor} />
      ) : null}
    </div>
  );
}
