import { DitherField, type DitherBlob } from "../components/DitherField";
import { EdgeScatter } from "../components/EdgeScatter";
import { PixelButton } from "../components/PixelButton";
import { PixelMark } from "../components/PixelMark";
import { HeroClaudeWindow, HeroDashboardWindow } from "../components/ProductMockups";
import { Reveal } from "../components/Reveal";
import { SectionEyebrow } from "../components/SectionEyebrow";
import { dashboardLoginUrl, dashboardSignupUrl } from "../lib/dashboardUrl";

const HERO_BLOBS: readonly DitherBlob[] = [
  { x: 0.14, y: 0.86, radius: 0.44, color: "#FF6B2C", weight: 1.0 },
  { x: 0.34, y: 0.94, radius: 0.42, color: "#FF5EA9", weight: 0.9 },
  { x: 0.82, y: 0.18, radius: 0.56, color: "#FFA25F", weight: 1.05 },
  { x: 0.92, y: 0.48, radius: 0.48, color: "#FFBCB2", weight: 0.95 },
  { x: 0.72, y: 0.84, radius: 0.46, color: "#FF5EA9", weight: 0.95 },
];

const NAV_LINKS = [
  { label: "Product", href: "#showcase" },
  { label: "How it works", href: "#how" },
  { label: "Capabilities", href: "#capabilities" },
  { label: "Architecture", href: "#concept" },
] as const;

export function HeroHeader() {
  return (
    <header className="relative z-10 bg-ink text-cream">
      {/* Top-right corner-weighted scatter kept clear of copy */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-0 right-0 z-0 h-[210px] w-[280px] opacity-85 sm:w-[340px]"
      >
        <EdgeScatter corner="top-right" colors={["#FFA25F", "#FFBCB2"]} squareSize={7} seed={19} />
      </div>

      <div className="relative z-10 mx-auto flex h-[92px] w-full max-w-[1440px] items-center justify-between gap-4 px-5 sm:px-8 lg:px-[100px]">
        <a
          href="#"
          className="inline-flex items-center gap-2.5 text-cream"
          aria-label="Outpost home"
        >
          <PixelMark size={20} />
          <span className="font-display text-[20px] font-medium tracking-[-0.02em]">Outpost</span>
        </a>

        <nav aria-label="Primary" className="hidden items-center gap-7 md:flex">
          {NAV_LINKS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="text-[14px] text-cream-muted transition-colors hover:text-cream"
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-4 sm:gap-5">
          <a
            href={dashboardLoginUrl}
            className="text-[14px] font-medium text-cream-muted transition-colors hover:text-cream"
          >
            Log in
          </a>
          <PixelButton variant="cream" size="sm" href={dashboardSignupUrl}>
            Sign up
          </PixelButton>
        </div>
      </div>
    </header>
  );
}

export function HeroSection() {
  return (
    <section aria-labelledby="hero-heading" className="relative overflow-hidden bg-ink text-cream">
      <div className="relative z-10 mx-auto w-full max-w-[1440px] px-5 pt-10 pb-20 sm:px-8 lg:px-[100px] lg:pt-14 lg:pb-[140px]">
        <nav
          aria-label="Mobile quick links"
          className="mb-8 flex flex-wrap gap-x-5 gap-y-2 border-b border-line pb-4 md:hidden"
        >
          {NAV_LINKS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="text-[13px] text-cream-muted transition-colors hover:text-cream"
            >
              {item.label}
            </a>
          ))}
        </nav>

        <Reveal delayIndex={0}>
          <SectionEyebrow label="GTM OPERATING SYSTEM · BUILT FOR CLAUDE DESKTOP" tone="dark" />
        </Reveal>

        <div className="mt-5 flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between lg:gap-10">
          <Reveal delayIndex={1} className="max-w-[820px]">
            <h1
              id="hero-heading"
              tabIndex={-1}
              className="font-display text-[48px] leading-[1.0] font-medium tracking-[-0.035em] text-cream sm:text-[68px] lg:text-[92px] lg:leading-[88px]"
            >
              Your entire GTM function. <span className="text-pink">One intelligent outpost.</span>
            </h1>
          </Reveal>

          <Reveal delayIndex={2} className="max-w-[380px] shrink-0">
            <p className="text-[16px] leading-[1.6] text-cream-muted lg:text-[18px] lg:leading-[28px]">
              Outpost gives Claude the context, memory, and specialist capabilities to help your
              company understand its market, sharpen its positioning, and build repeatable
              distribution.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-6">
              <PixelButton variant="orange" href={dashboardSignupUrl} trailingSquare>
                Sign up
              </PixelButton>
              <a
                href={dashboardLoginUrl}
                className="inline-flex items-center gap-1.5 border-b border-line pb-1 text-[14px] text-cream transition-colors hover:border-cream"
              >
                <span>Log in</span>
                <span aria-hidden="true">→</span>
              </a>
              <a
                href="#how"
                className="inline-flex items-center gap-1.5 border-b border-line pb-1 text-[14px] text-cream transition-colors hover:border-cream"
              >
                <span>Explore how it works</span>
                <span aria-hidden="true">↓</span>
              </a>
            </div>
          </Reveal>
        </div>

        {/* Hero 1240x700 dithered stage */}
        <Reveal delayIndex={3} className="mt-14 lg:mt-16">
          <div className="relative overflow-hidden border border-line bg-ink-2 md:aspect-[1240/700] xl:h-[700px] xl:aspect-auto">
            <div className="absolute inset-0">
              <DitherField blobs={HERO_BLOBS} cellSize={10} />
            </div>

            <div className="relative z-10 flex h-full flex-col justify-between p-4 sm:p-7 lg:p-9">
              <div className="flex items-center justify-between">
                <div className="inline-flex items-center gap-2 bg-ink/85 px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.08em] text-cream">
                  <span aria-hidden="true" className="h-2 w-2 bg-pink" />
                  <span>OUTPOST DASHBOARD</span>
                </div>
                <div className="hidden items-center gap-2 bg-ink px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.08em] text-cream md:inline-flex">
                  <span aria-hidden="true" className="h-2 w-2 bg-orange" />
                  <span>CLAUDE DESKTOP</span>
                </div>
              </div>

              {/* Desktop & tablet overlapping surfaces; single stacked window on mobile 390px */}
              <div className="relative mt-4 flex-1 md:mt-3">
                <div className="md:w-[70%] lg:w-[68%]">
                  <HeroDashboardWindow />
                </div>

                <div className="hidden md:block md:absolute md:right-0 md:bottom-8 md:w-[43%] lg:bottom-9 lg:w-[41%]">
                  <HeroClaudeWindow />
                </div>
              </div>

              <div className="mt-5 flex justify-center md:mt-0">
                <div className="inline-flex items-center gap-2 bg-pink px-4 py-1.5 font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-ink pixel-step-sm">
                  <span aria-hidden="true" className="h-2 w-2 bg-ink" />
                  <span>ONE COMPANY CONTEXT · SHARED OVER REMOTE MCP</span>
                </div>
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}