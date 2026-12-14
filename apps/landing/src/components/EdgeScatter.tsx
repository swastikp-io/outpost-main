import { useEffect, useRef } from "react";

export interface EdgeScatterProps {
  colors?: readonly string[];
  corner?: "top-right" | "top-left" | "bottom-right" | "bottom-left";
  squareSize?: number;
  seed?: number;
  className?: string;
}

/**
 * Deterministic corner-weighted scatter of crisp squares falling off from one corner.
 */
export function EdgeScatter({
  colors = ["#FFA25F", "#FFBCB2"],
  corner = "top-right",
  squareSize = 7,
  seed = 42,
  className = "",
}: EdgeScatterProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d");
    } catch {
      return;
    }
    if (!ctx) return;

    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width));
      const height = Math.max(1, Math.round(rect.height));

      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }

      ctx.clearRect(0, 0, width, height);

      const cols = Math.floor(width / squareSize);
      const rows = Math.floor(height / squareSize);

      let state = seed >>> 0;
      const rand = () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 4294967296;
      };

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const nx = corner.endsWith("right") ? 1 - (c + 0.5) / cols : (c + 0.5) / cols;
          const ny = corner.startsWith("bottom") ? 1 - (r + 0.5) / rows : (r + 0.5) / rows;
          const dist = Math.hypot(nx * 1.05, ny * 1.15);
          const density = Math.max(0, 1 - dist);
          const p = density * density * 0.72;

          if (rand() < p) {
            const colorIdx = Math.floor(rand() * colors.length);
            ctx.fillStyle = colors[colorIdx] ?? "#FFA25F";
            ctx.fillRect(c * squareSize, r * squareSize, squareSize - 1, squareSize - 1);
          } else {
            rand();
          }
        }
      }
    };

    draw();

    const resizeObserver =
      typeof window.ResizeObserver !== "undefined" ? new ResizeObserver(draw) : null;
    resizeObserver?.observe(canvas);

    return () => {
      resizeObserver?.disconnect();
    };
  }, [colors, corner, squareSize, seed]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none block h-full w-full ${className}`}
    />
  );
}
