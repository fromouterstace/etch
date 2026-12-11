import { Link } from "wouter";
import { ArrowRight, LogIn, LogOut, ShieldCheck } from "lucide-react";
import { useAuth } from "@workspace/replit-auth-web";
import { EtchPattern } from "@/components/etch-pattern";

export type EtchLandingMode = "home" | "login" | "trial";

export function EtchLandingSurface({ mode = "home" }: { mode?: EtchLandingMode }) {
  const auth = useAuth();
  const isAuthPage = mode === "login" || mode === "trial";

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
            <button
              type="button"
              onClick={triggerReplitAuth}
              data-testid="button-landing-trial"
              className="inline-flex items-center justify-center rounded-full bg-[#DF3E2E] px-5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-[#C93425]"
            >
              Start your Organization&apos;s Freeish Trial
            </button>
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
              href="/login?mode=trial"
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
                  style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
                >
                  <span className="text-[#DF3E2E]">e</span>
                  <span className="text-[#191919]">tch</span>
                </h1>
                <div className="mt-6 h-[3.5px] w-14 bg-[#DF3E2E]" />
              </div>

              {isAuthPage && (
                <div className="flex flex-col items-start lg:items-end gap-2.5 lg:pb-1">
                  {auth.isLoading ? (
                    <span className="text-sm text-[#525252]">Checking Replit session…</span>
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
                    <button
                      type="button"
                      data-testid="button-login-replit"
                      onClick={triggerReplitAuth}
                      className="inline-flex items-center gap-2 rounded-full bg-[#DF3E2E] px-7 py-3 text-sm font-medium text-white transition-colors hover:bg-[#C93425]"
                    >
                      <LogIn className="h-4 w-4" />
                      {mode === "trial"
                        ? "Continue with Replit — Start Freeish Trial"
                        : "Continue with Replit"}
                    </button>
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

export default function Home() {
  return <EtchLandingSurface mode="home" />;
}
