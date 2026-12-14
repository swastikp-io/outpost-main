import { useEffect, useState } from "react";
import { PixelIcon, PixelMark } from "../components/PixelMark";
import { Reveal } from "../components/Reveal";
import { SectionEyebrow } from "../components/SectionEyebrow";

const DASHBOARD_ROWS = [
  { label: "Company context & ICP", tag: "STRUCTURED" },
  { label: "Competitors & market", tag: "TRACKED" },
  { label: "Marketing memory", tag: "PERSISTENT" },
  { label: "LinkedIn & X libraries", tag: "APPROVED" },
  { label: "Projects & analytics", tag: "EXECUTION" },
] as const;

const CLAUDE_ROWS = [
  { label: "Strategic reasoning", tag: "THINK" },
  { label: "Research & analysis", tag: "INVESTIGATE" },
  { label: "Positioning & copy", tag: "CREATE" },
  { label: "GTM & growth plans", tag: "PLAN" },
  { label: "Review & approve", tag: "DECIDE" },
] as const;

const PACKET_DOTS = 14;

export function ConceptSection() {
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;

    if (mq?.matches) return;

    const timer = setInterval(() => {
      setStep((prev) => (prev + 1) % PACKET_DOTS);
    }, 120);

    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        clearInterval(timer);
      }
    };

    mq?.addEventListener("change", onChange);
    return () => {
      clearInterval(timer);
      mq?.removeEventListener("change", onChange);
    };
  }, []);

  return (
    <section
      id="concept"
      aria-labelledby="concept-heading"
      className="bg-ink text-cream py-20 lg:py-[140px]"
    >
      <div className="mx-auto w-full max-w-[1440px] px-5 sm:px-8 lg:px-[100px]">
        <Reveal delayIndex={0} className="mx-auto max-w-[880px] text-center">
          <SectionEyebrow label="[03] THE CONCEPT" tone="dark" />
          <h2
            id="concept-heading"
            className="mt-5 font-display text-[36px] leading-[1.06] font-medium tracking-[-0.035em] text-cream sm:text-[48px] lg:text-[62px] lg:leading-[64px]"
          >
            Not another AI tool.{" "}
            <span className="text-cream-muted">A system that understands your business.</span>
          </h2>
        </Reveal>

        <div className="mt-16 grid grid-cols-1 items-center gap-6 lg:grid-cols-[1fr_240px_1fr] lg:gap-4">
          {/* Left: Outpost Dashboard */}
          <Reveal delayIndex={1}>
            <div className="border border-line bg-ink-2 p-7 sm:p-9">
              <PixelMark size={24} />
              <h3 className="mt-6 font-display text-[24px] leading-[28px] font-medium tracking-[-0.02em] text-cream">
                Outpost Dashboard
              </h3>
              <p className="mt-2 text-[15px] leading-[23px] text-cream-muted">
                Company intelligence, memory and execution infrastructure.
              </p>

              <ul className="mt-7 divide-y divide-line border-t border-line">
                {DASHBOARD_ROWS.map((row) => (
                  <li
                    key={row.label}
                    className="flex items-center justify-between gap-4 py-3.5 text-[14px]"
                  >
                    <span className="text-cream">{row.label}</span>
                    <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-cream-muted">
                      {row.tag}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </Reveal>

          {/* Center Connector Column */}
          <Reveal delayIndex={2}>
            <div className="flex flex-col items-center justify-center gap-5 py-4">
              {/* Top line: left -> right */}
              <div className="w-full text-center">
                <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                  CONTEXT · MEMORY · CAPABILITIES
                </p>
                <div aria-hidden="true" className="flex items-center justify-between gap-1 px-2">
                  {Array.from({ length: PACKET_DOTS }).map((_, idx) => {
                    const isPacket = idx === step || idx === (step + 1) % PACKET_DOTS;
                    return (
                      <span
                        key={idx}
                        className={`h-1.5 w-1.5 ${isPacket ? "bg-pink" : "bg-line"}`}
                      />
                    );
                  })}
                  <span className="font-mono text-[12px] text-pink">→</span>
                </div>
              </div>

              {/* Stepped pink MCP block */}
              <div className="bg-pink px-6 py-4 text-center text-ink pixel-step">
                <p className="font-mono text-[12px] font-medium uppercase tracking-[0.08em]">
                  REMOTE MCP
                </p>
                <p className="mt-0.5 text-[12px] text-ink/90">Secure, scoped access</p>
              </div>

              {/* Bottom line: right -> left */}
              <div className="w-full text-center">
                <div aria-hidden="true" className="flex items-center justify-between gap-1 px-2">
                  <span className="font-mono text-[12px] text-pink">←</span>
                  {Array.from({ length: PACKET_DOTS }).map((_, idx) => {
                    const reverseStep = PACKET_DOTS - 1 - step;
                    const isPacket =
                      idx === reverseStep || idx === (reverseStep - 1 + PACKET_DOTS) % PACKET_DOTS;
                    return (
                      <span
                        key={idx}
                        className={`h-1.5 w-1.5 ${isPacket ? "bg-pink" : "bg-line"}`}
                      />
                    );
                  })}
                </div>
                <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                  APPROVED WORK · DECISIONS · INSIGHTS
                </p>
              </div>
            </div>
          </Reveal>

          {/* Right: Claude Desktop */}
          <Reveal delayIndex={3}>
            <div className="border border-cream-line bg-cream p-7 text-ink sm:p-9">
              <PixelIcon name="claudeWindow" size={24} inkColor="#221F23" accentColor="#221F23" />
              <h3 className="mt-6 font-display text-[24px] leading-[28px] font-medium tracking-[-0.02em] text-ink">
                Claude Desktop
              </h3>
              <p className="mt-2 text-[15px] leading-[23px] text-ink-muted">
                Reasoning, strategy, conversation and marketing workflows.
              </p>

              <ul className="mt-7 divide-y divide-cream-line border-t border-cream-line">
                {CLAUDE_ROWS.map((row) => (
                  <li
                    key={row.label}
                    className="flex items-center justify-between gap-4 py-3.5 text-[14px]"
                  >
                    <span className="text-ink">{row.label}</span>
                    <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-ink-muted">
                      {row.tag}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </Reveal>
        </div>

        <Reveal delayIndex={4}>
          <p className="mx-auto mt-14 max-w-[740px] text-center font-display text-[22px] leading-[1.35] font-medium tracking-[-0.02em] text-cream-muted sm:text-[26px] lg:text-[30px]">
            Outpost provides{" "}
            <span className="text-cream">the intelligence and infrastructure.</span> Claude provides{" "}
            <span className="text-cream">the reasoning and the interface.</span>
          </p>
        </Reveal>
      </div>
    </section>
  );
}
