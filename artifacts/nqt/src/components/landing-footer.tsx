import { Link } from "wouter";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };

const FOOTER_FEATURE_LINKS = [
  { label: "Inventory Tracking", href: "/inventory-tracking" },
  { label: "Interactive Warehouse", href: "/interactive-warehouse" },
  { label: "Procurement", href: "/etch-procurement" },
  { label: "Public Inventory", href: "/etch-public-showrooms" },
  { label: "Live On-Site Inventory", href: "/onsite-inventory" },
  { label: "Sales CRM", href: "/sales-crm" },
  { label: "Payments & Finance", href: "/payments-finance" },
  { label: "Business Reporting", href: "/business-reporting" },
  { label: "BYOPP & Integrations", href: "/byopp" },
  { label: "Fraud Prevention", href: "/fraud-prevention" },
  { label: "Sales & Reporting", href: "/idk-yet" },
] as const;

export function LandingFooter({
  copyrightText = "© 2026 etch · Solutions Lifecycle Manager",
}: {
  copyrightText?: string;
}) {
  return (
    <footer className="bg-[#0E0E0E] border-t border-white/10 py-10 text-white">
      <div className="mx-auto flex max-w-[1060px] flex-col items-center justify-between gap-8 px-5 sm:px-8 text-[12px] text-white/55 lg:flex-row lg:items-start">
        <div className="flex flex-col items-center gap-3 lg:items-start">
          <Link
            href="/"
            className="text-[16px] font-bold tracking-[-0.04em] leading-none"
            style={DISPLAY_FONT}
          >
            <span className="text-[#E13D2A]">e</span>
            <span className="text-white">tch.</span>
          </Link>
          <p className="text-center lg:text-left">{copyrightText}</p>
        </div>

        <div className="grid grid-cols-2 gap-x-10 gap-y-6 sm:grid-cols-4">
          <div className="col-span-2 flex flex-col items-center sm:col-span-1 sm:items-start">
            <h2 className="text-[12px] font-bold text-white">Features</h2>
            <div className="mt-1.5 flex flex-col items-center gap-1 font-mono text-[11px] sm:items-start">
              {FOOTER_FEATURE_LINKS.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="transition-colors hover:text-white"
                >
                  {item.label}
                </Link>
              ))}
            </div>
          </div>

          <div className="flex flex-col items-center sm:items-start">
            <h2 className="text-[12px] font-bold text-white">For Discovery</h2>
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
            <h2 className="text-[12px] font-bold text-white">For Clients</h2>
            <div className="mt-1.5 flex flex-col items-center gap-1 font-mono text-[11px] sm:items-start">
              <Link href="/pricing" className="transition-colors hover:text-white">
                Pricing
              </Link>
              <Link href="/faq" className="transition-colors hover:text-white">
                FAQ
              </Link>
              <a
                href="https://calendar.notion.so/meet/stacybradford/chat"
                target="_blank"
                rel="noopener noreferrer"
                className="transition-colors hover:text-white"
              >
                Book a Demo
              </a>
            </div>
          </div>

          <div className="flex flex-col items-center sm:items-start">
            <h2 className="text-[12px] font-bold text-white">Trust &amp; Support</h2>
            <div className="mt-1.5 flex flex-col items-center gap-1 font-mono text-[11px] sm:items-start">
              <Link href="/own-your-data" className="transition-colors hover:text-white">
                Own Your Data
              </Link>
              <Link href="/support" className="transition-colors hover:text-white">
                Support
              </Link>
              <Link href="/login" className="transition-colors hover:text-white">
                Log in
              </Link>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
