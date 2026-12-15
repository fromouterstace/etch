import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Menu, X } from "lucide-react";
import { Link } from "wouter";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };

interface FeatureMenuItem {
  label: string;
  href: string;
  comingSoon?: boolean;
  testId?: string;
}

const FEATURE_ITEMS: FeatureMenuItem[] = [
  { label: "End-To-End Inventory Tracking", href: "/inventory-tracking" },
  {
    label: "Interactive Warehouse",
    href: "/interactive-warehouse",
    testId: "link-feature-interactive-warehouse",
  },
  { label: "Bring Your Own Payment Processor", href: "/byopp" },
  { label: "AI-Powered Data Entry", href: "/ai-data-entry" },
  { label: "etch. Procurement", href: "/etch-procurement" },
  { label: "Movement Memos", href: "/movement-memos", testId: "link-feature-movement-memos" },
  { label: "Public Showrooms", href: "/etch-public-showrooms" },
  { label: "Sales CRM", href: "/sales-crm" },
  { label: "Fraud Prevention Measures", href: "/fraud-prevention-measures" },
  { label: "Docusign Signature Integration", href: "/coming-soon", comingSoon: true },
  { label: "QuickBooks Integration", href: "/coming-soon", comingSoon: true },
];

const MOBILE_FEATURE_ITEMS = [
  { label: "Procurement", href: "/etch-procurement" },
  { label: "Warehouse grid", href: "/interactive-warehouse" },
  { label: "Slab tracking", href: "/inventory-tracking" },
  { label: "Public showroom", href: "/etch-public-showrooms" },
  { label: "Sales CRM", href: "/sales-crm" },
  { label: "Business reporting", href: "/reporting" },
] as const;

export function LandingHeader() {
  const [featuresOpen, setFeaturesOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const desktopFeaturesButtonRef = useRef<HTMLButtonElement>(null);
  const mobileMenuButtonRef = useRef<HTMLButtonElement>(null);
  const mobilePanelRef = useRef<HTMLDivElement>(null);

  const closeMobileMenu = useCallback(() => {
    setMobileMenuOpen(false);
    requestAnimationFrame(() => {
      const focusTarget = window.matchMedia("(min-width: 768px)").matches
        ? desktopFeaturesButtonRef.current
        : mobileMenuButtonRef.current;
      focusTarget?.focus();
    });
  }, []);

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

  useEffect(() => {
    if (!mobileMenuOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusFrame = requestAnimationFrame(() => {
      mobilePanelRef.current
        ?.querySelector<HTMLElement>("[data-menu-initial-focus]")
        ?.focus({ preventScroll: true });
    });

    function handleOutsidePointerDown(event: PointerEvent) {
      const target = event.target;
      if (
        target instanceof Node &&
        !mobilePanelRef.current?.contains(target) &&
        !mobileMenuButtonRef.current?.contains(target)
      ) {
        closeMobileMenu();
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMobileMenu();
      }
    }

    function handleResize() {
      if (window.matchMedia("(min-width: 768px)").matches) closeMobileMenu();
    }

    document.addEventListener("pointerdown", handleOutsidePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleResize);
    return () => {
      cancelAnimationFrame(focusFrame);
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("pointerdown", handleOutsidePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleResize);
    };
  }, [closeMobileMenu, mobileMenuOpen]);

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
          className="hidden md:flex items-center gap-3 whitespace-nowrap text-[14px] font-medium text-white/80 min-[1181px]:gap-7 min-[1181px]:text-[13px]"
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
              ref={desktopFeaturesButtonRef}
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
                  {FEATURE_ITEMS.map((item) => (
                    <Link
                      key={item.label}
                      href={item.href}
                      data-testid={item.testId}
                      role="menuitem"
                      onClick={() => setFeaturesOpen(false)}
                      className="flex flex-col rounded-lg px-3 py-2 text-left text-white/85 transition-colors hover:bg-white/10 hover:text-white"
                    >
                      <span className="text-[13px] font-medium leading-snug">
                        {item.label}
                      </span>
                      {item.comingSoon ? (
                        <span className="mt-0.5 text-[11px] font-medium tracking-[0.02em] text-[#E13D2A]">
                          Coming Soon
                        </span>
                      ) : null}
                    </Link>
                  ))}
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
            className="hidden md:inline-flex items-center justify-center whitespace-nowrap rounded-full border border-white/80 px-4 sm:px-5 py-1.5 text-[12.5px] sm:text-[13px] font-medium text-white transition-colors hover:bg-white/10"
          >
            Log in
          </Link>
          <Link
            href="/onboarding"
            data-testid="button-landing-trial"
            className="inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-full bg-[#E13D2A] px-3 sm:px-5 py-1.5 text-[12.5px] sm:text-[13px] font-medium text-white transition-colors hover:bg-[#CA3322]"
          >
            <span className="hidden min-[360px]:inline">Start Your 30 Day Free Trial</span>
            <span className="min-[360px]:hidden">Free trial</span>
          </Link>
          <button
            ref={mobileMenuButtonRef}
            type="button"
            data-testid="button-mobile-menu"
            aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileMenuOpen}
            aria-controls="landing-mobile-menu"
            onClick={() => (mobileMenuOpen ? closeMobileMenu() : setMobileMenuOpen(true))}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white md:hidden"
          >
            {mobileMenuOpen ? (
              <X aria-hidden="true" className="h-6 w-6" />
            ) : (
              <Menu aria-hidden="true" className="h-6 w-6" />
            )}
          </button>
        </div>
      </div>

      <div
        id="landing-mobile-menu"
        ref={mobilePanelRef}
        aria-hidden={!mobileMenuOpen}
        className={`absolute left-0 right-0 top-full max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain border-t border-white/10 bg-[#141414] px-5 pb-4 pt-2 shadow-2xl transition-[opacity,transform] duration-200 md:hidden ${
          mobileMenuOpen
            ? "visible translate-y-0 opacity-100"
            : "invisible -translate-y-2 opacity-0"
        }`}
      >
        <nav aria-label="Mobile primary" className="mx-auto max-w-[1060px]">
          <div className="flex min-h-12 items-center border-b border-white/15 text-[18px] font-medium text-white">
            Features
          </div>
          {MOBILE_FEATURE_ITEMS.map((item, index) => (
            <Link
              key={item.label}
              href={item.href}
              data-testid={`link-mobile-feature-${item.label.toLowerCase().replaceAll(" ", "-")}`}
              data-menu-initial-focus={index === 0 ? "true" : undefined}
              onClick={closeMobileMenu}
              className="flex min-h-12 items-center border-b border-white/15 pl-5 text-[18px] font-normal text-white/90 transition-colors hover:bg-white/5 hover:text-white"
            >
              {item.label}
            </Link>
          ))}
          <Link
            href="/faq"
            onClick={closeMobileMenu}
            className="flex min-h-12 items-center border-b border-white/15 text-[18px] font-medium text-white transition-colors hover:bg-white/5"
          >
            FAQ
          </Link>
          <Link
            href="/blog"
            onClick={closeMobileMenu}
            className="flex min-h-12 items-center border-b border-white/15 text-[18px] font-medium text-white transition-colors hover:bg-white/5"
          >
            Blog
          </Link>
          <Link
            href="/pricing"
            onClick={closeMobileMenu}
            className="flex min-h-12 items-center border-b border-white/15 text-[18px] font-medium text-white transition-colors hover:bg-white/5"
          >
            Pricing
          </Link>
          <a
            href="https://calendar.notion.so/meet/stacybradford/chat"
            target="_blank"
            rel="noopener noreferrer"
            onClick={closeMobileMenu}
            className="flex min-h-12 items-center border-b border-white/15 text-[18px] font-medium text-white transition-colors hover:bg-white/5"
          >
            Book a Demo
          </a>
          <Link
            href="/login"
            onClick={closeMobileMenu}
            className="flex min-h-12 items-center text-[18px] font-medium text-white transition-colors hover:bg-white/5"
          >
            Log in
          </Link>
        </nav>
      </div>
    </header>
  );
}
