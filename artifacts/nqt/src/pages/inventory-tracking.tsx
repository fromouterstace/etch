import { useEffect } from "react";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };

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

export default function InventoryTrackingPage() {
  useEffect(() => {
    document.title = "End-To-End Inventory Tracking — etch.";
  }, []);

  return (
    <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616] overflow-x-hidden">
      <LandingHeader />
      <main className="flex-1 flex flex-col">
        <section className="relative flex-1 overflow-hidden bg-white py-20 sm:py-28">
          <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="relative z-10 mx-auto max-w-[1060px] space-y-8 px-5 sm:px-8">
            <div className="max-w-[800px] rounded-2xl bg-[#F4F3EE] px-7 py-9 sm:px-12 sm:py-12 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <h1
                className="font-bold leading-[0.94] tracking-[-0.045em] text-[#161616] text-[clamp(3.5rem,9vw,6rem)]"
                style={DISPLAY_FONT}
              >
                WIP
              </h1>
            </div>

            <div className="rounded-2xl bg-[#F4F3EE] p-7 sm:p-10 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:items-center">
                <div className="lg:col-span-6">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#C83E2B]">
                    GRANULAR INVENTORY TRACKING
                  </p>
                  <h2
                    className="mt-3 text-[32px] sm:text-[42px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
                    style={DISPLAY_FONT}
                  >
                    See every slab, in every location, in real time.
                  </h2>
                  <p className="mt-4 text-[14.5px] leading-[1.6] text-[#45443F]">
                    From quarry to query - regardless of the taxonomy used by your suppliers -
                    etch. conforms the entire industry to one standard internally - giving every
                    team in your business a shared identifiers, the repeatable processes, tools,
                    and actionable insights that empower real-time location reporting across the
                    entire product journey.
                  </p>
                  <ul className="mt-4 space-y-2.5 text-[#45443F] text-[15px]">
                    <li className="flex gap-2.5">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#161616]" />
                      <span>Line item reporting of cost basis and exact dimensions</span>
                    </li>
                    <li className="flex gap-2.5">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#161616]" />
                      <span>
                        Automated Claude verification at receiving and showroom intake — zero
                        manual spreadsheet re-entry
                      </span>
                    </li>
                    <li className="flex gap-2.5">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#161616]" />
                      <span>
                        Fro transfers between nonpublic warehouses and public retail showrooms
                      </span>
                    </li>
                    <li className="flex gap-2.5">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#161616]" />
                      <span>
                        Movement Memos establish the quality control measure and chain of custody
                        that make Directors of Operations blush
                      </span>
                    </li>
                  </ul>
                </div>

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
              </div>
            </div>
          </div>
        </section>
      </main>
      <LandingFooter />
    </div>
  );
}
