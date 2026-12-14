import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { parseApiEnv } from "@outpost/config";
import type { OnboardingState, OnboardingStepId, WorkspaceSettings } from "@outpost/shared";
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

/**
 * Minimal SupabaseClient bridge over real PostgreSQL (PGlite) running as `service_role`.
 * Executes real SQL statements and PL/pgSQL RPC functions inside real transactions.
 */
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
          default:
            throw new Error(`Unsupported test RPC: ${fnName}`);
        }
      });
    },

    from(table: string) {
      const filters: { col: string; val: unknown }[] = [];
      let orderBy: { col: string; ascending: boolean } | null = null;
      let limitCount: number | null = null;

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
            `SELECT * FROM public.${table} ${where.clause} ${orderClause} ${limitClause}`,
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
        select() {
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

describe("onboarding real PostgreSQL persistence & data integrity", () => {
  let db: PGlite;
  let client: SupabaseClient;
  let store: SupabaseOnboardingStore;

  beforeAll(async () => {
    db = await createMigratedPglite();
    client = createPgliteSupabaseClient(db);
    store = new SupabaseOnboardingStore(client);
  });

  afterAll(async () => {
    await db.close();
  });

  it("blocks anon/authenticated roles from calling privileged onboarding RPCs directly", async () => {
    const userId = await seedAuthUser(db, "rpc-guard@test.local");
    for (const role of ["anon", "authenticated"]) {
      await expect(
        db.transaction(async (tx) => {
          await tx.query(`SET LOCAL ROLE ${role}`);
          await tx.query("SELECT public.ensure_user_workspace($1::uuid)", [userId]);
        }),
      ).rejects.toThrow(/permission denied/i);

      await expect(
        db.transaction(async (tx) => {
          await tx.query(`SET LOCAL ROLE ${role}`);
          await tx.query("SELECT public.complete_onboarding($1::uuid)", [userId]);
        }),
      ).rejects.toThrow(/permission denied/i);
    }
  });

  it("prevents duplicate or orphaned workspaces across concurrent first-login provisioning", async () => {
    const legacyUserId = randomUUID();
    // Simulate a legacy auth user created without the trigger-provisioned workspace:
    // disable/insert directly or delete the trigger-created workspace first.
    await db.query("INSERT INTO auth.users (id, email) VALUES ($1, 'legacy@test.local')", [
      legacyUserId,
    ]);
    await db.query("DELETE FROM public.workspace_members WHERE user_id = $1", [legacyUserId]);
    await db.query("DELETE FROM public.workspaces WHERE created_by = $1", [legacyUserId]);

    // Insert an orphaned personal workspace with no workspace_members row to verify recovery.
    const orphanRes = await db.query<{ id: string }>(
      "INSERT INTO public.workspaces (name, created_by, is_personal) VALUES ('Recovered', $1, true) RETURNING id",
      [legacyUserId],
    );
    const expectedWorkspaceId = orphanRes.rows[0]?.id;

    const app = createApp({
      env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }),
      onboarding: {
        store,
        auth: new TokenMapAuth(
          new Map([["tok-legacy", { userId: legacyUserId, email: "legacy@test.local" }]]),
        ),
      },
    });

    const responses = await Promise.all(
      Array.from({ length: 6 }, () =>
        Promise.resolve(
          app.request("/api/v1/onboarding", {
            headers: { authorization: "Bearer tok-legacy" },
          }),
        ),
      ),
    );
    for (const res of responses) {
      expect(res.status).toBe(200);
      const body = (await res.json()) as OnboardingState;
      expect(body.workspaceId).toBe(expectedWorkspaceId);
      expect(body.workspaceRole).toBe("owner");
    }

    const wsCount = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM public.workspaces WHERE created_by = $1",
      [legacyUserId],
    );
    expect(wsCount.rows[0]?.count).toBe("1");

    const memberCount = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM public.workspace_members WHERE user_id = $1",
      [legacyUserId],
    );
    expect(memberCount.rows[0]?.count).toBe("1");

    // DB partial unique index also blocks inserting a second personal workspace directly.
    await expect(
      db.query(
        "INSERT INTO public.workspaces (name, created_by, is_personal) VALUES ('Dup', $1, true)",
        [legacyUserId],
      ),
    ).rejects.toThrow();
  });

  it("saves step data and progress atomically, survives refresh, and rolls back on failure", async () => {
    const userId = await seedAuthUser(db, "atomic@test.local");
    const app = createApp({
      env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }),
      onboarding: {
        store,
        auth: new TokenMapAuth(new Map([["tok-atomic", { userId, email: "atomic@test.local" }]])),
      },
    });

    // Save complete Step 1 -> atomically creates company, company_context, and sets currentStep = 2.
    const step1Res = await app.request("/api/v1/onboarding/steps/1", {
      method: "PUT",
      headers: { authorization: "Bearer tok-atomic", "content-type": "application/json" },
      body: JSON.stringify({
        name: "Atomic Co",
        websiteUrl: "atomic.dev",
        industry: "AI",
        stage: "seed",
        description: "Initial description",
      }),
    });
    expect(step1Res.status).toBe(200);
    const step1 = (await step1Res.json()) as OnboardingState;
    expect(step1.status).toBe("in_progress");
    expect(step1.currentStep).toBe(2);
    expect(step1.companyId).toBeTruthy();

    // Verify company_context row was created in the same transaction.
    const ctxRows = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM public.company_context WHERE company_id = $1",
      [step1.companyId],
    );
    expect(ctxRows.rows[0]?.count).toBe("1");

    // Save partial Step 3 (product) and verify refresh resumes at step 3 with saved partial draft intact.
    const step2Partial = await app.request("/api/v1/onboarding/steps/3", {
      method: "PUT",
      headers: { authorization: "Bearer tok-atomic", "content-type": "application/json" },
      body: JSON.stringify({ whatBuild: "Atomic workflows" }),
    });
    expect(step2Partial.status).toBe(200);

    const refreshed = (await (
      await app.request("/api/v1/onboarding", {
        headers: { authorization: "Bearer tok-atomic" },
      })
    ).json()) as OnboardingState;
    expect(refreshed.currentStep).toBe(3);
    expect(refreshed.identity?.name).toBe("Atomic Co");
    expect(refreshed.product?.whatBuild).toBe("Atomic workflows");

    // If step persistence fails mid-RPC (e.g., an invalid stage/size triggers DB check constraint),
    // neither company_context nor companies.current_step updates partially.
    const badDbSave = await client.rpc("save_onboarding_step", {
      p_user_id: userId,
      p_step: 4,
      p_data: { companySizes: ["invalid-bucket"] },
      p_present_keys: ["companySizes"],
      p_expected_updated_at: null,
    });
    expect(badDbSave.error).not.toBeNull();
    const afterFailure = await store.load(userId);
    expect(afterFailure.currentStep).toBe(3);
    expect(afterFailure.icp).toBeNull();
  });

  it("serializes concurrent saves without overwriting newer fields or regressing progress, and detects stale expectedUpdatedAt", async () => {
    const userId = await seedAuthUser(db, "concurrent@test.local");
    const app = createApp({
      env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }),
      onboarding: {
        store,
        auth: new TokenMapAuth(new Map([["tok-conc", { userId, email: "concurrent@test.local" }]])),
      },
    });

    // Fire two concurrent Step 1 saves for a brand-new user; must produce 1 company, not duplicate.
    const [r1, r2] = await Promise.all([
      app.request("/api/v1/onboarding/steps/1", {
        method: "PUT",
        headers: { authorization: "Bearer tok-conc", "content-type": "application/json" },
        body: JSON.stringify({
          name: "Conc Co",
          websiteUrl: "conc.dev",
          industry: "SaaS",
          stage: "seed",
        }),
      }),
      app.request("/api/v1/onboarding/steps/1", {
        method: "PUT",
        headers: { authorization: "Bearer tok-conc", "content-type": "application/json" },
        body: JSON.stringify({ name: "Conc Co", description: "Updated summary" }),
      }),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);

    // Fire concurrent partial Step 3 (product) saves + Step 4 (icp) save simultaneously.
    const [s2a, s2b, s3] = await Promise.all([
      app.request("/api/v1/onboarding/steps/3", {
        method: "PUT",
        headers: { authorization: "Bearer tok-conc", "content-type": "application/json" },
        body: JSON.stringify({ whatBuild: "Workflow engine" }),
      }),
      app.request("/api/v1/onboarding/steps/3", {
        method: "PUT",
        headers: { authorization: "Bearer tok-conc", "content-type": "application/json" },
        body: JSON.stringify({ problemSolved: "Manual GTM ops" }),
      }),
      app.request("/api/v1/onboarding/steps/4", {
        method: "PUT",
        headers: { authorization: "Bearer tok-conc", "content-type": "application/json" },
        body: JSON.stringify({
          targetIndustries: ["AI"],
          buyerRoles: ["Head of Growth"],
          customerPainPoints: ["Disconnected tools"],
        }),
      }),
    ]);
    expect(s2a.status).toBe(200);
    expect(s2b.status).toBe(200);
    expect(s3.status).toBe(200);

    const state = await store.load(userId);
    expect(state.identity?.name).toBe("Conc Co");
    expect(state.identity?.description).toBe("Updated summary");
    expect(state.product?.whatBuild).toBe("Workflow engine");
    expect(state.product?.problemSolved).toBe("Manual GTM ops");
    expect(state.icp?.targetIndustries).toEqual(["AI"]);
    expect(state.currentStep).toBe(5);

    // Passing a stale x-expected-updated-at returns 409 CONFLICT and does not overwrite newer data.
    const staleTimestamp = new Date(Date.now() - 60_000).toISOString();
    const conflictRes = await app.request("/api/v1/onboarding/steps/3", {
      method: "PUT",
      headers: {
        authorization: "Bearer tok-conc",
        "content-type": "application/json",
        "x-expected-updated-at": staleTimestamp,
      },
      body: JSON.stringify({ whatBuild: "Stale overwrite attempt" }),
    });
    expect(conflictRes.status).toBe(409);
    expect(((await conflictRes.json()) as { error: { code: string } }).error.code).toBe("CONFLICT");

    const afterConflict = await store.load(userId);
    expect(afterConflict.product?.whatBuild).toBe("Workflow engine");
  });

  it("makes onboarding completion idempotent and prevents duplicate audit_logs entries", async () => {
    const userId = await seedAuthUser(db, "complete@test.local");
    const app = createApp({
      env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }),
      onboarding: {
        store,
        auth: new TokenMapAuth(
          new Map([["tok-complete", { userId, email: "complete@test.local" }]]),
        ),
      },
    });

    const steps: [OnboardingStepId, Record<string, unknown>][] = [
      [1, { name: "Finish Co", websiteUrl: "finish.io", industry: "SaaS", stage: "growth" }],
      [2, { linkedinUrl: "https://linkedin.com/company/finish" }],
      [3, { whatBuild: "GTM OS", problemSolved: "Slow launches" }],
      [4, { targetIndustries: ["B2B"], buyerRoles: ["CMO"], customerPainPoints: ["Low ROI"] }],
      [5, { positioning: "Best GTM OS", marketingObjectives: ["Pipeline"] }],
    ];
    for (const [step, body] of steps) {
      const res = await app.request(`/api/v1/onboarding/steps/${String(step)}`, {
        method: "PUT",
        headers: { authorization: "Bearer tok-complete", "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(200);
    }

    // Concurrent + sequential completions must all succeed with identical initializedAt & 1 audit row.
    const concurrentCompletions = await Promise.all([
      app.request("/api/v1/onboarding/complete", {
        method: "POST",
        headers: { authorization: "Bearer tok-complete" },
      }),
      app.request("/api/v1/onboarding/complete", {
        method: "POST",
        headers: { authorization: "Bearer tok-complete" },
      }),
      app.request("/api/v1/onboarding/complete", {
        method: "POST",
        headers: { authorization: "Bearer tok-complete" },
      }),
    ]);
    for (const res of concurrentCompletions) {
      expect(res.status).toBe(200);
    }
    const repeat = await app.request("/api/v1/onboarding/complete", {
      method: "POST",
      headers: { authorization: "Bearer tok-complete" },
    });
    expect(repeat.status).toBe(200);
    const completed = (await repeat.json()) as OnboardingState;
    expect(completed.status).toBe("completed");
    expect(completed.profileInitialized).toBe(true);
    expect(completed.initializedAt).not.toBeNull();

    const auditCount = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM public.audit_logs WHERE company_id = $1 AND action = 'onboarding.completed'",
      [completed.companyId],
    );
    expect(auditCount.rows[0]?.count).toBe("1");

    // DB partial unique index also rejects direct duplicate audit_logs insertion.
    await expect(
      db.query(
        "INSERT INTO public.audit_logs (workspace_id, company_id, actor_user_id, action) VALUES ($1, $2, $3, 'onboarding.completed')",
        [completed.workspaceId, completed.companyId, userId],
      ),
    ).rejects.toThrow();
  });

  it("enforces server-side company ownership and workspace rename persistence", async () => {
    const ownerId = await seedAuthUser(db, "owner-iso@test.local");
    const otherId = await seedAuthUser(db, "other-iso@test.local");
    const app = createApp({
      env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }),
      onboarding: {
        store,
        auth: new TokenMapAuth(
          new Map([
            ["tok-owner", { userId: ownerId, email: "owner-iso@test.local" }],
            ["tok-other", { userId: otherId, email: "other-iso@test.local" }],
          ]),
        ),
      },
    });

    const ownerState = await store.load(ownerId);
    const otherState = await store.load(otherId);
    expect(ownerState.workspaceId).not.toBe(otherState.workspaceId);

    // Other user attempts to spoof owner's workspaceId/companyId inside payload.
    const spoofRes = await app.request("/api/v1/onboarding/steps/1", {
      method: "PUT",
      headers: { authorization: "Bearer tok-other", "content-type": "application/json" },
      body: JSON.stringify({
        workspaceId: ownerState.workspaceId,
        companyId: randomUUID(),
        name: "Other Co",
      }),
    });
    expect(spoofRes.status).toBe(200);
    const otherSaved = (await spoofRes.json()) as OnboardingState;
    expect(otherSaved.workspaceId).toBe(otherState.workspaceId);

    // Owner still has no company and renames workspace cleanly.
    const ownerCompany = await app.request("/api/v1/company", {
      headers: { authorization: "Bearer tok-owner" },
    });
    expect(ownerCompany.status).toBe(404);

    const renameRes = await app.request("/api/v1/workspace", {
      method: "PATCH",
      headers: { authorization: "Bearer tok-owner", "content-type": "application/json" },
      body: JSON.stringify({ workspaceName: "Owner Real Studio" }),
    });
    expect(renameRes.status).toBe(200);
    const settings = (await renameRes.json()) as WorkspaceSettings;
    expect(settings.workspaceName).toBe("Owner Real Studio");
  });
});

// Optional integration test against a real disposable Supabase environment.
const liveUrl = process.env.TEST_SUPABASE_URL;
const liveServiceKey = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
const liveAnonKey = process.env.TEST_SUPABASE_ANON_KEY;
const hasLiveSupabase = Boolean(liveUrl && liveServiceKey && liveAnonKey);

describe.skipIf(!hasLiveSupabase)("live disposable Supabase onboarding integration", () => {
  it("persists concurrent onboarding flows cleanly against live Supabase", async () => {
    const serviceClient = createClient(liveUrl ?? "", liveServiceKey ?? "", {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const email = `outpost-e2e-${randomUUID()}@example.com`;
    const created = await serviceClient.auth.admin.createUser({
      email,
      password: "Str0ng!TempPassword",
      email_confirm: true,
    });
    if (created.error) {
      throw created.error;
    }
    const userId = created.data.user.id;
    const liveStore = new SupabaseOnboardingStore(serviceClient);
    try {
      const states = await Promise.all([
        liveStore.load(userId),
        liveStore.load(userId),
        liveStore.load(userId),
      ]);
      const workspaceIds = new Set(states.map((s) => s.workspaceId));
      expect(workspaceIds.size).toBe(1);

      const s1 = await liveStore.saveStep(
        userId,
        1,
        {
          name: "Live Co",
          websiteUrl: "https://live.example.com/",
          industry: "SaaS",
          stage: "seed",
        },
        ["name", "websiteUrl", "industry", "stage"],
      );
      expect(s1.currentStep).toBe(2);
      await liveStore.saveStep(userId, 2, {}, []);
      await liveStore.saveStep(
        userId,
        3,
        { whatBuild: "Live widgets", problemSolved: "Manual tasks" },
        ["whatBuild", "problemSolved"],
      );
      await liveStore.saveStep(
        userId,
        4,
        {
          targetIndustries: ["SaaS"],
          buyerRoles: ["Founder"],
          customerPainPoints: ["Time lost"],
        },
        ["targetIndustries", "buyerRoles", "customerPainPoints"],
      );
      await liveStore.saveStep(
        userId,
        5,
        { positioning: "Fast live OS", marketingObjectives: ["Leads"] },
        ["positioning", "marketingObjectives"],
      );

      const [c1, c2] = await Promise.all([liveStore.complete(userId), liveStore.complete(userId)]);
      expect(c1.status).toBe("completed");
      expect(c2.initializedAt).toBe(c1.initializedAt);

      const { count } = await serviceClient
        .from("audit_logs")
        .select("id", { count: "exact", head: true })
        .eq("company_id", c1.companyId)
        .eq("action", "onboarding.completed");
      expect(count).toBe(1);
    } finally {
      await serviceClient.auth.admin.deleteUser(userId);
    }
  });
});
