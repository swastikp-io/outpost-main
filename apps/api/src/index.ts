import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { parseApiEnv, type ApiEnv } from "@outpost/config";
import { AgentsClient } from "./agents/client.js";
import { createApp, type CreateAppOptions } from "./app.js";
import { ContentService } from "./content/service.js";
import { SupabaseContentRepository } from "./content/supabaseRepository.js";
import { createLogger, type StructuredLogger } from "./logger.js";
import { createMcpPrincipalRateLimiter } from "./mcp/http.js";
import { MemoryService } from "./memory/service.js";
import { SupabaseMemoryRepository } from "./memory/supabaseRepository.js";
import { FixedWindowRateLimiter } from "./oauth/rateLimit.js";
import { createOAuthRateLimiter } from "./oauth/routes.js";
import { SupabaseOAuthStore } from "./oauth/supabaseStore.js";
import { OAuthService } from "./oauth/service.js";
import { SupabaseAuthVerifier } from "./onboarding/auth.js";
import { SupabaseOnboardingStore } from "./onboarding/supabaseStore.js";
import { registerGracefulShutdown } from "./shutdown.js";
import { AnalyticsService } from "./analytics/service.js";
import { SupabaseAnalyticsRepository } from "./analytics/supabaseRepository.js";
import { SuggestionService } from "./suggestions/service.js";
import { SupabaseSuggestionRepository } from "./suggestions/supabaseRepository.js";
import { WorkflowOrchestrator } from "./workflows/orchestrator.js";
import { SupabaseWorkflowRepository } from "./workflows/supabaseRepository.js";

export interface ProductionWiringOptions {
  logger?: StructuredLogger | undefined;
  authClient?: SupabaseClient | undefined;
  serviceClient?: SupabaseClient | undefined;
  agentsClient?: AgentsClient | undefined;
  nowMs?: (() => number) | undefined;
  now?: (() => Date) | undefined;
  recoverOnStartup?: boolean | undefined;
}

export function createDeps(
  env: ApiEnv,
  options: ProductionWiringOptions = {},
): Omit<CreateAppOptions, "env"> {
  const logger = options.logger ?? createLogger(env.LOG_LEVEL);
  const nowMs = options.nowMs ?? Date.now;
  const globalRateLimiter = new FixedWindowRateLimiter({
    limit: 300,
    windowMs: 60_000,
    now: nowMs,
  });
  const oauthLimiter = options.nowMs
    ? new FixedWindowRateLimiter({ limit: 30, windowMs: 60_000, now: options.nowMs })
    : createOAuthRateLimiter();
  const mcpLimiter = options.nowMs
    ? new FixedWindowRateLimiter({ limit: 120, windowMs: 60_000, now: options.nowMs })
    : createMcpPrincipalRateLimiter();

  const hasSupabaseEnv = Boolean(
    env.SUPABASE_URL && env.SUPABASE_ANON_KEY && env.SUPABASE_SERVICE_ROLE_KEY,
  );
  if (!options.authClient && !options.serviceClient && !hasSupabaseEnv) {
    // Onboarding/content/OAuth/MCP routes answer 503 instead of faking success.
    return {
      logger,
      rateLimiter: globalRateLimiter,
      mcp: { limiter: mcpLimiter },
    };
  }
  const authClient =
    options.authClient ??
    createClient(env.SUPABASE_URL ?? "", env.SUPABASE_ANON_KEY ?? "", {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  const serviceClient =
    options.serviceClient ??
    createClient(env.SUPABASE_URL ?? "", env.SUPABASE_SERVICE_ROLE_KEY ?? "", {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  const auth = new SupabaseAuthVerifier(authClient);
  const onboarding = {
    auth,
    store: new SupabaseOnboardingStore(serviceClient),
  };
  const contentService = new ContentService(new SupabaseContentRepository(serviceClient));
  const memoryService = new MemoryService(new SupabaseMemoryRepository(serviceClient), {
    content: contentService,
    logEvent: (event, fields) => {
      if (event.endsWith("_failed")) logger.error(event, fields);
      else logger.info(event, fields);
    },
  });
  // Approved content is ingested into company memory (once per content version).
  contentService.setOnContentApproved(async (userId, item) => {
    try {
      await memoryService.ingestApprovedContent(userId, item);
    } catch (error) {
      // Ingestion failure is logged and recorded in audit_logs inside MemoryService
      // when tenant resolves; log here too so failures are always visible.
      logger.error("memory.approved_content_ingestion_hook_failed", {
        userId,
        contentId: item.id,
        currentVersion: item.currentVersion,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
  const oauthService = new OAuthService(new SupabaseOAuthStore(serviceClient), {
    issuer: env.MCP_OAUTH_ISSUER,
    ...(options.now ? { now: options.now } : {}),
  });
  const agentsClient =
    options.agentsClient ?? new AgentsClient(env.AGENTS_SERVICE_URL, env.AGENTS_INTERNAL_TOKEN);
  const readinessCheck = async (): Promise<Record<string, boolean>> => {
    const database = await serviceClient.from("workspaces").select("id", { head: true }).limit(1);
    const supabaseReachable = !database.error;
    let agentsReachable = false;
    try {
      // This authenticated call also proves the shared internal token works.
      await agentsClient.listSpecialists({ timeoutMs: 2_000 });
      agentsReachable = true;
    } catch (error) {
      logger.warn("readiness.agents_unavailable", {
        message: error instanceof Error ? error.message : String(error),
      });
    }
    if (!supabaseReachable) {
      logger.warn("readiness.supabase_unavailable", { message: database.error.message });
    }
    return { supabaseReachable, agentsReachable };
  };
  const workflowRepository = new SupabaseWorkflowRepository(serviceClient);
  const orchestrator = new WorkflowOrchestrator(
    workflowRepository,
    onboarding.store,
    agentsClient,
    {
      memory: memoryService,
      logEvent: (event, fields) => {
        logger.info(event, fields);
      },
    },
  );
  const suggestionService = new SuggestionService(
    new SupabaseSuggestionRepository(serviceClient),
    onboarding.store,
    memoryService,
    contentService,
    workflowRepository,
  );
  const analyticsService = new AnalyticsService(new SupabaseAnalyticsRepository(serviceClient));
  if (options.recoverOnStartup) {
    void orchestrator
      .recoverInterruptedRuns()
      .then((report) => {
        if (report.recoveredRunIds.length > 0) {
          logger.info("workflow.startup_recovery_completed", { ...report });
        }
      })
      .catch((error: unknown) => {
        logger.error("workflow.startup_recovery_failed", {
          message: error instanceof Error ? error.message : String(error),
        });
      });
  }
  return {
    logger,
    readinessCheck,
    rateLimiter: globalRateLimiter,
    onboarding,
    agents: { client: agentsClient, auth, onboarding: onboarding.store },
    workflows: { orchestrator, auth },
    suggestions: { service: suggestionService, auth },
    analytics: { service: analyticsService, auth },
    content: { auth, service: contentService },
    memory: { auth, service: memoryService },
    oauth: { auth, service: oauthService, limiter: oauthLimiter },
    mcp: {
      oauth: oauthService,
      content: contentService,
      onboarding: onboarding.store,
      memory: memoryService,
      workflows: orchestrator,
      suggestions: suggestionService,
      analytics: analyticsService,
      limiter: mcpLimiter,
      recordAudit: async (audit) => {
        const result = await serviceClient.from("audit_logs").insert({
          workspace_id: audit.workspaceId,
          company_id: audit.companyId,
          actor_user_id: audit.actorUserId,
          action: audit.action,
          metadata: audit.metadata,
        });
        if (result.error) throw result.error;
      },
    },
  };
}

export function createProductionApp(env: ApiEnv, options: ProductionWiringOptions = {}) {
  const logger = options.logger ?? createLogger(env.LOG_LEVEL);
  const deps = createDeps(env, { ...options, logger });
  return createApp({ env, logger, ...deps });
}

function isDirectEntrypoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(entry) === fileURLToPath(import.meta.url);
  }
}

if (isDirectEntrypoint()) {
  // Local development keeps server secrets in the repo-root .env (see
  // docs/onboarding.md §6). Load it without overriding variables already
  // present in the process environment (e.g. injected by Render).
  try {
    process.loadEnvFile(
      path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".env"),
    );
  } catch {
    // No local .env file — rely on the process environment alone.
  }
  const env = parseApiEnv(process.env);
  const logger = createLogger(env.LOG_LEVEL);
  const deps = createDeps(env, { logger, recoverOnStartup: true });
  const app = createApp({ env, logger, ...deps });

  const server = serve(
    {
      fetch: app.fetch,
      port: env.API_PORT,
    },
    (info) => {
      logger.info("server.started", {
        port: info.port,
        nodeEnv: env.NODE_ENV,
      });
    },
  );

  registerGracefulShutdown(server, logger, {
    onShutdown: () => deps.workflows?.orchestrator?.shutdown(),
  });
}
