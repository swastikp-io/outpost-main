import { SPECIALIST_IDS, ServiceHealthSchema, type ServiceHealth } from "@outpost/shared";
import { useQuery } from "@tanstack/react-query";
import { BrowserRouter, Link, Navigate, Route, Routes } from "react-router";
import { AppShell } from "./components/AppShell.js";
import { PixelMark } from "./components/PixelMark.js";
import { ConfigurationError } from "./components/ProtectedRoute.js";
import { ProtectedRoute } from "./components/ProtectedRoute.js";
import { ToastProvider } from "./components/ui/Toast.js";
import { AuthProvider } from "./lib/auth.js";
import { useAuth } from "./lib/authContext.js";
import { getOnboarding } from "./lib/onboardingApi.js";
import { webEnv } from "./lib/env.js";
import {
  AuthCallbackPage,
  ForgotPasswordPage,
  LoginPage,
  RegisterPage,
  ResetPasswordPage,
} from "./pages/AuthPages.js";
import { CompanyContextPage } from "./pages/CompanyContextPage.js";
import { ContentLibraryPage } from "./pages/ContentLibraryPage.js";
import { DashboardPage } from "./pages/DashboardPage.js";
import { OauthAuthorizePage } from "./pages/OauthAuthorizePage.js";
import { OnboardingPage } from "./pages/OnboardingPage.js";
import { MarketingMemoryPage } from "./pages/MarketingMemoryPage.js";
import { MarketingSuggestionsPage } from "./pages/MarketingSuggestionsPage.js";
import { AnalyticsPage } from "./pages/AnalyticsPage.js";
import { AcceptInvitePage } from "./pages/AcceptInvitePage.js";
import { ProjectsPage } from "./pages/ProjectsPage.js";
import { SettingsPage } from "./pages/SettingsPage.js";
import { SocialsPage } from "./pages/SocialsPage.js";
import { WorkflowsPage } from "./pages/WorkflowsPage.js";

async function fetchApiHealth(baseUrl: string): Promise<ServiceHealth> {
  const response = await fetch(`${baseUrl}/healthz`);
  if (!response.ok) {
    throw new Error(`API health check failed with status ${String(response.status)}`);
  }
  const json: unknown = await response.json();
  return ServiceHealthSchema.parse(json);
}

export function ArchitectureOverview() {
  const healthQuery = useQuery({
    queryKey: ["api-health", webEnv.VITE_API_BASE_URL],
    queryFn: () => fetchApiHealth(webEnv.VITE_API_BASE_URL),
    retry: false,
  });

  return (
    <div className="space-y-8">
      <section className="border border-[var(--surface-border)] bg-[var(--surface-card)] p-6">
        <h2 className="text-lg font-semibold">System Connectivity</h2>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          Live check against <code className="font-mono">{webEnv.VITE_API_BASE_URL}/healthz</code>
        </p>
        <div className="mt-4 text-sm">
          {healthQuery.isPending && <span>Checking API status...</span>}
          {healthQuery.isError && (
            <span className="font-medium text-amber-600 dark:text-amber-400">
              API unreachable ({healthQuery.error.message})
            </span>
          )}
          {healthQuery.isSuccess && (
            <dl className="grid gap-2 sm:grid-cols-3">
              <div>
                <dt className="text-xs uppercase tracking-wide text-[var(--text-muted)]">
                  Service
                </dt>
                <dd className="font-medium">{healthQuery.data.service}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-[var(--text-muted)]">Status</dt>
                <dd className="font-medium">{healthQuery.data.status}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-[var(--text-muted)]">
                  AI Boundary
                </dt>
                <dd className="font-mono text-xs">{healthQuery.data.aiMode}</dd>
              </div>
            </dl>
          )}
        </div>
      </section>

      <section className="border border-[var(--surface-border)] bg-[var(--surface-card)] p-6">
        <h2 className="text-lg font-semibold">Registered Deterministic Specialist Capabilities</h2>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          Nine modular Python specialist boundaries coordinated via TypeScript workflow
          orchestration.
        </p>
        <ul className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {SPECIALIST_IDS.map((specialistId) => (
            <li
              key={specialistId}
              className="border border-[var(--surface-border)] px-3 py-2 font-mono text-sm"
            >
              {specialistId}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export function ArchitectureBoundaries() {
  return (
    <section className="border border-[var(--surface-border)] bg-[var(--surface-card)] p-6">
      <h2 className="text-lg font-semibold">Architecture &amp; Security Boundaries</h2>
      <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-[var(--text-muted)]">
        <li>Claude Desktop subscription serves as the reasoning and language-generation layer.</li>
        <li>Remote MCP server authenticates via OAuth 2.1 scoped tokens in apps/api.</li>
        <li>Company and workspace records enforce PostgreSQL Row Level Security in Supabase.</li>
        <li>
          Proposed content requires explicit user approval before entering approved libraries.
        </li>
      </ul>
    </section>
  );
}

function SystemPage() {
  return (
    <div className="min-h-screen">
      <header className="border-b border-[var(--surface-border)] bg-[var(--surface-card)]">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div>
            <span className="inline-flex items-center gap-2.5">
              <PixelMark size={18} />
              <span className="font-display text-base font-semibold tracking-tight">Outpost</span>
            </span>
            <p className="mt-1 text-xs text-[var(--text-muted)]">System</p>
          </div>
          <nav aria-label="Primary" className="flex gap-4 text-sm">
            <Link className="underline underline-offset-4" to="/">
              Workspace
            </Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 py-8">
        <h1 id="main-heading" tabIndex={-1} className="mb-6 text-2xl font-bold tracking-tight">
          Workspace Architecture Foundation
        </h1>
        <div className="space-y-8">
          <ArchitectureOverview />
          <ArchitectureBoundaries />
        </div>
      </main>
    </div>
  );
}

/** Sends authenticated users to onboarding or the dashboard based on stored state. */
function RootRedirect() {
  const { configured, session, loading } = useAuth();
  const token = session?.access_token ?? "";
  const stateQuery = useQuery({
    queryKey: ["onboarding", token],
    queryFn: () => getOnboarding(token),
    enabled: configured && token !== "",
    retry: false,
  });

  if (!configured) return <ConfigurationError />;
  if (loading || (session && stateQuery.isPending)) {
    return (
      <p className="mx-auto max-w-md p-6 text-sm text-[var(--text-muted)]" role="status">
        Loading…
      </p>
    );
  }
  if (!session) return <Navigate to="/login" replace />;
  if (stateQuery.data?.status === "completed") return <Navigate to="/dashboard" replace />;
  return <Navigate to="/onboarding" replace />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<RootRedirect />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/auth/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/auth/reset-password" element={<ResetPasswordPage />} />
      <Route path="/auth/callback" element={<AuthCallbackPage />} />
      <Route path="/oauth/authorize" element={<OauthAuthorizePage />} />
      <Route
        path="/onboarding"
        element={
          <ProtectedRoute>
            <OnboardingPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/dashboard"
        element={
          <ProtectedRoute>
            <AppShell>
              <DashboardPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/company-context"
        element={
          <ProtectedRoute>
            <AppShell>
              <CompanyContextPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/socials"
        element={
          <ProtectedRoute>
            <AppShell>
              <SocialsPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/content/linkedin"
        element={
          <ProtectedRoute>
            <AppShell>
              <ContentLibraryPage key="linkedin" platform="linkedin" />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/content/x"
        element={
          <ProtectedRoute>
            <AppShell>
              <ContentLibraryPage key="x" platform="x" />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/marketing-memory"
        element={
          <ProtectedRoute>
            <AppShell>
              <MarketingMemoryPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/projects"
        element={
          <ProtectedRoute>
            <AppShell>
              <ProjectsPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/workflows"
        element={
          <ProtectedRoute>
            <AppShell>
              <WorkflowsPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/suggestions"
        element={
          <ProtectedRoute>
            <AppShell>
              <MarketingSuggestionsPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytics"
        element={
          <ProtectedRoute>
            <AppShell>
              <AnalyticsPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings"
        element={
          <ProtectedRoute>
            <AppShell>
              <SettingsPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route path="/accept-invite" element={<AcceptInvitePage />} />
      <Route path="/system" element={<SystemPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}
