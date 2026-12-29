import { useEffect, useState } from "react";
import { Link } from "wouter";
import { ArrowRight, LogOut, ShieldCheck } from "lucide-react";
import { useAuth } from "@workspace/replit-auth-web";
import { EtchPattern } from "@/components/etch-pattern";
import { EtchWordmark } from "@/components/etch-wordmark";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

function GoogleIcon() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3.01h3.88c2.27-2.09 3.54-5.17 3.54-8.88Z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.88-3.01c-1.07.72-2.45 1.15-4.05 1.15-3.12 0-5.76-2.11-6.7-4.94H1.3v3.1A12 12 0 0 0 12 24Z" />
      <path fill="#FBBC05" d="M5.3 14.29A7.2 7.2 0 0 1 4.92 12c0-.8.14-1.57.38-2.29V6.61H1.3A12 12 0 0 0 0 12c0 1.94.46 3.77 1.3 5.39l4-3.1Z" />
      <path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.3 6.61l4 3.1c.94-2.83 3.58-4.94 6.7-4.94Z" />
    </svg>
  );
}

function MicrosoftIcon() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 21 21" aria-hidden="true">
      <rect x="1" y="1" width="9" height="9" fill="#F25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7FBA00" />
      <rect x="1" y="11" width="9" height="9" fill="#00A4EF" />
      <rect x="11" y="11" width="9" height="9" fill="#FFB900" />
    </svg>
  );
}

export type EtchLandingMode = "home" | "login";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };

export function EtchLandingSurface({ mode = "home" }: { mode?: EtchLandingMode }) {
  const auth = useAuth();
  const isAuthPage = mode === "login";
  const [providers, setProviders] = useState<{ google: boolean; microsoft: boolean } | null>(null);
  const [socialNotice, setSocialNotice] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const err = new URLSearchParams(window.location.search).get("auth_error");
    if (!err) return null;
    return "Sign-in could not be completed. Please try again.";
  });

  useEffect(() => {
    if (!isAuthPage) return;
    const base = import.meta.env.BASE_URL.replace(/\/$/, "");
    fetch(`${base}/api/auth/providers`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.google === "boolean" && typeof data.microsoft === "boolean") {
          setProviders(data);
        }
      })
      .catch(() => {});
  }, [isAuthPage]);

  const navigateAuthUrl = (url: string) => {
    try {
      if (window.self !== window.top) {
        window.open(url, "_blank", "noopener,noreferrer");
        return;
      }
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    window.location.href = url;
  };

  const triggerSocialLogin = (provider: "google" | "microsoft") => {
    setSocialNotice(null);
    if (providers !== null && !providers[provider]) {
      setSocialNotice(
        `${provider === "google" ? "Google" : "Microsoft"} sign-in is currently unavailable. Please try again or contact support.`,
      );
      return;
    }
    const base = import.meta.env.BASE_URL.replace(/\/$/, "");
    const returnTo =
      (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("returnTo")) ||
      "/inventory";
    navigateAuthUrl(`${base}/api/auth/${provider}?returnTo=${encodeURIComponent(returnTo)}`);
  };

  return (
    <div className="min-h-[100dvh] flex flex-col bg-white text-[#181818] overflow-x-hidden">
      <LandingHeader />
      <main className="relative flex-1 flex items-end sm:items-center">
        <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />

        <div className="relative z-10 w-full max-w-[1260px] mx-auto px-5 sm:px-10 pt-40 sm:pt-52 pb-16 sm:pb-20">
          <div className="rounded-2xl bg-[#F4F3EE] px-7 sm:px-12 pt-6 sm:pt-8 pb-7 sm:pb-9 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-6">
              <div>
                <p className="text-xs sm:text-sm font-semibold uppercase tracking-[0.18em] text-[#C83E2B]">Your business, unsiloed.</p>
                <h1
                  data-testid="heading-etch-brand"
                  className="mt-2 select-none font-bold leading-[0.94] tracking-[-0.04em] text-[clamp(4.25rem,11vw,7.5rem)]"
                  style={DISPLAY_FONT}
                >
                  <span className="text-[#DF3E2E]">e</span>
                  <span className="text-[#191919]">tch</span>
                </h1>
                <div className="mt-6 h-[3.5px] w-14 bg-[#DF3E2E]" />
              </div>

              {isAuthPage && (
                <div className="flex flex-col items-start lg:items-end gap-2.5 lg:pb-1">
                  {auth.isLoading ? (
                    <span className="text-sm text-[#525252]">Checking session…</span>
                  ) : auth.isAuthenticated && auth.user ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-xs font-medium text-[#181818] border border-black/10">
                        <ShieldCheck className="h-4 w-4 text-emerald-700" />
                        {[auth.user.firstName, auth.user.lastName].filter(Boolean).join(" ") || auth.user.email || "Signed in"}
                      </span>
                      <Link
                        href="/inventory"
                        data-testid="button-open-workspace"
                        className="inline-flex items-center gap-2 rounded-full bg-[#DF3E2E] px-6 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#C93425]"
                      >
                        Open etch Workspace
                        <ArrowRight className="h-4 w-4" />
                      </Link>
                      <button
                        type="button"
                        onClick={() => auth.logout()}
                        className="inline-flex items-center gap-1.5 rounded-full border border-black/20 bg-white px-4 py-2.5 text-sm font-medium text-[#181818] transition-colors hover:bg-black/5"
                      >
                        <LogOut className="h-4 w-4" />
                        Sign out
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col items-start lg:items-end gap-2.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          data-testid="button-login-google"
                          onClick={() => triggerSocialLogin("google")}
                          className="inline-flex items-center gap-2 rounded-full border border-black/15 bg-white px-5 py-2.5 text-sm font-medium text-[#181818] shadow-xs transition-colors hover:bg-black/5"
                        >
                          <GoogleIcon />
                          Continue with Google
                        </button>
                        <button
                          type="button"
                          data-testid="button-login-microsoft"
                          onClick={() => triggerSocialLogin("microsoft")}
                          className="inline-flex items-center gap-2 rounded-full border border-black/15 bg-white px-5 py-2.5 text-sm font-medium text-[#181818] shadow-xs transition-colors hover:bg-black/5"
                        >
                          <MicrosoftIcon />
                          Continue with Microsoft
                        </button>
                      </div>
                      {socialNotice && (
                        <p className="text-xs text-[#B42318] bg-white/95 border border-[#B42318]/20 rounded-lg px-3 py-1.5">
                          {socialNotice}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="mt-5 inline-block max-w-2xl rounded-xl bg-[#F4F3EE] px-7 sm:px-10 py-4 sm:py-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <p className="text-lg sm:text-2xl font-semibold tracking-[-0.015em] text-[#C83E2B]">
              The first OS for the natural stone industry.
            </p>
          </div>
        </div>
      </main>
      <LandingFooter />
    </div>
  );
}

const DEMO_URL = "https://calendar.notion.so/meet/stacybradford/chat";
const assetUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

interface FeatureCardItem {
  eyebrow: string;
  title: string;
  body: string;
  image: string;
  imageAlt: string;
  bullets: ReadonlyArray<{ lead: string; text: string }>;
  ctaLabel: string;
  ctaHref: string;
  secondaryCtaLabel?: string;
  secondaryCtaHref?: string;
}

const FEATURE_CARDS_TOP: readonly FeatureCardItem[] = [
  {
    eyebrow: "PROCUREMENT & SHIPPING DOCUMENTS",
    title: "Every container, every document, accounted for.",
    body: "A single import can carry about 18 documents. Etch names each one, files it with its order and container, and shows what's still missing.",
    image: "/images/landing/feature-procurement.jpg",
    imageAlt: "Etch Procurement container planning register",
    bullets: [
      {
        lead: "A checklist on every order:",
        text: 'see "10 of 18 received" and exactly what you\'re waiting on.',
      },
      {
        lead: "Gates that protect you:",
        text: "an order can't move past receiving until its paperwork is complete.",
      },
      {
        lead: "Ready for your broker or accountant:",
        text: "export a full document set in one step.",
      },
    ],
    ctaLabel: "Explore procurement",
    ctaHref: "/etch-procurement",
  },
  {
    eyebrow: "PUBLIC SHOWROOM & QUOTE BUILDER",
    title: "Your showroom, live the moment your stone is.",
    body: "Every available slab appears on your public showroom automatically, built so search engines and AI assistants can find it. Build a quote from any Android or iOS device, right on the showroom floor.",
    image: "/images/landing/feature-public-showroom.jpg",
    imageAlt: "Etch Public Showroom live on-site natural stone slabs",
    bullets: [
      {
        lead: "No double entry:",
        text: "your showroom updates as your inventory moves.",
      },
      {
        lead: "Your rules on price:",
        text: "show prices, hide them, or ask buyers to request a quote.",
      },
      {
        lead: "No double-selling:",
        text: "once a slab is on a quote, it's held for that customer.",
      },
    ],
    ctaLabel: "Explore the showroom",
    ctaHref: "/etch-public-showrooms",
    secondaryCtaLabel: "Browse live on-site inventory",
    secondaryCtaHref: "/onsite-inventory",
  },
  {
    eyebrow: "WAREHOUSE GRID",
    title: "Seven steps. Every site. Every time.",
    body: "Every site runs the same seven steps: in, delta, hold-in, location available, hold-out, out, and onward. Etch shows it all on one live grid, from the port to your showroom floor.",
    image: "/images/landing/feature-warehouse-grid.jpg",
    imageAlt: "Etch Interactive Warehouse Grid with 7-step pipeline",
    bullets: [
      { lead: "One journey, start to finish:", text: "from the quarry, through customs, into your warehouse, and onto your showroom." },
      { lead: "A home for every slab:", text: "as many bays as you need, down to the slot." },
      { lead: "Set up in one click:", text: "Auto-distribute places your whole inventory, grouped by material." },
    ],
    ctaLabel: "Explore the warehouse grid",
    ctaHref: "/interactive-warehouse",
  },
  {
    eyebrow: "SLAB TRACKING & MOVEMENT MEMOS",
    title: "Know where every slab is. And where it's been.",
    body: "Every slab gets an ID you can read at a glance, and every move writes a movement memo that can't be edited or deleted.",
    image: "/images/landing/feature-slab-tracking.jpg",
    imageAlt: "Etch Slab Tracking and immutable Movement Memos drawer",
    bullets: [
      { lead: "Readable IDs:", text: "TXCQTETAJPOL means polished Taj Mahal from Texas Counter Fitters." },
      { lead: "Quality control built in:", text: "always know where inventory stands, without walking the yard." },
      { lead: "Safe by design:", text: "rollbacks take a manager's approval; deleting data takes two keys." },
    ],
    ctaLabel: "Explore slab tracking",
    ctaHref: "/inventory-tracking",
    secondaryCtaLabel: "Explore NIGEL fraud prevention",
    secondaryCtaHref: "/fraud-prevention",
  },
];

const TRUE_COST_CARD: FeatureCardItem = {
  eyebrow: "TRUE COST & REPORTING",
  title: "Surface your hidden costs.",
  body: "Freight, duty, customs fees, brokerage, and delivery can add a quarter or more to the supplier's price. Etch spreads every cost down to each slab.",
  image: "/images/landing/feature-reporting.jpg",
  imageAlt: "Etch Business Reporting executive overview dashboard",
  bullets: [
    {
      lead: "Landed cost, slab by slab:",
      text: "every slab carries its own true cost, not an average.",
    },
    {
      lead: "Variance you can see:",
      text: "small gaps add up, and now they're accountable.",
    },
    {
      lead: "Business reporting:",
      text: "report on anything, from a single slab to a whole container.",
    },
  ],
  ctaLabel: "Explore reporting",
  ctaHref: "/business-reporting",
  secondaryCtaLabel: "Explore sales & reporting overview",
  secondaryCtaHref: "/idk-yet",
};

const VANESSA_HIGHLIGHTS = [
  {
    border: "border-white/80",
    title: "Talk or type",
    body: "Onboard by voice, or tap and type if you'd rather.",
  },
  {
    border: "border-[#D45B44]",
    title: "Pick up where you left off",
    body: "Step away anytime, and Vanessa remembers which step you were on.",
  },
  {
    border: "border-[#E3A765]",
    title: "Always nearby",
    body: "After setup, she lives in your navigation bar.",
  },
] as const;

function LightFeatureCard({ card }: { card: FeatureCardItem }) {
  return (
    <article className="flex flex-col rounded-2xl bg-[#F4F3EE] p-6 sm:p-7">
      <div className="overflow-hidden rounded-xl border border-black/5 bg-white shadow-[0_6px_20px_rgba(0,0,0,0.06)]">
        <img
          src={assetUrl(card.image)}
          alt={card.imageAlt}
          loading="lazy"
          decoding="async"
          className="block w-full h-auto object-cover"
        />
      </div>
      <p className="mt-6 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
        {card.eyebrow}
      </p>
      <h3
        className="mt-2 text-[22px] sm:text-[24px] font-bold leading-[1.18] tracking-[-0.025em] text-[#161616]"
        style={DISPLAY_FONT}
      >
        {card.title}
      </h3>
      <p className="mt-3 text-[13.5px] leading-[1.6] text-[#45433E]">{card.body}</p>
      <ul className="mt-5 space-y-2.5 text-[13px] leading-[1.55] text-[#2F2E2A]">
        {card.bullets.map((b) => (
          <li key={b.lead} className="flex items-start gap-2">
            <span className="mt-0.5 shrink-0 font-bold text-[#B83D27]" aria-hidden="true">
              ✓
            </span>
            <span>
              <strong className="font-semibold text-[#161616]">{b.lead}</strong> {b.text}
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-2 pt-6">
        <Link
          href={card.ctaHref}
          className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#B83D27] transition-colors hover:text-[#982F1D]"
        >
          <span>{card.ctaLabel}</span>
          <span aria-hidden="true">→</span>
        </Link>
        {card.secondaryCtaHref && card.secondaryCtaLabel ? (
          <Link
            href={card.secondaryCtaHref}
            className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#161616] transition-colors hover:text-[#B83D27]"
          >
            <span>{card.secondaryCtaLabel}</span>
            <span aria-hidden="true">→</span>
          </Link>
        ) : null}
      </div>
    </article>
  );
}

export default function Home() {
  return (
    <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616] overflow-x-hidden scroll-smooth">
      <LandingHeader />
      <main id="top" className="flex-1">
        {/* Hero */}
        <section className="relative overflow-hidden bg-white py-12 sm:py-16">
          <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="relative z-10 mx-auto max-w-[1260px] px-5 sm:px-8">
            <div className="grid grid-cols-1 items-center gap-7 rounded-2xl bg-[#F4F3EE] px-7 py-9 shadow-[0_1px_2px_rgba(0,0,0,0.03)] sm:px-12 sm:py-10 lg:grid-cols-12 lg:gap-5">
              <div className="lg:col-span-6">
                <p className="text-[11px] sm:text-[11.5px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
                  BUILT FOR STONE SUPPLIERS AND SHOWROOMS
                </p>
                <h1
                  data-testid="heading-etch-brand"
                  aria-label="etch."
                  className="mt-3 select-none font-bold leading-[0.94] tracking-[-0.04em] text-[clamp(4.25rem,11vw,7.5rem)]"
                  style={DISPLAY_FONT}
                >
                  <EtchWordmark />
                </h1>
                <p className="mt-2 max-w-[560px] text-[17px] font-semibold leading-tight tracking-[-0.02em] text-[#353430] sm:text-[20px]">
                  Your business, unsiloed.
                </p>
                <div className="mt-5 h-[2.5px] w-14 bg-[#D4442C]" />
                <p className="mt-5 max-w-[480px] text-[15px] sm:text-[16px] leading-[1.6] text-[#353430]">
                  Track every slab from container to client. Etch connects your warehouse,
                  showroom, sales, and books, so your whole team moves as one.
                </p>
                <div className="mt-6 flex flex-wrap items-center gap-3">
                  <a
                    href={DEMO_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center rounded-full bg-[#161616] px-6 py-2.5 text-[13.5px] font-medium text-white transition-colors hover:bg-[#2A2927]"
                  >
                    Book a Demo
                  </a>
                </div>
              </div>
              <div className="lg:col-span-6">
                <img
                  src={assetUrl("/images/landing/hero-home-page26.webp")}
                  alt="Etch Natural Stone Inventory on a mobile phone beside the Interactive Warehouse Grid"
                  loading="eager"
                  fetchPriority="high"
                  decoding="async"
                  className="block w-full h-auto object-contain"
                />
              </div>
            </div>
          </div>
        </section>

        {/* One Journey, One System */}
        <section className="bg-white pt-10 pb-20">
          <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
              ONE JOURNEY, ONE SYSTEM
            </p>
            <h2
              className="mt-2 text-[32px] sm:text-[42px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
              style={DISPLAY_FONT}
            >
              From quarry to query, and every team in between.
            </h2>

            <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2">
              {FEATURE_CARDS_TOP.slice(0, 2).map((card) => (
                <LightFeatureCard key={card.eyebrow} card={card} />
              ))}

              {/* Dark Invoicing, Checkout & QuickBooks Card */}
              <article className="flex flex-col rounded-2xl bg-[#141414] p-7 sm:p-8 text-white">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#D97A54]">
                  INVOICING, CHECKOUT &amp; QUICKBOOKS
                </p>
                <h3
                  className="mt-2 text-[22px] sm:text-[26px] font-bold leading-[1.18] tracking-[-0.025em] text-white"
                  style={DISPLAY_FONT}
                >Integrate your payment processor, and get paid faster.</h3>
                <p className="mt-3 text-[13.5px] leading-[1.6] text-white/75">
                  Connect your payment processor, and every quote and invoice gets a checkout
                  button. Connect QuickBooks, and every sale and payment syncs on its own, with
                  what you pay for and what you sell side by side.
                </p>

                <div className="mt-7 grid grid-cols-2 gap-5">
                  <div className="border-t-2 border-[#D45B44] pt-4">
                    <div
                      className="text-[28px] sm:text-[32px] font-bold leading-none tracking-[-0.03em] text-white"
                      style={DISPLAY_FONT}
                    >
                      1 in 3
                    </div>
                    <p className="mt-2.5 text-[12px] leading-[1.5] text-white/70">
                      business buyers want to handle each stage of buying themselves online.
                    </p>
                    <a
                      href="https://www.mckinsey.com/capabilities/growth-marketing-and-sales/our-insights/five-fundamental-truths-how-b2b-winners-keep-growing"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1.5 inline-block text-[11.5px] text-[#E3A765] underline underline-offset-2 transition-colors hover:text-white"
                    >
                      McKinsey
                    </a>
                  </div>
                  <div className="border-t-2 border-[#E3A765] pt-4">
                    <div
                      className="text-[28px] sm:text-[32px] font-bold leading-none tracking-[-0.03em] text-white"
                      style={DISPLAY_FONT}
                    >
                      Up to 4×
                    </div>
                    <p className="mt-2.5 text-[12px] leading-[1.5] text-white/70">
                      faster payment on invoices customers can pay online.
                    </p>
                    <a
                      href="https://quickbooks.intuit.com/r/product-update/quickbooks-payments-features/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1.5 inline-block text-[11.5px] text-[#E3A765] underline underline-offset-2 transition-colors hover:text-white"
                    >
                      QuickBooks
                    </a>
                  </div>
                </div>

                <ul className="mt-7 space-y-2.5 text-[13px] leading-[1.55] text-white/80">
                  <li className="flex items-start gap-2">
                    <span className="mt-0.5 shrink-0 font-bold text-[#D97A54]" aria-hidden="true">
                      ✓
                    </span>
                    <span>
                      <strong className="font-semibold text-white">No double entry:</strong> sales
                      flow straight into QuickBooks.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="mt-0.5 shrink-0 font-bold text-[#D97A54]" aria-hidden="true">
                      ✓
                    </span>
                    <span>
                      <strong className="font-semibold text-white">Cash or card:</strong> every
                      quote shows both, with the processing fee up front.
                    </span>
                  </li>
                </ul>

                <div className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-2 pt-8">
                  <Link
                    href="/sales-crm"
                    className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#E3A765] transition-colors hover:text-white"
                  >
                    <span>Explore the sales CRM</span>
                    <span aria-hidden="true">→</span>
                  </Link>
                  <Link
                    href="/byopp"
                    className="inline-flex items-center gap-1 text-[13px] font-semibold text-white/85 transition-colors hover:text-white"
                  >
                    <span>Explore BYOPP &amp; integrations</span>
                    <span aria-hidden="true">→</span>
                  </Link>
                </div>
              </article>

              {FEATURE_CARDS_TOP.slice(2).map((card) => (
                <LightFeatureCard key={card.eyebrow} card={card} />
              ))}

              <LightFeatureCard card={TRUE_COST_CARD} />
            </div>
          </div>
        </section>

        {/* Vanessa, Your Onboarding Assistant */}
        <section className="bg-[#141414] py-20 text-white">
          <div className="mx-auto grid max-w-[1200px] grid-cols-1 gap-10 px-5 sm:px-8 md:grid-cols-2 md:gap-14">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#D97A54]">
                VANESSA, YOUR ONBOARDING ASSISTANT
              </p>
              <h2
                className="mt-2.5 text-[30px] sm:text-[38px] font-bold leading-[1.1] tracking-[-0.03em] text-white"
                style={DISPLAY_FONT}
              >
                Set up by talking. No forms.
              </h2>
              <p className="mt-4 text-[14px] sm:text-[15px] leading-[1.65] text-white/75">
                Share your inventory link, and Vanessa reads your whole catalog, walks you through
                what she found, and brings it in once you say yes. In about the time it takes to
                drink a coffee, your warehouse is mapped, your showroom is live, and you&apos;re
                ready to get paid.
              </p>
            </div>

            <div className="space-y-6">
              {VANESSA_HIGHLIGHTS.map((item) => (
                <div key={item.title} className={`border-t-2 ${item.border} pt-4`}>
                  <h3 className="text-[15px] font-semibold text-white">{item.title}</h3>
                  <p className="mt-1 text-[13px] leading-[1.55] text-white/70">{item.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Your Data */}
        <section className="bg-white pt-16">
          <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
            <div className="grid grid-cols-1 items-center gap-6 rounded-2xl bg-[#F4F3EE] p-8 sm:p-11 md:grid-cols-2">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
                  YOUR DATA
                </p>
                <h2
                  className="mt-2 text-[28px] sm:text-[34px] font-bold leading-[1.1] tracking-[-0.03em] text-[#161616]"
                  style={DISPLAY_FONT}
                >
                  Own your own data.
                </h2>
              </div>
              <div>
                <p className="text-[14px] leading-[1.65] text-[#353430]">
                  Etch will never sell your data. You own it entirely, and every business on Etch is
                  walled off from every other. Your documents are stored securely, locked when an
                  order closes, and kept for the five years US importers are required to hold them.
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
                  <Link
                    href="/own-your-data"
                    className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#B83D27] transition-colors hover:text-[#982F1D]"
                  >
                    <span>Read our Own Your Data policy</span>
                    <span aria-hidden="true">→</span>
                  </Link>
                  <Link
                    href="/fraud-prevention"
                    className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#161616] transition-colors hover:text-[#B83D27]"
                  >
                    <span>Explore fraud prevention</span>
                    <span aria-hidden="true">→</span>
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Coming Soon */}
        <section className="bg-white py-16">
          <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
              COMING SOON
            </p>
            <h2
              className="mt-2 text-[28px] sm:text-[36px] font-bold leading-[1.1] tracking-[-0.03em] text-[#161616]"
              style={DISPLAY_FONT}
            >
              What&apos;s next for Etch.
            </h2>

            <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-2xl bg-[#F4F3EE] p-6">
                <h3 className="text-[16px] font-bold leading-snug text-[#161616]">
                  Plugins for your own site
                </h3>
                <p className="mt-2 text-[13px] leading-[1.55] text-[#45433E]">
                  Show your live inventory inside the site you already have.
                </p>
                <div className="mt-5 grid grid-cols-2 gap-2">
                  {[
                    { src: "/images/landing/logo-wordpress.jpg", alt: "WordPress" },
                    { src: "/images/landing/logo-woo.jpg", alt: "WooCommerce" },
                    { src: "/images/landing/logo-wix.jpg", alt: "Wix" },
                    { src: "/images/landing/logo-squarespace.jpg", alt: "Squarespace" },
                  ].map((logo) => (
                    <div
                      key={logo.alt}
                      className="flex h-11 items-center justify-center overflow-hidden rounded-lg bg-white p-1.5 shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                    >
                      <img
                        src={assetUrl(logo.src)}
                        alt={logo.alt}
                        loading="lazy"
                        decoding="async"
                        className="max-h-8 w-auto object-contain"
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl bg-[#F4F3EE] p-6">
                <h3 className="text-[16px] font-bold leading-snug text-[#161616]">Pay over time</h3>
                <p className="mt-2 text-[13px] leading-[1.55] text-[#45433E]">
                  An Affirm integration, so homeowners can split a big stone purchase into payments
                  at checkout.
                </p>
                <div className="mt-5 flex h-14 items-center justify-center overflow-hidden rounded-lg bg-white p-2 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
                  <img
                    src={assetUrl("/images/landing/logo-affirm.jpg")}
                    alt="Affirm"
                    loading="lazy"
                    decoding="async"
                    className="max-h-9 w-auto object-contain"
                  />
                </div>
              </div>

              <div className="rounded-2xl bg-[#F4F3EE] p-6">
                <h3 className="text-[16px] font-bold leading-snug text-[#161616]">Email intake</h3>
                <p className="mt-2 text-[13px] leading-[1.55] text-[#45433E]">
                  Forward supplier and broker emails, and Etch files every document to the right
                  order.
                </p>
              </div>

              <div className="rounded-2xl bg-[#F4F3EE] p-6">
                <h3 className="text-[16px] font-bold leading-snug text-[#161616]">
                  Quarry modeling
                </h3>
                <p className="mt-2 text-[13px] leading-[1.55] text-[#45433E]">
                  Find the most efficient way to move exotic slabs and bundles from the quarry to
                  your yard.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="bg-[#141414] py-20 sm:py-24 text-center text-white">
          <div className="mx-auto max-w-[1200px] px-5 sm:px-8">
            <h2
              className="text-[36px] sm:text-[52px] font-bold leading-[1.06] tracking-[-0.03em] text-white"
              style={DISPLAY_FONT}
            >
              Your business, <span className="text-[#E0684E]">unsiloed.</span>
            </h2>
            <p className="mx-auto mt-3 max-w-[520px] text-[14.5px] sm:text-[15.5px] leading-[1.6] text-white/75">
              Every slab, every sale, every dollar, in one place.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <a
                href={DEMO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center rounded-full border border-white/60 bg-transparent px-6 py-2.5 text-[13.5px] font-medium text-white transition-colors hover:bg-white/10"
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
