import type { OnboardingCompletionIssue } from "@outpost/shared";

export type OnboardingErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "VALIDATION_FAILED"
  | "COMPANY_NOT_FOUND"
  | "INVITATION_NOT_FOUND"
  | "DUPLICATE_COMPANY"
  | "CONFLICT"
  | "INVALID_TRANSITION"
  | "INVITATION_REVOKED"
  | "INVITATION_EXPIRED"
  | "ONBOARDING_INCOMPLETE";

export class OnboardingDomainError extends Error {
  readonly code: OnboardingErrorCode;
  readonly issues?: OnboardingCompletionIssue[];

  constructor(code: OnboardingErrorCode, message: string, issues?: OnboardingCompletionIssue[]) {
    super(message);
    this.name = "OnboardingDomainError";
    this.code = code;
    if (issues !== undefined) this.issues = issues;
  }
}
