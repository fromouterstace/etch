import { useEffect } from "react";
import { Link } from "wouter";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };
const DEMO_URL = "https://calendar.notion.so/meet/stacybradford/chat";
const assetUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;
const views = [
  ["Executive Overview", "Revenue, pipeline, conversion, and inventory value at a glance."],
  ["Sales & Reps", "Who’s quoting, who’s closing, and how fast."],
  ["Inventory & Aging", "What’s in stock, where it sits, and how long it’s been there."],
  ["Suppliers & Landed Value", "What each supplier’s stone really cost, and what it earned."],
  ["Operations & Velocity", "How fast stone moves through every site, step by step."],
];

function CTA({ dark = false }: { dark?: boolean }) {
  return <div className="mt-6 flex flex-wrap gap-3"><Link href="/onboarding" className="inline-flex items-center justify-center rounded-full bg-[#D4442C] px-6 py-2.5 text-[13.5px] font-medium text-white hover:bg-[#BE3923]">Get started with Vanessa</Link><a href={DEMO_URL} target="_blank" rel="noopener noreferrer" className={`inline-flex items-center justify-center rounded-full px-6 py-2.5 text-[13.5px] font-medium text-white ${dark ? "border border-white/60 hover:bg-white/10" : "bg-[#161616] hover:bg-[#2A2927]"}`}>Book a Demo</a></div>;
}
function Eyebrow({ children, dark = false }: { children: string; dark?: boolean }) { return <p className={`text-[11px] font-semibold uppercase tracking-[0.14em] ${dark ? "text-[#D97A54]" : "text-[#B83D27]"}`}>{children}</p>; }

export default function BusinessReportingPage() {
  useEffect(() => { document.title = "Business Reporting — etch."; }, []);
  return <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616] overflow-x-hidden scroll-smooth">
    <LandingHeader />
    <main className="flex-1">
      <section className="relative overflow-hidden py-12 sm:py-16"><EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" /><div className="relative z-10 mx-auto max-w-[1060px] px-5 sm:px-8">
        <div className="grid items-center gap-8 rounded-2xl bg-[#F4F3EE] px-7 py-9 sm:px-12 sm:py-12 lg:grid-cols-12"><div className="lg:col-span-6"><Eyebrow>BUSINESS REPORTING</Eyebrow><h1 className="mt-3 text-[clamp(2.35rem,5.2vw,3.6rem)] font-bold leading-[1.04] tracking-[-0.04em]" style={DISPLAY_FONT}>Your whole business, on one screen.</h1><p className="mt-5 text-[15px] leading-[1.65] text-[#45433E]">Revenue, pipeline, inventory value, and landed cost, live from the same slabs your team moves every day. Filter by period, facility, or supplier, then export or print in one click.</p><CTA /></div>
          <div className="lg:col-span-6 rounded-xl border border-black/5 bg-white p-3 shadow-[0_14px_35px_rgba(0,0,0,0.11)]"><img src={assetUrl("/images/landing/feature-reporting.jpg")} alt="Etch executive reporting overview with revenue, pipeline, inventory value and conversion charts" className="block h-auto w-full rounded-lg" /></div>
        </div>
      </div></section>
      <section className="py-14 sm:py-20"><div className="mx-auto grid max-w-[1060px] gap-10 px-5 sm:px-8 lg:grid-cols-12 lg:items-center"><div className="lg:col-span-4"><Eyebrow>EXECUTIVE OVERVIEW</Eyebrow><h2 className="mt-2.5 text-[30px] font-bold leading-tight sm:text-[38px]" style={DISPLAY_FONT}>Every number, from the same slabs.</h2><p className="mt-4 text-[14.5px] leading-[1.65] text-[#45433E]">Because every slab, quote, and payment lives in Etch, your reports are never a spreadsheet behind. They update as your yard moves.</p></div><div className="lg:col-span-8 grid grid-cols-2 gap-3 sm:grid-cols-3">{[
            ["Collected Revenue", "$903,684", "149 paid deals"],
            ["Open Pipeline", "$133,429", "22 active quotes"],
            ["Quote Conversion", "86.6%", "149 won vs 23 lost"],
            ["Inventory Retail Value", "$1,659,130", "286 slabs · 20,407 sq ft"],
            ["Avg Deal & Cycle", "$6,065", "9.2 days to close"],
            ["Movement Velocity", "1,284", "100% QA · 22.0%"],
          ].map(([label, value, note], i) => <div key={label} className={`rounded-xl border p-4 ${i % 3 === 0 ? "border-[#B8EBD5] bg-[#F0FAF5]" : i % 3 === 1 ? "border-[#DDD6F2] bg-[#F7F4FC]" : "border-[#E9DFC1] bg-[#FCF9EF]"}`}><p className="text-[10px] font-semibold text-[#625F59]">{label}</p><p className="mt-2 text-[21px] font-bold tracking-tight" style={DISPLAY_FONT}>{value}</p><p className="mt-1 text-[10px] text-[#77736A]">{note}</p></div>)}</div></div></section>
      <section className="bg-[#F4F3EE] py-16 sm:py-20"><div className="mx-auto max-w-[1060px] px-5 sm:px-8"><Eyebrow>FIVE VIEWS</Eyebrow><h2 className="mt-2.5 text-[30px] font-bold sm:text-[38px]" style={DISPLAY_FONT}>One report for every question.</h2><div className="mt-8 grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-5">{views.map(([title, body], i) => <article key={title} className="border-t-2 border-[#D4442C] pt-4"><span className="font-mono text-[11px] text-[#9A8173]">0{i + 1}</span><h3 className="mt-2 text-[15px] font-bold">{title}</h3><p className="mt-2 text-[12.5px] leading-[1.55] text-[#55534D]">{body}</p></article>)}</div><p className="mt-6 text-[11.5px] text-[#6E6C66]">Sample data shown.</p></div></section>
      <section className="py-16 sm:py-20"><div className="mx-auto max-w-[1060px] px-5 sm:px-8"><Eyebrow>TAKE IT ANYWHERE</Eyebrow><h2 className="mt-2.5 max-w-[780px] text-[30px] font-bold leading-tight sm:text-[38px]" style={DISPLAY_FONT}>Report on anything, from one slab to a whole container.</h2><div className="mt-8 grid gap-5 md:grid-cols-3">{[
          ["Filter in seconds", "Slice by period, facility, or supplier, and every chart follows."],
          ["Export or print", "Send a CSV to your accountant, or print it for the Monday meeting."],
          ["Always current", "Every move, quote, and payment updates your reports as it happens."],
        ].map(([title, body]) => <article key={title} className="rounded-2xl bg-[#F4F3EE] p-6"><h3 className="text-[15px] font-bold">{title}</h3><p className="mt-2 text-[13px] leading-[1.6] text-[#45433E]">{body}</p></article>)}</div></div></section>
      <section className="bg-[#141414] py-20 text-center text-white"><div className="mx-auto max-w-[1060px] px-5 sm:px-8"><h2 className="text-[36px] font-bold sm:text-[52px]" style={DISPLAY_FONT}>Your business, <span className="text-[#E0684E]">unsiloed.</span></h2><p className="mt-3 text-[15px] text-white/75">Every slab, every sale, every dollar, in one place.</p><div className="flex justify-center"><CTA dark /></div></div></section>
    </main><LandingFooter copyrightText="© 2026 etch · The first OS for the natural stone industry" /></div>;
}
