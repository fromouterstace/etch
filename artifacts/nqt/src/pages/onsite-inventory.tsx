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
  bundleId?: number;
  qbrSlabId: string;
  qbrBundleId?: string | null;
  bundleAvailableSlabCount?: number;
  denCode: string;
  storefrontSiteKey?: string;
  storefrontCode?: string;
  storefrontName?: string;
  locationContainer?: string;
  stoneClassName: string;
  speciesName: string;
  finishName: string;
  countryOfOrigin?: string | null;
  thicknessCm?: number | null;
  lengthIn: number;
  widthIn: number;
  sqFt: number;
  salesQuotePrice: number | null;
  priceLabel?: string;
  photoUrl?: string | null;
  photoUrls?: string[];
};

type PublicBundleGroup = {
  key: string;
  lead: PublicSlab;
  slabs: PublicSlab[];
  totalSqFt: number;
  thicknessCm: number | null;
  denCodes: string[];
};

function groupPublicSlabsByBundle(slabs: PublicSlab[]): PublicBundleGroup[] {
  const byKey = new Map<string, PublicSlab[]>();
  for (const slab of slabs) {
    const key = slab.qbrBundleId ?? (slab.bundleId != null ? `bundle-${slab.bundleId}` : `slab-${slab.id}`);
    const list = byKey.get(key);
    if (list) list.push(slab);
    else byKey.set(key, [slab]);
  }
  return Array.from(byKey.entries()).map(([key, groupSlabs]) => {
    const lead = groupSlabs[0]!;
    const totalSqFt = Math.round(groupSlabs.reduce((sum, s) => sum + s.sqFt, 0) * 10) / 10;
    const thicknessCm = groupSlabs.find((s) => s.thicknessCm != null)?.thicknessCm ?? null;
    const denCodes = Array.from(new Set(groupSlabs.map((s) => s.denCode)));
    return { key, lead, slabs: groupSlabs, totalSqFt, thicknessCm, denCodes };
  });
}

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

function matchesOnsiteSearch(s: PublicSlab, q: string): boolean {
  if (!q) return true;
  const thicknessTokens = s.thicknessCm != null ? `${s.thicknessCm} cm ${s.thicknessCm}cm` : "";
  return [
    s.speciesName,
    s.stoneClassName,
    s.finishName,
    thicknessTokens,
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
}

function filterOnsiteSlabs(
  slabs: PublicInventoryPayload["slabs"],
  filters: {
    search: string;
    selectedStorefront: string;
    selectedClass: string;
    selectedFinish: string;
    selectedThickness: string;
    selectedOrigin: string;
  },
) {
  const q = filters.search.trim().toLowerCase();
  return slabs.filter((s) => {
    if (filters.selectedStorefront !== "all" && (s.storefrontSiteKey ?? "2") !== filters.selectedStorefront) return false;
    if (filters.selectedClass !== "all" && s.stoneClassName !== filters.selectedClass) return false;
    if (filters.selectedFinish !== "all" && s.finishName !== filters.selectedFinish) return false;
    if (filters.selectedThickness !== "all" && String(s.thicknessCm ?? "") !== filters.selectedThickness) return false;
    if (filters.selectedOrigin !== "all" && (s.countryOfOrigin ?? "") !== filters.selectedOrigin) return false;
    return matchesOnsiteSearch(s, q);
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

function FilterPillGroup({
  allLabel,
  options,
  selected,
  onSelect,
  formatOption,
  testIdPrefix,
}: {
  allLabel: string;
  options: string[];
  selected: string;
  onSelect: (v: string) => void;
  formatOption?: (v: string) => string;
  testIdPrefix: string;
}) {
  if (options.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        onClick={() => onSelect("all")}
        data-testid={`${testIdPrefix}-all`}
        className={cn(
          "px-3 py-1.5 rounded-full text-xs font-medium border transition-colors cursor-pointer",
          selected === "all"
            ? "bg-[#171614] text-white border-[#171614]"
            : "bg-white text-[#5c564e] border-black/15 hover:bg-black/5",
        )}
      >
        {allLabel}
      </button>
      {options.map((opt) => (
        <button
          key={opt}
          type="button"
          onClick={() => onSelect(opt)}
          data-testid={`${testIdPrefix}-${opt}`}
          className={cn(
            "px-3 py-1.5 rounded-full text-xs font-medium border transition-colors cursor-pointer",
            selected === opt
              ? "bg-[#171614] text-white border-[#171614]"
              : "bg-white text-[#5c564e] border-black/15 hover:bg-black/5",
          )}
        >
          {formatOption ? formatOption(opt) : opt}
        </button>
      ))}
    </div>
  );
}

function OnsiteFilterSection({
  search,
  setSearch,
  stoneClasses,
  selectedClass,
  setSelectedClass,
  thicknesses,
  selectedThickness,
  setSelectedThickness,
  origins,
  selectedOrigin,
  setSelectedOrigin,
  finishes,
  selectedFinish,
  setSelectedFinish,
}: {
  search: string;
  setSearch: (v: string) => void;
  stoneClasses: string[];
  selectedClass: string;
  setSelectedClass: (v: string) => void;
  thicknesses: string[];
  selectedThickness: string;
  setSelectedThickness: (v: string) => void;
  origins: string[];
  selectedOrigin: string;
  setSelectedOrigin: (v: string) => void;
  finishes: string[];
  selectedFinish: string;
  setSelectedFinish: (v: string) => void;
}) {
  return (
    <section className="space-y-2.5">
      <div className="space-y-1.5">
        <label
          htmlFor="onsite-inventory-search"
          className="block text-xs font-medium text-[#5c564e]"
        >
          Search on-site inventory
        </label>
        <div className="relative flex-1">
          <Search
            aria-hidden="true"
            className="h-4 w-4 text-[#787168] absolute left-3 top-1/2 -translate-y-1/2"
          />
          <Input
            id="onsite-inventory-search"
            data-testid="input-public-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search stone class, species, finish, thickness (3 cm), country of origin (Brazil), slab/bundle ID, or Den"
            className="pl-9 bg-white border-black/15 rounded-lg h-10 text-sm"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <FilterPillGroup
          allLabel="All Stone Classes"
          options={stoneClasses}
          selected={selectedClass}
          onSelect={setSelectedClass}
          testIdPrefix="filter-stone-class"
        />
        <FilterPillGroup
          allLabel="All Thicknesses"
          options={thicknesses}
          selected={selectedThickness}
          onSelect={setSelectedThickness}
          formatOption={(v) => `${v} cm`}
          testIdPrefix="filter-thickness"
        />
        <FilterPillGroup
          allLabel="All Origins"
          options={origins}
          selected={selectedOrigin}
          onSelect={setSelectedOrigin}
          testIdPrefix="filter-origin"
        />
        {finishes.length > 1 && (
          <FilterPillGroup
            allLabel="Any Finish"
            options={finishes}
            selected={selectedFinish}
            onSelect={setSelectedFinish}
            testIdPrefix="filter-finish"
          />
        )}
      </div>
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

function BundleDetailsModal({
  group,
  resolvedPhotoUrl,
  companyName,
  companyWebsiteUrl,
  onClose,
}: {
  group: PublicBundleGroup;
  resolvedPhotoUrl: string | null;
  companyName: string;
  companyWebsiteUrl: string;
  onClose: () => void;
}) {
  const { lead, slabs, totalSqFt, thicknessCm } = group;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${lead.speciesName} bundle details`}
      data-testid={`modal-bundle-details-${lead.id}`}
    >
      <div
        className="relative max-w-4xl w-full max-h-[90vh] flex flex-col rounded-2xl bg-[#f7f5f0] text-[#171614] overflow-hidden shadow-2xl border border-black/15"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 px-5 py-4 bg-white border-b border-black/10">
          <div className="min-w-0 space-y-0.5">
            <div className="text-[11px] uppercase tracking-wider text-[#787168] font-medium">
              {lead.stoneClassName} · {lead.finishName}
              {thicknessCm != null ? ` · ${thicknessCm} cm` : ""}
            </div>
            <h3 className="text-lg font-semibold tracking-tight truncate">{lead.speciesName}</h3>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#5c564e] font-mono">
              {lead.qbrBundleId && <span>Bundle {lead.qbrBundleId}</span>}
              <span>· {slabs.length} {slabs.length === 1 ? "slab" : "slabs"} available</span>
              <span>· {totalSqFt.toFixed(1)} ft² total</span>
              {lead.countryOfOrigin && <span>· Origin: {lead.countryOfOrigin}</span>}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#5c564e] hover:text-[#171614] hover:bg-black/5 shrink-0"
            aria-label="Close bundle details"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-5">
          {resolvedPhotoUrl && (
            <div className="rounded-xl overflow-hidden bg-black border border-black/15">
              <img
                src={resolvedPhotoUrl}
                alt={`${lead.speciesName} — ${lead.qbrBundleId ?? lead.qbrSlabId}`}
                className="w-full max-h-[45vh] object-contain bg-black"
              />
            </div>
          )}

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[#5c564e]">
                Available Individual Slabs in This Bundle ({slabs.length})
              </h4>
              {lead.storefrontName && (
                <span className="text-xs text-emerald-800 font-medium">
                  Site {lead.storefrontSiteKey ?? "2"} · {lead.storefrontName}
                </span>
              )}
            </div>

            <div className="divide-y divide-black/10 rounded-xl border border-black/10 bg-white overflow-hidden">
              {slabs.map((s) => {
                const slabInquiryUrl = `${companyWebsiteUrl.replace(/\/$/, "")}/?slab=${encodeURIComponent(s.qbrSlabId)}`;
                return (
                  <div
                    key={s.id}
                    data-testid={`bundle-detail-slab-${s.id}`}
                    className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-[#f7f5f0]/70 transition-colors"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-[#171614]">{s.qbrSlabId}</span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#f7f5f0] border border-black/10 px-2 py-0.5 font-mono text-[10px] font-semibold">
                          <MapPin className="h-2.5 w-2.5 text-[#666057]" />
                          Den {s.denCode}
                        </span>
                        {s.thicknessCm != null && (
                          <span className="inline-flex items-center rounded-full bg-stone-100 border border-black/10 px-2 py-0.5 font-mono text-[10px] font-medium">
                            {s.thicknessCm} cm
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-[#666057] flex flex-wrap gap-3">
                        <span>{s.lengthIn}&quot; × {s.widthIn}&quot;</span>
                        <span>{s.sqFt.toFixed(1)} ft²</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono text-sm font-bold text-[#171614]">
                        {s.salesQuotePrice != null ? usd(s.salesQuotePrice) : s.priceLabel ?? "Call for quote"}
                      </span>
                      <a
                        href={slabInquiryUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg bg-[#171614] px-3 py-1.5 text-[11px] font-medium text-white hover:bg-black/85 transition-colors"
                      >
                        Inquire on {companyName}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function formatBundlePriceLabel(slabs: PublicSlab[]): string {
  const prices = slabs.map((s) => s.salesQuotePrice).filter((p): p is number => p != null);
  if (prices.length === 0) return slabs[0]?.priceLabel ?? "Call for quote";
  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  return maxPrice > minPrice ? `From ${usd(minPrice)}` : usd(minPrice);
}

function OnsiteBundlePhotoHeader({
  lead,
  resolvedPhotoUrl,
  availableCount,
  thicknessCm,
  onOpen,
}: {
  lead: PublicSlab;
  resolvedPhotoUrl: string | null;
  availableCount: number;
  thicknessCm: number | null;
  onOpen: () => void;
}) {
  if (!resolvedPhotoUrl) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group relative aspect-[16/10] w-full overflow-hidden bg-[#171614] border-b border-black/10 text-left cursor-pointer"
      data-testid={`public-slab-photo-${lead.id}`}
    >
      <img
        src={resolvedPhotoUrl}
        alt={`${lead.speciesName} (${lead.finishName}) — ${lead.qbrBundleId ?? lead.qbrSlabId}`}
        loading="lazy"
        className="h-full w-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
      />
      <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 rounded-full bg-black/75 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-sm">
        <Layers className="h-3 w-3" />
        {availableCount} {availableCount === 1 ? "slab" : "slabs"} available
      </span>
      {thicknessCm != null && (
        <span className="absolute top-2.5 right-2.5 inline-flex items-center rounded-full bg-white/95 px-2.5 py-1 font-mono text-[11px] font-bold text-[#171614] shadow-sm">
          {thicknessCm} cm
        </span>
      )}
      <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[10px] font-medium text-white backdrop-blur-sm opacity-90 group-hover:opacity-100">
        <Maximize2 className="h-3 w-3" />
        Inspect &amp; view slabs
      </span>
    </button>
  );
}

function OnsiteBundleCard({
  group,
  companyName,
  companyWebsiteUrl,
}: {
  group: PublicBundleGroup;
  companyName: string;
  companyWebsiteUrl: string;
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const { lead, slabs, totalSqFt, thicknessCm, denCodes } = group;
  const resolvedPhotoUrl = lead.photoUrl ? apiUrl(lead.photoUrl) : null;
  const availableCount = slabs.length;
  const priceLabel = formatBundlePriceLabel(slabs);
  const denLabel = denCodes.length === 1 ? `Den ${denCodes[0]}` : `${denCodes.length} Dens`;
  const slabWord = availableCount === 1 ? "slab" : "slabs";

  return (
    <article
      data-testid={`public-slab-card-${lead.id}`}
      className="rounded-xl border border-black/10 bg-white overflow-hidden flex flex-col justify-between hover:shadow-md transition-shadow"
    >
      <OnsiteBundlePhotoHeader
        lead={lead}
        resolvedPhotoUrl={resolvedPhotoUrl}
        availableCount={availableCount}
        thicknessCm={thicknessCm}
        onOpen={() => setDetailsOpen(true)}
      />

      <div className="p-5 flex-1 flex flex-col justify-between gap-4">
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <button
              type="button"
              onClick={() => setDetailsOpen(true)}
              className="text-left group cursor-pointer"
            >
              <div className="text-[11px] uppercase tracking-wider text-[#787168] font-medium">
                {lead.stoneClassName} · {lead.finishName}
                {thicknessCm != null ? ` · ${thicknessCm} cm` : ""}
              </div>
              <h2 className="text-lg font-semibold tracking-tight text-[#171614] mt-0.5 group-hover:underline underline-offset-2">
                {lead.speciesName}
              </h2>
            </button>
            <span className="inline-flex items-center gap-1 rounded-full bg-[#f7f5f0] border border-black/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#171614] shrink-0">
              <MapPin className="h-3 w-3 text-[#666057]" />
              {denLabel}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5" data-testid={`public-slab-location-${lead.id}`}>
            {lead.storefrontName && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-medium text-emerald-900">
                <MapPin className="h-3 w-3 text-emerald-700" />
                Site {lead.storefrontSiteKey ?? "2"} · {lead.storefrontName}
                {lead.storefrontCode ? ` (${lead.storefrontCode})` : ""}
              </span>
            )}
            {lead.countryOfOrigin && (
              <span
                data-testid={`public-slab-origin-${lead.id}`}
                className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-[11px] font-medium text-amber-900"
              >
                <Globe className="h-3 w-3 text-amber-700" />
                Origin: {lead.countryOfOrigin}
              </span>
            )}
            {lead.qbrBundleId && (
              <span className="inline-flex items-center rounded-full bg-[#f7f5f0] border border-black/10 px-2 py-0.5 font-mono text-[10px] text-[#5c564e]">
                Bundle {lead.qbrBundleId}
              </span>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2 rounded-lg bg-[#f7f5f0] p-3 text-xs">
            <div>
              <div className="text-[10px] uppercase tracking-wide text-[#787168] flex items-center gap-1">
                <Ruler className="h-3 w-3" />
                Size
              </div>
              <div className="font-mono font-medium mt-0.5 text-[11px]">
                {lead.lengthIn}&quot; × {lead.widthIn}&quot;
              </div>
            </div>
            <div className="text-center">
              <div className="text-[10px] uppercase tracking-wide text-[#787168]">Thickness</div>
              <div className="font-mono font-semibold mt-0.5" data-testid={`public-bundle-thickness-${lead.id}`}>
                {thicknessCm != null ? `${thicknessCm} cm` : "—"}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wide text-[#787168]">Available</div>
              <div className="font-mono font-semibold mt-0.5" data-testid={`public-bundle-available-${lead.id}`}>
                {availableCount} {slabWord} · {totalSqFt.toFixed(1)} ft²
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between text-xs pt-1">
            <span className="font-mono text-[11px] text-[#666057]">
              {availableCount === 1 ? lead.qbrSlabId : `${availableCount} slabs in bundle`}
            </span>
            <span className="font-mono text-sm font-bold text-[#171614]">{priceLabel}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setDetailsOpen(true)}
          data-testid={`button-view-bundle-slabs-${lead.id}`}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-black/15 bg-[#f7f5f0] px-3 py-2 text-xs font-medium text-[#171614] hover:bg-[#171614] hover:text-white transition-colors cursor-pointer"
        >
          <Sparkles className="h-3.5 w-3.5" />
          View {availableCount === 1 ? "Slab Details" : `All ${availableCount} Available Slabs`}
        </button>
      </div>

      {detailsOpen && (
        <BundleDetailsModal
          group={group}
          resolvedPhotoUrl={resolvedPhotoUrl}
          companyName={companyName}
          companyWebsiteUrl={companyWebsiteUrl}
          onClose={() => setDetailsOpen(false)}
        />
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
  const bundleGroups = groupPublicSlabsByBundle(filtered);
  return (
    <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4" data-testid="grid-public-slabs">
      {bundleGroups.map((group) => (
        <OnsiteBundleCard
          key={group.key}
          group={group}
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
  const [selectedThickness, setSelectedThickness] = useState("all");
  const [selectedOrigin, setSelectedOrigin] = useState("all");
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
  const thicknesses = useMemo(
    () =>
      Array.from(new Set(slabs.flatMap((s) => (s.thicknessCm != null ? [String(s.thicknessCm)] : [])))).sort(
        (a, b) => Number(a) - Number(b),
      ),
    [slabs],
  );
  const origins = useMemo(
    () => Array.from(new Set(slabs.flatMap((s) => (s.countryOfOrigin ? [s.countryOfOrigin] : [])))).sort(),
    [slabs],
  );
  const finishes = useMemo(
    () => Array.from(new Set(slabs.map((s) => s.finishName))).sort(),
    [slabs],
  );

  const filtered = useMemo(
    () =>
      filterOnsiteSlabs(slabs, {
        search,
        selectedStorefront,
        selectedClass,
        selectedFinish,
        selectedThickness,
        selectedOrigin,
      }),
    [slabs, search, selectedStorefront, selectedClass, selectedFinish, selectedThickness, selectedOrigin],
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
          thicknesses={thicknesses}
          selectedThickness={selectedThickness}
          setSelectedThickness={setSelectedThickness}
          origins={origins}
          selectedOrigin={selectedOrigin}
          setSelectedOrigin={setSelectedOrigin}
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
            setSelectedThickness("all");
            setSelectedOrigin("all");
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
