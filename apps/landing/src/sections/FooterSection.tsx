import { useRef, useState } from "react";
import { DitheredWordmark, PixelMark } from "../components/PixelMark";
import { dashboardLoginUrl, dashboardSignupUrl } from "../lib/dashboardUrl";

type LegalTopic = "privacy" | "terms";

export function FooterSection() {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [legalTopic, setLegalTopic] = useState<LegalTopic>("privacy");

  const openLegal = (topic: LegalTopic) => {
    setLegalTopic(topic);
    dialogRef.current?.showModal();
  };

  return (
    <footer className="border-t border-line bg-ink text-cream pt-16 pb-10 lg:pt-20">
      <div className="mx-auto w-full max-w-[1440px] px-5 sm:px-8 lg:px-[100px]">
        <div className="grid grid-cols-2 gap-10 md:grid-cols-6 lg:gap-8">
          <div className="col-span-2">
            <a href="#" className="inline-flex items-center gap-2.5 text-cream">
              <PixelMark size={20} />
              <span className="font-display text-[20px] font-medium tracking-[-0.02em]">
                Outpost
              </span>
            </a>
            <p className="mt-4 max-w-[240px] text-[14px] leading-[21px] text-cream-muted">
              Where company intelligence meets marketing execution.
            </p>
          </div>

          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-cream-muted">
              PRODUCT
            </p>
            <ul className="mt-4 space-y-2.5 text-[14px]">
              <li>
                <a href="#capabilities" className="text-cream hover:text-pink">
                  Capabilities
                </a>
              </li>
              <li>
                <a href="#showcase" className="text-cream hover:text-pink">
                  Dashboard
                </a>
              </li>
              <li>
                <a href="#concept" className="text-cream hover:text-pink">
                  Claude integration
                </a>
              </li>
              <li>
                <a href={dashboardSignupUrl} className="text-cream hover:text-pink">
                  Sign up
                </a>
              </li>
              <li>
                <a href={dashboardLoginUrl} className="text-cream hover:text-pink">
                  Log in
                </a>
              </li>
            </ul>
          </div>

          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-cream-muted">
              HOW IT WORKS
            </p>
            <ul className="mt-4 space-y-2.5 text-[14px]">
              <li>
                <a href="#how" className="text-cream hover:text-pink">
                  Setup
                </a>
              </li>
              <li>
                <a href="#concept" className="text-cream hover:text-pink">
                  Remote MCP
                </a>
              </li>
              <li>
                <a href="#showcase" className="text-cream hover:text-pink">
                  Memory
                </a>
              </li>
            </ul>
          </div>

          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-cream-muted">
              COMPANY
            </p>
            <ul className="mt-4 space-y-2.5 text-[14px]">
              <li>
                <a href="#cta" className="text-cream hover:text-pink">
                  Contact
                </a>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => {
                    openLegal("privacy");
                  }}
                  className="text-left text-cream hover:text-pink"
                >
                  Privacy
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => {
                    openLegal("terms");
                  }}
                  className="text-left text-cream hover:text-pink"
                >
                  Terms
                </button>
              </li>
            </ul>
          </div>

          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-cream-muted">
              SOCIAL
            </p>
            <ul className="mt-4 space-y-2.5 text-[14px]">
              <li>
                <a
                  href="https://x.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-cream hover:text-pink"
                >
                  X <span aria-hidden="true">↗</span>
                </a>
              </li>
              <li>
                <a
                  href="https://www.linkedin.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-cream hover:text-pink"
                >
                  LinkedIn <span aria-hidden="true">↗</span>
                </a>
              </li>
            </ul>
          </div>
        </div>

        {/* Full-width dithered "Outpost" wordmark SVG */}
        <div className="mt-16 lg:mt-20">
          <DitheredWordmark />
        </div>

        <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-6 font-mono text-[11px] uppercase tracking-[0.08em] text-cream-muted">
          <span>© 2026 OUTPOST</span>
          <span>BUILT FOR CLAUDE DESKTOP</span>
        </div>
      </div>

      {/* Native accessible dialog for pre-launch Privacy & Terms notice */}
      <dialog
        ref={dialogRef}
        aria-labelledby="legal-dialog-title"
        className="m-auto w-[min(520px,calc(100vw-2rem))] border border-line bg-ink-2 p-7 text-cream backdrop:bg-ink/80"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-pink">
              OUTPOST LEGAL NOTICE
            </p>
            <h2
              id="legal-dialog-title"
              className="mt-2 font-display text-[24px] font-medium tracking-[-0.02em] text-cream"
            >
              {legalTopic === "privacy"
                ? "Privacy Policy (Pre-Launch)"
                : "Terms of Use (Pre-Launch)"}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close legal notice"
            className="border border-line px-2.5 py-1 font-mono text-[12px] text-cream hover:border-cream"
          >
            ESC
          </button>
        </div>

        <p className="mt-4 text-[14px] leading-[22px] text-cream-muted">
          {legalTopic === "privacy"
            ? "This marketing site does not collect email addresses. Account registration, login, and workspace invitations are handled in the Outpost dashboard. No company intelligence or third-party tracking cookies are stored by this marketing preview."
            : "You can create an Outpost account or log in from this site; both open the Outpost dashboard. Full workspace Terms of Service, Data Processing Addendum, and OAuth 2.1 Remote MCP security terms will be published prior to general availability."}
        </p>

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="bg-orange px-5 py-2.5 text-[13px] font-medium text-ink pixel-step-sm hover:bg-orange-hover"
          >
            Close
          </button>
        </div>
      </dialog>
    </footer>
  );
}