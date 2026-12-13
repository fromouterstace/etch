import { useEffect } from "react";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };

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

export default function FaqPage() {
  useEffect(() => {
    document.title = "FAQ — etch.";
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
      </main>
      <LandingFooter />
    </div>
  );
}
