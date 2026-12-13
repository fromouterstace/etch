import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Link } from "wouter";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };

interface FeatureMenuItem {
  label: string;
  href?: string;
  comingSoon?: boolean;
}

const FEATURE_ITEMS: FeatureMenuItem[] = [
  { label: "End-To-End Inventory Tracking", href: "/#platform" },
  { label: "Bring Your Own Payment Processor", href: "/#integrations" },
  { label: "AI-Powered Data Entry", href: "/#procurement" },
  { label: "etch. Procurement", href: "/#procurement" },
  { label: "Public Showrooms", href: "/#theatre" },
  { label: "Sales CRM", href: "/#sales" },
  { label: "Fraud Prevention Measures", href: "/#warehouse" },
  { label: "Docusign Signature Integration", comingSoon: true },
  { label: "QuickBooks Integration", comingSoon: true },
];

export function LandingHeader() {
  const [featuresOpen, setFeaturesOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setFeaturesOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setFeaturesOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  return (
    <header className="sticky top-0 z-40 bg-[#161616] border-b border-white/10">
      <div className="mx-auto flex h-16 max-w-[1060px] items-center justify-between px-5 sm:px-8">
        <Link
          href="/"
          className="text-[22px] font-bold tracking-[-0.04em] leading-none"
          style={DISPLAY_FONT}
        >
          <span className="text-[#E13D2A]">e</span>
          <span className="text-white">tch.</span>
        </Link>

        <nav
          aria-label="Primary"
          className="hidden md:flex items-center gap-7 text-[13px] font-medium text-white/80"
        >
          <div
            ref={dropdownRef}
            className="relative"
            onMouseEnter={() => setFeaturesOpen(true)}
            onMouseLeave={() => setFeaturesOpen(false)}
          >
            <button
              type="button"
              data-testid="button-nav-features"
              aria-haspopup="menu"
              aria-expanded={featuresOpen}
              onClick={() => setFeaturesOpen((open) => !open)}
              className="inline-flex items-center gap-1 py-2 transition-colors hover:text-white"
            >
              <span>Features</span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform duration-150 ${
                  featuresOpen ? "rotate-180 text-white" : "text-white/60"
                }`}
              />
            </button>

            {featuresOpen ? (
              <div
                role="menu"
                aria-label="Features"
                data-testid="menu-nav-features"
                className="absolute left-0 top-full w-72 pt-1.5"
              >
                <div className="rounded-xl border border-white/10 bg-[#161616] p-2 shadow-2xl">
                  {FEATURE_ITEMS.map((item) =>
                    item.comingSoon ? (
                      <div
                        key={item.label}
                        role="menuitem"
                        aria-disabled="true"
                        className="flex flex-col rounded-lg px-3 py-2 text-left text-white/55"
                      >
                        <span className="text-[13px] font-medium leading-snug text-white/75">
                          {item.label}
                        </span>
                        <span className="mt-0.5 text-[11px] font-medium tracking-[0.02em] text-[#E13D2A]">
                          Coming Soon
                        </span>
                      </div>
                    ) : (
                      <a
                        key={item.label}
                        href={item.href}
                        role="menuitem"
                        onClick={() => setFeaturesOpen(false)}
                        className="block rounded-lg px-3 py-2 text-[13px] font-medium leading-snug text-white/85 transition-colors hover:bg-white/10 hover:text-white"
                      >
                        {item.label}
                      </a>
                    ),
                  )}
                </div>
              </div>
            ) : null}
          </div>

          <Link href="/faq" className="transition-colors hover:text-white">
            FAQ
          </Link>
          <Link href="/blog" className="transition-colors hover:text-white">
            Blog
          </Link>
          <Link href="/pricing" className="transition-colors hover:text-white">
            Pricing
          </Link>
          <a
            href="https://calendar.notion.so/meet/stacybradford/chat"
            target="_blank"
            rel="noopener noreferrer"
            className="transition-colors hover:text-white"
          >
            Book a Demo
          </a>
        </nav>

        <div className="flex items-center gap-2.5">
          <Link
            href="/login"
            data-testid="button-landing-login"
            className="inline-flex items-center justify-center rounded-full border border-white/80 px-4 sm:px-5 py-1.5 text-[12.5px] sm:text-[13px] font-medium text-white transition-colors hover:bg-white/10"
          >
            Log in
          </Link>
          <Link
            href="/login?mode=trial"
            data-testid="button-landing-trial"
            className="inline-flex items-center justify-center rounded-full bg-[#E13D2A] px-4 sm:px-5 py-1.5 text-[12.5px] sm:text-[13px] font-medium text-white transition-colors hover:bg-[#CA3322]"
          >
            Click here for a 30 day free trial
          </Link>
        </div>
      </div>
    </header>
  );
}
