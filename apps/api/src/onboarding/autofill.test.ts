import { parseApiEnv } from "@outpost/config";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import type { AuthVerifier, AuthenticatedUser } from "./auth.js";
import { fetchWebsiteMetadata, parseWebsiteMetadata } from "./autofill.js";
import { OnboardingDomainError } from "./errors.js";
import { FakeOnboardingStore } from "../testing/fakes.js";

const EMPTY = {
  suggestedName: null,
  suggestedDescription: null,
  suggestedLinkedinUrl: null,
  suggestedXUrl: null,
};

function htmlResponse(html: string, init: { status?: number; location?: string } = {}): Response {
  const headers: Record<string, string> = { "content-type": "text/html; charset=utf-8" };
  if (init.location) headers.location = init.location;
  return new Response(html, { status: init.status ?? 200, headers });
}

describe("parseWebsiteMetadata", () => {
  it("extracts og tags regardless of attribute order and decodes entities", () => {
    const html = `<html><head>
      <meta content="Acme &amp; Co" property="og:site_name">
      <meta name="description" content="Widgets for teams.">
      <title>Ignored Title</title>
    </head><body>
      <a href="https://www.linkedin.com/company/acme-inc/?originalSubdomain=xx">LinkedIn</a>
      <a href="https://x.com/intent/tweet?text=hi">Share</a>
      <a href="https://x.com/acme">X</a>
    </body></html>`;
    expect(parseWebsiteMetadata(html, "https://acme.com/")).toEqual({
      suggestedName: "Acme & Co",
      suggestedDescription: "Widgets for teams.",
      suggestedLinkedinUrl: "https://www.linkedin.com/company/acme-inc",
      suggestedXUrl: "https://x.com/acme",
    });
  });

  it("falls back to <title> with tagline stripped and og:description", () => {
    const html = `<html><head>
      <title>Acme — Widgets for Teams</title>
      <meta property="og:description" content="OG description wins when no meta description.">
    </head></html>`;
    const result = parseWebsiteMetadata(html, "https://acme.com/");
    expect(result.suggestedName).toBe("Acme");
    expect(result.suggestedDescription).toBe("OG description wins when no meta description.");
  });

  it("prefers meta description over og:description and normalizes twitter.com", () => {
    const html = `<html><head>
      <meta name="description" content="Real description.">
      <meta property="og:description" content="OG fallback.">
    </head><body><a href="https://twitter.com/acmehq">X</a></body></html>`;
    const result = parseWebsiteMetadata(html, "https://acme.com/");
    expect(result.suggestedDescription).toBe("Real description.");
    expect(result.suggestedXUrl).toBe("https://x.com/acmehq");
  });

  it("skips reserved X paths when looking for a profile handle", () => {
    const html = `<body>
      <a href="https://x.com/share?url=x">share</a>
      <a href="https://x.com/acme/status/123">post</a>
      <a href="https://x.com/realacme">profile</a>
    </body>`;
    expect(parseWebsiteMetadata(html, "https://acme.com/").suggestedXUrl).toBe(
      "https://x.com/realacme",
    );
  });
});

describe("fetchWebsiteMetadata SSRF guards", () => {
  it("blocks hosts resolving to private addresses without fetching", async () => {
    const fetchFn = vi.fn(async () => htmlResponse("<title>x</title>"));
    const result = await fetchWebsiteMetadata("https://internal.example.com/", {
      fetchFn,
      lookupFn: async () => [{ address: "127.0.0.1" }],
    });
    expect(result).toEqual(EMPTY);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("blocks literal private IPs and localhost without DNS or fetch", async () => {
    const fetchFn = vi.fn(async () => htmlResponse("<title>x</title>"));
    const lookupFn = vi.fn(async () => [{ address: "93.184.216.34" }]);
    expect(await fetchWebsiteMetadata("https://10.0.0.5/admin", { fetchFn, lookupFn })).toEqual(
      EMPTY,
    );
    expect(await fetchWebsiteMetadata("http://localhost:8787/", { fetchFn, lookupFn })).toEqual(
      EMPTY,
    );
    expect(fetchFn).not.toHaveBeenCalled();
    expect(lookupFn).not.toHaveBeenCalled();
  });

  it("follows up to 3 public redirects, then parses the final page", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(
        htmlResponse("", { status: 302, location: "https://93.184.216.34/landing" }),
      )
      .mockResolvedValueOnce(htmlResponse("<title>Final Site</title>"));
    const result = await fetchWebsiteMetadata("https://93.184.216.34/", { fetchFn });
    expect(result.suggestedName).toBe("Final Site");
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("blocks a redirect into a private address", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(htmlResponse("", { status: 302, location: "http://127.0.0.1/admin" }));
    const result = await fetchWebsiteMetadata("https://93.184.216.34/", { fetchFn });
    expect(result).toEqual(EMPTY);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("returns all-null suggestions on fetch failure, non-HTML, and oversized bodies", async () => {
    const throwing = vi.fn(async () => {
      throw new Error("network down");
    });
    expect(await fetchWebsiteMetadata("https://93.184.216.34/", { fetchFn: throwing })).toEqual(
      EMPTY,
    );

    const plainText = vi.fn(
      async () => new Response("hello", { headers: { "content-type": "text/plain" } }),
    );
    expect(await fetchWebsiteMetadata("https://93.184.216.34/", { fetchFn: plainText })).toEqual(
      EMPTY,
    );

    const oversized = vi.fn(async () => htmlResponse(`<title>${"x".repeat(4096)}</title>`));
    expect(
      await fetchWebsiteMetadata("https://93.184.216.34/", {
        fetchFn: oversized,
        lookupFn: async () => [{ address: "93.184.216.34" }],
        maxBytes: 64,
      }),
    ).toEqual(EMPTY);
  });
});

class FakeAuth implements AuthVerifier {
  verifyAccessToken(token: string): Promise<AuthenticatedUser> {
    if (token !== "token-a") {
      return Promise.reject(
        new OnboardingDomainError("UNAUTHORIZED", "Invalid or expired access token."),
      );
    }
    return Promise.resolve({
      userId: "00000000-0000-4000-8000-000000000101",
      email: "a@example.com",
    });
  }
}

describe("POST /api/v1/onboarding/autofill-website", () => {
  function makeAutofillApp() {
    const autofill = vi.fn(async () => ({
      suggestedName: "Acme Inc",
      suggestedDescription: "Widgets for teams.",
      suggestedLinkedinUrl: "https://www.linkedin.com/company/acme",
      suggestedXUrl: null,
    }));
    const app = createApp({
      env: parseApiEnv({ NODE_ENV: "test", LOG_LEVEL: "error" }),
      onboarding: { store: new FakeOnboardingStore(), auth: new FakeAuth(), autofill },
    });
    return { app, autofill };
  }

  it("requires a bearer token", async () => {
    const { app, autofill } = makeAutofillApp();
    const res = await app.request("/api/v1/onboarding/autofill-website", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ websiteUrl: "acme.com" }),
    });
    expect(res.status).toBe(401);
    expect(autofill).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON and invalid URLs with 400", async () => {
    const { app } = makeAutofillApp();
    const notJson = await app.request("/api/v1/onboarding/autofill-website", {
      method: "POST",
      headers: { authorization: "Bearer token-a", "content-type": "application/json" },
      body: "{nope",
    });
    expect(notJson.status).toBe(400);

    const badUrl = await app.request("/api/v1/onboarding/autofill-website", {
      method: "POST",
      headers: { authorization: "Bearer token-a", "content-type": "application/json" },
      body: JSON.stringify({ websiteUrl: "not a url" }),
    });
    expect(badUrl.status).toBe(400);
    const body = (await badUrl.json()) as { error: { code: string } };
    expect(body.error.code).toBe("VALIDATION_FAILED");
  });

  it("returns extracted suggestions for a valid authenticated request", async () => {
    const { app, autofill } = makeAutofillApp();
    const res = await app.request("/api/v1/onboarding/autofill-website", {
      method: "POST",
      headers: { authorization: "Bearer token-a", "content-type": "application/json" },
      body: JSON.stringify({ websiteUrl: "acme.com" }),
    });
    expect(res.status).toBe(200);
    expect(autofill).toHaveBeenCalledWith("https://acme.com/");
    await expect(res.json()).resolves.toEqual({
      suggestedName: "Acme Inc",
      suggestedDescription: "Widgets for teams.",
      suggestedLinkedinUrl: "https://www.linkedin.com/company/acme",
      suggestedXUrl: null,
    });
  });
});
