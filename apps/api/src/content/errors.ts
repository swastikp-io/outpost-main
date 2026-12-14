export type ContentErrorCode =
  | "COMPANY_NOT_FOUND"
  | "CONTENT_NOT_FOUND"
  | "FORBIDDEN"
  | "INVALID_TRANSITION"
  | "VALIDATION_FAILED";

export interface ContentIssue {
  path: string;
  message: string;
}

export class ContentDomainError extends Error {
  readonly code: ContentErrorCode;
  readonly issues?: ContentIssue[];

  constructor(code: ContentErrorCode, message: string, issues?: ContentIssue[]) {
    super(message);
    this.name = "ContentDomainError";
    this.code = code;
    if (issues !== undefined) this.issues = issues;
  }
}
