import { Button } from "./Button.js";

export interface PaginationProps {
  total: number;
  limit: number;
  offset: number;
  onOffsetChange: (nextOffset: number) => void;
  label?: string;
}

export function Pagination({
  total,
  limit,
  offset,
  onOffsetChange,
  label = "Pagination",
}: PaginationProps) {
  if (total <= 0) return null;

  const safeLimit = Math.max(1, limit);
  const currentPage = Math.floor(offset / safeLimit) + 1;
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));
  const start = offset + 1;
  const end = Math.min(offset + safeLimit, total);
  const hasPrev = offset > 0;
  const hasNext = offset + safeLimit < total;

  return (
    <nav
      aria-label={label}
      className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--surface-border)] pt-3 text-sm"
    >
      <p className="font-mono text-[11px] tracking-[0.08em] text-[var(--text-muted)] uppercase">
        Showing {String(start)}–{String(end)} of {String(total)} (page {String(currentPage)} of{" "}
        {String(totalPages)})
      </p>
      {totalPages > 1 ? (
        <div className="flex items-center gap-2">
          <Button
            type="button"
            aria-label={`Previous page (${label})`}
            disabled={!hasPrev}
            onClick={() => {
              onOffsetChange(Math.max(0, offset - safeLimit));
            }}
          >
            Previous
          </Button>
          <Button
            type="button"
            aria-label={`Next page (${label})`}
            disabled={!hasNext}
            onClick={() => {
              onOffsetChange(offset + safeLimit);
            }}
          >
            Next
          </Button>
        </div>
      ) : null}
    </nav>
  );
}
