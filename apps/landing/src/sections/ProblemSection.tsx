import { Reveal } from "../components/Reveal";
import { SectionHeader } from "../components/SectionEyebrow";
import { useInView } from "../hooks/useInView";

interface FragmentedTile {
  label: string;
  tag?: string;
  copy: string;
  posClass: string;
  tiltClass: string;
}

const FRAGMENTED_TILES: readonly FragmentedTile[] = [
  {
    label: "RESEARCH DOC",
    tag: "V?",
    copy: "Market sizing notes, last edited in August.",
    posClass: "md:col-start-1 md:row-start-1",
    tiltClass: "md:-rotate-2",
  },
  {
    label: "COMPETITOR SHEET",
    tag: "STALE",
    copy: "12 tabs. Nobody owns it.",
    posClass: "md:col-start-2 md:row-start-1 md:mt-2",
    tiltClass: "md:rotate-1",
  },
  {
    label: "CONTENT TOOL",
    tag: "OFF-BRAND",
    copy: "Generic posts, no positioning.",
    posClass: "md:col-start-1 md:row-start-2 md:ml-3",
    tiltClass: "md:rotate-2",
  },
  {
    label: "AI CHAT #41",
    tag: "NO MEMORY",
    copy: '"Remind me who our ICP is?"',
    posClass: "md:col-start-2 md:row-start-2",
    tiltClass: "md:-rotate-1",
  },
  {
    label: "BRAND DOC",
    tag: "2023",
    copy: "Outdated voice.",
    posClass: "md:col-start-1 md:row-start-3",
    tiltClass: "md:-rotate-2",
  },
  {
    label: "AI CHAT #42",
    tag: "NO MEMORY",
    copy: '"Who are our competitors again?"',
    posClass: "md:col-start-2 md:row-start-3",
    tiltClass: "md:rotate-1",
  },
  {
    label: "ANALYTICS",
    copy: "Numbers, no narrative.",
    posClass: "md:col-span-2 md:justify-self-end md:w-[46%]",
    tiltClass: "md:-rotate-1",
  },
];

const CONNECTED_NODES = [
  {
    title: "RESEARCH",
    copy: "Market & customer insight",
    scatterOffset: "lg:-translate-x-2 lg:-translate-y-2",
  },
  {
    title: "POSITIONING",
    copy: "One approved narrative",
    scatterOffset: "lg:translate-y-2",
  },
  {
    title: "CONTENT",
    copy: "On-message by default",
    scatterOffset: "lg:translate-x-2 lg:-translate-y-1",
  },
  {
    title: "CAMPAIGNS",
    copy: "Plans tied to the ICP",
    scatterOffset: "lg:-translate-x-2 lg:translate-y-2",
  },
  {
    title: "ANALYTICS",
    copy: "Results feed memory",
    scatterOffset: "lg:-translate-y-2",
  },
  {
    title: "CLAUDE",
    copy: "Remembers every decision",
    scatterOffset: "lg:translate-x-2 lg:translate-y-1",
  },
] as const;

const PAIN_POINTS = [
  {
    title: "Fragmented knowledge",
    copy: "Insights sit in the tool where they were found and die there.",
  },
  {
    title: "Repeated briefing",
    copy: "Every new AI conversation starts by re-explaining your company.",
  },
  {
    title: "Inconsistent messaging",
    copy: "Each channel drifts a little further from what you decided.",
  },
] as const;

export function ProblemSection() {
  const { ref: connectedRef, inView: connectedInView } = useInView({
    threshold: 0.25,
  });

  return (
    <section aria-labelledby="problem-heading" className="bg-cream text-ink py-20 lg:py-[140px]">
      <div className="mx-auto w-full max-w-[1440px] px-5 sm:px-8 lg:px-[100px]">
        <Reveal delayIndex={0}>
          <SectionHeader
            headingId="problem-heading"
            eyebrow="[02] THE PROBLEM"
            tone="light"
            title="Your marketing shouldn't start from zero every Monday."
            description="Research lives in one tool, positioning in a stale doc, content in another app, and every new AI chat asks who your customer is. The knowledge is there. It just never connects."
          />
        </Reveal>

        <div className="mt-14 grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Left Panel: Fragmented */}
          <Reveal delayIndex={1}>
            <div className="relative flex min-h-[560px] flex-col justify-between border border-dashed border-ink/25 bg-cream-2 p-6 sm:p-7">
              <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.08em] text-ink-muted">
                <span aria-hidden="true" className="h-2 w-2 bg-orange" />
                <span>TODAY · FRAGMENTED</span>
              </div>

              <div className="relative my-6">
                {/* Decorative broken dashed connectors with orange X marks on md+ */}
                <svg
                  aria-hidden="true"
                  viewBox="0 0 540 360"
                  className="pointer-events-none absolute inset-0 hidden h-full w-full md:block"
                >
                  <line
                    x1="210"
                    y1="56"
                    x2="295"
                    y2="56"
                    stroke="#D6D0BC"
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                  <text x="247" y="60" fill="#FF6B2C" fontSize="13" fontFamily="JetBrains Mono">
                    ×
                  </text>
                  <line
                    x1="230"
                    y1="168"
                    x2="285"
                    y2="168"
                    stroke="#D6D0BC"
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                  <text x="252" y="172" fill="#FF6B2C" fontSize="13" fontFamily="JetBrains Mono">
                    ×
                  </text>
                  <line
                    x1="315"
                    y1="210"
                    x2="315"
                    y2="245"
                    stroke="#D6D0BC"
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                  <text x="311" y="232" fill="#FF6B2C" fontSize="13" fontFamily="JetBrains Mono">
                    ×
                  </text>
                </svg>

                <div className="relative z-10 grid grid-cols-1 gap-3.5 md:grid-cols-2 md:gap-5">
                  {FRAGMENTED_TILES.map((tile) => (
                    <div
                      key={tile.label}
                      className={`border border-cream-line bg-cream p-3.5 ${tile.posClass} ${tile.tiltClass}`}
                    >
                      <div className="flex items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-[0.08em]">
                        <span className="text-ink-muted">{tile.label}</span>
                        {tile.tag && <span className="text-orange-text">{tile.tag}</span>}
                      </div>
                      <p className="mt-2 text-[13px] leading-[1.4] text-ink">{tile.copy}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-cream-line pt-4 font-mono text-[11px] text-ink-muted">
                <span>Context is re-explained in every tool.</span>
                <span className="uppercase tracking-[0.08em]">7 SOURCES · 0 SHARED</span>
              </div>
            </div>
          </Reveal>

          {/* Right Panel: Connected */}
          <Reveal delayIndex={2}>
            <div
              ref={connectedRef}
              className="relative flex min-h-[560px] flex-col justify-between border border-line bg-ink p-6 text-cream sm:p-7"
            >
              <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.08em] text-cream-muted">
                <span aria-hidden="true" className="h-2 w-2 bg-pink" />
                <span>WITH OUTPOST · CONNECTED</span>
              </div>

              <div className="relative my-6 flex flex-1 flex-col justify-between gap-5">
                {/* Orthogonal lines behind the connected grid */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-10 inset-y-12 hidden md:block"
                >
                  <div className="absolute top-0 bottom-0 left-1/2 w-px -translate-x-1/2 bg-line" />
                  <div className="absolute top-1/2 right-0 left-0 h-px -translate-y-1/2 bg-line" />
                  <div className="absolute top-0 bottom-0 left-[16%] w-px bg-line/70" />
                  <div className="absolute top-0 bottom-0 right-[16%] w-px bg-line/70" />
                </div>

                {/* Top 3 satellite cards */}
                <div className="relative z-10 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {CONNECTED_NODES.slice(0, 3).map((node) => (
                    <div
                      key={node.title}
                      className={`border border-line bg-ink-2 p-3.5 motion-safe:transition-transform motion-safe:duration-700 ${
                        connectedInView ? "translate-x-0 translate-y-0" : node.scatterOffset
                      }`}
                    >
                      <p className="font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                        {node.title}
                      </p>
                      <p className="mt-1.5 text-[13px] leading-[1.35] text-cream">{node.copy}</p>
                    </div>
                  ))}
                </div>

                {/* Central Cream Core */}
                <div className="relative z-10 flex items-center justify-center py-2">
                  <div className="relative border border-cream-line bg-cream px-8 py-5 text-center text-ink">
                    <span
                      aria-hidden="true"
                      className="absolute -top-1 left-1/2 h-2 w-2 -translate-x-1/2 bg-pink"
                    />
                    <span
                      aria-hidden="true"
                      className="absolute -bottom-1 left-1/2 h-2 w-2 -translate-x-1/2 bg-pink"
                    />
                    <span
                      aria-hidden="true"
                      className="absolute top-1/2 -left-1 h-2 w-2 -translate-y-1/2 bg-pink"
                    />
                    <span
                      aria-hidden="true"
                      className="absolute top-1/2 -right-1 h-2 w-2 -translate-y-1/2 bg-pink"
                    />
                    <p className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-muted">
                      OUTPOST
                    </p>
                    <p className="mt-1 font-display text-[20px] font-medium tracking-[-0.02em]">
                      One company context
                    </p>
                  </div>
                </div>

                {/* Bottom 3 satellite cards */}
                <div className="relative z-10 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {CONNECTED_NODES.slice(3, 6).map((node) => (
                    <div
                      key={node.title}
                      className={`border border-line bg-ink-2 p-3.5 motion-safe:transition-transform motion-safe:duration-700 ${
                        connectedInView ? "translate-x-0 translate-y-0" : node.scatterOffset
                      }`}
                    >
                      <p className="font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                        {node.title}
                      </p>
                      <p className="mt-1.5 text-[13px] leading-[1.35] text-cream">{node.copy}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4 font-mono text-[11px] text-cream-muted">
                <span>Every task builds on the last.</span>
                <span className="uppercase tracking-[0.08em]">1 CONTEXT · ALWAYS CURRENT</span>
              </div>
            </div>
          </Reveal>
        </div>

        {/* Bottom 3 pain points */}
        <div className="mt-12 grid grid-cols-1 gap-8 md:grid-cols-3">
          {PAIN_POINTS.map((item, idx) => (
            <Reveal key={item.title} delayIndex={idx} className="border-t border-cream-line pt-5">
              <h3 className="font-display text-[20px] font-medium tracking-[-0.02em] text-ink">
                {item.title}
              </h3>
              <p className="mt-2 text-[15px] leading-[23px] text-ink-muted">{item.copy}</p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}
