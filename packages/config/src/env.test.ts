import { describe, expect, it } from "vitest";
import {
  assertNoForbiddenFrontendSecrets,
  parseApiEnv,
  parseDeployWebEnv,
  parseWebEnv,
} from "./env.js";

describe("@outpost/config env parsing", () => {
  const validProdEnv = {
    NODE_ENV: "production",
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: "anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
    SUPABASE_JWT_SECRET: "jwt-secret",
    AGENTS_SERVICE_URL: "http://outpost-agents:10000",
    AGENTS_INTERNAL_TOKEN: "internal-token",
    MCP_OAUTH_ISSUER: "https://api.outpost.example.com",
    API_PUBLIC_URL: "https://api.outpost.example.com",
    WEB_ORIGIN: "https://outpost.example.com",
  };

  it("parses development API environment with safe defaults", () => {
    const env = parseApiEnv({ NODE_ENV: "development" });
    expect(env.API_PORT).toBe(8787);
    expect(env.LOG_LEVEL).toBe("info");
    expect(env.AGENTS_SERVICE_URL).toBe("http://localhost:8001");
    expect(env.SUPABASE_SERVICE_ROLE_KEY).toBeUndefined();
  });

  it("honors platform PORT when API_PORT is unset", () => {
    expect(parseApiEnv({ PORT: "9999" }).API_PORT).toBe(9999);
    expect(parseApiEnv({ PORT: "9999", API_PORT: "8787" }).API_PORT).toBe(8787);
  });

  it("rejects production API environment missing required secrets", () => {
    expect(() =>
      parseApiEnv({
        NODE_ENV: "production",
        SUPABASE_URL: "https://example.supabase.co",
      }),
    ).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
  });

  it("accepts complete production API environment and normalizes Render hostport", () => {
    const env = parseApiEnv(validProdEnv);
    expect(env.NODE_ENV).toBe("production");
    expect(env.AGENTS_SERVICE_URL).toBe("http://outpost-agents:10000");

    const fromRenderHostport = parseApiEnv({
      ...validProdEnv,
      AGENTS_SERVICE_URL: "outpost-agents:10000",
    });
    expect(fromRenderHostport.AGENTS_SERVICE_URL).toBe("http://outpost-agents:10000");
  });

  it("rejects missing or localhost AGENTS_SERVICE_URL in production", () => {
    const withoutAgents = { ...validProdEnv } as Record<string, string | undefined>;
    delete withoutAgents.AGENTS_SERVICE_URL;
    expect(() => parseApiEnv(withoutAgents)).toThrow(/AGENTS_SERVICE_URL/);

    for (const badAgentsUrl of [
      "http://localhost:8001",
      "http://127.0.0.1:8001",
      "localhost:8001",
      "http://[::1]:8001",
    ]) {
      expect(() =>
        parseApiEnv({
          ...validProdEnv,
          AGENTS_SERVICE_URL: badAgentsUrl,
        }),
      ).toThrow(/AGENTS_SERVICE_URL/);
    }
  });

  it("requires non-loopback https MCP/OAuth URLs and matching issuer origin in production", () => {
    expect(() =>
      parseApiEnv({
        NODE_ENV: "production",
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_ANON_KEY: "anon-key",
        SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
        SUPABASE_JWT_SECRET: "jwt-secret",
        AGENTS_SERVICE_URL: "http://outpost-agents:10000",
        AGENTS_INTERNAL_TOKEN: "internal-token",
      }),
    ).toThrow(/https/);

    expect(() =>
      parseApiEnv({
        ...validProdEnv,
        MCP_OAUTH_ISSUER: "https://localhost:8787",
        API_PUBLIC_URL: "https://localhost:8787",
      }),
    ).toThrow(/localhost/);

    expect(() =>
      parseApiEnv({
        ...validProdEnv,
        MCP_OAUTH_ISSUER: "https://other.outpost.example.com",
      }),
    ).toThrow(/origin/);
  });

  it("rejects swapped or identical Supabase anon/service-role keys in production", () => {
    expect(() =>
      parseApiEnv({
        ...validProdEnv,
        SUPABASE_SERVICE_ROLE_KEY: "anon-key",
      }),
    ).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);

    expect(() =>
      parseApiEnv({
        ...validProdEnv,
        SUPABASE_ANON_KEY: "sb_secret_not_public",
      }),
    ).toThrow(/SUPABASE_ANON_KEY/);
  });

  it("parses public web environment without server-only keys and enforces strict deploy env", () => {
    const webEnv = parseWebEnv({ VITE_API_BASE_URL: "https://api.outpost.example.com" });
    expect(webEnv.VITE_API_BASE_URL).toBe("https://api.outpost.example.com");

    expect(() => {
      assertNoForbiddenFrontendSecrets({
        VITE_API_BASE_URL: "https://api.outpost.example.com",
        VITE_SUPABASE_ANON_KEY: "sb_secret_leaked",
      });
    }).toThrow(/service-role\/secret/);

    expect(() => {
      assertNoForbiddenFrontendSecrets({
        VITE_API_BASE_URL: "https://api.outpost.example.com",
        VITE_SUPABASE_SERVICE_ROLE_KEY: "leaked",
      });
    }).toThrow(/VITE_SUPABASE_SERVICE_ROLE_KEY/);

    expect(() =>
      parseDeployWebEnv({
        VITE_API_BASE_URL: "https://api.outpost.example.com",
        VITE_SUPABASE_URL: "https://staging.supabase.co",
        VITE_SUPABASE_ANON_KEY: "sb_secret_leaked",
      }),
    ).toThrow(/service-role\/secret/);

    expect(() => parseDeployWebEnv({})).toThrow(/VITE_API_BASE_URL/);
    expect(() =>
      parseDeployWebEnv({
        VITE_API_BASE_URL: "http://localhost:8787",
        VITE_SUPABASE_URL: "https://staging.supabase.co",
        VITE_SUPABASE_ANON_KEY: "sb_publishable_staging",
      }),
    ).toThrow(/https/);

    const deployEnv = parseDeployWebEnv({
      VITE_API_BASE_URL: "https://outpost-api-staging.onrender.com",
      VITE_SUPABASE_URL: "https://staging.supabase.co",
      VITE_SUPABASE_ANON_KEY: "sb_publishable_staging",
    });
    expect(deployEnv.VITE_API_BASE_URL).toBe("https://outpost-api-staging.onrender.com");
  });
});
