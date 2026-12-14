import { useState, type ReactNode } from "react";
import { Link, Navigate } from "react-router";
import { useAuth } from "../lib/authContext.js";
import { useOnboardingQuery } from "../lib/useOnboarding.js";
import { PixelMark } from "./PixelMark.js";
import { Button } from "./ui/Button.js";
import { NavItem, NavSectionLabel } from "./ui/NavItem.js";
import { ErrorState, LoadingState } from "./ui/States.js";
import { OnboardingApiError } from "../lib/onboardingApi.js";

function SidebarContent({ onNavigate }: { onNavigate?: (() => void) | undefined }) {
  const { session, signOut } = useAuth();
  const query = useOnboardingQuery();
  const companyName = query.data?.identity?.name;
  const email = session?.user.email ?? "";

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-[var(--surface-border)] px-4 py-4">
        <Link to="/dashboard" className="inline-flex items-center gap-2.5">
          <PixelMark size={18} />
          <span className="font-display text-base font-semibold tracking-tight">Outpost</span>
        </Link>
        {companyName ? (
          <p className="mt-1 truncate text-sm text-[var(--text-muted)]" title={companyName}>
            {companyName}
          </p>
        ) : null}
      </div>

      <nav aria-label="Primary" className="flex-1 overflow-y-auto px-2 py-2">
        <NavSectionLabel>Company</NavSectionLabel>
        <NavItem to="/dashboard" label="Company overview" onNavigate={onNavigate} />
        <NavItem to="/company-context" label="Company context" onNavigate={onNavigate} />
        <NavSectionLabel>Content library</NavSectionLabel>
        <NavItem to="/content/linkedin" label="LinkedIn content" onNavigate={onNavigate} />
        <NavItem to="/content/x" label="X content" onNavigate={onNavigate} />
        <NavItem to="/socials" label="Social profiles" onNavigate={onNavigate} />

        <NavSectionLabel>Go-to-market</NavSectionLabel>
        <NavItem to="/marketing-memory" label="Marketing memory" onNavigate={onNavigate} />
        <NavItem to="/workflows" label="Workflows" onNavigate={onNavigate} />
        <NavItem to="/projects" label="Marketing projects" onNavigate={onNavigate} />
        <NavItem to="/suggestions" label="Suggestions" onNavigate={onNavigate} />
        <NavItem to="/analytics" label="Analytics" onNavigate={onNavigate} />

        <NavSectionLabel>Workspace</NavSectionLabel>
        <NavItem to="/settings" label="Settings" onNavigate={onNavigate} />
        <NavItem to="/system" label="System" onNavigate={onNavigate} />
      </nav>

      <div className="border-t border-[var(--surface-border)] px-4 py-4">
        {email ? (
          <p className="mb-2 truncate text-xs text-[var(--text-muted)]" title={email}>
            {email}
          </p>
        ) : null}
        <Button
          variant="secondary"
          className="w-full"
          onClick={() => {
            void signOut();
          }}
        >
          Sign out
        </Button>
      </div>
    </div>
  );
}

/**
 * Persistent authenticated shell. Guards on completed onboarding: users who
 * have not finished onboarding are sent back to the wizard, so shell pages
 * always render against a completed company profile.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const query = useOnboardingQuery();

  if (query.isPending) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <LoadingState label="Loading your company…" />
      </div>
    );
  }

  if (query.isError) {
    const message =
      query.error instanceof OnboardingApiError
        ? query.error.message
        : "Could not load your company profile.";
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <ErrorState message={message} onRetry={() => void query.refetch()} />
      </div>
    );
  }

  if (query.data.status !== "completed") {
    return <Navigate to="/onboarding" replace />;
  }

  return (
    <div className="min-h-screen bg-[var(--surface-cream)] text-[var(--text-primary)] lg:flex">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <div className="outpost-dark sticky top-0 z-30 flex items-center justify-between border-b border-[var(--border-line)] bg-[var(--surface-ink)] px-4 py-3 text-[var(--surface-cream)] lg:hidden">
        <span className="inline-flex items-center gap-2.5">
          <PixelMark size={18} />
          <span className="font-display text-base font-semibold tracking-tight">
            {query.data.identity?.name ?? "Outpost"}
          </span>
        </span>
        <Button
          aria-expanded={drawerOpen}
          aria-label={drawerOpen ? "Close navigation" : "Open navigation"}
          onClick={() => {
            setDrawerOpen((prev) => !prev);
          }}
        >
          {drawerOpen ? "Close" : "Menu"}
        </Button>
      </div>

      {drawerOpen ? (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
          onClick={() => {
            setDrawerOpen(false);
          }}
        />
      ) : null}

      <aside
        className={`outpost-dark fixed inset-y-0 left-0 z-40 w-60 border-r border-[var(--border-line)] bg-[var(--surface-ink)] text-[var(--surface-cream)] transition-transform lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${
          drawerOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <SidebarContent
          onNavigate={() => {
            setDrawerOpen(false);
          }}
        />
      </aside>

      <div className="min-w-0 flex-1">
        <main id="main-content" className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
          {children}
        </main>
      </div>
    </div>
  );
}
