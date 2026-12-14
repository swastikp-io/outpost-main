import { parseApiEnv } from "@outpost/config";
import type { CompanyMemoryEntry, ContentItem, MemorySearchInput } from "@outpost/shared";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { MemoryService } from "./memory/service.js";
import type { MemoryAuditRecord, MemoryRepository, MemoryTenant } from "./memory/repository.js";
import type { AuthVerifier } from "./onboarding/auth.js";
import { OnboardingDomainError } from "./onboarding/errors.js";

const OWNER = "00000000-0000-4000-8000-000000000001";
const MEMBER = "00000000-0000-4000-8000-000000000002";
const VIEWER = "00000000-0000-4000-8000-000000000003";
const OUTSIDER = "00000000-0000-4000-8000-000000000004";
const WS = "00000000-0000-4000-8000-000000000011";
const CO = "00000000-0000-4000-8000-000000000021";
const WS_B = "00000000-0000-4000-8000-000000000012";
const CO_B = "00000000-0000-4000-8000-000000000022";

class InMemoryMemoryRepository implements MemoryRepository {
  readonly audits: MemoryAuditRecord[] = [];
  private readonly tenants = new Map<string, MemoryTenant>([
    [OWNER, { workspaceId: WS, companyId: CO, role: "owner" }],
    [MEMBER, { workspaceId: WS, companyId: CO, role: "member" }],
    [VIEWER, { workspaceId: WS, companyId: CO, role: "viewer" }],
    [OUTSIDER, { workspaceId: WS_B, companyId: CO_B, role: "owner" }],
  ]);
  private readonly entries = new Map<
    string,
    { entry: CompanyMemoryEntry; workspaceId: string; companyId: string }
  >();

  resolveTenant(userId: string): Promise<MemoryTenant | null> {
    return Promise.resolve(this.tenants.get(userId) ?? null);
  }
  listEntries(
    workspaceId: string,
    companyId: string,
    filter: Required<MemorySearchInput>,
  ): Promise<CompanyMemoryEntry[]> {
    return this.listEntriesPaged(workspaceId, companyId, filter).then((page) => page.entries);
  }
  listEntriesPaged(
    workspaceId: string,
    companyId: string,
    filter: Required<MemorySearchInput>,
  ): Promise<{ entries: CompanyMemoryEntry[]; total: number }> {
    let items = [...this.entries.values()]
      .filter((record) => record.workspaceId === workspaceId && record.companyId === companyId)
      .map((record) => structuredClone(record.entry));
    if (filter.memoryType !== undefined)
      items = items.filter((e) => e.memoryType === filter.memoryType);
    if (filter.approvalStatus !== undefined) {
      items = items.filter((e) => e.approvalStatus === filter.approvalStatus);
    } else {
      items = items.filter((e) => e.approvalStatus !== "rejected");
    }
    if (filter.q !== undefined && filter.q !== "") {
      const needle = filter.q.toLowerCase();
      items = items.filter(
        (e) =>
          e.title.toLowerCase().includes(needle) ||
          e.content.toLowerCase().includes(needle) ||
          (e.source?.toLowerCase().includes(needle) ?? false) ||
          (e.sourceReference?.toLowerCase().includes(needle) ?? false),
      );
    }
    if (!filter.includeOutdated) {
      const now = new Date();
      items = items.filter(
        (e) =>
          e.archivedAt === null &&
          e.supersededBy === null &&
          !(e.expirationAt !== null && new Date(e.expirationAt).getTime() <= now.getTime()),
      );
    }
    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return Promise.resolve({
      entries: items
        .slice(filter.offset, filter.offset + filter.limit)
        .map((e) => structuredClone(e)),
      total: items.length,
    });
  }
  findEntry(
    workspaceId: string,
    companyId: string,
    entryId: string,
  ): Promise<CompanyMemoryEntry | null> {
    const record = this.entries.get(entryId);
    if (record?.workspaceId !== workspaceId || record.companyId !== companyId) {
      return Promise.resolve(null);
    }
    return Promise.resolve(structuredClone(record.entry));
  }
  findBySourceReference(
    workspaceId: string,
    companyId: string,
    sourceReference: string,
  ): Promise<CompanyMemoryEntry | null> {
    for (const record of this.entries.values()) {
      if (
        record.workspaceId === workspaceId &&
        record.companyId === companyId &&
        record.entry.sourceReference === sourceReference
      ) {
        return Promise.resolve(structuredClone(record.entry));
      }
    }
    return Promise.resolve(null);
  }
  insert(
    workspaceId: string,
    companyId: string,
    entry: CompanyMemoryEntry,
  ): Promise<CompanyMemoryEntry> {
    this.entries.set(entry.id, { entry: structuredClone(entry), workspaceId, companyId });
    return Promise.resolve(structuredClone(entry));
  }
  update(
    workspaceId: string,
    companyId: string,
    entry: CompanyMemoryEntry,
  ): Promise<CompanyMemoryEntry> {
    const existing = this.entries.get(entry.id);
    if (existing && (existing.workspaceId !== workspaceId || existing.companyId !== companyId)) {
      return Promise.reject(new Error("Memory entry not found."));
    }
    this.entries.set(entry.id, { entry: structuredClone(entry), workspaceId, companyId });
    return Promise.resolve(structuredClone(entry));
  }
  touchAccessed(
    workspaceId: string,
    companyId: string,
    entryIds: string[],
    atIso: string,
  ): Promise<void> {
    for (const id of entryIds) {
      const record = this.entries.get(id);
      if (record?.workspaceId === workspaceId && record.companyId === companyId) {
        record.entry.lastAccessedAt = atIso;
      }
    }
    return Promise.resolve();
  }
  listBrandContext(
    workspaceId: string,
    companyId: string,
    q?: string,
  ): Promise<CompanyMemoryEntry[]> {
    const now = new Date();
    const needle = q?.toLowerCase();
    let items = [...this.entries.values()]
      .filter((record) => record.workspaceId === workspaceId && record.companyId === companyId)
      .map((record) => structuredClone(record.entry))
      .filter(
        (e) =>
          (e.memoryType === "brand_voice" || e.memoryType === "positioning_decision") &&
          (e.approvalStatus === "verified" || e.approvalStatus === "user_approved") &&
          e.archivedAt === null &&
          e.supersededBy === null &&
          !(e.expirationAt !== null && new Date(e.expirationAt).getTime() <= now.getTime()),
      );
    if (needle !== undefined && needle !== "") {
      items = items.filter(
        (e) =>
          e.title.toLowerCase().includes(needle) ||
          e.content.toLowerCase().includes(needle) ||
          (e.source?.toLowerCase().includes(needle) ?? false) ||
          (e.sourceReference?.toLowerCase().includes(needle) ?? false),
      );
    }
    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return Promise.resolve(items.slice(0, 10));
  }
  recordAudit(audit: MemoryAuditRecord): Promise<void> {
    this.audits.push(structuredClone(audit));
    return Promise.resolve();
  }
}

class FakeAuth implements AuthVerifier {
  constructor(private readonly tokens: Map<string, string>) {}
  verifyAccessToken(token: string): Promise<{ userId: string; email: string | null }> {
    const userId = this.tokens.get(token);
    if (!userId) return Promise.reject(new OnboardingDomainError("UNAUTHORIZED", "Invalid token."));
    return Promise.resolve({ userId, email: null });
  }
}

function makeService() {
  const repository = new InMemoryMemoryRepository();
  const events: { event: string; fields: Record<string, unknown> }[] = [];
  let tick = 0;
  let seq = 700;
  const service = new MemoryService(repository, {
    now: () => new Date(Date.UTC(2026, 11, 11, 0, 0, tick++)),
    newId: () => `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`,
    logEvent: (event, fields) => {
      events.push({ event, fields });
    },
  });
  return { service, repository, events };
}

function makeApp() {
  const { service } = makeService();
  const auth = new FakeAuth(
    new Map([
      ["token-owner", OWNER],
      ["token-member", MEMBER],
      ["token-viewer", VIEWER],
      ["token-outsider", OUTSIDER],
    ]),
  );
  const app = createApp({
    env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }),
    memory: { service, auth },
  });
  return { app, service };
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code });
}

const sampleInput = {
  memoryType: "customer_insight" as const,
  title: "Onboarding speed",
  content: "Customers cite onboarding speed as the deciding factor.",
  source: "customer-interview",
  sourceReference: "call-2026-12-01",
  confidence: 0.8,
};

describe("MemoryService", () => {
  it("saves unverified by default and preserves provenance", async () => {
    const { service } = makeService();
    const entry = await service.saveCompanyMemory(MEMBER, sampleInput);
    expect(entry.approvalStatus).toBe("unverified");
    expect(entry.source).toBe("customer-interview");
    expect(entry.sourceReference).toBe("call-2026-12-01");
    expect(entry.confidence).toBe(0.8);
  });

  it("gates verified saves to owner/admin and approval flow", async () => {
    const { service } = makeService();
    await expectCode(
      service.saveCompanyMemory(MEMBER, { ...sampleInput, approvalStatus: "verified" }),
      "FORBIDDEN",
    );
    const entry = await service.saveCompanyMemory(MEMBER, sampleInput);
    const approved = await service.approveMemory(MEMBER, entry.id);
    expect(approved.approvalStatus).toBe("user_approved");
    await expectCode(service.verifyMemory(MEMBER, entry.id), "FORBIDDEN");
    const verified = await service.verifyMemory(OWNER, entry.id);
    expect(verified.approvalStatus).toBe("verified");
  });

  it("rejects proposed insights and excludes them from default retrieval", async () => {
    const { service } = makeService();
    const entry = await service.saveCompanyMemory(MEMBER, sampleInput);
    await service.rejectMemory(MEMBER, entry.id);
    expect(await service.searchCompanyMemory(MEMBER, {})).toEqual([]);
    const withRejected = await service.searchCompanyMemory(MEMBER, {
      approvalStatus: "rejected",
    });
    expect(withRejected.map((e) => e.id)).toEqual([entry.id]);
  });

  it("supersedes outdated facts and excludes them by default", async () => {
    const { service } = makeService();
    const old = await service.saveCompanyMemory(OWNER, {
      ...sampleInput,
      approvalStatus: "verified",
      content: "Pricing starts at $49.",
    });
    const replacement = await service.supersedeCompanyMemory(OWNER, old.id, {
      ...sampleInput,
      content: "Pricing starts at $79.",
      approvalStatus: "verified",
      sourceReference: "pricing-2026-12",
    });
    expect(replacement.supersedesId).toBe(old.id);
    const active = await service.searchCompanyMemory(OWNER, { q: "Pricing" });
    expect(active.map((e) => e.id)).toEqual([replacement.id]);
    const all = await service.searchCompanyMemory(OWNER, {
      q: "Pricing",
      includeOutdated: true,
    });
    expect(all).toHaveLength(2);
    expect(all.find((e) => e.id === old.id)?.supersededBy).toBe(replacement.id);
  });

  it("excludes expired and archived entries by default", async () => {
    const { service } = makeService();
    const expired = await service.saveCompanyMemory(OWNER, {
      ...sampleInput,
      title: "Old promo",
      expirationAt: "2020-01-01T00:00:00.000Z",
    });
    const archived = await service.saveCompanyMemory(OWNER, {
      ...sampleInput,
      title: "Archived fact",
    });
    await service.archiveMemory(OWNER, archived.id);
    const active = await service.searchCompanyMemory(OWNER, {});
    expect(active.map((e) => e.id)).not.toContain(expired.id);
    expect(active.map((e) => e.id)).not.toContain(archived.id);
    expect(
      (await service.searchCompanyMemory(OWNER, { includeOutdated: true })).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("returns only verified/user-approved brand context", async () => {
    const { service } = makeService();
    await service.saveCompanyMemory(OWNER, {
      memoryType: "brand_voice",
      title: "Direct tone",
      content: "Direct, plain-spoken, no hype.",
      approvalStatus: "verified",
    });
    await service.saveCompanyMemory(MEMBER, {
      memoryType: "brand_voice",
      title: "Playful tone hypothesis",
      content: "Maybe playful?",
    });
    await service.saveCompanyMemory(OWNER, {
      memoryType: "product_knowledge",
      title: "Feature fact",
      content: "Ships weekly.",
      approvalStatus: "verified",
    });
    const brand = await service.getRelevantBrandContext(OWNER, {});
    expect(brand.map((e) => e.title)).toEqual(["Direct tone"]);
  });

  it("ingests approved content once per version with dedupe", async () => {
    const { service } = makeService();
    const item = {
      id: "00000000-0000-4000-8000-000000000900",
      workspaceId: WS,
      companyId: CO,
      platform: "linkedin",
      body: "Launch post body",
      contentType: "post",
      status: "approved",
      approvedAt: "2026-12-11T00:00:00.000Z",
      approvedBy: OWNER,
      sourceConversationId: null,
      campaignReference: null,
      currentVersion: 2,
      createdBy: OWNER,
      createdAt: "2026-12-11T00:00:00.000Z",
      updatedAt: "2026-12-11T00:00:00.000Z",
    } satisfies ContentItem;
    await service.ingestApprovedContent(OWNER, item);
    await service.ingestApprovedContent(OWNER, item);
    const entries = await service.searchCompanyMemory(OWNER, { memoryType: "approved_content" });
    expect(entries).toHaveLength(1);
    expect(entries[0]?.sourceReference).toBe(`content:${item.id}:v2`);
    expect(entries[0]?.approvalStatus).toBe("verified");
  });

  it("enforces tenant isolation and viewer read-only", async () => {
    const { service } = makeService();
    const entry = await service.saveCompanyMemory(OWNER, sampleInput);
    await expectCode(
      service.updateCompanyMemory(OUTSIDER, entry.id, { title: "hijack" }),
      "CONTENT_NOT_FOUND",
    );
    expect(await service.searchCompanyMemory(OUTSIDER, {})).toEqual([]);
    await expectCode(service.saveCompanyMemory(VIEWER, sampleInput), "FORBIDDEN");
    expect((await service.searchCompanyMemory(VIEWER, {})).length).toBeGreaterThan(0);
  });

  it("stamps last_accessed_at on retrieval", async () => {
    const { service, repository } = makeService();
    const entry = await service.saveCompanyMemory(OWNER, sampleInput);
    await service.searchCompanyMemory(OWNER, {});
    const stored = await repository.findEntry(WS, CO, entry.id);
    expect(stored?.lastAccessedAt).not.toBeNull();
  });
});

describe("memory HTTP API", () => {
  it("requires auth, validates, and runs approve/verify/archive flow", async () => {
    const { app } = makeApp();
    expect((await app.request("/api/v1/memory")).status).toBe(401);

    const headers = { authorization: "Bearer token-member", "content-type": "application/json" };
    const bad = await app.request("/api/v1/memory", {
      method: "POST",
      headers,
      body: JSON.stringify({ memoryType: "nope", title: "x", content: "y" }),
    });
    expect(bad.status).toBe(400);

    const createdRes = await app.request("/api/v1/memory", {
      method: "POST",
      headers,
      body: JSON.stringify(sampleInput),
    });
    expect(createdRes.status).toBe(201);
    const created = (await createdRes.json()) as CompanyMemoryEntry;
    expect(created.approvalStatus).toBe("unverified");

    const approveRes = await app.request(`/api/v1/memory/${created.id}/approve`, {
      method: "POST",
      headers: { authorization: "Bearer token-member" },
    });
    expect(approveRes.status).toBe(200);
    expect(((await approveRes.json()) as CompanyMemoryEntry).approvalStatus).toBe("user_approved");

    const verifyAsMember = await app.request(`/api/v1/memory/${created.id}/verify`, {
      method: "POST",
      headers: { authorization: "Bearer token-member" },
    });
    expect(verifyAsMember.status).toBe(403);

    const listRes = await app.request("/api/v1/memory?q=onboarding", {
      headers: { authorization: "Bearer token-viewer" },
    });
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as { entries: CompanyMemoryEntry[] };
    expect(list.entries.map((e) => e.id)).toContain(created.id);

    const outsiderRes = await app.request(`/api/v1/memory/${created.id}/approve`, {
      method: "POST",
      headers: { authorization: "Bearer token-outsider" },
    });
    expect(outsiderRes.status).toBe(404);
  });

  it("returns 503 when unconfigured", async () => {
    const bare = createApp({ env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }) });
    const res = await bare.request("/api/v1/memory", {
      headers: { authorization: "Bearer token-owner" },
    });
    expect(res.status).toBe(503);
  });

  it("paginates memory entries and blocks viewer writes", async () => {
    const { app } = makeApp();
    const ownerHeaders = {
      authorization: "Bearer token-owner",
      "content-type": "application/json",
    };
    for (const idx of [1, 2, 3]) {
      await app.request("/api/v1/memory", {
        method: "POST",
        headers: ownerHeaders,
        body: JSON.stringify({ ...sampleInput, title: `Insight ${String(idx)}` }),
      });
    }

    const pageRes = await app.request("/api/v1/memory?limit=2&offset=1", {
      headers: { authorization: "Bearer token-viewer" },
    });
    expect(pageRes.status).toBe(200);
    const page = (await pageRes.json()) as {
      entries: CompanyMemoryEntry[];
      total: number;
      limit: number;
      offset: number;
    };
    expect(page.total).toBeGreaterThanOrEqual(3);
    expect(page.limit).toBe(2);
    expect(page.offset).toBe(1);
    expect(page.entries).toHaveLength(2);

    const viewerCreate = await app.request("/api/v1/memory", {
      method: "POST",
      headers: { authorization: "Bearer token-viewer", "content-type": "application/json" },
      body: JSON.stringify(sampleInput),
    });
    expect(viewerCreate.status).toBe(403);
  });
});

describe("Memory reliability, search correctness, and audit trail", () => {
  it("searches across title, content, source, and sourceReference and uses listBrandContext directly", async () => {
    const { service, repository } = makeService();
    const listEntriesSpy = vi.spyOn(repository, "listEntries");
    const listBrandSpy = vi.spyOn(repository, "listBrandContext");

    await service.saveCompanyMemory(OWNER, {
      ...sampleInput,
      memoryType: "brand_voice",
      title: "Calm precision",
      content: "Keep claims grounded.",
      source: "brand-manual-2026",
      sourceReference: "doc-section-4",
      approvalStatus: "verified",
    });

    const bySource = await service.searchCompanyMemory(OWNER, { q: "brand-manual-2026" });
    expect(bySource.map((e) => e.title)).toEqual(["Calm precision"]);

    const byRef = await service.searchCompanyMemory(OWNER, { q: "doc-section-4" });
    expect(byRef.map((e) => e.title)).toEqual(["Calm precision"]);

    const brand = await service.getRelevantBrandContext(OWNER, { q: "brand-manual-2026" });
    expect(brand.map((e) => e.title)).toEqual(["Calm precision"]);
    expect(listBrandSpy).toHaveBeenCalledWith(WS, CO, "brand-manual-2026");
    expect(listEntriesSpy).not.toHaveBeenCalled();
  });

  it("records audit_logs for save, update, approve, verify, reject, archive, and supersede", async () => {
    const { service, repository } = makeService();
    const saved = await service.saveCompanyMemory(MEMBER, sampleInput);
    await service.updateCompanyMemory(MEMBER, saved.id, { title: "Updated title" });
    await service.approveMemory(MEMBER, saved.id);
    await service.verifyMemory(OWNER, saved.id);
    const second = await service.saveCompanyMemory(MEMBER, {
      ...sampleInput,
      title: "Second proposal",
    });
    await service.rejectMemory(MEMBER, second.id);
    await service.supersedeCompanyMemory(OWNER, saved.id, {
      ...sampleInput,
      title: "Superseding fact",
      approvalStatus: "verified",
    });
    const third = await service.saveCompanyMemory(OWNER, {
      ...sampleInput,
      title: "Archivable fact",
    });
    await service.archiveMemory(OWNER, third.id);

    const actions = repository.audits.map((a) => a.action);
    expect(actions).toEqual([
      "memory.saved",
      "memory.updated",
      "memory.approved",
      "memory.verified",
      "memory.saved",
      "memory.rejected",
      "memory.superseded",
      "memory.saved",
      "memory.archived",
    ]);
  });

  it("handles ingestion retries idempotently (including 23505 race) and logs/audits failures visibly", async () => {
    const { service, repository, events } = makeService();
    const contentItem: ContentItem = {
      id: "00000000-0000-4000-8000-000000000905",
      workspaceId: WS,
      companyId: CO,
      platform: "x",
      body: "Shipping deterministic agents.",
      contentType: "post",
      status: "approved",
      approvedAt: "2026-12-11T00:00:00.000Z",
      approvedBy: OWNER,
      sourceConversationId: null,
      campaignReference: null,
      currentVersion: 1,
      createdBy: OWNER,
      createdAt: "2026-12-11T00:00:00.000Z",
      updatedAt: "2026-12-11T00:00:00.000Z",
    };

    // Simulate concurrent 23505 race after item was inserted in parallel.
    const originalInsert = repository.insert.bind(repository);
    let insertCalls = 0;
    vi.spyOn(repository, "insert").mockImplementation(async (ws, co, entry) => {
      insertCalls += 1;
      if (insertCalls === 1) {
        await originalInsert(ws, co, entry);
        return Promise.reject(Object.assign(new Error("duplicate key"), { code: "23505" }));
      }
      return originalInsert(ws, co, entry);
    });

    await service.ingestApprovedContent(OWNER, contentItem);
    await service.ingestApprovedContent(OWNER, contentItem);
    const matching = await service.searchCompanyMemory(OWNER, {
      q: `content:${contentItem.id}:v1`,
    });
    expect(matching).toHaveLength(1);

    // Simulate hard insert failure: must log, write memory.ingestion_failed audit, and throw.
    const brokenItem: ContentItem = {
      ...contentItem,
      id: "00000000-0000-4000-8000-000000000906",
    };
    vi.spyOn(repository, "insert").mockRejectedValueOnce(new Error("database offline"));
    await expect(service.ingestApprovedContent(OWNER, brokenItem)).rejects.toThrow(
      "database offline",
    );
    expect(events.some((e) => e.event === "memory.ingestion_failed")).toBe(true);
    expect(
      repository.audits.some(
        (a) => a.action === "memory.ingestion_failed" && a.metadata.contentId === brokenItem.id,
      ),
    ).toBe(true);
  });

  it("reaches item 51+ via memory pagination without leaking cross-company entries", async () => {
    const { app } = makeApp();
    const ownerHeaders = {
      authorization: "Bearer token-owner",
      "content-type": "application/json",
    };
    const outsiderHeaders = {
      authorization: "Bearer token-outsider",
      "content-type": "application/json",
    };

    for (let i = 1; i <= 55; i += 1) {
      const res = await app.request("/api/v1/memory", {
        method: "POST",
        headers: ownerHeaders,
        body: JSON.stringify({
          memoryType: "company_fact",
          title: `Memory ${String(i)}`,
          content: `Fact ${String(i)}`,
        }),
      });
      expect(res.status).toBe(201);
    }
    expect(
      (
        await app.request("/api/v1/memory", {
          method: "POST",
          headers: outsiderHeaders,
          body: JSON.stringify({
            memoryType: "company_fact",
            title: "Other Company Secret",
            content: "Secret",
          }),
        })
      ).status,
    ).toBe(201);

    const page3 = (await (
      await app.request("/api/v1/memory?limit=20&offset=40", {
        headers: { authorization: "Bearer token-owner" },
      })
    ).json()) as { entries: CompanyMemoryEntry[]; total: number; limit: number; offset: number };
    expect(page3.total).toBe(55);
    expect(page3.offset).toBe(40);
    expect(page3.entries).toHaveLength(15);
    expect(page3.entries.some((e) => e.title === "Other Company Secret")).toBe(false);
  });
});
