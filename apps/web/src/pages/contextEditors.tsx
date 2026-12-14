import {
  COMPANY_SIZE_VALUES,
  COMPANY_STAGES,
  CompanyIdentitySchema,
  IcpSchema,
  MarketingContextDraftSchema,
  ProductUnderstandingSchema,
  SocialPresenceSchema,
  type OnboardingState,
  type OnboardingStepId,
} from "@outpost/shared";
import { useState, type ReactNode, type SubmitEvent } from "react";
import { type z } from "zod";
import { Button } from "../components/ui/Button.js";
import {
  FieldError,
  ListField,
  SelectField,
  TextField,
  type FieldErrors,
} from "../components/ui/Field.js";
import { Modal } from "../components/ui/Modal.js";
import { useToast } from "../components/ui/toastContext.js";
import { CONTEXT_SECTION_TITLES, type ContextSectionKey } from "../lib/contextSections.js";
import { issuesToFieldErrors, OnboardingApiError } from "../lib/onboardingApi.js";
import { useSaveOnboardingStep } from "../lib/useOnboarding.js";

function listText(value: string[] | undefined): string {
  return value ? value.join("\n") : "";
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

interface EditorShellProps {
  title: string;
  saving: boolean;
  banner: string | null;
  onClose: () => void;
  children: ReactNode;
}

function EditorShell({ title, saving, banner, onClose, children }: EditorShellProps) {
  return (
    <Modal
      open
      title={`Edit ${title.charAt(0).toLowerCase()}${title.slice(1)}`}
      onClose={onClose}
      busy={saving}
      footer={
        <>
          <Button
            onClick={() => {
              onClose();
            }}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button type="submit" form="context-section-form" variant="primary" loading={saving}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </>
      }
    >
      {banner ? (
        <p
          role="alert"
          className="mb-4 border border-red-300 px-3 py-2 text-sm text-red-700 dark:border-red-800 dark:text-red-300"
        >
          {banner}
        </p>
      ) : null}
      {children}
    </Modal>
  );
}

function useSectionEditor(onClose: () => void) {
  const save = useSaveOnboardingStep();
  const toast = useToast();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<string | null>(null);

  function clearFieldError(field: string): void {
    setErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== field)));
  }

  async function submit(
    step: OnboardingStepId,
    payload: Record<string, unknown>,
  ): Promise<boolean> {
    setBanner(null);
    try {
      await save.mutateAsync({ step, payload });
      toast.push("Changes saved.");
      onClose();
      return true;
    } catch (error) {
      if (error instanceof OnboardingApiError) {
        setErrors(issuesToFieldErrors(error.issues));
        setBanner(error.message);
      } else {
        setBanner("Saving failed. Your changes are still here — please try again.");
      }
      return false;
    }
  }

  return { errors, setErrors, banner, saving: save.isPending, clearFieldError, submit };
}

function IdentityEditor({ state, onClose }: { state: OnboardingState; onClose: () => void }) {
  const editor = useSectionEditor(onClose);
  const [values, setValues] = useState({
    name: state.identity?.name ?? "",
    websiteUrl: state.identity?.websiteUrl ?? "",
    description: state.identity?.description ?? "",
    industry: state.identity?.industry ?? "",
    stage: state.identity?.stage ?? "",
  });
  const set = (field: keyof typeof values) => (value: string) => {
    setValues((prev) => ({ ...prev, [field]: value }));
    editor.clearFieldError(field);
  };

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const payload: Record<string, unknown> = {
      name: values.name,
      websiteUrl: values.websiteUrl,
      description: values.description,
      industry: values.industry,
      stage: values.stage === "" ? undefined : values.stage,
    };
    const parsed = parsePayload(CompanyIdentitySchema, payload);
    if (!parsed.ok) {
      editor.setErrors(parsed.errors);
      return;
    }
    await editor.submit(1, payload);
  }

  return (
    <EditorShell
      title={CONTEXT_SECTION_TITLES.identity}
      saving={editor.saving}
      banner={editor.banner}
      onClose={onClose}
    >
      <form
        id="context-section-form"
        noValidate
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-4"
      >
        <TextField
          id="edit-name"
          label="Company name"
          required
          value={values.name}
          onChange={set("name")}
          error={editor.errors.name}
        />
        <TextField
          id="edit-website"
          label="Company website"
          required
          type="url"
          value={values.websiteUrl}
          onChange={set("websiteUrl")}
          error={editor.errors.websiteUrl}
          placeholder="https://acme.com"
        />
        <TextField
          id="edit-description"
          label="Company description"
          textarea
          rows={4}
          value={values.description}
          onChange={set("description")}
          error={editor.errors.description}
        />
        <TextField
          id="edit-industry"
          label="Industry"
          required
          value={values.industry}
          onChange={set("industry")}
          error={editor.errors.industry}
        />
        <SelectField
          id="edit-stage"
          label="Company stage"
          required
          value={values.stage}
          onChange={set("stage")}
          error={editor.errors.stage}
        >
          <option value="">Select a stage</option>
          {COMPANY_STAGES.map((stage) => (
            <option key={stage.value} value={stage.value}>
              {stage.label}
            </option>
          ))}
        </SelectField>
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </EditorShell>
  );
}

function ProductEditor({ state, onClose }: { state: OnboardingState; onClose: () => void }) {
  const editor = useSectionEditor(onClose);
  const [values, setValues] = useState({
    whatBuild: state.product?.whatBuild ?? "",
    problemSolved: state.product?.problemSolved ?? "",
    coreFeatures: listText(state.product?.coreFeatures),
    customerBenefits: listText(state.product?.customerBenefits),
    differentiation: state.product?.differentiation ?? "",
  });
  const set = (field: keyof typeof values) => (value: string) => {
    setValues((prev) => ({ ...prev, [field]: value }));
    editor.clearFieldError(field);
  };

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parsePayload(ProductUnderstandingSchema, values);
    if (!parsed.ok) {
      editor.setErrors(parsed.errors);
      return;
    }
    await editor.submit(2, { ...values });
  }

  return (
    <EditorShell
      title={CONTEXT_SECTION_TITLES.product}
      saving={editor.saving}
      banner={editor.banner}
      onClose={onClose}
    >
      <form
        id="context-section-form"
        noValidate
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-4"
      >
        <TextField
          id="edit-what-build"
          label="What does your company build?"
          required
          textarea
          value={values.whatBuild}
          onChange={set("whatBuild")}
          error={editor.errors.whatBuild}
        />
        <TextField
          id="edit-problem"
          label="What problem does it solve?"
          required
          textarea
          value={values.problemSolved}
          onChange={set("problemSolved")}
          error={editor.errors.problemSolved}
        />
        <ListField
          id="edit-features"
          label="Core product features"
          value={values.coreFeatures}
          onChange={set("coreFeatures")}
          error={editor.errors.coreFeatures}
        />
        <ListField
          id="edit-benefits"
          label="Main customer benefits"
          value={values.customerBenefits}
          onChange={set("customerBenefits")}
          error={editor.errors.customerBenefits}
        />
        <TextField
          id="edit-differentiation"
          label="What makes your product different?"
          textarea
          value={values.differentiation}
          onChange={set("differentiation")}
          error={editor.errors.differentiation}
        />
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </EditorShell>
  );
}

function IcpEditor({ state, onClose }: { state: OnboardingState; onClose: () => void }) {
  const editor = useSectionEditor(onClose);
  const [values, setValues] = useState({
    targetIndustries: listText(state.icp?.targetIndustries),
    geographicMarkets: listText(state.icp?.geographicMarkets),
    buyerRoles: listText(state.icp?.buyerRoles),
    decisionMakers: listText(state.icp?.decisionMakers),
    customerPainPoints: listText(state.icp?.customerPainPoints),
    purchaseTriggers: listText(state.icp?.purchaseTriggers),
  });
  const [companySizes, setCompanySizes] = useState<string[]>(
    state.icp?.companySizes ? [...state.icp.companySizes] : [],
  );
  const set = (field: keyof typeof values) => (value: string) => {
    setValues((prev) => ({ ...prev, [field]: value }));
    editor.clearFieldError(field);
  };

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const payload: Record<string, unknown> = { ...values, companySizes };
    const parsed = parsePayload(IcpSchema, payload);
    if (!parsed.ok) {
      editor.setErrors(parsed.errors);
      return;
    }
    await editor.submit(3, payload);
  }

  return (
    <EditorShell
      title={CONTEXT_SECTION_TITLES.icp}
      saving={editor.saving}
      banner={editor.banner}
      onClose={onClose}
    >
      <form
        id="context-section-form"
        noValidate
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-4"
      >
        <ListField
          id="edit-target-industries"
          label="Target industries"
          required
          value={values.targetIndustries}
          onChange={set("targetIndustries")}
          error={editor.errors.targetIndustries}
        />
        <fieldset>
          <legend className="text-sm font-medium">Company sizes you sell to</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {COMPANY_SIZE_VALUES.map((size) => (
              <label
                key={size}
                className="flex items-center gap-1.5 border border-[var(--surface-border)] px-3 py-1.5 text-sm"
              >
                <input
                  type="checkbox"
                  checked={companySizes.includes(size)}
                  onChange={(e) => {
                    setCompanySizes((prev) =>
                      e.target.checked ? [...prev, size] : prev.filter((s) => s !== size),
                    );
                  }}
                />
                {size} employees
              </label>
            ))}
          </div>
          <FieldError id="edit-company-sizes-error" message={editor.errors.companySizes} />
        </fieldset>
        <ListField
          id="edit-geographies"
          label="Geographic markets"
          value={values.geographicMarkets}
          onChange={set("geographicMarkets")}
          error={editor.errors.geographicMarkets}
        />
        <ListField
          id="edit-buyer-roles"
          label="Buyer roles"
          required
          value={values.buyerRoles}
          onChange={set("buyerRoles")}
          error={editor.errors.buyerRoles}
        />
        <ListField
          id="edit-decision-makers"
          label="Decision-makers"
          value={values.decisionMakers}
          onChange={set("decisionMakers")}
          error={editor.errors.decisionMakers}
        />
        <ListField
          id="edit-pain-points"
          label="Customer pain points"
          required
          value={values.customerPainPoints}
          onChange={set("customerPainPoints")}
          error={editor.errors.customerPainPoints}
        />
        <ListField
          id="edit-triggers"
          label="Purchase triggers"
          value={values.purchaseTriggers}
          onChange={set("purchaseTriggers")}
          error={editor.errors.purchaseTriggers}
        />
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </EditorShell>
  );
}

function PositioningEditor({ state, onClose }: { state: OnboardingState; onClose: () => void }) {
  const editor = useSectionEditor(onClose);
  const [positioning, setPositioning] = useState(state.marketing?.positioning ?? "");

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parsePayload(MarketingContextDraftSchema, { positioning });
    if (!parsed.ok) {
      editor.setErrors(parsed.errors);
      return;
    }
    if (positioning.trim() === "") {
      editor.setErrors({ positioning: "Positioning is required." });
      return;
    }
    await editor.submit(4, { positioning });
  }

  return (
    <EditorShell
      title={CONTEXT_SECTION_TITLES.positioning}
      saving={editor.saving}
      banner={editor.banner}
      onClose={onClose}
    >
      <form
        id="context-section-form"
        noValidate
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-4"
      >
        <TextField
          id="edit-positioning"
          label="Current positioning"
          required
          textarea
          rows={5}
          value={positioning}
          error={editor.errors.positioning}
          onChange={(value) => {
            setPositioning(value);
            editor.clearFieldError("positioning");
          }}
        />
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </EditorShell>
  );
}

function CompetitorsEditor({ state, onClose }: { state: OnboardingState; onClose: () => void }) {
  const editor = useSectionEditor(onClose);
  const [competitors, setCompetitors] = useState(listText(state.marketing?.competitors));

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parsePayload(MarketingContextDraftSchema, { competitors });
    if (!parsed.ok) {
      editor.setErrors(parsed.errors);
      return;
    }
    await editor.submit(4, { competitors });
  }

  return (
    <EditorShell
      title={CONTEXT_SECTION_TITLES.competitors}
      saving={editor.saving}
      banner={editor.banner}
      onClose={onClose}
    >
      <form
        id="context-section-form"
        noValidate
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-4"
      >
        <ListField
          id="edit-competitors"
          label="Main competitors"
          value={competitors}
          error={editor.errors.competitors}
          hint="One per line, or separated by commas. Leave empty to remove all competitors."
          onChange={(value) => {
            setCompetitors(value);
            editor.clearFieldError("competitors");
          }}
        />
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </EditorShell>
  );
}

function ObjectivesEditor({ state, onClose }: { state: OnboardingState; onClose: () => void }) {
  const editor = useSectionEditor(onClose);
  const [objectives, setObjectives] = useState(listText(state.marketing?.marketingObjectives));

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parsePayload(MarketingContextDraftSchema, { marketingObjectives: objectives });
    if (!parsed.ok) {
      editor.setErrors(parsed.errors);
      return;
    }
    const cleaned = objectives
      .split(/[\n,]/)
      .map((item) => item.trim())
      .filter((item) => item !== "");
    if (cleaned.length === 0) {
      editor.setErrors({ marketingObjectives: "Add at least one marketing objective." });
      return;
    }
    await editor.submit(4, { marketingObjectives: objectives });
  }

  return (
    <EditorShell
      title={CONTEXT_SECTION_TITLES.objectives}
      saving={editor.saving}
      banner={editor.banner}
      onClose={onClose}
    >
      <form
        id="context-section-form"
        noValidate
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-4"
      >
        <ListField
          id="edit-objectives"
          label="Primary marketing objectives"
          required
          value={objectives}
          error={editor.errors.marketingObjectives}
          onChange={(value) => {
            setObjectives(value);
            editor.clearFieldError("marketingObjectives");
          }}
        />
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </EditorShell>
  );
}

function ChannelsGoalsEditor({ state, onClose }: { state: OnboardingState; onClose: () => void }) {
  const editor = useSectionEditor(onClose);
  const [values, setValues] = useState({
    acquisitionChannels: listText(state.marketing?.acquisitionChannels),
    businessGoals: listText(state.marketing?.businessGoals),
  });

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parsePayload(MarketingContextDraftSchema, values);
    if (!parsed.ok) {
      editor.setErrors(parsed.errors);
      return;
    }
    await editor.submit(4, { ...values });
  }

  return (
    <EditorShell
      title={CONTEXT_SECTION_TITLES.channelsGoals}
      saving={editor.saving}
      banner={editor.banner}
      onClose={onClose}
    >
      <form
        id="context-section-form"
        noValidate
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-4"
      >
        <ListField
          id="edit-channels"
          label="Current acquisition channels"
          value={values.acquisitionChannels}
          error={editor.errors.acquisitionChannels}
          onChange={(value) => {
            setValues((prev) => ({ ...prev, acquisitionChannels: value }));
            editor.clearFieldError("acquisitionChannels");
          }}
        />
        <ListField
          id="edit-goals"
          label="Key business goals"
          value={values.businessGoals}
          error={editor.errors.businessGoals}
          onChange={(value) => {
            setValues((prev) => ({ ...prev, businessGoals: value }));
            editor.clearFieldError("businessGoals");
          }}
        />
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </EditorShell>
  );
}

function SocialEditor({ state, onClose }: { state: OnboardingState; onClose: () => void }) {
  const editor = useSectionEditor(onClose);
  const [values, setValues] = useState({
    linkedinUrl: state.social?.linkedinUrl ?? "",
    xUrl: state.social?.xUrl ?? "",
  });
  const set = (field: keyof typeof values) => (value: string) => {
    setValues((prev) => ({ ...prev, [field]: value }));
    editor.clearFieldError(field);
  };

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parsePayload(SocialPresenceSchema, values);
    if (!parsed.ok) {
      editor.setErrors(parsed.errors);
      return;
    }
    await editor.submit(5, { ...values });
  }

  return (
    <EditorShell
      title={CONTEXT_SECTION_TITLES.social}
      saving={editor.saving}
      banner={editor.banner}
      onClose={onClose}
    >
      <form
        id="context-section-form"
        noValidate
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-4"
      >
        <TextField
          id="edit-linkedin"
          label="Company LinkedIn URL"
          type="url"
          value={values.linkedinUrl}
          onChange={set("linkedinUrl")}
          error={editor.errors.linkedinUrl}
          placeholder="https://www.linkedin.com/company/acme"
          hint="Profile link only — not a publishing connection."
        />
        <TextField
          id="edit-x"
          label="Company X URL"
          type="url"
          value={values.xUrl}
          onChange={set("xUrl")}
          error={editor.errors.xUrl}
          placeholder="https://x.com/acme"
          hint="Profile link only — not a publishing connection."
        />
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </EditorShell>
  );
}

export function SectionEditorDialog({
  section,
  state,
  onClose,
}: {
  section: ContextSectionKey;
  state: OnboardingState;
  onClose: () => void;
}) {
  switch (section) {
    case "identity":
      return <IdentityEditor state={state} onClose={onClose} />;
    case "product":
      return <ProductEditor state={state} onClose={onClose} />;
    case "icp":
      return <IcpEditor state={state} onClose={onClose} />;
    case "positioning":
      return <PositioningEditor state={state} onClose={onClose} />;
    case "competitors":
      return <CompetitorsEditor state={state} onClose={onClose} />;
    case "objectives":
      return <ObjectivesEditor state={state} onClose={onClose} />;
    case "channelsGoals":
      return <ChannelsGoalsEditor state={state} onClose={onClose} />;
    case "social":
      return <SocialEditor state={state} onClose={onClose} />;
  }
}
