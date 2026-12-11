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
};

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^\[?::1\]?$/i,
  /^\[?fc/i,
  /^\[?fd/i,
  /^\[?fe80:/i,
  /\.local$/i,
  /\.internal$/i,
];

export function validatePublicInventoryUrl(rawUrl: string):
  | { ok: true; url: string }
  | { ok: false; error: string } {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) {
    return { ok: false, error: "Please enter a public inventory URL." };
  }
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    return { ok: false, error: "Please enter a valid http(s) URL." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Only http:// and https:// URLs are supported." };
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || !host.includes(".") || PRIVATE_HOST_PATTERNS.some((re) => re.test(host))) {
    return { ok: false, error: "URL must point to a public website (private/local addresses are not allowed)." };
  }
  return { ok: true, url: parsed.toString() };
}

export function extractPageTextForAudit(html: string): {
  pageTitle: string;
  text: string;
} {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const pageTitle = titleMatch
    ? titleMatch[1]!.replace(/\s+/g, " ").trim().slice(0, 160)
    : "";

  // Preserve JSON-LD structured product blocks before stripping scripts
  const jsonLdBlocks: string[] = [];
  const jsonLdRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = jsonLdRegex.exec(html)) !== null) {
    const content = m[1]!.trim();
    if (content) {
      jsonLdBlocks.push(content);
    }
  }

  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/section|\/article)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const combined =
    jsonLdBlocks.length > 0
      ? `STRUCTURED JSON-LD:\n${jsonLdBlocks.join("\n")}\n\nPAGE TEXT:\n${stripped}`
      : stripped;

  return {
    pageTitle,
    text: combined,
  };
}

export function isEmptyDynamicInventoryShell(html: string): boolean {
  const emptyResultsPanel =
    /<div\b[^>]*\bid=["']divPagina["'][^>]*>\s*<\/div>/i.test(html);
  const loadsInventoryAfterPageRender =
    /obterListaBundles\s*\(/i.test(html) || /slabware_loadbundles\.js/i.test(html);
  return emptyResultsPanel && loadsInventoryAfterPageRender;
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

export function mergeAuditedInventoryItems(rawItems: unknown[]): unknown[] {
  const merged = new Map<string, Record<string, unknown>>();
  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const speciesName = String(item.speciesName ?? item.species ?? item.name ?? "").trim();
    if (!speciesName) continue;
    const stoneClassName = String(item.stoneClassName ?? item.stoneClass ?? item.material ?? "Natural Stone").trim();
    const finishName = String(item.finishName ?? item.finish ?? "Polished").trim();
    const key = `${stoneClassName}|${speciesName}|${finishName}`.toLocaleLowerCase();
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, { ...item, stoneClassName, speciesName, finishName });
      continue;
    }

    const previousCount = Number(existing.slabCount ?? existing.quantity ?? existing.qty ?? 1);
    const nextCount = Number(item.slabCount ?? item.quantity ?? item.qty ?? 1);
    existing.slabCount =
      (Number.isFinite(previousCount) ? previousCount : 1) +
      (Number.isFinite(nextCount) ? nextCount : 1);
    const previousPrice = Number(existing.salesQuotePrice ?? existing.price ?? 0);
    const nextPrice = Number(item.salesQuotePrice ?? item.price ?? 0);
    if (!(previousPrice > 0) && nextPrice > 0) {
      existing.salesQuotePrice = nextPrice;
    }
    const notes = [String(existing.notes ?? "").trim(), String(item.notes ?? "").trim()]
      .filter(Boolean);
    existing.notes = [...new Set(notes)].join(" · ").slice(0, 200);
  }
  return [...merged.values()];
}

export function normalizeAuditedInventoryItems(rawItems: unknown[]): AuditedInventoryItem[] {
  const result: AuditedInventoryItem[] = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const speciesName = String(r.speciesName ?? r.species ?? r.name ?? "").trim().slice(0, 100);
    if (!speciesName) continue;

    const stoneClassName =
      String(r.stoneClassName ?? r.stoneClass ?? r.material ?? "Natural Stone").trim().slice(0, 60) ||
      "Natural Stone";
    const finishName =
      String(r.finishName ?? r.finish ?? "Polished").trim().slice(0, 40) || "Polished";

    const rawCount = Number(r.slabCount ?? r.quantity ?? r.qty ?? 1);
    const slabCount = Number.isFinite(rawCount)
      ? Math.max(1, Math.min(50, Math.round(rawCount)))
      : 1;

    const rawLength = Number(r.lengthIn ?? r.length ?? 120);
    const lengthIn = Number.isFinite(rawLength) && rawLength >= 12 && rawLength <= 240
      ? Math.round(rawLength * 10) / 10
      : 120;

    const rawWidth = Number(r.widthIn ?? r.width ?? 72);
    const widthIn = Number.isFinite(rawWidth) && rawWidth >= 12 && rawWidth <= 160
      ? Math.round(rawWidth * 10) / 10
      : 72;

    const rawPrice = r.salesQuotePrice ?? r.price;
    const parsedPrice = rawPrice === null || rawPrice === "" || rawPrice === undefined ? null : Number(rawPrice);
    const salesQuotePrice =
      parsedPrice !== null && Number.isFinite(parsedPrice) && parsedPrice > 0 && parsedPrice < 1_000_000
        ? Math.round(parsedPrice * 100) / 100
        : null;

    const supplierName =
      String(r.supplierName ?? r.supplier ?? "Onboarding Seed").trim().slice(0, 80) ||
      "Onboarding Seed";
    const notes = String(r.notes ?? "").trim().slice(0, 200);

    result.push({
      stoneClassName,
      speciesName,
      finishName,
      slabCount,
      lengthIn,
      widthIn,
      salesQuotePrice,
      supplierName,
      notes,
    });
  }
  return result;
}
