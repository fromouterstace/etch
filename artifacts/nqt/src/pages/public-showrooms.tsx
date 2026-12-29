import { useEffect } from "react";
import { Link } from "wouter";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };
const DEMO_URL = "https://calendar.notion.so/meet/stacybradford/chat";
const assetUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;
function CTAs({ dark = false }: { dark?: boolean }) {
  return (
    <div className="mt-6 flex flex-wrap gap-3">
      <a
        href={DEMO_URL}
        target="_blank"
        rel="noopener noreferrer"
        className={`inline-flex items-center rounded-full px-6 py-2.5 text-[13.5px] font-medium text-white ${
          dark ? "border border-white/60 hover:bg-white/10" : "bg-[#161616] hover:bg-[#2A2927]"
        }`}
      >
        Book a Demo
      </a>
      <Link
        href="/onsite-inventory"
        className={`inline-flex items-center rounded-full px-6 py-2.5 text-[13.5px] font-medium transition-colors ${
          dark
            ? "bg-white text-[#161616] hover:bg-white/90"
            : "border border-black/15 bg-white text-[#161616] hover:bg-black/5"
        }`}
      >
        Browse live on-site inventory
      </Link>
    </div>
  );
}
function Eyebrow({ children }: { children: string }) { return <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">{children}</p>; }

export default function PublicShowroomsPage() {
  useEffect(() => { document.title = "Public Inventory — etch."; }, []);
  return <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616] overflow-x-hidden scroll-smooth">
    <LandingHeader />
    <main className="flex-1">
      <section className="relative overflow-hidden py-12 sm:py-16">
        <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
        <div className="relative z-10 mx-auto max-w-[1060px] px-5 sm:px-8">
          <div className="rounded-2xl bg-[#F4F3EE] px-7 py-9 sm:px-12 sm:py-12 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="max-w-[720px]"><Eyebrow>PUBLIC INVENTORY</Eyebrow><h1 className="mt-3 text-[clamp(2.3rem,5vw,3.5rem)] font-bold leading-[1.04] tracking-[-0.04em]" style={DISPLAY_FONT}>Your showroom, live the moment your stone is.</h1><p className="mt-5 text-[15px] leading-[1.65] text-[#45433E]">Every available slab appears on your public showroom automatically, with photos and details. Buyers browse your real inventory, and your team never types it in twice.</p><CTAs /></div>
          </div>
        </div>
      </section>
      <section className="py-12 sm:py-16"><div className="mx-auto max-w-[1060px] px-5 sm:px-8"><Eyebrow>WHAT BUYERS SEE</Eyebrow><h2 className="mt-2 text-[30px] font-bold sm:text-[38px]" style={DISPLAY_FONT}>Real slabs. Real photos. Right now.</h2><p className="mt-3 max-w-[620px] text-[14px] leading-relaxed text-[#45433E]">Sample data shown.</p><div className="mt-7 grid gap-6 lg:grid-cols-12 lg:items-center">
        <div className="lg:col-span-7 overflow-hidden rounded-xl border border-black/5 bg-white shadow-[0_16px_40px_rgba(0,0,0,0.1)]"><img src={assetUrl("/images/landing/feature-public-showroom.jpg")} alt="Public inventory showroom with searchable stone slabs and real Taj Mahal, Calacatta Gold, and Black Diamond photos" loading="lazy" decoding="async" className="block h-auto w-full" /></div>
        <div className="lg:col-span-5"><Eyebrow>INSPECT EVERY SLAB</Eyebrow><h3 className="mt-2 text-[26px] font-bold leading-tight" style={DISPLAY_FONT}>Buyers pick the exact slab, not just the stone.</h3><p className="mt-3 text-[14px] leading-relaxed text-[#45433E]">Open any bundle to see each slab, its size, and the exact den it sits in. One tap sends the inquiry straight to you.</p><div className="mt-6 space-y-4">{[
          ["Search everything", "Stone class, species, finish, thickness, country of origin, slab or bundle ID, or den."],
          ["Only what's really there", "Reserved and in-transit slabs are left out automatically."],
          ["Inquiries go straight to you", "Every slab links back to your own website, so the lead is always yours."],
        ].map(([title, body]) => <div key={title} className="border-t border-black/10 pt-3"><h4 className="text-[13px] font-bold">{title}</h4><p className="mt-1 text-[12.5px] leading-relaxed text-[#55534D]">{body}</p></div>)}</div></div>
      </div></div></section>
      <section className="bg-[#141414] py-16 text-white sm:py-20"><div className="mx-auto max-w-[1060px] px-5 sm:px-8">
        <Eyebrow>ALWAYS IN SYNC</Eyebrow><h2 className="mt-2 max-w-[690px] text-[30px] font-bold sm:text-[38px]" style={DISPLAY_FONT}>Your yard and your showroom, finally the same thing.</h2>
        <div className="mt-8 grid gap-6 md:grid-cols-3">{[
          ["No double entry", "When a slab is given a bay in your showroom, it goes live. When it sells, it comes down. Nobody updates the website by hand."],
          ["No double-selling", "Once a slab is on a quote, it's held for that customer and off-limits to other reps and buyers."],
          ["Your rules on price", "Show prices, hide them, or ask buyers to request a quote. Your choice, slab by slab or across the showroom."],
        ].map(([title, body]) => <article key={title} className="border-t-2 border-[#D45B44] pt-4"><h3 className="text-[15px] font-bold">{title}</h3><p className="mt-2 text-[13px] leading-[1.6] text-white/70">{body}</p></article>)}</div>
      </div></section>
      <section className="py-16 sm:py-20"><div className="mx-auto max-w-[1060px] px-5 sm:px-8"><Eyebrow>BUILT TO BE FOUND</Eyebrow><h2 className="mt-2 text-[30px] font-bold sm:text-[38px]" style={DISPLAY_FONT}>Found on Google. Read by AI.</h2><p className="mt-3 max-w-[720px] text-[14.5px] leading-[1.65] text-[#45433E]">Buyers are asking search engines and AI assistants where to find stone. Your showroom is built for both: SEO, so Google can index every slab, and GEO, generative engine optimization, so AI assistants can find your stone and recommend it.</p>
        <div className="mt-8 grid gap-5 md:grid-cols-3">{[
          ["SEO: every slab, its own page", "Material, finish, size, and photos, laid out so search engines can index each one."],
          ["GEO: ready for AI assistants", "Your inventory is published in a form AI assistants can read, so they can point buyers to your stone."],
          ["Know what's working", "Add your Google Tag Manager in Settings to see which slabs and ads bring buyers in."],
        ].map(([title, body]) => <article key={title} className="rounded-2xl bg-[#F4F3EE] p-6"><h3 className="font-bold">{title}</h3><p className="mt-2 text-[13px] leading-relaxed text-[#45433E]">{body}</p></article>)}</div>
        <div className="mt-8 grid gap-4 md:grid-cols-2"><article className="rounded-2xl bg-[#F4F3EE] p-6"><Eyebrow>COMING SOON</Eyebrow><h3 className="mt-2 text-[20px] font-bold" style={DISPLAY_FONT}>Show your stone on your own website.</h3><p className="mt-2 text-[13px] leading-relaxed text-[#45433E]">Plugins are on the way, so your live inventory can sit right inside the site you already have.</p></article><article className="rounded-2xl bg-[#F4F3EE] p-6"><Eyebrow>COMING SOON</Eyebrow><h3 className="mt-2 text-[20px] font-bold" style={DISPLAY_FONT}>Let buyers pay over time.</h3><p className="mt-2 text-[13px] leading-relaxed text-[#45433E]">An Affirm integration is on the way, so homeowners can split a big stone purchase into payments at checkout, while Affirm handles the financing.</p></article></div>
      </div></section>
      <section className="bg-[#141414] py-20 text-center text-white"><div className="mx-auto max-w-[1060px] px-5 sm:px-8"><h2 className="text-[36px] font-bold sm:text-[52px]" style={DISPLAY_FONT}>Your business, <span className="text-[#E0684E]">unsiloed.</span></h2><p className="mt-3 text-[15px] text-white/75">Every slab, every sale, every dollar, in one place.</p><div className="flex justify-center"><CTAs dark /></div></div></section>
    </main>
      <LandingFooter copyrightText="© 2026 etch · The first OS for the natural stone industry" />
  </div>;
}
