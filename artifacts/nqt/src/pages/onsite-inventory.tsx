import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  ExternalLink,
  Globe,
  Search,
  Layers,
  MapPin,
  Ruler,
  Copy,
  Check,
  Sparkles,
  Code2,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { usd } from "@/lib/fmt";
import { cn } from "@/lib/utils";

type PublicStorefront = {
  siteKey: string;
  code: string;
  name: string;
  zoneCount: number;
  baysPerZone: number;
  locationContainer: string;
  availableSlabs: number;
};

type PublicSlab = {
  id: number;
  qbrSlabId: string;
  qbrBundleId?: string | null;
  denCode: string;
  storefrontSiteKey?: string;
  storefrontCode?: string;
  storefrontName?: string;
  locationContainer?: string;
  stoneClassName: string;
  speciesName: string;
  finishName: string;
  countryOfOrigin?: string | null;
  lengthIn: number;
  widthIn: number;
  sqFt: number;
  salesQuotePrice: number | null;
};

type PublicInventoryPayload = {
  organizationSlug?: string;
  companyName: string;
  companyLogoUrl?: string | null;
  companyWebsiteUrl: string;
  updatedAt: string;
  totalAvailableSlabs: number;
  totalSqFt: number;
  storefronts?: PublicStorefront[];
  slabs: PublicSlab[];
};

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

export default function OnsiteInventory({ slug }: { slug?: string } = {}) {
  const isEmbed =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("embed") === "1";

  const [search, setSearch] = useState("");
  const [selectedStorefront, setSelectedStorefront] = useState("all");
  const [selectedClass, setSelectedClass] = useState("all");
  const [selectedFinish, setSelectedFinish] = useState("all");
  const [showEmbed, setShowEmbed] = useState(false);
  const [copied, setCopied] = useState(false);

  const normalizedSlug = slug?.trim().toLowerCase() || "";
  const endpoint = normalizedSlug
    ? `/api/public/showroom/${encodeURIComponent(normalizedSlug)}`
    : "/api/public/onsite-inventory";

  const { data, isLoading, isError, refetch } = useQuery<PublicInventoryPayload>({
    queryKey: ["public-onsite-inventory", normalizedSlug || "default"],
    queryFn: async () => {
      const res = await fetch(apiUrl(endpoint));
      if (!res.ok) throw new Error(`Failed to load showroom inventory (HTTP ${res.status})`);
      return (await res.json()) as PublicInventoryPayload;
    },
    refetchInterval: 30_000,
  });

  const slabs = data?.slabs ?? [];
  const storefronts = data?.storefronts ?? [];
  const hasMultipleStorefronts = storefronts.length > 1;
  const locationContainersLabel =
    storefronts.length > 0
      ? storefronts.map((sf) => `${sf.locationContainer} (${sf.code})`).join(" · ")
      : "2.0.3";

  const stoneClasses = useMemo(
    () => Array.from(new Set(slabs.map((s) => s.stoneClassName))).sort(),
    [slabs],
  );
  const finishes = useMemo(
    () => Array.from(new Set(slabs.map((s) => s.finishName))).sort(),
    [slabs],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return slabs.filter((s) => {
      if (selectedStorefront !== "all" && (s.storefrontSiteKey ?? "2") !== selectedStorefront) return false;
      if (selectedClass !== "all" && s.stoneClassName !== selectedClass) return false;
      if (selectedFinish !== "all" && s.finishName !== selectedFinish) return false;
      if (!q) return true;
      return [
        s.speciesName,
        s.stoneClassName,
        s.finishName,
        s.countryOfOrigin ?? "",
        s.qbrSlabId,
        s.qbrBundleId ?? "",
        s.denCode,
        s.storefrontName ?? "",
        s.storefrontCode ?? "",
        s.storefrontSiteKey ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [slabs, search, selectedStorefront, selectedClass, selectedFinish]);

  const resolvedSlug = data?.organizationSlug || normalizedSlug || "tcf";
  const companyName = data?.companyName ?? "Showroom";
  const companyLogoUrl = data?.companyLogoUrl ?? null;
  const companyWebsiteUrl = data?.companyWebsiteUrl ?? "";
  const showroomPath = `/showroom/${resolvedSlug}`;
  const embedSrc =
    typeof window !== "undefined"
      ? `${window.location.origin}${apiUrl(showroomPath)}?embed=1`
      : `${showroomPath}?embed=1`;
  const embedSnippet = `<iframe src="${embedSrc}" title="${companyName} On-Site Stone Inventory" width="100%" height="900" style="border:0;border-radius:12px;" loading="lazy"></iframe>`;

  const copyEmbed = async () => {
    try {
      await navigator.clipboard.writeText(embedSnippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f7f5f0] text-[#171614] flex flex-col">
      {!isEmbed && (
        <header className="sticky top-0 z-20 border-b border-black/10 bg-[#f7f5f0]/95 backdrop-blur">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              {companyLogoUrl ? (
                <img
                  src={companyLogoUrl}
                  alt={companyName}
                  className="h-9 w-9 rounded-lg object-contain bg-white border border-black/10 p-1 shrink-0"
                />
              ) : (
                <div className="h-9 w-9 rounded-lg bg-[#171614] text-[#f7f5f0] flex items-center justify-center font-mono text-xs font-bold shrink-0">
                  etch
                </div>
              )}
              <div className="min-w-0">
                <div className="font-semibold text-sm sm:text-base tracking-tight truncate">
                  {companyName}
                </div>
                <div className="text-[11px] text-[#666057] truncate">
                  Live On-Site Showroom Inventory · {locationContainersLabel}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <a
                href={companyWebsiteUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="link-company-website"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#171614] px-3.5 py-2 text-xs font-medium text-[#f7f5f0] hover:bg-black/85 transition-colors"
              >
                Visit Company Website
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
              <Link
                href="/login"
                className="hidden sm:inline-flex items-center rounded-lg border border-black/15 bg-white px-3 py-2 text-xs font-medium text-[#171614] hover:bg-black/5 transition-colors"
              >
                Team Login
              </Link>
            </div>
          </div>
        </header>
      )}

      <main className="flex-1 mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <section className="rounded-2xl border border-black/10 bg-white p-6 sm:p-8 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-[11px] font-medium text-emerald-800">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Live Showroom Availability
            </div>
            <h1 className="text-2xl sm:text-4xl font-semibold tracking-tight text-[#171614]">
              On-Site Natural Stone Slabs
            </h1>
            <p className="text-sm text-[#5c564e] leading-relaxed">
              Every slab below is physically on the {companyName} showroom floor and currently available for viewing and quoting. Reserved or in-transit slabs are automatically excluded.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 shrink-0">
            <div className="rounded-xl border border-black/10 bg-[#f7f5f0] px-4 py-3">
              <div className="text-[11px] uppercase tracking-wider text-[#666057]">Available Slabs</div>
              <div className="mt-1 font-mono text-2xl font-bold" data-testid="text-public-slab-count">
                {data?.totalAvailableSlabs ?? 0}
              </div>
            </div>
            <div className="rounded-xl border border-black/10 bg-[#f7f5f0] px-4 py-3">
              <div className="text-[11px] uppercase tracking-wider text-[#666057]">Total Surface</div>
              <div className="mt-1 font-mono text-2xl font-bold">
                {(data?.totalSqFt ?? 0).toFixed(0)} <span className="text-xs font-normal text-[#666057]">ft²</span>
              </div>
            </div>
          </div>
        </section>

        {hasMultipleStorefronts && (
          <section className="flex flex-wrap items-center gap-2" data-testid="filter-storefront-locations">
            <span className="text-xs font-medium text-[#666057] mr-1 flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5" />
              Retail Storefronts:
            </span>
            <button
              type="button"
              onClick={() => setSelectedStorefront("all")}
              data-testid="button-storefront-all"
              className={cn(
                "px-3 py-1.5 rounded-full text-xs font-medium border transition-colors",
                selectedStorefront === "all"
                  ? "bg-[#171614] text-white border-[#171614]"
                  : "bg-white text-[#5c564e] border-black/15 hover:bg-black/5",
              )}
            >
              All Locations ({slabs.length})
            </button>
            {storefronts.map((sf) => (
              <button
                key={sf.siteKey}
                type="button"
                onClick={() => setSelectedStorefront(sf.siteKey)}
                data-testid={`button-storefront-${sf.siteKey}`}
                className={cn(
                  "px-3 py-1.5 rounded-full text-xs font-medium border transition-colors",
                  selectedStorefront === sf.siteKey
                    ? "bg-[#171614] text-white border-[#171614]"
                    : "bg-white text-[#5c564e] border-black/15 hover:bg-black/5",
                )}
              >
                <span className="font-mono font-semibold">{sf.siteKey}</span> · {sf.name} ({sf.availableSlabs})
              </button>
            ))}
          </section>
        )}

        <section className="flex flex-col md:flex-row md:items-center gap-3">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-[#787168] absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              data-testid="input-public-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search stone species, finish, slab or bundle ID, storefront location, or Den (e.g. Taj Mahal, 2A.1.0)"
              className="pl-9 bg-white border-black/15 rounded-lg h-10 text-sm"
            />
          </div>

          {stoneClasses.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedClass("all")}
                className={cn(
                  "px-3 py-1.5 rounded-full text-xs font-medium border transition-colors",
                  selectedClass === "all"
                    ? "bg-[#171614] text-white border-[#171614]"
                    : "bg-white text-[#5c564e] border-black/15 hover:bg-black/5",
                )}
              >
                All Stones
              </button>
              {stoneClasses.map((cls) => (
                <button
                  key={cls}
                  type="button"
                  onClick={() => setSelectedClass(cls)}
                  className={cn(
                    "px-3 py-1.5 rounded-full text-xs font-medium border transition-colors",
                    selectedClass === cls
                      ? "bg-[#171614] text-white border-[#171614]"
                      : "bg-white text-[#5c564e] border-black/15 hover:bg-black/5",
                  )}
                >
                  {cls}
                </button>
              ))}
            </div>
          )}

          {finishes.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedFinish("all")}
                className={cn(
                  "px-2.5 py-1.5 rounded-full text-xs font-medium border transition-colors",
                  selectedFinish === "all"
                    ? "bg-[#171614]/10 text-[#171614] border-black/25"
                    : "bg-white text-[#5c564e] border-black/15 hover:bg-black/5",
                )}
              >
                Any Finish
              </button>
              {finishes.map((fin) => (
                <button
                  key={fin}
                  type="button"
                  onClick={() => setSelectedFinish(fin)}
                  className={cn(
                    "px-2.5 py-1.5 rounded-full text-xs font-medium border transition-colors",
                    selectedFinish === fin
                      ? "bg-[#171614]/10 text-[#171614] border-black/25"
                      : "bg-white text-[#5c564e] border-black/15 hover:bg-black/5",
                  )}
                >
                  {fin}
                </button>
              ))}
            </div>
          )}
        </section>

        {isLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-52 rounded-xl border border-black/10 bg-white animate-pulse" />
            ))}
          </div>
        ) : isError ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center space-y-3">
            <p className="text-sm text-red-800">Unable to load live showroom inventory right now.</p>
            <Button variant="outline" size="sm" onClick={() => void refetch()}>
              Try again
            </Button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-black/15 bg-white p-12 text-center space-y-3">
            <Layers className="h-8 w-8 mx-auto text-[#8a8277]" />
            <h2 className="text-base font-semibold">
              {slabs.length === 0
                ? "New showroom slabs are being prepared"
                : "No slabs match your current filters"}
            </h2>
            <p className="text-xs text-[#666057] max-w-md mx-auto">
              {slabs.length === 0
                ? `Slabs appear here automatically the moment they are placed in a retail storefront bay inside ${locationContainersLabel}. Visit ${companyName} to inquire about incoming arrivals.`
                : "Try clearing your search or switching storefront location, stone class, and finish filters."}
            </p>
            <div className="pt-2 flex items-center justify-center gap-2">
              {slabs.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSearch("");
                    setSelectedStorefront("all");
                    setSelectedClass("all");
                    setSelectedFinish("all");
                  }}
                >
                  Reset filters
                </Button>
              )}
              <a
                href={companyWebsiteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#171614] px-4 py-2 text-xs font-medium text-white hover:bg-black/85 transition-colors"
              >
                Contact {companyName}
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>
        ) : (
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4" data-testid="grid-public-slabs">
            {filtered.map((slab) => {
              const inquiryUrl = `${companyWebsiteUrl.replace(/\/$/, "")}/?slab=${encodeURIComponent(slab.qbrSlabId)}`;
              return (
                <article
                  key={slab.id}
                  data-testid={`public-slab-card-${slab.id}`}
                  className="rounded-xl border border-black/10 bg-white p-5 flex flex-col justify-between gap-4 hover:shadow-md transition-shadow"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[11px] uppercase tracking-wider text-[#787168] font-medium">
                          {slab.stoneClassName} · {slab.finishName}
                        </div>
                        <h2 className="text-lg font-semibold tracking-tight text-[#171614] mt-0.5">
                          {slab.speciesName}
                        </h2>
                      </div>
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#f7f5f0] border border-black/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#171614] shrink-0">
                        <MapPin className="h-3 w-3 text-[#666057]" />
                        Den {slab.denCode}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5" data-testid={`public-slab-location-${slab.id}`}>
                      {slab.storefrontName && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-medium text-emerald-900">
                          <MapPin className="h-3 w-3 text-emerald-700" />
                          Site {slab.storefrontSiteKey ?? "2"} · {slab.storefrontName}
                          {slab.storefrontCode ? ` (${slab.storefrontCode})` : ""}
                        </span>
                      )}
                      {slab.countryOfOrigin && (
                        <span
                          data-testid={`public-slab-origin-${slab.id}`}
                          className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-[11px] font-medium text-amber-900"
                        >
                          <Globe className="h-3 w-3 text-amber-700" />
                          Origin: {slab.countryOfOrigin}
                        </span>
                      )}
                      {slab.qbrBundleId && (
                        <span className="inline-flex items-center rounded-full bg-[#f7f5f0] border border-black/10 px-2 py-0.5 font-mono text-[10px] text-[#5c564e]">
                          Bundle {slab.qbrBundleId}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 rounded-lg bg-[#f7f5f0] p-3 text-xs">
                      <div>
                        <div className="text-[10px] uppercase tracking-wide text-[#787168] flex items-center gap-1">
                          <Ruler className="h-3 w-3" />
                          Dimensions
                        </div>
                        <div className="font-mono font-medium mt-0.5">
                          {slab.lengthIn}&quot; × {slab.widthIn}&quot;
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] uppercase tracking-wide text-[#787168]">Surface Area</div>
                        <div className="font-mono font-medium mt-0.5">{slab.sqFt.toFixed(1)} ft²</div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs pt-1">
                      <span className="font-mono text-[11px] text-[#666057]">{slab.qbrSlabId}</span>
                      <span className="font-mono text-sm font-bold text-[#171614]">
                        {slab.salesQuotePrice != null ? usd(slab.salesQuotePrice) : "Call for quote"}
                      </span>
                    </div>
                  </div>

                  <a
                    href={inquiryUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-black/15 bg-[#f7f5f0] px-3 py-2 text-xs font-medium text-[#171614] hover:bg-[#171614] hover:text-white transition-colors"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Inquire on {companyName}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </article>
              );
            })}
          </section>
        )}
      </main>

      {!isEmbed && (
        <footer className="border-t border-black/10 bg-white mt-12">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#666057]">
              <div>
                <span className="font-semibold text-[#171614]">{companyName}</span> · Live showroom inventory powered by{" "}
                <span className="font-mono font-semibold text-[#171614]">etch</span>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowEmbed((v) => !v)}
                  className="inline-flex items-center gap-1 text-[#171614] hover:underline font-medium"
                >
                  <Code2 className="h-3.5 w-3.5" />
                  {showEmbed ? "Hide website embed code" : "Embed on company website"}
                </button>
                <a
                  href={companyWebsiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[#171614] hover:underline font-medium"
                >
                  {companyWebsiteUrl.replace(/^https?:\/\//, "")}
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>

            {showEmbed && (
              <div className="rounded-lg border border-black/10 bg-[#f7f5f0] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[#171614]">
                    Drop this iframe onto your company website to show live Retail Storefront Dens ({locationContainersLabel}):
                  </span>
                  <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void copyEmbed()}>
                    {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? "Copied" : "Copy embed"}
                  </Button>
                </div>
                <pre className="overflow-x-auto rounded bg-white border border-black/10 p-2 font-mono text-[11px] text-[#171614]">
                  {embedSnippet}
                </pre>
              </div>
            )}
          </div>
        </footer>
      )}
    </div>
  );
}
