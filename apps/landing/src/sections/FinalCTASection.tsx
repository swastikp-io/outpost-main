import { DitherField, type DitherBlob } from "../components/DitherField";
import { PixelButton } from "../components/PixelButton";
import { Reveal } from "../components/Reveal";
import { SectionEyebrow } from "../components/SectionEyebrow";
import { dashboardLoginUrl, dashboardSignupUrl } from "../lib/dashboardUrl";

const CTA_BLOBS: readonly DitherBlob[] = [
  { x: 0.08, y: 0.12, radius: 0.44, color: "#FF5EA9", weight: 1.05 },
  { x: 0.14, y: 0.34, radius: 0.4, color: "#FFA25F", weight: 0.9 },
  { x: 0.92, y: 0.16, radius: 0.44, color: "#FFA25F", weight: 1.0 },
  { x: 0.88, y: 0.86, radius: 0.46, color: "#FF6B2C", weight: 1.05 },
  { x: 0.1, y: 0.88, radius: 0.42, color: "#FF6B2C", weight: 0.95 },
];

export function FinalCTASection() {
  return (
    <section
      id="cta"
      aria-labelledby="cta-heading"
      className="relative flex min-h-[620px] items-center justify-center overflow-hidden bg-ink text-cream py-20 lg:min-h-[720px] lg:py-[140px]"
    >
      {/* Full-bleed dither field */}
      <div className="absolute inset-0">
        <DitherField blobs={CTA_BLOBS} cellSize={10} />
      </div>

      {/* Radial ink scrim ensuring >= 4.5:1 text contrast over the dither field */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse 68% 66% at 50% 50%, rgba(34,31,35,0.95) 0%, rgba(34,31,35,0.82) 56%, rgba(34,31,35,0.25) 100%)",
        }}
      />

      <div className="relative z-10 mx-auto w-full max-w-[780px] px-5 text-center sm:px-8">
        <Reveal delayIndex={0}>
          <SectionEyebrow label="GET STARTED" tone="dark" />
        </Reveal>

        <Reveal delayIndex={1}>
          <h2
            id="cta-heading"
            className="mt-5 font-display text-[36px] leading-[1.05] font-medium tracking-[-0.035em] text-cream sm:text-[56px] lg:text-[76px] lg:leading-[76px]"
          >
            Build your next growth system with Outpost.
          </h2>
        </Reveal>

        <Reveal delayIndex={2}>
          <p className="mx-auto mt-6 max-w-[540px] text-[16px] leading-[1.6] text-cream-muted lg:text-[18px] lg:leading-[28px]">
            Give your company the context, intelligence, and marketing capabilities it needs to move
            from strategy to execution.
          </p>
        </Reveal>

        <Reveal delayIndex={3} className="mx-auto mt-10 max-w-[540px]">
          <div className="flex flex-col items-center justify-center gap-3 sm:flex-row sm:gap-4">
            <PixelButton
              variant="orange"
              href={dashboardSignupUrl}
              trailingSquare
              className="w-full sm:w-auto"
            >
              Sign up
            </PixelButton>
            <PixelButton variant="cream" href={dashboardLoginUrl} className="w-full sm:w-auto">
              Log in
            </PixelButton>
          </div>

          <p className="mt-4 font-mono text-[11px] uppercase tracking-[0.08em] text-cream-muted">
            WORKS WITH CLAUDE DESKTOP · ACCOUNTS ARE MANAGED IN THE DASHBOARD
          </p>
        </Reveal>
      </div>
    </section>
  );
}