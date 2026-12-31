import { normalizePublicHttpUrl } from "./safe-public-fetch";
import { hasEmptyElementById, scanHtmlText } from "./html-text";

export type AuditedInventoryItem = {
  stoneClassName: string;
  speciesName: string;
  finishName: string;
  slabCount: number;
  lengthIn: number;
  widthIn: number;
  salesQuotePrice: number | null;
  supplierName: string;
  notes: string;
  facilityWhId?: 1 | 2;
  bundleCode?: string;
  blockCode?: string;
  imageUrls?: string[];
  slabDetails?: Array<{
    slabNo?: string;
    blockCode?: string;
    bundleCode?: string;
    lengthIn: number;
    widthIn: number;
    imageUrl?: string | null;
  }>;
};

export function validatePublicInventoryUrl(rawUrl: string):
  | { ok: true; url: string }
  | { ok: false; error: string } {
  if (!String(rawUrl ?? "").trim()) {
    return { ok: false, error: "Please enter a public inventory URL." };
  }
  const parsed = normalizePublicHttpUrl(rawUrl);
  if (!parsed) {
    return {
      ok: false,
      error: "URL must use HTTP(S), a standard web port, and a public website address.",
    };
  }
  return { ok: true, url: parsed.toString() };
}

export function extractPageTextForAudit(html: string): {
  pageTitle: string;
  text: string;
} {
  const scanned = scanHtmlText(html, { captureJsonLd: true });
  const combined = scanned.jsonLdBlocks.length > 0
    ? `STRUCTURED JSON-LD:\n${scanned.jsonLdBlocks.join("\n")}\n\nPAGE TEXT:\n${scanned.text}`
    : scanned.text;

  return {
    pageTitle: scanned.pageTitle,
    text: combined,
  };
}

export function isEmptyDynamicInventoryShell(html: string): boolean {
  const emptyResultsPanel = hasEmptyElementById(html, "div", "divPagina");
  const loadsInventoryAfterPageRender =
    containsAsciiIgnoreCase(html, "slabware_loadbundles.js")
    || containsFunctionCall(html, "obterListaBundles");
  return emptyResultsPanel && loadsInventoryAfterPageRender;
}

function indexOfAsciiIgnoreCase(value: string, search: string, start: number): number {
  const normalizedSearch = search.toLowerCase();
  for (let index = start; index <= value.length - search.length; index += 1) {
    let matches = true;
    for (let offset = 0; offset < search.length; offset += 1) {
      if (value[index + offset]!.toLowerCase() !== normalizedSearch[offset]) {
        matches = false;
        break;
      }
    }
    if (matches) return index;
  }
  return -1;
}

function containsAsciiIgnoreCase(value: string, search: string): boolean {
  return indexOfAsciiIgnoreCase(value, search, 0) !== -1;
}

function containsFunctionCall(value: string, functionName: string): boolean {
  let foundAt = indexOfAsciiIgnoreCase(value, functionName, 0);
  while (foundAt !== -1) {
    let cursor = foundAt + functionName.length;
    while (isLoaderWhitespace(value[cursor])) cursor += 1;
    if (value[cursor] === "(") return true;
    foundAt = indexOfAsciiIgnoreCase(value, functionName, cursor);
  }
  return false;
}

function isLoaderWhitespace(value: string | undefined): boolean {
  return value === " " || value === "\t" || value === "\n"
    || value === "\r" || value === "\f" || value === "\v";
}

export function splitInventoryAuditText(text: string, maxChars = 30000): string[] {
  if (!text.trim()) return [];
  const chunkSize = Math.max(1, Math.floor(maxChars));
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    const maxEnd = Math.min(start + chunkSize, text.length);
    let end = maxEnd;
    if (maxEnd < text.length) {
      const newline = text.lastIndexOf("\n", maxEnd - 1);
      if (newline > start) end = newline + 1;
    }
    chunks.push(text.slice(start, end));
    start = end;
  }
  return chunks;
}

type MergeCandidate = {
  raw: Record<string, unknown>;
  stoneClassName: string;
  speciesName: string;
  finishName: string;
  key: string;
};

function readMergeCandidate(raw: unknown): MergeCandidate | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const speciesName = String(item.speciesName ?? item.species ?? item.name ?? "").trim();
  if (!speciesName) return null;
  const stoneClassName = String(item.stoneClassName ?? item.stoneClass ?? item.material ?? "Natural Stone").trim();
  const finishName = String(item.finishName ?? item.finish ?? "Polished").trim();
  return {
    raw: item,
    stoneClassName,
    speciesName,
    finishName,
    key: `${stoneClassName}|${speciesName}|${finishName}`.toLocaleLowerCase(),
  };
}

function positiveCount(value: unknown): number {
  const parsed = Number(value ?? 1);
  return Number.isFinite(parsed) ? parsed : 1;
}

function mergeInventoryCandidate(existing: Record<string, unknown>, candidate: MergeCandidate): void {
  const previousCount = positiveCount(existing.slabCount ?? existing.quantity ?? existing.qty);
  const nextCount = positiveCount(candidate.raw.slabCount ?? candidate.raw.quantity ?? candidate.raw.qty);
  existing.slabCount = previousCount + nextCount;

  const previousPrice = Number(existing.salesQuotePrice ?? existing.price ?? 0);
  const nextPrice = Number(candidate.raw.salesQuotePrice ?? candidate.raw.price ?? 0);
  if (!(previousPrice > 0) && nextPrice > 0) existing.salesQuotePrice = nextPrice;

  const notes = [String(existing.notes ?? "").trim(), String(candidate.raw.notes ?? "").trim()]
    .filter(Boolean);
  existing.notes = [...new Set(notes)].join(" · ").slice(0, 200);
}

export function mergeAuditedInventoryItems(rawItems: unknown[]): unknown[] {
  const merged = new Map<string, Record<string, unknown>>();
  for (const raw of rawItems) {
    const candidate = readMergeCandidate(raw);
    if (!candidate) continue;
    const existing = merged.get(candidate.key);
    if (!existing) {
      merged.set(candidate.key, {
        ...candidate.raw,
        stoneClassName: candidate.stoneClassName,
        speciesName: candidate.speciesName,
        finishName: candidate.finishName,
      });
      continue;
    }
    mergeInventoryCandidate(existing, candidate);
  }
  return [...merged.values()];
}

function normalizedText(value: unknown, fallback: string, maxLength: number): string {
  return String(value ?? fallback).trim().slice(0, maxLength) || fallback;
}

function firstDefined(...values: unknown[]): unknown {
  return values.find((value) => value !== null && value !== undefined);
}

function normalizedDimension(value: unknown, fallback: number, max: number): number {
  const parsed = Number(value ?? fallback);
  return Number.isFinite(parsed) && parsed >= 12 && parsed <= max
    ? Math.round(parsed * 10) / 10
    : fallback;
}

function normalizedSlabCount(value: unknown): number {
  const parsed = Number(value ?? 1);
  return Number.isFinite(parsed) ? Math.max(1, Math.min(5_000, Math.round(parsed))) : 1;
}

function safePublicImageUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const raw = value.trim();
  if (/\/images\/|006_700x400/i.test(raw)) return null;
  const result = validatePublicInventoryUrl(raw);
  if (!result.ok) return null;
  try {
    const url = new URL(result.url);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

function normalizedSalesPrice(value: unknown): number | null {
  if (value === null || value === "" || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 && parsed < 1_000_000
    ? Math.round(parsed * 100) / 100
    : null;
}

function normalizedSlabDetails(raw: unknown): AuditedInventoryItem["slabDetails"] {
  if (!Array.isArray(raw)) return undefined;
  return raw.slice(0, 5_000).flatMap((rawSlab) => {
    if (!rawSlab || typeof rawSlab !== "object") return [];
    const slab = rawSlab as Record<string, unknown>;
    return [{
      ...(typeof slab.slabNo === "string" ? { slabNo: slab.slabNo.slice(0, 80) } : {}),
      ...(typeof slab.blockCode === "string" ? { blockCode: slab.blockCode.slice(0, 80) } : {}),
      ...(typeof slab.bundleCode === "string" ? { bundleCode: slab.bundleCode.slice(0, 80) } : {}),
      lengthIn: normalizedDimension(slab.lengthIn, 120, 1_000),
      widthIn: normalizedDimension(slab.widthIn, 72, 1_000),
      imageUrl: safePublicImageUrl(slab.imageUrl),
    }];
  });
}

function normalizedImageUrls(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return [...new Set(raw.map(safePublicImageUrl).filter((url): url is string => Boolean(url)))].slice(0, 500);
}

function normalizeAuditedInventoryItem(raw: unknown): AuditedInventoryItem | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const speciesName = String(firstDefined(item.speciesName, item.species, item.name, "")).trim().slice(0, 100);
  if (!speciesName) return null;
  const slabDetails = normalizedSlabDetails(item.slabDetails);
  const imageUrls = normalizedImageUrls(item.imageUrls);
  return {
    stoneClassName: normalizedText(
      firstDefined(item.stoneClassName, item.stoneClass, item.material),
      "Natural Stone",
      60,
    ),
    speciesName,
    finishName: normalizedText(firstDefined(item.finishName, item.finish), "Polished", 40),
    slabCount: normalizedSlabCount(slabDetails?.length || firstDefined(item.slabCount, item.quantity, item.qty)),
    lengthIn: normalizedDimension(firstDefined(item.lengthIn, item.length), 120, 240),
    widthIn: normalizedDimension(firstDefined(item.widthIn, item.width), 72, 160),
    salesQuotePrice: normalizedSalesPrice(firstDefined(item.salesQuotePrice, item.price)),
    supplierName: normalizedText(firstDefined(item.supplierName, item.supplier), "Onboarding Seed", 80),
    notes: String(item.notes ?? "").trim().slice(0, 1_000),
    ...(item.facilityWhId === 1 || item.facilityWhId === 2 ? { facilityWhId: item.facilityWhId } : {}),
    ...(typeof item.bundleCode === "string" ? { bundleCode: item.bundleCode.slice(0, 100) } : {}),
    ...(typeof item.blockCode === "string" ? { blockCode: item.blockCode.slice(0, 100) } : {}),
    ...(imageUrls?.length ? { imageUrls } : {}),
    ...(slabDetails?.length ? { slabDetails } : {}),
  };
}

export function normalizeAuditedInventoryItems(rawItems: unknown[]): AuditedInventoryItem[] {
  const result: AuditedInventoryItem[] = [];
  for (const raw of rawItems) {
    const item = normalizeAuditedInventoryItem(raw);
    if (item) result.push(item);
  }
  return result;
}
