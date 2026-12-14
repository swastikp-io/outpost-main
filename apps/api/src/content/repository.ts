import type {
  ContentItem,
  ContentPlatform,
  ContentSearchInput,
  ContentVersion,
  WorkspaceRole,
} from "@outpost/shared";

/** Tenancy resolved server-side from the authenticated user — never from input. */
export interface ResolvedMembership {
  workspaceId: string;
  companyId: string;
  role: WorkspaceRole;
}

export interface ContentAuditRecord {
  workspaceId: string;
  companyId: string;
  actorUserId: string;
  action: string;
  metadata: Record<string, unknown>;
}

/** One mutation persisted as item + version snapshot + audit row. */
export interface ContentMutation {
  item: ContentItem;
  version: ContentVersion;
  audit: ContentAuditRecord;
}

/**
 * Persistence port for the social content library. The service layer
 * (`ContentService`) owns validation, tenancy, permissions, and lifecycle
 * rules; implementations only store and query tenant-scoped records. This
 * keeps the business logic reusable by HTTP routes today and MCP tools later.
 */
export interface ContentRepository {
  resolveMembership(userId: string): Promise<ResolvedMembership | null>;
  insert(mutation: ContentMutation): Promise<ContentItem>;
  update(mutation: ContentMutation): Promise<ContentItem>;
  find(workspaceId: string, companyId: string, contentId: string): Promise<ContentItem | null>;
  list(
    workspaceId: string,
    companyId: string,
    filter: Required<ContentSearchInput>,
  ): Promise<ContentItem[]>;
  listPaged?(
    workspaceId: string,
    companyId: string,
    filter: Required<ContentSearchInput>,
  ): Promise<{ items: ContentItem[]; total: number }>;
  listVersions(
    workspaceId: string,
    companyId: string,
    contentId: string,
  ): Promise<ContentVersion[]>;
  listApproved(
    workspaceId: string,
    companyId: string,
    platform: ContentPlatform | undefined,
  ): Promise<ContentItem[]>;
}
