import { useEffect } from "react";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };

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
        <section className="relative flex-1 overflow-hidden bg-white py-20 sm:py-28">
          <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="relative z-10 mx-auto max-w-[1060px] space-y-8 px-5 sm:px-8">
            <div className="max-w-[800px] rounded-2xl bg-[#F4F3EE] px-7 py-9 sm:px-12 sm:py-12 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <h1
                className="font-bold leading-[0.94] tracking-[-0.045em] text-[#161616] text-[clamp(3.5rem,9vw,6rem)]"
                style={DISPLAY_FONT}
              >
                WIP
              </h1>
            </div>

            <div className="rounded-2xl bg-[#F4F3EE] p-7 sm:p-10 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C83E2B]">
                BYOPP &amp; INTEGRATIONS
              </p>
              <h2
                className="mt-3 max-w-[700px] text-[32px] sm:text-[44px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
                style={DISPLAY_FONT}
              >
                Bring your own payment processor. Unlock native checkouts.
              </h2>
              <p className="mt-4 max-w-[620px] text-[14.5px] leading-[1.6] text-[#45443F]">
                With <strong className="font-semibold text-[#161616]">BYOPP</strong>, companies
                continue using their partnered payment processor while adding a native checkout
                channel powered by etch. Credentials are encrypted at rest with AES-256-GCM, and
                cash, check, or wire work with no credentials at all.
              </p>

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
