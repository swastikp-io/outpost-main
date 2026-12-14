import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ContentItemSchema,
  ContentVersionSchema,
  type ContentItem,
  type ContentPlatform,
  type ContentSearchInput,
  type ContentVersion,
  type WorkspaceRole,
} from "@outpost/shared";
import { toIsoTimestamp, toNullableIsoTimestamp } from "../timestamps.js";
import type { ContentMutation, ContentRepository, ResolvedMembership } from "./repository.js";

interface ContentRow {
  id: string;
  workspace_id: string;
  company_id: string;
  platform: string;
  body: string;
  content_type: string;
  status: string;
  approved_at: string | null;
  approved_by: string | null;
  source_conversation_id: string | null;
  campaign_reference: string | null;
  current_version: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

interface VersionRow {
  id: string;
  content_id: string;
  version_number: number;
  body: string;
  content_type: string;
  platform: string;
  status: string;
  change_note: string | null;
  created_by: string | null;
  created_at: string;
}

function toItem(row: ContentRow): ContentItem {
  return ContentItemSchema.parse({
    id: row.id,
    workspaceId: row.workspace_id,
    companyId: row.company_id,
    platform: row.platform,
    body: row.body,
    contentType: row.content_type,
    status: row.status,
    approvedAt: toNullableIsoTimestamp(row.approved_at),
    approvedBy: row.approved_by,
    sourceConversationId: row.source_conversation_id,
    campaignReference: row.campaign_reference,
    currentVersion: row.current_version,
    createdBy: row.created_by,
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
  });
}

function toVersion(row: VersionRow): ContentVersion {
  return ContentVersionSchema.parse({
    id: row.id,
    contentId: row.content_id,
    versionNumber: row.version_number,
    body: row.body,
    contentType: row.content_type,
    platform: row.platform,
    status: row.status,
    changeNote: row.change_note,
    createdBy: row.created_by,
    createdAt: toIsoTimestamp(row.created_at),
  });
}

function itemColumns(item: ContentItem): Record<string, unknown> {
  return {
    id: item.id,
    workspace_id: item.workspaceId,
    company_id: item.companyId,
    platform: item.platform,
    body: item.body,
    content_type: item.contentType,
    status: item.status,
    approved_at: item.approvedAt,
    approved_by: item.approvedBy,
    source_conversation_id: item.sourceConversationId,
    campaign_reference: item.campaignReference,
    current_version: item.currentVersion,
    created_by: item.createdBy,
    created_at: item.createdAt,
    updated_at: item.updatedAt,
  };
}

function versionColumns(version: ContentVersion, item: ContentItem): Record<string, unknown> {
  return {
    id: version.id,
    content_id: version.contentId,
    workspace_id: item.workspaceId,
    company_id: item.companyId,
    version_number: version.versionNumber,
    body: version.body,
    content_type: version.contentType,
    platform: version.platform,
    status: version.status,
    change_note: version.changeNote,
    created_by: version.createdBy,
    created_at: version.createdAt,
  };
}

function escapeLike(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

/**
 * Supabase-backed content repository (service-role client). Every query is
 * scoped by the membership-resolved workspace/company; tenancy itself is
 * established by `resolveMembership`, never by caller-supplied ids. Writes
 * are sequential (content row, version snapshot, audit row) — there is no
 * multi-statement transaction available through PostgREST.
 */
export class SupabaseContentRepository implements ContentRepository {
  constructor(private readonly client: SupabaseClient) {}

  async resolveMembership(userId: string): Promise<ResolvedMembership | null> {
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

  private async insertVersionAndAudit(mutation: ContentMutation): Promise<void> {
    const version = await this.client
      .from("content_versions")
      .insert(versionColumns(mutation.version, mutation.item));
    if (version.error) throw version.error;
    const audit = await this.client.from("audit_logs").insert({
      workspace_id: mutation.audit.workspaceId,
      company_id: mutation.audit.companyId,
      actor_user_id: mutation.audit.actorUserId,
      action: mutation.audit.action,
      metadata: mutation.audit.metadata,
    });
    if (audit.error) throw audit.error;
  }

  async insert(mutation: ContentMutation): Promise<ContentItem> {
    const inserted = await this.client
      .from("approved_content")
      .insert(itemColumns(mutation.item))
      .select("*")
      .single();
    if (inserted.error) throw inserted.error;
    await this.insertVersionAndAudit(mutation);
    return toItem(inserted.data as ContentRow);
  }

  async update(mutation: ContentMutation): Promise<ContentItem> {
    const updated = await this.client
      .from("approved_content")
      .update(itemColumns(mutation.item))
      .eq("id", mutation.item.id)
      .eq("workspace_id", mutation.item.workspaceId)
      .eq("company_id", mutation.item.companyId)
      .select("*")
      .single();
    if (updated.error) throw updated.error;
    await this.insertVersionAndAudit(mutation);
    return toItem(updated.data as ContentRow);
  }

  async find(
    workspaceId: string,
    companyId: string,
    contentId: string,
  ): Promise<ContentItem | null> {
    const result = await this.client
      .from("approved_content")
      .select("*")
      .eq("id", contentId)
      .eq("workspace_id", workspaceId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (result.error) throw result.error;
    return result.data ? toItem(result.data as ContentRow) : null;
  }

  async list(
    workspaceId: string,
    companyId: string,
    filter: Required<ContentSearchInput>,
  ): Promise<ContentItem[]> {
    const paged = await this.listPaged(workspaceId, companyId, filter);
    return paged.items;
  }

  async listPaged(
    workspaceId: string,
    companyId: string,
    filter: Required<ContentSearchInput>,
  ): Promise<{ items: ContentItem[]; total: number }> {
    let query = this.client
      .from("approved_content")
      .select("*", { count: "exact" })
      .eq("workspace_id", workspaceId)
      .eq("company_id", companyId)
      .order("created_at", { ascending: false });
    if (filter.platform !== undefined) query = query.eq("platform", filter.platform);
    if (filter.status !== undefined) query = query.eq("status", filter.status);
    if (filter.q !== undefined && filter.q !== "") {
      query = query.ilike("body", `%${escapeLike(filter.q)}%`);
    }
    if (filter.from !== undefined) query = query.gte("created_at", filter.from);
    if (filter.to !== undefined) query = query.lte("created_at", filter.to);
    query = query.range(filter.offset, filter.offset + filter.limit - 1);
    const result = await query;
    if (result.error) throw result.error;
    const items = (result.data as ContentRow[]).map(toItem);
    return { items, total: result.count ?? items.length };
  }

  async listVersions(
    workspaceId: string,
    companyId: string,
    contentId: string,
  ): Promise<ContentVersion[]> {
    const result = await this.client
      .from("content_versions")
      .select("*")
      .eq("content_id", contentId)
      .eq("workspace_id", workspaceId)
      .eq("company_id", companyId)
      .order("version_number", { ascending: true });
    if (result.error) throw result.error;
    return (result.data as VersionRow[]).map(toVersion);
  }

  async listApproved(
    workspaceId: string,
    companyId: string,
    platform: ContentPlatform | undefined,
  ): Promise<ContentItem[]> {
    let query = this.client
      .from("approved_content")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("company_id", companyId)
      .eq("status", "approved")
      .order("approved_at", { ascending: false });
    if (platform !== undefined) query = query.eq("platform", platform);
    const result = await query;
    if (result.error) throw result.error;
    return (result.data as ContentRow[]).map(toItem);
  }
}
