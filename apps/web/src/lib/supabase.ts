import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import "./authUrl.js";
import { webEnv } from "./env.js";

/**
 * Browser Supabase client using only the public URL + anon/publishable key.
 * Null when unconfigured: auth pages surface a configuration error instead
 * of pretending to work. The service-role key never reaches the browser.
 */
export const supabase: SupabaseClient | null =
  webEnv.VITE_SUPABASE_URL && webEnv.VITE_SUPABASE_ANON_KEY
    ? createClient(webEnv.VITE_SUPABASE_URL, webEnv.VITE_SUPABASE_ANON_KEY)
    : null;

export const isSupabaseConfigured = supabase !== null;
