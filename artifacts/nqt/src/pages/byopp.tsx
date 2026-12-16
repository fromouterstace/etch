import { useEffect } from "react";
import { Link } from "wouter";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };
const DEMO_URL = "https://calendar.notion.so/meet/stacybradford/chat";

const LIVE_INTEGRATIONS = [
  {
    name: "BYOPP · Your Payment Processor",
    body: "Bring your own payment processor (Stripe, Square, and more) for native checkouts without giving up your partnered rates.",
  },
  {
    name: "Claude AI Automation",
    body: "Automated data entry for supplier invoices, packing lists, exact slab dimensions and weights, and showroom bundle verification.",
  },
  {
    name: "THEATRE · AI-Crawlable Showroom",
    body: "Live public inventory showcase engineered so search engines and AI assistants can crawl your stock for stronger AEO/GEO.",
  },
  {
    name: "Branded Email Delivery",
    body: "Itemized HTML quotes and invoices sent directly from your workspace with native checkout pay links attached.",
  },
] as const;

const COMING_SOON_INTEGRATIONS = [
  {
    name: "QuickBooks & Quicken Integration",
    body: "Automated accounting sync connecting etch. sales invoices, native checkout payments, cost basis, and financial reporting straight to your books.",
  },
  {
    name: "DocuSign Integration",
    body: "Automated signature workflows for customer quotes, slab hold authorizations, and final delivery sign-offs without chasing paper.",
  },
] as const;

export default function ByoppPage() {
  useEffect(() => {
    document.title = "Bring Your Own Payment Processor — etch.";
  }, []);

  return (
    <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616] overflow-x-hidden">
      <LandingHeader />
      <main className="flex-1 flex flex-col">
        <section className="relative flex-1 overflow-hidden bg-white py-16 sm:py-24">
          <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="relative z-10 mx-auto max-w-[1060px] space-y-8 px-5 sm:px-8">
            <div className="rounded-2xl bg-[#F4F3EE] p-7 sm:p-10 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C83E2B]">
                BYOPP &amp; INTEGRATIONS
              </p>
              <h1
                className="mt-3 max-w-[720px] text-[clamp(2.25rem,5vw,3.5rem)] font-bold leading-[1.06] tracking-[-0.035em] text-[#161616]"
                style={DISPLAY_FONT}
              >
                Bring your own payment processor. Unlock native checkouts.
              </h1>
              <div className="mt-5 h-[2.5px] w-14 bg-[#D4442C]" />
              <p className="mt-5 max-w-[640px] text-[15px] leading-[1.65] text-[#45443F]">
                With <strong className="font-semibold text-[#161616]">BYOPP</strong>, companies
                continue using their partnered payment processor while adding a native checkout
                channel powered by etch. Credentials are encrypted at rest with AES-256-GCM, and
                cash, check, or wire work with no credentials at all.
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <a
                  href={DEMO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center rounded-full bg-[#161616] px-6 py-2.5 text-[13.5px] font-medium text-white transition-colors hover:bg-[#2A2927]"
                >
                  Book a Demo
                </a>
                <Link
                  href="/payments-finance"
                  className="inline-flex items-center justify-center rounded-full border border-black/15 bg-white px-5 py-2.5 text-[13.5px] font-medium text-[#161616] transition-colors hover:bg-black/5"
                >
                  Explore Payments &amp; Finance
                </Link>
                <Link
                  href="/sales-crm"
                  className="inline-flex items-center justify-center rounded-full border border-black/15 bg-white px-5 py-2.5 text-[13.5px] font-medium text-[#161616] transition-colors hover:bg-black/5"
                >
                  Explore Sales CRM
                </Link>
              </div>

              <div className="mt-9 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {LIVE_INTEGRATIONS.map((item) => (
                  <div
                    key={item.name}
                    className="rounded-xl border border-[#161616] bg-white p-5 sm:p-6"
                  >
                    <span className="inline-block rounded-full bg-[#161616] px-2.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.12em] text-white">
                      LIVE
                    </span>
                    <h3 className="mt-3.5 text-[15.5px] font-bold text-[#161616]">{item.name}</h3>
                    <p className="mt-2 text-[13px] leading-[1.55] text-[#4A4945]">{item.body}</p>
                  </div>
                ))}
              </div>

              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                {COMING_SOON_INTEGRATIONS.map((item) => (
                  <div
                    key={item.name}
                    className="rounded-xl border border-dashed border-[#161616] bg-white/75 p-5 sm:p-6"
                  >
                    <span className="inline-block rounded-full bg-[#E3DFD6] px-2.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.12em] text-[#5C5A54]">
                      COMING SOON
                    </span>
                    <h3 className="mt-3.5 text-[15.5px] font-bold text-[#161616]">{item.name}</h3>
                    <p className="mt-2 text-[13px] leading-[1.55] text-[#4A4945]">{item.body}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      </main>
      <LandingFooter />
    </div>
  );
}
