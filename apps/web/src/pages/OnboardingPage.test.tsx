import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Session } from "@supabase/supabase-js";
import type { OnboardingState } from "@outpost/shared";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../lib/authContext.js";
import { OnboardingPage } from "./OnboardingPage.js";

vi.mock("../lib/onboardingApi.js", () => {
  class OnboardingApiError extends Error {
    readonly status: number;
    readonly code: string;
    readonly issues: { step?: number; field: string; message: string }[];
    constructor(
      status: number,
      code: string,
      message: string,
      issues: { step?: number; field: string; message: string }[] = [],
    ) {
      super(message);
      this.status = status;
      this.code = code;
      this.issues = issues;
    }
  }
  return {
    OnboardingApiError,
    getOnboarding: vi.fn(),
    saveOnboardingStep: vi.fn(),
    completeOnboarding: vi.fn(),
    autofillWebsite: vi.fn(),
  };
});

import {
  autofillWebsite,
  completeOnboarding,
  getOnboarding,
  OnboardingApiError,
  saveOnboardingStep,
} from "../lib/onboardingApi.js";

const mockGet = vi.mocked(getOnboarding);
const mockSave = vi.mocked(saveOnboardingStep);
const mockComplete = vi.mocked(completeOnboarding);
const mockAutofill = vi.mocked(autofillWebsite);

function makeState(overrides: Partial<OnboardingState> = {}): OnboardingState {
  return {
    status: "not_started",
    currentStep: 1,
    companyId: null,
    workspaceId: "00000000-0000-4000-8000-000000000001",
    profileInitialized: false,
    initializedAt: null,
    updatedAt: null,
    identity: null,
    product: null,
    icp: null,
    marketing: null,
    social: null,
    attributes: {},
    ...overrides,
  };
}

const fakeAuth: AuthContextValue = {
  configured: true,
  session: { access_token: "test-token", user: { id: "user-1" } } as unknown as Session,
  loading: false,
  signIn: vi.fn().mockResolvedValue(null),
  signUp: vi.fn().mockResolvedValue({ error: null, needsConfirmation: false }),
  signOut: vi.fn().mockResolvedValue(undefined),
};

function renderOnboarding() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <AuthContext.Provider value={fakeAuth}>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/onboarding"]}>
          <OnboardingPage />
        </MemoryRouter>
      </QueryClientProvider>
    </AuthContext.Provider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe("company onboarding page", () => {
  it("shows useful validation messages for an invalid website URL and does not save", async () => {
    mockGet.mockResolvedValue(makeState());
    renderOnboarding();

    const name = await screen.findByLabelText(/Company name/);
    fireEvent.change(name, { target: { value: "Acme" } });
    fireEvent.change(screen.getByLabelText(/Company website/), {
      target: { value: "not a url" },
    });
    fireEvent.change(screen.getByLabelText(/Industry/), {
      target: { value: "SaaS" },
    });
    fireEvent.change(screen.getByLabelText(/Company stage/), {
      target: { value: "seed" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByText(/valid URL/)).toBeInTheDocument();
    expect(mockSave).not.toHaveBeenCalled();
  });

  it("saves a valid step 1 and advances to step 2", async () => {
    mockGet.mockResolvedValue(makeState());
    mockSave.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 2,
        companyId: "00000000-0000-4000-8000-000000000002",
        identity: {
          name: "Acme",
          websiteUrl: "https://acme.com/",
          industry: "SaaS",
          stage: "seed",
        },
      }),
    );
    renderOnboarding();

    fireEvent.change(await screen.findByLabelText(/Company name/), {
      target: { value: "Acme" },
    });
    fireEvent.change(screen.getByLabelText(/Company website/), {
      target: { value: "acme.com" },
    });
    fireEvent.change(screen.getByLabelText(/Industry/), {
      target: { value: "SaaS" },
    });
    fireEvent.change(screen.getByLabelText(/Company stage/), {
      target: { value: "seed" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    // Step 2 is now Social presence (low-friction step moved up).
    expect(await screen.findByRole("heading", { name: "Social presence" })).toBeInTheDocument();
    expect(mockSave).toHaveBeenCalledWith(
      "test-token",
      1,
      expect.objectContaining({ name: "Acme", websiteUrl: "https://acme.com/" }),
    );
  });

  it("resumes partial progress from the server after a refresh", async () => {
    mockGet.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 3,
        companyId: "00000000-0000-4000-8000-000000000002",
        identity: {
          name: "Acme",
          websiteUrl: "https://acme.com/",
          industry: "SaaS",
          stage: "seed",
        },
        product: { whatBuild: "Widgets", coreFeatures: undefined, customerBenefits: undefined },
      }),
    );
    renderOnboarding();

    expect(
      await screen.findByRole("heading", { name: "Product understanding" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/What does your company build/)).toHaveValue("Widgets");
  });

  it("completes onboarding from step 5 and navigates to the dashboard", async () => {
    mockGet.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 5,
        companyId: "00000000-0000-4000-8000-000000000002",
        identity: {
          name: "Acme",
          websiteUrl: "https://acme.com/",
          industry: "SaaS",
          stage: "seed",
        },
        product: {
          whatBuild: "Widgets",
          problemSolved: "Slow widgets",
          coreFeatures: undefined,
          customerBenefits: undefined,
        },
        icp: {
          targetIndustries: ["Fintech"],
          buyerRoles: ["CTO"],
          customerPainPoints: ["Slow onboarding"],
          geographicMarkets: undefined,
          decisionMakers: undefined,
          purchaseTriggers: undefined,
        },
        marketing: {
          positioning: "Fast widgets",
          marketingObjectives: ["Pipeline"],
          competitors: undefined,
          acquisitionChannels: undefined,
          businessGoals: undefined,
        },
      }),
    );
    mockSave.mockResolvedValue(
      makeState({
        currentStep: 5,
        marketing: {
          positioning: "Fast widgets",
          marketingObjectives: ["Pipeline"],
          competitors: undefined,
          acquisitionChannels: undefined,
          businessGoals: undefined,
        },
      }),
    );
    mockComplete.mockResolvedValue(
      makeState({ status: "completed", profileInitialized: true, currentStep: 5 }),
    );
    renderOnboarding();

    // Step 5 is now Marketing context; positioning is pre-filled from the server.
    expect(await screen.findByLabelText(/Current positioning/)).toHaveValue("Fast widgets");
    fireEvent.click(screen.getByRole("button", { name: "Complete onboarding" }));

    await waitFor(() => {
      expect(mockComplete).toHaveBeenCalledWith("test-token");
    });
    expect(mockSave).toHaveBeenCalled();
  });

  it("saves unsaved changes before navigating via step pills and skips redundant saves when clean", async () => {
    mockGet.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 3,
        companyId: "00000000-0000-4000-8000-000000000002",
        identity: {
          name: "Acme",
          websiteUrl: "https://acme.com/",
          industry: "SaaS",
          stage: "seed",
        },
      }),
    );
    mockSave.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 3,
        companyId: "00000000-0000-4000-8000-000000000002",
        identity: {
          name: "Acme",
          websiteUrl: "https://acme.com/",
          industry: "SaaS",
          stage: "seed",
        },
        product: {
          whatBuild: "Draft product summary",
          coreFeatures: undefined,
          customerBenefits: undefined,
        },
      }),
    );

    renderOnboarding();

    // Starts on step 3 ("Product understanding"). Switching to clean step 1 should not call save.
    await screen.findByRole("heading", { name: "Product understanding" });
    fireEvent.click(screen.getByRole("button", { name: "1. Company identity" }));
    expect(await screen.findByRole("heading", { name: "Company identity" })).toBeInTheDocument();
    expect(mockSave).not.toHaveBeenCalled();

    // Go back to step 3 cleanly, edit a field, then jump back to step 1 via step pill -> must save draft first.
    fireEvent.click(screen.getByRole("button", { name: "3. Product understanding" }));
    expect(
      await screen.findByRole("heading", { name: "Product understanding" }),
    ).toBeInTheDocument();
    expect(mockSave).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/What does your company build/), {
      target: { value: "Draft product summary" },
    });
    fireEvent.click(screen.getByRole("button", { name: "1. Company identity" }));

    await waitFor(() => {
      expect(mockSave).toHaveBeenCalledWith(
        "test-token",
        3,
        expect.objectContaining({ whatBuild: "Draft product summary" }),
      );
    });
    expect(await screen.findByRole("heading", { name: "Company identity" })).toBeInTheDocument();
  });

  it("keeps the user on the current step if save-before-navigation fails validation", async () => {
    mockGet.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 3,
        companyId: "00000000-0000-4000-8000-000000000002",
        identity: {
          name: "Acme",
          websiteUrl: "https://acme.com/",
          industry: "SaaS",
          stage: "seed",
        },
      }),
    );

    renderOnboarding();
    await screen.findByRole("heading", { name: "Product understanding" });

    // Navigate to step 1 cleanly, then enter an invalid URL and try jumping to step 3.
    fireEvent.click(screen.getByRole("button", { name: "1. Company identity" }));
    await screen.findByRole("heading", { name: "Company identity" });

    fireEvent.change(screen.getByLabelText(/Company website/), {
      target: { value: "bad url" },
    });
    fireEvent.click(screen.getByRole("button", { name: "3. Product understanding" }));

    expect(await screen.findByText(/valid URL/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Company identity" })).toBeInTheDocument();
    expect(screen.getByLabelText(/Company website/)).toHaveValue("bad url");
    expect(mockSave).not.toHaveBeenCalled();
  });

  it("saves dirty edits on Back and prevents an older in-flight save response from overwriting newer user input", async () => {
    mockGet.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 3,
        companyId: "00000000-0000-4000-8000-000000000002",
        identity: {
          name: "Acme",
          websiteUrl: "https://acme.com/",
          industry: "SaaS",
          stage: "seed",
        },
        product: {
          whatBuild: "Old build",
          problemSolved: "Old problem",
          coreFeatures: undefined,
          customerBenefits: undefined,
        },
      }),
    );

    let resolveFirstSave!: (value: OnboardingState) => void;
    mockSave
      .mockImplementationOnce(
        () =>
          new Promise<OnboardingState>((resolve) => {
            resolveFirstSave = resolve;
          }),
      )
      .mockResolvedValueOnce(
        makeState({
          status: "in_progress",
          currentStep: 4,
          companyId: "00000000-0000-4000-8000-000000000002",
          product: {
            whatBuild: "Newer local build",
            problemSolved: "Old problem",
            coreFeatures: undefined,
            customerBenefits: undefined,
          },
        }),
      );

    renderOnboarding();
    const buildInput = await screen.findByLabelText(/What does your company build/);
    fireEvent.change(buildInput, { target: { value: "In-flight build" } });

    // Start first save (stays pending while user continues typing).
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => {
      expect(mockSave).toHaveBeenCalledTimes(1);
    });

    // User edits the same input BEFORE the first response resolves.
    fireEvent.change(buildInput, { target: { value: "Newer local build" } });

    // First response arrives with the stale "In-flight build" value.
    resolveFirstSave(
      makeState({
        status: "in_progress",
        currentStep: 2,
        companyId: "00000000-0000-4000-8000-000000000002",
        product: {
          whatBuild: "In-flight build",
          problemSolved: "Old problem",
          coreFeatures: undefined,
          customerBenefits: undefined,
        },
      }),
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled();
    });
    // Newer user input MUST remain intact and NOT be overwritten by the stale response.
    expect(buildInput).toHaveValue("Newer local build");

    // Clicking Back saves the newer dirty input before leaving step 3.
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => {
      expect(mockSave).toHaveBeenNthCalledWith(
        2,
        "test-token",
        3,
        expect.objectContaining({ whatBuild: "Newer local build" }),
      );
    });
    // Back from step 3 (product) lands on step 2 (social) in the new order.
    expect(await screen.findByRole("heading", { name: "Social presence" })).toBeInTheDocument();
  });

  it("hides optional fields behind a disclosure until toggled", async () => {
    mockGet.mockResolvedValue(makeState());
    renderOnboarding();

    const toggle = await screen.findByRole("button", { name: /Add optional details/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByLabelText(/Company name/)).toBeVisible();
    expect(screen.getByLabelText(/Company description/)).not.toBeVisible();

    fireEvent.click(toggle);

    expect(screen.getByLabelText(/Company description/)).toBeVisible();
    expect(screen.getByRole("button", { name: /Hide optional details/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("auto-expands the optional drawer when optional data already exists", async () => {
    mockGet.mockResolvedValue(
      makeState({
        identity: {
          name: "Acme",
          websiteUrl: "https://acme.com",
          description: "Widget software for teams.",
          industry: "SaaS",
          stage: "seed",
        },
      }),
    );
    renderOnboarding();

    expect(await screen.findByLabelText(/Company description/)).toBeVisible();
    expect(screen.getByRole("button", { name: /Hide optional details/ })).toBeInTheDocument();
  });

  it("quick-add chips append values, dedupe, and register as dirty draft saves", async () => {
    mockGet.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 4,
        identity: {
          name: "Acme",
          websiteUrl: "https://acme.com",
          industry: "SaaS",
          stage: "seed",
        },
        product: {
          whatBuild: "Widgets",
          problemSolved: "Slow onboarding",
          coreFeatures: undefined,
          customerBenefits: undefined,
        },
      }),
    );
    mockSave.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 4,
        icp: {
          targetIndustries: ["Fintech"],
          buyerRoles: ["Founder / CEO"],
          customerPainPoints: undefined,
          geographicMarkets: undefined,
          decisionMakers: undefined,
          purchaseTriggers: undefined,
        },
      }),
    );
    renderOnboarding();

    const chip = await screen.findByRole("button", { name: "Founder / CEO" });
    fireEvent.click(chip);

    expect(screen.getByLabelText(/Buyer roles/)).toHaveValue("Founder / CEO");
    expect(screen.getByRole("button", { name: "✓ Founder / CEO" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => {
      expect(mockSave).toHaveBeenCalledWith(
        "test-token",
        4,
        expect.objectContaining({ buyerRoles: ["Founder / CEO"] }),
      );
    });
  });

  it("auto-expands the optional drawer when the server errors on an optional field", async () => {
    mockGet.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 3,
        identity: {
          name: "Acme",
          websiteUrl: "https://acme.com",
          industry: "SaaS",
          stage: "seed",
        },
        product: {
          whatBuild: "Widgets",
          problemSolved: "Slow onboarding",
          coreFeatures: undefined,
          customerBenefits: undefined,
        },
      }),
    );
    mockSave.mockRejectedValue(
      new OnboardingApiError(400, "VALIDATION_FAILED", "Server rejected this step.", [
        { field: "coreFeatures", message: "Core features look invalid." },
      ]),
    );
    renderOnboarding();

    await screen.findByRole("heading", { name: "Product understanding" });
    fireEvent.click(await screen.findByRole("button", { name: /Add optional details/ }));
    fireEvent.change(screen.getByLabelText(/Core product features/), {
      target: { value: "Fast setup" },
    });
    // Collapse again, then submit — the server error must reopen the drawer.
    fireEvent.click(screen.getByRole("button", { name: /Hide optional details/ }));
    expect(screen.getByLabelText(/Core product features/)).not.toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByText(/Core features look invalid/)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByLabelText(/Core product features/)).toBeVisible();
    });
  });

  it("fills positioning from the quick template using earlier-step values", async () => {
    mockGet.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 5,
        companyId: "00000000-0000-4000-8000-000000000002",
        identity: {
          name: "Acme",
          websiteUrl: "https://acme.com",
          industry: "SaaS",
          stage: "seed",
        },
        product: {
          whatBuild: "Widgets",
          problemSolved: "Slow onboarding",
          coreFeatures: undefined,
          customerBenefits: undefined,
        },
        icp: {
          targetIndustries: ["Fintech"],
          buyerRoles: ["CTO"],
          customerPainPoints: ["Slow onboarding"],
          geographicMarkets: undefined,
          decisionMakers: undefined,
          purchaseTriggers: undefined,
        },
      }),
    );
    mockSave.mockResolvedValue(makeState({ status: "in_progress", currentStep: 5 }));
    renderOnboarding();

    fireEvent.click(await screen.findByRole("button", { name: "Use quick template" }));

    expect(screen.getByLabelText(/Current positioning/)).toHaveValue(
      "For Fintech who struggle with Slow onboarding, Acme is a [category] that helps teams achieve [key outcome].",
    );

    // Template insertion registers as dirty: a draft save persists it.
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => {
      expect(mockSave).toHaveBeenCalledWith(
        "test-token",
        5,
        expect.objectContaining({
          positioning:
            "For Fintech who struggle with Slow onboarding, Acme is a [category] that helps teams achieve [key outcome].",
        }),
      );
    });
  });

  it("jumps to the earliest incomplete step (new numbering) on a 422 completion failure", async () => {
    mockGet.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 5,
        companyId: "00000000-0000-4000-8000-000000000002",
        identity: {
          name: "Acme",
          websiteUrl: "https://acme.com",
          industry: "SaaS",
          stage: "seed",
        },
        product: {
          whatBuild: "Widgets",
          coreFeatures: undefined,
          customerBenefits: undefined,
        },
        icp: {
          targetIndustries: ["Fintech"],
          buyerRoles: ["CTO"],
          customerPainPoints: ["Slow onboarding"],
          geographicMarkets: undefined,
          decisionMakers: undefined,
          purchaseTriggers: undefined,
        },
        marketing: {
          positioning: "Fast widgets",
          marketingObjectives: ["Pipeline"],
          competitors: undefined,
          acquisitionChannels: undefined,
          businessGoals: undefined,
        },
      }),
    );
    mockSave.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 5,
        marketing: {
          positioning: "Fast widgets",
          marketingObjectives: ["Pipeline"],
          competitors: undefined,
          acquisitionChannels: undefined,
          businessGoals: undefined,
        },
      }),
    );
    mockComplete.mockRejectedValue(
      new OnboardingApiError(422, "ONBOARDING_INCOMPLETE", "Onboarding is incomplete.", [
        { step: 3, field: "problemSolved", message: "Enter what problem it solves." },
      ]),
    );
    renderOnboarding();

    fireEvent.click(await screen.findByRole("button", { name: "Complete onboarding" }));

    expect(
      await screen.findByRole("heading", { name: "Product understanding" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/still missing/)).toBeInTheDocument();
  });

  it("auto-fills empty fields from website metadata and persists them as dirty", async () => {
    mockGet.mockResolvedValue(makeState());
    mockAutofill.mockResolvedValue({
      suggestedName: "Acme Inc",
      suggestedDescription: "Widgets for teams.",
      suggestedLinkedinUrl: "https://www.linkedin.com/company/acme",
      suggestedXUrl: "https://x.com/acme",
    });
    mockSave.mockResolvedValue(makeState({ status: "in_progress", currentStep: 1 }));
    renderOnboarding();

    fireEvent.change(await screen.findByLabelText(/Company website/), {
      target: { value: "acme.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Auto-fill from site" }));

    expect(await screen.findByText(/Pre-filled from website/)).toBeInTheDocument();
    expect(mockAutofill).toHaveBeenCalledWith("test-token", "https://acme.com");
    expect(screen.getByLabelText(/Company name/)).toHaveValue("Acme Inc");

    // Description lives in the optional drawer; expand and verify, then save.
    fireEvent.click(screen.getByRole("button", { name: /Add optional details/ }));
    expect(screen.getByLabelText(/Company description/)).toHaveValue("Widgets for teams.");

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => {
      expect(mockSave).toHaveBeenCalledWith(
        "test-token",
        1,
        expect.objectContaining({ name: "Acme Inc", description: "Widgets for teams." }),
      );
    });
  });

  it("autofill never overwrites text the user already typed", async () => {
    mockGet.mockResolvedValue(makeState());
    mockAutofill.mockResolvedValue({
      suggestedName: "Other Co",
      suggestedDescription: "Scraped description.",
      suggestedLinkedinUrl: null,
      suggestedXUrl: null,
    });
    renderOnboarding();

    fireEvent.change(await screen.findByLabelText(/Company name/), {
      target: { value: "Mine" },
    });
    fireEvent.change(screen.getByLabelText(/Company website/), {
      target: { value: "acme.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Auto-fill from site" }));

    expect(await screen.findByText(/Pre-filled from website/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Company name/)).toHaveValue("Mine");
    fireEvent.click(screen.getByRole("button", { name: /Add optional details/ }));
    expect(screen.getByLabelText(/Company description/)).toHaveValue("Scraped description.");
  });

  it("recovers unsaved typed work from the local draft after a remount", async () => {
    mockGet.mockResolvedValue(makeState());
    const first = renderOnboarding();
    fireEvent.change(await screen.findByLabelText(/Company name/), {
      target: { value: "Acme" },
    });
    fireEvent.change(screen.getByLabelText(/Company website/), {
      target: { value: "acme.com" },
    });
    first.unmount();

    const second = renderOnboarding();
    expect(await screen.findByLabelText(/Company name/)).toHaveValue("Acme");
    expect(screen.getByLabelText(/Company website/)).toHaveValue("acme.com");
    second.unmount();
  });

  it("autosaves a dirty step to Supabase without any button click", async () => {
    mockGet.mockResolvedValue(makeState());
    mockSave.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 1,
        identity: { name: "Acme", websiteUrl: "https://acme.com/" },
      }),
    );
    renderOnboarding();

    fireEvent.change(await screen.findByLabelText(/Company name/), {
      target: { value: "Acme" },
    });
    fireEvent.change(screen.getByLabelText(/Company website/), {
      target: { value: "acme.com" },
    });

    await waitFor(
      () => {
        expect(mockSave).toHaveBeenCalledWith(
          "test-token",
          1,
          expect.objectContaining({ name: "Acme", websiteUrl: "https://acme.com/" }),
        );
      },
      { timeout: 4000 },
    );
  });

  it("keeps typed values on save failure, rebases from a refetch, and retries via Retry save", async () => {
    mockGet.mockResolvedValueOnce(makeState()).mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 1,
        identity: {
          name: "Server Name",
          websiteUrl: "https://acme.com/",
          description: "From another tab.",
        },
      }),
    );
    mockSave.mockRejectedValueOnce(new Error("network down")).mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 2,
        identity: {
          name: "Mine",
          websiteUrl: "https://acme.com/",
          description: "From another tab.",
          industry: "SaaS",
          stage: "seed",
        },
      }),
    );
    renderOnboarding();

    fireEvent.change(await screen.findByLabelText(/Company name/), {
      target: { value: "Mine" },
    });
    fireEvent.change(screen.getByLabelText(/Company website/), {
      target: { value: "acme.com" },
    });
    fireEvent.change(screen.getByLabelText(/Industry/), {
      target: { value: "SaaS" },
    });
    fireEvent.change(screen.getByLabelText(/Company stage/), {
      target: { value: "seed" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByText(/Saving failed/)).toBeInTheDocument();
    // Typed work is untouched by the failure.
    expect(screen.getByLabelText(/Company name/)).toHaveValue("Mine");

    // The failure refetch rebases server-side changes under local edits:
    // untouched description picks up the other tab's value, name stays local.
    fireEvent.click(screen.getByRole("button", { name: /Add optional details/ }));
    expect(screen.getByLabelText(/Company description/)).toHaveValue("From another tab.");
    expect(screen.getByLabelText(/Company name/)).toHaveValue("Mine");

    fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
    expect(await screen.findByRole("heading", { name: "Social presence" })).toBeInTheDocument();
  });

  it("never wipes a just-saved field when the server echo comes back empty for it", async () => {
    mockGet.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 3,
        identity: {
          name: "Acme",
          websiteUrl: "https://acme.com",
          industry: "SaaS",
          stage: "seed",
        },
      }),
    );
    // Server accepts the save (200) but its echo drops the typed product fields.
    mockSave.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 3,
        identity: {
          name: "Acme",
          websiteUrl: "https://acme.com",
          industry: "SaaS",
          stage: "seed",
        },
        product: null,
      }),
    );
    renderOnboarding();

    fireEvent.change(await screen.findByLabelText(/What does your company build/), {
      target: { value: "Widgets" },
    });
    fireEvent.change(screen.getByLabelText(/What problem does it solve/), {
      target: { value: "Slow onboarding" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => {
      expect(mockSave).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled();
    });
    expect(screen.getByLabelText(/What does your company build/)).toHaveValue("Widgets");
    expect(screen.getByLabelText(/What problem does it solve/)).toHaveValue("Slow onboarding");
  });

  it("keeps the user's verbatim formatting when the server echo only normalizes it", async () => {
    mockGet.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 4,
        identity: {
          name: "Acme",
          websiteUrl: "https://acme.com",
          industry: "SaaS",
          stage: "seed",
        },
        product: {
          whatBuild: "Widgets",
          problemSolved: "Slow onboarding",
          coreFeatures: undefined,
          customerBenefits: undefined,
        },
      }),
    );
    mockSave.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 4,
        icp: {
          targetIndustries: ["Fintech"],
          buyerRoles: ["CTO", "VP Sales"],
          customerPainPoints: ["Slow onboarding"],
          geographicMarkets: undefined,
          decisionMakers: undefined,
          purchaseTriggers: undefined,
        },
      }),
    );
    renderOnboarding();

    fireEvent.change(await screen.findByLabelText(/Buyer roles/), {
      target: { value: "CTO, VP Sales" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled();
    });
    // Server echoes the list newline-joined; the field must not be repainted.
    expect(screen.getByLabelText(/Buyer roles/)).toHaveValue("CTO, VP Sales");
  });

  it("blocks Continue and offers Retry when the server echo drops saved answers", async () => {
    const identity = {
      name: "Acme",
      websiteUrl: "https://acme.com",
      industry: "SaaS",
      stage: "seed" as const,
    };
    mockGet
      .mockResolvedValueOnce(makeState({ status: "in_progress", currentStep: 3, identity }))
      .mockResolvedValue(makeState({ status: "in_progress", currentStep: 3, identity }));
    mockSave
      .mockResolvedValueOnce(
        makeState({ status: "in_progress", currentStep: 3, identity, product: null }),
      )
      .mockResolvedValue(
        makeState({
          status: "in_progress",
          currentStep: 4,
          identity,
          product: {
            whatBuild: "Widgets",
            problemSolved: "Slow onboarding",
            coreFeatures: undefined,
            customerBenefits: undefined,
          },
        }),
      );
    renderOnboarding();

    fireEvent.change(await screen.findByLabelText(/What does your company build/), {
      target: { value: "Widgets" },
    });
    fireEvent.change(screen.getByLabelText(/What problem does it solve/), {
      target: { value: "Slow onboarding" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByText(/didn't store this step's answers/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Product understanding" })).toBeInTheDocument();
    expect(screen.getByLabelText(/What does your company build/)).toHaveValue("Widgets");

    fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
    expect(await screen.findByRole("heading", { name: "Ideal customers" })).toBeInTheDocument();
  });

  it("persists still-dirty earlier steps before completing", async () => {
    // Local draft: product filled locally (dirty vs its synced snapshot),
    // step 5 reached. Server state has marketing filled but no product.
    const syncedValues = {
      name: "Acme",
      websiteUrl: "https://acme.com",
      industry: "SaaS",
      stage: "seed",
      positioning: "Fast widgets",
      marketingObjectives: "Pipeline",
    };
    localStorage.setItem(
      "outpost:onboarding-draft:user-1",
      JSON.stringify({
        userId: "user-1",
        values: {
          ...syncedValues,
          whatBuild: "Widgets",
          problemSolved: "Slow onboarding",
        },
        synced: syncedValues,
        step: 5,
        maxStep: 5,
        savedAt: Date.now(),
      }),
    );
    mockGet.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 5,
        identity: {
          name: "Acme",
          websiteUrl: "https://acme.com",
          industry: "SaaS",
          stage: "seed",
        },
        marketing: {
          positioning: "Fast widgets",
          marketingObjectives: ["Pipeline"],
          competitors: undefined,
          acquisitionChannels: undefined,
          businessGoals: undefined,
        },
      }),
    );
    mockSave.mockImplementation((_token: string, step: number, data: Record<string, unknown>) =>
      Promise.resolve(
        makeState({
          status: "in_progress",
          currentStep: step,
          product:
            step === 3
              ? {
                  whatBuild: String(data.whatBuild ?? ""),
                  problemSolved: String(data.problemSolved ?? ""),
                  coreFeatures: undefined,
                  customerBenefits: undefined,
                }
              : null,
          marketing: {
            positioning: "Fast widgets",
            marketingObjectives: ["Pipeline"],
            competitors: undefined,
            acquisitionChannels: undefined,
            businessGoals: undefined,
          },
        }),
      ),
    );
    mockComplete.mockResolvedValue(
      makeState({ status: "completed", profileInitialized: true, currentStep: 5 }),
    );
    renderOnboarding();

    fireEvent.click(await screen.findByRole("button", { name: "Complete onboarding" }));

    await waitFor(() => {
      expect(mockComplete).toHaveBeenCalledWith("test-token");
    });
    expect(mockSave).toHaveBeenCalledWith(
      "test-token",
      3,
      expect.objectContaining({ whatBuild: "Widgets", problemSolved: "Slow onboarding" }),
    );
  });

  it("does not autosave-loop when the server echo keeps dropping the same payload", async () => {
    mockGet.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 2,
        identity: {
          name: "Acme",
          websiteUrl: "https://acme.com",
          industry: "SaaS",
          stage: "seed",
        },
      }),
    );
    // Every save responds 200 but the echo never contains the social links.
    mockSave.mockResolvedValue(
      makeState({
        status: "in_progress",
        currentStep: 2,
        identity: {
          name: "Acme",
          websiteUrl: "https://acme.com",
          industry: "SaaS",
          stage: "seed",
        },
        social: null,
      }),
    );
    renderOnboarding();

    fireEvent.click(await screen.findByRole("button", { name: /Add optional details/ }));
    fireEvent.change(screen.getByLabelText(/Company LinkedIn URL/), {
      target: { value: "https://www.linkedin.com/company/acme" },
    });

    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1), { timeout: 4000 });
    await new Promise((resolve) => setTimeout(resolve, 2300));
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(/Company LinkedIn URL/)).toHaveValue(
      "https://www.linkedin.com/company/acme",
    );
  }, 15000);
});
