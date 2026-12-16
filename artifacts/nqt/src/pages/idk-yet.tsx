import { useEffect } from "react";
import { Link } from "wouter";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };
const DEMO_URL = "https://calendar.notion.so/meet/stacybradford/chat";

const SALES_CARDS = [
  {
    title: "Mobile quoting & invoicing",
    body: "Sales reps generate quotes and invoices right from their Android or iOS phones on the showroom floor — locking slabs the instant they're attached so nothing is double-sold.",
    bullets: [
      "Built for iOS and Android browsers",
      "Instant slab hold and auto-release if cancelled",
    ],
  },
  {
    title: "Sales tracking",
    body: "Track quoted, invoiced, and closed revenue, open pipeline, win rate, and monthly rep goals across every retail location in real time.",
    bullets: [
      "Per-rep personal dashboards and goals",
      "Full client directory with linked quotes",
    ],
  },
  {
    title: "Native checkouts & BYOPP",
    body: "Open an additional payment channel with native checkouts powered by your partnered payment processor and etch. — showing card and cash totals clearly.",
    bullets: [
      "Embedded pay links in every invoice email",
      "Keep your existing processor rates and relationship",
    ],
  },
  {
    title: "Financial reporting",
    body: "Real-time inventory valuation, per-slab cost basis, margin tracking, invoice aging, payment success rates, and CSV exports built for owners and finance teams.",
    bullets: [
      "Multi-location revenue and stock rollups",
      "Exportable ledgers for month-end close",
    ],
  },
] as const;

const WHY_ETCH_CARDS = [
  {
    num: "01",
    title: "Granular inventory & Movement Memos",
    body: "Inventory isn't just expensive — it's 4.3 billion years in the making. Track every slab's exact dimensions, weight, Den, and auditable QOS Movement Memo from quarry to closed sale.",
  },
  {
    num: "02",
    title: "Automated data entry with Claude",
    body: "Upload supplier commercial invoices and packing lists as PDFs or photos. Claude extracts every material line, crate, and slab automatically — eliminating manual spreadsheet entry.",
  },
  {
    num: "03",
    title: "NIGEL oversight & fraud prevention",
    body: "Baked-in data integrity with NIGEL safeguards (No Immutable Goods Erroneously Lost). Inventory is never hard-deleted, and voids or deletions require dual-key approval.",
  },
  {
    num: "04",
    title: "Scale every warehouse & showroom",
    body: "Scale naturally with repeatable processes that give leadership live visibility and insights across all of your retail showrooms and warehouse locations.",
  },
] as const;

export default function IdkYetPage() {
  useEffect(() => {
    document.title = "Sales & Reporting — etch.";
  }, []);

  return (
    <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616] overflow-x-hidden">
      <LandingHeader />
      <main className="flex-1 flex flex-col">
        <section id="sales" className="relative flex-1 overflow-hidden bg-white py-16 sm:py-24">
          <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="relative z-10 mx-auto max-w-[1060px] space-y-8 px-5 sm:px-8">
            <div className="rounded-2xl bg-[#F4F3EE] p-7 sm:p-10 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C83E2B]">
                SALES, MOBILE QUOTING &amp; FINANCIAL REPORTING
              </p>
              <h1
                className="mt-3 max-w-[700px] text-[32px] sm:text-[44px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
                style={DISPLAY_FONT}
              >
                Quote from iOS or Android, get paid natively, and know your numbers.
              </h1>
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
                  href="/sales-crm"
                  className="inline-flex items-center justify-center rounded-full border border-black/15 bg-white px-5 py-2.5 text-[13.5px] font-medium text-[#161616] transition-colors hover:bg-black/5"
                >
                  Explore Sales CRM
                </Link>
                <Link
                  href="/business-reporting"
                  className="inline-flex items-center justify-center rounded-full border border-black/15 bg-white px-5 py-2.5 text-[13.5px] font-medium text-[#161616] transition-colors hover:bg-black/5"
                >
                  Explore Business Reporting
                </Link>
                <Link
                  href="/byopp"
                  className="inline-flex items-center justify-center rounded-full border border-black/15 bg-white px-5 py-2.5 text-[13.5px] font-medium text-[#161616] transition-colors hover:bg-black/5"
                >
                  Explore BYOPP
                </Link>
              </div>

              <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {SALES_CARDS.map((card) => (
                  <div
                    key={card.title}
                    className="rounded-xl border border-[#161616] bg-white p-6 flex flex-col"
                  >
                    <h3 className="text-[15.5px] font-bold text-[#161616]">{card.title}</h3>
                    <p className="mt-3 text-[13px] leading-[1.58] text-[#4A4945]">{card.body}</p>
                    <ul className="mt-4 space-y-2 text-[12.5px] leading-[1.5] text-[#4A4945]">
                      {card.bullets.map((bullet) => (
                        <li key={bullet} className="flex gap-2">
                          <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[#161616]" />
                          <span>{bullet}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl bg-[#F4F3EE] p-7 sm:p-10 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C83E2B]">
                BUILT FOR STONE OPERATORS
              </p>
              <h2
                className="mt-3 max-w-[700px] text-[32px] sm:text-[44px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
                style={DISPLAY_FONT}
              >
                Granular inventory tracking, AI automation, and fraud-proof governance in one OS.
              </h2>

              <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {WHY_ETCH_CARDS.map((card) => (
                  <div
                    key={card.num}
                    className="rounded-xl border border-[#161616] bg-white p-6"
                  >
                    <div
                      className="text-[26px] font-bold leading-none text-[#E13D2A]"
                      style={DISPLAY_FONT}
                    >
                      {card.num}
                    </div>
                    <h3 className="mt-4 text-[15px] font-bold text-[#161616]">{card.title}</h3>
                    <p className="mt-2.5 text-[13px] leading-[1.58] text-[#4A4945]">{card.body}</p>
                  </div>
                ))}
              </div>
              <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2">
                <Link
                  href="/fraud-prevention"
                  className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#B83D27] transition-colors hover:text-[#982F1D]"
                >
                  <span>Explore NIGEL fraud prevention</span>
                  <span aria-hidden="true">→</span>
                </Link>
                <Link
                  href="/onsite-inventory"
                  className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#161616] transition-colors hover:text-[#B83D27]"
                >
                  <span>Browse live on-site inventory</span>
                  <span aria-hidden="true">→</span>
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>
      <LandingFooter />
    </div>
  );
}
