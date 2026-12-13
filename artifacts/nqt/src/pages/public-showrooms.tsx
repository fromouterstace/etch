import { useEffect } from "react";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };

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

export default function PublicShowroomsPage() {
  useEffect(() => {
    document.title = "Public Showrooms — etch.";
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
      </main>
      <LandingFooter />
    </div>
  );
}
