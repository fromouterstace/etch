import { useEffect } from "react";
import { Link } from "wouter";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };
const DEMO_URL = "https://calendar.notion.so/meet/stacybradford/chat";

interface FaqItem {
  question: string;
  answer: string;
}

interface FaqSection {
  eyebrow: string;
  heading: string;
  items: readonly FaqItem[];
}

const FAQ_SECTIONS: readonly FaqSection[] = [
  {
    eyebrow: "GETTING STARTED",
    heading: "Getting started",
    items: [
      {
        question: "What is Etch?",
        answer:
          "Etch is the first operating system for the natural stone industry. It tracks every slab from the quarry to your customer, and connects your warehouse, showroom, sales and books so your whole team moves as one.",
      },
      {
        question: "Who is Etch for?",
        answer:
          "Stone suppliers, importers and showrooms. Whether you run one showroom, a warehouse and a showroom, or import your own containers, Etch works the same way.",
      },
      {
        question: "How do I get set up?",
        answer:
          "Vanessa, your AI onboarding assistant, walks you through it one step at a time: bringing in your inventory, setting up your warehouse, turning on your showroom, and connecting payments and QuickBooks.",
      },
      {
        question: "Do I have to re-enter all my inventory?",
        answer:
          "No. Vanessa brings in the inventory from your website and walks you through what she found. Nothing goes in until you confirm it.",
      },
      {
        question: "How much does Etch cost?",
        answer:
          "We're in early days and offering a Founder's rate to our first customers, in exchange for a case study. Book a Demo to learn more.",
      },
    ],
  },
  {
    eyebrow: "INVENTORY & WAREHOUSE",
    heading: "Inventory and warehouse",
    items: [
      {
        question: "How does Etch track my slabs?",
        answer:
          "Every site runs the same seven steps: in, delta, hold-in, location available, hold-out, out and onward. Every slab gets a readable ID, like TXCQTETAJPOL for polished Taj Mahal from Texas Countertops, so anyone can tell what it is at a glance.",
      },
      {
        question: "What is a movement memo?",
        answer:
          "Every time a slab moves, Etch records who moved it, from where, to where and when. Memos can never be edited or deleted, so owners and managers always know where their inventory is.",
      },
      {
        question: "What if someone moves a slab by mistake?",
        answer:
          "A manager can approve a rollback, and the rollback gets its own memo. Deleting inventory takes two approvals.",
      },
      {
        question: "How many bays can I set up?",
        answer:
          "As many as you need. Each site starts with 100, and it grows with your business.",
      },
      {
        question: "Does it work on my phone?",
        answer:
          "Yes. Etch works on any Android or iOS device, so your team can move slabs and build quotes right on the floor.",
      },
    ],
  },
  {
    eyebrow: "SHOWROOM & SALES",
    heading: "Showroom and sales",
    items: [
      {
        question: "Can my customers see my stone online?",
        answer:
          "Yes. Your public showroom updates the moment your inventory does. You choose whether to show prices, hide them, or ask buyers to request a quote.",
      },
      {
        question: "Will my showroom show up on Google and in AI assistants?",
        answer:
          "Every slab gets its own page, built so search engines can index it (SEO) and AI assistants can find and recommend it (GEO).",
      },
      {
        question: "Does it work with my website?",
        answer:
          "You can embed your showroom on your website today. Plugins for WordPress, WooCommerce, Wix and Squarespace are coming soon.",
      },
      {
        question: "Can a slab get sold twice?",
        answer:
          "No. When a slab goes on a quote, it's held for that customer, so your team can't sell it to someone else.",
      },
      {
        question: "Can my customers pay online?",
        answer:
          "Yes, if you connect a payment processor. It's optional, but once it's connected, every quote and invoice gets a checkout button. Affirm integration, so buyers can pay over time, is coming soon.",
      },
    ],
  },
  {
    eyebrow: "MONEY & BOOKS",
    heading: "Money and books",
    items: [
      {
        question: "Does Etch work with QuickBooks?",
        answer:
          "Yes. Etch syncs with QuickBooks Online, so what you pay for, from the moment stone is received, sits next to what you sell.",
      },
      {
        question: "What is landed cost?",
        answer:
          "It's what a slab really cost to get to your yard: the supplier's price plus freight, duty, customs fees, brokerage and delivery. Etch spreads those costs across every slab, by square foot or by weight, so you know your true margin on every sale.",
      },
      {
        question: "How does Etch catch billing mistakes?",
        answer:
          "Etch matches each purchase order, receipt and supplier invoice, and flags anything that doesn't line up before you pay it.",
      },
    ],
  },
  {
    eyebrow: "YOUR DATA",
    heading: "Your data and privacy",
    items: [
      {
        question: "Who owns my data?",
        answer:
          "You do. Etch will never sell your data, and every business on Etch is walled off from every other.",
      },
      {
        question: "Does Vanessa keep my conversations?",
        answer:
          "No. Conversations with Vanessa are processed live so she can help you, then discarded, as audio or text. Only the settings you approve are saved.",
      },
      {
        question: "Can I export my data?",
        answer:
          "Yes, any time. If you ever close your account, you have 30 days to export everything.",
      },
    ],
  },
] as const;

export default function FaqPage() {
  useEffect(() => {
    document.title = "FAQ — etch.";
  }, []);

  return (
    <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616] overflow-x-hidden">
      <LandingHeader />
      <main className="flex-1">
        <section className="relative overflow-hidden bg-white py-12 sm:py-16">
          <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="relative z-10 mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="rounded-2xl bg-[#F4F3EE] px-7 py-9 shadow-[0_1px_2px_rgba(0,0,0,0.03)] sm:px-12 sm:py-12">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
                FAQ
              </p>
              <h1
                className="mt-3 text-[clamp(2.4rem,5.5vw,3.75rem)] font-bold leading-[1.04] tracking-[-0.04em] text-[#161616]"
                style={DISPLAY_FONT}
              >
                Questions, answered.
              </h1>
              <div className="mt-5 h-[2.5px] w-14 bg-[#D4442C]" />
              <p className="mt-5 max-w-[540px] text-[15px] leading-[1.6] text-[#45433E]">
                Everything you need to know about Etch. Can&apos;t find your answer? Ask Vanessa,
                or book a demo and we&apos;ll walk you through it.
              </p>
            </div>
          </div>
        </section>

        <section className="bg-white py-14 sm:py-20">
          <div className="mx-auto max-w-[1060px] space-y-16 px-5 sm:space-y-20 sm:px-8">
            {FAQ_SECTIONS.map((section) => (
              <div key={section.eyebrow}>
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
                  {section.eyebrow}
                </p>
                <h2
                  className="mt-2 text-[28px] font-bold leading-[1.12] tracking-[-0.03em] text-[#161616] sm:text-[34px]"
                  style={DISPLAY_FONT}
                >
                  {section.heading}
                </h2>
                <div className="mt-7 divide-y divide-black/10 border-y border-black/10">
                  {section.items.map((item) => (
                    <div
                      key={item.question}
                      className="grid grid-cols-1 gap-2.5 py-6 md:grid-cols-12 md:gap-8"
                    >
                      <h3 className="text-[15px] font-bold leading-[1.45] text-[#161616] md:col-span-5">
                        {item.question}
                      </h3>
                      <p className="text-[14px] leading-[1.65] text-[#45433E] md:col-span-7">
                        {item.answer}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-[#141414] py-20 text-center text-white sm:py-24">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <h2
              className="text-[36px] font-bold leading-[1.06] tracking-[-0.03em] sm:text-[52px]"
              style={DISPLAY_FONT}
            >
              Your business, <span className="text-[#E0684E]">unsiloed.</span>
            </h2>
            <p className="mt-3 text-[14.5px] text-white/75">
              Every slab, every sale, every dollar, in one place.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Link
                href="/onboarding"
                className="inline-flex items-center justify-center rounded-full bg-[#D4442C] px-6 py-2.5 text-[13.5px] font-medium text-white transition-colors hover:bg-[#BE3923]"
              >
                Get started with Vanessa
              </Link>
              <a
                href={DEMO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center rounded-full border border-white/60 px-6 py-2.5 text-[13.5px] font-medium text-white transition-colors hover:bg-white/10"
              >
                Book a Demo
              </a>
            </div>
          </div>
        </section>
      </main>
      <LandingFooter copyrightText="© 2026 etch · The first OS for the natural stone industry" />
    </div>
  );
}
