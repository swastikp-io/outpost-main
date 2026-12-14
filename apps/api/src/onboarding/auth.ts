import type { SupabaseClient } from "@supabase/supabase-js";
import { OnboardingDomainError } from "./errors.js";

export interface AuthenticatedUser {
  userId: string;
  email: string | null;
}

export interface AuthVerifier {
  verifyAccessToken(token: string): Promise<AuthenticatedUser>;
}

/** Verifies a Supabase Auth access token against the Supabase Auth server. */
export class SupabaseAuthVerifier implements AuthVerifier {
  constructor(private readonly client: SupabaseClient) {}

  async verifyAccessToken(token: string): Promise<AuthenticatedUser> {
    const { data, error } = await this.client.auth.getUser(token);
    if (error) {
      throw new OnboardingDomainError("UNAUTHORIZED", "Invalid or expired access token.");
    }
    return { userId: data.user.id, email: data.user.email ?? null };
  }
}
