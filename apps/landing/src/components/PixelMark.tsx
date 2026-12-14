import { useMemo } from "react";

export type CapabilityIconName =
  | "market"
  | "positioning"
  | "technical"
  | "storytelling"
  | "gtm"
  | "community"
  | "growth"
  | "revenue"
  | "analytics"
  | "claudeWindow";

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

interface IconGridSpec {
  rows: readonly string[];
}

const CAPABILITY_ICON_GRIDS: Record<CapabilityIconName, IconGridSpec> = {
  // 01: Magnifying glass
  market: {
    rows: [".KKKK..", "K....K.", "K.P..K.", "K....K.", ".KKKKK.", "....KK.", ".....KK"],
  },
  // 02: Positioning crosshair
  positioning: {
    rows: ["...K...", "..K.K..", ".K...K.", "K..P..K", ".K...K.", "..K.K..", "...K..."],
  },
  // 08: AI chip
  technical: {
    rows: [".K.K.K.", "KKKKKKK", ".K...K.", "KK.P.KK", ".K...K.", "KKKKKKK", ".K.K.K."],
  },
  // 03: Editorial quotation marks
  storytelling: {
    rows: [".......", ".KK.KK.", ".KK.PK.", "..K..K.", ".K..K..", ".......", "......."],
  },
  // 04: GTM directional compass arrow
  gtm: {
    rows: ["...K...", "...KK..", "KKKKPK.", "KKKKKKK", "KKKKKK.", "...KK..", "...K..."],
  },
  // 07: Community network nodes
  community: {
    rows: ["...KK..", "...PK..", "..K..K.", ".K....K", "KK...KK", "KK...KK", "......."],
  },
  // 05: Ascending growth staircase
  growth: {
    rows: ["......K", ".....PK", "....KKK", "...KKKK", "..KKKKK", ".KKKKKK", "KKKKKKK"],
  },
  // 06: B2B funnel
  revenue: {
    rows: ["KKKKKKK", ".KKKKK.", "..KKK..", "...P...", "...K...", "...K...", "..KKK.."],
  },
  // 09: Marketing analytics sparkline
  analytics: {
    rows: ["......P", ".....K.", "..K.K..", ".K.K...", "K......", ".......", "KKKKKKK"],
  },
  // Claude Desktop terminal/window mark
  claudeWindow: {
    rows: ["KKKKKKK", "K.....K", "K.KKK.K", "K.....K", "K.KK..K", "KK...KK", ".KKKKK."],
  },
};

interface PixelIconProps {
  name: CapabilityIconName;
  size?: number;
  inkColor?: string;
  accentColor?: string;
  className?: string;
}

/**
 * 7x7 pixel SVG icon with crisp edges and a single accent pixel.
 */
export function PixelIcon({
  name,
  size = 24,
  inkColor = "#221F23",
  accentColor = "#FF5EA9",
  className = "",
}: PixelIconProps) {
  const spec = CAPABILITY_ICON_GRIDS[name];

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 7 7"
      shapeRendering="crispEdges"
      className={className}
      aria-hidden="true"
    >
      {spec.rows.map((row, y) =>
        Array.from(row).map((cell, x) => {
          if (cell === ".") return null;
          return (
            <rect
              key={`${String(x)}-${String(y)}`}
              x={x}
              y={y}
              width={1}
              height={1}
              fill={cell === "P" ? accentColor : inkColor}
            />
          );
        }),
      )}
    </svg>
  );
}

/**
 * Pixel bitmap definition for the full-width dithered "Outpost" footer wordmark.
 * Each glyph is drawn on a crisp 16-row matrix, then rendered with a horizontal
 * pink -> orange -> peach gradient and shrinking square sizes at the baseline.
 */
const WORDMARK_GLYPHS: Record<string, readonly string[]> = {
  O: [
    "...██████...",
    "..████████..",
    ".██████████.",
    "████....████",
    "███......███",
    "███......███",
    "███......███",
    "███......███",
    "███......███",
    "███......███",
    "███......███",
    "███......███",
    "████....████",
    ".██████████.",
    "..████████..",
    "...██████...",
  ],
  u: [
    "............",
    "............",
    "............",
    "............",
    "███......███",
    "███......███",
    "███......███",
    "███......███",
    "███......███",
    "███......███",
    "███......███",
    "███......███",
    "████....████",
    ".███████████",
    "..██████.███",
    "............",
  ],
  t: [
    "....███.....",
    "....███.....",
    "....███.....",
    "....███.....",
    "██████████..",
    "██████████..",
    "....███.....",
    "....███.....",
    "....███.....",
    "....███.....",
    "....███.....",
    "....███.....",
    "....████....",
    ".....██████.",
    "......█████.",
    "............",
  ],
  p: [
    "............",
    "............",
    "............",
    "............",
    "███.██████..",
    "███████████.",
    "████....████",
    "███......███",
    "███......███",
    "███......███",
    "███......███",
    "████....████",
    "███████████.",
    "███.██████..",
    "███.........",
    "███.........",
    "███.........",
    "███.........",
  ],
  o: [
    "............",
    "............",
    "............",
    "............",
    "..████████..",
    ".██████████.",
    "████....████",
    "███......███",
    "███......███",
    "███......███",
    "███......███",
    "███......███",
    "████....████",
    ".██████████.",
    "..████████..",
    "............",
  ],
  s: [
    "............",
    "............",
    "............",
    "............",
    "..████████..",
    ".██████████.",
    "███......███",
    "████........",
    ".████████...",
    "..█████████.",
    "........████",
    "███......███",
    "████....████",
    ".██████████.",
    "..████████..",
    "............",
  ],
};

function interpolateHexColor(hexA: string, hexB: string, t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const a = parseInt(hexA.slice(1), 16);
  const b = parseInt(hexB.slice(1), 16);
  const ar = (a >> 16) & 255;
  const ag = (a >> 8) & 255;
  const ab = a & 255;
  const br = (b >> 16) & 255;
  const bg = (b >> 8) & 255;
  const bb = b & 255;
  const r = Math.round(ar + (br - ar) * clamped);
  const g = Math.round(ag + (bg - ag) * clamped);
  const bl = Math.round(ab + (bb - ab) * clamped);
  return `#${((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1)}`;
}

function getWordmarkColor(progress: number): string {
  if (progress < 0.45) {
    return interpolateHexColor("#FF5EA9", "#FF6B2C", progress / 0.45);
  }
  return interpolateHexColor("#FF6B2C", "#FFA25F", (progress - 0.45) / 0.55);
}

/**
 * Full-width dithered "Outpost" wordmark SVG (pink -> orange -> peach),
 * with crisp grid squares shrinking near the baseline.
 */
export function DitheredWordmark({ className = "" }: { className?: string }) {
  const wordmark = useMemo(() => {
    const letters = ["O", "u", "t", "p", "o", "s", "t"] as const;
    const cell = 10;
    const gapCols = 2;
    const totalRows = 18;
    const rects: { x: number; y: number; size: number; fill: string }[] = [];

    let cursorX = 0;
    const totalCols = letters.reduce((sum, ch, idx) => {
      const glyph = WORDMARK_GLYPHS[ch];
      const w = glyph?.[0]?.length ?? 10;
      return sum + w + (idx < letters.length - 1 ? gapCols : 0);
    }, 0);

    for (const ch of letters) {
      const glyph = WORDMARK_GLYPHS[ch] ?? [];
      const glyphCols = glyph[0]?.length ?? 0;

      for (let row = 0; row < glyph.length; row++) {
        const line = glyph[row] ?? "";
        for (let col = 0; col < line.length; col++) {
          if (line[col] !== "█") continue;

          const globalCol = cursorX + col;
          const t = totalCols > 1 ? globalCol / (totalCols - 1) : 0;
          const fill = getWordmarkColor(t);

          // Baseline dither fade: shrink square size across bottom rows
          let squareRatio = 0.84;
          if (row >= 12) {
            const ditherPattern = (globalCol + row) % 2 === 0;
            if (row === 12) squareRatio = ditherPattern ? 0.72 : 0.62;
            else if (row === 13) squareRatio = ditherPattern ? 0.56 : 0.46;
            else if (row === 14) squareRatio = ditherPattern ? 0.42 : 0.32;
            else if (row >= 15) squareRatio = ditherPattern ? 0.3 : 0.22;
          }

          const size = Number((cell * squareRatio).toFixed(2));
          const offset = (cell - size) / 2;

          rects.push({
            x: Number((globalCol * cell + offset).toFixed(2)),
            y: Number((row * cell + offset).toFixed(2)),
            size,
            fill,
          });
        }
      }
      cursorX += glyphCols + gapCols;
    }

    return {
      width: totalCols * cell,
      height: totalRows * cell,
      rects,
    };
  }, []);

  return (
    <svg
      viewBox={`0 0 ${String(wordmark.width)} ${String(wordmark.height)}`}
      className={`w-full h-auto block select-none ${className}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label="Outpost"
    >
      {wordmark.rects.map((rect, idx) => (
        <rect
          key={idx}
          x={rect.x}
          y={rect.y}
          width={rect.size}
          height={rect.size}
          fill={rect.fill}
        />
      ))}
    </svg>
  );
}