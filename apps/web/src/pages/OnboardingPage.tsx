import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router";
import {
  COMPANY_SIZE_VALUES,
  COMPANY_STAGES,
  getOnboardingStepSchema,
  isOnboardingStepComplete,
  ONBOARDING_STEPS,
  type OnboardingState,
  type OnboardingStepId,
} from "@outpost/shared";
import { PixelMark } from "../components/PixelMark.js";
import { SectionEyebrow } from "../components/ui/SectionEyebrow.js";
import { Button } from "../components/ui/Button.js";
import {
  FieldError,
  inputClass,
  inputErr,
  inputOk,
  ListField,
  TextField,
} from "../components/ui/Field.js";
import { useAuth } from "../lib/authContext.js";
import {
  autofillWebsite,
  completeOnboarding,
  getOnboarding,
  saveOnboardingStep,
  OnboardingApiError,
  type OnboardingApiIssue,
} from "../lib/onboardingApi.js";

interface FormValues {
  name: string;
  websiteUrl: string;
  description: string;
  industry: string;
  stage: string;
  whatBuild: string;
  problemSolved: string;
  coreFeatures: string;
  customerBenefits: string;
  differentiation: string;
  targetIndustries: string;
  companySizes: string[];
  geographicMarkets: string;
  buyerRoles: string;
  decisionMakers: string;
  customerPainPoints: string;
  purchaseTriggers: string;
  positioning: string;
  competitors: string;
  marketingObjectives: string;
  acquisitionChannels: string;
  businessGoals: string;
  linkedinUrl: string;
  xUrl: string;
}

const EMPTY_FORM: FormValues = {
  name: "",
  websiteUrl: "",
  description: "",
  industry: "",
  stage: "",
  whatBuild: "",
  problemSolved: "",
  coreFeatures: "",
  customerBenefits: "",
  differentiation: "",
  targetIndustries: "",
  companySizes: [],
  geographicMarkets: "",
  buyerRoles: "",
  decisionMakers: "",
  customerPainPoints: "",
  purchaseTriggers: "",
  positioning: "",
  competitors: "",
  marketingObjectives: "",
  acquisitionChannels: "",
  businessGoals: "",
  linkedinUrl: "",
  xUrl: "",
};

function listText(value: string[] | undefined): string {
  return value ? value.join("\n") : "";
}

function formFromState(state: OnboardingState): FormValues {
  return {
    ...EMPTY_FORM,
    name: state.identity?.name ?? "",
    websiteUrl: state.identity?.websiteUrl ?? "",
    description: state.identity?.description ?? "",
    industry: state.identity?.industry ?? "",
    stage: state.identity?.stage ?? "",
    whatBuild: state.product?.whatBuild ?? "",
    problemSolved: state.product?.problemSolved ?? "",
    coreFeatures: listText(state.product?.coreFeatures),
    customerBenefits: listText(state.product?.customerBenefits),
    differentiation: state.product?.differentiation ?? "",
    targetIndustries: listText(state.icp?.targetIndustries),
    companySizes: state.icp?.companySizes ? [...state.icp.companySizes] : [],
    geographicMarkets: listText(state.icp?.geographicMarkets),
    buyerRoles: listText(state.icp?.buyerRoles),
    decisionMakers: listText(state.icp?.decisionMakers),
    customerPainPoints: listText(state.icp?.customerPainPoints),
    purchaseTriggers: listText(state.icp?.purchaseTriggers),
    positioning: state.marketing?.positioning ?? "",
    competitors: listText(state.marketing?.competitors),
    marketingObjectives: listText(state.marketing?.marketingObjectives),
    acquisitionChannels: listText(state.marketing?.acquisitionChannels),
    businessGoals: listText(state.marketing?.businessGoals),
    linkedinUrl: state.social?.linkedinUrl ?? "",
    xUrl: state.social?.xUrl ?? "",
  };
}

function payloadForStep(step: OnboardingStepId, values: FormValues): Record<string, unknown> {
  switch (step) {
    case 1:
      return {
        name: values.name,
        websiteUrl: values.websiteUrl,
        description: values.description,
        industry: values.industry,
        stage: values.stage === "" ? undefined : values.stage,
      };
    case 2:
      return { linkedinUrl: values.linkedinUrl, xUrl: values.xUrl };
    case 3:
      return {
        whatBuild: values.whatBuild,
        problemSolved: values.problemSolved,
        coreFeatures: values.coreFeatures,
        customerBenefits: values.customerBenefits,
        differentiation: values.differentiation,
      };
    case 4:
      return {
        targetIndustries: values.targetIndustries,
        companySizes: values.companySizes,
        geographicMarkets: values.geographicMarkets,
        buyerRoles: values.buyerRoles,
        decisionMakers: values.decisionMakers,
        customerPainPoints: values.customerPainPoints,
        purchaseTriggers: values.purchaseTriggers,
      };
    case 5:
      return {
        positioning: values.positioning,
        competitors: values.competitors,
        marketingObjectives: values.marketingObjectives,
        acquisitionChannels: values.acquisitionChannels,
        businessGoals: values.businessGoals,
      };
  }
}

type FieldErrors = Record<string, string>;

function validateStep(
  step: OnboardingStepId,
  values: FormValues,
  tier: "draft" | "full",
): { data: Record<string, unknown> | null; errors: FieldErrors } {
  const schema = getOnboardingStepSchema(step, tier);
  const result = schema.safeParse(payloadForStep(step, values));
  if (result.success) {
    return { data: result.data as Record<string, unknown>, errors: {} };
  }
  const errors: FieldErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path.join(".");
    if (field !== "" && !(field in errors)) errors[field] = issue.message;
  }
  return { data: null, errors };
}

function errorsFromApiIssues(issues: OnboardingApiIssue[]): FieldErrors {
  const errors: FieldErrors = {};
  for (const issue of issues) {
    if (!(issue.field in errors)) errors[issue.field] = issue.message;
  }
  return errors;
}

const STEP_FIELDS: Record<OnboardingStepId, (keyof FormValues)[]> = {
  1: ["name", "websiteUrl", "description", "industry", "stage"],
  2: ["linkedinUrl", "xUrl"],
  3: ["whatBuild", "problemSolved", "coreFeatures", "customerBenefits", "differentiation"],
  4: [
    "targetIndustries",
    "companySizes",
    "geographicMarkets",
    "buyerRoles",
    "decisionMakers",
    "customerPainPoints",
    "purchaseTriggers",
  ],
  5: ["positioning", "competitors", "marketingObjectives", "acquisitionChannels", "businessGoals"],
};

const ALL_FORM_FIELDS = Object.keys(EMPTY_FORM) as (keyof FormValues)[];

/** Optional fields per step, rendered inside the collapsible details drawer. */
const OPTIONAL_FIELDS_BY_STEP: Record<OnboardingStepId, (keyof FormValues)[]> = {
  1: ["description"],
  2: ["linkedinUrl", "xUrl"],
  3: ["coreFeatures", "customerBenefits", "differentiation"],
  4: ["companySizes", "geographicMarkets", "decisionMakers", "purchaseTriggers"],
  5: ["competitors", "acquisitionChannels", "businessGoals"],
};

const ONBOARDING_STEP_IDS: OnboardingStepId[] = [1, 2, 3, 4, 5];

function stepHasOptionalData(step: OnboardingStepId, values: FormValues): boolean {
  return OPTIONAL_FIELDS_BY_STEP[step].some((field) => {
    const value = values[field];
    return Array.isArray(value) ? value.length > 0 : value.trim() !== "";
  });
}

function OptionalDetails({
  step,
  expanded,
  onToggle,
  children,
}: {
  step: OnboardingStepId;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="border-t border-[var(--surface-border)] pt-5">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={`optional-step-${String(step)}`}
        onClick={onToggle}
        className="font-mono text-xs tracking-[0.08em] text-[var(--text-muted)] underline underline-offset-4 hover:text-[var(--text-primary)]"
      >
        {expanded
          ? "− Hide optional details"
          : "+ Add optional details (used by Claude for deeper context)"}
      </button>
      <div id={`optional-step-${String(step)}`} hidden={!expanded} className="mt-5 space-y-5">
        {children}
      </div>
    </div>
  );
}

function createZeroEditSeqs(): Record<keyof FormValues, number> {
  return Object.fromEntries(ALL_FORM_FIELDS.map((field) => [field, 0])) as Record<
    keyof FormValues,
    number
  >;
}

const LIST_STRING_FIELDS = new Set<keyof FormValues>([
  "coreFeatures",
  "customerBenefits",
  "targetIndustries",
  "geographicMarkets",
  "buyerRoles",
  "decisionMakers",
  "customerPainPoints",
  "purchaseTriggers",
  "competitors",
  "marketingObjectives",
  "acquisitionChannels",
  "businessGoals",
]);

/** Formatting-insensitive comparison (list separators, whitespace runs, trim). */
function normalizedForCompare(field: keyof FormValues, value: string | string[]): string {
  if (Array.isArray(value)) {
    return value
      .map((item) => item.trim())
      .filter(Boolean)
      .join("\n");
  }
  if (LIST_STRING_FIELDS.has(field)) {
    return value
      .split(/[\n,]/)
      .map((item) => item.trim())
      .filter(Boolean)
      .join("\n");
  }
  return value.replace(/\s+/g, " ").trim();
}

function fieldValueEquals(a: string | string[], b: string | string[]): boolean {
  if (typeof a === "string" && typeof b === "string") return a === b;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => item === b[index]);
  }
  return false;
}

function isStepDirty(step: OnboardingStepId, current: FormValues, synced: FormValues): boolean {
  return STEP_FIELDS[step].some((field) => !fieldValueEquals(current[field], synced[field]));
}

function hasAnyUnsavedChanges(current: FormValues, synced: FormValues): boolean {
  return (
    isStepDirty(1, current, synced) ||
    isStepDirty(2, current, synced) ||
    isStepDirty(3, current, synced) ||
    isStepDirty(4, current, synced) ||
    isStepDirty(5, current, synced)
  );
}

// --- Local draft recovery ---------------------------------------------------
// Unsaved edits are mirrored to localStorage so a crash/refresh mid-step never
// loses typed work. On load, only fields that were dirty relative to the
// last server-synced snapshot are replayed over the fresh server state, and
// only when the draft is at least as new as the server copy.

interface LocalDraft {
  userId: string;
  values: FormValues;
  synced: FormValues;
  step: OnboardingStepId;
  maxStep: number;
  savedAt: number;
}

function draftStorageKey(userId: string): string {
  return `outpost:onboarding-draft:${userId}`;
}

function normalizeFormValues(raw: unknown): FormValues | null {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const merged: FormValues = { ...EMPTY_FORM };
  for (const field of ALL_FORM_FIELDS) {
    const value = record[field];
    if (field === "companySizes") {
      if (Array.isArray(value)) {
        merged[field] = value.filter((item): item is string => typeof item === "string");
      }
    } else if (typeof value === "string") {
      merged[field] = value;
    }
  }
  return merged;
}

function readLocalDraft(userId: string): LocalDraft | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(draftStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalDraft>;
    const values = normalizeFormValues(parsed.values);
    const synced = normalizeFormValues(parsed.synced);
    if (!values || !synced || typeof parsed.savedAt !== "number") return null;
    const step = ONBOARDING_STEP_IDS.includes(parsed.step as OnboardingStepId)
      ? (parsed.step as OnboardingStepId)
      : 1;
    const maxStep =
      typeof parsed.maxStep === "number" ? Math.min(5, Math.max(1, parsed.maxStep)) : step;
    return { userId, values, synced, step, maxStep, savedAt: parsed.savedAt };
  } catch {
    return null;
  }
}

function writeLocalDraft(draft: LocalDraft): void {
  try {
    localStorage.setItem(draftStorageKey(draft.userId), JSON.stringify(draft));
  } catch {
    // Storage full/blocked — the in-memory wizard state is unaffected.
  }
}

function clearLocalDraft(userId: string): void {
  if (!userId) return;
  try {
    localStorage.removeItem(draftStorageKey(userId));
  } catch {
    // ignore
  }
}

/** Fields dirty in the draft (vs its synced snapshot) overlaid on `base`. */
function overlayDirtyDraft(base: FormValues, draft: LocalDraft): FormValues {
  const merged = { ...base };
  for (const field of ALL_FORM_FIELDS) {
    if (!fieldValueEquals(draft.values[field], draft.synced[field])) {
      (merged as Record<string, unknown>)[field] = draft.values[field];
    }
  }
  return merged;
}

export function OnboardingPage() {
  const { session, signOut } = useAuth();
  const token = session?.access_token ?? "";
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const editing = searchParams.get("edit") === "1";

  const stateQuery = useQuery({
    queryKey: ["onboarding", token],
    queryFn: () => getOnboarding(token),
    enabled: token !== "",
    retry: false,
  });

  const [values, setValues] = useState<FormValues>(EMPTY_FORM);
  const [step, setStep] = useState<OnboardingStepId>(1);
  const [maxStep, setMaxStep] = useState(1);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [optionalExpanded, setOptionalExpanded] = useState<Record<OnboardingStepId, boolean>>({
    1: false,
    2: false,
    3: false,
    4: false,
    5: false,
  });
  const [banner, setBanner] = useState<string | null>(null);
  const [lastFailedSave, setLastFailedSave] = useState<"continue" | "draft" | "complete" | null>(
    null,
  );
  const userId = session?.user?.id ?? "";
  // Seed/resync keyed by user (not raw token): a Supabase token refresh mid-
  // session must rebase via resync, never reseed and wipe in-progress edits.
  const initKey = userId || token;
  const lastAppliedServerRef = useRef<OnboardingState | null>(null);
  const stepRef = useRef<OnboardingStepId>(1);
  const maxStepRef = useRef(1);
  const [autofillStatus, setAutofillStatus] = useState<"idle" | "fetching" | "done" | "none">(
    "idle",
  );
  const lastAutofilledUrlRef = useRef<string | null>(null);
  const echoDropSignatureRef = useRef<string | null>(null);
  const [saving, setSaving] = useState(false);
  const initializedUserRef = useRef<string | null>(null);
  const syncedValuesRef = useRef<FormValues>(EMPTY_FORM);
  const latestValuesRef = useRef<FormValues>(EMPTY_FORM);
  const fieldEditSeqRef = useRef<Record<keyof FormValues, number>>(createZeroEditSeqs());
  const requestSeqRef = useRef(0);
  const latestAppliedSeqRef = useRef(0);
  const saveQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const pendingOpsRef = useRef(0);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const serverState = stateQuery.data;

  useEffect(() => {
    if (serverState && initializedUserRef.current !== initKey) {
      initializedUserRef.current = initKey;
      const initialValues = formFromState(serverState);
      syncedValuesRef.current = initialValues;
      latestValuesRef.current = initialValues;
      fieldEditSeqRef.current = createZeroEditSeqs();
      setValues(initialValues);
      setStep(serverState.currentStep as OnboardingStepId);
      setMaxStep(serverState.currentStep);
      lastAppliedServerRef.current = serverState;
      // Recover unsaved local edits from before a crash/refresh, unless the
      // server copy is newer (saved from another tab/device in the meantime).
      let effectiveValues = initialValues;
      const draft = readLocalDraft(userId);
      if (draft) {
        const serverUpdatedMs = serverState.updatedAt ? Date.parse(serverState.updatedAt) : 0;
        if (draft.savedAt >= serverUpdatedMs) {
          const recovered = overlayDirtyDraft(initialValues, draft);
          if (hasAnyUnsavedChanges(recovered, initialValues)) {
            effectiveValues = recovered;
            latestValuesRef.current = recovered;
            setValues(recovered);
            const recoveredMaxStep = Math.max(serverState.currentStep, draft.maxStep);
            setMaxStep(recoveredMaxStep);
            setStep(Math.min(Math.max(draft.step, 1), recoveredMaxStep) as OnboardingStepId);
          }
        }
      }
      // Never hide existing optional data: auto-expand steps that already have some.
      setOptionalExpanded({
        1: stepHasOptionalData(1, effectiveValues),
        2: stepHasOptionalData(2, effectiveValues),
        3: stepHasOptionalData(3, effectiveValues),
        4: stepHasOptionalData(4, effectiveValues),
        5: stepHasOptionalData(5, effectiveValues),
      });
    }
  }, [serverState, token, userId]);

  // Live resync: when the server state changes underneath us (own saves via
  // setQueryData, window-focus refetch, another tab/device), rebase the
  // synced baseline onto the fresh server values while preserving every
  // field the user has edited locally since the last sync.
  useEffect(() => {
    if (!serverState || initializedUserRef.current !== initKey) return;
    if (lastAppliedServerRef.current === serverState) return;
    lastAppliedServerRef.current = serverState;
    const fromServer = formFromState(serverState);
    const oldSynced = syncedValuesRef.current;
    const merged = { ...fromServer };
    for (const field of ALL_FORM_FIELDS) {
      if (!fieldValueEquals(latestValuesRef.current[field], oldSynced[field])) {
        (merged as Record<string, unknown>)[field] = latestValuesRef.current[field];
      }
    }
    syncedValuesRef.current = fromServer;
    latestValuesRef.current = merged;
    setValues(merged);
    setMaxStep((prev) => Math.max(prev, serverState.currentStep));
  }, [serverState, token]);

  useEffect(() => {
    stepRef.current = step;
  }, [step]);

  useEffect(() => {
    maxStepRef.current = maxStep;
  }, [maxStep]);

  function persistLocalDraftNow(): void {
    if (!userId) return;
    const values = latestValuesRef.current;
    const synced = syncedValuesRef.current;
    if (!hasAnyUnsavedChanges(values, synced)) {
      clearLocalDraft(userId);
      return;
    }
    writeLocalDraft({
      userId,
      values,
      synced,
      step: stepRef.current,
      maxStep: maxStepRef.current,
      savedAt: Date.now(),
    });
  }

  // Mirror unsaved edits to localStorage on every commit so a crash or
  // refresh never loses typed work (recovered on next load, see seed effect).
  useEffect(() => {
    if (initializedUserRef.current !== initKey) return;
    persistLocalDraftNow();
  }, [values, step, token, userId]);

  // Debounced silent autosave: after edits settle, persist the current step
  // at draft tier without banners. Failures stay quiet — the local draft
  // above preserves the work and manual saves surface real errors.
  useEffect(() => {
    if (initializedUserRef.current !== initKey) return;
    const timer = setTimeout(() => {
      const currentStep = stepRef.current;
      if (!isStepDirty(currentStep, latestValuesRef.current, syncedValuesRef.current)) return;
      const validated = validateStep(currentStep, latestValuesRef.current, "draft");
      if (!validated.data) return;
      // Never retry-loop an unchanged payload whose echo already dropped it:
      // the local draft keeps the values safe until the user edits or clicks.
      const signature = `${String(currentStep)}:${JSON.stringify(validated.data)}`;
      if (signature === echoDropSignatureRef.current) return;
      void persist(currentStep, "draft", { silent: true });
    }, 2000);
    return () => clearTimeout(timer);
  }, [values, step, token]);

  // Auto-expand a step's drawer whenever validation reports an error on one of
  // its optional fields, so the error is never hidden inside a collapsed panel.
  useEffect(() => {
    setOptionalExpanded((prev) => {
      let next = prev;
      for (const stepId of ONBOARDING_STEP_IDS) {
        if (OPTIONAL_FIELDS_BY_STEP[stepId].some((field) => errors[field]) && !prev[stepId]) {
          if (next === prev) next = { ...prev };
          next[stepId] = true;
        }
      }
      return next;
    });
  }, [errors]);

  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  useEffect(() => {
    function handleBeforeUnload(event: BeforeUnloadEvent): void {
      if (
        pendingOpsRef.current > 0 ||
        hasAnyUnsavedChanges(latestValuesRef.current, syncedValuesRef.current)
      ) {
        event.preventDefault();
      }
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, []);

  if (serverState?.status === "completed" && !editing) {
    return <Navigate to="/dashboard" replace />;
  }

  function set(field: keyof FormValues, value: string | string[]): void {
    fieldEditSeqRef.current[field] = fieldEditSeqRef.current[field] + 1;
    latestValuesRef.current = { ...latestValuesRef.current, [field]: value };
    setValues((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== field)));
  }

  function applySavedState(
    state: OnboardingState,
    sentSeq: number,
    sentEditSeqs: Record<keyof FormValues, number>,
    options?: {
      clearBanner?: boolean;
      sentStep?: OnboardingStepId;
      sentData?: Record<string, unknown>;
    },
  ): void {
    if (sentSeq < latestAppliedSeqRef.current) {
      return;
    }
    latestAppliedSeqRef.current = sentSeq;
    queryClient.setQueryData(["onboarding", token], state);
    const fromServer = formFromState(state);
    syncedValuesRef.current = fromServer;

    // Preserve any field edited locally while the save request was in flight so
    // an older server response can never overwrite newer user input. Also never
    // let an empty server echo wipe a field this save just sent with a value:
    // keep the local value (it stays dirty vs the synced baseline, so it
    // persists locally and retries on the next autosave).
    const savedFields = options?.sentStep ? STEP_FIELDS[options.sentStep] : [];
    const nextValues = { ...fromServer };
    for (const field of ALL_FORM_FIELDS) {
      const editedInFlight = fieldEditSeqRef.current[field] > sentEditSeqs[field];
      const sentValue = options?.sentData?.[field];
      const sentNonEmpty = Array.isArray(sentValue)
        ? sentValue.length > 0
        : typeof sentValue === "string" && sentValue.trim() !== "";
      const echoValue = fromServer[field];
      const echoEmpty = Array.isArray(echoValue)
        ? echoValue.length === 0
        : typeof echoValue === "string" && echoValue.trim() === "";
      // Same value, different formatting (comma list vs line list, trimmed
      // whitespace): keep the user's verbatim text instead of repainting the
      // field mid-typing.
      const verbatimEqual =
        savedFields.includes(field) &&
        normalizedForCompare(field, latestValuesRef.current[field]) !== "" &&
        normalizedForCompare(field, latestValuesRef.current[field]) ===
          normalizedForCompare(field, echoValue);
      if (
        editedInFlight ||
        verbatimEqual ||
        (savedFields.includes(field) && sentNonEmpty && echoEmpty)
      ) {
        (nextValues as Record<string, unknown>)[field] = latestValuesRef.current[field];
      }
    }
    latestValuesRef.current = nextValues;
    setValues(nextValues);
    setMaxStep((prev) => Math.max(prev, state.currentStep));
    setErrors((prev) =>
      Object.fromEntries(
        Object.entries(prev).filter(
          ([field]) =>
            fieldEditSeqRef.current[field as keyof FormValues] >
            sentEditSeqs[field as keyof FormValues],
        ),
      ),
    );
    if (options?.clearBanner !== false) {
      setBanner(null);
    }
    // Successful save: drop the local draft if nothing remains unsaved.
    persistLocalDraftNow();
  }

  function runSerialized<T>(task: () => Promise<T>): Promise<T> {
    pendingOpsRef.current += 1;
    setSaving(true);
    const run = saveQueueRef.current.catch(() => undefined).then(task);
    saveQueueRef.current = run.catch(() => undefined);
    return run.finally(() => {
      pendingOpsRef.current = Math.max(0, pendingOpsRef.current - 1);
      if (pendingOpsRef.current === 0) {
        setSaving(false);
      }
    });
  }

  async function saveCurrentStepValues(
    stepToSave: OnboardingStepId,
    tier: "draft" | "full",
    validationBanner: string,
    options?: { silent?: boolean; intent?: "continue" | "draft" },
  ): Promise<boolean> {
    const currentValues = latestValuesRef.current;
    const sentEditSeqs = { ...fieldEditSeqRef.current };
    const { data, errors: fieldErrors } = validateStep(stepToSave, currentValues, tier);
    if (!data) {
      if (!options?.silent) {
        setErrors(fieldErrors);
        setBanner(validationBanner);
        if (options?.intent) setLastFailedSave(options.intent);
      }
      return false;
    }
    const sentSeq = ++requestSeqRef.current;
    if (!options?.silent) {
      setBanner(null);
    }
    try {
      const state = await saveOnboardingStep(token, stepToSave, data);
      applySavedState(state, sentSeq, sentEditSeqs, {
        clearBanner: options?.silent !== true,
        sentStep: stepToSave,
        sentData: data,
      });
      // Verify the echo actually stored what was sent. A 200 whose echo drops
      // sent values (schema/step mismatch, dropped merge) must fail loudly
      // here instead of advancing on local-only data and surfacing later as
      // a 422 at completion.
      const echoValues = formFromState(state);
      const echoDropped = STEP_FIELDS[stepToSave].some((field) => {
        const sent = data[field];
        const sentNonEmpty = Array.isArray(sent)
          ? sent.length > 0
          : typeof sent === "string" && sent.trim() !== "";
        return sentNonEmpty && normalizedForCompare(field, echoValues[field]) === "";
      });
      if (echoDropped) {
        const signature = `${String(stepToSave)}:${JSON.stringify(data)}`;
        const repeatedEchoDrop = echoDropSignatureRef.current === signature;
        echoDropSignatureRef.current = signature;
        if (!options?.silent) {
          setBanner(
            "The server didn't store this step's answers. Your entries are still here — please retry.",
          );
          if (options?.intent) {
            setLastFailedSave(options.intent);
          }
        }
        if (!repeatedEchoDrop) {
          void stateQuery.refetch().catch(() => undefined);
        }
        return false;
      }
      echoDropSignatureRef.current = null;
      if (!options?.silent) {
        setLastFailedSave(null);
      }
      return true;
    } catch (error) {
      if (!options?.silent) {
        if (error instanceof OnboardingApiError) {
          setErrors(errorsFromApiIssues(error.issues));
          setBanner(error.message);
        } else {
          setBanner("Saving failed. Please try again.");
        }
        if (options?.intent) {
          setLastFailedSave(options.intent);
        }
      }
      // Re-fetch the server copy so the synced baseline is fresh; the resync
      // effect rebases it under the user's in-progress edits without
      // overwriting them, and the local draft keeps everything typed.
      void stateQuery.refetch().catch(() => undefined);
      return false;
    }
  }

  function persist(
    stepToSave: OnboardingStepId,
    tier: "draft" | "full",
    options?: { silent?: boolean; intent?: "continue" | "draft" },
  ): Promise<boolean> {
    return runSerialized(() =>
      saveCurrentStepValues(stepToSave, tier, "Please fix the highlighted fields.", options),
    );
  }

  async function handleContinue(): Promise<void> {
    if (await persist(step, "full", { intent: "continue" })) {
      setStep((prev) => Math.min(5, prev + 1) as OnboardingStepId);
    }
  }

  async function navigateWithDraftSave(targetStep: OnboardingStepId): Promise<void> {
    if (targetStep === step || targetStep > maxStep) return;
    const ok = await runSerialized(async () => {
      if (!isStepDirty(step, latestValuesRef.current, syncedValuesRef.current)) {
        return true;
      }
      return saveCurrentStepValues(
        step,
        "draft",
        "Save or fix the highlighted fields before switching steps.",
      );
    });
    if (ok) {
      setErrors({});
      setBanner(null);
      setStep(targetStep);
    }
  }

  async function handleBack(): Promise<void> {
    if (step === 1) return;
    await navigateWithDraftSave((step - 1) as OnboardingStepId);
  }

  async function handleStepPillClick(targetStep: OnboardingStepId): Promise<void> {
    await navigateWithDraftSave(targetStep);
  }

  async function runAutofill(): Promise<void> {
    const rawUrl = latestValuesRef.current.websiteUrl.trim();
    if (!rawUrl) return;
    const candidate = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    try {
      const parsed = new URL(candidate);
      if (!parsed.hostname.includes(".")) return;
    } catch {
      return;
    }
    if (lastAutofilledUrlRef.current === candidate || autofillStatus === "fetching") return;
    lastAutofilledUrlRef.current = candidate;
    setAutofillStatus("fetching");
    try {
      const result = await autofillWebsite(token, candidate);
      const current = latestValuesRef.current;
      let applied = false;
      if (!current.name.trim() && result.suggestedName) {
        set("name", result.suggestedName);
        applied = true;
      }
      if (!current.description.trim() && result.suggestedDescription) {
        set("description", result.suggestedDescription);
        applied = true;
      }
      if (!current.linkedinUrl.trim() && result.suggestedLinkedinUrl) {
        set("linkedinUrl", result.suggestedLinkedinUrl);
        applied = true;
      }
      if (!current.xUrl.trim() && result.suggestedXUrl) {
        set("xUrl", result.suggestedXUrl);
        applied = true;
      }
      if (!current.whatBuild.trim() && result.suggestedDescription) {
        set("whatBuild", result.suggestedDescription);
        applied = true;
      }
      setAutofillStatus(applied ? "done" : "none");
    } catch {
      setAutofillStatus("none");
    }
  }

  function applyPositioningTemplate(): void {
    const current = latestValuesRef.current;
    const icpFirst =
      current.targetIndustries
        .split(/[\n,]/)
        .map((item) => item.trim())
        .find(Boolean) ?? "";
    const problem = current.problemSolved.trim();
    const name = current.name.trim();
    set(
      "positioning",
      `For ${icpFirst || "[target customer]"} who struggle with ${problem || "[problem]"}, ${name || "[Company]"} is a [category] that helps teams achieve [key outcome].`,
    );
  }

  async function handleSaveDraft(): Promise<void> {
    const ok = await persist(step, "draft", { intent: "draft" });
    if (ok) {
      setBanner((prev) => prev ?? "Draft saved.");
    }
  }

  function handleRetrySave(): void {
    if (lastFailedSave === "continue") {
      void handleContinue();
    } else if (lastFailedSave === "draft") {
      void handleSaveDraft();
    } else if (lastFailedSave === "complete") {
      void handleComplete();
    }
  }

  async function handleComplete(): Promise<void> {
    // Persist any still-dirty steps first (e.g. values kept locally after an
    // echo-drop) so the completion gate reads back what is on screen.
    for (const stepId of ONBOARDING_STEP_IDS) {
      if (isStepDirty(stepId, latestValuesRef.current, syncedValuesRef.current)) {
        if (!(await persist(stepId, "draft"))) return;
      }
    }
    if (!(await persist(5, "full"))) return;
    await runSerialized(async () => {
      try {
        const state = await completeOnboarding(token);
        syncedValuesRef.current = formFromState(state);
        latestValuesRef.current = syncedValuesRef.current;
        setLastFailedSave(null);
        persistLocalDraftNow();
        queryClient.setQueryData(["onboarding", token], state);
        void queryClient.invalidateQueries({ queryKey: ["onboarding"] });
        void navigate("/dashboard", { replace: true });
      } catch (error) {
        if (error instanceof OnboardingApiError && error.issues.length > 0) {
          const first = error.issues[0];
          if (first?.step !== undefined) {
            setStep(first.step as OnboardingStepId);
          }
          setErrors(errorsFromApiIssues(error.issues));
          setBanner(
            "Some required information is still missing. Review the steps below and complete the highlighted fields.",
          );
        } else if (error instanceof OnboardingApiError) {
          setBanner(error.message);
          setLastFailedSave("complete");
        } else {
          setBanner("Could not finish onboarding. Please try again.");
          setLastFailedSave("complete");
        }
        void stateQuery.refetch().catch(() => undefined);
      }
    });
  }

  if (stateQuery.isPending) {
    return (
      <div className="outpost-dark min-h-screen bg-[var(--surface-ink)] text-[var(--text-primary)]">
        <p className="mx-auto max-w-2xl p-6 text-sm text-[var(--text-muted)]" role="status">
          Loading your onboarding progress…
        </p>
      </div>
    );
  }

  if (stateQuery.isError) {
    const message =
      stateQuery.error instanceof OnboardingApiError
        ? stateQuery.error.message
        : "Could not load your onboarding progress.";
    return (
      <div className="outpost-dark min-h-screen bg-[var(--surface-ink)] text-[var(--text-primary)]">
        <div className="mx-auto max-w-2xl p-6">
          <div className="border border-[var(--surface-border)] bg-[var(--surface-card)] p-6">
            <h1 className="text-lg font-semibold">Unable to load onboarding</h1>
            <p className="mt-2 text-sm text-[var(--text-muted)]" role="alert">
              {message}
            </p>
            <div className="mt-4 flex gap-3">
              <Button
                variant="primary"
                onClick={() => {
                  void stateQuery.refetch();
                }}
              >
                Retry
              </Button>
              <Button
                onClick={() => {
                  void signOut();
                }}
              >
                Sign out
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const stepMeta = ONBOARDING_STEPS.find((s) => s.id === step) ?? ONBOARDING_STEPS[0];
  const sectionByStep = {
    1: serverState?.identity,
    2: serverState?.social,
    3: serverState?.product,
    4: serverState?.icp,
    5: serverState?.marketing,
  } as const;

  return (
    <div className="outpost-dark min-h-screen bg-[var(--surface-ink)] text-[var(--text-primary)]">
      <div className="mx-auto max-w-2xl px-6 py-10">
        <header className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2.5">
            <PixelMark size={20} />
            <span className="font-display text-base font-semibold tracking-tight">Outpost</span>
          </span>
          <span className="flex items-center gap-4">
            <span className="border border-[var(--accent-pink)] px-2.5 py-1 font-mono text-[11px] tracking-[0.08em] text-[var(--accent-pink)] uppercase">
              Step {String(step).padStart(2, "0")} of 05
            </span>
            <button
              className="text-sm text-[var(--text-muted)] underline underline-offset-4 hover:text-[var(--text-primary)]"
              onClick={() => void signOut()}
            >
              Sign out
            </button>
          </span>
        </header>

        <div className="mt-8">
          <div
            className="h-1.5 overflow-hidden bg-[var(--surface-border)]"
            role="progressbar"
            aria-valuemin={1}
            aria-valuemax={5}
            aria-valuenow={step}
            aria-label={`Onboarding progress: step ${String(step)} of 5`}
          >
            <div
              className="h-full bg-[var(--accent-orange)] transition-all"
              style={{ width: `${String((step / 5) * 100)}%` }}
            />
          </div>
          <ol className="mt-3 grid grid-cols-5 gap-1.5" aria-label="Onboarding steps">
            {ONBOARDING_STEPS.map((s) => {
              const complete = isOnboardingStepComplete(s.id, sectionByStep[s.id]);
              return (
                <li key={s.id}>
                  <button
                    className={`w-full border px-2 py-2 text-left font-mono text-[11px] tracking-[0.08em] uppercase ${
                      s.id === step
                        ? "border-[var(--accent-orange)] bg-[var(--accent-orange)] font-semibold text-[var(--surface-ink)]"
                        : complete
                          ? "border-[var(--accent-pink)] text-[var(--accent-pink)]"
                          : "border-[var(--surface-border)] text-[var(--text-muted)]"
                    }`}
                    disabled={s.id > maxStep || saving}
                    aria-current={s.id === step ? "step" : undefined}
                    onClick={() => {
                      void handleStepPillClick(s.id);
                    }}
                  >
                    {s.id}. {s.title}
                    {complete && s.id !== step ? <span aria-hidden="true"> ✓</span> : null}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>

        <main className="mt-6 border border-[var(--surface-border)] bg-[var(--surface-card)] p-6">
          <SectionEyebrow
            label={`Step ${String(step).padStart(2, "0")} · ${stepMeta?.title ?? ""}`}
            square="orange"
            tone="orange"
            className="mb-3"
          />
          <h1 ref={headingRef} tabIndex={-1} className="text-xl font-bold tracking-tight">
            {stepMeta?.title}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            {step === 2
              ? `${stepMeta?.description ?? ""}. These are profile links only — Outpost never publishes for you.`
              : `${stepMeta?.description ?? ""}. Your progress saves at each step, so you can leave and pick up where you left off.`}
          </p>

          {banner ? (
            <div
              className="mt-4 flex flex-wrap items-center justify-between gap-3 border border-[var(--surface-border)] px-3 py-2 text-sm"
              role="status"
            >
              <span>{banner}</span>
              {lastFailedSave ? (
                <Button
                  variant="ghost"
                  className="font-mono text-xs tracking-[0.08em] uppercase"
                  onClick={handleRetrySave}
                >
                  Retry save
                </Button>
              ) : null}
            </div>
          ) : null}

          <div className="mt-6 space-y-5">
            {step === 1 && (
              <>
                <TextField
                  id="company-name"
                  label="Company name"
                  required
                  value={values.name}
                  onChange={(v) => {
                    set("name", v);
                  }}
                  error={errors.name}
                  placeholder="Acme Inc"
                />
                <div
                  onBlur={() => {
                    if (!latestValuesRef.current.name.trim()) {
                      void runAutofill();
                    }
                  }}
                >
                  <TextField
                    id="company-website"
                    label="Company website"
                    required
                    type="url"
                    value={values.websiteUrl}
                    onChange={(v) => {
                      lastAutofilledUrlRef.current = null;
                      setAutofillStatus("idle");
                      set("websiteUrl", v);
                    }}
                    error={errors.websiteUrl}
                    placeholder="https://acme.com"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    variant="secondary"
                    loading={autofillStatus === "fetching"}
                    disabled={!values.websiteUrl.trim()}
                    onClick={() => {
                      void runAutofill();
                    }}
                  >
                    Auto-fill from site
                  </Button>
                  {autofillStatus === "fetching" ? (
                    <span
                      role="status"
                      className="font-mono text-[11px] tracking-[0.08em] text-[var(--text-muted)] uppercase"
                    >
                      Fetching site metadata…
                    </span>
                  ) : autofillStatus === "done" ? (
                    <span
                      role="status"
                      className="font-mono text-[11px] tracking-[0.08em] text-[var(--accent-color)] uppercase"
                    >
                      Pre-filled from website
                    </span>
                  ) : autofillStatus === "none" ? (
                    <span
                      role="status"
                      className="font-mono text-[11px] tracking-[0.08em] text-[var(--text-muted)] uppercase"
                    >
                      No details found on that site.
                    </span>
                  ) : null}
                </div>
                <TextField
                  id="company-industry"
                  label="Industry"
                  required
                  value={values.industry}
                  onChange={(v) => {
                    set("industry", v);
                  }}
                  error={errors.industry}
                  placeholder="e.g. Fintech, SaaS, Healthcare"
                />
                <label className="block text-sm font-medium" htmlFor="company-stage">
                  Company stage <span aria-hidden="true">*</span>
                  <select
                    id="company-stage"
                    className={`${inputClass} ${errors.stage ? inputErr : inputOk}`}
                    value={values.stage}
                    required
                    aria-invalid={errors.stage ? true : undefined}
                    onChange={(e) => {
                      set("stage", e.target.value);
                    }}
                  >
                    <option value="">Select a stage</option>
                    {COMPANY_STAGES.map((stage) => (
                      <option key={stage.value} value={stage.value}>
                        {stage.label}
                      </option>
                    ))}
                  </select>
                  <FieldError id="company-stage-error" message={errors.stage} />
                </label>
                <OptionalDetails
                  step={1}
                  expanded={optionalExpanded[1]}
                  onToggle={() => {
                    setOptionalExpanded((prev) => ({ ...prev, 1: !prev[1] }));
                  }}
                >
                  <TextField
                    id="company-description"
                    label="Company description"
                    textarea
                    rows={4}
                    value={values.description}
                    onChange={(v) => {
                      set("description", v);
                    }}
                    error={errors.description}
                    placeholder="What does your company do, in a sentence or two?"
                  />
                </OptionalDetails>
              </>
            )}

            {step === 3 && (
              <>
                <TextField
                  id="what-build"
                  label="What does your company build?"
                  required
                  textarea
                  value={values.whatBuild}
                  onChange={(v) => {
                    set("whatBuild", v);
                  }}
                  error={errors.whatBuild}
                />
                <TextField
                  id="problem-solved"
                  label="What problem does it solve?"
                  required
                  textarea
                  value={values.problemSolved}
                  onChange={(v) => {
                    set("problemSolved", v);
                  }}
                  error={errors.problemSolved}
                />
                <OptionalDetails
                  step={3}
                  expanded={optionalExpanded[3]}
                  onToggle={() => {
                    setOptionalExpanded((prev) => ({ ...prev, 3: !prev[3] }));
                  }}
                >
                  <ListField
                    id="core-features"
                    label="Core product features"
                    value={values.coreFeatures}
                    onChange={(v) => {
                      set("coreFeatures", v);
                    }}
                    error={errors.coreFeatures}
                  />
                  <ListField
                    id="customer-benefits"
                    label="Main customer benefits"
                    value={values.customerBenefits}
                    onChange={(v) => {
                      set("customerBenefits", v);
                    }}
                    error={errors.customerBenefits}
                  />
                  <TextField
                    id="differentiation"
                    label="What makes your product different?"
                    textarea
                    value={values.differentiation}
                    onChange={(v) => {
                      set("differentiation", v);
                    }}
                    error={errors.differentiation}
                  />
                </OptionalDetails>
              </>
            )}

            {step === 4 && (
              <>
                <ListField
                  id="target-industries"
                  label="Target industries"
                  required
                  value={values.targetIndustries}
                  onChange={(v) => {
                    set("targetIndustries", v);
                  }}
                  error={errors.targetIndustries}
                />
                <ListField
                  id="buyer-roles"
                  label="Buyer roles"
                  required
                  value={values.buyerRoles}
                  onChange={(v) => {
                    set("buyerRoles", v);
                  }}
                  error={errors.buyerRoles}
                  suggestions={[
                    "Founder / CEO",
                    "CTO / VP Engineering",
                    "Head of Product",
                    "Head of Growth",
                    "VP Marketing",
                  ]}
                />
                <ListField
                  id="customer-pain-points"
                  label="Customer pain points"
                  required
                  value={values.customerPainPoints}
                  onChange={(v) => {
                    set("customerPainPoints", v);
                  }}
                  error={errors.customerPainPoints}
                  suggestions={[
                    "Manual, repetitive workflows",
                    "Scattered team & customer context",
                    "High customer acquisition cost",
                    "Slow time-to-value",
                    "Inconsistent GTM messaging",
                  ]}
                />
                <OptionalDetails
                  step={4}
                  expanded={optionalExpanded[4]}
                  onToggle={() => {
                    setOptionalExpanded((prev) => ({ ...prev, 4: !prev[4] }));
                  }}
                >
                  <fieldset>
                    <legend className="text-sm font-medium">Company sizes you sell to</legend>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {COMPANY_SIZE_VALUES.map((size) => {
                        const checked = values.companySizes.includes(size);
                        return (
                          <label
                            key={size}
                            className="flex items-center gap-1.5 border border-[var(--surface-border)] px-3 py-1.5 text-sm"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const next = e.target.checked
                                  ? [...values.companySizes, size]
                                  : values.companySizes.filter((s) => s !== size);
                                set("companySizes", next);
                              }}
                            />
                            {size} employees
                          </label>
                        );
                      })}
                    </div>
                    <FieldError id="company-sizes-error" message={errors.companySizes} />
                  </fieldset>
                  <ListField
                    id="geographic-markets"
                    label="Geographic markets"
                    value={values.geographicMarkets}
                    onChange={(v) => {
                      set("geographicMarkets", v);
                    }}
                    error={errors.geographicMarkets}
                  />
                  <ListField
                    id="decision-makers"
                    label="Decision-makers"
                    value={values.decisionMakers}
                    onChange={(v) => {
                      set("decisionMakers", v);
                    }}
                    error={errors.decisionMakers}
                  />
                  <ListField
                    id="purchase-triggers"
                    label="Purchase triggers"
                    value={values.purchaseTriggers}
                    onChange={(v) => {
                      set("purchaseTriggers", v);
                    }}
                    error={errors.purchaseTriggers}
                  />
                </OptionalDetails>
              </>
            )}

            {step === 5 && (
              <>
                <div className="flex justify-end">
                  <Button
                    variant="ghost"
                    className="font-mono text-xs tracking-[0.08em] uppercase"
                    onClick={applyPositioningTemplate}
                  >
                    Use quick template
                  </Button>
                </div>
                <TextField
                  id="positioning"
                  label="Current positioning"
                  required
                  textarea
                  value={values.positioning}
                  onChange={(v) => {
                    set("positioning", v);
                  }}
                  error={errors.positioning}
                  placeholder="For [ICP] who struggle with [problem], [Company] is a [category] that [key outcome]."
                />
                <ListField
                  id="marketing-objectives"
                  label="Primary marketing objectives"
                  required
                  value={values.marketingObjectives}
                  onChange={(v) => {
                    set("marketingObjectives", v);
                  }}
                  error={errors.marketingObjectives}
                  suggestions={[
                    "Generate qualified pipeline",
                    "Establish category positioning",
                    "Build founder-led LinkedIn presence",
                    "Launch new product or feature",
                    "Improve activation & retention",
                  ]}
                />
                <OptionalDetails
                  step={5}
                  expanded={optionalExpanded[5]}
                  onToggle={() => {
                    setOptionalExpanded((prev) => ({ ...prev, 5: !prev[5] }));
                  }}
                >
                  <ListField
                    id="competitors"
                    label="Main competitors"
                    value={values.competitors}
                    onChange={(v) => {
                      set("competitors", v);
                    }}
                    error={errors.competitors}
                  />
                  <ListField
                    id="acquisition-channels"
                    label="Current acquisition channels"
                    value={values.acquisitionChannels}
                    onChange={(v) => {
                      set("acquisitionChannels", v);
                    }}
                    error={errors.acquisitionChannels}
                  />
                  <ListField
                    id="business-goals"
                    label="Key business goals"
                    value={values.businessGoals}
                    onChange={(v) => {
                      set("businessGoals", v);
                    }}
                    error={errors.businessGoals}
                  />
                </OptionalDetails>
              </>
            )}

            {step === 2 && (
              <>
                <OptionalDetails
                  step={2}
                  expanded={optionalExpanded[2]}
                  onToggle={() => {
                    setOptionalExpanded((prev) => ({ ...prev, 2: !prev[2] }));
                  }}
                >
                  <TextField
                    id="linkedin-url"
                    label="Company LinkedIn URL"
                    type="url"
                    value={values.linkedinUrl}
                    onChange={(v) => {
                      set("linkedinUrl", v);
                    }}
                    error={errors.linkedinUrl}
                    placeholder="https://www.linkedin.com/company/acme"
                  />
                  <TextField
                    id="x-url"
                    label="Company X URL"
                    type="url"
                    value={values.xUrl}
                    onChange={(v) => {
                      set("xUrl", v);
                    }}
                    error={errors.xUrl}
                    placeholder="https://x.com/acme"
                  />
                </OptionalDetails>
              </>
            )}
          </div>

          <div className="sticky bottom-0 mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--surface-border)] bg-[var(--surface-card)] py-4">
            <div className="flex gap-2">
              <Button
                disabled={step === 1 || saving}
                onClick={() => {
                  void handleBack();
                }}
              >
                Back
              </Button>
              <Button
                disabled={saving}
                onClick={() => {
                  void handleSaveDraft();
                }}
              >
                Save draft
              </Button>
            </div>
            {step < 5 ? (
              <Button
                variant="primary"
                loading={saving}
                onClick={() => {
                  void handleContinue();
                }}
              >
                {saving ? (
                  "Saving…"
                ) : (
                  <>
                    Continue <span aria-hidden="true">→</span>
                  </>
                )}
              </Button>
            ) : (
              <Button
                variant="primary"
                loading={saving}
                onClick={() => {
                  void handleComplete();
                }}
              >
                {saving ? (
                  "Finishing…"
                ) : (
                  <>
                    Complete onboarding <span aria-hidden="true">→</span>
                  </>
                )}
              </Button>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
