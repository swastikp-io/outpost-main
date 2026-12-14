import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseApiEnv } from "@outpost/config";
import type {
  AcceptWorkspaceInvitationResponse,
  CreateWorkspaceInvitationResponse,
  OnboardingState,
  WorkspaceInvitation,
  WorkspaceSettings,
} from "@outpost/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import type { AuthenticatedUser, AuthVerifier } from "./onboarding/auth.js";
import { OnboardingDomainError } from "./onboarding/errors.js";
import { SupabaseOnboardingStore } from "./onboarding/supabaseStore.js";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(THIS_DIR, "../../../supabase/migrations");

async function createMigratedPglite(): Promise<PGlite> {
  const db = new PGlite({ extensions: { pgcrypto } });

  await db.exec(`
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE SCHEMA IF NOT EXISTS extensions;

    CREATE TABLE IF NOT EXISTS auth.users (
      id uuid PRIMARY KEY,
      email text,
      raw_app_meta_data jsonb DEFAULT '{}'::jsonb,
      raw_user_meta_data jsonb DEFAULT '{}'::jsonb,
      created_at timestamptz DEFAULT now()
    );

    CREATE OR REPLACE FUNCTION auth.uid()
    RETURNS uuid
    LANGUAGE sql
    STABLE
    AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;

    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon NOLOGIN NOINHERIT;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN NOINHERIT;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        CREATE ROLE service_role NOLOGIN BYPASSRLS NOINHERIT;
      END IF;
    END
    $$;

    GRANT USAGE ON SCHEMA public, extensions, auth TO anon, authenticated, service_role;
    GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
  `);

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
    if (sql.trim().length > 0) {
      await db.exec(sql);
    }
  }

  return db;
}

function createPgliteSupabaseClient(db: PGlite): SupabaseClient {
  async function runAsServiceRole<T>(
    fn: (
      query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>,
    ) => Promise<T>,
  ): Promise<{ data: T | null; error: { code?: string; message: string } | null }> {
    try {
      const data = await db.transaction(async (tx) => {
        await tx.query("SET LOCAL ROLE service_role");
        return fn((sql, params) => tx.query<Record<string, unknown>>(sql, params));
      });
      return { data, error: null };
    } catch (error) {
      const err = error as { code?: string; message?: string };
      return {
        data: null,
        error: {
          ...(err.code ? { code: err.code } : {}),
          message: err.message ?? String(error),
        },
      };
    }
  }

  const client = {
    async rpc(fnName: string, params: Record<string, unknown> = {}) {
      return runAsServiceRole(async (query) => {
        switch (fnName) {
          case "ensure_user_workspace": {
            const res = await query("SELECT public.ensure_user_workspace($1::uuid) AS out", [
              params.p_user_id,
            ]);
            return res.rows[0]?.out ?? null;
          }
          case "load_onboarding_state": {
            const res = await query("SELECT public.load_onboarding_state($1::uuid) AS out", [
              params.p_user_id,
            ]);
            return res.rows[0]?.out ?? null;
          }
          case "save_onboarding_step": {
            const res = await query(
              "SELECT public.save_onboarding_step($1::uuid, $2::integer, $3::jsonb, $4::text[], $5::timestamptz) AS out",
              [
                params.p_user_id,
                params.p_step,
                JSON.stringify(params.p_data ?? {}),
                params.p_present_keys ?? [],
                params.p_expected_updated_at ?? null,
              ],
            );
            return res.rows[0]?.out ?? null;
          }
          case "complete_onboarding": {
            const res = await query("SELECT public.complete_onboarding($1::uuid) AS out", [
              params.p_user_id,
            ]);
            return res.rows[0]?.out ?? null;
          }
          case "create_workspace_invitation": {
            const res = await query(
              "SELECT public.create_workspace_invitation($1::uuid, $2::text, $3::text, $4::text, $5::timestamptz) AS out",
              [
                params.p_actor_user_id,
                params.p_email,
                params.p_role,
                params.p_token_hash,
                params.p_expires_at,
              ],
            );
            return res.rows[0]?.out ?? null;
          }
          case "revoke_workspace_invitation": {
            const res = await query(
              "SELECT public.revoke_workspace_invitation($1::uuid, $2::uuid) AS out",
              [params.p_actor_user_id, params.p_invitation_id],
            );
            return res.rows[0]?.out ?? null;
          }
          case "accept_workspace_invitation": {
            const res = await query(
              "SELECT public.accept_workspace_invitation($1::uuid, $2::text, $3::text) AS out",
              [params.p_user_id, params.p_user_email, params.p_token_hash],
            );
            return res.rows[0]?.out ?? null;
          }
          default:
            throw new Error(`Unsupported test RPC: ${fnName}`);
        }
      });
    },

    from(table: string) {
      const filters: { col: string; val: unknown }[] = [];
      let orderBy: { col: string; ascending: boolean } | null = null;
      let limitCount: number | null = null;
      let selectCols = "*";

      const buildWhere = (startIdx = 1) => {
        if (filters.length === 0) return { clause: "", values: [] as unknown[] };
        const parts = filters.map((f, i) => `${f.col} = $${String(startIdx + i)}`);
        return {
          clause: `WHERE ${parts.join(" AND ")}`,
          values: filters.map((f) => f.val),
        };
      };

      const executeSelect = async (mode: "many" | "single" | "maybeSingle") =>
        runAsServiceRole(async (query) => {
          const where = buildWhere(1);
          const orderClause = orderBy
            ? `ORDER BY ${orderBy.col} ${orderBy.ascending ? "ASC" : "DESC"}`
            : "";
          const limitClause = limitCount !== null ? `LIMIT ${String(limitCount)}` : "";
          const res = await query(
            `SELECT ${selectCols} FROM public.${table} ${where.clause} ${orderClause} ${limitClause}`,
            where.values,
          );
          const rows = res.rows.map((row) => {
            const normalized: Record<string, unknown> = {};
            for (const [key, value] of Object.entries(row)) {
              normalized[key] = value instanceof Date ? value.toISOString() : value;
            }
            return normalized;
          });
          if (mode === "many") return rows;
          if (mode === "maybeSingle") return rows[0] ?? null;
          if (!rows[0]) throw new Error(`Expected single row from ${table}`);
          return rows[0];
        });

      const selectBuilder = {
        eq(col: string, val: unknown) {
          filters.push({ col, val });
          return selectBuilder;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          orderBy = { col, ascending: opts?.ascending ?? true };
          return selectBuilder;
        },
        limit(n: number) {
          limitCount = n;
          return selectBuilder;
        },
        maybeSingle() {
          return executeSelect("maybeSingle");
        },
        single() {
          return executeSelect("single");
        },
        then<TResult1 = unknown, TResult2 = never>(
          onfulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
          onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
        ) {
          return executeSelect("many").then(onfulfilled, onrejected);
        },
      };

      return {
        select(cols = "*") {
          selectCols = cols;
          return selectBuilder;
        },
        insert(row: Record<string, unknown>) {
          const cols = Object.keys(row);
          const vals = cols.map((col) => {
            const v = row[col];
            return typeof v === "object" && v !== null && !(v instanceof Date)
              ? JSON.stringify(v)
              : v;
          });
          const placeholders = cols.map((_, i) => `$${String(i + 1)}`);
          return runAsServiceRole(async (query) => {
            await query(
              `INSERT INTO public.${table} (${cols.join(", ")}) VALUES (${placeholders.join(", ")})`,
              vals,
            );
            return null;
          });
        },
        update(patch: Record<string, unknown>) {
          const updateFilters: { col: string; val: unknown }[] = [];
          const runUpdate = async () => {
            const setCols = Object.keys(patch);
            const setParts = setCols.map((col, i) => `${col} = $${String(i + 1)}`);
            const whereParts = updateFilters.map(
              (f, i) => `${f.col} = $${String(setCols.length + i + 1)}`,
            );
            const params = [...setCols.map((c) => patch[c]), ...updateFilters.map((f) => f.val)];
            return runAsServiceRole(async (query) => {
              const res = await query(
                `UPDATE public.${table} SET ${setParts.join(", ")} WHERE ${whereParts.join(" AND ")} RETURNING id`,
                params,
              );
              return res.rows[0] ?? null;
            });
          };
          const updateBuilder = {
            eq(col: string, val: unknown) {
              updateFilters.push({ col, val });
              return updateBuilder;
            },
            select() {
              return updateBuilder;
            },
            single() {
              return runUpdate();
            },
          };
          return updateBuilder;
        },
      };
    },
  };

  return client as unknown as SupabaseClient;
}

class TokenMapAuth implements AuthVerifier {
  constructor(private readonly tokens: Map<string, AuthenticatedUser>) {}

  verifyAccessToken(token: string): Promise<AuthenticatedUser> {
    const user = this.tokens.get(token);
    if (!user) {
      return Promise.reject(
        new OnboardingDomainError("UNAUTHORIZED", "Invalid or expired access token."),
      );
    }
    return Promise.resolve(user);
  }
}

async function seedAuthUser(db: PGlite, email: string): Promise<string> {
  const id = randomUUID();
  await db.query("INSERT INTO auth.users (id, email) VALUES ($1, $2)", [id, email]);
  return id;
}

describe("workspace invitations & audit immutability in real PostgreSQL", () => {
  let db: PGlite;
  let store: SupabaseOnboardingStore;

  beforeAll(async () => {
    db = await createMigratedPglite();
    store = new SupabaseOnboardingStore(createPgliteSupabaseClient(db));
  });

  afterAll(async () => {
    await db.close();
  });

  it("supports owner/admin invitation creation, hashed tokens, role protection, and invited acceptance into existing workspace", async () => {
    const ownerId = await seedAuthUser(db, "owner@acme.test");
    const adminId = await seedAuthUser(db, "admin@acme.test");
    const memberId = await seedAuthUser(db, "member@acme.test");
    const viewerId = await seedAuthUser(db, "viewer@acme.test");
    const inviteeId = await seedAuthUser(db, "teammate@acme.test");
    const otherUserId = await seedAuthUser(db, "wrong-user@other.test");

    const ownerState = await store.saveStep(
      ownerId,
      1,
      { name: "Acme Team", websiteUrl: "acme.test", industry: "SaaS", stage: "seed" },
      ["name", "websiteUrl", "industry", "stage"],
    );
    const ownerWs = ownerState.workspaceId;
    if (!ownerWs) throw new Error("expected owner workspace");

    // Assign existing admin/member/viewer roles cleanly in Acme workspace for test.
    await db.query("DELETE FROM public.workspaces WHERE created_by IN ($1, $2, $3)", [
      adminId,
      memberId,
      viewerId,
    ]);
    await db.query(
      `INSERT INTO public.workspace_members (workspace_id, user_id, role) VALUES
        ($1, $2, 'admin'),
        ($1, $3, 'member'),
        ($1, $4, 'viewer')`,
      [ownerWs, adminId, memberId, viewerId],
    );

    const app = createApp({
      env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }),
      onboarding: {
        store,
        auth: new TokenMapAuth(
          new Map([
            ["tok-owner", { userId: ownerId, email: "owner@acme.test" }],
            ["tok-admin", { userId: adminId, email: "admin@acme.test" }],
            ["tok-member", { userId: memberId, email: "member@acme.test" }],
            ["tok-viewer", { userId: viewerId, email: "viewer@acme.test" }],
            ["tok-invitee", { userId: inviteeId, email: "teammate@acme.test" }],
            ["tok-other", { userId: otherUserId, email: "wrong-user@other.test" }],
          ]),
        ),
      },
    });

    // Unauthorized roles cannot create or list invitations.
    for (const tok of ["tok-member", "tok-viewer"]) {
      const deniedCreate = await app.request("/api/v1/workspace/invitations", {
        method: "POST",
        headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
        body: JSON.stringify({ email: "nope@acme.test", role: "viewer" }),
      });
      expect(deniedCreate.status).toBe(403);
      const deniedList = await app.request("/api/v1/workspace/invitations", {
        headers: { authorization: `Bearer ${tok}` },
      });
      expect(deniedList.status).toBe(403);
    }

    // Assigning "owner" via invitation is rejected; admin cannot escalate to "admin".
    const ownerRoleAttempt = await app.request("/api/v1/workspace/invitations", {
      method: "POST",
      headers: { authorization: `Bearer tok-owner`, "content-type": "application/json" },
      body: JSON.stringify({ email: "hijack@acme.test", role: "owner" }),
    });
    expect(ownerRoleAttempt.status).toBe(400);

    const adminInviteAdmin = await app.request("/api/v1/workspace/invitations", {
      method: "POST",
      headers: { authorization: `Bearer tok-admin`, "content-type": "application/json" },
      body: JSON.stringify({ email: "peer@acme.test", role: "admin" }),
    });
    expect(adminInviteAdmin.status).toBe(403);

    // Owner creates invitation for teammate@acme.test as member.
    const createRes = await app.request("/api/v1/workspace/invitations", {
      method: "POST",
      headers: { authorization: "Bearer tok-owner", "content-type": "application/json" },
      body: JSON.stringify({ email: "teammate@acme.test", role: "member" }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as CreateWorkspaceInvitationResponse;
    expect(created.token.length).toBeGreaterThanOrEqual(16);
    expect(created.invitation.role).toBe("member");
    expect(created.invitation.status).toBe("pending");

    // Token is hashed in DB (plaintext token is never persisted).
    const rawRow = await db.query<{ token_hash: string }>(
      "SELECT token_hash FROM public.workspace_invitations WHERE id = $1",
      [created.invitation.id],
    );
    expect(rawRow.rows[0]?.token_hash).toHaveLength(64);
    expect(rawRow.rows[0]?.token_hash).not.toBe(created.token);

    // Wrong-email user cannot hijack the invitation token.
    const wrongAccept = await app.request("/api/v1/workspace/invitations/accept", {
      method: "POST",
      headers: { authorization: "Bearer tok-other", "content-type": "application/json" },
      body: JSON.stringify({ token: created.token }),
    });
    expect(wrongAccept.status).toBe(403);

    // Invited user accepts the invitation -> joins owner's workspace, removing empty personal workspace.
    const acceptRes = await app.request("/api/v1/workspace/invitations/accept", {
      method: "POST",
      headers: { authorization: "Bearer tok-invitee", "content-type": "application/json" },
      body: JSON.stringify({ token: created.token }),
    });
    expect(acceptRes.status).toBe(200);
    const accepted = (await acceptRes.json()) as AcceptWorkspaceInvitationResponse;
    expect(accepted.workspaceId).toBe(ownerWs);
    expect(accepted.role).toBe("member");
    expect(accepted.invitation.status).toBe("accepted");

    // Invitee resolves strictly to Acme workspace & Acme company, with no extra unrelated workspace.
    const inviteeStateRes = await app.request("/api/v1/onboarding", {
      headers: { authorization: "Bearer tok-invitee" },
    });
    expect(inviteeStateRes.status).toBe(200);
    const inviteeState = (await inviteeStateRes.json()) as OnboardingState;
    expect(inviteeState.workspaceId).toBe(ownerWs);
    expect(inviteeState.companyId).toBe(ownerState.companyId);
    expect(inviteeState.workspaceRole).toBe("member");

    const inviteePersonalLeftover = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM public.workspaces WHERE created_by = $1",
      [inviteeId],
    );
    expect(inviteePersonalLeftover.rows[0]?.count).toBe("0");

    // Settings exposes the newly joined member to workspace members.
    const wsSettings = (await (
      await app.request("/api/v1/workspace", {
        headers: { authorization: "Bearer tok-owner" },
      })
    ).json()) as WorkspaceSettings;
    expect(wsSettings.members.some((m) => m.userId === inviteeId && m.role === "member")).toBe(
      true,
    );

    // Re-accepting a consumed invitation fails.
    const reuseAccept = await app.request("/api/v1/workspace/invitations/accept", {
      method: "POST",
      headers: { authorization: "Bearer tok-invitee", "content-type": "application/json" },
      body: JSON.stringify({ token: created.token }),
    });
    expect(reuseAccept.status).toBe(409);

    // Audit records exist and never expose the invitation token.
    const audits = await db.query<{ action: string; actor_user_id: string; metadata: unknown }>(
      "SELECT action, actor_user_id, metadata FROM public.audit_logs WHERE workspace_id = $1 ORDER BY created_at ASC",
      [ownerWs],
    );
    expect(audits.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(["workspace.invitation_created", "workspace.invitation_accepted"]),
    );
    const serializedMeta = JSON.stringify(audits.rows.map((r) => r.metadata));
    expect(serializedMeta).not.toContain(created.token);
  });

  it("blocks expired and revoked invitations and protects audit_logs and workspace_invitations tables", async () => {
    const ownerId = await seedAuthUser(db, "sec-owner@acme.test");
    const targetId = await seedAuthUser(db, "target@acme.test");
    const expiredTargetId = await seedAuthUser(db, "expired@acme.test");

    const ownerState = await store.load(ownerId);
    const app = createApp({
      env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }),
      onboarding: {
        store,
        auth: new TokenMapAuth(
          new Map([
            ["tok-sec-owner", { userId: ownerId, email: "sec-owner@acme.test" }],
            ["tok-target", { userId: targetId, email: "target@acme.test" }],
            ["tok-expired", { userId: expiredTargetId, email: "expired@acme.test" }],
          ]),
        ),
      },
    });

    // Create + revoke an invitation.
    const revCreateRes = await app.request("/api/v1/workspace/invitations", {
      method: "POST",
      headers: { authorization: "Bearer tok-sec-owner", "content-type": "application/json" },
      body: JSON.stringify({ email: "target@acme.test", role: "viewer" }),
    });
    expect(revCreateRes.status).toBe(201);
    const revCreated = (await revCreateRes.json()) as CreateWorkspaceInvitationResponse;

    const revokeRes = await app.request(
      `/api/v1/workspace/invitations/${revCreated.invitation.id}/revoke`,
      {
        method: "POST",
        headers: { authorization: "Bearer tok-sec-owner" },
      },
    );
    expect(revokeRes.status).toBe(200);
    const revoked = (await revokeRes.json()) as WorkspaceInvitation;
    expect(revoked.status).toBe("revoked");

    // Revoked invitation cannot be accepted.
    const revokedAccept = await app.request("/api/v1/workspace/invitations/accept", {
      method: "POST",
      headers: { authorization: "Bearer tok-target", "content-type": "application/json" },
      body: JSON.stringify({ token: revCreated.token }),
    });
    expect(revokedAccept.status).toBe(409);

    // Expired invitation cannot be accepted.
    const expCreateRes = await app.request("/api/v1/workspace/invitations", {
      method: "POST",
      headers: { authorization: "Bearer tok-sec-owner", "content-type": "application/json" },
      body: JSON.stringify({ email: "expired@acme.test", role: "member" }),
    });
    const expCreated = (await expCreateRes.json()) as CreateWorkspaceInvitationResponse;
    await db.query(
      "UPDATE public.workspace_invitations SET expires_at = now() - interval '1 hour' WHERE id = $1",
      [expCreated.invitation.id],
    );
    const expAccept = await app.request("/api/v1/workspace/invitations/accept", {
      method: "POST",
      headers: { authorization: "Bearer tok-expired", "content-type": "application/json" },
      body: JSON.stringify({ token: expCreated.token }),
    });
    expect(expAccept.status).toBe(410);

    // Direct Postgres access by authenticated/anon cannot read/mutate workspace_invitations or tamper audit_logs.
    for (const role of ["anon", "authenticated"]) {
      await expect(
        db.transaction(async (tx) => {
          await tx.query(`SET LOCAL ROLE ${role}`);
          await tx.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [ownerId]);
          await tx.query("SELECT * FROM public.workspace_invitations");
        }),
      ).rejects.toThrow(/permission denied/i);

      await expect(
        db.transaction(async (tx) => {
          await tx.query(`SET LOCAL ROLE ${role}`);
          await tx.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [ownerId]);
          await tx.query(
            "UPDATE public.audit_logs SET action = 'tampered' WHERE workspace_id = $1",
            [ownerState.workspaceId],
          );
        }),
      ).rejects.toThrow(/permission denied/i);

      await expect(
        db.transaction(async (tx) => {
          await tx.query(`SET LOCAL ROLE ${role}`);
          await tx.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [ownerId]);
          await tx.query("DELETE FROM public.audit_logs WHERE workspace_id = $1", [
            ownerState.workspaceId,
          ]);
        }),
      ).rejects.toThrow(/permission denied/i);
    }
  });
});
