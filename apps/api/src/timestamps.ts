/**
 * Normalizes PostgreSQL / PostgREST `timestamptz` strings (which often use
 * `+00:00` offsets rather than `Z`) into canonical UTC ISO-8601 strings
 * accepted by `z.iso.datetime()`.
 */
export function toIsoTimestamp(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
}

/** Nullable variant of {@link toIsoTimestamp}. */
export function toNullableIsoTimestamp(value: string | null | undefined): string | null {
  if (!value) return null;
  return toIsoTimestamp(value);
}

/** Unknown-typed variant for untyped `Record<string, unknown>` row mappers. */
export function normalizeTimestamp(value: unknown): unknown {
  return typeof value === "string" ? toIsoTimestamp(value) : value;
}
