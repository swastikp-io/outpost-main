import { z } from "zod";

export const optionalNonEmptyString = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().min(1).optional(),
);

export const optionalUrl = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.url().optional(),
);

export const WebEnvSchema = z.object({
  VITE_API_BASE_URL: z.url().default("http://localhost:8787"),
  VITE_SUPABASE_URL: optionalUrl,
  VITE_SUPABASE_ANON_KEY: optionalNonEmptyString,
});

export type WebEnv = z.infer<typeof WebEnvSchema>;

/** Parses public browser environment variables for apps/web without importing server schemas or secret key names. */
export function parseWebEnv(rawEnv: Record<string, string | undefined>): WebEnv {
  return WebEnvSchema.parse(rawEnv);
}
