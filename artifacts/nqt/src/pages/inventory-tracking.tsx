import { useEffect } from "react";
import { Link } from "wouter";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };
const DEMO_URL = "https://calendar.notion.so/meet/stacybradford/chat";
const assetUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

const memoRows = [
  ["v4", "2.1.0 → 2.1.0", "12/16/2026", "Sale finalized on quote SDB121420261"],
  ["v3", "2.1.0 → 2.1.0", "12/15/2026", "Held for a customer on a draft quote"],
  ["v2", "2.0.2 → 2.1.0", "12/14/2026", "Given a showroom bay, live for quoting"],
  ["v1", "2.0.0 → 2.0.2", "12/13/2026", "Received, checked, and waiting for a bay"],
] as const;

function CTAs({ dark = false }: { dark?: boolean }) {
  return <div className="mt-6 flex flex-wrap gap-3">
    <Link href="/onboarding" className="inline-flex items-center justify-center rounded-full bg-[#D4442C] px-6 py-2.5 text-[13.5px] font-medium text-white hover:bg-[#BE3923]">Get started with Vanessa</Link>
    <a href={DEMO_URL} target="_blank" rel="noopener noreferrer" className={`inline-flex items-center justify-center rounded-full px-6 py-2.5 text-[13.5px] font-medium text-white ${dark ? "border border-white/60 hover:bg-white/10" : "bg-[#161616] hover:bg-[#2A2927]"}`}>Book a Demo</a>
  </div>;
}

function Eyebrow({ children, dark = false }: { children: string; dark?: boolean }) {
  return <p className={`text-[11px] font-semibold uppercase tracking-[0.14em] ${dark ? "text-[#D97A54]" : "text-[#B83D27]"}`}>{children}</p>;
}

export default function InventoryTrackingPage() {
  useEffect(() => { document.title = "Slab Tracking & Movement Memos — etch."; }, []);
  return <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616] overflow-x-hidden scroll-smooth">
    <LandingHeader />
    <main className="flex-1">
      <section className="relative overflow-hidden py-12 sm:py-16">
        <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
        <div className="relative z-10 mx-auto max-w-[1060px] px-5 sm:px-8">
          <div className="grid items-center gap-8 rounded-2xl bg-[#F4F3EE] px-7 py-9 sm:px-12 sm:py-12 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <Eyebrow>SLAB TRACKING &amp; MOVEMENT MEMOS</Eyebrow>
              <h1 className="mt-3 text-[clamp(2.3rem,5.3vw,3.7rem)] font-bold leading-[1.04] tracking-[-0.04em]" style={DISPLAY_FONT}>Know where every slab is. And where it&apos;s been.</h1>
              <p className="mt-5 max-w-[500px] text-[15px] leading-[1.65] text-[#45433E]">Every slab gets an ID you can read at a glance and a history that can&apos;t be erased, from the container it arrived in to the customer who bought it.</p>
              <CTAs />
            </div>
            <div className="lg:col-span-6">
              <div className="overflow-hidden rounded-xl border border-black/5 bg-white shadow-[0_14px_35px_rgba(0,0,0,0.12)]">
                <img src={assetUrl("/images/landing/feature-slab-tracking.jpg")} alt="Slab details with its readable Etch ID and four movement memos" className="block h-auto w-full" />
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="py-16 sm:py-20">
        <div className="mx-auto grid max-w-[1060px] gap-10 px-5 sm:px-8 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-5">
            <Eyebrow>IDS YOU CAN READ</Eyebrow>
            <h2 className="mt-2.5 text-[30px] font-bold leading-[1.08] tracking-[-0.03em] sm:text-[38px]" style={DISPLAY_FONT}>No lookup tables. No guesswork.</h2>
            <p className="mt-3.5 text-[14.5px] leading-[1.65] text-[#45433E]">Every Etch ID is built from short, readable codes, so anyone on your team can tell what a slab is just by looking at it.</p>
            <div className="mt-7 grid grid-cols-2 gap-3">
              {[
                ["TXC", "SUPPLIER", "Texas Counter Fitters"],
                ["QTE", "CLASS", "Quartzite"],
                ["TAJ", "STONE", "Taj Mahal"],
                ["POL", "FINISH", "Polished"],
              ].map(([code, label, name]) => <div key={code} className="rounded-xl bg-[#F4F3EE] p-4">
                <p className="text-[25px] font-bold tracking-[-0.04em]" style={DISPLAY_FONT}>{code}</p>
                <p className="mt-1 text-[9px] font-semibold tracking-[0.14em] text-[#B83D27]">{label}</p>
                <p className="mt-1 text-[12px] text-[#45433E]">{name}</p>
              </div>)}
            </div>
            <p className="mt-4 text-[13px] leading-relaxed text-[#45433E]">Put together, <strong className="text-[#161616]">TXCQTETAJPOL</strong> means polished Taj Mahal from Texas Counter Fitters.</p>
          </div>
          <div className="lg:col-span-7 rounded-2xl bg-[#141414] p-6 text-white sm:p-8">
            <Eyebrow dark>FROM CONTAINER TO SLAB</Eyebrow>
            <h3 className="mt-2 text-[26px] font-bold" style={DISPLAY_FONT}>One ID, the whole story.</h3>
            <p className="mt-3 max-w-[560px] text-[13.5px] leading-[1.65] text-white/70">The same ID grows with the stone. It starts with the order, adds the bundle, then the slab, so you can roll any slab up to its bundle, its order, and the container it shipped in.</p>
            <div className="mt-7 break-all rounded-lg border border-white/15 bg-white/5 px-4 py-4 font-mono text-[clamp(1rem,3vw,1.8rem)] font-semibold tracking-[-0.03em]">
              <span className="text-white">126.3.TXC</span><span className="text-[#E3A765]">QTE</span><span className="text-[#E0684E]">TAJ</span><span className="text-[#6EC28A]">POL</span><span className="text-white">.3.6</span>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
              {[
                ["126.3.TXC", "The first order of 2026, with a total of three crates from Texas Counter Fitters."],
                ["QTETAJPOL", "The stone: polished Taj Mahal quartzite."],
                [".3", "The third bundle in that order."],
                [".6", "The sixth slab in that bundle."],
              ].map(([code, body]) => <div key={code} className="border-t border-white/20 pt-3"><p className="font-mono text-[12px] font-bold text-[#E3A765]">{code}</p><p className="mt-2 text-[11px] leading-[1.5] text-white/65">{body}</p></div>)}
            </div>
          </div>
        </div>
      </section>

      <section className="bg-[#141414] py-16 text-white sm:py-20">
        <div className="mx-auto grid max-w-[1060px] gap-10 px-5 sm:px-8 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-5">
            <Eyebrow dark>MOVEMENT MEMOS</Eyebrow>
            <h2 className="mt-2.5 text-[30px] font-bold leading-[1.08] tracking-[-0.03em] sm:text-[38px]" style={DISPLAY_FONT}>Quality control, built in.</h2>
            <p className="mt-3.5 text-[14.5px] leading-[1.65] text-white/75">Every time a slab moves, Etch writes a movement memo: who moved it, from where, to where, and when. Memos can&apos;t be edited or deleted, only added to, so the history is always complete.</p>
            <div className="mt-7 space-y-5">
              {[
                ["Always know where it is", "Owners, managers, and suppliers see every slab's location without walking the yard."],
                ["Always know who moved it", "Every memo is tied to a person, so accountability is automatic."],
                ["Always be in the know", "A slab's full trail follows it from the quarry to the customer."],
              ].map(([title, body]) => <div key={title} className="border-t border-white/20 pt-3"><h3 className="text-[14px] font-semibold">{title}</h3><p className="mt-1 text-[12.5px] leading-relaxed text-white/65">{body}</p></div>)}
            </div>
          </div>
          <div className="lg:col-span-7 overflow-hidden rounded-xl border border-white/10 bg-white shadow-[0_18px_45px_rgba(0,0,0,0.3)]">
            <div className="flex items-center justify-between border-b border-black/10 px-5 py-4 text-[#161616]"><span className="font-mono text-[14px] font-bold">2.1.0</span><span className="text-[11px] text-[#6E6C66]">TCF Dallas Showroom · 126.3.TXCQTETAJPOL.3.6</span></div>
            <div className="px-5 py-4 text-[#161616]"><h3 className="text-[13px] font-bold">Movement Memos <span className="font-normal text-[#777]">(4)</span></h3>
              {memoRows.map(([version, path, date, title]) => <div key={version} className="grid grid-cols-[32px_1fr_auto] gap-2 border-b border-black/5 py-3 text-[11px] last:border-0"><span className="font-mono text-[#B83D27]">{version}</span><div><p className="font-mono text-[#4A4842]">{path}</p><p className="mt-1 text-[12px] font-semibold">{title}</p></div><span className="text-[#777]">{date}</span></div>)}
            </div>
          </div>
        </div>
      </section>
      <section className="py-16 sm:py-20"><div className="mx-auto max-w-[1060px] px-5 sm:px-8">
        <Eyebrow>SEE IT IN ETCH</Eyebrow><h2 className="mt-2.5 text-[30px] font-bold sm:text-[38px]" style={DISPLAY_FONT}>Every slab has a story. Open it in one click.</h2>
        <p className="mt-3 max-w-[680px] text-[14.5px] leading-[1.65] text-[#45433E]">Slab detail. Tap any bay to see the slab, its sales price, the quote holding it, and every move it has made.</p>
        <div className="mt-7 overflow-hidden rounded-xl border border-black/5 bg-white shadow-[0_16px_40px_rgba(0,0,0,0.1)]">
          <img src={assetUrl("/images/landing/feature-slab-tracking.jpg")} alt="Slab detail drawer showing the slab's price, quote hold, and movement memo history" className="block h-auto w-full" />
        </div>
        <div className="mt-7 grid gap-5 md:grid-cols-2">
          <article className="rounded-2xl bg-[#F4F3EE] p-6"><Eyebrow>SAFE BY DESIGN</Eyebrow><h3 className="mt-2 text-[20px] font-bold" style={DISPLAY_FONT}>Data you can trust.</h3></article>
          <article className="rounded-2xl bg-[#F4F3EE] p-6"><h3 className="text-[14px] font-bold">Manager-approved rollbacks</h3><p className="mt-2 text-[13px] leading-relaxed text-[#45433E]">Rolling a slab back to an earlier step takes a manager&apos;s approval and adds a new memo, so the trail stays honest.</p></article>
          <article className="rounded-2xl bg-[#F4F3EE] p-6"><h3 className="text-[14px] font-bold">Two keys to delete</h3><p className="mt-2 text-[13px] leading-relaxed text-[#45433E]">Deleting data takes an owner and a finance or system admin, and nothing can be deleted while other records depend on it.</p></article>
        </div>
      </div></section>
      <section className="bg-[#141414] py-20 text-center text-white"><div className="mx-auto max-w-[1060px] px-5 sm:px-8"><h2 className="text-[36px] font-bold sm:text-[52px]" style={DISPLAY_FONT}>Your business, <span className="text-[#E0684E]">unsiloed.</span></h2><p className="mt-3 text-[15px] text-white/75">Every slab, every sale, every dollar, in one place.</p><div className="flex justify-center"><CTAs dark /></div></div></section>
    </main>
      <LandingFooter copyrightText="© 2026 etch · The first OS for the natural stone industry" />
  </div>;
}
