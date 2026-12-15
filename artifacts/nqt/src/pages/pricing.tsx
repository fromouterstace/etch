import { useEffect } from "react";
import { Link } from "wouter";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };
const DEMO_URL = "https://calendar.notion.so/meet/stacybradford/chat";
const plans = ["Tier 1", "Tier 2", "Tier 3"];

export default function PricingPage() {
  useEffect(() => { document.title = "Pricing — etch."; }, []);
  return <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616] overflow-x-hidden"><LandingHeader /><main className="flex-1">
    <section className="relative py-16 sm:py-24">
      <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
      <div className="relative mx-auto max-w-[1060px] px-5 sm:px-8">
        <div className="rounded-2xl bg-[#F4F3EE] px-7 py-9 shadow-[0_1px_2px_rgba(0,0,0,0.03)] sm:px-12 sm:py-12">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">PRICING</p>
          <h1 className="mt-3 text-[clamp(2.5rem,6vw,4.25rem)] font-bold leading-[1.02] tracking-[-0.045em]" style={DISPLAY_FONT}>Simple pricing. Almost.</h1>
          <div className="mt-5 h-[2px] w-14 bg-[#D4442C]" />
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {plans.map((plan, i) => <article key={plan} className={`flex min-h-[280px] flex-col rounded-2xl p-6 shadow-[0_10px_28px_rgba(0,0,0,0.06)] sm:p-7 ${i === 1 ? "bg-[#161616] text-white" : "bg-white text-[#161616]"}`}>
              <h2 className="text-[20px] font-bold tracking-[-0.02em]" style={DISPLAY_FONT}>{plan}</h2>
              <p className={`mt-5 text-[42px] font-bold leading-none tracking-[-0.05em] ${i === 1 ? "text-white" : "text-[#161616]"}`} style={DISPLAY_FONT}>$—</p>
              <p className={`mt-5 text-[13.5px] leading-[1.55] ${i === 1 ? "text-white/75" : "text-[#55534D]"}`}>
                Book a Demo to learn more about the Founder&apos;s rate.
              </p>
              <div className={`mt-auto border-t pt-5 ${i === 1 ? "border-white/10" : "border-black/10"}`}>
                <a href={DEMO_URL} target="_blank" rel="noopener noreferrer" className={`inline-flex w-full items-center justify-center rounded-full px-5 py-3 text-[13px] font-semibold transition-colors ${i === 1 ? "bg-[#D4442C] text-white hover:bg-[#BE3923]" : "bg-[#161616] text-white hover:bg-[#2A2927]"}`}>Book a Demo</a>
              </div>
            </article>)}
          </div>
        </div>
      </div>
    </section>
    <section className="bg-[#141414] py-20 text-center text-white sm:py-24"><div className="mx-auto max-w-[1060px] px-5 sm:px-8"><h2 className="text-[36px] font-bold sm:text-[52px]" style={DISPLAY_FONT}>Your business, <span className="text-[#E0684E]">unsiloed.</span></h2><p className="mt-3 text-[14.5px] text-white/75">Every slab, every sale, every dollar, in one place.</p><div className="mt-8 flex flex-wrap justify-center gap-3"><Link href="/onboarding" className="inline-flex items-center justify-center rounded-full bg-[#D4442C] px-6 py-2.5 text-[13.5px] font-medium text-white hover:bg-[#BE3923]">Get started with Vanessa</Link><a href={DEMO_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center justify-center rounded-full border border-white/60 px-6 py-2.5 text-[13.5px] font-medium text-white hover:bg-white/10">Book a Demo</a></div></div></section>
  </main><LandingFooter copyrightText="© 2026 etch · The first OS for the natural stone industry" /></div>;
}
