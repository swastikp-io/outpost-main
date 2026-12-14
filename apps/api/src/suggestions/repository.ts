import type { Suggestion, SuggestionListFilter, WorkspaceRole } from "@outpost/shared";

export interface SuggestionTenant {
  workspaceId: string;
  companyId: string;
  role: WorkspaceRole;
}

export interface SuggestionAuditRecord {
  workspaceId: string;
  companyId: string;
  actorUserId: string | null;
  action: string;
  metadata: Record<string, unknown>;
}

/** Persistence port for personalized marketing suggestions. */
export interface SuggestionRepository {
  resolveTenant(userId: string): Promise<SuggestionTenant | null>;
  listSuggestions(
    workspaceId: string,
    companyId: string,
    filter: SuggestionListFilter,
  ): Promise<Suggestion[]>;
  listSuggestionsPaged?(
    workspaceId: string,
    companyId: string,
    filter: SuggestionListFilter,
  ): Promise<{ suggestions: Suggestion[]; total: number }>;
  findByDedupeKey(
    workspaceId: string,
    companyId: string,
    dedupeKey: string,
  ): Promise<Suggestion | null>;
  findSuggestion(
    workspaceId: string,
    companyId: string,
    suggestionId: string,
  ): Promise<Suggestion | null>;
  insertSuggestions(suggestions: Suggestion[]): Promise<Suggestion[]>;
  updateSuggestion(suggestion: Suggestion): Promise<Suggestion>;
  recordAudit?(audit: SuggestionAuditRecord): Promise<void>;
}
