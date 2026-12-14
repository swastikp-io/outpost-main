interface SectionEyebrowProps {
  label: string;
  /** Accent square color; text follows the surrounding --text-muted token. */
  square?: "pink" | "orange";
  /** "orange" renders the label in the orange accent (dark surfaces). */
  tone?: "muted" | "orange";
  className?: string;
}

/**
 * Mono eyebrow header: 8px accent square + uppercase label, e.g.
 * "■ [01] COMPANY OVERVIEW". Inherits surrounding surface tokens, so it
 * works on both cream workspace and charcoal (.outpost-dark) surfaces.
 */
export function SectionEyebrow({
  label,
  square = "pink",
  tone = "muted",
  className = "",
}: SectionEyebrowProps) {
  return (
    <div
      className={`inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.08em] ${
        tone === "orange" ? "text-[var(--accent-orange)]" : "text-[var(--text-muted)]"
      } ${className}`}
    >
      <span
        aria-hidden="true"
        className={`inline-block h-2 w-2 shrink-0 ${
          square === "orange" ? "bg-[var(--accent-orange)]" : "bg-[var(--accent-pink)]"
        }`}
      />
      <span>{label}</span>
    </div>
  );
}
