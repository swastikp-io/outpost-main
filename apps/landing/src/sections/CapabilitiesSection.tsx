import { useState } from "react";
import { PixelIcon, type CapabilityIconName } from "../components/PixelMark";
import { Reveal } from "../components/Reveal";
import { SectionHeader } from "../components/SectionEyebrow";

interface CapabilityItem {
  number: string;
  title: string;
  description: string;
  icon: CapabilityIconName;
  sharedChips: readonly string[];
}

interface CapabilityLayer {
  layerCode: string;
  layerName: string;
  items: readonly CapabilityItem[];
}

const CAPABILITY_LAYERS: readonly CapabilityLayer[] = [
  {
    layerCode: "LAYER A",
    layerName: "Understand",
    items: [
      {
        number: "01",
        title: "Market Intelligence & Customer Psychology",
        description: "Markets, pain points, purchase triggers and openings.",
        icon: "market",
        sharedChips: ["Company context", "ICP", "Competitors", "Insights"],
      },
      {
        number: "02",
        title: "Positioning & Differentiation",
        description: "A distinct market position and a defensible edge.",
        icon: "positioning",
        sharedChips: ["Company context", "Competitors", "Decisions", "Brand voice"],
      },
      {
        number: "08",
        title: "AI Product & Technical Literacy",
        description: "Enough depth to explain what your product actually does.",
        icon: "technical",
        sharedChips: ["Company context", "ICP", "Approved content"],
      },
    ],
  },
  {
    layerCode: "LAYER B",
    layerName: "Communicate",
    items: [
      {
        number: "03",
        title: "Technical Storytelling & Copywriting",
        description: "Complex products turned into clear, compelling language.",
        icon: "storytelling",
        sharedChips: ["Brand voice", "Approved content", "Decisions"],
      },
      {
        number: "04",
        title: "Go-to-Market Strategy",
        description: "Launch plans, channel choices and distribution systems.",
        icon: "gtm",
        sharedChips: ["Company context", "ICP", "Decisions", "Insights"],
      },
      {
        number: "07",
        title: "Community & Ecosystem",
        description: "Communities, partnerships and distribution networks.",
        icon: "community",
        sharedChips: ["Brand voice", "Approved content", "Insights"],
      },
    ],
  },
  {
    layerCode: "LAYER C",
    layerName: "Grow & measure",
    items: [
      {
        number: "05",
        title: "Growth Marketing & Experimentation",
        description: "Experiments that improve acquisition and conversion.",
        icon: "growth",
        sharedChips: ["ICP", "Decisions", "Insights"],
      },
      {
        number: "06",
        title: "B2B Sales & Revenue",
        description: "Marketing activity connected to pipeline and revenue.",
        icon: "revenue",
        sharedChips: ["Company context", "ICP", "Approved content"],
      },
      {
        number: "09",
        title: "Marketing Analytics & BI",
        description: "Adoption, acquisition, retention and business outcomes.",
        icon: "analytics",
        sharedChips: ["Decisions", "Insights"],
      },
    ],
  },
];

const SHARED_CHIPS = [
  "Company context",
  "ICP",
  "Competitors",
  "Brand voice",
  "Decisions",
  "Approved content",
  "Insights",
] as const;

export function CapabilitiesSection() {
  const [activeNumber, setActiveNumber] = useState<string | null>(null);

  const activeCapability = CAPABILITY_LAYERS.flatMap((layer) => layer.items).find(
    (item) => item.number === activeNumber,
  );

  return (
    <section
      id="capabilities"
      aria-labelledby="capabilities-heading"
      className="bg-cream text-ink py-20 lg:py-[140px]"
    >
      <div className="mx-auto w-full max-w-[1440px] px-5 sm:px-8 lg:px-[100px]">
        <Reveal delayIndex={0}>
          <SectionHeader
            headingId="capabilities-heading"
            eyebrow="[04] CAPABILITIES"
            tone="light"
            title="Nine disciplines. One coordinated marketing brain."
            description="Each discipline is a specialist. All nine read from the same company context and write back to the same memory, so research shapes positioning, and positioning shapes every post."
          />
        </Reveal>

        <Reveal delayIndex={1} className="mt-14">
          <div className="border-t-2 border-ink">
            {CAPABILITY_LAYERS.map((layer) => (
              <div
                key={layer.layerCode}
                className="border-b border-cream-line xl:grid xl:grid-cols-[190px_repeat(3,1fr)]"
              >
                {/* Row header on tablet (1024) & mobile (390); left column on 1440 */}
                <div className="border-b border-cream-line py-5 xl:border-r xl:border-b-0 xl:py-8 xl:pr-5">
                  <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-ink-muted">
                    {layer.layerCode}
                  </p>
                  <h3 className="mt-1 font-display text-[20px] font-medium tracking-[-0.02em] text-ink">
                    {layer.layerName}
                  </h3>
                </div>

                {/* Grouped list on 390 mobile; 3-col board on md+ (1024 & 1440) */}
                <div className="grid grid-cols-1 divide-y divide-cream-line md:grid-cols-3 md:divide-x md:divide-y-0 md:divide-cream-line xl:contents">
                  {layer.items.map((item) => {
                    const isActive = activeNumber === item.number;
                    return (
                      <div
                        key={item.number}
                        tabIndex={0}
                        onMouseEnter={() => {
                          setActiveNumber(item.number);
                        }}
                        onMouseLeave={() => {
                          setActiveNumber(null);
                        }}
                        onFocus={() => {
                          setActiveNumber(item.number);
                        }}
                        onBlur={() => {
                          setActiveNumber(null);
                        }}
                        className={`relative flex flex-col justify-between p-6 transition-colors duration-150 lg:p-8 ${isActive ? "bg-cream-2" : "bg-transparent"
                          }`}
                      >
                        <div className="flex items-start justify-between gap-4">
                          <span className="font-mono text-[11px] text-ink-muted">
                            {item.number}
                          </span>
                          <PixelIcon name={item.icon} size={24} />
                        </div>

                        <div className="mt-8">
                          <h4 className="font-display text-[20px] leading-[1.2] font-medium tracking-[-0.02em] text-ink">
                            {item.title}
                          </h4>
                          <p className="mt-2.5 text-[14px] leading-[21px] text-ink-muted">
                            {item.description}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          {/* Dashed ticks connecting columns into Shared Layer */}
          <div
            aria-hidden="true"
            className="hidden h-7 grid-cols-3 md:grid xl:grid-cols-[190px_repeat(3,1fr)]"
          >
            <div className="hidden xl:block" />
            {(CAPABILITY_LAYERS[2]?.items ?? []).map((item, colIdx) => {
              const colActive = CAPABILITY_LAYERS.some(
                (layer) => layer.items[colIdx]?.number === activeNumber,
              );
              return (
                <div key={item.number} className="flex justify-center">
                  <div
                    className={`h-full border-l border-dashed transition-colors duration-150 ${colActive ? "border-pink" : "border-ink/40"
                      }`}
                  />
                </div>
              );
            })}
          </div>

          {/* Ink Shared Layer Bar */}
          <div className="flex flex-col justify-between gap-4 bg-ink px-6 py-4 text-cream lg:flex-row lg:items-center">
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.08em] text-cream">
                <span aria-hidden="true" className="h-2 w-2 bg-pink" />
                <span>SHARED LAYER</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {SHARED_CHIPS.map((chip) => {
                  const isHighlighted = activeCapability?.sharedChips.includes(chip) ?? false;
                  return (
                    <span
                      key={chip}
                      className={`inline-flex items-center gap-1.5 border px-2.5 py-1 text-[12px] transition-colors duration-150 ${isHighlighted
                        ? "border-pink bg-pink/15 text-cream"
                        : "border-line bg-ink-2 text-cream"
                        }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`h-1.5 w-1.5 ${isHighlighted ? "bg-pink" : "bg-orange"}`}
                      />
                      <span>{chip}</span>
                    </span>
                  );
                })}
              </div>
            </div>

            <p className="font-mono text-[12px] text-cream-muted">All nine read and write here.</p>
          </div>
        </Reveal>
      </div>
    </section>
  );
}