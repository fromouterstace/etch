import { useEffect } from "react";
import { Link } from "wouter";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };
const DEMO_URL = "https://calendar.notion.so/meet/stacybradford/chat";
const assetUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

function CTA({ dark = false }: { dark?: boolean }) {
  return <div className="mt-6 flex flex-wrap gap-3">
    <Link href="/onboarding" className="inline-flex items-center justify-center rounded-full bg-[#D4442C] px-6 py-2.5 text-[13.5px] font-medium text-white hover:bg-[#BE3923]">Get started with Vanessa</Link>
    <a href={DEMO_URL} target="_blank" rel="noopener noreferrer" className={`inline-flex items-center justify-center rounded-full px-6 py-2.5 text-[13.5px] font-medium text-white ${dark ? "border border-white/60 hover:bg-white/10" : "bg-[#161616] hover:bg-[#2A2927]"}`}>Book a Demo</a>
  </div>;
}

function Eyebrow({ children, dark = false }: { children: string; dark?: boolean }) {
  return <p className={`text-[11px] font-semibold uppercase tracking-[0.14em] ${dark ? "text-[#D97A54]" : "text-[#B83D27]"}`}>{children}</p>;
}

function Screenshot({ src, alt, className = "" }: { src: string; alt: string; className?: string }) {
  return <img src={assetUrl(src)} alt={alt} className={`block h-auto w-full rounded-xl border border-black/5 shadow-[0_16px_40px_rgba(0,0,0,0.1)] ${className}`} />;
}

export default function PaymentsFinancePage() {
  useEffect(() => { document.title = "Payments & Finance — etch."; }, []);
  return <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616] overflow-x-hidden scroll-smooth">
    <LandingHeader />
    <main className="flex-1">
      <section className="relative overflow-hidden py-12 sm:py-16">
        <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
        <div className="relative z-10 mx-auto max-w-[1060px] px-5 sm:px-8">
          <div className="grid items-center gap-7 rounded-2xl bg-[#F4F3EE] px-7 py-9 sm:px-12 sm:py-12 lg:grid-cols-12">
            <div className="lg:col-span-8">
              <Eyebrow>PAYMENTS &amp; FINANCE</Eyebrow>
              <h1 className="mt-3 max-w-[760px] text-[clamp(2.35rem,5.2vw,3.6rem)] font-bold leading-[1.04] tracking-[-0.04em]" style={DISPLAY_FONT}>Get paid faster. Know what you really made.</h1>
              <p className="mt-5 max-w-[730px] text-[15px] leading-[1.65] text-[#45433E]">Money in, money out, and the true cost of every slab, in one place and synced to QuickBooks. Etch links what you receive to what you sell, so your margins are real, not estimated.</p>
              <CTA />
            </div>
            <div className="mx-auto w-full max-w-[220px] lg:col-span-4 lg:max-w-[245px]">
              <Screenshot src="/images/payments-finance/payments-phone-hero.jpg" alt="Etch Payments and Finance dashboard on a phone" className="rounded-[1.4rem] border-0 shadow-none" />
            </div>
          </div>
        </div>
      </section>

      <section className="py-14 sm:py-20">
        <div className="mx-auto grid max-w-[1060px] gap-8 px-5 sm:px-8 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-5">
            <Eyebrow>MONEY IN</Eyebrow>
            <h2 className="mt-2.5 text-[30px] font-bold leading-tight sm:text-[38px]" style={DISPLAY_FONT}>Every invoice, every payment, every goal.</h2>
            <p className="mt-3.5 text-[14.5px] leading-[1.65] text-[#45433E]">See what you billed, what you collected, and what fees and discounts took, month to date.</p>
            <div className="mt-7 space-y-5">
              {[
                ["Checkout on every invoice", "Customers pay by card or bank right from the quote or invoice."],
                ["Fees in plain sight", "Processing fees, discounts, and tax are split out, so net revenue is the real number."],
                ["Goals the whole team can see", "Invoice count, revenue, team bonuses, and rep targets, with progress bars."],
              ].map(([title, body]) => <div key={title} className="border-t border-black/10 pt-3"><h3 className="text-[14px] font-bold">{title}</h3><p className="mt-1 text-[12.5px] leading-relaxed text-[#55534D]">{body}</p></div>)}
            </div>
          </div>
          <div className="lg:col-span-7">
            <Screenshot src="/images/payments-finance/payments-dashboard.jpg" alt="Etch Money In payments dashboard showing invoice totals, collected revenue, fees, net revenue, and team goals" />
            <p className="mt-3 text-[11.5px] text-[#6E6C66]">Sample data shown.</p>
          </div>
        </div>
      </section>

      <section className="py-2 pb-16 sm:pb-20">
        <div className="mx-auto grid max-w-[1060px] gap-4 px-5 sm:px-8 md:grid-cols-3">
          <article className="rounded-2xl bg-[#141414] p-6 text-white">
            <p className="text-[32px] font-bold tracking-[-0.04em]" style={DISPLAY_FONT}>1 in 3</p>
            <p className="mt-2 text-[12px] leading-[1.55] text-white/70">business buyers want to handle each stage of buying themselves online. <span className="text-[#E3A765] underline underline-offset-2">McKinsey</span></p>
          </article>
          <article className="rounded-2xl bg-[#141414] p-6 text-white">
            <p className="text-[32px] font-bold tracking-[-0.04em]" style={DISPLAY_FONT}>Up to 4×</p>
            <p className="mt-2 text-[12px] leading-[1.55] text-white/70">faster payment on invoices customers can pay online. <span className="text-[#E3A765] underline underline-offset-2">QuickBooks</span></p>
          </article>
          <article className="rounded-2xl bg-[#F4F3EE] p-6">
            <h3 className="text-[15px] font-bold">Cash or card</h3>
            <p className="mt-2 text-[12px] leading-[1.55] text-[#55534D]">Every quote shows the cash price and the card total, with the processing fee up front.</p>
          </article>
        </div>
      </section>

      <section className="bg-[#F4F3EE] py-16 sm:py-20">
        <div className="mx-auto grid max-w-[1060px] gap-9 px-5 sm:px-8 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-5">
            <Eyebrow>TRUE COST</Eyebrow>
            <h2 className="mt-2.5 text-[30px] font-bold leading-tight sm:text-[38px]" style={DISPLAY_FONT}>Surface your hidden costs.</h2>
            <p className="mt-3.5 text-[14.5px] leading-[1.65] text-[#45433E]">The supplier&apos;s price is only the start. Etch spreads freight, duty, customs, brokerage, and trucking down to each slab, so you price from what it really cost to land.</p>
            <div className="mt-6 space-y-4">
              <div><h3 className="text-[14px] font-bold">Split the right way</h3><p className="mt-1 text-[12.5px] text-[#55534D]">Costs charged by size are split by square foot. Freight and trucking are split by weight.</p></div>
              <div><h3 className="text-[14px] font-bold">Audit every line item</h3><p className="mt-1 text-[12.5px] text-[#55534D]">Each cost on a slab links back to the bill it came from, with who entered it and when. Nothing can be edited without leaving a trail.</p></div>
            </div>
          </div>
          <div className="lg:col-span-7">
            <Screenshot src="/images/payments-finance/landed-cost-detail.jpg" alt="Etch landed-cost detail for a Taj Mahal slab, with supplier invoice, freight, duty, brokerage, trucking, landed cost, sale price, and gross margin" />
          </div>
        </div>
        <div className="mx-auto mt-7 max-w-[1060px] px-5 sm:px-8"><h3 className="text-[13px] font-semibold">COGS that books itself</h3><p className="mt-1 text-[13px] text-[#55534D]">When a slab sells, its landed cost moves to cost of goods sold on its own.</p><p className="mt-3 text-[11.5px] text-[#6E6C66]">Sample data shown.</p></div>
      </section>

      <section className="py-16 sm:py-20">
        <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
          <Eyebrow>VARIANCE &amp; MATCHING</Eyebrow>
          <h2 className="mt-2.5 max-w-[800px] text-[30px] font-bold leading-tight sm:text-[38px]" style={DISPLAY_FONT}>They add up, and now they&apos;re accountable.</h2>
          <p className="mt-3.5 max-w-[760px] text-[14.5px] leading-[1.65] text-[#45433E]">Before you pay a supplier, Etch checks three things agree. When a cost comes in above what you planned, you see it, on the order and on the slab.</p>
          <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["PURCHASE ORDER", "21 slabs ordered", "126.3 · Texas Counter Fitters", "VERIFIED"],
              ["RECEIVED", "21 slabs counted", "Checked at HOU-DELTA", "VERIFIED"],
              ["SUPPLIER INVOICE", "21 slabs billed", "Same price as the PO", "MATCHED"],
              ["✓ MATCHED", "Ready to pay", "Freight came in $412 over plan, flagged as variance on this order.", "VARIANCE"],
            ].map(([head, title, body, status], i) => <article key={head} className={`rounded-xl p-5 ${i === 3 ? "bg-[#141414] text-white" : "bg-[#F4F3EE]"}`}><p className={`text-[10px] font-semibold tracking-wider ${i === 3 ? "text-[#8BC69E]" : "text-[#B83D27]"}`}>{head}</p><h3 className="mt-3 text-[15px] font-bold">{title}</h3><p className={`mt-1 text-[11px] leading-[1.5] ${i === 3 ? "text-white/70" : "text-[#55534D]"}`}>{body}</p><p className={`mt-4 text-[9px] font-bold tracking-wider ${i === 3 ? "text-[#E3A765]" : "text-[#777]"}`}>{status}</p></article>)}
          </div>
          <p className="mt-4 text-[11.5px] text-[#6E6C66]">Sample data shown.</p>
        </div>
      </section>

      <section className="bg-[#F4F3EE] py-16 sm:py-20">
        <div className="mx-auto grid max-w-[1060px] gap-9 px-5 sm:px-8 lg:grid-cols-12 lg:items-center">
          <div className="order-2 lg:order-1 lg:col-span-7">
            <Screenshot src="/images/payments-finance/books-dashboard.jpg" alt="Etch Books dashboard showing connected QuickBooks, supplier payables, customer receivables, and aging buckets" />
            <p className="mt-3 text-[11.5px] text-[#6E6C66]">Sample data shown.</p>
          </div>
          <div className="order-1 lg:order-2 lg:col-span-5">
            <Eyebrow>BOOKS</Eyebrow>
            <h2 className="mt-2.5 text-[30px] font-bold leading-tight sm:text-[38px]" style={DISPLAY_FONT}>Payables and receivables, side by side.</h2>
            <p className="mt-3.5 text-[14.5px] leading-[1.65] text-[#45433E]">Etch connects what you pay for, from the moment stone is received, to what you sell, with a complete, slab-by-slab view of your business.</p>
            <div className="mt-6 space-y-4">
              <div><h3 className="text-[14px] font-bold">Synced with QuickBooks</h3><p className="mt-1 text-[12.5px] leading-relaxed text-[#55534D]">Invoices, payments, supplier bills, COGS entries, and processing fees, with no double entry.</p></div>
              <div><h3 className="text-[14px] font-bold">Aging at a glance</h3><p className="mt-1 text-[12.5px] leading-relaxed text-[#55534D]">Due, overdue, and paid, in 30-day buckets, for money in and money out.</p></div>
            </div>
          </div>
        </div>
      </section>

      <section className="bg-[#141414] py-20 text-center text-white">
        <div className="mx-auto max-w-[1060px] px-5 sm:px-8"><h2 className="text-[36px] font-bold sm:text-[52px]" style={DISPLAY_FONT}>Your business, <span className="text-[#E0684E]">unsiloed.</span></h2><p className="mt-3 text-[15px] text-white/75">Every slab, every sale, every dollar, in one place.</p><div className="flex justify-center"><CTA dark /></div></div>
      </section>
    </main>
    <LandingFooter copyrightText="© 2026 etch · The first OS for the natural stone industry" />
  </div>;
}
