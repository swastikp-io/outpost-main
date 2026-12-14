import { useEffect, useState } from "react";
import { PixelMark } from "./PixelMark";

export type ShowcaseTabId = "context" | "intelligence" | "memory" | "libraries";

function WindowChrome({ title }: { title: string }) {
  return (
    <div className="flex items-center gap-3 border-b border-line bg-ink-2 px-4 py-2.5">
      <div className="flex items-center gap-1.5" aria-hidden="true">
        <span className="h-2 w-2 bg-line" />
        <span className="h-2 w-2 bg-line" />
        <span className="h-2 w-2 bg-line" />
      </div>
      <span className="font-mono text-[11px] text-cream-muted">{title}</span>
    </div>
  );
}

interface SidebarNavProps {
  activeItem?: string;
}

function DashboardSidebar({ activeItem = "Intelligence" }: SidebarNavProps) {
  const navGroups = [
    {
      label: null,
      items: ["Intelligence", "Company context", "Memory", "Suggestions"],
    },
    {
      label: "CONTENT",
      items: ["LinkedIn library", "X library"],
    },
    {
      label: "EXECUTION",
      items: ["Projects", "Analytics"],
    },
  ];

  return (
    <div className="hidden w-[164px] shrink-0 border-r border-line bg-ink p-4 md:block">
      <div className="flex items-center gap-2">
        <PixelMark size={14} />
        <span className="font-display text-[14px] font-medium text-cream">Outpost</span>
      </div>

      <div className="mt-4 flex items-center justify-between border border-line bg-ink-2 px-2.5 py-1.5 text-[11px] text-cream">
        <span>Lumen Labs</span>
        <span aria-hidden="true" className="text-[9px] text-cream-muted">
          ▾
        </span>
      </div>

      <div className="mt-5 space-y-4">
        {navGroups.map((group, idx) => (
          <div key={idx}>
            {group.label && (
              <p className="mb-1.5 font-mono text-[10px] tracking-[0.08em] text-cream-muted">
                {group.label}
              </p>
            )}
            <ul className="space-y-1.5">
              {group.items.map((item) => {
                const isActive = item === activeItem;
                return (
                  <li
                    key={item}
                    className={`flex items-center gap-2 text-[11px] ${
                      isActive ? "font-medium text-cream" : "text-cream-muted"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 shrink-0 ${isActive ? "bg-pink" : "bg-line"}`}
                    />
                    <span className="truncate">{item}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Fictional Lumen Labs Dashboard window used inside the Hero stage.
 */
export function HeroDashboardWindow({ className = "" }: { className?: string }) {
  return (
    <div
      className={`border border-line bg-ink text-cream shadow-none ${className}`}
      aria-label="Outpost Dashboard preview showing Lumen Labs company intelligence"
    >
      <WindowChrome title="app.outpost — Lumen Labs" />
      <div className="flex">
        <DashboardSidebar activeItem="Intelligence" />
        <div className="min-w-0 flex-1 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                COMPANY INTELLIGENCE
              </p>
              <p className="mt-0.5 font-display text-[20px] font-medium text-cream">Lumen Labs</p>
            </div>
            <div className="inline-flex items-center gap-2 border border-line bg-ink-2 px-2.5 py-1 font-mono text-[10px] text-cream">
              <span aria-hidden="true" className="h-1.5 w-1.5 bg-[#4ADE80]" />
              <span>Claude connected</span>
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="border border-line bg-ink-2 p-3.5">
              <p className="font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                POSITIONING V4 · APPROVED
              </p>
              <p className="mt-2 text-[13px] leading-[1.45] font-medium text-cream">
                Evaluation infrastructure for AI teams who ship weekly.
              </p>
            </div>

            <div className="border border-line bg-ink-2 p-3.5">
              <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.08em]">
                <span className="text-cream-muted">CONTEXT DEPTH</span>
                <span className="text-cream">86%</span>
              </div>
              <p className="mt-2 text-[12px] leading-[1.45] text-cream-muted">
                Add pricing page and 2 sales call notes to complete.
              </p>
            </div>

            <div className="border border-line bg-ink-2 p-3.5">
              <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                <span>ICP</span>
                <span>EDIT</span>
              </div>
              <p className="mt-2 text-[12px] leading-[1.45] text-cream">
                Heads of ML at Series A–C AI companies, 20–200 engineers.
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {["Head of ML", "CTO", "AI platform lead"].map((chip) => (
                  <span
                    key={chip}
                    className="inline-flex items-center gap-1.5 border border-line bg-ink px-2 py-0.5 text-[10px] text-cream"
                  >
                    <span aria-hidden="true" className="h-1 w-1 bg-orange" />
                    {chip}
                  </span>
                ))}
              </div>
            </div>

            <div className="border border-line bg-ink-2 p-3.5">
              <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                <span>COMPETITORS</span>
                <span>3</span>
              </div>
              <ul className="mt-2 space-y-1 text-[12px] text-cream">
                <li className="flex items-center gap-2">
                  <span aria-hidden="true" className="h-1 w-1 bg-pink" />
                  Gaugeline
                </li>
                <li className="flex items-center gap-2">
                  <span aria-hidden="true" className="h-1 w-1 bg-orange" />
                  Vantage AI
                </li>
                <li className="flex items-center gap-2">
                  <span aria-hidden="true" className="h-1 w-1 bg-peach" />
                  Probe
                </li>
              </ul>
              <p className="mt-2 font-mono text-[10px] text-cream-muted">
                New: Gaugeline free tier
              </p>
            </div>
          </div>

          <div className="mt-3 border border-line bg-ink-2 p-3.5">
            <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
              <span>MARKETING MEMORY</span>
              <span>LAST 7 DAYS</span>
            </div>
            <div className="mt-2 space-y-1.5 text-[11px]">
              <div className="flex gap-3">
                <span className="shrink-0 font-mono text-cream-muted">Dec 09</span>
                <span className="text-cream">
                  Decided: lead with &ldquo;regression safety&rdquo;, not
                  &ldquo;observability&rdquo;.
                </span>
              </div>
              <div className="flex gap-3">
                <span className="shrink-0 font-mono text-cream-muted">Dec 06</span>
                <span className="text-cream">Approved: LinkedIn series — 4 posts for CTOs.</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const TOOL_ROWS = [
  { tool: "outpost.get_company_context", color: "bg-orange" },
  { tool: "outpost.competitor_scan(3)", color: "bg-peach" },
  { tool: 'outpost.recall_memory("positioning")', color: "bg-pink" },
] as const;

const FULL_ANSWER =
  "Your Dec 9 decision to lead with regression safety still holds — none of your three competitors own it. Three openings:";

/**
 * Fictional Claude Desktop window overlapping the Hero stage.
 * Animates tool-call ticks and types the response once on mount, pausing cleanly
 * into its complete final state under prefers-reduced-motion.
 */
export function HeroClaudeWindow({ className = "" }: { className?: string }) {
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return true;
    }
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  const [tickedCount, setTickedCount] = useState<number>(() => (reducedMotion ? 3 : 0));
  const [typedLength, setTypedLength] = useState<number>(() =>
    reducedMotion ? FULL_ANSWER.length : 0,
  );
  const [showBullets, setShowBullets] = useState<boolean>(() => reducedMotion);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");

    const onChange = (event: MediaQueryListEvent) => {
      setReducedMotion(event.matches);
      if (event.matches) {
        setTickedCount(3);
        setTypedLength(FULL_ANSWER.length);
        setShowBullets(true);
      }
    };

    mq.addEventListener("change", onChange);
    return () => {
      mq.removeEventListener("change", onChange);
    };
  }, []);

  useEffect(() => {
    if (reducedMotion) {
      setTickedCount(3);
      setTypedLength(FULL_ANSWER.length);
      setShowBullets(true);
      return;
    }

    const timers: ReturnType<typeof setTimeout>[] = [];
    // Step 1-3: tick tool calls in sequentially
    timers.push(
      setTimeout(() => {
        setTickedCount(1);
      }, 450),
    );
    timers.push(
      setTimeout(() => {
        setTickedCount(2);
      }, 950),
    );
    timers.push(
      setTimeout(() => {
        setTickedCount(3);
      }, 1450),
    );

    // Step 4: type answer smoothly, then reveal numbered openings and stop
    timers.push(
      setTimeout(() => {
        let idx = 0;
        const step = () => {
          idx = Math.min(FULL_ANSWER.length, idx + 4);
          setTypedLength(idx);
          if (idx < FULL_ANSWER.length) {
            timers.push(setTimeout(step, 26));
          } else {
            timers.push(
              setTimeout(() => {
                setShowBullets(true);
              }, 180),
            );
          }
        };
        step();
      }, 1750),
    );

    return () => {
      for (const id of timers) clearTimeout(id);
    };
  }, [reducedMotion]);

  return (
    <div
      className={`border border-cream-line bg-cream text-ink ${className}`}
      aria-label="Claude Desktop conversation using Outpost remote MCP tools"
    >
      <div className="flex items-center justify-between border-b border-cream-line bg-cream-2 px-4 py-2.5">
        <span className="text-[12px] font-medium text-ink">Claude Desktop</span>
        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-ink-muted">
          <span aria-hidden="true" className="h-1.5 w-1.5 bg-pink" />
          OUTPOST · MCP
        </span>
      </div>

      <div className="p-4 sm:p-5">
        <div className="bg-cream-2 px-3.5 py-2.5 text-[12px] leading-[1.45] text-ink">
          Analyze our positioning against our top competitors and identify three market
          opportunities.
        </div>

        <ul className="mt-3 space-y-1.5" aria-label="Outpost MCP tool invocations">
          {TOOL_ROWS.map((row, idx) => {
            const done = idx < tickedCount;
            return (
              <li
                key={row.tool}
                className={`flex items-center justify-between border border-cream-line bg-cream px-2.5 py-1.5 font-mono text-[10px] transition-opacity duration-200 ${
                  done ? "opacity-100" : "opacity-45"
                }`}
              >
                <span className="flex items-center gap-2 truncate text-ink">
                  <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 ${row.color}`} />
                  <span className="truncate">{row.tool}</span>
                </span>
                <span aria-hidden="true" className="ml-2 text-ink-muted">
                  {done ? "✓" : "…"}
                </span>
              </li>
            );
          })}
        </ul>

        <div className="mt-3.5 text-[12px] leading-[1.5] text-ink">
          <p>{FULL_ANSWER.slice(0, typedLength)}</p>
          <ol
            className={`mt-2.5 space-y-2 transition-opacity duration-300 ${
              showBullets ? "opacity-100" : "opacity-0"
            }`}
          >
            <li className="flex gap-2">
              <span className="font-mono text-[11px] font-medium text-orange-text">01</span>
              <span>
                <strong className="font-semibold">Incident-triggered buyers.</strong>{" "}
                Gaugeline&apos;s free tier pulls hobbyists; teams after a production failure are
                unclaimed.
              </span>
            </li>
            <li className="flex gap-2">
              <span className="font-mono text-[11px] font-medium text-orange-text">02</span>
              <span>
                <strong className="font-semibold">Weekly shippers.</strong> Frame evals as release
                hygiene for CTOs.
              </span>
            </li>
            <li className="flex gap-2">
              <span className="font-mono text-[11px] font-medium text-orange-text">03</span>
              <span>
                <strong className="font-semibold">Compliance pull.</strong> Audit trails as a...
              </span>
            </li>
          </ol>
        </div>

        <div className="mt-4 flex items-center justify-between border border-cream-line bg-cream px-3 py-2 text-[11px] text-ink-muted">
          <span>Ask about positioning, content, launches...</span>
          <span
            aria-hidden="true"
            className="flex h-6 w-6 items-center justify-center bg-ink font-mono text-[12px] text-cream pixel-step-sm"
          >
            +
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * Full Product Showcase screen with live switchable tabs (Context default).
 */
export function ShowcaseDashboardFrame({ activeTab }: { activeTab: ShowcaseTabId }) {
  const activeSidebarLabel =
    activeTab === "context"
      ? "Company context"
      : activeTab === "intelligence"
        ? "Intelligence"
        : activeTab === "memory"
          ? "Memory"
          : "LinkedIn library";

  const chromeTitle =
    activeTab === "context"
      ? "app.outpost — Company context"
      : activeTab === "intelligence"
        ? "app.outpost — Intelligence"
        : activeTab === "memory"
          ? "app.outpost — Marketing memory"
          : "app.outpost — Content libraries";

  return (
    <div className="border border-line bg-ink text-cream">
      <WindowChrome title={chromeTitle} />
      <div className="flex">
        <DashboardSidebar activeItem={activeSidebarLabel} />
        <div className="min-w-0 flex-1 p-5 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                COMPANY CONTEXT · LAST EDITED 2H AGO
              </p>
              <h3 className="mt-1 font-display text-[22px] font-medium tracking-[-0.02em] text-cream sm:text-[26px]">
                {activeTab === "context" && "What Claude knows about Lumen Labs"}
                {activeTab === "intelligence" && "Live Intelligence & Market Signals"}
                {activeTab === "memory" && "Institutional Marketing Memory"}
                {activeTab === "libraries" && "Approved LinkedIn & X Content Libraries"}
              </h3>
            </div>
            <div className="flex items-center gap-2 font-mono text-[11px]">
              <span className="border border-line bg-ink-2 px-3 py-1.5 text-cream-muted">
                History
              </span>
              <span className="bg-orange px-3.5 py-1.5 font-medium text-ink pixel-step-sm">
                Save changes
              </span>
            </div>
          </div>

          {activeTab === "context" && (
            <div className="mt-5 grid gap-4 lg:grid-cols-[1.55fr_1fr]">
              <div className="space-y-3.5">
                <div className="border border-line bg-ink-2 p-4">
                  <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                    <span>ONE-LINER</span>
                    <span>EDIT</span>
                  </div>
                  <p className="mt-2 text-[14px] text-cream">
                    Evaluation infrastructure for AI teams who ship weekly.
                  </p>
                </div>

                <div className="border border-line bg-ink-2 p-4">
                  <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                    <span>IDEAL CUSTOMER PROFILE</span>
                    <span>EDIT</span>
                  </div>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div>
                      <p className="font-mono text-[10px] text-cream-muted">ROLE</p>
                      <p className="mt-0.5 text-[13px] text-cream">Head of ML, CTO</p>
                    </div>
                    <div>
                      <p className="font-mono text-[10px] text-cream-muted">STAGE</p>
                      <p className="mt-0.5 text-[13px] text-cream">Series A–C</p>
                    </div>
                    <div>
                      <p className="font-mono text-[10px] text-cream-muted">TRIGGER</p>
                      <p className="mt-0.5 text-[13px] text-cream">First production incident</p>
                    </div>
                    <div>
                      <p className="font-mono text-[10px] text-cream-muted">OBJECTION</p>
                      <p className="mt-0.5 text-[13px] text-cream">
                        &ldquo;We built evals in-house&rdquo;
                      </p>
                    </div>
                  </div>
                </div>

                <div className="border border-line bg-ink-2 p-4">
                  <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                    <span>POSITIONING</span>
                    <span>V4 · APPROVED DEC 9</span>
                  </div>
                  <p className="mt-2 text-[13px] leading-[1.55] text-cream-muted">
                    <strong className="font-medium text-cream">
                      For AI teams shipping weekly who fear silent regressions,
                    </strong>{" "}
                    Lumen is{" "}
                    <strong className="font-medium text-cream">evaluation infrastructure</strong>{" "}
                    that catches failures before customers do.{" "}
                    <strong className="font-medium text-cream">Unlike observability tools,</strong>{" "}
                    it acts before release.
                  </p>
                </div>

                <div className="border border-line bg-ink-2 p-4">
                  <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                    <span>BRAND VOICE</span>
                    <span>EDIT</span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {[
                      { label: "Precise", dot: "bg-pink" },
                      { label: "Engineer-to-engineer", dot: "bg-orange" },
                      { label: "No hype", dot: "bg-peach" },
                      { label: 'Avoid: "revolutionary"', dot: "bg-blush" },
                    ].map((tag) => (
                      <span
                        key={tag.label}
                        className="inline-flex items-center gap-1.5 border border-line bg-ink px-2.5 py-1 text-[11px] text-cream"
                      >
                        <span aria-hidden="true" className={`h-1.5 w-1.5 ${tag.dot}`} />
                        {tag.label}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-3.5">
                <div className="border border-line bg-ink-2 p-4">
                  <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                    <span>SUGGESTIONS FOR THIS WEEK</span>
                    <span>3</span>
                  </div>
                  <ol className="mt-3 space-y-2.5 text-[12px] leading-[1.45] text-cream">
                    <li className="flex gap-2.5 border-b border-line pb-2.5">
                      <span className="font-mono text-[10px] text-orange">01</span>
                      <span>
                        Respond to Gaugeline&apos;s free tier with a &ldquo;why teams outgrow free
                        evals&rdquo; post.
                      </span>
                    </li>
                    <li className="flex gap-2.5 border-b border-line pb-2.5">
                      <span className="font-mono text-[10px] text-orange">02</span>
                      <span>Turn the Dec 3 incident insight into a landing page section.</span>
                    </li>
                    <li className="flex gap-2.5">
                      <span className="font-mono text-[10px] text-orange">03</span>
                      <span>Add 2 sales call notes to sharpen objections.</span>
                    </li>
                  </ol>
                </div>

                <div className="border border-line bg-ink-2 p-4">
                  <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                    <span>COMPETITORS</span>
                    <span>+ ADD</span>
                  </div>
                  <dl className="mt-2.5 space-y-2 text-[12px]">
                    <div className="flex justify-between gap-3">
                      <dt className="font-mono text-cream-muted">Gaugeline</dt>
                      <dd className="text-cream">Free tier, developer-led</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="font-mono text-cream-muted">Vantage</dt>
                      <dd className="text-cream">Enterprise observability</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="font-mono text-cream-muted">Probe</dt>
                      <dd className="text-cream">Open-source, self-hosted</dd>
                    </div>
                  </dl>
                </div>

                <div className="border border-line bg-ink-2 p-4">
                  <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                    <span>SOURCES</span>
                    <span>6 LINKED</span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {["lumenlabs.ai", "Docs", "LinkedIn", "X", "Pitch deck"].map((src) => (
                      <span
                        key={src}
                        className="inline-flex items-center gap-1.5 border border-line bg-ink px-2 py-1 text-[11px] text-cream"
                      >
                        <span aria-hidden="true" className="h-1.5 w-1.5 bg-pink" />
                        {src}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === "intelligence" && (
            <div className="mt-5 grid gap-4 md:grid-cols-3">
              <div className="border border-line bg-ink-2 p-4">
                <p className="font-mono text-[10px] uppercase tracking-[0.08em] text-pink">
                  COMPETITIVE GAP
                </p>
                <p className="mt-2 text-[15px] font-medium text-cream">Pre-release eval gates</p>
                <p className="mt-2 text-[12px] leading-[1.5] text-cream-muted">
                  All three tracked rivals emphasize post-production logging. Regression safety
                  before deployment remains open.
                </p>
              </div>
              <div className="border border-line bg-ink-2 p-4">
                <p className="font-mono text-[10px] uppercase tracking-[0.08em] text-orange">
                  BUYER TRIGGER
                </p>
                <p className="mt-2 text-[15px] font-medium text-cream">
                  First silent prompt regression
                </p>
                <p className="mt-2 text-[12px] leading-[1.5] text-cream-muted">
                  Teams reach out within 72 hours of a customer-reported quality drop after a model
                  swap.
                </p>
              </div>
              <div className="border border-line bg-ink-2 p-4">
                <p className="font-mono text-[10px] uppercase tracking-[0.08em] text-peach">
                  CONTEXT COMPLETENESS
                </p>
                <p className="mt-2 text-[15px] font-medium text-cream">86% ready for Claude</p>
                <p className="mt-2 text-[12px] leading-[1.5] text-cream-muted">
                  ICP, brand voice, and 3 competitors verified. Two recent sales call transcripts
                  queued.
                </p>
              </div>
            </div>
          )}

          {activeTab === "memory" && (
            <div className="mt-5 space-y-2.5">
              {[
                {
                  date: "Dec 09",
                  kind: "POSITIONING V4",
                  note: "Decided: lead with regression safety before release instead of observability.",
                },
                {
                  date: "Dec 06",
                  kind: "CHANNEL RULE",
                  note: "LinkedIn carries CTO technical essays; X carries founder build notes.",
                },
                {
                  date: "Dec 05",
                  kind: "BUYER INSIGHT",
                  note: "Series A–C ML leads distrust benchmark claims; lead with deterministic diffing.",
                },
                {
                  date: "Nov 28",
                  kind: "PROHIBITED CLAIM",
                  note: 'Rejected "revolutionary" and "zero-latency" across all outbound drafts.',
                },
              ].map((entry) => (
                <div
                  key={entry.date + entry.kind}
                  className="flex flex-col gap-2 border border-line bg-ink-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-[11px] text-cream-muted">{entry.date}</span>
                    <span className="border border-line bg-ink px-2 py-0.5 font-mono text-[10px] text-pink">
                      {entry.kind}
                    </span>
                  </div>
                  <p className="text-[13px] text-cream">{entry.note}</p>
                </div>
              ))}
            </div>
          )}

          {activeTab === "libraries" && (
            <div className="mt-5 grid gap-4 md:grid-cols-2">
              <div className="border border-line bg-ink-2 p-4">
                <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                  <span>LINKEDIN LIBRARY · 24 APPROVED</span>
                  <span className="text-[#4ADE80]">APPROVED</span>
                </div>
                <p className="mt-2.5 text-[14px] font-medium text-cream">
                  &ldquo;Evals aren&apos;t QA. They&apos;re release hygiene.&rdquo;
                </p>
                <p className="mt-1.5 text-[12px] text-cream-muted">
                  Linked to Positioning v4 · Approved Dec 10 by Maya (CTO)
                </p>
              </div>
              <div className="border border-line bg-ink-2 p-4">
                <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.08em] text-cream-muted">
                  <span>X LIBRARY · 41 APPROVED</span>
                  <span className="text-[#4ADE80]">APPROVED</span>
                </div>
                <p className="mt-2.5 text-[14px] font-medium text-cream">
                  &ldquo;The first production incident is when every AI team switches off manual
                  spot-checks.&rdquo;
                </p>
                <p className="mt-1.5 text-[12px] text-cream-muted">
                  Founder thread · Approved Dec 08
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
