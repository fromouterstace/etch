import { Link } from "wouter";
import { EtchPattern } from "@/components/etch-pattern";

export default function Home() {
  return (
    <div className="min-h-[100dvh] flex flex-col bg-white text-[#181818] overflow-x-hidden">
      <header className="sticky top-0 z-30 h-16 bg-[#141414] px-5 sm:px-8 flex items-center justify-end gap-3">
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
      </header>

      <main className="relative flex-1 flex items-center">
        <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />

        <div className="relative z-10 w-full max-w-[1220px] mx-auto px-5 sm:px-10 py-14 sm:py-20">
          <div className="rounded-2xl bg-[#F4F3EE] px-7 sm:px-12 pt-7 sm:pt-9 pb-8 sm:pb-10 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <p className="text-xs sm:text-sm font-semibold uppercase tracking-[0.18em] text-[#C83E2B]">
              SOLUTIONS LIFECYCLE MANAGER
            </p>
            <h1
              data-testid="heading-etch-brand"
              className="mt-2 select-none font-bold leading-[0.94] tracking-[-0.04em] text-[clamp(4.25rem,11vw,7.75rem)]"
              style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
            >
              <span className="text-[#DF3E2E]">e</span>
              <span className="text-[#191919]">tch</span>
            </h1>
            <div className="mt-7 h-[3.5px] w-14 bg-[#DF3E2E]" />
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
