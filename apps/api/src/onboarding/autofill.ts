import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { WebsiteAutofillResult } from "@outpost/shared";

/**
 * Deterministic website-metadata extraction for onboarding autofill.
 *
 * Fetches a public page and extracts site name / description / social profile
 * links with regex parsing only — no headless browser and no LLM. Every
 * failure mode (unreachable host, non-HTML body, oversized body, unsafe
 * target) resolves to all-null suggestions so onboarding never hard-fails
 * because a site blocked scraping.
 */

const EMPTY_RESULT: WebsiteAutofillResult = {
  suggestedName: null,
  suggestedDescription: null,
  suggestedLinkedinUrl: null,
  suggestedXUrl: null,
};

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;
const MAX_NAME_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 2000;
const MAX_URL_LENGTH = 500;

export interface AutofillDeps {
  fetchFn?: ((input: string, init?: RequestInit) => Promise<Response>) | undefined;
  lookupFn?: ((hostname: string) => Promise<{ address: string }[]>) | undefined;
  timeoutMs?: number | undefined;
  maxBytes?: number | undefined;
}

async function defaultLookup(hostname: string): Promise<{ address: string }[]> {
  return lookup(hostname, { all: true });
}

function ipv4Blocked(ip: string): boolean {
  const parts = ip.split(".").map((part) => Number(part));
  if (
    parts.length !== 4 ||
    parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return true;
  }
  const [a = 0, b = 0, c = 0] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT shared space
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a >= 224) return true; // multicast + reserved
  return false;
}

function ipv6Blocked(ip: string): boolean {
  const host = ip.toLowerCase().split("%")[0] ?? "";
  if (host === "::1" || host === "::") return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host);
  if (mapped?.[1]) return ipv4Blocked(mapped[1]);
  const firstHextet = host.startsWith("::") ? 0 : Number.parseInt(host.split(":")[0] ?? "0", 16);
  if (Number.isNaN(firstHextet)) return true;
  if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
  if ((firstHextet & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (host.startsWith("2001:db8:") || host.startsWith("2001:0db8:")) return true;
  return false;
}

function addressBlocked(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return ipv4Blocked(ip);
  if (version === 6) return ipv6Blocked(ip);
  return true;
}

/** True only when every resolved address for the host is public. */
async function isPublicHost(
  hostname: string,
  lookupFn: NonNullable<AutofillDeps["lookupFn"]>,
): Promise<boolean> {
  const host = hostname.toLowerCase();
  if (
    host === "" ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local")
  ) {
    return false;
  }
  if (isIP(host) !== 0) {
    return !addressBlocked(host);
  }
  let addresses: { address: string }[];
  try {
    addresses = await lookupFn(host);
  } catch {
    return false;
  }
  return addresses.length > 0 && addresses.every((entry) => !addressBlocked(entry.address));
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith("#x")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function cleanText(raw: string, maxLength: number): string | null {
  const cleaned = decodeEntities(raw)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength)
    .trim();
  return cleaned === "" ? null : cleaned;
}

function cleanSuggestedName(raw: string | null): string | null {
  if (raw === null) return null;
  const withoutTagline = decodeEntities(raw)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(/\s+(?:\||—|–|-)\s+/)[0];
  if (withoutTagline === undefined) return null;
  const cleaned = withoutTagline.trim().slice(0, MAX_NAME_LENGTH).trim();
  return cleaned === "" ? null : cleaned;
}

function metaContent(html: string, wanted: ReadonlySet<string>): string | null {
  for (const tagMatch of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = new Map<string, string>();
    for (const attrMatch of (tagMatch[0] ?? "").matchAll(
      /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("[^"]*"|'[^']*')/g,
    )) {
      const name = (attrMatch[1] ?? "").toLowerCase();
      const rawValue = attrMatch[2] ?? "";
      attrs.set(name, rawValue.slice(1, -1));
    }
    const key = (attrs.get("property") ?? attrs.get("name") ?? "").toLowerCase();
    const content = attrs.get("content");
    if (key !== "" && wanted.has(key) && content !== undefined && content.trim() !== "") {
      return content;
    }
  }
  return null;
}

const RESERVED_X_HANDLES = new Set([
  "home",
  "explore",
  "search",
  "settings",
  "i",
  "intent",
  "share",
  "status",
  "compose",
  "messages",
  "notifications",
  "bookmarks",
  "lists",
  "communities",
  "hashtags",
  "events",
  "topics",
  "help",
  "about",
  "login",
  "signup",
  "logout",
]);

function findSocialLinks(
  html: string,
  baseUrl: string,
): { linkedinUrl: string | null; xUrl: string | null } {
  let linkedinUrl: string | null = null;
  let xUrl: string | null = null;
  for (const match of html.matchAll(/href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const rawHref = decodeEntities(match[1] ?? match[2] ?? "").trim();
    if (rawHref === "" || rawHref.startsWith("#")) continue;
    let url: URL;
    try {
      url = rawHref.startsWith("//") ? new URL(`https:${rawHref}`) : new URL(rawHref, baseUrl);
    } catch {
      continue;
    }
    const host = url.hostname.toLowerCase();
    if (linkedinUrl === null && (host === "linkedin.com" || host === "www.linkedin.com")) {
      const companyMatch = /^\/company\/([^/?#]+)/.exec(url.pathname);
      const slug = companyMatch?.[1];
      if (slug) {
        let decodedSlug = slug;
        try {
          decodedSlug = decodeURIComponent(slug);
        } catch {
          // keep raw slug
        }
        linkedinUrl = `https://www.linkedin.com/company/${decodedSlug}`.slice(0, MAX_URL_LENGTH);
        continue;
      }
    }
    if (
      xUrl === null &&
      (host === "x.com" ||
        host === "www.x.com" ||
        host === "twitter.com" ||
        host === "www.twitter.com")
    ) {
      const segments = url.pathname.split("/").filter(Boolean);
      const firstSegment = segments[0] ?? "";
      if (
        !segments.includes("status") &&
        /^[A-Za-z0-9_]{1,15}$/.test(firstSegment) &&
        !RESERVED_X_HANDLES.has(firstSegment.toLowerCase())
      ) {
        xUrl = `https://x.com/${firstSegment}`.slice(0, MAX_URL_LENGTH);
      }
    }
    if (linkedinUrl !== null && xUrl !== null) break;
  }
  return { linkedinUrl, xUrl };
}

/** Pure HTML → suggestions mapping. Exported for unit testing. */
export function parseWebsiteMetadata(html: string, baseUrl: string): WebsiteAutofillResult {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const nameRaw = metaContent(html, new Set(["og:site_name"])) ?? titleMatch?.[1] ?? null;
  const descriptionRaw =
    metaContent(html, new Set(["description"])) ?? metaContent(html, new Set(["og:description"]));
  const { linkedinUrl, xUrl } = findSocialLinks(html, baseUrl);
  return {
    suggestedName: cleanSuggestedName(nameRaw),
    suggestedDescription:
      descriptionRaw === null ? null : cleanText(descriptionRaw, MAX_DESCRIPTION_LENGTH),
    suggestedLinkedinUrl: linkedinUrl,
    suggestedXUrl: xUrl,
  };
}

async function readBodyCapped(response: Response, maxBytes: number): Promise<string | null> {
  if (response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const chunks: string[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join("");
  }
  const text = await response.text();
  return new TextEncoder().encode(text).byteLength > maxBytes ? null : text;
}

/**
 * Fetches `websiteUrl` (with SSRF guards) and extracts metadata suggestions.
 * Always resolves — failures return all-null suggestions.
 */
export async function fetchWebsiteMetadata(
  websiteUrl: string,
  deps: AutofillDeps = {},
): Promise<WebsiteAutofillResult> {
  const fetchFn = deps.fetchFn ?? ((input: string, init?: RequestInit) => fetch(input, init));
  const lookupFn = deps.lookupFn ?? defaultLookup;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = deps.maxBytes ?? DEFAULT_MAX_BYTES;

  let current: URL;
  try {
    current = new URL(websiteUrl);
  } catch {
    return { ...EMPTY_RESULT };
  }

  for (let redirectCount = 0; ; redirectCount++) {
    if (current.protocol !== "http:" && current.protocol !== "https:") {
      return { ...EMPTY_RESULT };
    }
    if (!(await isPublicHost(current.hostname, lookupFn))) {
      return { ...EMPTY_RESULT };
    }

    let response: Response;
    try {
      response = await fetchFn(current.toString(), {
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          accept: "text/html,application/xhtml+xml",
          "user-agent": "Outpost website metadata fetcher/1.0",
        },
      });
    } catch {
      return { ...EMPTY_RESULT };
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || redirectCount >= MAX_REDIRECTS) return { ...EMPTY_RESULT };
      try {
        current = new URL(location, current);
      } catch {
        return { ...EMPTY_RESULT };
      }
      continue;
    }
    if (!response.ok) return { ...EMPTY_RESULT };

    const contentType = response.headers.get("content-type");
    if (contentType !== null && !/text\/html|application\/xhtml\+xml/i.test(contentType)) {
      return { ...EMPTY_RESULT };
    }

    let html: string | null;
    try {
      html = await readBodyCapped(response, maxBytes);
    } catch {
      return { ...EMPTY_RESULT };
    }
    if (html === null) return { ...EMPTY_RESULT };
    return parseWebsiteMetadata(html, current.toString());
  }
}
