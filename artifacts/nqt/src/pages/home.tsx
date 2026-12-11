import { useEffect, useState } from "react";
import { Link } from "wouter";
import { ArrowRight, LogIn, LogOut, ShieldCheck } from "lucide-react";
import { useAuth } from "@workspace/replit-auth-web";
import { EtchPattern } from "@/components/etch-pattern";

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

export type EtchLandingMode = "home" | "login" | "trial";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };

function FooterCtaPattern() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 1440 420"
      preserveAspectRatio="xMidYMid slice"
      className="pointer-events-none absolute inset-0 h-full w-full"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g
        stroke="#FFFFFF"
        strokeOpacity="0.16"
        strokeWidth="14"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M 78 66 C 126 24, 198 26, 240 68" />
        <path d="M 594 20 L 652 94 L 716 32 L 772 86" />
        <path d="M 1094 24 L 1222 68" />
        <path d="M 1258 178 C 1316 140, 1384 146, 1434 196" />
        <path d="M 116 346 L 200 264" />
        <path d="M 984 366 C 1034 320, 1102 322, 1146 368" />
      </g>
    </svg>
  );
}

export function EtchLandingSurface({ mode = "home" }: { mode?: EtchLandingMode }) {
  const auth = useAuth();
  const isAuthPage = mode === "login" || mode === "trial";
  const [providers, setProviders] = useState<{ google: boolean; microsoft: boolean }>({
    google: false,
    microsoft: false,
  });
  const [socialNotice, setSocialNotice] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const err = new URLSearchParams(window.location.search).get("auth_error");
    if (!err) return null;
    return "Sign-in could not be completed. Please try again.";
  });

  useEffect(() => {
    if (!isAuthPage) return;
    fetch(`${import.meta.env.BASE_URL.replace(/\/$/, "")}/api/auth/providers`)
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
    if (!providers[provider]) {
      setSocialNotice(
        `${provider === "google" ? "Google" : "Microsoft"} sign-in is ready once its OAuth Client ID and Secret are added in project Secrets.`,
      );
      return;
    }
    const returnTo =
      (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("returnTo")) ||
      "/inventory";
    navigateAuthUrl(`/api/auth/${provider}?returnTo=${encodeURIComponent(returnTo)}`);
  };

  const triggerReplitAuth = () => {
    const loginUrl = `/api/login?returnTo=${encodeURIComponent("/inventory")}`;
    try {
      if (window.self !== window.top) {
        window.open(loginUrl, "_blank", "noopener,noreferrer");
        return;
      }
    } catch {
      window.open(loginUrl, "_blank", "noopener,noreferrer");
      return;
    }
    auth.login("/inventory");
  };

  return (
    <div className="min-h-[100dvh] flex flex-col bg-white text-[#181818] overflow-x-hidden">
      <header className="sticky top-0 z-30 h-16 bg-[#141414] px-5 sm:px-8 flex items-center justify-end gap-3">
        {isAuthPage ? (
          <>
            <button
              type="button"
              onClick={triggerReplitAuth}
              data-testid="button-landing-login"
              className="inline-flex items-center justify-center rounded-full border border-white/85 px-5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-white/10"
            >
              Log In
            </button>
            <Link
              href="/onboarding"
              data-testid="button-landing-trial"
              className="inline-flex items-center justify-center rounded-full bg-[#DF3E2E] px-5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-[#C93425]"
            >
              Start your Organization&apos;s Freeish Trial
            </Link>
          </>
        ) : (
          <>
            <Link
              href="/login"
              data-testid="button-landing-login"
              className="inline-flex items-center justify-center rounded-full border border-white/85 px-5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-white/10"
            >
              Log In
            </Link>
            <Link
              href="/onboarding"
              data-testid="button-landing-trial"
              className="inline-flex items-center justify-center rounded-full bg-[#DF3E2E] px-5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-[#C93425]"
            >
              Start your Organization&apos;s Freeish Trial
            </Link>
          </>
        )}
      </header>

      <main className="relative flex-1 flex items-end sm:items-center">
        <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />

        <div className="relative z-10 w-full max-w-[1260px] mx-auto px-5 sm:px-10 pt-40 sm:pt-52 pb-16 sm:pb-20">
          <div className="rounded-2xl bg-[#F4F3EE] px-7 sm:px-12 pt-6 sm:pt-8 pb-7 sm:pb-9 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-6">
              <div>
                <p className="text-xs sm:text-sm font-semibold uppercase tracking-[0.18em] text-[#C83E2B]">
                  SOLUTIONS LIFECYCLE MANAGER
                </p>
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
                        {mode === "trial" ? (
                          <Link
                            href="/onboarding"
                            data-testid="button-start-trial-wizard"
                            className="inline-flex items-center gap-2 rounded-full bg-[#DF3E2E] px-6 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#C93425]"
                          >
                            <ArrowRight className="h-4 w-4" />
                            Start your Organization&apos;s Freeish Trial
                          </Link>
                        ) : (
                          <button
                            type="button"
                            data-testid="button-login-replit"
                            onClick={triggerReplitAuth}
                            className="inline-flex items-center gap-2 rounded-full bg-[#DF3E2E] px-6 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#C93425]"
                          >
                            <LogIn className="h-4 w-4" />
                            Log In
                          </button>
                        )}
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
    </div>
  );
}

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

const LIFECYCLE_PILLARS = [
  {
    kicker: "ACE PROCUREMENT",
    code: "Pre-Export",
    body: "Actionable Containers for Export. Stay organized by building and pricing containers ahead of export without polluting live warehouse stock.",
  },
  {
    kicker: "AUTOMATED WITH CLAUDE",
    code: "Receiving",
    body: "Claude reads supplier invoices and packing lists automatically, matching every crate and individual slab with exact measurements and weights.",
  },
  {
    kicker: "REPEATABLE PROCESSES",
    code: "Multi-Site",
    body: "Standardized Den workflows connect every nonpublic warehouse and public retail location so teams scale cleanly as you add sites.",
  },
] as const;

const GRID_CELLS: Array<{ code: string; state: "available" | "locked" | "empty" }> = [
  { code: "2.1.0", state: "locked" },
  { code: "2.1.1", state: "empty" },
  { code: "2.1.2", state: "available" },
  { code: "2.1.3", state: "empty" },
  { code: "2.1.4", state: "available" },
  { code: "2.2.0", state: "available" },
  { code: "2.2.1", state: "empty" },
  { code: "2.2.2", state: "locked" },
  { code: "2.2.3", state: "available" },
  { code: "2.2.4", state: "empty" },
];

const THEATRE_SAMPLES = [
  {
    species: "Bellagio Quartzite",
    meta: "Polished · 130 × 76 in · Den 2.3.1",
    bg: "linear-gradient(135deg, #DEDCD5 0%, #ECEBE6 46%, #F6F5F1 52%, #E2E0D8 100%)",
  },
  {
    species: "Black Diamond Granite",
    meta: "Leathered · 128 × 75 in · Den 2.5.4",
    bg: "linear-gradient(135deg, #3A3835 0%, #524F4A 46%, #45423E 52%, #292725 100%)",
  },
  {
    species: "Taj Mahal Quartzite",
    meta: "Honed · 129 × 77 in · Den 2.8.0",
    bg: "linear-gradient(135deg, #F0EDE5 0%, #F4F1EA 46%, #D7CBB9 52%, #C4B59E 100%)",
  },
] as const;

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

const NIGEL_SAFEGUARDS = [
  {
    label: "Auditable QOS",
    detail: "Every container, bundle, and slab transition writes an immutable Movement Memo — full chain of custody for stone 4.3 billion years in the making.",
  },
  {
    label: "Dual-Key Approval",
    detail: "Inventory is never hard-deleted. Deletions and paid-sale voids wait in a governance queue until both Finance Admin and Owner approve.",
  },
  {
    label: "Zero Double-Selling",
    detail: "Attaching a slab to a draft quote immediately locks it from other reps and removes it from your public THEATRE showroom.",
  },
  {
    label: "Claude Verification",
    detail: "Supplier invoices, packing lists, and bundle arrivals are cross-checked for identity, exact counts, dimensions, and weights before advancing.",
  },
  {
    label: "Role-Based Access",
    detail: "Dedicated permissions for Sales, Warehouse, Operations, Finance Admin, and Executive Owners across every site.",
  },
] as const;

const LIVE_INTEGRATIONS = [
  {
    name: "BYOPP · Your Payment Processor",
    body: "Bring your own payment processor (Stripe, Square, and more) for native checkouts without giving up your partnered rates.",
  },
  {
    name: "Claude AI Automation",
    body: "Automated data entry for supplier invoices, packing lists, exact slab dimensions and weights, and showroom bundle verification.",
  },
  {
    name: "THEATRE · AI-Crawlable Showroom",
    body: "Live public inventory showcase engineered so search engines and AI assistants can crawl your stock for stronger AEO/GEO.",
  },
  {
    name: "Branded Email Delivery",
    body: "Itemized HTML quotes and invoices sent directly from your workspace with native checkout pay links attached.",
  },
] as const;

const COMING_SOON_INTEGRATIONS = [
  {
    name: "QuickBooks & Quicken Integration",
    body: "Automated accounting sync connecting etch. sales invoices, native checkout payments, cost basis, and financial reporting straight to your books.",
  },
  {
    name: "DocuSign Integration",
    body: "Automated signature workflows for customer quotes, slab hold authorizations, and final delivery sign-offs without chasing paper.",
  },
] as const;

const LANDING_FAQS = [
  {
    question: "How do natural stone slab holds work?",
    answer:
      "When a sales representative builds a quote, selected slabs are locked in a reservation hold so no other quote can double-book the same physical slab until the quote is paid or released.",
  },
  {
    question: "What stone species and finishes are available in the showroom?",
    answer:
      "Showrooms powered by etch showcase natural stone slabs across Quartzite, Granite, Marble, Dolomite, and Soapstone in Polished, Honed, and Leathered finishes with exact dimensions and square footage.",
  },
  {
    question: "How can buyers view live on-site inventory and showroom hours?",
    answer:
      "Buyers and designers can browse live on-site showroom availability online and visit during standard weekday showroom hours (Monday through Friday, 8:00 AM to 5:00 PM) or by appointment.",
  },
] as const;

export default function Home() {
  return (
    <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616] overflow-x-hidden scroll-smooth">
      {/* Top Navigation */}
      <header className="sticky top-0 z-40 bg-[#161616] border-b border-white/10">
        <div className="mx-auto flex h-16 max-w-[1060px] items-center justify-between px-5 sm:px-8">
          <a
            href="#top"
            className="text-[22px] font-bold tracking-[-0.04em] leading-none"
            style={DISPLAY_FONT}
          >
            <span className="text-[#E13D2A]">e</span>
            <span className="text-white">tch</span>
          </a>

          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-7 text-[13px] font-medium text-white/80"
          >
            <a href="#platform" className="transition-colors hover:text-white">
              Platform
            </a>
            <a href="#procurement" className="transition-colors hover:text-white">
              ACE Procurement
            </a>
            <a href="#theatre" className="transition-colors hover:text-white">
              THEATRE
            </a>
            <a href="#sales" className="transition-colors hover:text-white">
              Sales
            </a>
            <a href="#nigel" className="transition-colors hover:text-white">
              NIGEL
            </a>
            <a href="#integrations" className="transition-colors hover:text-white">
              BYOPP
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <Link
              href="/login"
              data-testid="button-landing-login"
              className="inline-flex items-center justify-center rounded-full border border-white/80 px-4 sm:px-5 py-1.5 text-[12.5px] sm:text-[13px] font-medium text-white transition-colors hover:bg-white/10"
            >
              Log in
            </Link>
            <Link
              href="/login?mode=trial"
              data-testid="button-landing-trial"
              className="inline-flex items-center justify-center rounded-full bg-[#E13D2A] px-4 sm:px-5 py-1.5 text-[12.5px] sm:text-[13px] font-medium text-white transition-colors hover:bg-[#CA3322]"
            >
              Start your Organization&apos;s Freeish Trial
            </Link>
          </div>
        </div>
      </header>
      <main id="top" className="flex-1">
        {/* Hero */}
        <section className="relative overflow-hidden bg-white py-20 sm:py-28">
          <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="relative z-10 mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="max-w-[800px] rounded-2xl bg-[#F4F3EE] px-7 py-9 sm:px-12 sm:py-12 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C83E2B]">
                SOLUTIONS LIFECYCLE MANAGER
              </p>
              <h1
                data-testid="heading-etch-brand"
                className="mt-2 select-none font-bold leading-[0.94] tracking-[-0.045em] text-[clamp(4.5rem,11vw,7.5rem)]"
                style={DISPLAY_FONT}
              >
                <span className="text-[#E13D2A]">e</span>
                <span className="text-[#161616]">tch.</span>
              </h1>
              <div className="mt-6 h-[3.5px] w-16 bg-[#E13D2A]" />
              <p className="mt-5 text-[21px] sm:text-[26px] font-semibold tracking-[-0.015em] text-[#C83E2B]">
                The first OS for the natural stone industry.
              </p>
              <p className="mt-4 max-w-[580px] text-[14.5px] sm:text-[15.5px] leading-[1.62] text-[#353430]">
                Inventory isn&apos;t just expensive — it&apos;s 4.3 billion years in the making.
                Build export containers with ACE Procurement, automate data entry with Claude,
                protect every slab under NIGEL oversight, showcase AI-crawlable stock in THEATRE,
                and quote or get paid from any phone with BYOPP native checkouts.
              </p>
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link
                  href="/login?mode=trial"
                  className="inline-flex items-center justify-center rounded-full bg-[#E13D2A] px-6 py-2.5 text-[13.5px] font-medium text-white transition-colors hover:bg-[#CA3322]"
                >
                  Start your Organization&apos;s Freeish Trial
                </Link>
                <a
                  href="#platform"
                  className="inline-flex items-center justify-center rounded-full border border-[#161616] px-6 py-2.5 text-[13.5px] font-medium text-[#161616] transition-colors hover:bg-[#161616]/5"
                >
                  Explore the platform
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* Why etch */}
        <section id="platform" className="relative overflow-hidden bg-white py-16 sm:py-24">
          <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="relative z-10 mx-auto max-w-[1060px] px-5 sm:px-8">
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
                    <h3 className="mt-4 text-[15px] font-bold text-[#161616]">
                      {card.title}
                    </h3>
                    <p className="mt-2.5 text-[13px] leading-[1.58] text-[#4A4945]">
                      {card.body}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* ACE Procurement & Multi-Site Lifecycle */}
        <section id="procurement" className="bg-[#161616] py-20 sm:py-24 text-white">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#E13D2A]">
              ACE PROCUREMENT &amp; MULTI-LOCATION SCALE
            </p>
            <h2
              className="mt-3 max-w-[720px] text-[32px] sm:text-[44px] font-bold leading-[1.08] tracking-[-0.03em] text-white"
              style={DISPLAY_FONT}
            >
              Actionable Containers for Export — organized before the ship ever sails.
            </h2>
            <p className="mt-4 max-w-[630px] text-[14.5px] leading-[1.62] text-white/75">
              Plan multi-material export containers ahead of shipment with ACE Procurement, let
              Claude handle supplier invoice and packing-list data entry on arrival, and scale
              naturally with repeatable processes across every warehouse and retail location.
            </p>

            <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-3">
              {LIFECYCLE_PILLARS.map((pillar) => (
                <div
                  key={pillar.code}
                  className="rounded-xl border border-white/20 bg-[#161616] p-6"
                >
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[#E13D2A]">
                    {pillar.kicker}
                  </p>
                  <h3
                    className="mt-1.5 text-[28px] font-bold leading-none tracking-[-0.02em] text-white"
                    style={DISPLAY_FONT}
                  >
                    {pillar.code}
                  </h3>
                  <p className="mt-3 text-[13px] leading-[1.58] text-white/75">
                    {pillar.body}
                  </p>
                </div>
              ))}
            </div>

            <div className="mt-4 rounded-xl bg-[#E23D2A] p-6">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-black/65">
                AUDITABLE QOS · MOVEMENT MEMOS
              </p>
              <h3
                className="mt-1.5 text-[24px] sm:text-[28px] font-bold leading-tight tracking-[-0.02em] text-white"
                style={DISPLAY_FONT}
              >
                Every move, every bay, every slab — permanently recorded.
              </h3>
              <p className="mt-2.5 text-[13.5px] leading-[1.55] text-white/95">
                From pre-export container plans to warehouse slotting, showroom intake, quote
                holds, and paid sales, every transition writes a timestamped Movement Memo.
              </p>
            </div>
          </div>
        </section>

        {/* Granular Inventory & Multi-Location Grid */}
        <section id="warehouse" className="relative overflow-hidden bg-white py-16 sm:py-24">
          <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="relative z-10 mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="rounded-2xl bg-[#F4F3EE] p-7 sm:p-10 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:items-center">
                <div className="lg:col-span-6">
                  <div className="rounded-2xl bg-[#161616] p-6 text-white">
                    <div className="flex items-center justify-between gap-3">
                      <span
                        className="text-[15px] font-bold tracking-[-0.01em] text-white"
                        style={DISPLAY_FONT}
                      >
                        Live Den Grid
                      </span>
                      <span className="rounded-full bg-[#2A2927] px-3 py-1 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-white/75">
                        REAL-TIME MULTI-SITE
                      </span>
                    </div>

                    <div className="mt-5 grid grid-cols-5 gap-2.5">
                      {GRID_CELLS.map((cell) => (
                        <div
                          key={cell.code}
                          className={
                            cell.state === "locked"
                              ? "rounded-lg bg-[#E13D2A] px-2.5 py-2.5 font-mono text-[12px] font-semibold text-white"
                              : cell.state === "available"
                                ? "rounded-lg bg-[#F5F4EF] px-2.5 py-2.5 font-mono text-[12px] font-semibold text-[#161616]"
                                : "rounded-lg bg-[#2A2927] px-2.5 py-2.5 font-mono text-[12px] font-medium text-white/60"
                          }
                        >
                          {cell.code}
                        </div>
                      ))}
                    </div>

                    <div className="mt-4 flex flex-wrap items-center gap-4 text-[11px] text-white/70">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-[2px] bg-[#F5F4EF]" />
                        Available
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-[2px] bg-[#E13D2A]" />
                        Locked to a quote
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-[2px] bg-[#2A2927] ring-1 ring-white/15" />
                        Empty bay
                      </span>
                    </div>
                  </div>
                </div>

                <div className="lg:col-span-6">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C83E2B]">
                    GRANULAR INVENTORY TRACKING
                  </p>
                  <h2
                    className="mt-3 text-[32px] sm:text-[42px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
                    style={DISPLAY_FONT}
                  >See every slab, in every location, in real time.
</h2>
                  <p className="mt-4 text-[14.5px] leading-[1.6] text-[#45443F]">
                    Scale naturally with repeatable processes that empower real-time insights across
                    all of your warehouse and retail locations:
                  </p>
                  <ul className="mt-4 space-y-2.5 text-[13.5px] leading-[1.55] text-[#45443F]">
                    <li className="flex gap-2.5">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#161616]" />
                      <span>
                        Exact per-slab width, height, thickness, sq ft, sq m, net/gross kg, bundle
                        code, block code, and cost basis straight from supplier packing lists
                      </span>
                    </li>
                    <li className="flex gap-2.5">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#161616]" />
                      <span>
                        Automated Claude verification at receiving and showroom intake — zero manual
                        spreadsheet re-entry
                      </span>
                    </li>
                    <li className="flex gap-2.5">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#161616]" />
                      <span>
                        Guided transfers between nonpublic warehouses and public retail showrooms
                      </span>
                    </li>
                    <li className="flex gap-2.5">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#161616]" />
                      <span>
                        Full Movement Memo chain of custody on every slab detail page
                      </span>
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* THEATRE Public Showroom & AEO/GEO */}
        <section id="theatre" className="relative overflow-hidden bg-white py-16 sm:py-24">
          <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="relative z-10 mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="rounded-2xl bg-[#F4F3EE] p-7 sm:p-10 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:items-center">
                <div className="lg:col-span-5">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C83E2B]">
                    THEATRE · PUBLIC SHOWROOM &amp; AEO / GEO
                  </p>
                  <h2
                    className="mt-3 text-[32px] sm:text-[42px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
                    style={DISPLAY_FONT}
                  >
                    Showcase your inventory to the public — and let AI recommend it.
                  </h2>
                  <p className="mt-4 text-[14.5px] leading-[1.62] text-[#45443F]">
                    Publish live, unheld showroom slabs to buyers, designers, and fabricators with{" "}
                    <strong className="font-semibold text-[#161616]">THEATRE</strong>. Unlike our
                    competitors, AI can crawl your THEATRE for stronger AEO and GEO — turning live
                    slab availability into organic discovery while keeping supplier costs and client
                    records strictly private.
                  </p>
                </div>

                <div className="lg:col-span-7">
                  <div className="rounded-2xl border border-[#161616] bg-white p-5 sm:p-6">
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex-1 min-w-[180px] rounded-full border border-[#D4D2CA] px-4 py-2 text-[12px] text-[#7D7B75]">
                        Search species, finish, slab ID...
                      </div>
                      <span className="rounded-full bg-[#E13D2A] px-3.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-white">
                        AI-CRAWLABLE · AEO / GEO
                      </span>
                      <span className="rounded-full bg-[#161616] px-3.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-white">
                        LIVE THEATRE
                      </span>
                    </div>

                    <div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                      {THEATRE_SAMPLES.map((sample) => (
                        <div key={sample.species}>
                          <div
                            className="aspect-[1.28/1] w-full rounded-lg border border-black/5"
                            style={{ background: sample.bg }}
                          />
                          <div className="mt-2.5 text-[12.5px] font-bold text-[#161616]">
                            {sample.species}
                          </div>
                          <div className="text-[11px] text-[#6E6C66]">{sample.meta}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Sales, Mobile Quoting & Financial Reporting */}
        <section id="sales" className="relative overflow-hidden bg-white py-16 sm:py-24">
          <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="relative z-10 mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="rounded-2xl bg-[#F4F3EE] p-7 sm:p-10 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C83E2B]">
                SALES, MOBILE QUOTING &amp; FINANCIAL REPORTING
              </p>
              <h2
                className="mt-3 max-w-[700px] text-[32px] sm:text-[44px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
                style={DISPLAY_FONT}
              >
                Quote from iOS or Android, get paid natively, and know your numbers.
              </h2>

              <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {SALES_CARDS.map((card) => (
                  <div
                    key={card.title}
                    className="rounded-xl border border-[#161616] bg-white p-6 flex flex-col"
                  >
                    <h3 className="text-[15.5px] font-bold text-[#161616]">
                      {card.title}
                    </h3>
                    <p className="mt-3 text-[13px] leading-[1.58] text-[#4A4945]">
                      {card.body}
                    </p>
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
          </div>
        </section>

        {/* NIGEL Oversight & Fraud Prevention */}
        <section id="nigel" className="bg-[#E23D2A] py-20 sm:py-24 text-white">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-center">
              <div className="lg:col-span-5">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-black/65">
                  NIGEL OVERSIGHT &amp; SAFEGUARDS
                </p>
                <h2
                  className="mt-3 text-[34px] sm:text-[44px] font-bold leading-[1.06] tracking-[-0.03em] text-white"
                  style={DISPLAY_FONT}
                >
                  No Immutable Goods Erroneously Lost.
                </h2>
                <p className="mt-5 text-[14.5px] leading-[1.6] text-white/95">
                  Baked-in data integrity and fraud prevention are part of the core operating
                  system — not an afterthought. Every slab move writes an auditable QOS Movement
                  Memo, and deletions or paid-sale voids require both Finance Admin and Owner
                  approval.
                </p>
              </div>

              <div className="lg:col-span-7">
                <div className="rounded-2xl bg-white p-6 sm:p-8 text-[#161616]">
                  <h3 className="text-[15.5px] font-bold text-[#161616]">
                    How NIGEL protects your inventory &amp; revenue
                  </h3>
                  <dl className="mt-4 divide-y divide-[#EBEAE4]">
                    {NIGEL_SAFEGUARDS.map((item) => (
                      <div
                        key={item.label}
                        className="grid grid-cols-1 gap-1 py-3.5 sm:grid-cols-12 sm:gap-4"
                      >
                        <dt className="text-[13px] font-bold text-[#161616] sm:col-span-4">
                          {item.label}
                        </dt>
                        <dd className="text-[13px] leading-[1.5] text-[#4A4945] sm:col-span-8">
                          {item.detail}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* BYOPP & Integrations */}
        <section id="integrations" className="relative overflow-hidden bg-white py-16 sm:py-24">
          <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="relative z-10 mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="rounded-2xl bg-[#F4F3EE] p-7 sm:p-10 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C83E2B]">
                BYOPP &amp; INTEGRATIONS
              </p>
              <h2
                className="mt-3 max-w-[700px] text-[32px] sm:text-[44px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
                style={DISPLAY_FONT}
              >
                Bring your own payment processor. Unlock native checkouts.
              </h2>
              <p className="mt-4 max-w-[620px] text-[14.5px] leading-[1.6] text-[#45443F]">
                With <strong className="font-semibold text-[#161616]">BYOPP</strong>, companies
                continue using their partnered payment processor while adding a native checkout
                channel powered by etch. Credentials are encrypted at rest with AES-256-GCM, and
                cash, check, or wire work with no credentials at all.
              </p>

              <div className="mt-9 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {LIVE_INTEGRATIONS.map((item) => (
                  <div
                    key={item.name}
                    className="rounded-xl border border-[#161616] bg-white p-5 sm:p-6"
                  >
                    <span className="inline-block rounded-full bg-[#161616] px-2.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.12em] text-white">
                      LIVE
                    </span>
                    <h3 className="mt-3.5 text-[15.5px] font-bold text-[#161616]">
                      {item.name}
                    </h3>
                    <p className="mt-2 text-[13px] leading-[1.55] text-[#4A4945]">
                      {item.body}
                    </p>
                  </div>
                ))}
              </div>

              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                {COMING_SOON_INTEGRATIONS.map((item) => (
                  <div
                    key={item.name}
                    className="rounded-xl border border-dashed border-[#161616] bg-white/75 p-5 sm:p-6"
                  >
                    <span className="inline-block rounded-full bg-[#E3DFD6] px-2.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.12em] text-[#5C5A54]">
                      COMING SOON
                    </span>
                    <h3 className="mt-3.5 text-[15.5px] font-bold text-[#161616]">
                      {item.name}
                    </h3>
                    <p className="mt-2 text-[13px] leading-[1.55] text-[#4A4945]">
                      {item.body}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="bg-white py-16 sm:py-20 border-t border-black/5">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="rounded-2xl bg-[#F4F3EE] p-7 sm:p-10 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C83E2B]">
                FREQUENTLY ASKED QUESTIONS
              </p>
              <h2
                className="mt-3 max-w-[680px] text-[28px] sm:text-[38px] font-bold leading-[1.1] tracking-[-0.03em] text-[#161616]"
                style={DISPLAY_FONT}
              >
                Common questions about slab holds, finishes, and showroom inventory.
              </h2>
              <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-3">
                {LANDING_FAQS.map((item) => (
                  <div
                    key={item.question}
                    className="rounded-xl border border-[#161616] bg-white p-5 sm:p-6"
                  >
                    <h3 className="text-[15px] font-bold leading-snug text-[#161616]">
                      {item.question}
                    </h3>
                    <p className="mt-2.5 text-[13px] leading-[1.58] text-[#4A4945]">
                      {item.answer}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="relative overflow-hidden bg-[#161616] py-24 sm:py-28 text-center text-white">
          <FooterCtaPattern />
          <div className="relative z-10 mx-auto max-w-[1060px] px-5 sm:px-8">
            <h2
              className="text-[38px] sm:text-[54px] font-bold leading-[1.06] tracking-[-0.03em] text-white"
              style={DISPLAY_FONT}
            >
              Run your yard on <span className="text-[#E13D2A]">e</span>tch.
            </h2>
            <p className="mx-auto mt-4 max-w-[520px] text-[14.5px] sm:text-[15.5px] leading-[1.6] text-white/75">
              Inventory isn&apos;t just expensive — it&apos;s 4.3 billion years in the making.
              Give every container, bundle, and slab one auditable operating system.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/login?mode=trial"
                className="inline-flex items-center justify-center rounded-full bg-[#E13D2A] px-6 py-2.5 text-[13.5px] font-medium text-white transition-colors hover:bg-[#CA3322]"
              >
                Start your Organization&apos;s Freeish Trial
              </Link>
              <Link
                href="/login"
                className="inline-flex items-center justify-center rounded-full border border-white/80 px-6 py-2.5 text-[13.5px] font-medium text-white transition-colors hover:bg-white/10"
              >
                Log in
              </Link>
            </div>
          </div>
        </section>
      </main>
      {/* Footer */}
      <footer className="bg-[#0E0E0E] border-t border-white/10 py-6 text-white">
        <div className="mx-auto flex max-w-[1060px] flex-col items-center justify-between gap-3 px-5 sm:flex-row sm:px-8 text-[12px] text-white/55">
          <a
            href="#top"
            className="text-[16px] font-bold tracking-[-0.04em] leading-none"
            style={DISPLAY_FONT}
          >
            <span className="text-[#E13D2A]">e</span>
            <span className="text-white">tch</span>
          </a>
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-[11px]">
            <a
              href="/llms.txt"
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-white"
            >
              llms.txt
            </a>
            <a
              href="/sitemap.xml"
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-white"
            >
              sitemap.xml
            </a>
            <a
              href="/robots.txt"
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-white"
            >
              robots.txt
            </a>
            <a href="#faq" className="transition-colors hover:text-white">
              FAQ
            </a>
            <Link href="/own-your-data" className="transition-colors hover:text-white">
              Own Your Data
            </Link>
          </div>
          <p>© 2026 etch · Solutions Lifecycle Manager</p>
        </div>
      </footer>
    </div>
  );
}
