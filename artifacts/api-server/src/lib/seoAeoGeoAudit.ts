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
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1]!.replace(/\s+/g, " ").trim() : null;
  const titleLength = title?.length ?? 0;

  const metaDescMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ??
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
  const metaDescription = metaDescMatch ? metaDescMatch[1]!.trim() : null;
  const metaDescriptionLength = metaDescription?.length ?? 0;

  const h1Count = (html.match(/<h1\b[^>]*>/gi) ?? []).length;
  const hasCanonical = /<link[^>]+rel=["']canonical["']/i.test(html);
  const hasOpenGraph =
    /<meta[^>]+property=["']og:title["']/i.test(html) &&
    /<meta[^>]+property=["']og:description["']/i.test(html);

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
  const hasJsonLd = jsonLdMatches.length > 0;
  const hasSemanticLandmarks = /<(main|article|section|header|footer)\b/i.test(html);
  const hasFaqOrQaStructure =
    jsonLdTypes.some((t) => /faq|qa/i.test(t)) ||
    /<(h2|h3|summary)[^>]*>[^<]*\?[^<]*<\/(h2|h3|summary)>/i.test(html);

  const imgTags = html.match(/<img\b[^>]*>/gi) ?? [];
  const imageCount = imgTags.length;
  const imagesWithAlt = imgTags.filter((tag) => /\balt=["'][^"']+["']/i.test(tag)).length;

  const visibleText = stripTags(html);
  const wordCount = visibleText ? visibleText.split(/\s+/).length : 0;

  // Compute SEO score (0-100)
  let seoScore = 0;
  if (title && titleLength >= 20 && titleLength <= 70) seoScore += 20;
  else if (title) seoScore += 10;
  if (metaDescription && metaDescriptionLength >= 60 && metaDescriptionLength <= 170) seoScore += 20;
  else if (metaDescription) seoScore += 10;
  if (h1Count === 1) seoScore += 15;
  else if (h1Count > 1) seoScore += 8;
  if (hasCanonical) seoScore += 10;
  if (hasOpenGraph) seoScore += 15;
  if (probes.hasRobotsTxt) seoScore += 10;
  if (probes.hasSitemapXml) seoScore += 10;

  // Compute AEO score (Answer Engine Optimization, 0-100)
  let aeoScore = 0;
  if (hasJsonLd) aeoScore += 35;
  if (jsonLdTypes.some((t) => /organization|localbusiness|product|store/i.test(t))) aeoScore += 20;
  if (hasFaqOrQaStructure) aeoScore += 20;
  if (hasSemanticLandmarks) aeoScore += 15;
  if (metaDescription && metaDescriptionLength >= 60) aeoScore += 10;

  // Compute GEO score (Generative Engine Optimization, 0-100)
  let geoScore = 0;
  if (probes.hasLlmsTxt) geoScore += 35;
  if (hasJsonLd) geoScore += 20;
  if (wordCount >= 120) geoScore += 20;
  else if (wordCount >= 40) geoScore += 10;
  if (hasCanonical && hasOpenGraph) geoScore += 15;
  if (imageCount === 0 || imagesWithAlt / imageCount >= 0.8) geoScore += 10;

  const recommendations: SeoAeoGeoRecommendation[] = [];
  if (!title || titleLength < 20) {
    recommendations.push({
      category: "SEO",
      priority: "high",
      title: "Add a descriptive page <title>",
      action: "Set a 30–60 character title naming the stone distributor, city/region, and showroom inventory.",
    });
  }
  if (!metaDescription || metaDescriptionLength < 60) {
    recommendations.push({
      category: "SEO",
      priority: "high",
      title: "Add a meta description",
      action: "Provide a 120–160 character summary of available natural stone slabs (quartzite, marble, granite).",
    });
  }
  if (!hasOpenGraph) {
    recommendations.push({
      category: "SEO",
      priority: "medium",
      title: "Add OpenGraph social & link preview tags",
      action: "Include og:title, og:description, and og:image so shared showroom links render rich previews.",
    });
  }
  if (!hasJsonLd) {
    recommendations.push({
      category: "AEO",
      priority: "high",
      title: "Add JSON-LD Organization / LocalBusiness / Product schema",
      action: "Embed application/ld+json structured data describing the showroom address, stone species, and availability.",
    });
  }
  if (!hasFaqOrQaStructure) {
    recommendations.push({
      category: "AEO",
      priority: "medium",
      title: "Add FAQPage schema or clear Q&A headings",
      action: "Answer common buyer questions (slab holds, viewing hours, material finishes) so answer engines cite your showroom directly.",
    });
  }
  if (!probes.hasLlmsTxt) {
    recommendations.push({
      category: "GEO",
      priority: "high",
      title: "Publish /llms.txt for AI crawlers",
      action: "Add a concise /llms.txt index listing your public showroom URL, stone catalog categories, and brand facts for LLM retrieval.",
    });
  }
  if (!probes.hasSitemapXml) {
    recommendations.push({
      category: "SEO",
      priority: "medium",
      title: "Publish /sitemap.xml",
      action: "Expose a sitemap listing the landing page and public tenant showroom URLs for search indexation.",
    });
  }

  return {
    seoScore: Math.min(100, seoScore),
    aeoScore: Math.min(100, aeoScore),
    geoScore: Math.min(100, geoScore),
    checks: {
      title,
      titleLength,
      metaDescription,
      metaDescriptionLength,
      h1Count,
      hasCanonical,
      hasOpenGraph,
      hasJsonLd,
      jsonLdTypes,
      hasSemanticLandmarks,
      hasFaqOrQaStructure,
      hasRobotsTxt: probes.hasRobotsTxt,
      hasSitemapXml: probes.hasSitemapXml,
      hasLlmsTxt: probes.hasLlmsTxt,
      imageCount,
      imagesWithAlt,
      wordCount,
      httpStatus: probes.httpStatus,
    },
    recommendations,
  };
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

  let html: string;
  let httpStatus: number;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(input.targetUrl, { signal: controller.signal });
      httpStatus = res.status;
      html = await res.text();
    } finally {
      clearTimeout(timer);
    }
  } catch {
    httpStatus = 0;
    html = "";
  }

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

  let claudeSummary: string | null = null;
  let recommendations = base.recommendations;

  if (input.useClaude !== false && process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY) {
    try {
      const msg = await anthropic.messages.create({
        model: "claude-sonnet-5-5",
        max_tokens: 768,
        messages: [
          {
            role: "user",
            content: [
              `You are an SEO, AEO (Answer Engine Optimization), and GEO (Generative Engine Optimization) auditor for a natural stone distributor platform (${input.orgName ?? "etch"}).`,
              `Target URL: ${input.targetUrl}`,
              `Deterministic audit metrics: ${JSON.stringify({ seoScore: base.seoScore, aeoScore: base.aeoScore, geoScore: base.geoScore, checks: base.checks })}`,
              `Return ONLY valid JSON with keys:`,
              `- "summary": 2-sentence verdict on search discoverability and AI citation readiness (ChatGPT, Perplexity, Google AI Overviews, Claude).`,
              `- "recommendations": up to 5 objects { "category": "SEO"|"AEO"|"GEO", "priority": "high"|"medium"|"low", "title": string, "action": string }.`,
            ].join("\n"),
          },
        ],
      });
      const textBlock = msg.content.find((b) => b.type === "text");
      const raw = textBlock && textBlock.type === "text" ? textBlock.text.trim() : "";
      const match = raw.match(/\{[\s\S]*\}/);
      if (match) {
        const parsedJson = JSON.parse(match[0]) as {
          summary?: unknown;
          recommendations?: unknown;
        };
        if (typeof parsedJson.summary === "string" && parsedJson.summary.trim()) {
          claudeSummary = parsedJson.summary.trim();
        }
        if (Array.isArray(parsedJson.recommendations) && parsedJson.recommendations.length > 0) {
          recommendations = parsedJson.recommendations
            .slice(0, 6)
            .map((r) => {
              const obj = r as Record<string, unknown>;
              const cat = obj.category === "AEO" || obj.category === "GEO" ? obj.category : "SEO";
              const prio =
                obj.priority === "high" || obj.priority === "low" ? obj.priority : "medium";
              return {
                category: cat,
                priority: prio,
                title: String(obj.title ?? "Improve metadata"),
                action: String(obj.action ?? ""),
              };
            });
        }
      }
    } catch {
      claudeSummary =
        "Deterministic SEO/AEO/GEO checks completed. Configure AI summary retry if needed.";
    }
  }

  return {
    ...base,
    recommendations,
    claudeSummary,
  };
}
