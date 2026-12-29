const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };

/** Dark closing section with the tagline and the demo booking link. */
export function LandingClosingCta({ demoUrl }: { demoUrl: string }) {
  return (
    <section className="bg-[#141414] py-20 text-center text-white sm:py-24">
      <div className="mx-auto max-w-[1060px] px-5 sm:px-8">
        <h2
          className="text-[36px] font-bold leading-[1.06] tracking-[-0.03em] sm:text-[52px]"
          style={DISPLAY_FONT}
        >
          Your business, <span className="text-[#E0684E]">unsiloed.</span>
        </h2>
        <p className="mt-3 text-[14.5px] text-white/75">
          Every slab, every sale, every dollar, in one place.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <a
            href={demoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center rounded-full border border-white/60 px-6 py-2.5 text-[13.5px] font-medium text-white transition-colors hover:bg-white/10"
          >
            Book a Demo
          </a>
        </div>
      </div>
    </section>
  );
}
