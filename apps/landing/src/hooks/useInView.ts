import { useEffect, useRef, useState } from "react";

export interface UseInViewOptions {
  threshold?: number;
  rootMargin?: string;
  once?: boolean;
}

/**
 * Observes element intersection to trigger section entry animations without an animation library.
 * Falls back immediately to visible when IntersectionObserver is unavailable or reduced motion is enabled.
 */
export function useInView<T extends HTMLElement = HTMLDivElement>({
  threshold = 0.14,
  rootMargin = "0px 0px -40px 0px",
  once = true,
}: UseInViewOptions = {}) {
  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    if (typeof window.IntersectionObserver === "undefined") return true;
    if (typeof window.matchMedia === "function") {
      return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    }
    return false;
  });

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (typeof window === "undefined" || typeof window.IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }

    const mediaQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;

    if (mediaQuery?.matches) {
      setInView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setInView(true);
            if (once) {
              observer.disconnect();
            }
          } else if (!once) {
            setInView(false);
          }
        }
      },
      { threshold, rootMargin },
    );

    observer.observe(node);

    const handleMotionChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setInView(true);
        observer.disconnect();
      }
    };

    mediaQuery?.addEventListener("change", handleMotionChange);

    return () => {
      observer.disconnect();
      mediaQuery?.removeEventListener("change", handleMotionChange);
    };
  }, [threshold, rootMargin, once]);

  return { ref, inView };
}
