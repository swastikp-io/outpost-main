import type { EmailOtpType, Session } from "@supabase/supabase-js";
import { createContext, useContext } from "react";

export interface SignUpResult {
  error: string | null;
  /** True when email confirmation must happen before a session exists. */
  needsConfirmation: boolean;
}

export interface AuthActionResult {
  error: string | null;
}

export interface AuthCallbackResult {
  error: string | null;
  recovery: boolean;
}

export interface AuthContextValue {
  configured: boolean;
  session: Session | null;
  loading: boolean;
  isPasswordRecovery?: boolean | undefined;
  authInitError?: string | null | undefined;
  signIn: (email: string, password: string) => Promise<string | null>;
  signUp: (email: string, password: string) => Promise<SignUpResult>;
  signOut: () => Promise<void>;
  requestPasswordReset?: ((email: string) => Promise<AuthActionResult>) | undefined;
  updatePassword?: ((password: string) => Promise<AuthActionResult>) | undefined;
  exchangeCodeForSession?: ((code: string) => Promise<AuthCallbackResult>) | undefined;
  verifyEmailOtp?:
    ((tokenHash: string, type: EmailOtpType) => Promise<AuthCallbackResult>) | undefined;
  resendConfirmation?: ((email: string) => Promise<AuthActionResult>) | undefined;
  clearPasswordRecovery?: (() => void) | undefined;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}
