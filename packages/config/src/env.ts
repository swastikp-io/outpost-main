import { z } from "zod";
import { optionalNonEmptyString, optionalUrl, type WebEnv } from "./webEnv.js";

export { parseWebEnv, WebEnvSchema, type WebEnv } from "./webEnv.js";

const NodeEnvSchema = z.enum(["development", "test", "production"]).default("development");
const LogLevelSchema = z.enum(["debug", "info", "warn", "error"]).default("info");

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"]);

interface UrlParts {
  protocol: string;
  hostname: string;
  origin: string;
  pathname: string;
}

function extractUrlParts(rawUrl: string): UrlParts | null {
  const match = /^(https?):\/\/([^/?#]+)(\/[^?#]*)?(?:\?[^#]*)?(?:#.*)?$/i.exec(rawUrl.trim());
  if (!match) return null;
  const protocol = `${(match[1] ?? "").toLowerCase()}:`;
  const authority = match[2] ?? "";
  if (authority.includes("@")) return null;
  const hostLower = authority.toLowerCase();
  const hostname = hostLower.startsWith("[")
    ? hostLower.slice(0, hostLower.indexOf("]") + 1) || hostLower
    : (hostLower.split(":")[0] ?? hostLower);
  const origin = `${protocol}//${hostLower}`;
  const pathname = match[3] && match[3] !== "" ? match[3] : "/";
  return { protocol, hostname, origin, pathname };
}

export function isLoopbackOrLocalUrl(rawUrl: string): boolean {
  const parts = extractUrlParts(rawUrl);
  if (!parts) return true;
  return LOOPBACK_HOSTS.has(parts.hostname) || parts.hostname.endsWith(".localhost");
}

const normalizeAgentsServiceUrl = (value: unknown): unknown => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  // Render private-service `fromService.property: hostport` provides `host:port` without a scheme.
  if (!trimmed.includes("://") && /^[a-zA-Z0-9.-]+:\d{1,5}$/.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return trimmed;
};

const optionalAgentsServiceUrl = z.preprocess(normalizeAgentsServiceUrl, z.url().optional());

const ApiEnvObjectSchema = z
  .object({
    NODE_ENV: NodeEnvSchema,
    LOG_LEVEL: LogLevelSchema,
    API_PORT: z.coerce.number().int().min(1).max(65535).default(8787),
    API_PUBLIC_URL: z.url().default("http://localhost:8787"),
    WEB_ORIGIN: z.url().default("http://localhost:5173"),
    MCP_OAUTH_ISSUER: z.url().default("http://localhost:8787"),
    AGENTS_SERVICE_URL: optionalAgentsServiceUrl,
    AGENTS_INTERNAL_TOKEN: optionalNonEmptyString,
    SUPABASE_URL: optionalUrl,
    SUPABASE_ANON_KEY: optionalNonEmptyString,
    SUPABASE_SERVICE_ROLE_KEY: optionalNonEmptyString,
    SUPABASE_JWT_SECRET: optionalNonEmptyString,
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== "production") {
      return;
    }

    const requiredInProd: (keyof typeof env)[] = [
      "SUPABASE_URL",
      "SUPABASE_ANON_KEY",
      "SUPABASE_SERVICE_ROLE_KEY",
      "SUPABASE_JWT_SECRET",
      "AGENTS_SERVICE_URL",
      "AGENTS_INTERNAL_TOKEN",
    ];

    for (const key of requiredInProd) {
      if (!env[key]) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${key} is required when NODE_ENV=production`,
        });
      }
    }

    if (
      env.SUPABASE_ANON_KEY &&
      env.SUPABASE_SERVICE_ROLE_KEY &&
      env.SUPABASE_ANON_KEY === env.SUPABASE_SERVICE_ROLE_KEY
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["SUPABASE_SERVICE_ROLE_KEY"],
        message: "SUPABASE_SERVICE_ROLE_KEY must not match SUPABASE_ANON_KEY",
      });
    }

    if (env.SUPABASE_ANON_KEY?.startsWith("sb_secret_")) {
      ctx.addIssue({
        code: "custom",
        path: ["SUPABASE_ANON_KEY"],
        message: "SUPABASE_ANON_KEY must not hold a secret (sb_secret_) key",
      });
    }

    if (env.SUPABASE_SERVICE_ROLE_KEY?.startsWith("sb_publishable_")) {
      ctx.addIssue({
        code: "custom",
        path: ["SUPABASE_SERVICE_ROLE_KEY"],
        message: "SUPABASE_SERVICE_ROLE_KEY must not hold a publishable key",
      });
    }

    if (env.AGENTS_SERVICE_URL) {
      const parsedAgentsUrl = extractUrlParts(env.AGENTS_SERVICE_URL);
      if (!parsedAgentsUrl) {
        ctx.addIssue({
          code: "custom",
          path: ["AGENTS_SERVICE_URL"],
          message: "AGENTS_SERVICE_URL must use http or https when NODE_ENV=production",
        });
      } else if (isLoopbackOrLocalUrl(env.AGENTS_SERVICE_URL)) {
        ctx.addIssue({
          code: "custom",
          path: ["AGENTS_SERVICE_URL"],
          message: "AGENTS_SERVICE_URL must not point to localhost or loopback in production",
        });
      }
    }

    if (env.SUPABASE_URL && isLoopbackOrLocalUrl(env.SUPABASE_URL)) {
      ctx.addIssue({
        code: "custom",
        path: ["SUPABASE_URL"],
        message: "SUPABASE_URL must not point to localhost or loopback when NODE_ENV=production",
      });
    }

    // MCP/OAuth endpoints and the web origin must be HTTPS non-loopback in production:
    // redirect URIs, authorization codes, and bearer tokens travel over them.
    for (const key of ["MCP_OAUTH_ISSUER", "API_PUBLIC_URL", "WEB_ORIGIN"] as const) {
      if (!env[key].toLowerCase().startsWith("https://")) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${key} must use https when NODE_ENV=production`,
        });
      } else if (isLoopbackOrLocalUrl(env[key])) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${key} must not point to localhost or loopback when NODE_ENV=production`,
        });
      }
    }

    const issuerParts = extractUrlParts(env.MCP_OAUTH_ISSUER);
    const apiPublicParts = extractUrlParts(env.API_PUBLIC_URL);
    if (issuerParts && apiPublicParts) {
      if (issuerParts.origin !== apiPublicParts.origin) {
        ctx.addIssue({
          code: "custom",
          path: ["MCP_OAUTH_ISSUER"],
          message: "MCP_OAUTH_ISSUER origin must match API_PUBLIC_URL origin in production",
        });
      }
      if (issuerParts.pathname !== "/") {
        ctx.addIssue({
          code: "custom",
          path: ["MCP_OAUTH_ISSUER"],
          message: "MCP_OAUTH_ISSUER must be an origin without a path in production",
        });
      }
    }
  })
  .transform((env) => ({
    ...env,
    AGENTS_SERVICE_URL: env.AGENTS_SERVICE_URL ?? "http://localhost:8001",
  }));

/**
 * Platform `PORT` (Render/Heroku-style) wins over `API_PORT` when
 * `API_PORT` is unset; local development keeps the 8787 default.
 */
export const ApiEnvSchema = z.preprocess((raw) => {
  if (
    typeof raw === "object" &&
    raw !== null &&
    !("API_PORT" in raw && (raw as { API_PORT?: unknown }).API_PORT !== undefined) &&
    typeof (raw as { PORT?: unknown }).PORT === "string"
  ) {
    return { ...(raw as Record<string, unknown>), API_PORT: (raw as { PORT: string }).PORT };
  }
  return raw;
}, ApiEnvObjectSchema);

export type ApiEnv = z.infer<typeof ApiEnvObjectSchema>;

export function parseApiEnv(rawEnv: Record<string, string | undefined>): ApiEnv {
  return ApiEnvSchema.parse(rawEnv);
}

const FORBIDDEN_FRONTEND_ENV_KEYS = [
  "VITE_SUPABASE_SERVICE_ROLE_KEY",
  "VITE_SERVICE_ROLE_KEY",
  "VITE_SUPABASE_JWT_SECRET",
  "VITE_AGENTS_INTERNAL_TOKEN",
] as const;

export function assertNoForbiddenFrontendSecrets(rawEnv: Record<string, string | undefined>): void {
  for (const forbidden of FORBIDDEN_FRONTEND_ENV_KEYS) {
    const val = rawEnv[forbidden];
    if (typeof val === "string" && val.trim() !== "") {
      throw new Error(`${forbidden} is a server-only secret and must never be exposed to apps/web`);
    }
  }
  const anonKey = rawEnv.VITE_SUPABASE_ANON_KEY?.trim() ?? "";
  if (anonKey.startsWith("sb_secret_") || anonKey.toLowerCase().includes("service_role")) {
    throw new Error(
      "VITE_SUPABASE_ANON_KEY appears to hold a service-role/secret key; only the public anon/publishable key may be bundled",
    );
  }
  if (
    typeof rawEnv.SUPABASE_SERVICE_ROLE_KEY === "string" &&
    rawEnv.SUPABASE_SERVICE_ROLE_KEY.trim() !== "" &&
    anonKey !== "" &&
    anonKey === rawEnv.SUPABASE_SERVICE_ROLE_KEY.trim()
  ) {
    throw new Error("VITE_SUPABASE_ANON_KEY must not equal SUPABASE_SERVICE_ROLE_KEY");
  }
}

export const DeployWebEnvSchema = z
  .object({
    VITE_API_BASE_URL: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      z.url({ error: "VITE_API_BASE_URL must be a valid HTTPS URL for deployed web builds" }),
    ),
    VITE_SUPABASE_URL: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      z.url({ error: "VITE_SUPABASE_URL must be a valid HTTPS URL for deployed web builds" }),
    ),
    VITE_SUPABASE_ANON_KEY: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      z.string().min(1, "VITE_SUPABASE_ANON_KEY is required for deployed web builds"),
    ),
  })
  .superRefine((env, ctx) => {
    for (const key of ["VITE_API_BASE_URL", "VITE_SUPABASE_URL"] as const) {
      if (!env[key].toLowerCase().startsWith("https://")) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${key} must use https for deployed web builds`,
        });
      } else if (isLoopbackOrLocalUrl(env[key])) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${key} must not point to localhost or loopback for deployed web builds`,
        });
      }
    }
  });

export function parseDeployWebEnv(rawEnv: Record<string, string | undefined>): Required<WebEnv> {
  assertNoForbiddenFrontendSecrets(rawEnv);
  return DeployWebEnvSchema.parse(rawEnv);
}
