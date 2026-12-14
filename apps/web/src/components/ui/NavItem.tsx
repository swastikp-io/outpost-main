import { NavLink } from "react-router";
import type { ReactNode } from "react";

export function NavItem({
  to,
  label,
  nested = false,
  onNavigate,
}: {
  to: string;
  label: string;
  nested?: boolean;
  onNavigate?: (() => void) | undefined;
}) {
  return (
    <NavLink
      to={to}
      onClick={() => {
        onNavigate?.();
      }}
      className={({ isActive }) =>
        `block border-l-[3px] px-3 py-1.5 text-sm ${nested ? "pl-6" : ""} ${
          isActive
            ? "border-[var(--accent-orange)] bg-[var(--surface-ink-2)] font-semibold text-[var(--surface-cream)]"
            : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
        }`
      }
    >
      {label}
    </NavLink>
  );
}

export function NavSectionLabel({ children }: { children: ReactNode }) {
  return (
    <p className="px-3 pt-4 pb-1 font-mono text-[11px] font-medium tracking-[0.08em] text-[var(--accent-pink)] uppercase">
      {children}
    </p>
  );
}
