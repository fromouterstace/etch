import { useEffect } from "react";
import { Link } from "wouter";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };
const DEMO_URL = "https://calendar.notion.so/meet/stacybradford/chat";

interface PricingPlan {
  name: string;
  badge?: string;
  audience: string;
  priceLabel: string;
  priceNote: string;
  summary: string;
  features: readonly string[];
  highlighted?: boolean;
}

const PLANS: readonly PricingPlan[] = [
  {
    name: "Showroom",
    audience: "Single retail stone showroom",
    priceLabel: "Custom",
    priceNote: "Founder's rate available",
    summary:
      "For single-location showrooms ready to publish live slab inventory, lock quotes on the floor, and collect online payments.",
    features: [
      "1 retail showroom facility with live public showroom & on-site inventory",
      "Readable slab IDs, photo catalogs, and immutable Movement Memos",
      "Mobile quote builder and invoicing for iOS & Android with instant slab holds",
      "BYOPP native checkouts (Stripe, Square, cash, check, or wire)",
      "Guided catalog import and setup with Vanessa",
    ],
  },
  {
    name: "Warehouse & Showroom",
    badge: "Most Popular",
    audience: "Distributor with warehouse + retail storefront",
    priceLabel: "Custom",
    priceNote: "Founder's rate available",
    summary:
      "For distributors connecting container receiving, warehouse bay tracking, retail showrooms, and QuickBooks in one system.",
    highlighted: true,
    features: [
      "Everything in Showroom",
      "Multi-site Interactive Warehouse Grid across warehouse and retail bays",
      "Procurement & container planning with 18-document checklists and receiving gates",
      "AI-assisted supplier commercial invoice and packing-list ingestion",
      "QuickBooks Online sync, slab-level landed cost, and 3-way invoice matching",
    ],
  },
  {
    name: "Multi-Location & Importer",
    audience: "Regional groups & high-volume importers",
    priceLabel: "Custom",
    priceNote: "Founder's rate available",
    summary:
      "For multi-branch operators and direct importers who need governance controls, consolidated reporting, and hands-on migration.",
    features: [
      "Everything in Warehouse & Showroom",
      "Unlimited facilities, bays, and role-based team seats across sites",
      "NIGEL dual-key approval queues for inventory deletions and paid-sale voids",
      "Executive multi-location reporting, inventory aging, and margin rollups",
      "Dedicated onboarding, historical data migration, and priority founder support",
    ],
  },
];

const PRICING_FACTORS = [
  {
    title: "Facilities & bays",
    body: "Pricing scales with the number of physical warehouses and retail showrooms you operate, not per slab.",
  },
  {
    title: "Team seats",
    body: "Match seat counts to your sales reps, yard staff, operations managers, and finance admins.",
  },
  {
    title: "Import & workflow volume",
    body: "Accounts for container procurement workflows, AI document ingestion, and QuickBooks sync needs.",
  },
  {
    title: "Founder's rate eligibility",
    body: "Early customers receive discounted Founder's rate pricing in exchange for participating in a case study.",
  },
] as const;

const DEMO_OUTCOMES = [
  "A live walkthrough using natural stone slabs, bays, and quotes matched to your setup",
  "A clear Founder's rate quote scoped to your sites, seats, and import volume",
  "Optional Freeish Trial access where you keep 100% ownership and export rights to your data",
] as const;

export default function PricingPage() {
  useEffect(() => {
    document.title = "Pricing — etch.";
  }, []);

  return (
    <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616] overflow-x-hidden">
      <LandingHeader />
      <main className="flex-1">
        <section className="relative py-16 sm:py-24">
          <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="relative mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="rounded-2xl bg-[#F4F3EE] px-7 py-9 shadow-[0_1px_2px_rgba(0,0,0,0.03)] sm:px-12 sm:py-12">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
                PRICING
              </p>
              <h1
                className="mt-3 text-[clamp(2.35rem,5.5vw,3.75rem)] font-bold leading-[1.04] tracking-[-0.04em]"
                style={DISPLAY_FONT}
              >
                Tailored to your yard, showroom, and team.
              </h1>
              <div className="mt-5 h-[2px] w-14 bg-[#D4442C]" />
              <p className="mt-5 max-w-[680px] text-[15px] leading-[1.65] text-[#45433E]">
                Etch pricing is quoted privately based on your facilities, team size, and import
                workflow rather than a one-size-fits-all sticker price. We are currently offering a{" "}
                <strong className="font-semibold text-[#161616]">Founder&apos;s rate</strong> to
                early natural stone customers in exchange for a case study.
              </p>

              <div className="mt-8 grid gap-5 md:grid-cols-3">
                {PLANS.map((plan) => {
                  const dark = Boolean(plan.highlighted);
                  return (
                    <article
                      key={plan.name}
                      className={`flex flex-col rounded-2xl p-6 shadow-[0_10px_28px_rgba(0,0,0,0.06)] sm:p-7 ${
                        dark ? "bg-[#161616] text-white" : "bg-white text-[#161616]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h2
                            className="text-[20px] font-bold tracking-[-0.02em]"
                            style={DISPLAY_FONT}
                          >
                            {plan.name}
                          </h2>
                          <p
                            className={`mt-1 text-[12px] font-medium ${
                              dark ? "text-[#E3A765]" : "text-[#B83D27]"
                            }`}
                          >
                            {plan.audience}
                          </p>
                        </div>
                        {plan.badge ? (
                          <span className="shrink-0 rounded-full bg-[#D4442C] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-white">
                            {plan.badge}
                          </span>
                        ) : null}
                      </div>

                      <div className="mt-5">
                        <p
                          className={`text-[30px] font-bold leading-none tracking-[-0.03em] ${
                            dark ? "text-white" : "text-[#161616]"
                          }`}
                          style={DISPLAY_FONT}
                        >
                          {plan.priceLabel}
                        </p>
                        <p
                          className={`mt-1.5 text-[12px] ${
                            dark ? "text-white/65" : "text-[#6E6C66]"
                          }`}
                        >
                          {plan.priceNote}
                        </p>
                      </div>

                      <p
                        className={`mt-4 text-[13px] leading-[1.55] ${
                          dark ? "text-white/80" : "text-[#45433E]"
                        }`}
                      >
                        {plan.summary}
                      </p>

                      <ul
                        className={`mt-5 space-y-2.5 text-[12.5px] leading-[1.5] ${
                          dark ? "text-white/80" : "text-[#2F2E2A]"
                        }`}
                      >
                        {plan.features.map((feature) => (
                          <li key={feature} className="flex items-start gap-2">
                            <span
                              className={`mt-0.5 shrink-0 font-bold ${
                                dark ? "text-[#E0684E]" : "text-[#B83D27]"
                              }`}
                              aria-hidden="true"
                            >
                              ✓
                            </span>
                            <span>{feature}</span>
                          </li>
                        ))}
                      </ul>

                      <div
                        className={`mt-auto border-t pt-5 mt-6 ${
                          dark ? "border-white/10" : "border-black/10"
                        }`}
                      >
                        <a
                          href={DEMO_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`inline-flex w-full items-center justify-center rounded-full px-5 py-3 text-[13px] font-semibold transition-colors ${
                            dark
                              ? "bg-[#D4442C] text-white hover:bg-[#BE3923]"
                              : "bg-[#161616] text-white hover:bg-[#2A2927]"
                          }`}
                        >
                          Book a Demo for Pricing
                        </a>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        <section className="bg-white pb-16 sm:pb-20">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="grid gap-8 lg:grid-cols-12">
              <div className="lg:col-span-7">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
                  HOW PRICING IS DETERMINED
                </p>
                <h2
                  className="mt-2 text-[28px] font-bold leading-[1.12] tracking-[-0.03em] sm:text-[34px]"
                  style={DISPLAY_FONT}
                >
                  Straightforward inputs. No per-slab surprise fees.
                </h2>
                <div className="mt-6 grid gap-4 sm:grid-cols-2">
                  {PRICING_FACTORS.map((factor) => (
                    <article key={factor.title} className="rounded-2xl bg-[#F4F3EE] p-5">
                      <h3 className="text-[14.5px] font-bold text-[#161616]">{factor.title}</h3>
                      <p className="mt-1.5 text-[13px] leading-[1.55] text-[#45433E]">
                        {factor.body}
                      </p>
                    </article>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-5">
                <div className="flex h-full flex-col rounded-2xl bg-[#161616] p-7 text-white sm:p-8">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#E3A765]">
                    WHAT THE DEMO CLARIFIES
                  </p>
                  <h2
                    className="mt-2 text-[24px] font-bold leading-[1.15] tracking-[-0.025em]"
                    style={DISPLAY_FONT}
                  >
                    Leave with a clear plan and number.
                  </h2>
                  <ul className="mt-5 space-y-3 text-[13px] leading-[1.55] text-white/80">
                    {DEMO_OUTCOMES.map((item) => (
                      <li key={item} className="flex items-start gap-2.5">
                        <span className="mt-0.5 shrink-0 font-bold text-[#E0684E]" aria-hidden="true">
                          ✓
                        </span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-auto pt-6 flex flex-wrap gap-x-5 gap-y-2 border-t border-white/10 text-[12.5px] font-medium">
                    <Link
                      href="/own-your-data"
                      className="text-[#E3A765] transition-colors hover:text-white"
                    >
                      Own Your Data Policy →
                    </Link>
                    <Link
                      href="/faq"
                      className="text-white/80 transition-colors hover:text-white"
                    >
                      Read the FAQ →
                    </Link>
                    <Link
                      href="/byopp"
                      className="text-white/80 transition-colors hover:text-white"
                    >
                      BYOPP &amp; Integrations →
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="bg-[#141414] py-20 text-center text-white sm:py-24">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <h2 className="text-[36px] font-bold sm:text-[52px]" style={DISPLAY_FONT}>
              Your business, <span className="text-[#E0684E]">unsiloed.</span>
            </h2>
            <p className="mt-3 text-[14.5px] text-white/75">
              Every slab, every sale, every dollar, in one place.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <a
                href={DEMO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center rounded-full border border-white/60 px-6 py-2.5 text-[13.5px] font-medium text-white hover:bg-white/10"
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
