import type { ReactNode } from "react";
import { Link } from "wouter";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };
const MONO_FONT = { fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace" };
const DEMO_URL = "https://calendar.notion.so/meet/stacybradford/chat";
const assetUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

const documents = [
  ["PUR", "Purchase order"],
  ["PFI", "Signed proforma"],
  ["INS", "Inspection report"],
  ["PPL", "Pre-packing list"],
  ["INV", "Commercial invoice"],
  ["PKL", "Final packing list"],
  ["COO", "Certificate of origin"],
  ["HTC", "Heat treatment certificate"],
  ["BOL", "Bill of lading"],
  ["ISF", "ISF filing"],
  ["ARN", "Arrival notice"],
  ["CBE", "CBP 7501 entry"],
  ["REL", "CBP release"],
  ["FWD", "Freight & broker invoice"],
  ["DLO", "Delivery order"],
  ["POD", "Proof of delivery"],
  ["SPP", "Paid the supplier"],
  ["FPP", "Paid the forwarder"],
] as const;

const orderStages = [
  ["0.0.0", "Ordered", "PUR · PFI · INS"],
  ["0.0.1", "Confirmed", "PPL · HTC"],
  ["0.0.2", "On the water", "INV · PKL · COO · BOL · ISF"],
  ["0.0.3", "At the port", "ARN"],
  ["0.0.4", "In customs", "CBE"],
  ["0.0.5", "Released", "REL"],
  ["0.0.6", "Out for delivery", "DLO"],
  ["1.0.0", "Received", "POD · FWD"],
] as const;

const planBenefits = [
  ["Plans, not guesses", "Every plan lists its material mix, bundles, slabs, and estimated cost."],
  ["Approved before it's ordered", "Drafts wait for sign-off, so nobody commits a container on their own."],
  [
    "The baseline for every dollar",
    "The approved plan becomes the price you expected to pay, so any change later shows up as variance.",
  ],
] as const;

const supplierDetails = [
  [
    "Your contacts, kept together",
    "The people you already work with at each supplier, saved by your team, with your main contact marked.",
  ],
  [
    "Their codes, matched to yours",
    "Supplier bundle numbers, block numbers, and invoice numbers are kept and matched to your Etch IDs.",
  ],
  [
    "Where their stone is now",
    "See every slab from that supplier, on the way, in the warehouse, on the showroom floor, or sold.",
  ],
] as const;

export default function EtchProcurementContent() {
  return (
    <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616] overflow-x-hidden scroll-smooth">
      <LandingHeader />
      <main className="flex-1">
        <section className="relative overflow-hidden bg-white py-12 sm:py-16">
          <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="relative z-10 mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="grid grid-cols-1 items-center gap-8 rounded-2xl bg-[#F4F3EE] px-7 py-9 shadow-[0_1px_2px_rgba(0,0,0,0.03)] sm:px-12 sm:py-12 lg:grid-cols-12 lg:gap-10">
              <div className="lg:col-span-6">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
                  PROCUREMENT &amp; SUPPLIER TRACKING
                </p>
                <h1
                  data-testid="heading-etch-procurement"
                  className="mt-3 max-w-[600px] text-[clamp(2.15rem,3.8vw,2.75rem)] font-bold leading-[1.06] tracking-[-0.035em] text-[#161616]"
                  style={DISPLAY_FONT}
                >
                  Every container, every document, accounted for.
                </h1>
                <div className="mt-5 h-[2.5px] w-14 bg-[#D4442C]" />
                <p className="mt-5 max-w-[540px] text-[15px] leading-[1.6] text-[#353430]">
                  A single import can carry 18 documents, from the purchase order to the signed
                  proof of delivery. Etch names each one, files it with its order and container,
                  and shows what&apos;s still missing, so nothing slips through between the quarry
                  and your yard.
                </p>
                <div className="mt-6 flex flex-wrap items-center gap-3">
                  <Link
                    href="/onboarding"
                    className="inline-flex items-center justify-center rounded-full bg-[#D4442C] px-6 py-2.5 text-[13.5px] font-medium text-white transition-colors hover:bg-[#BE3923]"
                  >
                    Get started with Vanessa
                  </Link>
                  <a
                    href={DEMO_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center rounded-full bg-[#161616] px-6 py-2.5 text-[13.5px] font-medium text-white transition-colors hover:bg-[#2A2927]"
                  >
                    Book a Demo
                  </a>
                </div>
              </div>
              <div className="lg:col-span-6">
                <div className="overflow-hidden rounded-xl border border-black/5 bg-white shadow-[0_14px_35px_rgba(0,0,0,0.12)]">
                  <img
                    src={assetUrl("/images/etch-procurement/shipping-docs-checklist.jpg")}
                    alt="Container 126.3 shipping-document checklist showing ten of eighteen documents received"
                    className="block h-auto w-full"
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="bg-white py-16 sm:py-20">
          <div className="mx-auto grid max-w-[1060px] grid-cols-1 items-center gap-10 px-5 sm:px-8 lg:grid-cols-12 lg:gap-12">
            <div className="lg:col-span-5">
              <Eyebrow>PLAN BEFORE YOU BUY</Eyebrow>
              <h2 className="mt-2.5 text-[30px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616] sm:text-[38px]" style={DISPLAY_FONT}>
                Build the container before you place the order.
              </h2>
              <p className="mt-3.5 text-[14.5px] leading-[1.65] text-[#45433E]">
                Pick stone from your supplier&apos;s catalog, see the estimate, and get it approved
                inside your team before anything is sent.
              </p>
              <div className="mt-7 space-y-5">
                {planBenefits.map(([title, body]) => (
                  <div key={title}>
                    <h3 className="text-[14.5px] font-bold text-[#161616]">{title}</h3>
                    <p className="mt-1 text-[13.5px] leading-[1.55] text-[#45433E]">{body}</p>
                  </div>
                ))}
              </div>
            </div>
            <div className="lg:col-span-7">
              <ProductImage
                src="/images/etch-procurement/procurement-plan-register.jpg"
                alt="Etch Procurement planning register with material mix, estimates, supplier orders, and approval status"
              />
              <SampleNote />
            </div>
          </div>
        </section>

        <section className="bg-[#141414] py-16 text-white sm:py-20">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <Eyebrow dark>FROM QUARRY TO YARD</Eyebrow>
            <h2 className="mt-2.5 max-w-[700px] text-[30px] font-bold leading-[1.08] tracking-[-0.03em] text-white sm:text-[38px]" style={DISPLAY_FONT}>
              Watch every order cross the ocean.
            </h2>
            <p className="mt-3.5 max-w-[670px] text-[14.5px] leading-[1.65] text-white/75">
              Each order moves through the same steps, from the day you sign to the day it lands in
              your yard. You always know where it is, and which documents should have arrived by
              now.
            </p>
            <div className="mt-9 grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-8">
              {orderStages.map(([code, title, docs]) => (
                <div
                  key={code}
                  className={`border-t-2 pt-3 ${code === "0.0.4" ? "border-[#D97A54]" : "border-white/65"}`}
                >
                  <div className="text-[11px] font-semibold text-white" style={MONO_FONT}>
                    {code}
                  </div>
                  <h3 className="mt-1 text-[13px] font-semibold leading-snug text-white">{title}</h3>
                  <p className="mt-1.5 text-[10.5px] leading-[1.45] text-white/60">{docs}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-white py-16 sm:py-20">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <Eyebrow>THE DOCUMENT SET</Eyebrow>
            <h2 className="mt-2.5 text-[30px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616] sm:text-[38px]" style={DISPLAY_FONT}>
              18 documents. One checklist.
            </h2>
            <p className="mt-3.5 max-w-[680px] text-[14.5px] leading-[1.65] text-[#45433E]">
              Every order shows exactly what&apos;s on file and what you&apos;re still waiting on,
              by name. When your broker asks for &ldquo;the docs,&rdquo; you already have them.
            </p>
            <div className="mt-8 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
              {documents.map(([code, name], index) => {
                const highlighted = code === "SPP" || code === "FPP";
                return (
                  <div
                    key={code}
                    data-testid={`card-procurement-document-${code.toLowerCase()}`}
                    className={`min-h-[72px] rounded-xl p-3 ${highlighted ? "bg-[#F8E9E4]" : "bg-[#F4F3EE]"}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={`text-[13px] font-bold ${highlighted ? "text-[#B83D27]" : "text-[#161616]"}`}
                        style={MONO_FONT}
                      >
                        {code}
                      </span>
                      <span className="text-[9px] text-[#79766F]" style={MONO_FONT}>
                        {String(index + 1).padStart(2, "0")}
                      </span>
                    </div>
                    <p className="mt-1 text-[11.5px] leading-[1.35] text-[#45433E]">{name}</p>
                  </div>
                );
              })}
            </div>
            <p className="mt-4 text-[11.5px] leading-[1.5] text-[#6E6C66]">
              Some orders also carry an inspector&apos;s invoice, cargo insurance, demurrage, or a
              customs bond. Etch tracks those too.
            </p>
          </div>
        </section>

        <section className="bg-white pt-2 pb-16 sm:pb-20">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <Eyebrow>GATES THAT PROTECT YOU</Eyebrow>
            <h2 className="mt-2.5 text-[30px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616] sm:text-[38px]" style={DISPLAY_FONT}>
              Nothing moves until the paperwork does.
            </h2>
            <div className="mt-7 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <GateCard
                eyebrow="GATE 1 · RECEIVING"
                title="No stone without its papers"
                body="An order can't move past receiving until documents 1 to 16 are on file, from the purchase order to the signed proof of delivery."
              />
              <GateCard
                eyebrow="GATE 2 · FINANCE"
                title="No order closes unpaid"
                body="An order can't close in finance until proof of payment to the supplier and to the forwarder are attached."
              />
              <GateCard
                light
                eyebrow="THREE-WAY MATCH"
                title="Pay for what actually arrived"
                body="Before you pay, Etch checks that the purchase order, what you counted at receiving, and the supplier's invoice all agree."
              />
            </div>
          </div>
        </section>

        <section className="bg-[#141414] py-16 text-white sm:py-20">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <Eyebrow dark>DOCUMENTS YOU CAN READ</Eyebrow>
            <h2 className="mt-2.5 text-[30px] font-bold leading-[1.08] tracking-[-0.03em] text-white sm:text-[38px]" style={DISPLAY_FONT}>
              Every file named for what it is.
            </h2>
            <p className="mt-3.5 max-w-[700px] text-[14.5px] leading-[1.65] text-white/75">
              No more &ldquo;scan_0042.pdf.&rdquo; Every document gets an ID built from its
              container, order, type, and supplier, so anyone can tell what it is at a glance.
            </p>
            <div
              className="mt-8 flex flex-wrap items-baseline text-[clamp(1.35rem,4.3vw,3.15rem)] font-bold tracking-[-0.035em]"
              style={MONO_FONT}
              aria-label="Example document ID: FCIU6384095_126.BOL.TXC"
            >
              <span className="text-white">FCIU6384095</span>
              <span className="text-[#E3A765]">_126</span>
              <span className="text-[#E0684E]">.BOL</span>
              <span className="text-[#6EC28A]">.TXC</span>
            </div>
            <div className="mt-7 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {[
                ["FCIU6384095", "The container", "The container number from the supplier's invoice.", "border-white/75", "text-white"],
                ["_126", "The order", "Your first order of 2026 with this supplier.", "border-[#E3A765]", "text-[#E3A765]"],
                [".BOL", "The document", "Bill of lading. Every document type has its own three-letter code.", "border-[#E0684E]", "text-[#E0684E]"],
                [".TXC", "The supplier", "Texas Counter Fitters, the stone supplier on the order.", "border-[#6EC28A]", "text-[#6EC28A]"],
              ].map(([code, title, body, border, color]) => (
                <div key={code} className={`border-t-2 ${border} pt-3`}>
                  <p className={`text-[12px] font-bold ${color}`} style={MONO_FONT}>{code}</p>
                  <h3 className="mt-1 text-[12px] font-semibold text-white">{title}</h3>
                  <p className="mt-1 text-[11.5px] leading-[1.45] text-white/65">{body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="bg-white py-16 sm:py-20">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <Eyebrow>SUPPLIER TRACKING</Eyebrow>
            <h2 className="mt-2.5 text-[30px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616] sm:text-[38px]" style={DISPLAY_FONT}>
              Every supplier, on one page.
            </h2>
            <p className="mt-3.5 max-w-[680px] text-[14.5px] leading-[1.65] text-[#45433E]">
              Contacts, stone codes, containers, and every slab you&apos;ve bought from them,
              together in one place.
            </p>
            <div className="mt-8">
              <ProductImage
                src="/images/etch-procurement/supplier-tracking-dashboard.jpg"
                alt="Etch supplier dashboard with points of contact, inventory totals, sites, containers, and slabs"
              />
              <SampleNote />
            </div>
            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
              {supplierDetails.map(([title, body]) => (
                <article key={title} className="rounded-2xl bg-[#F4F3EE] p-5 sm:p-6">
                  <h3 className="text-[14px] font-bold text-[#161616]">{title}</h3>
                  <p className="mt-2 text-[12.5px] leading-[1.55] text-[#45433E]">{body}</p>
                </article>
              ))}
            </div>
            <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
              <article className="rounded-2xl bg-[#F4F3EE] p-6 sm:p-7">
                <Eyebrow>READY TO HAND OFF</Eyebrow>
                <h3 className="mt-2 text-[21px] font-bold leading-[1.15]" style={DISPLAY_FONT}>
                  Your broker or accountant, sorted.
                </h3>
                <p className="mt-2.5 text-[13px] leading-[1.55] text-[#45433E]">
                  Export an order&apos;s full document set to Google Drive in one step, every file
                  already named and in order.
                </p>
              </article>
              <article className="rounded-2xl bg-[#141414] p-6 text-white sm:p-7">
                <Eyebrow dark>COMING SOON</Eyebrow>
                <h3 className="mt-2 text-[21px] font-bold leading-[1.15]" style={DISPLAY_FONT}>
                  Just forward the email.
                </h3>
                <p className="mt-2.5 text-[13px] leading-[1.55] text-white/75">
                  Forward supplier and broker emails to your own Etch address, and every document
                  is filed to the right order.
                </p>
              </article>
            </div>
          </div>
        </section>

        <section className="bg-[#141414] py-20 text-center text-white sm:py-24">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <h2
              className="text-[36px] font-bold leading-[1.06] tracking-[-0.03em] text-white sm:text-[52px]"
              style={DISPLAY_FONT}
            >
              Your business, <span className="text-[#E0684E]">unsiloed.</span>
            </h2>
            <p className="mx-auto mt-3 max-w-[520px] text-[14.5px] leading-[1.6] text-white/75 sm:text-[15.5px]">
              Every slab, every sale, every dollar, in one place.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/onboarding"
                className="inline-flex items-center justify-center rounded-full bg-[#D4442C] px-6 py-2.5 text-[13.5px] font-medium text-white transition-colors hover:bg-[#BE3923]"
              >
                Get started with Vanessa
              </Link>
              <a
                href={DEMO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center rounded-full border border-white/60 bg-transparent px-6 py-2.5 text-[13.5px] font-medium text-white transition-colors hover:bg-white/10"
              >
                Book a Demo
              </a>
            </div>
          </div>
        </section>
      </main>
      <LandingFooter copyrightText="© 2026 etch · The first OS for the natural stone industry" />
    </div>
  );
}

function Eyebrow({ children, dark = false }: { children: ReactNode; dark?: boolean }) {
  return (
    <p
      className={`text-[11px] font-semibold uppercase tracking-[0.14em] ${
        dark ? "text-[#D97A54]" : "text-[#B83D27]"
      }`}
    >
      {children}
    </p>
  );
}

function ProductImage({ src, alt }: { src: string; alt: string }) {
  return (
    <div className="overflow-hidden rounded-xl border border-black/5 bg-white shadow-[0_16px_40px_rgba(0,0,0,0.1)]">
      <img src={assetUrl(src)} alt={alt} className="block h-auto w-full" />
    </div>
  );
}

function SampleNote() {
  return <p className="mt-3 text-[11.5px] text-[#6E6C66]">Sample data shown.</p>;
}

function GateCard({
  eyebrow,
  title,
  body,
  light = false,
}: {
  eyebrow: string;
  title: string;
  body: string;
  light?: boolean;
}) {
  return (
    <article
      className={`rounded-2xl p-6 ${
        light ? "bg-[#F4F3EE] text-[#161616]" : "bg-[#141414] text-white"
      }`}
    >
      <Eyebrow dark={!light}>{eyebrow}</Eyebrow>
      <h3 className="mt-2 text-[17px] font-bold">{title}</h3>
      <p className={`mt-2 text-[12.5px] leading-[1.55] ${light ? "text-[#45433E]" : "text-white/75"}`}>
        {body}
      </p>
    </article>
  );
}

