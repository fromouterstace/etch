import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { ensureTenantGoogleTagLoaded } from "@/lib/gtm";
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
  Maximize2,
  X,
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
  photoUrl?: string | null;
  photoUrls?: string[];
};

type PublicInventoryPayload = {
  organizationSlug?: string;
  companyName: string;
  companyLogoUrl?: string | null;
  companyWebsiteUrl: string;
  googleTagId?: string | null;
  updatedAt: string;
  totalAvailableSlabs: number;
  totalSqFt: number;
  storefronts?: PublicStorefront[];
  slabs: PublicSlab[];
};

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

function filterOnsiteSlabs(
  slabs: PublicInventoryPayload["slabs"],
  filters: { search: string; selectedStorefront: string; selectedClass: string; selectedFinish: string },
) {
  const q = filters.search.trim().toLowerCase();
  return slabs.filter((s) => {
    if (filters.selectedStorefront !== "all" && (s.storefrontSiteKey ?? "2") !== filters.selectedStorefront) return false;
    if (filters.selectedClass !== "all" && s.stoneClassName !== filters.selectedClass) return false;
    if (filters.selectedFinish !== "all" && s.finishName !== filters.selectedFinish) return false;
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
}

function OnsiteTopBar({
  companyName,
  companyLogoUrl,
  companyWebsiteUrl,
  locationContainersLabel,
}: {
  companyName: string;
  companyLogoUrl: string | null;
  companyWebsiteUrl: string;
  locationContainersLabel: string;
}) {
  return (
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
            <div className="font-semibold text-sm sm:text-base tracking-tight truncate">{companyName}</div>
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
  );
}

function OnsiteFilterSection({
  search,
  setSearch,
  stoneClasses,
  selectedClass,
  setSelectedClass,
  finishes,
  selectedFinish,
  setSelectedFinish,
}: {
  search: string;
  setSearch: (v: string) => void;
  stoneClasses: string[];
  selectedClass: string;
  setSelectedClass: (v: string) => void;
  finishes: string[];
  selectedFinish: string;
  setSelectedFinish: (v: string) => void;
}) {
  return (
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
  );
}

function OnsiteEmptyState({
  hasAnySlabs,
  locationContainersLabel,
  companyName,
  companyWebsiteUrl,
  onReset,
}: {
  hasAnySlabs: boolean;
  locationContainersLabel: string;
  companyName: string;
  companyWebsiteUrl: string;
  onReset: () => void;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-black/15 bg-white p-12 text-center space-y-3">
      <Layers className="h-8 w-8 mx-auto text-[#8a8277]" />
      <h2 className="text-base font-semibold">
        {!hasAnySlabs ? "New showroom slabs are being prepared" : "No slabs match your current filters"}
      </h2>
      <p className="text-xs text-[#666057] max-w-md mx-auto">
        {!hasAnySlabs
          ? `Slabs appear here automatically the moment they are placed in a retail storefront bay inside ${locationContainersLabel}. Visit ${companyName} to inquire about incoming arrivals.`
          : "Try clearing your search or switching storefront location, stone class, and finish filters."}
      </p>
      <div className="pt-2 flex items-center justify-center gap-2">
        {hasAnySlabs && (
          <Button variant="outline" size="sm" onClick={onReset}>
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
  );
}

function OnsiteStorefrontTabs({
  storefronts,
  totalCount,
  selectedStorefront,
  onSelect,
}: {
  storefronts: PublicInventoryPayload["storefronts"];
  totalCount: number;
  selectedStorefront: string;
  onSelect: (siteKey: string) => void;
}) {
  return (
    <section className="flex flex-wrap items-center gap-2" data-testid="filter-storefront-locations">
      <span className="text-xs font-medium text-[#666057] mr-1 flex items-center gap-1">
        <MapPin className="h-3.5 w-3.5" />
        Retail Storefronts:
      </span>
      <button
        type="button"
        onClick={() => onSelect("all")}
        data-testid="button-storefront-all"
        className={cn(
          "px-3 py-1.5 rounded-full text-xs font-medium border transition-colors",
          selectedStorefront === "all"
            ? "bg-[#171614] text-white border-[#171614]"
            : "bg-white text-[#5c564e] border-black/15 hover:bg-black/5",
        )}
      >
        All Locations ({totalCount})
      </button>
      {(storefronts ?? []).map((sf) => (
        <button
          key={sf.siteKey}
          type="button"
          onClick={() => onSelect(sf.siteKey)}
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
  );
}

function OnsiteSlabCard({
  slab,
  companyName,
  companyWebsiteUrl,
}: {
  slab: PublicInventoryPayload["slabs"][number];
  companyName: string;
  companyWebsiteUrl: string;
}) {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const inquiryUrl = `${companyWebsiteUrl.replace(/\/$/, "")}/?slab=${encodeURIComponent(slab.qbrSlabId)}`;
  const resolvedPhotoUrl = slab.photoUrl ? apiUrl(slab.photoUrl) : null;
  return (
    <article
      data-testid={`public-slab-card-${slab.id}`}
      className="rounded-xl border border-black/10 bg-white overflow-hidden flex flex-col justify-between hover:shadow-md transition-shadow"
    >
      {resolvedPhotoUrl && (
        <button
          type="button"
          onClick={() => setLightboxOpen(true)}
          className="group relative aspect-[16/10] w-full overflow-hidden bg-[#171614] border-b border-black/10 text-left cursor-pointer"
          data-testid={`public-slab-photo-${slab.id}`}
        >
          <img
            src={resolvedPhotoUrl}
            alt={`${slab.speciesName} (${slab.finishName}) — ${slab.qbrBundleId ?? slab.qbrSlabId}`}
            loading="lazy"
            className="h-full w-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
          />
          <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[10px] font-medium text-white backdrop-blur-sm opacity-90 group-hover:opacity-100">
            <Maximize2 className="h-3 w-3" />
            Inspect slab
          </span>
        </button>
      )}

      <div className="p-5 flex-1 flex flex-col justify-between gap-4">
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-[#787168] font-medium">
                {slab.stoneClassName} · {slab.finishName}
              </div>
              <h2 className="text-lg font-semibold tracking-tight text-[#171614] mt-0.5">{slab.speciesName}</h2>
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
      </div>

      {lightboxOpen && resolvedPhotoUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          onClick={() => setLightboxOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={`${slab.speciesName} slab photo`}
        >
          <div
            className="relative max-w-5xl w-full rounded-xl bg-[#171614] overflow-hidden shadow-2xl border border-white/15"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 text-white border-b border-white/10">
              <div className="min-w-0">
                <div className="text-sm font-semibold truncate">
                  {slab.speciesName} · {slab.finishName}
                </div>
                <div className="text-xs text-white/70 font-mono truncate">
                  {slab.qbrSlabId} · Den {slab.denCode} · {slab.lengthIn}&quot; × {slab.widthIn}&quot; ({slab.sqFt.toFixed(1)} ft²)
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLightboxOpen(false)}
                className="rounded-lg p-1.5 text-white/80 hover:text-white hover:bg-white/10"
                aria-label="Close photo"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={resolvedPhotoUrl}
              alt={`${slab.speciesName} — ${slab.qbrSlabId}`}
              className="w-full max-h-[80vh] object-contain bg-black"
            />
          </div>
        </div>
      )}
    </article>
  );
}

function OnsiteFooter({
  companyName,
  companyWebsiteUrl,
  locationContainersLabel,
  showEmbed,
  onToggleEmbed,
  copied,
  embedSnippet,
  onCopyEmbed,
}: {
  companyName: string;
  companyWebsiteUrl: string;
  locationContainersLabel: string;
  showEmbed: boolean;
  onToggleEmbed: () => void;
  copied: boolean;
  embedSnippet: string;
  onCopyEmbed: () => void;
}) {
  return (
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
              onClick={onToggleEmbed}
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
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={onCopyEmbed}>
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
  );
}

function OnsiteResultsArea({
  isLoading,
  isError,
  refetch,
  slabs,
  filtered,
  locationContainersLabel,
  companyName,
  companyWebsiteUrl,
  onReset,
}: {
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
  slabs: PublicInventoryPayload["slabs"];
  filtered: PublicInventoryPayload["slabs"];
  locationContainersLabel: string;
  companyName: string;
  companyWebsiteUrl: string;
  onReset: () => void;
}) {
  if (isLoading) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-52 rounded-xl border border-black/10 bg-white animate-pulse" />
        ))}
      </div>
    );
  }
  if (isError) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center space-y-3">
        <p className="text-sm text-red-800">Unable to load live showroom inventory right now.</p>
        <Button variant="outline" size="sm" onClick={refetch}>
          Try again
        </Button>
      </div>
    );
  }
  if (filtered.length === 0) {
    return (
      <OnsiteEmptyState
        hasAnySlabs={slabs.length > 0}
        locationContainersLabel={locationContainersLabel}
        companyName={companyName}
        companyWebsiteUrl={companyWebsiteUrl}
        onReset={onReset}
      />
    );
  }
  return (
    <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4" data-testid="grid-public-slabs">
      {filtered.map((slab) => (
        <OnsiteSlabCard
          key={slab.id}
          slab={slab}
          companyName={companyName}
          companyWebsiteUrl={companyWebsiteUrl}
        />
      ))}
    </section>
  );
}

function buildOnsiteEmbedSnippet(resolvedSlug: string, companyName: string) {
  const showroomPath = `/showroom/${resolvedSlug}`;
  const embedSrc =
    typeof window !== "undefined"
      ? `${window.location.origin}${apiUrl(showroomPath)}?embed=1`
      : `${showroomPath}?embed=1`;
  return `<iframe src="${embedSrc}" title="${companyName} On-Site Stone Inventory" width="100%" height="900" style="border:0;border-radius:12px;" loading="lazy"></iframe>`;
}

function deriveOnsiteViewMeta(data: PublicInventoryPayload | undefined, normalizedSlug: string) {
  const slabs = data?.slabs ?? [];
  const storefronts = data?.storefronts ?? [];
  const resolvedSlug = data?.organizationSlug || normalizedSlug || "tcf";
  const companyName = data?.companyName ?? "Showroom";
  return {
    slabs,
    storefronts,
    hasMultipleStorefronts: storefronts.length > 1,
    locationContainersLabel:
      storefronts.length > 0
        ? storefronts.map((sf) => `${sf.locationContainer} (${sf.code})`).join(" · ")
        : "2.0.3",
    companyName,
    companyLogoUrl: data?.companyLogoUrl ?? null,
    companyWebsiteUrl: data?.companyWebsiteUrl ?? "",
    embedSnippet: buildOnsiteEmbedSnippet(resolvedSlug, companyName),
  };
}

function OnsiteHeroBanner({
  companyName,
  totalAvailableSlabs,
  totalSqFt,
}: {
  companyName: string;
  totalAvailableSlabs: number;
  totalSqFt: number;
}) {
  return (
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
            {totalAvailableSlabs}
          </div>
        </div>
        <div className="rounded-xl border border-black/10 bg-[#f7f5f0] px-4 py-3">
          <div className="text-[11px] uppercase tracking-wider text-[#666057]">Total Surface</div>
          <div className="mt-1 font-mono text-2xl font-bold">
            {totalSqFt.toFixed(0)} <span className="text-xs font-normal text-[#666057]">ft²</span>
          </div>
        </div>
      </div>
    </section>
  );
}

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

  useEffect(() => {
    ensureTenantGoogleTagLoaded(data?.googleTagId);
  }, [data?.googleTagId]);

  const {
    slabs,
    storefronts,
    hasMultipleStorefronts,
    locationContainersLabel,
    companyName,
    companyLogoUrl,
    companyWebsiteUrl,
    embedSnippet,
  } = deriveOnsiteViewMeta(data, normalizedSlug);

  const stoneClasses = useMemo(
    () => Array.from(new Set(slabs.map((s) => s.stoneClassName))).sort(),
    [slabs],
  );
  const finishes = useMemo(
    () => Array.from(new Set(slabs.map((s) => s.finishName))).sort(),
    [slabs],
  );

  const filtered = useMemo(
    () => filterOnsiteSlabs(slabs, { search, selectedStorefront, selectedClass, selectedFinish }),
    [slabs, search, selectedStorefront, selectedClass, selectedFinish],
  );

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
        <OnsiteTopBar
          companyName={companyName}
          companyLogoUrl={companyLogoUrl}
          companyWebsiteUrl={companyWebsiteUrl}
          locationContainersLabel={locationContainersLabel}
        />
      )}

      <main className="flex-1 mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <OnsiteHeroBanner
          companyName={companyName}
          totalAvailableSlabs={data?.totalAvailableSlabs ?? 0}
          totalSqFt={data?.totalSqFt ?? 0}
        />

        {hasMultipleStorefronts && (
          <OnsiteStorefrontTabs
            storefronts={storefronts}
            totalCount={slabs.length}
            selectedStorefront={selectedStorefront}
            onSelect={setSelectedStorefront}
          />
        )}

        <OnsiteFilterSection
          search={search}
          setSearch={setSearch}
          stoneClasses={stoneClasses}
          selectedClass={selectedClass}
          setSelectedClass={setSelectedClass}
          finishes={finishes}
          selectedFinish={selectedFinish}
          setSelectedFinish={setSelectedFinish}
        />

        <OnsiteResultsArea
          isLoading={isLoading}
          isError={isError}
          refetch={() => void refetch()}
          slabs={slabs}
          filtered={filtered}
          locationContainersLabel={locationContainersLabel}
          companyName={companyName}
          companyWebsiteUrl={companyWebsiteUrl}
          onReset={() => {
            setSearch("");
            setSelectedStorefront("all");
            setSelectedClass("all");
            setSelectedFinish("all");
          }}
        />
      </main>

      {!isEmbed && (
        <OnsiteFooter
          companyName={companyName}
          companyWebsiteUrl={companyWebsiteUrl}
          locationContainersLabel={locationContainersLabel}
          showEmbed={showEmbed}
          onToggleEmbed={() => setShowEmbed((v) => !v)}
          copied={copied}
          embedSnippet={embedSnippet}
          onCopyEmbed={() => void copyEmbed()}
        />
      )}
    </div>
  );
}
