import type { ReactNode } from "react";
import { Button } from "./Button.js";

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  return (
    <div role="status" className="space-y-4">
      <p className="text-sm text-[var(--text-muted)]">{label}</p>
      <div aria-hidden="true" className="space-y-3">
        <div className="h-24 animate-pulse border border-[var(--surface-border)] bg-[var(--surface-card)]" />
        <div className="h-24 animate-pulse border border-[var(--surface-border)] bg-[var(--surface-card)]" />
        <div className="h-24 animate-pulse border border-[var(--surface-border)] bg-[var(--surface-card)]" />
      </div>
    </div>
  );
}

export function ErrorState({
  title = "Something went wrong",
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: (() => void) | undefined;
}) {
  return (
    <div
      role="alert"
      className="border border-red-300 bg-[var(--surface-card)] p-5 dark:border-red-800"
    >
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="mt-1 text-sm text-[var(--text-muted)]">{message}</p>
      {onRetry ? (
        <Button
          className="mt-4"
          onClick={() => {
            onRetry();
          }}
        >
          Retry
        </Button>
      ) : null}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="border border-dashed border-[var(--surface-border)] bg-[var(--surface-card)] p-6">
      <h2 className="text-base font-semibold tracking-tight">{title}</h2>
      <p className="mt-1 max-w-prose text-sm text-[var(--text-muted)]">{description}</p>
      {children ? <div className="mt-4">{children}</div> : null}
    </div>
  );
}
