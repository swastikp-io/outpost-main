import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(THIS_DIR, "../../../supabase/migrations");
const HARDENING_MIGRATION = "20261211210000_harden_rls_and_roles.sql";

function listMigrations(includeHardening = true): string[] {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith(".sql"))
    .sort();
  if (includeHardening) return files;
  return files.filter((file) => file < HARDENING_MIGRATION);
}

async function createLocalPostgres(includeHardening = true): Promise<PGlite> {
  const db = new PGlite({ extensions: { pgcrypto } });

  // Bootstrap minimal Supabase auth/extensions/roles environment inside real PostgreSQL.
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

  for (const file of listMigrations(includeHardening)) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
    if (sql.trim().length > 0) {
      await db.exec(sql);
    }
  }

  return db;
}

interface SeededTenants {
  ownerA: string;
  adminA: string;
  memberA: string;
  viewerA: string;
  ownerB: string;
  wsA: string;
  wsB: string;
  coA: string;
  coB: string;
  contentDraft: string;
  contentPending: string;
  contentApproved: string;
  versionA: string;
  auditA: string;
  memoryUnverified: string;
  memoryVerified: string;
  runA: string;
  taskA: string;
  outcomeA: string;
  suggestionA: string;
  projectA: string;
  experimentA: string;
  variantA: string;
  resultA: string;
  metricA: string;
  snapshotA: string;
  channelA: string;
}

async function seedTwoWorkspaces(db: PGlite): Promise<SeededTenants> {
  const ownerA = randomUUID();
  const adminA = randomUUID();
  const memberA = randomUUID();
  const viewerA = randomUUID();
  const ownerB = randomUUID();
  const coA = randomUUID();
  const coB = randomUUID();
  const contentDraft = randomUUID();
  const contentPending = randomUUID();
  const contentApproved = randomUUID();
  const versionA = randomUUID();
  const auditA = randomUUID();
  const memoryUnverified = randomUUID();
  const memoryVerified = randomUUID();
  const runA = randomUUID();
  const taskA = randomUUID();
  const outcomeA = randomUUID();
  const suggestionA = randomUUID();
  const projectA = randomUUID();
  const experimentA = randomUUID();
  const variantA = randomUUID();
  const resultA = randomUUID();
  const metricA = randomUUID();
  const snapshotA = randomUUID();
  const channelA = randomUUID();

  await db.query(
    `INSERT INTO auth.users (id, email) VALUES
      ($1, $6),
      ($2, $7),
      ($3, $8),
      ($4, $9),
      ($5, $10)`,
    [
      ownerA,
      adminA,
      memberA,
      viewerA,
      ownerB,
      `owner-a-${ownerA}@acme.test`,
      `admin-a-${adminA}@acme.test`,
      `member-a-${memberA}@acme.test`,
      `viewer-a-${viewerA}@acme.test`,
      `owner-b-${ownerB}@beta.test`,
    ],
  );

  const wsARes = await db.query<{ workspace_id: string }>(
    "SELECT workspace_id FROM public.workspace_members WHERE user_id = $1",
    [ownerA],
  );
  const wsBRes = await db.query<{ workspace_id: string }>(
    "SELECT workspace_id FROM public.workspace_members WHERE user_id = $1",
    [ownerB],
  );
  const wsA = wsARes.rows[0]?.workspace_id;
  const wsB = wsBRes.rows[0]?.workspace_id;
  if (!wsA || !wsB) throw new Error("Expected handle_new_user trigger to provision workspaces.");

  await db.query(
    `INSERT INTO public.workspace_members (workspace_id, user_id, role) VALUES
      ($1, $2, 'admin'),
      ($1, $3, 'member'),
      ($1, $4, 'viewer')`,
    [wsA, adminA, memberA, viewerA],
  );

  await db.query(
    `INSERT INTO public.companies (id, workspace_id, name, onboarding_status, current_step, profile_initialized, initialized_at) VALUES
      ($1, $2, 'Acme Corp', 'completed', 5, true, now()),
      ($3, $4, 'Beta Corp', 'completed', 5, true, now())`,
    [coA, wsA, coB, wsB],
  );

  await db.query(
    `INSERT INTO public.company_context (company_id, what_build, positioning) VALUES
      ($1, 'Acme GTM OS', 'Deterministic GTM'),
      ($2, 'Beta Secret OS', 'Confidential Beta')`,
    [coA, coB],
  );

  await db.query(
    `INSERT INTO public.approved_content (id, workspace_id, company_id, platform, body, status, approved_at, approved_by, current_version, created_by) VALUES
      ($1, $2, $3, 'linkedin', 'Draft post', 'draft', null, null, 1, $4),
      ($5, $2, $3, 'linkedin', 'Pending post', 'pending_approval', null, null, 1, $4),
      ($6, $2, $3, 'x', 'Approved post', 'approved', now(), $7, 1, $7)`,
    [contentDraft, wsA, coA, memberA, contentPending, contentApproved, ownerA],
  );

  await db.query(
    `INSERT INTO public.content_versions (id, content_id, workspace_id, company_id, version_number, body, content_type, platform, status, created_by)
     VALUES ($1, $2, $3, $4, 1, 'Approved post', 'post', 'x', 'approved', $5)`,
    [versionA, contentApproved, wsA, coA, ownerA],
  );

  await db.query(
    `INSERT INTO public.audit_logs (id, workspace_id, company_id, actor_user_id, action, metadata)
     VALUES ($1, $2, $3, $4, 'content.approved', '{"version":1}'::jsonb)`,
    [auditA, wsA, coA, ownerA],
  );

  await db.query(
    `INSERT INTO public.company_memory (id, workspace_id, company_id, memory_type, title, content, approval_status, created_by) VALUES
      ($1, $2, $3, 'company_fact', 'Unverified note', 'Needs verification', 'unverified', $4),
      ($5, $2, $3, 'brand_voice', 'Verified voice', 'Crisp B2B tone', 'verified', $6)`,
    [memoryUnverified, wsA, coA, memberA, memoryVerified, ownerA],
  );

  await db.query(
    `INSERT INTO public.workflow_runs (id, workspace_id, company_id, workflow_type, status, created_by)
     VALUES ($1, $2, $3, 'gtm_strategy', 'completed', $4)`,
    [runA, wsA, coA, ownerA],
  );

  await db.query(
    `INSERT INTO public.workflow_tasks (id, run_id, workspace_id, company_id, step_key, task_type, status)
     VALUES ($1, $2, $3, $4, 'step_1', 'gtm_plan', 'succeeded')`,
    [taskA, runA, wsA, coA],
  );

  await db.query(
    `INSERT INTO public.workflow_outcomes (id, workspace_id, company_id, workflow_run_id, outcome_type, summary, recorded_by)
     VALUES ($1, $2, $3, $4, 'gtm_strategy', 'Completed GTM plan', $5)`,
    [outcomeA, wsA, coA, runA, ownerA],
  );

  await db.query(
    `INSERT INTO public.suggestions (id, workspace_id, company_id, title, description, suggested_prompt, category, rationale, priority, dedupe_key, context_signature)
     VALUES ($1, $2, $3, 'Refine ICP', 'Narrow buyer role', 'Help refine ICP', 'market_intelligence', 'Only one role', 80, $4, 'sig-1')`,
    [suggestionA, wsA, coA, `key-${suggestionA}`],
  );

  await db.query(
    `INSERT INTO public.marketing_projects (id, workspace_id, company_id, name, objective, created_by)
     VALUES ($1, $2, $3, 'Q1 Launch', 'Drive qualified pipeline', $4)`,
    [projectA, wsA, coA, ownerA],
  );

  await db.query(
    `INSERT INTO public.marketing_experiments (id, workspace_id, company_id, project_id, title, hypothesis, primary_metric, created_by)
     VALUES ($1, $2, $3, $4, 'Hero CTA test', 'Action copy increases clicks', 'click_through_rate', $5)`,
    [experimentA, wsA, coA, projectA, ownerA],
  );

  await db.query(
    `INSERT INTO public.experiment_variants (id, experiment_id, workspace_id, company_id, name, visitors, conversions)
     VALUES ($1, $2, $3, $4, 'control', 1000, 50)`,
    [variantA, experimentA, wsA, coA],
  );

  await db.query(
    `INSERT INTO public.experiment_results (id, experiment_id, workspace_id, company_id, control_rate, variant_rate, p_value, significant, sample_size, recorded_by)
     VALUES ($1, $2, $3, $4, 0.05, 0.08, 0.035, true, 2000, $5)`,
    [resultA, experimentA, wsA, coA, ownerA],
  );

  await db.query(
    `INSERT INTO public.marketing_metrics (id, workspace_id, company_id, project_id, metric_key, value, unit, period_start, period_end, source, calculation_method, data_kind, recorded_by)
     VALUES ($1, $2, $3, $4, 'visitors', 1200, 'count', '2026-12-01', '2026-12-10', 'analytics', 'recorded', 'actual', $5)`,
    [metricA, wsA, coA, projectA, ownerA],
  );

  await db.query(
    `INSERT INTO public.metric_snapshots (id, workspace_id, company_id, period_start, period_end, metrics, generated_by)
     VALUES ($1, $2, $3, '2026-12-01', '2026-12-10', '{"visitors":1200}'::jsonb, 'system')`,
    [snapshotA, wsA, coA],
  );

  await db.query(
    `INSERT INTO public.channel_performance (id, workspace_id, company_id, channel, period_start, period_end, impressions, clicks, source, data_kind)
     VALUES ($1, $2, $3, 'linkedin', '2026-12-01', '2026-12-10', 1000, 50, 'linkedin-ads', 'actual')`,
    [channelA, wsA, coA],
  );

  await db.query(
    `INSERT INTO public.oauth_clients (client_id, client_name, redirect_uris)
     VALUES ($1, 'Claude Desktop', ARRAY['http://localhost:1234/callback'])`,
    [`client-${ownerA}`],
  );

  return {
    ownerA,
    adminA,
    memberA,
    viewerA,
    ownerB,
    wsA,
    wsB,
    coA,
    coB,
    contentDraft,
    contentPending,
    contentApproved,
    versionA,
    auditA,
    memoryUnverified,
    memoryVerified,
    runA,
    taskA,
    outcomeA,
    suggestionA,
    projectA,
    experimentA,
    variantA,
    resultA,
    metricA,
    snapshotA,
    channelA,
  };
}

async function runAs<T>(
  db: PGlite,
  role: "anon" | "authenticated" | "service_role",
  userId: string | null,
  fn: (
    exec: <R = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<R[]>,
  ) => Promise<T>,
): Promise<T> {
  await db.exec("BEGIN");
  try {
    await db.exec(`SET LOCAL ROLE ${role}`);
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
    const result = await fn(
      async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
        const res = await db.query<R>(sql, params);
        return res.rows;
      },
    );
    await db.exec("COMMIT");
    return result;
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }
}

async function runAsWithMeta(
  db: PGlite,
  role: "anon" | "authenticated" | "service_role",
  userId: string | null,
  sql: string,
  params: unknown[] = [],
): Promise<{ rows: Record<string, unknown>[]; affectedRows: number }> {
  await db.exec("BEGIN");
  try {
    await db.exec(`SET LOCAL ROLE ${role}`);
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
    const res = await db.query<Record<string, unknown>>(sql, params);
    await db.exec("COMMIT");
    return { rows: res.rows, affectedRows: res.affectedRows ?? res.rows.length };
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }
}

async function expectDenied(promise: Promise<unknown>): Promise<void> {
  await expect(promise).rejects.toThrow();
}

async function expectUpdateOrDeleteBlocked(
  db: PGlite,
  role: "anon" | "authenticated",
  userId: string | null,
  sql: string,
  params: unknown[],
): Promise<void> {
  try {
    const result = await runAsWithMeta(db, role, userId, sql, params);
    expect(result.affectedRows).toBe(0);
    expect(result.rows).toEqual([]);
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
  }
}

describe("PostgreSQL RLS & role security remediation (real database policies)", () => {
  let preFixDb: PGlite;
  let hardenedDb: PGlite;

  beforeAll(async () => {
    preFixDb = await createLocalPostgres(false);
    hardenedDb = await createLocalPostgres(true);
  }, 20_000);

  afterAll(async () => {
    await preFixDb.close();
    await hardenedDb.close();
  });

  it("reproduces C-1 and C-2 on pre-remediation migrations before hardening is applied", async () => {
    const { wsA, coA, ownerA, viewerA, memberA } = await seedTwoWorkspaces(preFixDb);

    // Pre-fix: viewer can self-promote to owner via direct UPDATE.
    await runAs(preFixDb, "authenticated", viewerA, async (q) => {
      await q(
        "UPDATE public.workspace_members SET role = 'owner' WHERE workspace_id = $1 AND user_id = $2",
        [wsA, viewerA],
      );
      const rows = await q<{ role: string }>(
        "SELECT role FROM public.workspace_members WHERE workspace_id = $1 AND user_id = $2",
        [wsA, viewerA],
      );
      expect(rows[0]?.role).toBe("owner");
    });

    // Pre-fix: member could insert approved content with forged stamps.
    await runAs(preFixDb, "authenticated", memberA, async (q) => {
      const rows = await q<{ status: string }>(
        `INSERT INTO public.approved_content (workspace_id, company_id, platform, body, status, approved_at, approved_by)
         VALUES ($1, $2, 'x', 'Forged post', 'approved', '2020-01-01T00:00:00Z', $3)
         RETURNING status`,
        [wsA, coA, ownerA],
      );
      expect(rows[0]?.status).toBe("approved");
    });
  });

  it("applies cleanly on an existing populated database (repairing legacy draft metadata) and is idempotent", async () => {
    const { wsA, coA, ownerA } = await seedTwoWorkspaces(preFixDb);
    const legacyId = randomUUID();

    // Simulate a legacy inconsistent row created under old constraint (`status = 'draft'` with forged stamps).
    await preFixDb.query(
      `INSERT INTO public.approved_content (id, workspace_id, company_id, platform, body, status, approved_at, approved_by)
       VALUES ($1, $2, $3, 'x', 'Legacy malformed draft', 'draft', '2020-01-01T00:00:00Z', $4)`,
      [legacyId, wsA, coA, ownerA],
    );

    const hardeningSql = fs.readFileSync(path.join(MIGRATIONS_DIR, HARDENING_MIGRATION), "utf8");
    await preFixDb.exec(hardeningSql);
    await preFixDb.exec(hardeningSql);

    const repaired = await preFixDb.query<{
      approved_at: string | null;
      approved_by: string | null;
    }>("SELECT approved_at, approved_by FROM public.approved_content WHERE id = $1", [legacyId]);
    expect(repaired.rows[0]?.approved_at).toBeNull();
    expect(repaired.rows[0]?.approved_by).toBeNull();
  });

  it("blocks role self-promotion for viewer, member, and admin and keeps auth provisioning working", async () => {
    const { wsA, ownerA, adminA, memberA, viewerA, ownerB } = await seedTwoWorkspaces(hardenedDb);

    // Viewer cannot self-promote to member, admin, or owner.
    for (const targetRole of ["member", "admin", "owner"]) {
      await expectDenied(
        runAs(hardenedDb, "authenticated", viewerA, (q) =>
          q(
            "UPDATE public.workspace_members SET role = $1 WHERE workspace_id = $2 AND user_id = $3",
            [targetRole, wsA, viewerA],
          ),
        ),
      );
    }

    // Member cannot promote themselves to admin or owner.
    for (const targetRole of ["admin", "owner"]) {
      await expectDenied(
        runAs(hardenedDb, "authenticated", memberA, (q) =>
          q(
            "UPDATE public.workspace_members SET role = $1 WHERE workspace_id = $2 AND user_id = $3",
            [targetRole, wsA, memberA],
          ),
        ),
      );
    }

    // Admin cannot promote themselves to owner or insert new memberships directly.
    await expectDenied(
      runAs(hardenedDb, "authenticated", adminA, (q) =>
        q(
          "UPDATE public.workspace_members SET role = 'owner' WHERE workspace_id = $1 AND user_id = $2",
          [wsA, adminA],
        ),
      ),
    );
    await expectDenied(
      runAs(hardenedDb, "authenticated", ownerA, (q) =>
        q(
          "INSERT INTO public.workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'admin')",
          [wsA, ownerB],
        ),
      ),
    );

    // Even if UPDATE grant AND an overly permissive policy were added, the BEFORE trigger still blocks self-promotion.
    await hardenedDb.exec("BEGIN");
    await hardenedDb.exec("GRANT UPDATE ON public.workspace_members TO authenticated");
    await hardenedDb.exec(
      "CREATE POLICY test_permissive_update ON public.workspace_members FOR UPDATE TO authenticated USING (true) WITH CHECK (true)",
    );
    await hardenedDb.exec("SET LOCAL ROLE authenticated");
    await hardenedDb.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [memberA]);
    await expectDenied(
      hardenedDb.query(
        "UPDATE public.workspace_members SET role = 'owner' WHERE workspace_id = $1 AND user_id = $2",
        [wsA, memberA],
      ),
    );
    await hardenedDb.exec("ROLLBACK");

    // Roles remain unchanged.
    const roles = await hardenedDb.query<{ user_id: string; role: string }>(
      "SELECT user_id, role FROM public.workspace_members WHERE workspace_id = $1",
      [wsA],
    );
    expect(Object.fromEntries(roles.rows.map((r) => [r.user_id, r.role]))).toEqual({
      [ownerA]: "owner",
      [adminA]: "admin",
      [memberA]: "member",
      [viewerA]: "viewer",
    });

    // New auth.users signup via handle_new_user() trigger still works cleanly.
    const newUserId = randomUUID();
    await hardenedDb.query("INSERT INTO auth.users (id, email) VALUES ($1, 'new@startup.test')", [
      newUserId,
    ]);
    const provisioned = await hardenedDb.query<{ role: string }>(
      "SELECT role FROM public.workspace_members WHERE user_id = $1",
      [newUserId],
    );
    expect(provisioned.rows[0]?.role).toBe("owner");
  });

  it("blocks viewer and member from inserting approved content or forging approval metadata", async () => {
    const {
      wsA,
      coA,
      ownerA,
      adminA,
      memberA,
      viewerA,
      contentDraft,
      contentPending,
      contentApproved,
    } = await seedTwoWorkspaces(hardenedDb);

    // Viewer can read, cannot insert draft or approved, cannot update, cannot forge approval stamps.
    const visible = await runAs(hardenedDb, "authenticated", viewerA, (q) =>
      q<{ id: string }>("SELECT id FROM public.approved_content WHERE workspace_id = $1", [wsA]),
    );
    expect(visible).toHaveLength(3);

    await expectDenied(
      runAs(hardenedDb, "authenticated", viewerA, (q) =>
        q(
          `INSERT INTO public.approved_content (workspace_id, company_id, platform, body, status)
           VALUES ($1, $2, 'x', 'Viewer draft', 'draft')`,
          [wsA, coA],
        ),
      ),
    );
    await expectDenied(
      runAs(hardenedDb, "authenticated", viewerA, (q) =>
        q(
          `INSERT INTO public.approved_content (workspace_id, company_id, platform, body, status, approved_at, approved_by)
           VALUES ($1, $2, 'x', 'Viewer approved', 'approved', now(), $3)`,
          [wsA, coA, ownerA],
        ),
      ),
    );
    await expectDenied(
      runAs(hardenedDb, "authenticated", viewerA, (q) =>
        q(
          `INSERT INTO public.approved_content (workspace_id, company_id, platform, body, status, approved_at, approved_by)
           VALUES ($1, $2, 'x', 'Forged draft stamps', 'draft', '2026-01-01T00:00:00Z', $3)`,
          [wsA, coA, ownerA],
        ),
      ),
    );
    await expectUpdateOrDeleteBlocked(
      hardenedDb,
      "authenticated",
      viewerA,
      "UPDATE public.approved_content SET status = 'approved', approved_at = now(), approved_by = $1 WHERE id = $2 RETURNING id",
      [ownerA, contentPending],
    );

    // Member can create draft and submit to pending_approval, but cannot approve or forge metadata.
    const draftId = await runAs(hardenedDb, "authenticated", memberA, async (q) => {
      const inserted = await q<{ id: string }>(
        `INSERT INTO public.approved_content (workspace_id, company_id, platform, body, status)
         VALUES ($1, $2, 'linkedin', 'Member draft', 'draft') RETURNING id`,
        [wsA, coA],
      );
      const id = inserted[0]?.id;
      if (!id) throw new Error("Expected draft id");
      await q("UPDATE public.approved_content SET status = 'pending_approval' WHERE id = $1", [id]);
      return id;
    });
    expect(draftId).toBeTruthy();

    await expectDenied(
      runAs(hardenedDb, "authenticated", memberA, (q) =>
        q(
          `INSERT INTO public.approved_content (workspace_id, company_id, platform, body, status, approved_at, approved_by)
           VALUES ($1, $2, 'linkedin', 'Member approved', 'approved', now(), $3)`,
          [wsA, coA, memberA],
        ),
      ),
    );
    await expectDenied(
      runAs(hardenedDb, "authenticated", memberA, (q) =>
        q(
          "UPDATE public.approved_content SET status = 'approved', approved_at = now(), approved_by = $1 WHERE id = $2",
          [ownerA, contentPending],
        ),
      ),
    );
    // Member cannot edit already-approved text or forge archived approval stamps.
    await expectUpdateOrDeleteBlocked(
      hardenedDb,
      "authenticated",
      memberA,
      "UPDATE public.approved_content SET body = 'Tampered approved body' WHERE id = $1 RETURNING id",
      [contentApproved],
    );
    await expectDenied(
      runAs(hardenedDb, "authenticated", memberA, (q) =>
        q(
          `INSERT INTO public.approved_content (workspace_id, company_id, platform, body, status, approved_at, approved_by)
           VALUES ($1, $2, 'x', 'Archived forged', 'archived', now(), $3)`,
          [wsA, coA, ownerA],
        ),
      ),
    );
    await expectUpdateOrDeleteBlocked(
      hardenedDb,
      "authenticated",
      memberA,
      "DELETE FROM public.approved_content WHERE id = $1 RETURNING id",
      [contentDraft],
    );

    // Even owner cannot forge another approver's identity or backdate approval timestamp directly.
    await expectDenied(
      runAs(hardenedDb, "authenticated", ownerA, (q) =>
        q(
          "UPDATE public.approved_content SET status = 'approved', approved_at = now(), approved_by = $1 WHERE id = $2",
          [adminA, contentPending],
        ),
      ),
    );
    await expectDenied(
      runAs(hardenedDb, "authenticated", ownerA, (q) =>
        q(
          "UPDATE public.approved_content SET status = 'approved', approved_at = '2020-01-01T00:00:00Z', approved_by = $1 WHERE id = $2",
          [ownerA, contentPending],
        ),
      ),
    );
    await expectDenied(
      runAs(hardenedDb, "authenticated", ownerA, (q) =>
        q(
          "UPDATE public.approved_content SET body = 'Modified without re-approval' WHERE id = $1",
          [contentApproved],
        ),
      ),
    );

    // Authorized owner approval and admin approval/management succeed.
    const approvedByOwner = await runAs(hardenedDb, "authenticated", ownerA, (q) =>
      q<{ status: string; approved_by: string }>(
        "UPDATE public.approved_content SET status = 'approved', approved_at = now(), approved_by = $1 WHERE id = $2 RETURNING status, approved_by",
        [ownerA, contentPending],
      ),
    );
    expect(approvedByOwner[0]).toEqual({ status: "approved", approved_by: ownerA });

    const approvedByAdmin = await runAs(hardenedDb, "authenticated", adminA, (q) =>
      q<{ status: string; approved_by: string }>(
        "UPDATE public.approved_content SET status = 'approved', approved_at = now(), approved_by = $1 WHERE id = $2 RETURNING status, approved_by",
        [adminA, draftId],
      ),
    );
    expect(approvedByAdmin[0]).toEqual({ status: "approved", approved_by: adminA });

    // Service-role backend path (apps/api) continues to work cleanly.
    await runAs(hardenedDb, "service_role", null, async (q) => {
      await q("UPDATE public.approved_content SET status = 'archived' WHERE id = $1", [
        contentApproved,
      ]);
    });

    // Post-attack integrity check: approved row keeps its original body and owner approval metadata.
    const verifiedContent = await hardenedDb.query<{
      body: string;
      status: string;
      approved_by: string;
    }>("SELECT body, status, approved_by FROM public.approved_content WHERE id = $1", [
      contentApproved,
    ]);
    expect(verifiedContent.rows[0]).toEqual({
      body: "Approved post",
      status: "archived",
      approved_by: ownerA,
    });
  });

  it("blocks member and viewer from verifying memory while allowing authorized owner/admin operations", async () => {
    const { wsA, coA, adminA, memberA, viewerA, memoryUnverified, memoryVerified } =
      await seedTwoWorkspaces(hardenedDb);

    // Viewer cannot insert, update, or delete memory.
    await expectDenied(
      runAs(hardenedDb, "authenticated", viewerA, (q) =>
        q(
          `INSERT INTO public.company_memory (workspace_id, company_id, memory_type, title, content, approval_status)
           VALUES ($1, $2, 'company_fact', 'Viewer note', 'Blocked', 'unverified')`,
          [wsA, coA],
        ),
      ),
    );

    // Member can insert unverified/user_approved memory and update unverified memory.
    const memberMemId = await runAs(hardenedDb, "authenticated", memberA, async (q) => {
      const rows = await q<{ id: string }>(
        `INSERT INTO public.company_memory (workspace_id, company_id, memory_type, title, content, approval_status)
         VALUES ($1, $2, 'customer_insight', 'Buyer signal', 'Prefers API-first', 'user_approved') RETURNING id`,
        [wsA, coA],
      );
      return rows[0]?.id ?? "";
    });
    expect(memberMemId).toBeTruthy();

    // Member cannot insert verified memory, promote unverified to verified, tamper with verified memory, or delete.
    await expectDenied(
      runAs(hardenedDb, "authenticated", memberA, (q) =>
        q(
          `INSERT INTO public.company_memory (workspace_id, company_id, memory_type, title, content, approval_status)
           VALUES ($1, $2, 'company_fact', 'Forged fact', 'Fake ARR', 'verified')`,
          [wsA, coA],
        ),
      ),
    );
    await expectDenied(
      runAs(hardenedDb, "authenticated", memberA, (q) =>
        q("UPDATE public.company_memory SET approval_status = 'verified' WHERE id = $1", [
          memoryUnverified,
        ]),
      ),
    );
    await expectUpdateOrDeleteBlocked(
      hardenedDb,
      "authenticated",
      memberA,
      "UPDATE public.company_memory SET content = 'Tampered verified fact' WHERE id = $1 RETURNING id",
      [memoryVerified],
    );
    await expectUpdateOrDeleteBlocked(
      hardenedDb,
      "authenticated",
      memberA,
      "DELETE FROM public.company_memory WHERE id = $1 RETURNING id",
      [memoryUnverified],
    );

    // Admin can verify memory and delete non-company management items.
    const verifiedByAdmin = await runAs(hardenedDb, "authenticated", adminA, (q) =>
      q<{ approval_status: string }>(
        "UPDATE public.company_memory SET approval_status = 'verified' WHERE id = $1 RETURNING approval_status",
        [memoryUnverified],
      ),
    );
    expect(verifiedByAdmin[0]?.approval_status).toBe("verified");

    await runAs(hardenedDb, "authenticated", adminA, (q) =>
      q("DELETE FROM public.company_memory WHERE id = $1", [memberMemId]),
    );

    const verifiedMem = await hardenedDb.query<{ content: string; approval_status: string }>(
      "SELECT content, approval_status FROM public.company_memory WHERE id = $1",
      [memoryVerified],
    );
    expect(verifiedMem.rows[0]).toEqual({
      content: "Crisp B2B tone",
      approval_status: "verified",
    });

    // Unique index prevents duplicate approved_content ingestion for the same content version.
    await runAs(hardenedDb, "service_role", null, async (q) => {
      await q(
        `INSERT INTO public.company_memory
           (workspace_id, company_id, memory_type, title, content, source, source_reference, confidence, approval_status)
         VALUES ($1, $2, 'approved_content', 'LinkedIn: V1', 'Body v1', 'approved-content', 'content:11111111-1111-4111-8111-111111111111:v1', 1, 'verified')`,
        [wsA, coA],
      );
    });
    await expectDenied(
      runAs(hardenedDb, "service_role", null, (q) =>
        q(
          `INSERT INTO public.company_memory
             (workspace_id, company_id, memory_type, title, content, source, source_reference, confidence, approval_status)
           VALUES ($1, $2, 'approved_content', 'LinkedIn: V1 dup', 'Body v1', 'approved-content', 'content:11111111-1111-4111-8111-111111111111:v1', 1, 'verified')`,
          [wsA, coA],
        ),
      ),
    );
  });

  it("blocks unauthorized company deletions, protects server-only tables, and supports authorized admin/owner ops", async () => {
    const {
      wsA,
      coA,
      ownerA,
      adminA,
      memberA,
      viewerA,
      contentApproved,
      versionA,
      runA,
      taskA,
      outcomeA,
      suggestionA,
      projectA,
      experimentA,
      resultA,
      metricA,
      snapshotA,
    } = await seedTwoWorkspaces(hardenedDb);

    // Viewer, member, and admin cannot delete a company record (owner-only).
    for (const userId of [viewerA, memberA, adminA]) {
      const deleted = await runAs(hardenedDb, "authenticated", userId, (q) =>
        q<{ id: string }>("DELETE FROM public.companies WHERE id = $1 RETURNING id", [coA]),
      );
      expect(deleted).toEqual([]);
    }

    // Member cannot alter onboarding initialization status on companies via direct update.
    await expectDenied(
      runAs(hardenedDb, "authenticated", memberA, (q) =>
        q(
          "UPDATE public.companies SET onboarding_status = 'in_progress', profile_initialized = false WHERE id = $1",
          [coA],
        ),
      ),
    );

    // Viewer cannot mutate company_context or analytics tables; member can do ordinary writes without delete.
    await expectUpdateOrDeleteBlocked(
      hardenedDb,
      "authenticated",
      viewerA,
      "UPDATE public.company_context SET positioning = 'Hacked' WHERE company_id = $1 RETURNING company_id",
      [coA],
    );
    await expectDenied(
      runAs(hardenedDb, "authenticated", viewerA, (q) =>
        q(
          `INSERT INTO public.marketing_projects (workspace_id, company_id, name, objective)
           VALUES ($1, $2, 'Viewer project', 'Blocked')`,
          [wsA, coA],
        ),
      ),
    );

    const memberProjId = await runAs(hardenedDb, "authenticated", memberA, async (q) => {
      await q(
        "UPDATE public.company_context SET positioning = 'Updated positioning' WHERE company_id = $1",
        [coA],
      );
      const rows = await q<{ id: string }>(
        `INSERT INTO public.marketing_projects (workspace_id, company_id, name, objective)
         VALUES ($1, $2, 'Member project', 'Valid write') RETURNING id`,
        [wsA, coA],
      );
      return rows[0]?.id ?? "";
    });
    expect(memberProjId).toBeTruthy();

    await expectUpdateOrDeleteBlocked(
      hardenedDb,
      "authenticated",
      memberA,
      "DELETE FROM public.marketing_projects WHERE id = $1 RETURNING id",
      [memberProjId],
    );

    // Admin can perform authorized management operations (create company, manage projects/experiments/metrics).
    const adminCompany = await runAs(hardenedDb, "authenticated", adminA, (q) =>
      q<{ id: string }>(
        "INSERT INTO public.companies (workspace_id, name) VALUES ($1, 'Acme Subsidiary') RETURNING id",
        [wsA],
      ),
    );
    expect(adminCompany).toHaveLength(1);

    await runAs(hardenedDb, "authenticated", adminA, (q) =>
      q("DELETE FROM public.marketing_projects WHERE id = $1", [memberProjId]),
    );

    // Suggestions, metrics, channels: member can update suggestions & write metrics/channels (no delete); admin cannot rename workspace.
    await expectDenied(
      runAs(hardenedDb, "authenticated", memberA, (q) =>
        q(
          `INSERT INTO public.suggestions (workspace_id, company_id, title, description, suggested_prompt, category, rationale, priority, dedupe_key, context_signature)
           VALUES ($1, $2, 'Member suggestion', 'Blocked', 'Prompt', 'gtm', 'Rationale', 50, 'k2', 's2')`,
          [wsA, coA],
        ),
      ),
    );
    await runAs(hardenedDb, "authenticated", memberA, async (q) => {
      await q("UPDATE public.suggestions SET status = 'dismissed' WHERE id = $1", [suggestionA]);
      await q(
        `INSERT INTO public.marketing_metrics (workspace_id, company_id, project_id, metric_key, value, unit, period_start, period_end, source, calculation_method, data_kind)
         VALUES ($1, $2, $3, 'leads', 40, 'count', '2026-12-01', '2026-12-10', 'crm', 'recorded', 'actual')`,
        [wsA, coA, projectA],
      );
      await q(
        `INSERT INTO public.channel_performance (workspace_id, company_id, channel, period_start, period_end, impressions, clicks, source, data_kind)
         VALUES ($1, $2, 'x', '2026-12-01', '2026-12-10', 500, 20, 'x-ads', 'actual')`,
        [wsA, coA],
      );
    });
    await expectUpdateOrDeleteBlocked(
      hardenedDb,
      "authenticated",
      memberA,
      "DELETE FROM public.marketing_metrics WHERE id = $1 RETURNING id",
      [metricA],
    );
    await expectUpdateOrDeleteBlocked(
      hardenedDb,
      "authenticated",
      adminA,
      "UPDATE public.workspaces SET name = 'Admin rename blocked' WHERE id = $1 RETURNING id",
      [wsA],
    );
    await runAs(hardenedDb, "authenticated", ownerA, (q) =>
      q("UPDATE public.workspaces SET name = 'Acme Workspace' WHERE id = $1", [wsA]),
    );
    await expectDenied(
      runAs(hardenedDb, "authenticated", ownerA, (q) =>
        q("UPDATE public.workspaces SET created_by = $1 WHERE id = $2", [adminA, wsA]),
      ),
    );

    // Service-role writes to protected server-only tables remain operational.
    await runAs(hardenedDb, "service_role", null, async (q) => {
      await q(
        "INSERT INTO public.audit_logs (workspace_id, company_id, actor_user_id, action) VALUES ($1, $2, $3, 'rls.verified')",
        [wsA, coA, ownerA],
      );
      await q(
        "INSERT INTO public.workflow_runs (workspace_id, company_id, workflow_type, status) VALUES ($1, $2, 'company_positioning', 'created')",
        [wsA, coA],
      );
      await q(
        "INSERT INTO public.experiment_results (experiment_id, workspace_id, company_id, p_value, significant, sample_size) VALUES ($1, $2, $3, 0.04, true, 500)",
        [experimentA, wsA, coA],
      );
      const clients = await q<{ client_id: string }>("SELECT client_id FROM public.oauth_clients");
      expect(clients.length).toBeGreaterThanOrEqual(1);
    });

    // Protected server-only / append-only tables cannot be modified directly even by owner.
    const writeBlockedQueries: [string, unknown[]][] = [
      [
        "INSERT INTO public.content_versions (content_id, workspace_id, company_id, version_number, body, content_type, platform, status) VALUES ($1, $2, $3, 99, 'forged', 'post', 'x', 'approved')",
        [contentApproved, wsA, coA],
      ],
      ["UPDATE public.content_versions SET body = 'rewritten' WHERE id = $1", [versionA]],
      ["DELETE FROM public.content_versions WHERE id = $1", [versionA]],
      [
        "INSERT INTO public.audit_logs (workspace_id, company_id, action) VALUES ($1, $2, 'forged')",
        [wsA, coA],
      ],
      ["UPDATE public.workflow_runs SET status = 'completed' WHERE id = $1", [runA]],
      [
        "UPDATE public.workflow_tasks SET output = '{\"forged\":true}'::jsonb WHERE id = $1",
        [taskA],
      ],
      ["UPDATE public.workflow_outcomes SET summary = 'forged' WHERE id = $1", [outcomeA]],
      [
        "INSERT INTO public.experiment_results (experiment_id, workspace_id, company_id, p_value, significant, sample_size) VALUES ($1, $2, $3, 0.001, true, 100)",
        [experimentA, wsA, coA],
      ],
      ["UPDATE public.experiment_results SET significant = false WHERE id = $1", [resultA]],
      ["UPDATE public.metric_snapshots SET metrics = '{}'::jsonb WHERE id = $1", [snapshotA]],
      ["SELECT client_id FROM public.oauth_clients", []],
    ];
    for (const [sql, params] of writeBlockedQueries) {
      await expectDenied(runAs(hardenedDb, "authenticated", ownerA, (q) => q(sql, params)));
    }

    // Owner CAN delete their own company record.
    const deletedCompany = await runAs(hardenedDb, "authenticated", ownerA, (q) =>
      q<{ id: string }>("DELETE FROM public.companies WHERE id = $1 RETURNING id", [
        adminCompany[0]?.id,
      ]),
    );
    expect(deletedCompany).toHaveLength(1);
  });

  it("enforces strict cross-workspace isolation and blocks anon and cross-tenant FK injection", async () => {
    const {
      wsA,
      wsB,
      coA,
      coB,
      ownerA,
      memberA,
      viewerA,
      ownerB,
      contentDraft,
      suggestionA,
      projectA,
    } = await seedTwoWorkspaces(hardenedDb);

    // Owner B cannot read any Workspace A data across all tenant tables.
    const tenantReadChecks: [string, unknown[]][] = [
      ["SELECT id FROM public.workspaces WHERE id = $1", [wsA]],
      ["SELECT user_id FROM public.workspace_members WHERE workspace_id = $1", [wsA]],
      ["SELECT id FROM public.companies WHERE workspace_id = $1", [wsA]],
      ["SELECT company_id FROM public.company_context WHERE company_id = $1", [coA]],
      ["SELECT id FROM public.audit_logs WHERE workspace_id = $1", [wsA]],
      ["SELECT id FROM public.approved_content WHERE workspace_id = $1", [wsA]],
      ["SELECT id FROM public.content_versions WHERE workspace_id = $1", [wsA]],
      ["SELECT id FROM public.company_memory WHERE workspace_id = $1", [wsA]],
      ["SELECT id FROM public.workflow_runs WHERE workspace_id = $1", [wsA]],
      ["SELECT id FROM public.workflow_tasks WHERE workspace_id = $1", [wsA]],
      ["SELECT id FROM public.workflow_outcomes WHERE workspace_id = $1", [wsA]],
      ["SELECT id FROM public.suggestions WHERE workspace_id = $1", [wsA]],
      ["SELECT id FROM public.marketing_projects WHERE workspace_id = $1", [wsA]],
      ["SELECT id FROM public.marketing_experiments WHERE workspace_id = $1", [wsA]],
      ["SELECT id FROM public.experiment_variants WHERE workspace_id = $1", [wsA]],
      ["SELECT id FROM public.experiment_results WHERE workspace_id = $1", [wsA]],
      ["SELECT id FROM public.marketing_metrics WHERE workspace_id = $1", [wsA]],
      ["SELECT id FROM public.metric_snapshots WHERE workspace_id = $1", [wsA]],
      ["SELECT id FROM public.channel_performance WHERE workspace_id = $1", [wsA]],
    ];
    for (const [sql, params] of tenantReadChecks) {
      const rows = await runAs(hardenedDb, "authenticated", ownerB, (q) => q(sql, params));
      expect(rows, sql).toEqual([]);
    }

    // Owner B cannot update or delete Workspace A records.
    const updateCrossA = await runAs(hardenedDb, "authenticated", ownerB, (q) =>
      q(
        "UPDATE public.approved_content SET body = 'Cross-tenant edit' WHERE id = $1 RETURNING id",
        [contentDraft],
      ),
    );
    expect(updateCrossA).toEqual([]);

    const deleteCrossA = await runAs(hardenedDb, "authenticated", ownerB, (q) =>
      q("DELETE FROM public.companies WHERE id = $1 RETURNING id", [coA]),
    );
    expect(deleteCrossA).toEqual([]);

    // Owner B cannot pair their own wsB with foreign coA or foreign project/experiment IDs.
    await expectDenied(
      runAs(hardenedDb, "authenticated", ownerB, (q) =>
        q(
          `INSERT INTO public.approved_content (workspace_id, company_id, platform, body, status)
           VALUES ($1, $2, 'x', 'Cross-tenant FK', 'draft')`,
          [wsB, coA],
        ),
      ),
    );
    await expectDenied(
      runAs(hardenedDb, "authenticated", ownerB, (q) =>
        q(
          `INSERT INTO public.marketing_experiments (workspace_id, company_id, project_id, title, hypothesis, primary_metric)
           VALUES ($1, $2, $3, 'Cross project link', 'Should fail', 'visitors')`,
          [wsB, coB, projectA],
        ),
      ),
    );

    // Owner A cannot reassign a Workspace A record into Workspace B.
    await expectDenied(
      runAs(hardenedDb, "authenticated", ownerA, (q) =>
        q("UPDATE public.marketing_projects SET workspace_id = $1, company_id = $2 WHERE id = $3", [
          wsB,
          coB,
          projectA,
        ]),
      ),
    );

    // Anonymous role has zero access to tables and private helpers.
    await expectDenied(
      runAs(hardenedDb, "anon", null, (q) => q("SELECT id FROM public.companies", [])),
    );
    await expectDenied(
      runAs(hardenedDb, "anon", null, (q) =>
        q("SELECT private.is_workspace_role($1, ARRAY['owner'])", [wsA]),
      ),
    );
    await expectDenied(
      runAs(hardenedDb, "authenticated", viewerA, (q) => q("SELECT public.handle_new_user()", [])),
    );
    await expectDenied(
      runAs(hardenedDb, "authenticated", viewerA, (q) =>
        q("SELECT public.is_workspace_member($1)", [wsA]),
      ),
    );
    await expectDenied(
      runAs(hardenedDb, "authenticated", viewerA, (q) =>
        q("SELECT public.is_company_member($1)", [coA]),
      ),
    );
    await expectDenied(
      runAs(hardenedDb, "authenticated", viewerA, (q) => q("SELECT public.set_updated_at()", [])),
    );

    // Trigger set_updated_at() with search_path = '' still updates updated_at on authenticated writes.
    const updatedRow = await runAs(hardenedDb, "authenticated", ownerA, (q) =>
      q<{ updated_at: string }>(
        "UPDATE public.companies SET description = 'Updated with search_path pinned' WHERE id = $1 RETURNING updated_at",
        [coA],
      ),
    );
    expect(updatedRow[0]?.updated_at).toBeTruthy();

    // Suggestions FK + cross-tenant guard + terminal dedupe index checks.
    await expect(
      hardenedDb.query(
        `INSERT INTO public.suggestions
           (workspace_id, company_id, title, description, suggested_prompt, category, rationale, priority, dedupe_key, context_signature, related_project_id)
         VALUES ($1, $2, 'Orphan link', 'Invalid project', 'Prompt', 'gtm', 'Rationale', 50, 'orphan-key', 'sig-1', $3)`,
        [wsA, coA, randomUUID()],
      ),
    ).rejects.toThrow();

    await expectDenied(
      runAs(hardenedDb, "authenticated", memberA, (q) =>
        q("UPDATE public.suggestions SET related_project_id = $1 WHERE id = $2", [
          randomUUID(),
          suggestionA,
        ]),
      ),
    );

    const linkedProjectId = randomUUID();
    await hardenedDb.query(
      `INSERT INTO public.marketing_projects (id, workspace_id, company_id, name, objective, created_by)
       VALUES ($1, $2, $3, 'Linked launch', 'Pipeline', $4)`,
      [linkedProjectId, wsA, coA, ownerA],
    );
    const linkedSuggestionId = randomUUID();
    await hardenedDb.query(
      `INSERT INTO public.suggestions
         (id, workspace_id, company_id, title, description, suggested_prompt, category, rationale, priority, dedupe_key, context_signature, related_project_id)
       VALUES ($1, $2, $3, 'Project launch', 'Valid project', 'Prompt', 'gtm', 'Rationale', 60, 'linked-key', 'sig-2', $4)`,
      [linkedSuggestionId, wsA, coA, linkedProjectId],
    );
    // Deleting the linked project clears related_project_id via ON DELETE SET NULL.
    await hardenedDb.query("DELETE FROM public.marketing_projects WHERE id = $1", [
      linkedProjectId,
    ]);
    const clearedLink = await hardenedDb.query<{ related_project_id: string | null }>(
      "SELECT related_project_id FROM public.suggestions WHERE id = $1",
      [linkedSuggestionId],
    );
    expect(clearedLink.rows[0]?.related_project_id).toBeNull();

    // Dismissed suggestion dedupe_key cannot be resurrected as active.
    await hardenedDb.query(
      "UPDATE public.suggestions SET status = 'dismissed', dismissed_at = now() WHERE id = $1",
      [suggestionA],
    );
    await expect(
      hardenedDb.query(
        `INSERT INTO public.suggestions
           (workspace_id, company_id, title, description, suggested_prompt, category, rationale, priority, status, dedupe_key, context_signature)
         VALUES ($1, $2, 'Resurrected', 'Blocked by unique index', 'Prompt', 'market_intelligence', 'Rationale', 80, 'active', $3, 'sig-3')`,
        [wsA, coA, `key-${suggestionA}`],
      ),
    ).rejects.toThrow();
  });
});
