import { anthropic } from "@workspace/integrations-anthropic-ai";

export interface SiteProbes {
  hasRobotsTxt: boolean;
  hasSitemapXml: boolean;
  hasLlmsTxt: boolean;
  httpStatus: number;
}

export interface SeoAeoGeoChecks {
  title: string | null;
  titleLength: number;
  metaDescription: string | null;
  metaDescriptionLength: number;
  h1Count: number;
  hasCanonical: boolean;
  hasOpenGraph: boolean;
  hasJsonLd: boolean;
  jsonLdTypes: string[];
  hasSemanticLandmarks: boolean;
  hasFaqOrQaStructure: boolean;
  hasRobotsTxt: boolean;
  hasSitemapXml: boolean;
  hasLlmsTxt: boolean;
  imageCount: number;
  imagesWithAlt: number;
  wordCount: number;
  httpStatus: number;
}

export interface SeoAeoGeoRecommendation {
  category: "SEO" | "AEO" | "GEO";
  priority: "high" | "medium" | "low";
  title: string;
  action: string;
}

export interface SeoAeoGeoAnalysis {
  seoScore: number;
  aeoScore: number;
  geoScore: number;
  checks: SeoAeoGeoChecks;
  recommendations: SeoAeoGeoRecommendation[];
  claudeSummary: string | null;
}

function stripTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function analyzeHtmlForSeoAeoGeo(
  html: string,
  probes: SiteProbes,
): Omit<SeoAeoGeoAnalysis, "claudeSummary"> {
  const checks = collectSeoChecks(html, probes);
  return {
    seoScore: scoreSeo(checks),
    aeoScore: scoreAeo(checks),
    geoScore: scoreGeo(checks),
    checks,
    recommendations: buildRecommendations(checks),
  };
}

function collectSeoChecks(html: string, probes: SiteProbes): SeoAeoGeoChecks {
  const metadata = readHtmlMetadata(html);
  const jsonLdTypes = readJsonLdTypes(html);
  const imgTags = html.match(/<img\b[^>]*>/gi) ?? [];
  const visibleText = stripTags(html);
  const hasOpenGraph =
    /<meta[^>]+property=["']og:title["']/i.test(html) &&
    /<meta[^>]+property=["']og:description["']/i.test(html);
  const hasJsonLd = /<script[^>]+type=["']application\/ld\+json["'][^>]*>/i.test(html);
  const hasSemanticLandmarks = /<(main|article|section|header|footer)\b/i.test(html);
  const hasFaqOrQaStructure =
    jsonLdTypes.some((type) => /faq|qa/i.test(type)) ||
    /<(h2|h3|summary)[^>]*>[^<]*\?[^<]*<\/(h2|h3|summary)>/i.test(html);
  return {
    ...metadata,
    h1Count: (html.match(/<h1\b[^>]*>/gi) ?? []).length,
    hasCanonical: /<link[^>]+rel=["']canonical["']/i.test(html),
    hasOpenGraph,
    hasJsonLd,
    jsonLdTypes,
    hasSemanticLandmarks,
    hasFaqOrQaStructure,
    hasRobotsTxt: probes.hasRobotsTxt,
    hasSitemapXml: probes.hasSitemapXml,
    hasLlmsTxt: probes.hasLlmsTxt,
    imageCount: imgTags.length,
    imagesWithAlt: imgTags.filter((tag) => /\balt=["'][^"']+["']/i.test(tag)).length,
    wordCount: visibleText ? visibleText.split(/\s+/).length : 0,
    httpStatus: probes.httpStatus,
  };
}

function readHtmlMetadata(html: string): Pick<
  SeoAeoGeoChecks,
  "title" | "titleLength" | "metaDescription" | "metaDescriptionLength"
> {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1]!.replace(/\s+/g, " ").trim() : null;
  const titleLength = title?.length ?? 0;

  const metaDescMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ??
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
  const metaDescription = metaDescMatch ? metaDescMatch[1]!.trim() : null;
  const metaDescriptionLength = metaDescription?.length ?? 0;
  return { title, titleLength, metaDescription, metaDescriptionLength };
}

function readJsonLdTypes(html: string): string[] {
  const jsonLdMatches = Array.from(
    html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi),
  );
  const jsonLdTypes: string[] = [];
  for (const m of jsonLdMatches) {
    try {
      const parsed = JSON.parse(m[1] ?? "") as Record<string, unknown>;
      const t = parsed["@type"];
      if (typeof t === "string") jsonLdTypes.push(t);
      else if (Array.isArray(t)) jsonLdTypes.push(...t.map(String));
    } catch {
      // ignore malformed JSON-LD blocks
    }
  }
  return jsonLdTypes;
}

function scoreSeo(checks: SeoAeoGeoChecks): number {
  let score = 0;
  if (checks.title && checks.titleLength >= 20 && checks.titleLength <= 70) score += 20;
  else if (checks.title) score += 10;
  if (checks.metaDescription && checks.metaDescriptionLength >= 60 && checks.metaDescriptionLength <= 170) score += 20;
  else if (checks.metaDescription) score += 10;
  if (checks.h1Count === 1) score += 15;
  else if (checks.h1Count > 1) score += 8;
  if (checks.hasCanonical) score += 10;
  if (checks.hasOpenGraph) score += 15;
  if (checks.hasRobotsTxt) score += 10;
  if (checks.hasSitemapXml) score += 10;
  return Math.min(100, score);
}

function scoreAeo(checks: SeoAeoGeoChecks): number {
  let score = 0;
  if (checks.hasJsonLd) score += 35;
  if (checks.jsonLdTypes.some((type) => /organization|localbusiness|product|store/i.test(type))) score += 20;
  if (checks.hasFaqOrQaStructure) score += 20;
  if (checks.hasSemanticLandmarks) score += 15;
  if (checks.metaDescription && checks.metaDescriptionLength >= 60) score += 10;
  return Math.min(100, score);
}

function scoreGeo(checks: SeoAeoGeoChecks): number {
  let score = 0;
  if (checks.hasLlmsTxt) score += 35;
  if (checks.hasJsonLd) score += 20;
  if (checks.wordCount >= 120) score += 20;
  else if (checks.wordCount >= 40) score += 10;
  if (checks.hasCanonical && checks.hasOpenGraph) score += 15;
  if (checks.imageCount === 0 || checks.imagesWithAlt / checks.imageCount >= 0.8) score += 10;
  return Math.min(100, score);
}

function buildRecommendations(checks: SeoAeoGeoChecks): SeoAeoGeoRecommendation[] {
  const recommendations: SeoAeoGeoRecommendation[] = [];
  if (!checks.title || checks.titleLength < 20) {
    recommendations.push({
      category: "SEO",
      priority: "high",
      title: "Add a descriptive page <title>",
      action: "Set a 30–60 character title naming the stone distributor, city/region, and showroom inventory.",
    });
  }
  if (!checks.metaDescription || checks.metaDescriptionLength < 60) {
    recommendations.push({
      category: "SEO",
      priority: "high",
      title: "Add a meta description",
      action: "Provide a 120–160 character summary of available natural stone slabs (quartzite, marble, granite).",
    });
  }
  if (!checks.hasOpenGraph) {
    recommendations.push({
      category: "SEO",
      priority: "medium",
      title: "Add OpenGraph social & link preview tags",
      action: "Include og:title, og:description, and og:image so shared showroom links render rich previews.",
    });
  }
  if (!checks.hasJsonLd) {
    recommendations.push({
      category: "AEO",
      priority: "high",
      title: "Add JSON-LD Organization / LocalBusiness / Product schema",
      action: "Embed application/ld+json structured data describing the showroom address, stone species, and availability.",
    });
  }
  if (!checks.hasFaqOrQaStructure) {
    recommendations.push({
      category: "AEO",
      priority: "medium",
      title: "Add FAQPage schema or clear Q&A headings",
      action: "Answer common buyer questions (slab holds, viewing hours, material finishes) so answer engines cite your showroom directly.",
    });
  }
  if (!checks.hasLlmsTxt) {
    recommendations.push({
      category: "GEO",
      priority: "high",
      title: "Publish /llms.txt for AI crawlers",
      action: "Add a concise /llms.txt index listing your public showroom URL, stone catalog categories, and brand facts for LLM retrieval.",
    });
  }
  if (!checks.hasSitemapXml) {
    recommendations.push({
      category: "SEO",
      priority: "medium",
      title: "Publish /sitemap.xml",
      action: "Expose a sitemap listing the landing page and public tenant showroom URLs for search indexation.",
    });
  }

  return recommendations;
}

async function probeEndpoint(url: string): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) return false;
      const text = await res.text();
      // Guard against SPA HTML fallback returning 200 for missing /llms.txt or /sitemap.xml
      return text.trim().length > 0 && !/<!doctype html|<html\b/i.test(text.slice(0, 200));
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

export async function runSeoAeoGeoAudit(input: {
  targetUrl: string;
  orgName?: string | null;
  useClaude?: boolean;
}): Promise<SeoAeoGeoAnalysis> {
  const parsed = new URL(input.targetUrl);
  const origin = parsed.origin;
  const { html, httpStatus } = await fetchAuditTarget(input.targetUrl);

  const [hasRobotsTxt, hasSitemapXml, hasLlmsTxt] = await Promise.all([
    probeEndpoint(`${origin}/robots.txt`),
    probeEndpoint(`${origin}/sitemap.xml`),
    probeEndpoint(`${origin}/llms.txt`),
  ]);

  const base = analyzeHtmlForSeoAeoGeo(html, {
    hasRobotsTxt,
    hasSitemapXml,
    hasLlmsTxt,
    httpStatus,
  });

  const aiResult = input.useClaude !== false && process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY
    ? await getClaudeEnhancement(input, base)
    : { claudeSummary: null, recommendations: base.recommendations };

  return {
    ...base,
    recommendations: aiResult.recommendations,
    claudeSummary: aiResult.claudeSummary,
  };
}

async function fetchAuditTarget(url: string): Promise<{ html: string; httpStatus: number }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetch(url, { signal: controller.signal });
      return { httpStatus: response.status, html: await response.text() };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return { httpStatus: 0, html: "" };
  }
}

function normalizeClaudeRecommendations(value: unknown): SeoAeoGeoRecommendation[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 6).map((entry) => {
    const item = entry as Record<string, unknown>;
    return {
      category: item.category === "AEO" || item.category === "GEO" ? item.category : "SEO",
      priority: item.priority === "high" || item.priority === "low" ? item.priority : "medium",
      title: String(item.title ?? "Improve metadata"),
      action: String(item.action ?? ""),
    };
  });
}

function parseClaudeEnhancement(raw: string): {
  claudeSummary: string | null;
  recommendations: SeoAeoGeoRecommendation[];
} | null {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  const parsed = JSON.parse(match[0]) as { summary?: unknown; recommendations?: unknown };
  const claudeSummary =
    typeof parsed.summary === "string" && parsed.summary.trim() ? parsed.summary.trim() : null;
  const recommendations = normalizeClaudeRecommendations(parsed.recommendations);
  return { claudeSummary, recommendations: recommendations.length ? recommendations : [] };
}

async function getClaudeEnhancement(
  input: { targetUrl: string; orgName?: string | null },
  base: Omit<SeoAeoGeoAnalysis, "claudeSummary">,
): Promise<{ claudeSummary: string | null; recommendations: SeoAeoGeoRecommendation[] }> {
  try {
    const response = await anthropic.messages.create({
      model: "claude-sonnet-5-5",
      max_tokens: 768,
      messages: [{
        role: "user",
        content: [
          `You are an SEO, AEO (Answer Engine Optimization), and GEO (Generative Engine Optimization) auditor for a natural stone distributor platform (${input.orgName ?? "etch"}).`,
          `Target URL: ${input.targetUrl}`,
          `Deterministic audit metrics: ${JSON.stringify({ seoScore: base.seoScore, aeoScore: base.aeoScore, geoScore: base.geoScore, checks: base.checks })}`,
          `Return ONLY valid JSON with keys:`,
          `- "summary": 2-sentence verdict on search discoverability and AI citation readiness (ChatGPT, Perplexity, Google AI Overviews, Claude).`,
          `- "recommendations": up to 5 objects { "category": "SEO"|"AEO"|"GEO", "priority": "high"|"medium"|"low", "title": string, "action": string }.`,
        ].join("\n"),
      }],
    });
    const textBlock = response.content.find((block) => block.type === "text");
    const parsed = parseClaudeEnhancement(textBlock?.type === "text" ? textBlock.text.trim() : "");
    return parsed
      ? {
          claudeSummary: parsed.claudeSummary,
          recommendations: parsed.recommendations.length ? parsed.recommendations : base.recommendations,
        }
      : { claudeSummary: null, recommendations: base.recommendations };
  } catch {
    return {
      claudeSummary: "Deterministic SEO/AEO/GEO checks completed. Configure AI summary retry if needed.",
      recommendations: base.recommendations,
    };
  }
}
