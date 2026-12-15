import { useEffect, type ReactNode } from "react";
import { Link } from "wouter";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };
const DEMO_URL = "https://calendar.notion.so/meet/stacybradford/chat";
const assetUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

const quoteDetails = [
  {
    title: "Cash or card, side by side",
    body: "The cash price and the card total, with the processing fee shown up front.",
  },
  {
    title: "Deposit worked out",
    body: "Set the deposit once, and the amount due and the balance fill in.",
  },
  {
    title: "Locked to the slab",
    body: "The exact slab, its ID, and its den, held for this customer only.",
  },
  {
    title: "Its whole history",
    body: "The packing list carries every movement memo, from the port to the hold.",
  },
] as const;

const salesSteps = [
  {
    title: "Pick the client and where it ships",
    body: "Choose an existing client or add a new one on the spot.",
  },
  {
    title: "Attach and hold the exact slab",
    body: "Search by stone, finish, or ID. The moment you attach it, it comes off the public showroom, so nobody else can sell it.",
  },
  {
    title: "Confirm and email",
    body: "Add a discount and deposit, then send it from your own Gmail. Leave without finishing and the slab goes back on the floor.",
  },
] as const;

const pipelineDetails = [
  ["Goals you can see", "Set monthly targets for revenue, win rate, quotes, and invoices."],
  ["Nothing goes stale", "Every open quote and invoice shows how many days old it is."],
  ["Partial payments tracked", "See who has paid a deposit and what's still owed."],
  ["Wins and losses, counted", "Win rate, average deal size, and closed sales, month to date."],
] as const;

const invoiceDetails = [
  ["Ready when they are", "Open quotes waiting to be invoiced sit right on the dashboard."],
  ["Yours, or the whole team's", "Switch between your own invoices and every invoice on the team."],
  ["Paid means paid", "Paid-in-full, lost, and archived invoices move out of the way, with their full record kept."],
] as const;

export default function SalesCrmPage() {
  useEffect(() => {
    document.title = "Sales CRM & Quote Builder — etch.";
  }, []);

  return (
    <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616] overflow-x-hidden scroll-smooth">
      <LandingHeader />
      <main className="flex-1">
        <section className="relative overflow-hidden bg-white py-12 sm:py-16">
          <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="relative z-10 mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="grid grid-cols-1 items-center gap-5 rounded-2xl bg-[#F4F3EE] px-7 py-9 shadow-[0_1px_2px_rgba(0,0,0,0.03)] sm:px-12 sm:py-10 lg:grid-cols-12">
              <div className="lg:col-span-7">
                <Eyebrow>SALES CRM &amp; QUOTE BUILDER</Eyebrow>
                <h1
                  data-testid="heading-sales-crm"
                  className="mt-3 max-w-[620px] text-[clamp(2.2rem,4.8vw,3.4rem)] font-bold leading-[1.06] tracking-[-0.035em] text-[#161616]"
                  style={DISPLAY_FONT}
                >
                  Quote it on the floor. Close it before they leave.
                </h1>
                <div className="mt-5 h-[2.5px] w-14 bg-[#D4442C]" />
                <p className="mt-5 max-w-[560px] text-[15px] leading-[1.6] text-[#353430]">
                  Walk the showroom with your customer, pick the exact slab, and send a finished
                  quote from any Android or iOS device. Your whole pipeline comes with you.
                </p>
                <Ctas />
              </div>
              <div className="lg:col-span-5">
                <ProductImage
                  src="/images/sales-crm/sales-quote-dashboard.jpg"
                  alt="Sales Quote Builder mobile dashboard showing stored quotes, reserved slabs, quoted volume, and open drafts"
                  className="max-h-[430px]"
                />
              </div>
            </div>
          </div>
        </section>

        <section className="bg-white py-16 sm:py-20">
          <div className="mx-auto grid max-w-[1060px] grid-cols-1 items-center gap-8 px-5 sm:px-8 lg:grid-cols-12 lg:gap-12">
            <div className="order-2 lg:order-1 lg:col-span-4">
              <ProductImage
                src="/images/sales-crm/quote-builder-mobile.jpg"
                alt="Mobile quote builder showing the client, ship-to, slab selection, and confirmation steps"
                className="max-h-[470px]"
              />
            </div>
            <div className="order-1 lg:order-2 lg:col-span-8">
              <Eyebrow>BUILD A QUOTE</Eyebrow>
              <h2
                className="mt-2.5 text-[30px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616] sm:text-[38px]"
                style={DISPLAY_FONT}
              >
                From the slab to a sent quote, standing right next to it.
              </h2>
              <p className="mt-3.5 text-[14.5px] leading-[1.65] text-[#45433E]">
                Three quick steps, and your customer has the quote in their inbox before they reach
                the parking lot.
              </p>
              <div className="mt-7 space-y-5">
                {salesSteps.map((step, index) => (
                  <div key={step.title} className="flex items-start gap-3.5">
                    <span
                      className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[12px] font-bold text-white ${
                        index === 1 ? "bg-[#D4442C]" : "bg-[#161616]"
                      }`}
                      aria-hidden="true"
                    >
                      {index + 1}
                    </span>
                    <div>
                      <h3 className="text-[14px] font-bold text-[#161616]">{step.title}</h3>
                      <p className="mt-1 text-[12.5px] leading-[1.55] text-[#45433E]">
                        {step.body}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="bg-white py-16 sm:py-20">
          <div className="mx-auto grid max-w-[1060px] grid-cols-1 items-center gap-8 px-5 sm:px-8 lg:grid-cols-12 lg:gap-12">
            <div className="lg:col-span-7">
              <Eyebrow>EVERY QUOTE, DOWN TO THE SLAB</Eyebrow>
              <h2
                className="mt-2.5 text-[30px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616] sm:text-[38px]"
                style={DISPLAY_FONT}
              >
                Every number, before they ask.
              </h2>
              <p className="mt-3.5 text-[14.5px] leading-[1.65] text-[#45433E]">
                Each quote spells out the slab, the price, and how to pay, so there&apos;s nothing
                left to explain.
              </p>
              <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {quoteDetails.map((detail) => (
                  <article key={detail.title} className="rounded-2xl bg-[#F4F3EE] p-5">
                    <h3 className="text-[14px] font-bold text-[#161616]">{detail.title}</h3>
                    <p className="mt-2 text-[12.5px] leading-[1.55] text-[#45433E]">
                      {detail.body}
                    </p>
                  </article>
                ))}
              </div>
              <p className="mt-4 text-[11.5px] text-[#6E6C66]">Sample data shown.</p>
            </div>
            <div className="lg:col-span-5">
              <ProductImage
                src="/images/sales-crm/quote-detail-mobile.jpg"
                alt="Sales quote detail showing slab price, cash and card totals, processing fee, deposit, and client packing list"
                className="max-h-[480px]"
              />
            </div>
          </div>
        </section>

        <section className="bg-[#141414] py-16 text-white sm:py-20">
          <div className="mx-auto grid max-w-[1060px] grid-cols-1 items-center gap-8 px-5 sm:px-8 lg:grid-cols-12 lg:gap-12">
            <div className="lg:col-span-4">
              <ProductImage
                src="/images/sales-crm/sales-performance-mobile.jpg"
                alt="Sales representative performance dashboard showing open quote value, quoted revenue, invoiced revenue, closed revenue, open quotes, and win rate"
                className="max-h-[480px]"
              />
            </div>
            <div className="lg:col-span-8">
              <Eyebrow dark>YOUR PIPELINE</Eyebrow>
              <h2
                className="mt-2.5 text-[30px] font-bold leading-[1.08] tracking-[-0.03em] text-white sm:text-[38px]"
                style={DISPLAY_FONT}
              >
                Your whole pipeline, in your pocket.
              </h2>
              <p className="mt-3.5 text-[14.5px] leading-[1.65] text-white/75">
                Every rep sees their own month at a glance, and managers see the whole team, on the
                phone or at the desk.
              </p>
              <div className="mt-7 grid grid-cols-1 gap-x-5 gap-y-6 sm:grid-cols-2">
                {pipelineDetails.map(([title, body], index) => (
                  <article
                    key={title}
                    className={`border-t-2 pt-3.5 ${
                      index === 1 ? "border-[#D45B44]" : index === 2 ? "border-[#E3A765]" : "border-white/75"
                    }`}
                  >
                    <h3 className="text-[14px] font-semibold text-white">{title}</h3>
                    <p className="mt-1 text-[12.5px] leading-[1.55] text-white/70">{body}</p>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="bg-white py-16 sm:py-20">
          <div className="mx-auto grid max-w-[1060px] grid-cols-1 items-center gap-8 px-5 sm:px-8 lg:grid-cols-12 lg:gap-12">
            <div className="lg:col-span-7">
              <Eyebrow>QUOTE TO INVOICE</Eyebrow>
              <h2
                className="mt-2.5 text-[30px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616] sm:text-[38px]"
                style={DISPLAY_FONT}
              >
                Yes turns into an invoice in one tap.
              </h2>
              <p className="mt-3.5 text-[14.5px] leading-[1.65] text-[#45433E]">
                When the customer says yes, the quote becomes a sales invoice with the same slabs,
                prices, and deposit. Nothing is typed twice.
              </p>
              <div className="mt-6 space-y-4">
                {invoiceDetails.map(([title, body]) => (
                  <div key={title}>
                    <h3 className="text-[13.5px] font-bold text-[#161616]">{title}</h3>
                    <p className="mt-1 text-[12.5px] leading-[1.55] text-[#45433E]">{body}</p>
                  </div>
                ))}
              </div>
            </div>
            <div className="lg:col-span-5">
              <ProductImage
                src="/images/sales-crm/sales-invoicing-mobile.jpg"
                alt="Sales invoicing mobile dashboard showing invoices, invoiced slabs, invoiced volume, and quotes ready"
                className="max-h-[470px]"
              />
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
            <Ctas dark />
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

function ProductImage({
  src,
  alt,
  className = "",
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  return (
    <img
      src={assetUrl(src)}
      alt={alt}
      className={`mx-auto block h-auto w-auto max-w-full object-contain ${className}`}
    />
  );
}

function Ctas({ dark = false }: { dark?: boolean }) {
  return (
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
        className={`inline-flex items-center justify-center rounded-full px-6 py-2.5 text-[13.5px] font-medium transition-colors ${
          dark
            ? "border border-white/60 bg-transparent text-white hover:bg-white/10"
            : "border border-[#161616]/20 bg-[#161616] text-white hover:bg-[#2A2927]"
        }`}
      >
        Book a Demo
      </a>
    </div>
  );
}
