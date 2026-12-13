import { useEffect } from "react";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };

export default function WipPage({ title }: { title: string }) {
  useEffect(() => {
    document.title = `${title} — etch.`;
  }, [title]);

  return (
    <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616] overflow-x-hidden">
      <LandingHeader />
      <main className="flex-1 flex flex-col">
        <section className="relative flex-1 overflow-hidden bg-white py-20 sm:py-28">
          <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="relative z-10 mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="max-w-[800px] rounded-2xl bg-[#F4F3EE] px-7 py-9 sm:px-12 sm:py-12 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <h1
                className="font-bold leading-[0.94] tracking-[-0.045em] text-[#161616] text-[clamp(3.5rem,9vw,6rem)]"
                style={DISPLAY_FONT}
              >
                WIP
              </h1>
            </div>
          </div>
        </section>
      </main>
      <LandingFooter />
    </div>
  );
}
