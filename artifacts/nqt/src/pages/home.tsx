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

function HeroPattern() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 1440 740"
      preserveAspectRatio="xMidYMid slice"
      className="pointer-events-none absolute inset-0 h-full w-full"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect width="1440" height="740" fill="#FBFAF6" />
      <g
        stroke="#161616"
        strokeWidth="15"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {/* Top band */}
        <path d="M 98 62 C 138 28, 206 28, 248 60" />
        <path d="M 366 14 C 384 54, 386 84, 382 114" />
        <path d="M 616 74 L 780 18" />
        <path d="M 884 10 C 864 58, 868 100, 892 134" />
        <path d="M 1038 44 C 1094 34, 1138 62, 1160 112" />
        <path d="M 1278 46 L 1430 90" />

        {/* Left edge */}
        <path d="M 46 276 C 84 236, 134 228, 178 262" />
        <path d="M 64 334 L 100 508" />
        <path d="M 24 612 C 62 564, 102 558, 128 622" />

        {/* Right edge */}
        <path d="M 1260 198 C 1344 172, 1384 268, 1348 318 C 1336 334, 1318 338, 1304 336" />
        <path d="M 1456 218 L 1368 312" />
        <path d="M 1452 280 L 1288 442" />
        <path d="M 1188 358 C 1228 380, 1226 446, 1188 468" />
        <path d="M 1364 416 L 1458 476" />

        {/* Bottom band */}
        <path d="M 278 688 L 368 594" />
        <path d="M 818 692 L 938 644" />
        <path d="M 1228 666 C 1278 614, 1346 616, 1396 664" />
      </g>

      {/* Signature vermilion wave on the right */}
      <path
        d="M 1184 504 C 1252 504, 1296 492, 1326 456 C 1358 418, 1392 362, 1446 376"
        stroke="#E13D2A"
        strokeWidth="15"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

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
    title: "One source of truth",
    body: "Every container, order, bundle and slab carries a deterministic ID — Birthstone material codes and Quarter-Birthstone-Record (QBR) IDs — with an immutable Movement Memo trail.",
  },
  {
    num: "02",
    title: "Zero double-selling",
    body: "The moment a rep attaches a slab to a draft quote, it's locked and pulled from showroom availability — and restored automatically if removed or cancelled.",
  },
  {
    num: "03",
    title: "Faster receiving",
    body: "AI reads supplier invoices and packing lists, checks counts and identities, and verifies bundles arriving at the showroom against the original paperwork.",
  },
  {
    num: "04",
    title: "Safeguards built in",
    body: "Inventory is never hard-deleted. Deletions and paid-sale voids need two keys — Finance Admin and Owner — and every move is logged.",
  },
] as const;

const FACILITIES = [
  {
    kicker: "FACILITY 0",
    code: "OTW",
    body: "On the water. Virtual transit milestones 0.0.0–0.0.6, from open order to arrival.",
  },
  {
    kicker: "FACILITY 1",
    code: "HOU",
    body: "Warehouse intake, delta and hold, 10 storage zones (1.1.0–1.10.9) and outbound transfer Dens.",
  },
  {
    kicker: "FACILITY 2",
    code: "TCF",
    body: "Showroom intake, 10 showroom zones, and sales Dens for each quote, invoice and payment.",
  },
] as const;

const PROCUREMENT_CARDS = [
  {
    title: "Pre-invoice container planning",
    body: "Draft multi-material container plans priced from your supplier's Birthstone rates. Approval writes an audit memo — but never creates live stock. Only a verified supplier invoice does.",
  },
  {
    title: "Birthstone catalog",
    body: "12-character material codes combining Supplier, Stone Class, Species and Finish, each with a default price per square foot.",
  },
  {
    title: "Verified packing lists",
    body: "Every slab and bundle is matched and counted using a 30-minute signed verification token before the order moves into hold.",
  },
  {
    title: "Supplier ledgers",
    body: "Contacts, sites, Birthstones, containers, invoices, packing lists and slabs for each supplier — in one place.",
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

const SHOWROOM_SAMPLES = [
  {
    species: "[Species name]",
    meta: "Polished · Den 2.3.1",
    bg: "linear-gradient(135deg, #DEDCD5 0%, #ECEBE6 46%, #F6F5F1 52%, #E2E0D8 100%)",
  },
  {
    species: "[Species name]",
    meta: "Honed · Den 2.5.4",
    bg: "linear-gradient(135deg, #3A3835 0%, #524F4A 46%, #45423E 52%, #292725 100%)",
  },
  {
    species: "[Species name]",
    meta: "Leathered · Den 2.8.0",
    bg: "linear-gradient(135deg, #F0EDE5 0%, #F4F1EA 46%, #D7CBB9 52%, #C4B59E 100%)",
  },
] as const;

const SALES_CARDS = [
  {
    title: "Quote Builder",
    body: "Link or create a client, attach available showroom slabs (held instantly), apply dollar or percent discounts, and show both card and cash totals with your tax and processing fee.",
    bullets: [
      "Itemized HTML quote sent via Gmail",
      "Hosted payment link when a processor is connected",
    ],
  },
  {
    title: "Sales Invoicing",
    body: "Turn an open quote into a finalized invoice with canonical numbering. Add or remove slabs before finalizing, then email it with a pay button.",
    bullets: [
      "Printable client packing list",
      "Clear stages: send, finalize, in payment, paid, closed",
    ],
  },
  {
    title: "Rep dashboards",
    body: "Each rep sees quoted, invoiced and closed revenue, open pipeline, won/lost and win rate for the month — against a goal their Sales Leader or Director sets.",
    bullets: [
      "Filterable open and closed quote history",
      "Client directory with linked quotes",
    ],
  },
  {
    title: "Payment analytics",
    body: "Invoices, success rate, average payment, in-flight and cancelled counts, average invoice age and month-to-date totals — by month, year or all time.",
    bullets: [
      "CSV export",
      "Invoice count and revenue goals",
    ],
  },
] as const;

const WORKSPACE_ROLES = [
  {
    team: "Sales",
    detail: "Representative, Leader and Director — quotes, invoices, KPIs and monthly goals",
  },
  {
    team: "Warehouse",
    detail: "Lead — receiving, slotting and transfers between Houston and the showroom",
  },
  {
    team: "Operations",
    detail: "Manager — container orders and receiving oversight",
  },
  {
    team: "Finance",
    detail: "Admin — holds the Finance Admin deletion and void key",
  },
  {
    team: "Executive",
    detail: "Owner — holds the Owner deletion and void key",
  },
] as const;

const LIVE_INTEGRATIONS = [
  {
    name: "Anthropic Claude",
    body: "Invoice and packing-list parsing, slab mapping, bundle verification.",
  },
  {
    name: "Square",
    body: "Connection test, hosted payment links and one-click OAuth connect.",
  },
  {
    name: "Stripe & Connect",
    body: "Connection test and hosted Stripe Checkout links.",
  },
  {
    name: "Gmail",
    body: "Itemized HTML quotes and invoices with embedded pay buttons.",
  },
] as const;

const COMING_SOON_INTEGRATIONS = [
  {
    name: "QuickBooks Payments & Authorize.Net",
    body: "Credentials can be stored today; live payment links are on the roadmap.",
  },
  {
    name: "Automatic payment sync",
    body: "Webhooks that mark invoices paid the moment a buyer pays.",
  },
] as const;

export default function Home() {
  return (
    <div className="min-h-[100dvh] flex flex-col bg-[#F5F4EF] text-[#161616] overflow-x-hidden scroll-smooth">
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
            <a href="#warehouse" className="transition-colors hover:text-white">
              Warehouse
            </a>
            <a href="#sales" className="transition-colors hover:text-white">
              Sales
            </a>
            <a href="#governance" className="transition-colors hover:text-white">
              Governance
            </a>
            <a href="#integrations" className="transition-colors hover:text-white">
              Integrations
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
              Start your org&apos;s free trial
            </Link>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero */}
        <section className="relative overflow-hidden bg-[#FBFAF6] py-16 sm:py-24">
          <HeroPattern />
          <div className="relative z-10 mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="max-w-[780px] rounded-2xl bg-[#F5F4EF] px-7 py-9 sm:px-12 sm:py-12">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C83E2B]">
                SOLUTIONS LIFECYCLE MANAGER
              </p>
              <h1
                data-testid="heading-etch-brand"
                className="mt-2 select-none font-bold leading-[0.94] tracking-[-0.045em] text-[clamp(4.5rem,11vw,7.5rem)]"
                style={DISPLAY_FONT}
              >
                <span className="text-[#E13D2A]">e</span>
                <span className="text-[#161616]">tch</span>
              </h1>
              <div className="mt-6 h-[3.5px] w-16 bg-[#E13D2A]" />
              <p className="mt-5 text-[21px] sm:text-[26px] font-semibold tracking-[-0.015em] text-[#C83E2B]">
                The first OS for the natural stone industry.
              </p>
              <p className="mt-4 max-w-[530px] text-[14.5px] sm:text-[15px] leading-[1.6] text-[#353430]">
                One chain of custody from quarry to paid sale. Plan containers, read supplier
                paperwork with AI, track every slab through a 23-stage Den lifecycle, quote
                without double-selling, and get paid — in one system.
              </p>
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link
                  href="/login?mode=trial"
                  className="inline-flex items-center justify-center rounded-full bg-[#E13D2A] px-6 py-2.5 text-[13.5px] font-medium text-white transition-colors hover:bg-[#CA3322]"
                >
                  Start your org&apos;s free trial
                </Link>
                <a
                  href="#quarry-to-paid"
                  className="inline-flex items-center justify-center rounded-full border border-[#161616] px-6 py-2.5 text-[13.5px] font-medium text-[#161616] transition-colors hover:bg-[#161616]/5"
                >
                  See how it works
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* Why etch */}
        <section id="platform" className="bg-[#F5F4EF] py-20 sm:py-24">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C83E2B]">
              WHY ETCH
            </p>
            <h2
              className="mt-3 max-w-[680px] text-[32px] sm:text-[44px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
              style={DISPLAY_FONT}
            >
              Stop losing margin between spreadsheets, PDFs, yard tags and quoting tools.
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
        </section>

        {/* Quarry to paid */}
        <section id="quarry-to-paid" className="bg-[#161616] py-20 sm:py-24 text-white">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#E13D2A]">
              QUARRY TO PAID
            </p>
            <h2
              className="mt-3 max-w-[660px] text-[32px] sm:text-[44px] font-bold leading-[1.08] tracking-[-0.03em] text-white"
              style={DISPLAY_FONT}
            >
              Four facilities. 23 stages. Every slab accounted for.
            </h2>
            <p className="mt-4 max-w-[590px] text-[14.5px] leading-[1.6] text-white/75">
              etch maps your whole operation into Dens — numbered locations that a slab moves
              through, from virtual transit to closed sale. Every move writes a Movement Memo.
            </p>

            <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-3">
              {FACILITIES.map((facility) => (
                <div
                  key={facility.code}
                  className="rounded-xl border border-white/20 bg-[#161616] p-6"
                >
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[#E13D2A]">
                    {facility.kicker}
                  </p>
                  <h3
                    className="mt-1.5 text-[28px] font-bold leading-none tracking-[-0.02em] text-white"
                    style={DISPLAY_FONT}
                  >
                    {facility.code}
                  </h3>
                  <p className="mt-3 text-[13px] leading-[1.55] text-white/70">
                    {facility.body}
                  </p>
                </div>
              ))}
            </div>

            <div className="mt-4 rounded-xl bg-[#E23D2A] p-6">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-black/65">
                FACILITY 3
              </p>
              <h3
                className="mt-1.5 text-[28px] font-bold leading-none tracking-[-0.02em] text-white"
                style={DISPLAY_FONT}
              >
                SOLD
              </h3>
              <p className="mt-2.5 text-[13.5px] leading-[1.55] text-white/95">
                Sold (3.0.0) and Closed/Final (3.0.1). The end of the chain, with the full history attached.
              </p>
            </div>
          </div>
        </section>

        {/* Procurement & intake */}
        <section className="bg-[#F5F4EF] py-20 sm:py-24">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start">
              <div className="lg:col-span-5">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C83E2B]">
                  PROCUREMENT &amp; INTAKE
                </p>
                <h2
                  className="mt-3 text-[32px] sm:text-[42px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
                  style={DISPLAY_FONT}
                >
                  Let AI read the paperwork.
                </h2>
                <p className="mt-4 text-[14.5px] leading-[1.62] text-[#45443F]">
                  Upload a supplier commercial invoice or packing list as a PDF, image or pasted
                  text. Claude extracts the metadata and material lines, maps every bundle and
                  slab, and commits them into the lifecycle — with the original document stored
                  privately and linked from every ledger.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-7">
                {PROCUREMENT_CARDS.map((card) => (
                  <div
                    key={card.title}
                    className="rounded-xl border border-[#161616] bg-white p-5 sm:p-6"
                  >
                    <h3 className="text-[15px] font-bold leading-snug text-[#161616]">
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

        {/* Warehouse & Den system */}
        <section id="warehouse" className="bg-[#F5F4EF] py-16 sm:py-24">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:items-center">
              <div className="lg:col-span-6">
                <div className="rounded-2xl bg-[#161616] p-6 text-white">
                  <div className="flex items-center justify-between gap-3">
                    <span
                      className="text-[15px] font-bold tracking-[-0.01em] text-white"
                      style={DISPLAY_FONT}
                    >
                      Interactive Grid
                    </span>
                    <span className="rounded-full bg-[#2A2927] px-3 py-1 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-white/75">
                      REFRESHES EVERY 20S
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
                      Empty
                    </span>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-6">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C83E2B]">
                  WAREHOUSE &amp; DEN SYSTEM
                </p>
                <h2
                  className="mt-3 text-[32px] sm:text-[42px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
                  style={DISPLAY_FONT}
                >
                  See every slab, in every zone, right now.
                </h2>
                <p className="mt-4 text-[14.5px] leading-[1.6] text-[#45443F]">
                  A live operations hub with KPIs, a filterable interactive grid, and a QBR
                  dashboard. Guided drawers walk your team through each gate:
                </p>
                <ul className="mt-4 space-y-2.5 text-[13.5px] leading-[1.55] text-[#45443F]">
                  <li className="flex gap-2.5">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#161616]" />
                    <span>Invoice review before unpacking, packing-list gate before hold</span>
                  </li>
                  <li className="flex gap-2.5">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#161616]" />
                    <span>Bundle moves between Houston storage, transfer and the showroom</span>
                  </li>
                  <li className="flex gap-2.5">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#161616]" />
                    <span>
                      AI Bundle Confirmation at the showroom, with per-slab cost beside editable
                      quote prices
                    </span>
                  </li>
                  <li className="flex gap-2.5">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#161616]" />
                    <span>
                      Slab detail pages with stage advance, manager-approved rollback and full
                      history
                    </span>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* Public showroom catalog */}
        <section className="bg-[#F5F4EF] py-16 sm:py-24">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:items-center">
              <div className="lg:col-span-5">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C83E2B]">
                  PUBLIC SHOWROOM CATALOG
                </p>
                <h2
                  className="mt-3 text-[32px] sm:text-[42px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
                  style={DISPLAY_FONT}
                >
                  Put live inventory on your website.
                </h2>
                <p className="mt-4 text-[14.5px] leading-[1.62] text-[#45443F]">
                  A public storefront shows only slabs that are truly on your showroom floor and
                  unheld. Buyers search by species, material, finish, slab ID or Den. Supplier
                  costs and customer details are never exposed — and one copyable embed snippet
                  drops it onto your marketing site.
                </p>
              </div>

              <div className="lg:col-span-7">
                <div className="rounded-2xl border border-[#161616] bg-white p-5 sm:p-6">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="flex-1 min-w-[180px] rounded-full border border-[#D4D2CA] px-4 py-2 text-[12px] text-[#7D7B75]">
                      Search species, finish, slab ID...
                    </div>
                    <span className="rounded-full bg-[#161616] px-3.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-white">
                      QUARTZITE
                    </span>
                    <span className="rounded-full bg-[#F1F0EA] px-3.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#161616]">
                      POLISHED
                    </span>
                  </div>

                  <div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                    {SHOWROOM_SAMPLES.map((sample) => (
                      <div key={sample.meta}>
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
        </section>

        {/* Sales */}
        <section id="sales" className="bg-[#F5F4EF] py-20 sm:py-24">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C83E2B]">
              SALES
            </p>
            <h2
              className="mt-3 max-w-[660px] text-[32px] sm:text-[44px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
              style={DISPLAY_FONT}
            >
              Quote it, lock it, invoice it, get paid.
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
        </section>

        {/* Governance */}
        <section id="governance" className="bg-[#E23D2A] py-20 sm:py-24 text-white">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-center">
              <div className="lg:col-span-5">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-black/65">
                  GOVERNANCE
                </p>
                <h2
                  className="mt-3 text-[34px] sm:text-[44px] font-bold leading-[1.06] tracking-[-0.03em] text-white"
                  style={DISPLAY_FONT}
                >
                  Two keys to delete. Nothing disappears quietly.
                </h2>
                <p className="mt-5 text-[14.5px] leading-[1.6] text-white/95">
                  Soft-deletes of containers, bundles, slabs and quotes — and voids of paid
                  sales — wait in a queue until both a Finance Admin and the Owner approve.
                  Every transition lands in an immutable audit log.
                </p>
              </div>

              <div className="lg:col-span-7">
                <div className="rounded-2xl bg-white p-6 sm:p-8 text-[#161616]">
                  <h3 className="text-[15.5px] font-bold text-[#161616]">
                    Seven roles, one workspace
                  </h3>
                  <dl className="mt-4 divide-y divide-[#EBEAE4]">
                    {WORKSPACE_ROLES.map((item) => (
                      <div
                        key={item.team}
                        className="grid grid-cols-1 gap-1 py-3.5 sm:grid-cols-12 sm:gap-4"
                      >
                        <dt className="text-[13px] font-bold text-[#161616] sm:col-span-3">
                          {item.team}
                        </dt>
                        <dd className="text-[13px] leading-[1.5] text-[#4A4945] sm:col-span-9">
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

        {/* Integrations & Under the hood */}
        <section id="integrations" className="bg-[#F5F4EF] py-20 sm:py-24">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C83E2B]">
              INTEGRATIONS
            </p>
            <h2
              className="mt-3 max-w-[660px] text-[32px] sm:text-[44px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
              style={DISPLAY_FONT}
            >
              Bring your own processor. Keep your tools.
            </h2>
            <p className="mt-4 max-w-[560px] text-[14.5px] leading-[1.6] text-[#45443F]">
              Processor credentials are encrypted at rest with AES-256-GCM. Prefer offline?
              Cash, check and wire work with no credentials at all.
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
                  className="rounded-xl border border-dashed border-[#161616] bg-transparent p-5 sm:p-6"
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

            {/* Under the hood */}
            <div className="mt-14 rounded-2xl border border-[#161616] bg-white p-7 sm:p-9">
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-center">
                <div className="lg:col-span-5">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C83E2B]">
                    UNDER THE HOOD
                  </p>
                  <h3
                    className="mt-2 text-[22px] sm:text-[26px] font-bold leading-[1.2] tracking-[-0.02em] text-[#161616]"
                    style={DISPLAY_FONT}
                  >
                    Typed end to end, tested where it counts.
                  </h3>
                </div>
                <p className="text-[13.5px] leading-[1.65] text-[#4A4945] lg:col-span-7">
                  TypeScript monorepo with an Express API, PostgreSQL and Drizzle, and an
                  OpenAPI 3.1 contract that generates validators and React Query hooks. 11
                  backend test suites cover packing-list validation, bundle confirmation,
                  quoting, invoicing, payment providers, the public catalog and API contracts —
                  plus a live end-to-end smoke test.
                </p>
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
            <p className="mx-auto mt-4 max-w-[460px] text-[14.5px] sm:text-[15.5px] leading-[1.6] text-white/75">
              From the container on the water to the slab on the truck — one system, one
              record, one source of truth.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/login?mode=trial"
                className="inline-flex items-center justify-center rounded-full bg-[#E13D2A] px-6 py-2.5 text-[13.5px] font-medium text-white transition-colors hover:bg-[#CA3322]"
              >
                Start your org&apos;s free trial
              </Link>
              <Link
                href="/login?mode=trial"
                className="inline-flex items-center justify-center rounded-full border border-white/80 px-6 py-2.5 text-[13.5px] font-medium text-white transition-colors hover:bg-white/10"
              >
                Book a demo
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
          <p>The first OS for the natural stone industry.</p>
          <p>© 2026 etch · [YOUR CONTACT EMAIL]</p>
        </div>
      </footer>
    </div>
  );
}
