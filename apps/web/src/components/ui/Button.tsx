import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost";

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "pixel-step bg-[var(--accent-orange)] font-mono text-[13px] font-medium tracking-[0.08em] text-[var(--surface-ink)] uppercase hover:bg-[var(--accent-orange-hover)] disabled:opacity-60",
  secondary:
    "border border-[var(--surface-border)] bg-[var(--surface-card)] text-sm text-[var(--text-primary)] hover:bg-[var(--surface-bg)] disabled:opacity-60",
  ghost:
    "text-sm text-[var(--text-muted)] underline-offset-4 hover:text-[var(--text-primary)] disabled:opacity-60",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  loading?: boolean;
  block?: boolean;
}

export function Button({
  variant = "secondary",
  loading = false,
  block = false,
  disabled,
  className = "",
  type = "button",
  children,
  ...rest
}: ButtonProps) {
  const button = (
    <button
      type={type}
      disabled={disabled === true || loading}
      aria-busy={loading ? true : undefined}
      className={`inline-flex items-center justify-center gap-2 px-4 py-2 ${variantClasses[variant]} ${block ? "w-full" : ""} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );

  // The stepped clip-path would clip a focus outline, so primary buttons sit
  // in an unclipped wrapper that draws the pink ring via :has(:focus-visible).
  if (variant === "primary") {
    return (
      <span className={`pixel-focus-ring ${block ? "block w-full" : "inline-block"}`}>
        {button}
      </span>
    );
  }
  return button;
}
