interface PixelMarkProps {
  className?: string;
  size?: number;
  color?: string;
  label?: string;
}

/**
 * 5x5 pixel flag on a post, rendered with crispEdges.
 */
export function PixelMark({ className = "", size = 20, color = "#FF5EA9", label }: PixelMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 5 5"
      shapeRendering="crispEdges"
      fill="none"
      className={className}
      aria-hidden={label ? undefined : true}
      role={label ? "img" : undefined}
      aria-label={label}
    >
      <path fill={color} d="M0 0h5v2H3v1H1v2H0V0z" />
    </svg>
  );
}

export type PixelScatterCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

interface PixelScatterProps {
  corner?: PixelScatterCorner;
  seed?: number;
  className?: string;
}

const SCATTER_COLORS = ["#FFA25F", "#FFBCB2", "#FF5EA9", "#FF6B2C"] as const;
const SCATTER_COLS = 28;
const SCATTER_ROWS = 21;

/**
 * Deterministic corner-weighted scatter of crisp squares that fall off from
 * one corner. Purely decorative: always aria-hidden with no pointer events.
 */
export function PixelScatter({
  corner = "top-right",
  seed = 42,
  className = "",
}: PixelScatterProps) {
  let state = seed >>> 0;
  const rand = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };

  const rects: { x: number; y: number; fill: string }[] = [];
  for (let r = 0; r < SCATTER_ROWS; r++) {
    for (let c = 0; c < SCATTER_COLS; c++) {
      const nx = corner.endsWith("right") ? 1 - (c + 0.5) / SCATTER_COLS : (c + 0.5) / SCATTER_COLS;
      const ny = corner.startsWith("bottom")
        ? 1 - (r + 0.5) / SCATTER_ROWS
        : (r + 0.5) / SCATTER_ROWS;
      const dist = Math.hypot(nx * 1.05, ny * 1.15);
      const density = Math.max(0, 1 - dist);
      if (rand() < density * density * 0.72) {
        const colorIdx = Math.floor(rand() * SCATTER_COLORS.length);
        rects.push({ x: c, y: r, fill: SCATTER_COLORS[colorIdx] ?? "#FFA25F" });
      } else {
        rand();
      }
    }
  }

  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${String(SCATTER_COLS)} ${String(SCATTER_ROWS)}`}
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
      className={`pointer-events-none block h-full w-full ${className}`}
    >
      {rects.map((rect, index) => (
        <rect key={index} x={rect.x} y={rect.y} width={0.82} height={0.82} fill={rect.fill} />
      ))}
    </svg>
  );
}
