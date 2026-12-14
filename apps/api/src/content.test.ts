import { parseApiEnv } from "@outpost/config";
import type {
  ContentItem,
  ContentPlatform,
  ContentSearchInput,
  ContentVersion,
} from "@outpost/shared";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import type {
  ContentMutation,
  ContentRepository,
  ResolvedMembership,
} from "./content/repository.js";
import { ContentService } from "./content/service.js";
import type { AuthVerifier } from "./onboarding/auth.js";
import { OnboardingDomainError } from "./onboarding/errors.js";

const OWNER = "00000000-0000-4000-8000-000000000001";
const MEMBER = "00000000-0000-4000-8000-000000000002";
const VIEWER = "00000000-0000-4000-8000-000000000003";
const OUTSIDER = "00000000-0000-4000-8000-000000000004";
const WORKSPACE = "00000000-0000-4000-8000-000000000011";
const COMPANY = "00000000-0000-4000-8000-000000000021";
const OTHER_WORKSPACE = "00000000-0000-4000-8000-000000000012";
const OTHER_COMPANY = "00000000-0000-4000-8000-000000000022";

class InMemoryContentRepository implements ContentRepository {
  private readonly memberships = new Map<string, ResolvedMembership>([
    [OWNER, { workspaceId: WORKSPACE, companyId: COMPANY, role: "owner" }],
    [MEMBER, { workspaceId: WORKSPACE, companyId: COMPANY, role: "member" }],
    [VIEWER, { workspaceId: WORKSPACE, companyId: COMPANY, role: "viewer" }],
    [OUTSIDER, { workspaceId: OTHER_WORKSPACE, companyId: OTHER_COMPANY, role: "owner" }],
  ]);
  private readonly items = new Map<string, ContentItem>();
  private readonly order: string[] = [];
  readonly versions: ContentVersion[] = [];
  readonly audits: { action: string; actorUserId: string }[] = [];

  resolveMembership(userId: string): Promise<ResolvedMembership | null> {
    return Promise.resolve(this.memberships.get(userId) ?? null);
  }

  private store(mutation: ContentMutation): ContentItem {
    if (!this.items.has(mutation.item.id)) this.order.push(mutation.item.id);
    this.items.set(mutation.item.id, structuredClone(mutation.item));
    this.versions.push(structuredClone(mutation.version));
    this.audits.push({
      action: mutation.audit.action,
      actorUserId: mutation.audit.actorUserId,
    });
    return structuredClone(mutation.item);
  }

  insert(mutation: ContentMutation): Promise<ContentItem> {
    return Promise.resolve(this.store(mutation));
  }

  update(mutation: ContentMutation): Promise<ContentItem> {
    return Promise.resolve(this.store(mutation));
  }

  find(workspaceId: string, companyId: string, contentId: string): Promise<ContentItem | null> {
    const item = this.items.get(contentId);
    if (item === undefined) return Promise.resolve(null);
    if (item.workspaceId !== workspaceId) return Promise.resolve(null);
    if (item.companyId !== companyId) return Promise.resolve(null);
    return Promise.resolve(structuredClone(item));
  }

  private scoped(workspaceId: string, companyId: string): ContentItem[] {
    return this.order.flatMap((id) => {
      const item = this.items.get(id);
      if (item === undefined) return [];
      if (item.workspaceId !== workspaceId) return [];
      if (item.companyId !== companyId) return [];
      return [structuredClone(item)];
    });
  }

  list(
    workspaceId: string,
    companyId: string,
    filter: Required<ContentSearchInput>,
  ): Promise<ContentItem[]> {
    let items = this.scoped(workspaceId, companyId);
    if (filter.platform !== undefined) items = items.filter((i) => i.platform === filter.platform);
    if (filter.status !== undefined) items = items.filter((i) => i.status === filter.status);
    if (filter.q !== undefined && filter.q !== "") {
      const needle = filter.q.toLowerCase();
      items = items.filter((i) => i.body.toLowerCase().includes(needle));
    }
    if (filter.from !== undefined) items = items.filter((i) => i.createdAt >= (filter.from ?? ""));
    if (filter.to !== undefined) items = items.filter((i) => i.createdAt <= (filter.to ?? ""));
    items = items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return Promise.resolve(items.slice(filter.offset, filter.offset + filter.limit));
  }

  listVersions(
    _workspaceId: string,
    _companyId: string,
    contentId: string,
  ): Promise<ContentVersion[]> {
    return Promise.resolve(
      this.versions
        .filter((v) => v.contentId === contentId)
        .sort((a, b) => a.versionNumber - b.versionNumber)
        .map((v) => structuredClone(v)),
    );
  }

  listApproved(
    workspaceId: string,
    companyId: string,
    platform: ContentPlatform | undefined,
  ): Promise<ContentItem[]> {
    let items = this.scoped(workspaceId, companyId).filter((i) => i.status === "approved");
    if (platform !== undefined) items = items.filter((i) => i.platform === platform);
    return Promise.resolve(items);
  }
}

class FakeAuth implements AuthVerifier {
  constructor(private readonly tokens: Map<string, string>) {}
  verifyAccessToken(token: string): Promise<{ userId: string; email: string | null }> {
    const userId = this.tokens.get(token);
    if (!userId) {
      return Promise.reject(new OnboardingDomainError("UNAUTHORIZED", "Invalid token."));
    }
    return Promise.resolve({ userId, email: null });
  }
}

function makeService() {
  const repository = new InMemoryContentRepository();
  let tick = 0;
  let seq = 100;
  const service = new ContentService(repository, {
    now: () => new Date(Date.UTC(2026, 11, 11, 0, 0, tick++)),
    newId: () => `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`,
  });
  return { service, repository };
}

function makeApp() {
  const { service, repository } = makeService();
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
    content: { service, auth },
  });
  return { app, service, repository };
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code });
}

describe("ContentService lifecycle", () => {
  it("creates drafts and never promotes smuggled approval fields", async () => {
    const { service } = makeService();
    const item = await service.createContent(MEMBER, {
      platform: "linkedin",
      body: "  Hello world  ",
      status: "approved",
      approvedAt: "2026-01-01T00:00:00.000Z",
      approvedBy: OWNER,
    });
    expect(item.status).toBe("draft");
    expect(item.approvedAt).toBeNull();
    expect(item.body).toBe("Hello world");
    expect(item.currentVersion).toBe(1);
  });

  it("runs draft -> pending -> approved with role-gated approval", async () => {
    const { service, repository } = makeService();
    const created = await service.createContent(MEMBER, {
      platform: "x",
      body: "Ship it",
      contentType: "thread",
    });
    const pending = await service.submitForApproval(MEMBER, created.id);
    expect(pending.status).toBe("pending_approval");

    await expectCode(service.approveContent(MEMBER, created.id), "FORBIDDEN");

    const approved = await service.approveContent(OWNER, created.id);
    expect(approved.status).toBe("approved");
    expect(approved.approvedBy).toBe(OWNER);
    expect(approved.approvedAt).not.toBeNull();

    // Approved library is visible to company members, invisible to outsiders.
    expect((await service.getApprovedContent(MEMBER)).map((i) => i.id)).toEqual([created.id]);
    expect(await service.getApprovedContent(OUTSIDER)).toEqual([]);
    expect(repository.audits.map((a) => a.action)).toEqual([
      "content.created",
      "content.submitted",
      "content.approved",
    ]);
  });

  it("editing approved content returns it to draft and clears approval stamps", async () => {
    const { service } = makeService();
    const created = await service.createContent(OWNER, { platform: "linkedin", body: "v1" });
    await service.submitForApproval(OWNER, created.id);
    await service.approveContent(OWNER, created.id);

    const edited = await service.updateContent(OWNER, created.id, { body: "v2 changed" });
    expect(edited.status).toBe("draft");
    expect(edited.approvedAt).toBeNull();
    expect(edited.currentVersion).toBe(4);

    const versions = await service.listVersions(OWNER, created.id);
    expect(versions.map((v) => v.status)).toEqual([
      "draft",
      "pending_approval",
      "approved",
      "draft",
    ]);
    expect(versions[3]?.changeNote).toContain("Edited after approval");
  });

  it("rejects invalid transitions and archived edits", async () => {
    const { service } = makeService();
    const created = await service.createContent(OWNER, { platform: "x", body: "hi" });
    await expectCode(service.approveContent(OWNER, created.id), "INVALID_TRANSITION");
    await service.submitForApproval(OWNER, created.id);
    await expectCode(service.submitForApproval(OWNER, created.id), "INVALID_TRANSITION");
    await service.archiveContent(OWNER, created.id);
    await expectCode(service.archiveContent(OWNER, created.id), "INVALID_TRANSITION");
    await expectCode(
      service.updateContent(OWNER, created.id, { body: "new" }),
      "INVALID_TRANSITION",
    );
  });

  it("enforces tenant isolation and viewer read-only access", async () => {
    const { service } = makeService();
    const created = await service.createContent(OWNER, { platform: "linkedin", body: "secret" });
    await expectCode(service.getContent(OUTSIDER, created.id), "CONTENT_NOT_FOUND");
    await expectCode(
      service.updateContent(OUTSIDER, created.id, { body: "hijack" }),
      "CONTENT_NOT_FOUND",
    );
    expect(await service.searchContent(OUTSIDER, {})).toEqual([]);
    await expectCode(service.createContent(VIEWER, { platform: "x", body: "nope" }), "FORBIDDEN");
    expect((await service.searchContent(VIEWER, {})).map((i) => i.id)).toEqual([created.id]);
  });

  it("searches by text, platform, status, and date range", async () => {
    const { service } = makeService();
    await service.createContent(OWNER, { platform: "linkedin", body: "Widget launch notes" });
    const second = await service.createContent(OWNER, { platform: "x", body: "Widget thread" });
    await service.createContent(OWNER, { platform: "linkedin", body: "Pricing update" });

    expect((await service.searchContent(OWNER, { q: "widget" })).length).toBe(2);
    expect((await service.searchContent(OWNER, { platform: "linkedin", q: "widget" })).length).toBe(
      1,
    );
    expect((await service.searchContent(OWNER, { status: "draft" })).length).toBe(3);
    expect(await service.searchContent(OWNER, { from: "2030-01-01T00:00:00.000Z" })).toEqual([]);
    expect(second.platform).toBe("x");
  });

  it("validates service inputs", async () => {
    const { service } = makeService();
    await expectCode(
      service.createContent(OWNER, { platform: "linkedin", body: "" }),
      "VALIDATION_FAILED",
    );
    await expectCode(service.updateContent(OWNER, "whatever", {}), "VALIDATION_FAILED");
  });
});

describe("content HTTP API", () => {
  it("requires auth and reports 503 when unconfigured", async () => {
    const { app } = makeApp();
    expect((await app.request("/api/v1/content")).status).toBe(401);
    const bare = createApp({ env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }) });
    const res = await bare.request("/api/v1/content", {
      headers: { authorization: "Bearer token-owner" },
    });
    expect(res.status).toBe(503);
  });

  it("creates, submits, approves, and lists approved content end to end", async () => {
    const { app } = makeApp();
    const headers = { authorization: "Bearer token-member", "content-type": "application/json" };

    const badBody = await app.request("/api/v1/content", {
      method: "POST",
      headers,
      body: JSON.stringify({ platform: "linkedin", body: "  " }),
    });
    expect(badBody.status).toBe(400);

    const createdRes = await app.request("/api/v1/content", {
      method: "POST",
      headers,
      body: JSON.stringify({ platform: "linkedin", body: "Launch post" }),
    });
    expect(createdRes.status).toBe(201);
    const created = (await createdRes.json()) as ContentItem;
    expect(created.status).toBe("draft");

    const submitRes = await app.request(`/api/v1/content/${created.id}/submit`, {
      method: "POST",
      headers: { authorization: "Bearer token-member" },
    });
    expect(submitRes.status).toBe(200);

    // Member cannot approve; owner can.
    const memberApprove = await app.request(`/api/v1/content/${created.id}/approve`, {
      method: "POST",
      headers: { authorization: "Bearer token-member" },
    });
    expect(memberApprove.status).toBe(403);
    const approveRes = await app.request(`/api/v1/content/${created.id}/approve`, {
      method: "POST",
      headers: { authorization: "Bearer token-owner" },
    });
    expect(approveRes.status).toBe(200);
    const approved = (await approveRes.json()) as ContentItem;
    expect(approved.approvedAt).not.toBeNull();

    const approvedListRes = await app.request("/api/v1/content/approved?platform=linkedin", {
      headers: { authorization: "Bearer token-viewer" },
    });
    expect(approvedListRes.status).toBe(200);
    const approvedList = (await approvedListRes.json()) as { items: ContentItem[] };
    expect(approvedList.items.map((i) => i.id)).toEqual([created.id]);

    const versionsRes = await app.request(`/api/v1/content/${created.id}/versions`, {
      headers: { authorization: "Bearer token-owner" },
    });
    const versions = (await versionsRes.json()) as { versions: ContentVersion[] };
    expect(versions.versions.map((v) => v.status)).toEqual([
      "draft",
      "pending_approval",
      "approved",
    ]);

    const outsiderRes = await app.request(`/api/v1/content/${created.id}`, {
      headers: { authorization: "Bearer token-outsider" },
    });
    expect(outsiderRes.status).toBe(404);
  });

  it("updates and archives content through the API", async () => {
    const { app } = makeApp();
    const headers = { authorization: "Bearer token-owner", "content-type": "application/json" };
    const created = (await (
      await app.request("/api/v1/content", {
        method: "POST",
        headers,
        body: JSON.stringify({ platform: "x", body: "first draft" }),
      })
    ).json()) as ContentItem;

    const updated = (await (
      await app.request(`/api/v1/content/${created.id}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ body: "edited draft", campaignReference: "launch" }),
      })
    ).json()) as ContentItem;
    expect(updated.body).toBe("edited draft");
    expect(updated.campaignReference).toBe("launch");
    expect(updated.currentVersion).toBe(2);

    // Clearing a reference with an explicit empty string removes it.
    const cleared = (await (
      await app.request(`/api/v1/content/${created.id}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ campaignReference: "" }),
      })
    ).json()) as ContentItem;
    expect(cleared.campaignReference).toBeNull();

    const archivedRes = await app.request(`/api/v1/content/${created.id}/archive`, {
      method: "POST",
      headers: { authorization: "Bearer token-owner" },
    });
    expect(archivedRes.status).toBe(200);
    expect(((await archivedRes.json()) as ContentItem).status).toBe("archived");
  });

  it("paginates content list and blocks viewer writes on HTTP routes", async () => {
    const { app } = makeApp();
    const ownerHeaders = {
      authorization: "Bearer token-owner",
      "content-type": "application/json",
    };
    for (const n of [1, 2, 3]) {
      await app.request("/api/v1/content", {
        method: "POST",
        headers: ownerHeaders,
        body: JSON.stringify({ platform: "linkedin", body: `Draft ${String(n)}` }),
      });
    }

    const pageRes = await app.request("/api/v1/content?limit=2&offset=1", {
      headers: { authorization: "Bearer token-viewer" },
    });
    expect(pageRes.status).toBe(200);
    const page = (await pageRes.json()) as {
      items: ContentItem[];
      total: number;
      limit: number;
      offset: number;
    };
    expect(page.total).toBe(3);
    expect(page.limit).toBe(2);
    expect(page.offset).toBe(1);
    expect(page.items).toHaveLength(2);

    const viewerCreate = await app.request("/api/v1/content", {
      method: "POST",
      headers: { authorization: "Bearer token-viewer", "content-type": "application/json" },
      body: JSON.stringify({ platform: "x", body: "Viewer blocked" }),
    });
    expect(viewerCreate.status).toBe(403);
  });

  it("navigates more than 50 records per platform via server-side pagination", async () => {
    const { app } = makeApp();
    const ownerHeaders = {
      authorization: "Bearer token-owner",
      "content-type": "application/json",
    };
    for (let i = 1; i <= 55; i += 1) {
      const res = await app.request("/api/v1/content", {
        method: "POST",
        headers: ownerHeaders,
        body: JSON.stringify({ platform: "linkedin", body: `LinkedIn post #${String(i)}` }),
      });
      expect(res.status).toBe(201);
    }
    const xRes = await app.request("/api/v1/content", {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({ platform: "x", body: "X post #1" }),
    });
    expect(xRes.status).toBe(201);

    const page3Res = await app.request("/api/v1/content?platform=linkedin&limit=20&offset=40", {
      headers: { authorization: "Bearer token-owner" },
    });
    expect(page3Res.status).toBe(200);
    const page3 = (await page3Res.json()) as {
      items: ContentItem[];
      total: number;
      limit: number;
      offset: number;
    };
    expect(page3.total).toBe(55);
    expect(page3.limit).toBe(20);
    expect(page3.offset).toBe(40);
    expect(page3.items).toHaveLength(15);
  });

  it("retains archived content read-only, preserves history/stamps, and exposes no permanent delete", async () => {
    const { app } = makeApp();
    const ownerHeaders = {
      authorization: "Bearer token-owner",
      "content-type": "application/json",
    };
    const created = (await (
      await app.request("/api/v1/content", {
        method: "POST",
        headers: ownerHeaders,
        body: JSON.stringify({ platform: "x", body: "Archival candidate" }),
      })
    ).json()) as ContentItem;

    await app.request(`/api/v1/content/${created.id}/submit`, {
      method: "POST",
      headers: { authorization: "Bearer token-owner" },
    });
    const approved = (await (
      await app.request(`/api/v1/content/${created.id}/approve`, {
        method: "POST",
        headers: { authorization: "Bearer token-owner" },
      })
    ).json()) as ContentItem;
    expect(approved.approvedAt).not.toBeNull();

    const archived = (await (
      await app.request(`/api/v1/content/${created.id}/archive`, {
        method: "POST",
        headers: { authorization: "Bearer token-owner" },
      })
    ).json()) as ContentItem;
    expect(archived.status).toBe("archived");
    expect(archived.approvedAt).toBe(approved.approvedAt);
    expect(archived.approvedBy).toBe(approved.approvedBy);

    // Excluded from active approved retrieval, retained in archived library & version history.
    const approvedList = (await (
      await app.request("/api/v1/content/approved?platform=x", {
        headers: { authorization: "Bearer token-owner" },
      })
    ).json()) as { items: ContentItem[] };
    expect(approvedList.items.map((i) => i.id)).not.toContain(created.id);

    const archivedSearch = (await (
      await app.request("/api/v1/content?platform=x&status=archived", {
        headers: { authorization: "Bearer token-owner" },
      })
    ).json()) as { items: ContentItem[]; total: number };
    expect(archivedSearch.items.map((i) => i.id)).toContain(created.id);

    const versionsRes = await app.request(`/api/v1/content/${created.id}/versions`, {
      headers: { authorization: "Bearer token-owner" },
    });
    const versions = (await versionsRes.json()) as { versions: ContentVersion[] };
    expect(versions.versions.at(-1)?.status).toBe("archived");

    // Immutable once archived, and DELETE is not exposed.
    const editRes = await app.request(`/api/v1/content/${created.id}`, {
      method: "PUT",
      headers: ownerHeaders,
      body: JSON.stringify({ body: "Should fail" }),
    });
    expect(editRes.status).toBe(409);

    const deleteRes = await app.request(`/api/v1/content/${created.id}`, {
      method: "DELETE",
      headers: { authorization: "Bearer token-owner" },
    });
    expect(deleteRes.status).toBe(404);
  });

  it("reaches item 51+ via server-side pagination without leaking cross-company content", async () => {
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
      const res = await app.request("/api/v1/content", {
        method: "POST",
        headers: ownerHeaders,
        body: JSON.stringify({ platform: "linkedin", body: `Company A item ${String(i)}` }),
      });
      expect(res.status).toBe(201);
    }
    const foreignRes = await app.request("/api/v1/content", {
      method: "POST",
      headers: outsiderHeaders,
      body: JSON.stringify({ platform: "linkedin", body: "Company B secret post" }),
    });
    expect(foreignRes.status).toBe(201);

    const page3 = (await (
      await app.request("/api/v1/content?platform=linkedin&limit=20&offset=40", {
        headers: { authorization: "Bearer token-owner" },
      })
    ).json()) as { items: ContentItem[]; total: number; limit: number; offset: number };
    expect(page3.total).toBe(55);
    expect(page3.offset).toBe(40);
    expect(page3.items).toHaveLength(15);
    expect(page3.items.every((item) => item.companyId === COMPANY)).toBe(true);
    expect(page3.items.some((item) => item.body.includes("Company B secret"))).toBe(false);
  });
});
