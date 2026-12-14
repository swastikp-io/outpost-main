import type { CompanyMemoryEntry, MemorySearchInput, WorkspaceRole } from "@outpost/shared";

export interface MemoryTenant {
  workspaceId: string;
  companyId: string;
  role: WorkspaceRole;
}

export interface MemoryAuditRecord {
  workspaceId: string;
  companyId: string;
  actorUserId: string | null;
  action: string;
  metadata: Record<string, unknown>;
}

/**
 * Persistence port for company memory. Structured filters only (SQL
 * equality/ILIKE) — semantic retrieval is deliberately not required here.
 */
export interface MemoryRepository {
  resolveTenant(userId: string): Promise<MemoryTenant | null>;
  listEntries(
    workspaceId: string,
    companyId: string,
    filter: Required<MemorySearchInput>,
  ): Promise<CompanyMemoryEntry[]>;
  listEntriesPaged?(
    workspaceId: string,
    companyId: string,
    filter: Required<MemorySearchInput>,
  ): Promise<{ entries: CompanyMemoryEntry[]; total: number }>;
  listBrandContext?(
    workspaceId: string,
    companyId: string,
    q?: string,
  ): Promise<CompanyMemoryEntry[]>;
  findEntry(
    workspaceId: string,
    companyId: string,
    entryId: string,
  ): Promise<CompanyMemoryEntry | null>;
  findBySourceReference(
    workspaceId: string,
    companyId: string,
    sourceReference: string,
  ): Promise<CompanyMemoryEntry | null>;
  insert(
    workspaceId: string,
    companyId: string,
    entry: CompanyMemoryEntry,
  ): Promise<CompanyMemoryEntry>;
  update(
    workspaceId: string,
    companyId: string,
    entry: CompanyMemoryEntry,
  ): Promise<CompanyMemoryEntry>;
  touchAccessed(
    workspaceId: string,
    companyId: string,
    entryIds: string[],
    atIso: string,
  ): Promise<void>;
  recordAudit?(audit: MemoryAuditRecord): Promise<void>;
}
