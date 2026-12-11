import { useMemo } from "react";
import { Link } from "wouter";
import { ArrowRight, ExternalLink, LogIn, LogOut, ShieldCheck } from "lucide-react";
import { useAuth } from "@workspace/replit-auth-web";
import { Button } from "@/components/ui/button";
import { EtchPattern } from "@/components/etch-pattern";

export default function Login() {
  const auth = useAuth();
  const isTrial = useMemo(() => {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("mode") === "trial";
  }, []);
  const isEmbeddedIframe = useMemo(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  }, []);

  const handleSignIn = () => {
    if (isEmbeddedIframe) {
      window.open(window.location.href, "_blank", "noopener,noreferrer");
      return;
    }
    auth.login("/inventory");
  };

  return (
    <div className="min-h-[100dvh] flex flex-col bg-white text-[#181818] overflow-x-hidden">
      <header className="sticky top-0 z-30 h-16 bg-[#141414] px-5 sm:px-8 flex items-center justify-between gap-3">
        <Link
          href="/"
          className="text-2xl font-bold tracking-[-0.04em] text-white"
          style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
        >
          <span className="text-[#DF3E2E]">e</span>tch
        </Link>
        <Link
          href="/"
          className="inline-flex items-center justify-center rounded-full border border-white/75 px-4 py-1.5 text-sm font-medium text-white transition-colors hover:bg-white/10"
        >
          Back to home
        </Link>
      </header>

      <main className="relative flex-1 flex items-center justify-center px-5 py-12">
        <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full opacity-80" />

        <div className="relative z-10 w-full max-w-md rounded-2xl border border-black/10 bg-[#F4F3EE] p-8 shadow-sm">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#C83E2B]">
            SOLUTIONS LIFECYCLE MANAGER
          </p>
          <div
            className="mt-1 text-5xl font-bold leading-none tracking-[-0.04em]"
            style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
          >
            <span className="text-[#DF3E2E]">e</span>
            <span className="text-[#191919]">tch</span>
          </div>
          <div className="mt-4 h-[3px] w-10 bg-[#DF3E2E]" />

          <h1 className="mt-6 text-xl font-semibold text-[#181818]">
            {isTrial ? "Start your organization's freeish trial" : "Log in to etch"}
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-[#525252]">
            {isTrial
              ? "Sign in to set up your organization workspace for natural stone inventory, warehouse tracking, and quotes."
              : "Sign in to access your workspace, private supplier invoices, and packing lists."}
          </p>

          {auth.isLoading ? (
            <div className="mt-6 rounded-xl border border-black/10 bg-white/80 p-4 text-sm text-[#525252]">
              Checking session…
            </div>
          ) : auth.isAuthenticated && auth.user ? (
            <div className="mt-6 space-y-4">
              <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 p-4 text-sm text-emerald-950">
                <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-700" />
                <div className="min-w-0">
                  <div className="font-semibold truncate">
                    Signed in as {[auth.user.firstName, auth.user.lastName].filter(Boolean).join(" ") || auth.user.email || "Replit user"}
                  </div>
                  {auth.user.email && (
                    <div className="text-xs text-emerald-800 truncate">{auth.user.email}</div>
                  )}
                </div>
              </div>

              <Link
                href="/inventory"
                data-testid="button-open-workspace"
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#DF3E2E] px-6 text-sm font-medium text-white transition-colors hover:bg-[#C93425]"
              >
                Open etch Workspace
                <ArrowRight className="h-4 w-4" />
              </Link>

              <Button
                type="button"
                variant="outline"
                onClick={() => auth.logout()}
                className="h-10 w-full rounded-full border-black/20 bg-white text-[#181818] hover:bg-black/5"
              >
                <LogOut className="h-4 w-4" />
                Sign out
              </Button>
            </div>
          ) : (
            <div className="mt-6 space-y-3">
              {isEmbeddedIframe && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-950">
                  Sign-in requires a full browser tab. Clicking the button below opens this login page in a new tab so Replit Auth can complete normally.
                </div>
              )}

              <Button
                type="button"
                data-testid="button-login-replit"
                onClick={handleSignIn}
                className="h-11 w-full rounded-full border-0 bg-[#DF3E2E] text-sm font-medium text-white hover:bg-[#C93425]"
              >
                {isEmbeddedIframe ? <ExternalLink className="h-4 w-4" /> : <LogIn className="h-4 w-4" />}
                {isEmbeddedIframe
                  ? "Open Login in New Tab"
                  : isTrial
                    ? "Continue with Replit to Start Trial"
                    : "Continue with Replit"}
              </Button>

              <Link
                href="/inventory"
                data-testid="link-enter-workspace"
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full border border-black/20 bg-white px-5 text-sm font-medium text-[#181818] transition-colors hover:bg-black/5"
              >
                Browse Workspace
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
