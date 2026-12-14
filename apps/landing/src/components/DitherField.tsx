import { useEffect, useRef } from "react";

export interface DitherBlob {
  x: number;
  y: number;
  radius: number;
  color: string;
  weight?: number;
}

export interface DitherFieldProps {
  blobs: readonly DitherBlob[];
  paletteStops?: readonly string[];
  cellSize?: number;
  backgroundColor?: string;
  className?: string;
}

const DEFAULT_PALETTE_STOPS = [
  "#221F23",
  "#5B2E1E",
  "#FF6B2C",
  "#FFA25F",
  "#FFBCB2",
  "#FF5EA9",
] as const;

const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
] as const;

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  const c = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * c),
    Math.round(a[1] + (b[1] - a[1]) * c),
    Math.round(a[2] + (b[2] - a[2]) * c),
  ];
}

function createGrainPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  const grainCanvas = document.createElement("canvas");
  grainCanvas.width = 96;
  grainCanvas.height = 96;
  const gctx = grainCanvas.getContext("2d");
  if (!gctx) return null;

  const image = gctx.createImageData(96, 96);
  let seed = 1337;
  for (let i = 0; i < image.data.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const v = (seed >>> 24) & 255;
    image.data[i] = v;
    image.data[i + 1] = v;
    image.data[i + 2] = v;
    image.data[i + 3] = 255;
  }
  gctx.putImageData(image, 0, 0);
  return ctx.createPattern(grainCanvas, "repeat");
}

/**
 * Canvas field with a blurred smooth core, a Bayer 4x4 ordered-dithered square band
 * along the transitions, and 7% film grain. Slowly drifts blobs (+/-2% over 12s) and pauses
 * automatically under prefers-reduced-motion or when scrolled offscreen.
 */
export function DitherField({
  blobs,
  paletteStops = DEFAULT_PALETTE_STOPS,
  cellSize = 9,
  backgroundColor = "#221F23",
  className = "",
}: DitherFieldProps) {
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

    const parsedStops = (paletteStops.length >= 4 ? paletteStops : DEFAULT_PALETTE_STOPS).map(
      parseHexRgb,
    );
    const brownRgb = parsedStops[1] ?? parseHexRgb("#5B2E1E");
    const orangeRgb = parsedStops[2] ?? parseHexRgb("#FF6B2C");
    const peachRgb = parsedStops[3] ?? parseHexRgb("#FFA25F");

    const parsedBlobs = blobs.map((b, idx) => ({
      ...b,
      rgb: parseHexRgb(b.color),
      weight: b.weight ?? 1,
      phase: idx * 1.73,
    }));

    const grainPattern = createGrainPattern(ctx);
    const coreCanvas = document.createElement("canvas");
    const coreCtx = coreCanvas.getContext("2d");

    const motionQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    let prefersReduced = motionQuery?.matches ?? false;
    let isVisible = true;
    let frameId = 0;
    let lastDrawTime = 0;
    const startTime = performance.now();

    const draw = (now: number) => {
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width));
      const height = Math.max(1, Math.round(rect.height));

      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        coreCanvas.width = width;
        coreCanvas.height = height;
      }

      const elapsedSec = prefersReduced ? 0 : (now - startTime) / 1000;
      const cycle = (elapsedSec * Math.PI * 2) / 12;

      const activeBlobs = parsedBlobs.map((b) => {
        const dx = prefersReduced ? 0 : Math.sin(cycle + b.phase) * 0.02;
        const dy = prefersReduced ? 0 : Math.cos(cycle * 0.85 + b.phase) * 0.02;
        return {
          cx: (b.x + dx) * width,
          cy: (b.y + dy) * height,
          r: b.radius * Math.max(width, height),
          rgb: b.rgb,
          weight: b.weight,
        };
      });

      // 1. Base background
      ctx.fillStyle = backgroundColor;
      ctx.fillRect(0, 0, width, height);

      // 2. Smooth blurred core offscreen buffer for intense regions
      if (coreCtx) {
        coreCtx.clearRect(0, 0, width, height);
        for (const blob of activeBlobs) {
          const grad = coreCtx.createRadialGradient(
            blob.cx,
            blob.cy,
            0,
            blob.cx,
            blob.cy,
            blob.r * 0.82,
          );
          grad.addColorStop(
            0,
            `rgba(${String(blob.rgb[0])}, ${String(blob.rgb[1])}, ${String(blob.rgb[2])}, 0.96)`,
          );
          grad.addColorStop(
            0.48,
            `rgba(${String(peachRgb[0])}, ${String(peachRgb[1])}, ${String(peachRgb[2])}, 0.78)`,
          );
          grad.addColorStop(1, "rgba(34, 31, 35, 0)");
          coreCtx.fillStyle = grad;
          coreCtx.fillRect(0, 0, width, height);
        }
      }

      // 3. Bayer 4x4 dithered square grid across transition bands
      const cols = Math.ceil(width / cellSize);
      const rows = Math.ceil(height / cellSize);

      for (let gy = 0; gy < rows; gy++) {
        const py = (gy + 0.5) * cellSize;
        const bayerRow = BAYER_4X4[gy & 3] ?? BAYER_4X4[0];
        for (let gx = 0; gx < cols; gx++) {
          const px = (gx + 0.5) * cellSize;

          let field = 0;
          let rAccum = 0;
          let gAccum = 0;
          let bAccum = 0;
          let weightSum = 0;

          for (const blob of activeBlobs) {
            const dx = px - blob.cx;
            const dy = py - blob.cy;
            const dist = Math.hypot(dx, dy);
            if (dist >= blob.r) continue;
            const norm = 1 - dist / blob.r;
            const contrib = norm * norm * blob.weight;
            field = Math.min(1.25, field + contrib);
            rAccum += blob.rgb[0] * contrib;
            gAccum += blob.rgb[1] * contrib;
            bAccum += blob.rgb[2] * contrib;
            weightSum += contrib;
          }

          if (field <= 0.05) continue;

          if (field >= 0.72) {
            // Smooth core cell: blend smoothly with radial core
            const domRgb: [number, number, number] =
              weightSum > 0
                ? [
                    Math.round(rAccum / weightSum),
                    Math.round(gAccum / weightSum),
                    Math.round(bAccum / weightSum),
                  ]
                : peachRgb;
            const coreMix = mixRgb(peachRgb, domRgb, Math.min(1, (field - 0.72) * 2.2));
            ctx.fillStyle = `rgb(${String(coreMix[0])}, ${String(coreMix[1])}, ${String(coreMix[2])})`;
            ctx.fillRect(gx * cellSize, gy * cellSize, cellSize, cellSize);
            continue;
          }

          // Bayer 4x4 dithered band (0.05 < field < 0.72)
          const threshold = ((bayerRow[gx & 3] ?? 0) + 0.5) / 16;
          const bandProgress = (field - 0.05) / 0.67;

          if (bandProgress > threshold) {
            const sqColor =
              bandProgress < 0.34
                ? brownRgb
                : bandProgress < 0.68
                  ? orangeRgb
                  : mixRgb(orangeRgb, peachRgb, (bandProgress - 0.68) / 0.32);
            ctx.fillStyle = `rgb(${String(sqColor[0])}, ${String(sqColor[1])}, ${String(sqColor[2])})`;
            const inset = cellSize >= 8 ? 1 : 0;
            ctx.fillRect(gx * cellSize, gy * cellSize, cellSize - inset, cellSize - inset);
          }
        }
      }

      // Soften core transitions cleanly on top
      if (coreCanvas.width > 0 && coreCtx) {
        ctx.save();
        ctx.globalAlpha = 0.45;
        ctx.filter = "blur(18px)";
        ctx.drawImage(coreCanvas, 0, 0);
        ctx.restore();
      }

      // 4. 7% grain overlay
      if (grainPattern) {
        ctx.save();
        ctx.globalAlpha = 0.07;
        ctx.fillStyle = grainPattern;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }
    };

    const tick = (now: number) => {
      if (!isVisible || prefersReduced) {
        frameId = 0;
        return;
      }
      // Re-render smoothly at ~15fps for low-overhead ambient drift
      if (now - lastDrawTime >= 66) {
        draw(now);
        lastDrawTime = now;
      }
      frameId = requestAnimationFrame(tick);
    };

    draw(startTime);

    const observer =
      typeof window.IntersectionObserver !== "undefined"
        ? new IntersectionObserver((entries) => {
            const entry = entries[0];
            if (!entry) return;
            isVisible = entry.isIntersecting;
            if (isVisible && !prefersReduced && frameId === 0) {
              frameId = requestAnimationFrame(tick);
            }
          })
        : null;

    observer?.observe(canvas);

    const resizeObserver =
      typeof window.ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            draw(performance.now());
          })
        : null;
    resizeObserver?.observe(canvas);

    if (!prefersReduced) {
      frameId = requestAnimationFrame(tick);
    }

    const handleMotionChange = (event: MediaQueryListEvent) => {
      prefersReduced = event.matches;
      draw(performance.now());
      if (!prefersReduced && isVisible && frameId === 0) {
        frameId = requestAnimationFrame(tick);
      }
    };

    motionQuery?.addEventListener("change", handleMotionChange);

    return () => {
      if (frameId !== 0) cancelAnimationFrame(frameId);
      observer?.disconnect();
      resizeObserver?.disconnect();
      motionQuery?.removeEventListener("change", handleMotionChange);
    };
  }, [blobs, paletteStops, cellSize, backgroundColor]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none block h-full w-full ${className}`}
    />
  );
}
