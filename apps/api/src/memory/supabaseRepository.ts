import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CompanyMemoryEntrySchema,
  type CompanyMemoryEntry,
  type MemorySearchInput,
  type WorkspaceRole,
} from "@outpost/shared";
import { toIsoTimestamp, toNullableIsoTimestamp } from "../timestamps.js";
import type { MemoryAuditRecord, MemoryRepository, MemoryTenant } from "./repository.js";

interface MemoryRow {
  id: string;
  memory_type: string;
  title: string;
  content: string;
  source: string | null;
  source_reference: string | null;
  confidence: number | string;
  approval_status: string;
  supersedes_id: string | null;
  superseded_by: string | null;
  last_accessed_at: string | null;
  expiration_at: string | null;
  archived_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

function toEntry(row: MemoryRow): CompanyMemoryEntry {
  return CompanyMemoryEntrySchema.parse({
    id: row.id,
    memoryType: row.memory_type,
    title: row.title,
    content: row.content,
    source: row.source,
    sourceReference: row.source_reference,
    confidence: Number(row.confidence),
    approvalStatus: row.approval_status,
    supersedesId: row.supersedes_id,
    supersededBy: row.superseded_by,
    lastAccessedAt: toNullableIsoTimestamp(row.last_accessed_at),
    expirationAt: toNullableIsoTimestamp(row.expiration_at),
    archivedAt: toNullableIsoTimestamp(row.archived_at),
    createdBy: row.created_by,
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
  });
}

function toInsertColumns(
  workspaceId: string,
  companyId: string,
  entry: CompanyMemoryEntry,
): Record<string, unknown> {
  return {
    id: entry.id,
    workspace_id: workspaceId,
    company_id: companyId,
    ...toUpdateColumns(entry),
  };
}

function toUpdateColumns(entry: CompanyMemoryEntry): Record<string, unknown> {
  return {
    memory_type: entry.memoryType,
    title: entry.title,
    content: entry.content,
    source: entry.source,
    source_reference: entry.sourceReference,
    confidence: entry.confidence,
    approval_status: entry.approvalStatus,
    supersedes_id: entry.supersedesId,
    superseded_by: entry.supersededBy,
    last_accessed_at: entry.lastAccessedAt,
    expiration_at: entry.expirationAt,
    archived_at: entry.archivedAt,
    created_by: entry.createdBy,
    created_at: entry.createdAt,
    updated_at: entry.updatedAt,
  };
}

function escapeLike(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

/** Supabase-backed memory repository; structured SQL filters only. */
export class SupabaseMemoryRepository implements MemoryRepository {
  constructor(
    private readonly client: SupabaseClient,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async resolveTenant(userId: string): Promise<MemoryTenant | null> {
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

  async listEntries(
    workspaceId: string,
    companyId: string,
    filter: Required<MemorySearchInput>,
  ): Promise<CompanyMemoryEntry[]> {
    const paged = await this.listEntriesPaged(workspaceId, companyId, filter);
    return paged.entries;
  }

  async listEntriesPaged(
    workspaceId: string,
    companyId: string,
    filter: Required<MemorySearchInput>,
  ): Promise<{ entries: CompanyMemoryEntry[]; total: number }> {
    let query = this.client
      .from("company_memory")
      .select("*", { count: "exact" })
      .eq("workspace_id", workspaceId)
      .eq("company_id", companyId)
      .order("created_at", { ascending: false });
    if (filter.memoryType !== undefined) query = query.eq("memory_type", filter.memoryType);
    if (filter.approvalStatus !== undefined) {
      query = query.eq("approval_status", filter.approvalStatus);
    } else {
      query = query.neq("approval_status", "rejected");
    }
    if (filter.q !== undefined && filter.q !== "") {
      const pattern = `%${escapeLike(filter.q)}%`;
      query = query.or(
        `title.ilike.${pattern},content.ilike.${pattern},source.ilike.${pattern},source_reference.ilike.${pattern}`,
      );
    }
    if (!filter.includeOutdated) {
      const nowIso = this.now().toISOString();
      query = query
        .is("archived_at", null)
        .is("superseded_by", null)
        .or(`expiration_at.is.null,expiration_at.gt.${nowIso}`);
    }
    query = query.range(filter.offset, filter.offset + filter.limit - 1);
    const result = await query;
    if (result.error) throw result.error;
    const entries = (result.data as MemoryRow[]).map(toEntry);
    return { entries, total: result.count ?? entries.length };
  }

  async listBrandContext(
    workspaceId: string,
    companyId: string,
    q?: string,
  ): Promise<CompanyMemoryEntry[]> {
    const nowIso = this.now().toISOString();
    let query = this.client
      .from("company_memory")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("company_id", companyId)
      .in("memory_type", ["brand_voice", "positioning_decision"])
      .in("approval_status", ["verified", "user_approved"])
      .is("archived_at", null)
      .is("superseded_by", null)
      .or(`expiration_at.is.null,expiration_at.gt.${nowIso}`)
      .order("created_at", { ascending: false })
      .limit(10);
    if (q !== undefined && q !== "") {
      const pattern = `%${escapeLike(q)}%`;
      query = query.or(
        `title.ilike.${pattern},content.ilike.${pattern},source.ilike.${pattern},source_reference.ilike.${pattern}`,
      );
    }
    const result = await query;
    if (result.error) throw result.error;
    return (result.data as MemoryRow[]).map(toEntry);
  }

  async findEntry(
    workspaceId: string,
    companyId: string,
    entryId: string,
  ): Promise<CompanyMemoryEntry | null> {
    const result = await this.client
      .from("company_memory")
      .select("*")
      .eq("id", entryId)
      .eq("workspace_id", workspaceId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (result.error) throw result.error;
    return result.data ? toEntry(result.data as MemoryRow) : null;
  }

  async findBySourceReference(
    workspaceId: string,
    companyId: string,
    sourceReference: string,
  ): Promise<CompanyMemoryEntry | null> {
    const result = await this.client
      .from("company_memory")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("company_id", companyId)
      .eq("source_reference", sourceReference)
      .limit(1)
      .maybeSingle();
    if (result.error) throw result.error;
    return result.data ? toEntry(result.data as MemoryRow) : null;
  }

  async insert(
    workspaceId: string,
    companyId: string,
    entry: CompanyMemoryEntry,
  ): Promise<CompanyMemoryEntry> {
    const result = await this.client
      .from("company_memory")
      .insert(toInsertColumns(workspaceId, companyId, entry))
      .select("*")
      .single();
    if (result.error) throw result.error;
    return toEntry(result.data as MemoryRow);
  }

  async update(
    workspaceId: string,
    companyId: string,
    entry: CompanyMemoryEntry,
  ): Promise<CompanyMemoryEntry> {
    const result = await this.client
      .from("company_memory")
      .update(toUpdateColumns(entry))
      .eq("id", entry.id)
      .eq("workspace_id", workspaceId)
      .eq("company_id", companyId)
      .select("*")
      .single();
    if (result.error) throw result.error;
    return toEntry(result.data as MemoryRow);
  }

  async touchAccessed(
    workspaceId: string,
    companyId: string,
    entryIds: string[],
    atIso: string,
  ): Promise<void> {
    if (entryIds.length === 0) return;
    const result = await this.client
      .from("company_memory")
      .update({ last_accessed_at: atIso })
      .eq("workspace_id", workspaceId)
      .eq("company_id", companyId)
      .in("id", entryIds);
    if (result.error) throw result.error;
  }

  async recordAudit(audit: MemoryAuditRecord): Promise<void> {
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
