import { EdgeScatter } from "../components/EdgeScatter";
import { Reveal } from "../components/Reveal";
import { SectionHeader } from "../components/SectionEyebrow";

interface NotchCoord {
  style: string;
}

interface OutcomeItem {
  code: string;
  title: string;
  description: string;
  outerNotches: readonly NotchCoord[];
  innerCuts: readonly NotchCoord[];
}

const OUTCOMES: readonly OutcomeItem[] = [
  {
    code: "01 — UNDERSTAND",
    title: "See emerging market opportunities",
    description: "Spot openings competitors haven't claimed.",
    outerNotches: [
      { style: "-top-4 left-0" },
      { style: "-top-4 right-10" },
      { style: "top-8 -right-4" },
      { style: "-bottom-4 left-8" },
      { style: "-bottom-4 right-0" },
    ],
    innerCuts: [
      { style: "top-0 left-8" },
      { style: "bottom-0 left-0" },
      { style: "bottom-12 right-0" },
    ],
  },
  {
    code: "02 — EXPLAIN",
    title: "Communicate complex products clearly",
    description: "Technical depth, translated for buyers.",
    outerNotches: [
      { style: "-top-4 left-6" },
      { style: "-top-4 right-0" },
      { style: "bottom-6 -left-4" },
      { style: "-bottom-4 left-12" },
    ],
    innerCuts: [
      { style: "top-0 right-12" },
      { style: "bottom-0 right-6" },
      { style: "top-10 left-0" },
    ],
  },
  {
    code: "03 — DIFFERENTIATE",
    title: "Build positioning that holds",
    description: "One narrative, applied everywhere.",
    outerNotches: [
      { style: "-top-4 left-0" },
      { style: "-top-4 right-14" },
      { style: "top-10 -right-4" },
      { style: "-bottom-4 left-4" },
      { style: "bottom-0 -right-4" },
    ],
    innerCuts: [{ style: "top-0 right-4" }, { style: "bottom-0 left-14" }],
  },
  {
    code: "04 — DISTRIBUTE",
    title: "Establish repeatable distribution",
    description: "Channels that compound instead of reset.",
    outerNotches: [
      { style: "-top-4 left-0" },
      { style: "top-12 -left-4" },
      { style: "-bottom-4 left-10" },
      { style: "-bottom-4 right-8" },
    ],
    innerCuts: [
      { style: "top-0 right-8" },
      { style: "bottom-0 left-0" },
      { style: "top-8 right-0" },
    ],
  },
  {
    code: "05 — ACQUIRE",
    title: "Improve customer acquisition",
    description: "Experiments grounded in your ICP.",
    outerNotches: [
      { style: "-top-4 left-10" },
      { style: "-top-4 right-2" },
      { style: "bottom-10 -left-4" },
      { style: "-bottom-4 right-14" },
    ],
    innerCuts: [
      { style: "top-0 left-0" },
      { style: "bottom-0 right-0" },
      { style: "bottom-8 right-0" },
    ],
  },
  {
    code: "06 — MEASURE",
    title: "Track adoption and revenue",
    description: "Marketing tied to pipeline and retention.",
    outerNotches: [
      { style: "-top-4 left-4" },
      { style: "-top-4 right-10" },
      { style: "bottom-4 -right-4" },
      { style: "-bottom-4 left-14" },
    ],
    innerCuts: [
      { style: "top-0 right-0" },
      { style: "bottom-0 left-4" },
      { style: "top-12 left-0" },
    ],
  },
];

export function OutcomesSection() {
  return (
    <section
      id="outcomes"
      aria-labelledby="outcomes-heading"
      className="relative overflow-hidden bg-orange text-ink py-20 lg:py-[140px]"
    >
      {/* Cream edge scatter top-right, kept clear of copy */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-0 right-0 z-0 h-[230px] w-[280px] opacity-90 sm:w-[340px]"
      >
        <EdgeScatter corner="top-right" colors={["#FAF6E4", "#F2EDD7"]} squareSize={7} seed={91} />
      </div>

      <div className="relative z-10 mx-auto w-full max-w-[1440px] px-5 sm:px-8 lg:px-[100px]">
        <Reveal delayIndex={0}>
          <SectionHeader
            headingId="outcomes-heading"
            eyebrow="[07] OUTCOMES"
            tone="orange"
            squareColor="bg-ink"
            title="Marketing that connects to business outcomes."
            description="Outpost is built around the work that moves a company forward, not the volume of content it produces."
          />
        </Reveal>

        <div className="mt-16 grid grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-3 lg:gap-7">
          {OUTCOMES.map((item, idx) => (
            <Reveal key={item.code} delayIndex={idx}>
              <article className="relative flex min-h-[200px] flex-col justify-between bg-cream p-7 text-ink">
                {/* 16px cream squares added outside and orange squares cut inside the edges */}
                {item.outerNotches.map((notch, nIdx) => (
                  <span
                    key={`out-${String(nIdx)}`}
                    aria-hidden="true"
                    className={`pointer-events-none absolute h-4 w-4 bg-cream ${notch.style}`}
                  />
                ))}
                {item.innerCuts.map((cut, cIdx) => (
                  <span
                    key={`cut-${String(cIdx)}`}
                    aria-hidden="true"
                    className={`pointer-events-none absolute h-4 w-4 bg-orange ${cut.style}`}
                  />
                ))}

                <div className="relative z-10">
                  <p className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-orange-text">
                    {item.code}
                  </p>
                  <h3 className="mt-3 font-display text-[24px] leading-[1.15] font-medium tracking-[-0.02em] text-ink lg:text-[26px]">
                    {item.title}
                  </h3>
                </div>

                <p className="relative z-10 mt-5 text-[14px] leading-[21px] text-ink-muted">
                  {item.description}
                </p>
              </article>
            </Reveal>
          ))}
        </div>

        <Reveal delayIndex={3}>
          <p className="mt-14 inline-flex items-center gap-2.5 text-[14px] font-medium text-ink">
            <span aria-hidden="true" className="h-2 w-2 bg-ink" />
            <span>Don&apos;t guess. Decide with context. Keep what works.</span>
          </p>
        </Reveal>
      </div>
    </section>
  );
}
