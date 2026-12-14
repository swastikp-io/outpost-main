import type { ReactNode } from "react";

interface SectionEyebrowProps {
  label: string;
  tone?: "dark" | "light" | "orange";
  squareColor?: string;
}

export function SectionEyebrow({
  label,
  tone = "dark",
  squareColor = "bg-pink",
}: SectionEyebrowProps) {
  const textTone =
    tone === "dark" ? "text-cream-muted" : tone === "orange" ? "text-ink" : "text-ink-muted";

  return (
    <div className="inline-flex items-center gap-2.5 font-mono text-[12px] uppercase tracking-[0.08em]">
      <span aria-hidden="true" className={`inline-block h-2 w-2 shrink-0 ${squareColor}`} />
      <span className={textTone}>{label}</span>
    </div>
  );
}

interface SectionHeaderProps {
  eyebrow: string;
  title: ReactNode;
  description: string;
  tone: "dark" | "light" | "orange";
  squareColor?: string;
  headingId?: string;
}

export function SectionHeader({
  eyebrow,
  title,
  description,
  tone,
  squareColor,
  headingId,
}: SectionHeaderProps) {
  const headingColor = tone === "dark" ? "text-cream" : "text-ink";
  const descColor =
    tone === "dark" ? "text-cream-muted" : tone === "orange" ? "text-ink" : "text-ink-muted";

  return (
    <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between lg:gap-12">
      <div className="max-w-[740px]">
        <SectionEyebrow
          label={eyebrow}
          tone={tone}
          squareColor={squareColor ?? (tone === "orange" ? "bg-ink" : "bg-pink")}
        />
        <h2
          id={headingId}
          className={`mt-5 font-display text-[36px] leading-[1.06] font-medium tracking-[-0.035em] sm:text-[48px] lg:text-[62px] lg:leading-[62px] ${headingColor}`}
        >
          {title}
        </h2>
      </div>
      <p
        className={`max-w-[420px] text-[16px] leading-[1.6] lg:text-[18px] lg:leading-[28px] ${descColor}`}
      >
        {description}
      </p>
    </div>
  );
}
