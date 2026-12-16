import { useEffect } from "react";
import { Link } from "wouter";
import { EtchPattern } from "@/components/etch-pattern";
import { LandingFooter } from "@/components/landing-footer";
import { LandingHeader } from "@/components/landing-header";

const DISPLAY_FONT = { fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" };
const DEMO_URL = "https://calendar.notion.so/meet/stacybradford/chat";

export interface WipRecommendedLink {
  label: string;
  href: string;
}

export interface WipPageProps {
  title: string;
  description?: string;
  recommendedLinks?: readonly WipRecommendedLink[];
}

const DEFAULT_LINKS: readonly WipRecommendedLink[] = [
  { label: "Explore the etch platform", href: "/" },
  { label: "Read the FAQ", href: "/faq" },
  { label: "Visit Support", href: "/support" },
];

export default function WipPage({
  title,
  description,
  recommendedLinks = DEFAULT_LINKS,
}: WipPageProps) {
  useEffect(() => {
    document.title = `${title} — etch.`;

    let robotsMeta = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    let created = false;
    const previousContent = robotsMeta?.getAttribute("content") ?? null;

    if (!robotsMeta) {
      robotsMeta = document.createElement("meta");
      robotsMeta.setAttribute("name", "robots");
      document.head.appendChild(robotsMeta);
      created = true;
    }
    robotsMeta.setAttribute("content", "noindex, follow");

    return () => {
      if (!robotsMeta) return;
      if (created) {
        robotsMeta.remove();
      } else if (previousContent !== null) {
        robotsMeta.setAttribute("content", previousContent);
      } else {
        robotsMeta.removeAttribute("content");
      }
    };
  }, [title]);

  return (
    <div className="min-h-[100dvh] flex flex-col bg-white text-[#161616] overflow-x-hidden">
      <LandingHeader />
      <main className="flex-1 flex flex-col">
        <section className="relative flex-1 overflow-hidden bg-white py-20 sm:py-28">
          <EtchPattern className="pointer-events-none absolute inset-0 h-full w-full" />
          <div className="relative z-10 mx-auto max-w-[1060px] px-5 sm:px-8">
            <div className="max-w-[780px] rounded-2xl bg-[#F4F3EE] px-7 py-9 sm:px-12 sm:py-12 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B83D27]">
                IN PROGRESS
              </p>
              <h1
                className="mt-3 font-bold leading-[1.04] tracking-[-0.04em] text-[#161616] text-[clamp(2.25rem,5.5vw,3.75rem)]"
                style={DISPLAY_FONT}
              >
                {title}
              </h1>
              <div className="mt-5 h-[2.5px] w-14 bg-[#D4442C]" />
              <p className="mt-5 max-w-[600px] text-[15px] leading-[1.65] text-[#45433E]">
                {description ??
                  `The ${title} page is currently being prepared. In the meantime, you can explore the live resources below or book a demo with our team.`}
              </p>
              <div className="mt-7 flex flex-wrap items-center gap-3">
                {recommendedLinks.map((link, index) => (
                  <Link
                    key={link.href}
                    href={link.href}
                    className={
                      index === 0
                        ? "inline-flex items-center justify-center rounded-full bg-[#161616] px-5 py-2.5 text-[13px] font-semibold text-white transition-colors hover:bg-[#2A2927]"
                        : "inline-flex items-center justify-center rounded-full border border-black/15 bg-white px-5 py-2.5 text-[13px] font-semibold text-[#161616] transition-colors hover:bg-black/5"
                    }
                  >
                    {link.label}
                  </Link>
                ))}
                <a
                  href={DEMO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center rounded-full border border-[#D4442C]/35 bg-white px-5 py-2.5 text-[13px] font-semibold text-[#B83D27] transition-colors hover:bg-[#D4442C]/5"
                >
                  Book a Demo
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>
      <LandingFooter />
    </div>
  );
}
