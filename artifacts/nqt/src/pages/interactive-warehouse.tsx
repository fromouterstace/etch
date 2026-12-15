import { Link } from "wouter";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };
const MONO_FONT = { fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace" };
const DEMO_URL = "https://calendar.notion.so/meet/stacybradford/chat";
const assetUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

const OVERVIEW_POINTS = [
  {
    title: "Four phases, one bar",
    body: "In transit, in the warehouse, in the showroom, and sold.",
  },
  {
    title: "Every stage counted",
    body: "See exactly how many slabs sit at each of the 21 stages, from the port to a closed sale.",
  },
  {
    title: "Find anything in seconds",
    body: "Type a few characters of any slab, bundle, or container ID to jump straight to it.",
  },
] as const;

const SEVEN_STEPS = [
  {
    code: "2.0.0",
    stage: "TCF-IN",
    count: "4 slabs",
    num: "1",
    name: "In",
    description: "Stone arrives and gets accepted.",
  },
  {
    code: "2.0.1",
    stage: "TCF-DELTA",
    count: "3 slabs",
    num: "2",
    name: "Delta",
    description: "What came in is checked against what was expected.",
  },
  {
    code: "2.0.2",
    stage: "TCF-HOLD-IN",
    count: "5 slabs",
    num: "3",
    name: "Hold-in",
    description: "Staged and waiting for a spot.",
  },
  {
    code: "2.0.3",
    stage: "TCF-LOCATION",
    count: "41/100 bays",
    num: "4",
    name: "Location available",
    description: "Stored in a bay and slot, and ready to sell.",
  },
  {
    code: "2.0.4",
    stage: "TCF-HOLD-OUT",
    count: "6 quotes",
    num: "5",
    name: "Hold-out",
    description: "Set aside for an order or a quote.",
  },
  {
    code: "2.0.5",
    stage: "TCF-OUT",
    count: "4 invoices",
    num: "6",
    name: "Out",
    description: "Cleared to leave or be sold.",
  },
  {
    code: "2.0.6",
    stage: "In Payment",
    count: "3 invoices",
    num: "7",
    name: "Onward",
    description: "On its way to the next site, or in payment.",
  },
] as const;

const JOURNEY_PHASES = [
  {
    code: "0.0.x",
    codeColor: "text-white",
    title: "On The Way",
    description:
      "Ordered, approved, on the water, at port, customs, released, headed to your yard",
  },
  {
    code: "1.0.x",
    codeColor: "text-[#E3A765]",
    title: "Port & Staging Warehouse",
    description: "Site 1. Bundles and the slabs inside them, bay by bay",
  },
  {
    code: "2.0.x",
    codeColor: "text-[#E0684E]",
    title: "Main Retail Storefront",
    description: "Site 2. Single slabs, live on your public showroom",
  },
  {
    code: "3.0.x",
    codeColor: "text-[#6EC28A]",
    title: "Post-Sale",
    description: "Sold, then closed once it's paid in full",
  },
] as const;

const OPERATIONS_HIGHLIGHTS = [
  {
    border: "border-[#D45B44]",
    title: "Stuck stone",
    body: "Anything sitting past its time limit, oldest first.",
  },
  {
    border: "border-white/75",
    title: "Today's moves",
    body: "Ticks off on its own when the movement memo is written.",
  },
  {
    border: "border-[#E3A765]",
    title: "Bay capacity",
    body: "See a zone filling up before it's full.",
  },
  {
    border: "border-white/75",
    title: "Approvals in one place",
    body: "Rollbacks and deletions, approved or declined in a tap.",
  },
] as const;

const TEAM_CARDS = [
  {
    title: "Sales",
    body: "Quote only what's really there. When a slab goes on a quote, it's held for that customer.",
  },
  {
    title: "The yard",
    body: "See what's coming in, what's waiting for a bay, and what's leaving today.",
  },
  {
    title: "Accounting",
    body: "Know what's sold, what's invoiced, and what's still in payment, slab by slab.",
  },
] as const;

export default function InteractiveWarehousePage() {
  return (
    <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616] overflow-x-hidden scroll-smooth">
      <LandingHeader />

      <main className="flex-1">
        {/* Hero */}
        <section className="relative overflow-hidden bg-white py-12 sm:py-16">
          <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="relative z-10 mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="rounded-2xl bg-[#F4F3EE] px-7 py-9 sm:px-12 sm:py-12 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <p className="text-[11px] sm:text-[11.5px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
                INTERACTIVE WAREHOUSE GRID
              </p>
              <h1
                data-testid="heading-interactive-warehouse"
                className="mt-3 max-w-[740px] text-[clamp(2.25rem,5.4vw,3.5rem)] font-bold leading-[1.06] tracking-[-0.035em] text-[#161616]"
                style={DISPLAY_FONT}
              >
                Seven steps. Every site. Every time.
              </h1>
              <div className="mt-5 h-[2.5px] w-14 bg-[#D4442C]" />
              <p className="mt-5 max-w-[540px] text-[15px] sm:text-[16px] leading-[1.6] text-[#353430]">
                See every slab you own on one live grid, from the port to your showroom floor,
                moving through the same seven steps everywhere.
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
          </div>
        </section>

        {/* Warehouse Overview */}
        <section className="bg-white py-16 sm:py-20">
          <div className="mx-auto grid max-w-[1060px] grid-cols-1 items-center gap-10 px-5 sm:px-8 lg:grid-cols-12 lg:gap-12">
            <div className="lg:col-span-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
                WAREHOUSE OVERVIEW
              </p>
              <h2
                className="mt-2.5 text-[30px] sm:text-[38px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
                style={DISPLAY_FONT}
              >
                Everything in your custody, at a glance.
              </h2>
              <p className="mt-4 text-[14.5px] leading-[1.65] text-[#45433E]">
                How much stone you hold, where it sits in its journey, what&apos;s on hold for a
                quote, and every move made today.
              </p>
              <div className="mt-7 space-y-5">
                {OVERVIEW_POINTS.map((item) => (
                  <div key={item.title}>
                    <h3 className="text-[14.5px] font-bold text-[#161616]">{item.title}</h3>
                    <p className="mt-1 text-[13.5px] leading-[1.55] text-[#45433E]">
                      {item.body}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-7">
              <div className="overflow-hidden rounded-xl border border-black/5 bg-white shadow-[0_18px_45px_rgba(0,0,0,0.1)]">
                <img
                  src={assetUrl("/images/interactive-warehouse/warehouse-overview.jpg")}
                  alt="Etch Enhanced QBR Warehouse System overview showing Den phases, 21-stage lifecycle distribution, and recent movement memos"
                  className="block w-full h-auto"
                />
              </div>
              <p className="mt-3 text-[11.5px] text-[#6E6C66]">Sample data shown.</p>
            </div>
          </div>
        </section>

        {/* The Whole Yard, Live */}
        <section className="bg-white py-14 sm:py-18">
          <div className="mx-auto grid max-w-[1060px] grid-cols-1 items-center gap-10 px-5 sm:px-8 lg:grid-cols-12 lg:gap-12">
            <div className="order-2 lg:order-1 lg:col-span-7">
              <div className="overflow-hidden rounded-xl border border-black/5 bg-white shadow-[0_18px_45px_rgba(0,0,0,0.1)]">
                <img
                  src={assetUrl("/images/interactive-warehouse/warehouse-grid.jpg")}
                  alt="Etch Interactive Warehouse Grid displaying OTW, Houston Port Warehouse, TCF Dallas Showroom, and Post-Sale steps"
                  className="block w-full h-auto"
                />
              </div>
              <p className="mt-3 text-[11.5px] text-[#6E6C66]">Sample data shown.</p>
            </div>

            <div className="order-1 lg:order-2 lg:col-span-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
                THE WHOLE YARD, LIVE
              </p>
              <h2
                className="mt-2.5 text-[30px] sm:text-[38px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
                style={DISPLAY_FONT}
              >
                Every slab you own, on one screen.
              </h2>
              <p className="mt-4 text-[14.5px] leading-[1.65] text-[#45433E]">
                Tap any step to see what&apos;s in it. Tap a site&apos;s location step to open its
                bays.
              </p>
            </div>
          </div>
        </section>

        {/* The Seven Steps */}
        <section className="bg-white pt-10 pb-20">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
              THE SEVEN STEPS
            </p>
            <h2
              className="mt-2.5 text-[30px] sm:text-[38px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
              style={DISPLAY_FONT}
            >
              One simple rhythm for all your stone.
            </h2>
            <p className="mt-3.5 max-w-[660px] text-[14.5px] leading-[1.65] text-[#45433E]">
              Every site runs the same seven steps, whatever it holds. Stone comes in, gets checked,
              waits, gets a home, gets claimed, leaves, and moves on, at every site, every time.
            </p>

            <div className="mt-9 grid grid-cols-2 gap-3.5 sm:grid-cols-4 lg:grid-cols-7">
              {SEVEN_STEPS.map((step) => (
                <div key={step.code} className="flex flex-col">
                  <div className="rounded-xl border border-[#E8D5B5] bg-[#FDF8EF] px-2.5 py-3.5 text-center">
                    <div
                      className="text-[13px] font-semibold tracking-tight text-[#161616]"
                      style={MONO_FONT}
                    >
                      {step.code}
                    </div>
                    <div className="mt-1 text-[10px] font-medium uppercase tracking-[0.06em] text-[#5B5850]">
                      {step.stage}
                    </div>
                    <div className="mt-1 text-[11px] font-semibold text-[#B45E1E]">
                      {step.count}
                    </div>
                  </div>
                  <div className="mt-3 text-[12.5px] font-bold leading-snug text-[#161616]">
                    <span className="mr-1 text-[#B83D27]">{step.num}</span>
                    {step.name}
                  </div>
                  <p className="mt-1 text-[11.5px] leading-[1.5] text-[#4A4842]">
                    {step.description}
                  </p>
                </div>
              ))}
            </div>

            <p className="mt-7 text-[11.5px] text-[#6E6C66]">
              Shown for the showroom, site 2. Every site uses the same seven steps with its own
              name.
            </p>
          </div>
        </section>

        {/* One Journey, Start to Finish */}
        <section className="bg-[#141414] py-20 text-white">
          <div className="mx-auto grid max-w-[1060px] grid-cols-1 gap-10 px-5 sm:px-8 md:grid-cols-12 md:gap-14">
            <div className="md:col-span-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#D97A54]">
                ONE JOURNEY, START TO FINISH
              </p>
              <h2
                className="mt-2.5 text-[30px] sm:text-[38px] font-bold leading-[1.1] tracking-[-0.03em] text-white"
                style={DISPLAY_FONT}
              >
                From the quarry to the showroom floor.
              </h2>
              <p className="mt-4 text-[14px] sm:text-[15px] leading-[1.65] text-white/75">
                Follow your stone through customs and on the water, into your warehouse, and onto
                your showroom, then all the way to a closed sale. Run only a showroom? Start right
                there. Etch shows only the sites you use.
              </p>
            </div>

            <div className="divide-y divide-white/10 md:col-span-7">
              {JOURNEY_PHASES.map((phase) => (
                <div
                  key={phase.code}
                  className="grid grid-cols-1 gap-2 py-5 first:pt-1 last:pb-0 sm:grid-cols-[96px_1fr] sm:items-baseline sm:gap-6"
                >
                  <div
                    className={`text-[15px] font-semibold tracking-tight ${phase.codeColor}`}
                    style={MONO_FONT}
                  >
                    {phase.code}
                  </div>
                  <div>
                    <h3 className="text-[15px] font-semibold text-white">{phase.title}</h3>
                    <p className="mt-1 text-[13px] leading-[1.55] text-white/70">
                      {phase.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* A Home for Every Slab */}
        <section className="bg-white py-20">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
              A HOME FOR EVERY SLAB
            </p>
            <h2
              className="mt-2.5 text-[30px] sm:text-[38px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
              style={DISPLAY_FONT}
            >
              Every slab has an address.
            </h2>
            <p className="mt-3.5 max-w-[660px] text-[14.5px] leading-[1.65] text-[#45433E]">
              Each site gets as many bays as you need, down to the individual slot, and adds more as
              your business grows. Open any site&apos;s location step to see exactly what sits
              where, named the way your team already talks, like Yard A or the Slab Pit.
            </p>

            <div className="mt-9 overflow-hidden rounded-xl border border-black/5 bg-white shadow-[0_18px_45px_rgba(0,0,0,0.09)]">
              <img
                src={assetUrl("/images/interactive-warehouse/warehouse-bays.jpg")}
                alt="HOU Physical Storage Bays (Bundles) 1.1.0 through 1.10.9 across Zones 1 to 4"
                className="block w-full h-auto"
              />
            </div>

            <div className="mt-8 flex flex-col justify-between gap-6 rounded-2xl bg-[#F4F3EE] px-7 py-7 sm:px-10 sm:py-8 md:flex-row md:items-center">
              <div className="max-w-[540px]">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
                  SET UP IN ONE CLICK
                </p>
                <h3
                  className="mt-2 text-[22px] sm:text-[26px] font-bold leading-[1.15] tracking-[-0.025em] text-[#161616]"
                  style={DISPLAY_FONT}
                >
                  Your whole yard, placed in seconds.
                </h3>
                <p className="mt-2.5 text-[13.5px] leading-[1.6] text-[#45433E]">
                  Tap Auto-distribute, and Etch gives every waiting slab a bay and slot, grouped by
                  material. It&apos;s a starting point: drag any slab to where it really sits.
                </p>
              </div>
              <div className="shrink-0 md:text-left">
                <div className="inline-flex items-center gap-2 rounded-lg bg-[#161616] px-5 py-2.5 text-[13px] font-medium text-white shadow-sm">
                  <span aria-hidden="true">✦</span>
                  <span>Auto-distribute</span>
                </div>
                <p className="mt-2.5 text-[11px] text-[#5B5850]" style={MONO_FONT}>
                  24 slabs placed · 8 bays · grouped by material
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Every Move on the Record */}
        <section className="bg-white pt-4 pb-20">
          <div className="mx-auto grid max-w-[1060px] grid-cols-1 items-center gap-10 px-5 sm:px-8 lg:grid-cols-12 lg:gap-12">
            <div className="lg:col-span-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
                EVERY MOVE ON THE RECORD
              </p>
              <h2
                className="mt-2.5 text-[30px] sm:text-[38px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
                style={DISPLAY_FONT}
              >
                Quality control, built in.
              </h2>
              <p className="mt-4 text-[14.5px] leading-[1.65] text-[#45433E]">
                Every move writes a movement memo: who moved the slab, from where, to where, and
                when. Memos can&apos;t be edited or deleted, and rolling a slab back takes a
                manager&apos;s approval, so the history is always complete.
              </p>
            </div>

            <div className="lg:col-span-7">
              <div className="overflow-hidden rounded-xl border border-black/5 bg-white shadow-[0_18px_45px_rgba(0,0,0,0.1)]">
                <img
                  src={assetUrl("/images/interactive-warehouse/movement-memo-drawer.jpg")}
                  alt="Etch slab drawer for Bay 2.1.0 displaying immutable Movement Memos audit history"
                  className="block w-full h-auto"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Coming Soon · Operations */}
        <section className="bg-[#141414] py-20 text-white">
          <div className="mx-auto grid max-w-[1060px] grid-cols-1 items-center gap-10 px-5 sm:px-8 lg:grid-cols-12 lg:gap-12">
            <div className="lg:col-span-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#D97A54]">
                COMING SOON · OPERATIONS
              </p>
              <h2
                className="mt-2.5 text-[30px] sm:text-[38px] font-bold leading-[1.1] tracking-[-0.03em] text-white"
                style={DISPLAY_FONT}
              >
                Start every day knowing what needs you.
              </h2>
              <p className="mt-4 text-[14px] sm:text-[15px] leading-[1.65] text-white/75">
                One screen for the yard crew and managers: what&apos;s coming in and going out
                today, what&apos;s stuck, where you&apos;re running out of room, and what&apos;s
                waiting on a decision.
              </p>

              <div className="mt-8 grid grid-cols-1 gap-x-6 gap-y-6 sm:grid-cols-2">
                {OPERATIONS_HIGHLIGHTS.map((item) => (
                  <div key={item.title} className={`border-t-2 ${item.border} pt-3.5`}>
                    <h3 className="text-[14px] font-semibold text-white">{item.title}</h3>
                    <p className="mt-1 text-[12.5px] leading-[1.55] text-white/70">{item.body}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-7">
              <div className="overflow-hidden rounded-xl border border-white/10 bg-[#1B1B1B] shadow-[0_20px_50px_rgba(0,0,0,0.45)]">
                <img
                  src={assetUrl("/images/interactive-warehouse/warehouse-operations-preview.jpg")}
                  alt="Design preview of Etch Operations tab showing Stuck stone, Today's moves, Bay capacity, Pending approvals, and Movement velocity"
                  className="block w-full h-auto"
                />
              </div>
              <p className="mt-3 text-[11.5px] text-white/55">Design preview with sample data.</p>
            </div>
          </div>
        </section>

        {/* Your Whole Team Moves as One */}
        <section className="bg-white py-20">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
              YOUR WHOLE TEAM MOVES AS ONE
            </p>
            <h2
              className="mt-2.5 text-[30px] sm:text-[38px] font-bold leading-[1.08] tracking-[-0.03em] text-[#161616]"
              style={DISPLAY_FONT}
            >
              Everyone sees the same yard.
            </h2>

            <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-3">
              {TEAM_CARDS.map((card) => (
                <div key={card.title} className="rounded-2xl bg-[#F4F3EE] p-6 sm:p-7">
                  <h3 className="text-[16px] font-bold text-[#161616]">{card.title}</h3>
                  <p className="mt-2 text-[13.5px] leading-[1.6] text-[#45433E]">{card.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="bg-[#141414] py-20 sm:py-24 text-center text-white">
          <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
            <h2
              className="text-[36px] sm:text-[52px] font-bold leading-[1.06] tracking-[-0.03em] text-white"
              style={DISPLAY_FONT}
            >
              Your business, <span className="text-[#E0684E]">unsiloed.</span>
            </h2>
            <p className="mx-auto mt-3 max-w-[520px] text-[14.5px] sm:text-[15.5px] leading-[1.6] text-white/75">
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
