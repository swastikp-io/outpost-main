import { useEffect, useId, useRef, type ReactNode } from "react";
import { Button } from "./Button.js";

export function Modal({
  open,
  title,
  description,
  onClose,
  busy = false,
  children,
  footer,
}: {
  open: boolean;
  title: string;
  description?: string | undefined;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<Element | null>(null);

  useEffect(() => {
    if (!open) return;
    previouslyFocused.current = document.activeElement;
    panelRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (previouslyFocused.current instanceof HTMLElement) {
        previouslyFocused.current.focus();
      }
    };
  }, [open, busy, onClose]);

  if (!open) return null;

  const descriptionId = description ? `${titleId}-description` : undefined;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        {...(descriptionId ? { "aria-describedby": descriptionId } : {})}
        className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden border border-[var(--surface-border)] bg-[var(--surface-card)] outline-none"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--surface-border)] px-5 py-4">
          <div>
            <h2 id={titleId} className="text-base font-semibold tracking-tight">
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="mt-0.5 text-sm text-[var(--text-muted)]">
                {description}
              </p>
            ) : null}
          </div>
          <Button
            variant="ghost"
            aria-label="Close dialog"
            disabled={busy}
            onClick={() => {
              onClose();
            }}
            className="px-2 text-lg leading-none"
          >
            ×
          </Button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer ? (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--surface-border)] px-5 py-4">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
