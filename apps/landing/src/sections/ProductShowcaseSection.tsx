import { useState } from "react";
import { ShowcaseDashboardFrame, type ShowcaseTabId } from "../components/ProductMockups";
import { Reveal } from "../components/Reveal";
import { SectionHeader } from "../components/SectionEyebrow";

const SHOWCASE_TABS: readonly { id: ShowcaseTabId; label: string }[] = [
  { id: "intelligence", label: "Intelligence" },
  { id: "context", label: "Context" },
  { id: "memory", label: "Memory" },
  { id: "libraries", label: "Libraries" },
];

export function ProductShowcaseSection() {
  const [activeTab, setActiveTab] = useState<ShowcaseTabId>("context");

  return (
    <section
      id="showcase"
      aria-labelledby="showcase-heading"
      className="bg-cream text-ink py-20 lg:py-[140px]"
    >
      <div className="mx-auto w-full max-w-[1440px] px-5 sm:px-8 lg:px-[100px]">
        <Reveal delayIndex={0}>
          <SectionHeader
            headingId="showcase-heading"
            eyebrow="[06] THE PRODUCT"
            tone="light"
            title="Your company's marketing intelligence, in one place."
            description="Edit your context, review what Claude produced, and see what to do next. The dashboard is the record; Claude is where the work happens."
          />
        </Reveal>

        {/* Optional interactive tabs above the big showcase frame */}
        <Reveal delayIndex={1} className="mt-10">
          <div
            role="tablist"
            aria-label="Product showcase views"
            className="inline-flex flex-wrap border border-cream-line bg-cream-2 p-1"
          >
            {SHOWCASE_TABS.map((tab) => {
              const selected = tab.id === activeTab;
              return (
                <button
                  key={tab.id}
                  id={`tab-${tab.id}`}
                  role="tab"
                  type="button"
                  aria-selected={selected}
                  aria-controls={`panel-${tab.id}`}
                  onClick={() => {
                    setActiveTab(tab.id);
                  }}
                  className={`px-4 py-2 font-mono text-[11px] uppercase tracking-[0.08em] transition-colors ${selected ? "bg-ink text-cream" : "text-ink-muted hover:text-ink"
                    }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </Reveal>

        {/* Big ink frame (26px padding on desktop) */}
        <Reveal delayIndex={2} className="mt-4">
          <div
            id={`panel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`tab-${activeTab}`}
            className="bg-ink p-4 sm:p-[26px]"
          >
            <ShowcaseDashboardFrame activeTab={activeTab} />
          </div>
        </Reveal>

        {/* Trio of 400x430 cards cropping their mini-UI at the bottom edge */}
        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
          {/* Card 1: Content Libraries */}
          <Reveal delayIndex={1}>
            <article className="flex h-[430px] flex-col justify-between overflow-hidden bg-ink p-6 text-cream">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                  CONTENT LIBRARIES
                </p>
                <h3 className="mt-2 font-display text-[22px] font-medium tracking-[-0.02em] text-cream">
                  LinkedIn &amp; X, on record
                </h3>
                <p className="mt-1.5 text-[14px] leading-[21px] text-cream-muted">
                  Every approved post, with the context it came from.
                </p>
              </div>

              <div className="mt-5 translate-y-2 border border-line bg-ink-2 p-4">
                <div className="flex gap-2 font-mono text-[10px] uppercase tracking-[0.08em]">
                  <span className="border border-pink bg-ink px-2 py-1 text-cream">
                    LINKEDIN · 24
                  </span>
                  <span className="border border-line bg-ink px-2 py-1 text-cream-muted">
                    X · 41
                  </span>
                </div>

                <div className="mt-3 space-y-2.5">
                  <div className="border border-line bg-ink p-3">
                    <div className="flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.08em]">
                      <span className="text-cream-muted">DEC 10 · FOUNDER</span>
                      <span className="text-[#4ADE80]">APPROVED</span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-[1.45] text-cream">
                      Evals aren&apos;t QA. They&apos;re release hygiene. Here&apos;s how we...
                    </p>
                  </div>

                  <div className="border border-line bg-ink p-3">
                    <div className="flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.08em]">
                      <span className="text-cream-muted">DEC 08 · COMPANY</span>
                      <span className="text-[#4ADE80]">APPROVED</span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-[1.45] text-cream">
                      The first production incident is when every AI team...
                    </p>
                  </div>

                  <div className="border border-line bg-ink p-3">
                    <div className="flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.08em]">
                      <span className="text-cream-muted">DRAFT</span>
                      <span className="text-cream-muted">IN REVIEW</span>
                    </div>
                    <p className="mt-1.5 text-[11px] text-cream-muted">
                      Why teams outgrow free evals
                    </p>
                  </div>
                </div>
              </div>
            </article>
          </Reveal>

          {/* Card 2: Marketing Memory */}
          <Reveal delayIndex={2}>
            <article className="flex h-[430px] flex-col justify-between overflow-hidden bg-ink p-6 text-cream">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                  MARKETING MEMORY
                </p>
                <h3 className="mt-2 font-display text-[22px] font-medium tracking-[-0.02em] text-cream">
                  Decisions that stick
                </h3>
                <p className="mt-1.5 text-[14px] leading-[21px] text-cream-muted">
                  What you decided, why, and when. Claude reads it first.
                </p>
              </div>

              <div className="mt-5 translate-y-2 border border-line bg-ink-2 p-4">
                <ul className="space-y-3 border-l border-line pl-4">
                  {[
                    {
                      date: "Dec 09",
                      title: "Positioning v4",
                      body: "Lead with regression safety.",
                      dot: "bg-pink",
                    },
                    {
                      date: "Dec 06",
                      title: "Channel",
                      body: "LinkedIn first; X for founder voice.",
                      dot: "bg-orange",
                    },
                    {
                      date: "Dec 05",
                      title: "Insight",
                      body: "Incidents trigger purchases.",
                      dot: "bg-peach",
                    },
                    {
                      date: "Nov 28",
                      title: "Rejected",
                      body: '"Observability" framing.',
                      dot: "bg-cream-muted",
                    },
                  ].map((item) => (
                    <li key={item.date} className="relative">
                      <span
                        aria-hidden="true"
                        className={`absolute top-1.5 -left-[20px] h-2 w-2 ${item.dot}`}
                      />
                      <div className="flex gap-3 text-[11px]">
                        <span className="w-11 shrink-0 font-mono text-cream-muted">
                          {item.date}
                        </span>
                        <div>
                          <p className="font-medium text-cream">{item.title}</p>
                          <p className="text-cream-muted">{item.body}</p>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </article>
          </Reveal>

          {/* Card 3: Workflows */}
          <Reveal delayIndex={3}>
            <article className="flex h-[430px] flex-col justify-between overflow-hidden bg-ink p-6 text-cream">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                  WORKFLOWS
                </p>
                <h3 className="mt-2 font-display text-[22px] font-medium tracking-[-0.02em] text-cream">
                  From plan to shipped
                </h3>
                <p className="mt-1.5 text-[14px] leading-[21px] text-cream-muted">
                  Marketing projects tracked against your goals.
                </p>
              </div>

              <div className="mt-5 translate-y-2 border border-line bg-ink-2 p-4">
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="space-y-2">
                    <p className="font-mono text-[9px] uppercase tracking-[0.08em] text-cream-muted">
                      PLANNED
                    </p>
                    <div className="border border-line bg-ink p-2.5">
                      <p className="text-[11px] leading-[1.35] text-cream">Q1 launch narrative</p>
                      <p className="mt-1.5 font-mono text-[9px] text-orange">GTM</p>
                    </div>
                    <div className="border border-line bg-ink p-2.5">
                      <p className="text-[11px] leading-[1.35] text-cream">Partner list</p>
                      <p className="mt-1.5 font-mono text-[9px] text-cream-muted">COMMUNITY</p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <p className="font-mono text-[9px] uppercase tracking-[0.08em] text-cream-muted">
                      IN PROGRESS
                    </p>
                    <div className="border border-pink bg-ink p-2.5">
                      <p className="text-[11px] leading-[1.35] text-cream">CTO LinkedIn series</p>
                      <p className="mt-1.5 font-mono text-[9px] text-pink">CONTENT</p>
                    </div>
                    <div className="border border-line bg-ink p-2.5">
                      <p className="text-[11px] leading-[1.35] text-cream">Pricing page test</p>
                      <p className="mt-1.5 font-mono text-[9px] text-cream-muted">GROWTH</p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <p className="font-mono text-[9px] uppercase tracking-[0.08em] text-cream-muted">
                      SHIPPED
                    </p>
                    <div className="border border-line bg-ink p-2.5">
                      <p className="text-[11px] leading-[1.35] text-cream">Positioning v4</p>
                      <p className="mt-1.5 font-mono text-[9px] text-[#4ADE80]">STRATEGY</p>
                    </div>
                    <div className="border border-line bg-ink p-2.5">
                      <p className="text-[11px] leading-[1.35] text-cream">Competitor brief</p>
                      <p className="mt-1.5 font-mono text-[9px] text-cream-muted">INTEL</p>
                    </div>
                  </div>
                </div>
              </div>
            </article>
          </Reveal>
        </div>
      </div>
    </section>
  );
}