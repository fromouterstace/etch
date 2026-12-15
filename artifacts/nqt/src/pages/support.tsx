import { useEffect } from "react";
import { Calendar, Mail, MessageCircle } from "lucide-react";
import { Link } from "wouter";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };
const DEMO_URL = "https://calendar.notion.so/meet/stacybradford/chat";

const HELP_TOPICS = [
  {
    title: "Getting started",
    items: [
      "Setting up with Vanessa",
      "Bringing in your inventory",
      "Inviting your team",
    ],
  },
  {
    title: "Warehouse and slabs",
    items: [
      "The seven steps",
      "Moving a slab and movement memos",
      "Rolling back a move",
    ],
  },
  {
    title: "Showroom and website",
    items: [
      "Showing or hiding prices",
      "Embedding your showroom",
      "Showroom inquiries",
    ],
  },
  {
    title: "Quotes and payments",
    items: [
      "Building a quote on your phone",
      "Connecting your payment processor",
      "Turning a quote into an invoice",
    ],
  },
  {
    title: "QuickBooks and finance",
    items: [
      "Connecting QuickBooks",
      "Landed cost by square foot or weight",
      "Fixing a three-way match",
    ],
  },
  {
    title: "Account and data",
    items: [
      "Roles and permissions",
      "Exporting your data",
      "Privacy and security",
    ],
  },
] as const;

const BEFORE_YOU_WRITE = [
  {
    number: "01",
    title: "Your slab ID",
    body: "Like TXCQTETAJPOL, from the slab's card or label.",
  },
  {
    number: "02",
    title: "Your order number",
    body: "Like 126.7.TXC, if it's about a container or order.",
  },
  {
    number: "03",
    title: "A screenshot",
    body: "Of what you're seeing, especially an error message.",
  },
  {
    number: "04",
    title: "What you expected",
    body: "What you were trying to do, and what happened instead.",
  },
] as const;

export default function SupportPage() {
  useEffect(() => {
    document.title = "Support — etch.";
  }, []);

  return (
    <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616] overflow-x-hidden">
      <LandingHeader />
      <div
        role="status"
        className="bg-[#D4442C] px-4 py-2 text-center text-[12px] font-semibold uppercase tracking-[0.16em] text-white"
      >
        WIP
      </div>
      <main className="flex-1">
        <section className="relative overflow-hidden bg-white py-12 sm:py-16">
          <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="relative z-10 mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="rounded-2xl bg-[#F4F3EE] px-7 py-9 shadow-[0_1px_2px_rgba(0,0,0,0.03)] sm:px-12 sm:py-12">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
                SUPPORT
              </p>
              <h1
                className="mt-3 text-[clamp(2.4rem,5.5vw,3.75rem)] font-bold leading-[1.04] tracking-[-0.04em] text-[#161616]"
                style={DISPLAY_FONT}
              >
                We&apos;re here to help.
              </h1>
              <div className="mt-5 h-[2.5px] w-14 bg-[#D4442C]" />
              <p className="mt-5 max-w-[540px] text-[15px] leading-[1.6] text-[#45433E]">
                Stuck on a slab move, a quote, or a QuickBooks sync? Pick whichever way works best
                for you.
              </p>

              <div className="mt-8 grid gap-4 md:grid-cols-3">
                <article className="flex flex-col rounded-2xl bg-white p-6 text-[#161616] shadow-[0_10px_28px_rgba(0,0,0,0.06)] sm:p-7">
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#D4442C] text-white">
                    <MessageCircle className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h2
                    className="mt-5 text-[20px] font-bold tracking-[-0.02em]"
                    style={DISPLAY_FONT}
                  >
                    Ask Vanessa
                  </h2>
                  <p className="mt-2.5 text-[13px] leading-[1.6] text-[#55534D]">
                    She lives in your navigation bar. Ask her how to do anything in Etch, any time,
                    and she&apos;ll walk you through it step by step.
                  </p>
                  <div className="mt-auto pt-6">
                    <Link
                      href="/login"
                      className="inline-flex w-full items-center justify-center rounded-full bg-[#161616] px-5 py-3 text-[13px] font-semibold text-white transition-colors hover:bg-[#2A2927]"
                    >
                      Open Etch
                    </Link>
                  </div>
                </article>

                <article className="flex flex-col rounded-2xl bg-[#161616] p-6 text-white shadow-[0_10px_28px_rgba(0,0,0,0.12)] sm:p-7">
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#D4442C] text-white">
                    <Calendar className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h2
                    className="mt-5 text-[20px] font-bold tracking-[-0.02em]"
                    style={DISPLAY_FONT}
                  >
                    Talk to a person
                  </h2>
                  <p className="mt-2.5 text-[13px] leading-[1.6] text-white/75">
                    Book a call with our team. We&apos;ll look at your screen with you and get it
                    sorted.
                  </p>
                  <div className="mt-auto pt-6">
                    <a
                      href={DEMO_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex w-full items-center justify-center rounded-full bg-[#D4442C] px-5 py-3 text-[13px] font-semibold text-white transition-colors hover:bg-[#BE3923]"
                    >
                      Book a call
                    </a>
                  </div>
                </article>

                <article className="flex flex-col rounded-2xl bg-white p-6 text-[#161616] shadow-[0_10px_28px_rgba(0,0,0,0.06)] sm:p-7">
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#D4442C] text-white">
                    <Mail className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h2
                    className="mt-5 text-[20px] font-bold tracking-[-0.02em]"
                    style={DISPLAY_FONT}
                  >
                    Email us
                  </h2>
                  <p className="mt-2.5 text-[13px] leading-[1.6] text-[#55534D]">
                    Write to support@etch.rocks. A real person on our team reads every message.
                  </p>
                  <div className="mt-auto pt-6">
                    <a
                      href="mailto:support@etch.rocks"
                      className="inline-flex w-full items-center justify-center rounded-full bg-[#161616] px-5 py-3 text-[13px] font-semibold text-white transition-colors hover:bg-[#2A2927]"
                    >
                      Email support
                    </a>
                  </div>
                </article>
              </div>
            </div>
          </div>
        </section>

        <section className="bg-white pt-12 pb-10 sm:pt-16">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
              HELP TOPICS
            </p>
            <h2
              className="mt-2 text-[28px] font-bold leading-[1.12] tracking-[-0.03em] text-[#161616] sm:text-[36px]"
              style={DISPLAY_FONT}
            >
              Find your answer.
            </h2>

            <div className="mt-8 grid gap-4 md:grid-cols-3">
              {HELP_TOPICS.map((topic) => (
                <article key={topic.title} className="rounded-2xl bg-[#F4F3EE] p-6">
                  <h3 className="text-[16px] font-bold text-[#161616]" style={DISPLAY_FONT}>
                    {topic.title}
                  </h3>
                  <ul className="mt-4 divide-y divide-black/10">
                    {topic.items.map((item) => (
                      <li key={item}>
                        <Link
                          href="/faq"
                          className="flex items-center justify-between gap-3 py-2.5 text-[13px] text-[#45433E] transition-colors hover:text-[#161616]"
                        >
                          <span>{item}</span>
                          <span aria-hidden="true" className="shrink-0 text-[#D4442C]">
                            →
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-white py-12 sm:py-16">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
              BEFORE YOU WRITE
            </p>
            <h2
              className="mt-2 text-[28px] font-bold leading-[1.12] tracking-[-0.03em] text-[#161616] sm:text-[36px]"
              style={DISPLAY_FONT}
            >
              Help us help you faster.
            </h2>
            <p className="mt-3 text-[14.5px] leading-[1.6] text-[#45433E]">
              Every slab and order in Etch has its own ID, so including one takes us straight to
              it.
            </p>

            <div className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {BEFORE_YOU_WRITE.map((item) => (
                <article
                  key={item.number}
                  className="rounded-2xl border border-black/10 bg-white p-5"
                >
                  <p className="font-mono text-[11px] font-bold text-[#B83D27]">{item.number}</p>
                  <h3 className="mt-2 text-[14.5px] font-bold text-[#161616]">{item.title}</h3>
                  <p className="mt-1.5 text-[12.5px] leading-[1.55] text-[#55534D]">{item.body}</p>
                </article>
              ))}
            </div>

            <div className="mt-10 flex flex-col gap-4 rounded-2xl bg-[#F4F3EE] px-7 py-7 sm:flex-row sm:items-center sm:justify-between sm:px-10 sm:py-8">
              <div>
                <h3
                  className="text-[20px] font-bold tracking-[-0.02em] text-[#161616] sm:text-[22px]"
                  style={DISPLAY_FONT}
                >
                  Looking for quick answers?
                </h3>
                <p className="mt-1 text-[13.5px] text-[#55534D]">
                  Pricing, privacy, setup and more, all in one place.
                </p>
              </div>
              <Link
                href="/faq"
                className="inline-flex shrink-0 items-center justify-center rounded-full bg-[#161616] px-6 py-2.5 text-[13px] font-semibold text-white transition-colors hover:bg-[#2A2927]"
              >
                Read the FAQ
              </Link>
            </div>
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
