import type { ButtonHTMLAttributes, AnchorHTMLAttributes, ReactNode } from "react";

interface PixelButtonBaseProps {
  variant?: "orange" | "cream";
  size?: "md" | "sm";
  trailingSquare?: boolean;
  children: ReactNode;
  className?: string;
}

type PixelLinkProps = PixelButtonBaseProps &
  AnchorHTMLAttributes<HTMLAnchorElement> & {
    href: string;
  };

type PixelNativeButtonProps = PixelButtonBaseProps &
  ButtonHTMLAttributes<HTMLButtonElement> & {
    href?: undefined;
  };

export type PixelButtonProps = PixelLinkProps | PixelNativeButtonProps;

const VARIANT_CLASSES: Record<"orange" | "cream", string> = {
  orange: "bg-orange text-ink hover:bg-orange-hover",
  cream: "bg-cream text-ink hover:bg-cream-2",
};

const SIZE_CLASSES: Record<"md" | "sm", string> = {
  md: "h-[54px] px-7 text-[15px] font-medium pixel-step",
  sm: "h-10 px-5 text-[13px] font-medium pixel-step-sm",
};

/**
 * Stepped-corner pixel CTA button.
 * Wraps the clipped interactive element inside an unclipped focus-ring container
 * so the 2px pink focus outline is never clipped by clip-path.
 */
export function PixelButton(props: PixelButtonProps) {
  const {
    variant = "orange",
    size = "md",
    trailingSquare = false,
    children,
    className = "",
  } = props;

  const content = (
    <>
      <span>{children}</span>
      {trailingSquare && (
        <span
          aria-hidden="true"
          className="inline-block h-1.5 w-1.5 bg-current motion-safe:transition-transform motion-safe:duration-200 group-hover:translate-x-[3px]"
        />
      )}
    </>
  );

  const innerClasses = `group inline-flex items-center justify-center gap-2.5 whitespace-nowrap tracking-[-0.01em] transition-colors duration-150 ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`;

  if (props.href !== undefined) {
    const {
      variant: _v,
      size: _s,
      trailingSquare: _t,
      children: _c,
      className: _cn,
      href,
      ...anchorProps
    } = props;

    return (
      <span className="pixel-focus-ring inline-block">
        <a href={href} className={innerClasses} {...anchorProps}>
          {content}
        </a>
      </span>
    );
  }

  const {
    variant: _v,
    size: _s,
    trailingSquare: _t,
    children: _c,
    className: _cn,
    type = "button",
    ...buttonProps
  } = props;

  return (
    <span className="pixel-focus-ring inline-block">
      <button type={type} className={innerClasses} {...buttonProps}>
        {content}
      </button>
    </span>
  );
}
