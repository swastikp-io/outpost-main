import { useEffect, useState } from "react";
import { Reveal } from "../components/Reveal";
import { SectionHeader } from "../components/SectionEyebrow";
import { useInView } from "../hooks/useInView";

interface WorkflowStep {
  number: string;
  title: string;
  description: string;
  isPayoff?: boolean;
}

const STEPS: readonly WorkflowStep[] = [
  {
    number: "01",
    title: "Connect your company",
    description: "Add your product, ICP, market and brand context.",
  },
  {
    number: "02",
    title: "Connect Claude",
    description: "Give Claude secure access to your Outpost intelligence.",
  },
  {
    number: "03",
    title: "Work through strategy",
    description: "Research, position, plan and create — with your real context.",
  },
  {
    number: "04",
    title: "Build institutional memory",
    description: "Save approved content, insights and decisions for future work.",
    isPayoff: true,
  },
];

function StepMiniUI({ stepNumber }: { stepNumber: string }) {
  if (stepNumber === "01") {
    const fields = [
      { value: "lumenlabs.ai", label: "WEBSITE", highlight: false },
      { value: "Heads of ML, Series A–C", label: "ICP", highlight: false },
      { value: "3 competitors", label: "MARKET", highlight: false },
      { value: "Pipeline from CTOs", label: "OBJECTIVE", highlight: false },
      { value: "/company/lumen", label: "SOCIAL", highlight: true },
    ];
    return (
      <div className="flex h-[280px] flex-col justify-between border border-line bg-ink p-4">
        <div className="space-y-2">
          {fields.map((f) => (
            <div
              key={f.label}
              className={`flex items-center justify-between gap-2 border px-3 py-2 text-[11px] ${f.highlight ? "border-pink bg-ink-2" : "border-line bg-ink-2"
                }`}
            >
              <span className="truncate text-cream">{f.value}</span>
              <span className="shrink-0 font-mono text-[9px] uppercase tracking-[0.08em] text-cream-muted">
                {f.label}
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (stepNumber === "02") {
    return (
      <div className="flex h-[280px] flex-col justify-between border border-line bg-ink p-4 font-mono text-[11px] leading-[1.55]">
        <div>
          <p className="text-cream-muted">// Claude Desktop › Connectors</p>
          <p className="mt-1.5 text-cream">
            <span className="text-cream-muted">name </span>&ldquo;Outpost&rdquo;
          </p>
          <p className="text-cream">
            <span className="text-cream-muted">url </span>
            <span className="text-peach">&ldquo;https://mcp.outpost.app&rdquo;</span>
          </p>
          <p className="text-cream">
            <span className="text-cream-muted">auth </span>OAuth · workspace scope
          </p>
          <p className="mt-3 text-cream-muted">// 14 tools available</p>
          <p className="text-cream">get_company_context</p>
          <p className="text-cream">recall_memory</p>
          <p className="text-cream">save_approved_content</p>
        </div>

        <div className="inline-flex w-fit items-center gap-2 border border-line bg-ink-2 px-2.5 py-1 text-[10px] text-[#4ADE80]">
          <span aria-hidden="true" className="h-1.5 w-1.5 bg-[#4ADE80]" />
          <span>connected</span>
        </div>
      </div>
    );
  }

  if (stepNumber === "03") {
    return (
      <div className="flex h-[280px] flex-col justify-between border border-cream-line bg-cream p-4 text-ink">
        <div className="space-y-3">
          <div className="bg-cream-2 p-3 text-[12px] leading-[1.45] text-ink">
            Develop a LinkedIn strategy targeting CTOs at early-stage AI startups.
          </div>
          <div className="flex items-center justify-between border border-cream-line bg-cream px-2.5 py-1.5 font-mono text-[10px] text-ink">
            <span className="flex items-center gap-1.5">
              <span aria-hidden="true" className="h-1.5 w-1.5 bg-orange" />
              <span>outpost.get_icp</span>
            </span>
            <span aria-hidden="true" className="text-ink-muted">
              ✓
            </span>
          </div>
          <p className="text-[12px] leading-[1.5] text-ink">
            Using your ICP and the Dec 9 positioning, here&apos;s a 4-week plan built around...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-[280px] flex-col justify-between border border-line bg-ink p-4">
      <div className="bg-cream p-3 text-ink">
        <p className="flex items-center gap-1.5 font-mono text-[10px] font-medium text-ink">
          <span aria-hidden="true" className="h-1.5 w-1.5 bg-orange" />
          <span>Saved to Outpost</span>
        </p>
        <p className="mt-1 text-[11px] leading-[1.4] text-ink-muted">
          LinkedIn post · &ldquo;Evals are release hygiene&rdquo;
        </p>
      </div>

      <dl className="space-y-2.5 text-[11px]">
        <div className="flex gap-3 border-t border-line pt-2">
          <dt className="w-14 shrink-0 font-mono text-[10px] text-cream-muted">Decision</dt>
          <dd className="text-cream">Lead with regression safety</dd>
        </div>
        <div className="flex gap-3 border-t border-line pt-2">
          <dt className="w-14 shrink-0 font-mono text-[10px] text-cream-muted">Insight</dt>
          <dd className="text-cream">CTOs engage on incident stories</dd>
        </div>
        <div className="flex gap-3 border-t border-line pt-2">
          <dt className="w-14 shrink-0 font-mono text-[10px] text-cream-muted">Content</dt>
          <dd className="text-cream">4 posts approved this week</dd>
        </div>
      </dl>
    </div>
  );
}

export function HowItWorksSection() {
  const { ref: trackRef, inView: trackInView } = useInView({
    threshold: 0.2,
  });

  const [revealedSteps, setRevealedSteps] = useState<number>(() => {
    if (typeof window === "undefined") return 4;
    if (typeof window.matchMedia === "function") {
      return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 4 : 0;
    }
    return 4;
  });

  useEffect(() => {
    if (!trackInView) return;
    const mq =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    if (mq?.matches) {
      setRevealedSteps(4);
      return;
    }

    const timers = [1, 2, 3, 4].map((stepCount, idx) =>
      setTimeout(() => {
        setRevealedSteps(stepCount);
      }, idx * 140),
    );

    return () => {
      for (const id of timers) clearTimeout(id);
    };
  }, [trackInView]);

  const progressWidth = `${String(Math.min(100, revealedSteps * 25))}%`;

  return (
    <section
      id="how"
      aria-labelledby="how-heading"
      className="bg-ink text-cream py-20 lg:py-[140px]"
    >
      <div className="mx-auto w-full max-w-[1440px] px-5 sm:px-8 lg:px-[100px]">
        <Reveal delayIndex={0}>
          <SectionHeader
            headingId="how-heading"
            eyebrow="[05] HOW IT WORKS"
            tone="dark"
            title="Give it context. Put it to work. Keep the intelligence."
            description="Set up once in the dashboard. Work in Claude. Everything you approve makes the next piece of work better."
          />
        </Reveal>

        <div ref={trackRef} className="relative mt-16">
          {/* Desktop horizontal dashed track */}
          <div aria-hidden="true" className="relative mb-5 hidden h-6 items-center xl:flex">
            <div className="h-px w-full border-t border-dashed border-line" />
            <div
              className="absolute top-1/2 left-0 h-px -translate-y-1/2 border-t border-pink motion-safe:transition-all motion-safe:duration-500"
              style={{ width: progressWidth }}
            />
          </div>

          {/* Mobile vertical dashed track line */}
          <div
            aria-hidden="true"
            className="absolute top-3 bottom-3 left-3 w-px border-l border-dashed border-line md:hidden"
          />

          <div className="grid grid-cols-1 gap-8 md:grid-cols-2 xl:grid-cols-4 xl:gap-5">
            {STEPS.map((step, idx) => {
              const visible = idx < revealedSteps;
              return (
                <div
                  key={step.number}
                  className={`relative pl-10 md:pl-0 motion-safe:transition-all motion-safe:duration-500 ${visible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-3"
                    }`}
                >
                  {/* Numbered square badge */}
                  <div
                    className={`absolute top-0 left-0 flex h-6 w-6 items-center justify-center font-mono text-[11px] font-medium xl:-top-11 ${step.isPayoff ? "bg-pink text-ink" : "bg-cream text-ink"
                      }`}
                  >
                    {step.number}
                  </div>

                  <article className="flex h-full min-h-[500px] flex-col justify-between border border-line bg-ink-2 p-6 lg:min-h-[520px]">
                    <div>
                      <div className="flex items-center justify-between gap-2 pb-4 border-b border-line">
                        <h3 className="font-display text-[20px] leading-[1.2] font-medium tracking-[-0.02em] text-cream">
                          {step.title}
                        </h3>
                        <span className="hidden font-mono text-[10px] text-cream-muted md:inline xl:hidden">
                          {step.number}
                        </span>
                      </div>
                      <p className="mt-4 text-[14px] leading-[21px] text-cream-muted">
                        {step.description}
                      </p>
                    </div>

                    <div className="mt-6">
                      <StepMiniUI stepNumber={step.number} />
                    </div>
                  </article>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}