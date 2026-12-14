import type { EmailOtpType, Session } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  AuthContext,
  type AuthActionResult,
  type AuthCallbackResult,
  type AuthContextValue,
  type SignUpResult,
} from "./authContext.js";
import {
  formatAuthCallbackError,
  isExplicitlyUnconfirmedUser,
  parseAuthCallbackParams,
  peekInitialAuthLocation,
} from "./authUrl.js";
import { isSupabaseConfigured, supabase } from "./supabase.js";

const NOT_CONFIGURED_MESSAGE =
  "Authentication is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY for apps/web (see docs/onboarding.md).";

function buildAppUrl(path: string): string | undefined {
  if (typeof window === "undefined") return undefined;
  return `${window.location.origin}${path}`;
}

function isServiceOutageError(error: {
  name?: string | undefined;
  status?: number | undefined;
}): string | null {
  if (typeof error.status === "number" && error.status >= 500) {
    return "Authentication service is temporarily unavailable. Please try again shortly.";
  }
  if (error.name === "AuthRetryableFetchError" || error.status === 0) {
    return "Unable to reach the authentication service. Please check your connection and try again.";
  }
  return null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);
  const [authInitError, setAuthInitError] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const client = supabase;
    if (!client) return;

    const { data: subscription } = client.auth.onAuthStateChange((event, next) => {
      if (!mounted.current) return;
      if (event === "PASSWORD_RECOVERY") {
        setIsPasswordRecovery(true);
      } else if (event === "SIGNED_OUT") {
        setIsPasswordRecovery(false);
      }
      setSession(next);
      setLoading(false);
    });

    const initializeAuth = async () => {
      let initErrMessage: string | null = null;
      if (typeof client.auth.initialize === "function") {
        const initResult = await client.auth.initialize();
        if (initResult.error) {
          initErrMessage = formatAuthCallbackError({
            error: initResult.error.code,
            errorDescription: initResult.error.message,
            fallbackMessage: initResult.error.message,
          });
        }
      }
      const { data, error: sessionError } = await client.auth.getSession();
      if (!mounted.current) return;
      if (initErrMessage) {
        setAuthInitError(initErrMessage);
      } else if (sessionError) {
        setAuthInitError(sessionError.message);
      }
      const snapshot = peekInitialAuthLocation();
      if (!initErrMessage && data.session && snapshot) {
        const parsed = parseAuthCallbackParams(snapshot.search, snapshot.hash);
        if (parsed.type === "recovery") {
          setIsPasswordRecovery(true);
        }
      }
      setSession(data.session);
      setLoading(false);
    };

    void initializeAuth();

    return () => {
      mounted.current = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string): Promise<string | null> => {
    if (!supabase) return NOT_CONFIGURED_MESSAGE;
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return error.message;
    const nextSession = (data as { session?: Session | null }).session ?? null;
    if (nextSession) {
      setSession(nextSession);
    }
    return null;
  }, []);

  const signUp = useCallback(async (email: string, password: string): Promise<SignUpResult> => {
    if (!supabase) return { error: NOT_CONFIGURED_MESSAGE, needsConfirmation: false };
    const emailRedirectTo = buildAppUrl("/auth/callback");
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      ...(emailRedirectTo ? { options: { emailRedirectTo } } : {}),
    });
    if (error) return { error: error.message, needsConfirmation: false };
    const needsConfirmation = data.session === null || isExplicitlyUnconfirmedUser(data.user);
    if (data.session && !needsConfirmation) {
      setSession(data.session);
    }
    return { error: null, needsConfirmation };
  }, []);

  const signOut = useCallback(async (): Promise<void> => {
    if (!supabase) return;
    await supabase.auth.signOut();
    setIsPasswordRecovery(false);
    setSession(null);
  }, []);

  const requestPasswordReset = useCallback(async (email: string): Promise<AuthActionResult> => {
    if (!supabase) return { error: NOT_CONFIGURED_MESSAGE };
    const redirectTo = buildAppUrl("/auth/reset-password");
    const { error } = await supabase.auth.resetPasswordForEmail(
      email,
      redirectTo ? { redirectTo } : undefined,
    );
    if (error) {
      // Suppress user-lookup and 4xx errors so callers never enumerate registered accounts.
      return { error: isServiceOutageError(error) };
    }
    return { error: null };
  }, []);

  const updatePassword = useCallback(async (password: string): Promise<AuthActionResult> => {
    if (!supabase) return { error: NOT_CONFIGURED_MESSAGE };
    const { data, error } = await supabase.auth.updateUser({ password });
    if (error) return { error: error.message };
    const updatedUser = (data as { user?: Session["user"] | null }).user ?? null;
    if (updatedUser) {
      setSession((prev) => (prev ? { ...prev, user: updatedUser } : prev));
    }
    return { error: null };
  }, []);

  const exchangeCodeForSession = useCallback(async (code: string): Promise<AuthCallbackResult> => {
    if (!supabase) return { error: NOT_CONFIGURED_MESSAGE, recovery: false };
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      return {
        error: formatAuthCallbackError({
          error: (error as { code?: string | undefined }).code,
          errorDescription: error.message,
          fallbackMessage: error.message,
        }),
        recovery: false,
      };
    }
    const exchangedSession = (data as { session?: Session | null }).session ?? null;
    if (exchangedSession) {
      setSession(exchangedSession);
    }
    const redirectType = (data as { redirectType?: string | null | undefined }).redirectType;
    const recovery = redirectType === "recovery";
    if (recovery) {
      setIsPasswordRecovery(true);
    }
    return { error: null, recovery };
  }, []);

  const verifyEmailOtp = useCallback(
    async (tokenHash: string, type: EmailOtpType): Promise<AuthCallbackResult> => {
      if (!supabase) return { error: NOT_CONFIGURED_MESSAGE, recovery: false };
      const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
      if (error) {
        return {
          error: formatAuthCallbackError({
            error: (error as { code?: string | undefined }).code,
            errorDescription: error.message,
            fallbackMessage: error.message,
          }),
          recovery: false,
        };
      }
      if (data.session) {
        setSession(data.session);
      }
      const recovery = type === "recovery";
      if (recovery) {
        setIsPasswordRecovery(true);
      }
      return { error: null, recovery };
    },
    [],
  );

  const resendConfirmation = useCallback(async (email: string): Promise<AuthActionResult> => {
    if (!supabase) return { error: NOT_CONFIGURED_MESSAGE };
    const emailRedirectTo = buildAppUrl("/auth/callback");
    const { error } = await supabase.auth.resend({
      type: "signup",
      email,
      ...(emailRedirectTo ? { options: { emailRedirectTo } } : {}),
    });
    if (error) {
      return { error: isServiceOutageError(error) };
    }
    return { error: null };
  }, []);

  const clearPasswordRecovery = useCallback((): void => {
    setIsPasswordRecovery(false);
  }, []);

  const value: AuthContextValue = {
    configured: isSupabaseConfigured,
    session,
    loading,
    isPasswordRecovery,
    authInitError,
    signIn,
    signUp,
    signOut,
    requestPasswordReset,
    updatePassword,
    exchangeCodeForSession,
    verifyEmailOtp,
    resendConfirmation,
    clearPasswordRecovery,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
