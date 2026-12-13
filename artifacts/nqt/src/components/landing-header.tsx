import { Link } from "wouter";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };

export function LandingHeader() {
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
          <a href="/#platform" className="transition-colors hover:text-white">
            Features
          </a>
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
