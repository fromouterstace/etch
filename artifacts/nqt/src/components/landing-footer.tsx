import { Link } from "wouter";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };

export function LandingFooter({
  copyrightText = "© 2026 etch · Solutions Lifecycle Manager",
}: {
  copyrightText?: string;
}) {
  return (
    <footer className="bg-[#0E0E0E] border-t border-white/10 py-8 text-white">
      <div className="mx-auto flex max-w-[1060px] flex-col items-center justify-between gap-6 px-5 sm:flex-row sm:items-start sm:px-8 text-[12px] text-white/55">
        <Link
          href="/"
          className="text-[16px] font-bold tracking-[-0.04em] leading-none"
          style={DISPLAY_FONT}
        >
          <span className="text-[#E13D2A]">e</span>
          <span className="text-white">tch.</span>
        </Link>

        <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start sm:gap-10">
          <div className="flex flex-col items-center sm:items-start">
            <p className="text-[12px] font-bold text-white">For Discovery</p>
            <div className="mt-1.5 flex flex-col items-center gap-1 font-mono text-[11px] sm:items-start">
              <a
                href="/llms.txt"
                target="_blank"
                rel="noopener noreferrer"
                className="transition-colors hover:text-white"
              >
                llms.txt
              </a>
              <a
                href="/sitemap.xml"
                target="_blank"
                rel="noopener noreferrer"
                className="transition-colors hover:text-white"
              >
                sitemap.xml
              </a>
              <a
                href="/robots.txt"
                target="_blank"
                rel="noopener noreferrer"
                className="transition-colors hover:text-white"
              >
                robots.txt
              </a>
            </div>
          </div>

          <div className="flex flex-col items-center sm:items-start">
            <p className="text-[12px] font-bold text-white">For Clients</p>
            <div className="mt-1.5 flex flex-col items-center gap-1 font-mono text-[11px] sm:items-start">
              <Link href="/faq" className="transition-colors hover:text-white">
                FAQ
              </Link>
              <Link href="/blog" className="transition-colors hover:text-white">
                Blog
              </Link>
              <a
                href="https://calendar.notion.so/meet/stacybradford/chat"
                target="_blank"
                rel="noopener noreferrer"
                className="transition-colors hover:text-white"
              >
                Book a Demo
              </a>
              <Link href="/onboarding" className="transition-colors hover:text-white">
                Start Your Free 30 Day Trial
              </Link>
            </div>
          </div>

          <div className="flex flex-col items-center sm:items-start">
            <p className="text-[12px] font-bold text-white">House Keeping</p>
            <div className="mt-1.5 flex flex-col items-center gap-1 font-mono text-[11px] sm:items-start">
              <Link href="/own-your-data" className="transition-colors hover:text-white">
                Own Your Data
              </Link>
              <Link href="/ccpa" className="transition-colors hover:text-white">
                CCPA
              </Link>
              <Link href="/tou" className="transition-colors hover:text-white">
                Terms of Use
              </Link>
            </div>
          </div>

          <div className="flex flex-col items-center sm:items-start">
            <p className="text-[12px] font-bold text-white">Company</p>
            <div className="mt-1.5 flex flex-col items-center gap-1 font-mono text-[11px] sm:items-start">
              <Link href="/about" className="transition-colors hover:text-white">
                About
              </Link>
              <Link href="/support" className="transition-colors hover:text-white">
                Support
              </Link>
              <Link href="/contact-us" className="transition-colors hover:text-white">
                Contact Us
              </Link>
            </div>
          </div>
        </div>

        <p>{copyrightText}</p>
      </div>
    </footer>
  );
}
