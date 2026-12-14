import type { SupabaseClient } from "@supabase/supabase-js";
import {
  SuggestionSchema,
  type Suggestion,
  type SuggestionListFilter,
  type WorkspaceRole,
} from "@outpost/shared";
import type {
  SuggestionAuditRecord,
  SuggestionRepository,
  SuggestionTenant,
} from "./repository.js";

interface SuggestionRow {
  id: string;
  workspace_id: string;
  company_id: string;
  title: string;
  description: string;
  suggested_prompt: string;
  category: string;
  rationale: string;
  priority: number;
  status: string;
  dedupe_key: string;
  context_signature: string;
  evidence: string[];
  related_project_id: string | null;
  related_workflow_id: string | null;
  generated_at: string;
  dismissed_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

function toIsoTimestamp(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
}

function toNullableIsoTimestamp(value: string | null): string | null {
  return value ? toIsoTimestamp(value) : null;
}

function toSuggestion(row: SuggestionRow): Suggestion {
  return SuggestionSchema.parse({
    id: row.id,
    companyId: row.company_id,
    workspaceId: row.workspace_id,
    title: row.title,
    description: row.description,
    suggestedPrompt: row.suggested_prompt,
    category: row.category,
    rationale: row.rationale,
    priority: row.priority,
    status: row.status,
    dedupeKey: row.dedupe_key,
    contextSignature: row.context_signature,
    evidence: row.evidence,
    relatedProjectId: row.related_project_id,
    relatedWorkflowId: row.related_workflow_id,
    generatedAt: toIsoTimestamp(row.generated_at),
    dismissedAt: toNullableIsoTimestamp(row.dismissed_at),
    completedAt: toNullableIsoTimestamp(row.completed_at),
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
  });
}

function toColumns(suggestion: Suggestion): Record<string, unknown> {
  return {
    id: suggestion.id,
    workspace_id: suggestion.workspaceId,
    company_id: suggestion.companyId,
    title: suggestion.title,
    description: suggestion.description,
    suggested_prompt: suggestion.suggestedPrompt,
    category: suggestion.category,
    rationale: suggestion.rationale,
    priority: suggestion.priority,
    status: suggestion.status,
    dedupe_key: suggestion.dedupeKey,
    context_signature: suggestion.contextSignature,
    evidence: suggestion.evidence,
    related_project_id: suggestion.relatedProjectId,
    related_workflow_id: suggestion.relatedWorkflowId,
    generated_at: suggestion.generatedAt,
    dismissed_at: suggestion.dismissedAt,
    completed_at: suggestion.completedAt,
    created_at: suggestion.createdAt,
    updated_at: suggestion.updatedAt,
  };
}

/** Supabase-backed suggestion repository (tenant-scoped queries). */
export class SupabaseSuggestionRepository implements SuggestionRepository {
  constructor(private readonly client: SupabaseClient) {}

  async resolveTenant(userId: string): Promise<SuggestionTenant | null> {
    const membership = await this.client
      .from("workspace_members")
      .select("workspace_id, role")
      .eq("user_id", userId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (membership.error) throw membership.error;
    if (!membership.data) return null;
    const workspaceId = membership.data.workspace_id as string;
    const company = await this.client
      .from("companies")
      .select("id")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (company.error) throw company.error;
    if (!company.data) return null;
    return {
      workspaceId,
      companyId: company.data.id as string,
      role: membership.data.role as WorkspaceRole,
    };
  }

  async listSuggestions(
    workspaceId: string,
    companyId: string,
    filter: SuggestionListFilter,
  ): Promise<Suggestion[]> {
    const paged = await this.listSuggestionsPaged(workspaceId, companyId, filter);
    return paged.suggestions;
  }

  async listSuggestionsPaged(
    workspaceId: string,
    companyId: string,
    filter: SuggestionListFilter,
  ): Promise<{ suggestions: Suggestion[]; total: number }> {
    let query = this.client
      .from("suggestions")
      .select("*", { count: "exact" })
      .eq("workspace_id", workspaceId)
      .eq("company_id", companyId)
      .eq("status", filter.status)
      .order("priority", { ascending: false })
      .order("generated_at", { ascending: false });
    if (filter.category !== undefined) query = query.eq("category", filter.category);
    query = query.range(filter.offset, filter.offset + filter.limit - 1);
    const result = await query;
    if (result.error) throw result.error;
    const suggestions = (result.data as SuggestionRow[]).map(toSuggestion);
    return { suggestions, total: result.count ?? suggestions.length };
  }

  async findByDedupeKey(
    workspaceId: string,
    companyId: string,
    dedupeKey: string,
  ): Promise<Suggestion | null> {
    const result = await this.client
      .from("suggestions")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("company_id", companyId)
      .eq("dedupe_key", dedupeKey)
      .in("status", ["active", "dismissed", "completed"])
      .limit(1)
      .maybeSingle();
    if (result.error) throw result.error;
    return result.data ? toSuggestion(result.data as SuggestionRow) : null;
  }

  async findSuggestion(
    workspaceId: string,
    companyId: string,
    suggestionId: string,
  ): Promise<Suggestion | null> {
    const result = await this.client
      .from("suggestions")
      .select("*")
      .eq("id", suggestionId)
      .eq("workspace_id", workspaceId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (result.error) throw result.error;
    return result.data ? toSuggestion(result.data as SuggestionRow) : null;
  }

  async insertSuggestions(suggestions: Suggestion[]): Promise<Suggestion[]> {
    if (suggestions.length === 0) return [];
    const result = await this.client
      .from("suggestions")
      .insert(suggestions.map(toColumns))
      .select("*");
    if (result.error) throw result.error;
    return (result.data as SuggestionRow[]).map(toSuggestion);
  }

  async updateSuggestion(suggestion: Suggestion): Promise<Suggestion> {
    const result = await this.client
      .from("suggestions")
      .update(toColumns(suggestion))
      .eq("id", suggestion.id)
      .eq("workspace_id", suggestion.workspaceId)
      .eq("company_id", suggestion.companyId)
      .select("*")
      .single();
    if (result.error) throw result.error;
    return toSuggestion(result.data as SuggestionRow);
  }

  async recordAudit(audit: SuggestionAuditRecord): Promise<void> {
    const result = await this.client.from("audit_logs").insert({
      workspace_id: audit.workspaceId,
      company_id: audit.companyId,
      actor_user_id: audit.actorUserId,
      action: audit.action,
      metadata: audit.metadata,
    });
    if (result.error) throw result.error;
  }
}
