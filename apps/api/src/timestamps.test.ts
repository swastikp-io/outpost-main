import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { SupabaseContentRepository } from "./content/supabaseRepository.js";
import { normalizeTimestamp, toIsoTimestamp, toNullableIsoTimestamp } from "./timestamps.js";

describe("timestamps", () => {
  it("normalizes Postgres timestamptz offsets to UTC ISO-8601 Z strings", () => {
    expect(toIsoTimestamp("2026-12-14T21:43:48.123456+00:00")).toBe("2026-12-14T21:43:48.123Z");
    expect(toIsoTimestamp("2026-12-15T03:13:48+05:30")).toBe("2026-12-14T21:43:48.000Z");
    expect(toIsoTimestamp("not-a-timestamp")).toBe("not-a-timestamp");

    expect(toNullableIsoTimestamp(null)).toBeNull();
    expect(toNullableIsoTimestamp(undefined)).toBeNull();
    expect(toNullableIsoTimestamp("2026-12-14T21:43:48.123456+00:00")).toBe(
      "2026-12-14T21:43:48.123Z",
    );

    expect(normalizeTimestamp("2026-12-14T21:43:48.123456+00:00")).toBe("2026-12-14T21:43:48.123Z");
    expect(normalizeTimestamp(null)).toBeNull();
    expect(normalizeTimestamp(123)).toBe(123);
  });

  it("parses SupabaseContentRepository rows with +00:00 timestamptz values", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const workspaceId = "22222222-2222-4222-8222-222222222222";
    const companyId = "33333333-3333-4333-8333-333333333333";
    const userId = "44444444-4444-4444-8444-444444444444";
    const versionId = "55555555-5555-4555-8555-555555555555";
    const pgTimestamp = "2026-12-14T21:43:48.123456+00:00";

    const versionQuery = {
      eq: () => versionQuery,
      order: () =>
        Promise.resolve({
          data: [
            {
              id: versionId,
              content_id: id,
              version_number: 1,
              body: "Draft LinkedIn post",
              content_type: "post",
              platform: "linkedin",
              status: "draft",
              change_note: null,
              created_by: userId,
              created_at: pgTimestamp,
            },
          ],
          error: null,
        }),
    };

    const fakeClient = {
      from(table: string) {
        if (table === "approved_content") {
          return {
            insert: () => ({
              select: () => ({
                single: () =>
                  Promise.resolve({
                    data: {
                      id,
                      workspace_id: workspaceId,
                      company_id: companyId,
                      platform: "linkedin",
                      body: "Draft LinkedIn post",
                      content_type: "post",
                      status: "draft",
                      approved_at: pgTimestamp,
                      approved_by: userId,
                      source_conversation_id: null,
                      campaign_reference: null,
                      current_version: 1,
                      created_by: userId,
                      created_at: pgTimestamp,
                      updated_at: pgTimestamp,
                    },
                    error: null,
                  }),
              }),
            }),
          };
        }
        if (table === "content_versions") {
          return {
            insert: () => Promise.resolve({ error: null }),
            select: () => versionQuery,
          };
        }
        return {
          insert: () => Promise.resolve({ error: null }),
        };
      },
    } as unknown as SupabaseClient;

    const repo = new SupabaseContentRepository(fakeClient);
    const isoNow = "2026-12-14T21:43:48.123Z";
    const item = {
      id,
      workspaceId,
      companyId,
      platform: "linkedin" as const,
      body: "Draft LinkedIn post",
      contentType: "post" as const,
      status: "draft" as const,
      approvedAt: null,
      approvedBy: null,
      sourceConversationId: null,
      campaignReference: null,
      currentVersion: 1,
      createdBy: userId,
      createdAt: isoNow,
      updatedAt: isoNow,
    };

    const created = await repo.insert({
      item,
      version: {
        id: versionId,
        contentId: id,
        versionNumber: 1,
        body: "Draft LinkedIn post",
        contentType: "post",
        platform: "linkedin",
        status: "draft",
        changeNote: null,
        createdBy: userId,
        createdAt: isoNow,
      },
      audit: {
        workspaceId,
        companyId,
        actorUserId: userId,
        action: "content.created",
        metadata: {},
      },
    });

    expect(created.createdAt).toBe(isoNow);
    expect(created.updatedAt).toBe(isoNow);
    expect(created.approvedAt).toBe(isoNow);

    const versions = await repo.listVersions(workspaceId, companyId, id);
    expect(versions).toHaveLength(1);
    expect(versions[0]?.createdAt).toBe(isoNow);
  });
});
