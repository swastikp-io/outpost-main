import type { ReactNode } from "react";
import { useInView } from "../hooks/useInView";

interface RevealProps {
  children: ReactNode;
  delayIndex?: number;
  className?: string;
}

/**
 * Staggers content entry (16px rise, 500ms cubic-bezier(.2,.7,.2,1), 60ms * index).
 */
export function Reveal({ children, delayIndex = 0, className = "" }: RevealProps) {
  const { ref, inView } = useInView();

  return (
    <div
      ref={ref}
      data-visible={inView ? "true" : "false"}
      style={{ transitionDelay: `${String(delayIndex * 60)}ms` }}
      className={`reveal-item ${className}`}
    >
      {children}
    </div>
  );
}
