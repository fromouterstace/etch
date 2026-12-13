import { useEffect } from "react";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };

const NIGEL_SAFEGUARDS = [
  {
    label: "Auditable QOS",
    detail:
      "Every container, bundle, and slab transition writes an immutable Movement Memo — full chain of custody for stone 4.3 billion years in the making.",
  },
  {
    label: "Dual-Key Approval",
    detail:
      "Inventory is never hard-deleted. Deletions and paid-sale voids wait in a governance queue until both Finance Admin and Owner approve.",
  },
  {
    label: "Zero Double-Selling",
    detail:
      "Attaching a slab to a draft quote immediately locks it from other reps and removes it from your public THEATRE showroom.",
  },
  {
    label: "Claude Verification",
    detail:
      "Supplier invoices, packing lists, and bundle arrivals are cross-checked for identity, exact counts, dimensions, and weights before advancing.",
  },
  {
    label: "Role-Based Access",
    detail:
      "Dedicated permissions for Sales, Warehouse, Operations, Finance Admin, and Executive Owners across every site.",
  },
] as const;

export default function FraudPreventionPage() {
  useEffect(() => {
    document.title = "Fraud Prevention Measures — etch.";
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

        <section id="nigel" className="flex-1 bg-[#E23D2A] py-20 sm:py-24 text-white">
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
      </main>
      <LandingFooter />
    </div>
  );
}
