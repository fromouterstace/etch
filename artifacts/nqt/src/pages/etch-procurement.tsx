import { useEffect } from "react";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };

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

export default function EtchProcurementPage() {
  useEffect(() => {
    document.title = "etch. Procurement — etch.";
  }, []);

  return (
    <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616] overflow-x-hidden">
      <LandingHeader />
      <main className="flex-1 flex flex-col">
        <section className="relative overflow-hidden bg-white py-20 sm:py-28">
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

        <section id="procurement" className="flex-1 bg-[#161616] py-20 sm:py-24 text-white">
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
              Stay organized and plan multi-material export containers ahead of shipment with ACE
              Procurement, let Claude handle supplier invoice, packing-list, and customs data entry
              on arrival, and scale naturally with repeatable processes across every warehouse and
              retail location.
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
                  <p className="mt-3 text-[13px] leading-[1.58] text-white/75">{pillar.body}</p>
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
      </main>
      <LandingFooter />
    </div>
  );
}
