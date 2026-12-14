import { CapabilitiesSection } from "./sections/CapabilitiesSection";
import { ConceptSection } from "./sections/ConceptSection";
import { FinalCTASection } from "./sections/FinalCTASection";
import { FooterSection } from "./sections/FooterSection";
import { HeroHeader, HeroSection } from "./sections/HeroSection";
import { HowItWorksSection } from "./sections/HowItWorksSection";
import { OutcomesSection } from "./sections/OutcomesSection";
import { ProblemSection } from "./sections/ProblemSection";
import { ProductShowcaseSection } from "./sections/ProductShowcaseSection";

export function App() {
  return (
    <div className="min-h-screen overflow-x-clip bg-ink text-cream">
      <a href="#hero-heading" className="skip-link">
        Skip to main content
      </a>

      <HeroHeader />

      <main>
        <HeroSection />
        <ProblemSection />
        <ConceptSection />
        <CapabilitiesSection />
        <HowItWorksSection />
        <ProductShowcaseSection />
        <OutcomesSection />
        <FinalCTASection />
      </main>

      <FooterSection />
    </div>
  );
}
