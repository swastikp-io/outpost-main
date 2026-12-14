import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import { useAuth } from "../lib/authContext.js";

export function ConfigurationError() {
  return (
    <div className="outpost-dark mx-auto mt-16 max-w-md border border-[var(--surface-border)] bg-[var(--surface-card)] p-6 text-sm text-[var(--text-primary)]">
      <h1 className="text-lg font-semibold">Outpost is not configured yet</h1>
      <p className="mt-2 text-[var(--text-muted)]">
        Authentication requires a Supabase project. Set{" "}
        <code className="font-mono">VITE_SUPABASE_URL</code> and{" "}
        <code className="font-mono">VITE_SUPABASE_ANON_KEY</code> for apps/web, apply the migrations
        in <code className="font-mono">supabase/migrations/</code>, and restart the dev server. See{" "}
        <code className="font-mono">docs/onboarding.md</code>.
      </p>
    </div>
  );
}

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { configured, session, loading } = useAuth();
  const location = useLocation();

  if (!configured) return <ConfigurationError />;
  if (loading) {
    return (
      <p className="mx-auto max-w-md p-6 text-sm text-[var(--text-muted)]" role="status">
        Checking your session…
      </p>
    );
  }
  if (!session) {
    const next = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return <>{children}</>;
}
