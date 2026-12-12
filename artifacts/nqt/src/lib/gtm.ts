const ETCH_GTM_CONTAINER_ID = "GTM-P3K59J6B";
const ETCH_GTM_SCRIPT_ID = "etch-gtm-script";
const TENANT_TAG_SCRIPT_PREFIX = "tenant-google-tag-";

const ETCH_MARKETING_PATHS = new Set(["/", "/login", "/own-your-data", "/pricing"]);
const VALID_GOOGLE_TAG_RE = /^(GTM-[A-Z0-9]{4,12}|G-[A-Z0-9]{4,14}|AW-[0-9]{6,14})$/;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

export function isEtchMarketingPath(pathname: string): boolean {
  const normalized = pathname.split("?")[0]?.replace(/\/+$/, "") || "/";
  return ETCH_MARKETING_PATHS.has(normalized);
}

function initDataLayerGtag(): void {
  window.dataLayer = window.dataLayer || [];
  if (!window.gtag) {
    window.gtag = function gtag(...args: unknown[]) {
      window.dataLayer?.push(args);
    };
    window.gtag("js", new Date());
  }
}

export function ensurePublicGtmLoaded(pathname: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (!isEtchMarketingPath(pathname)) return;

  initDataLayerGtag();
  if (!document.getElementById(ETCH_GTM_SCRIPT_ID)) {
    const script = document.createElement("script");
    script.id = ETCH_GTM_SCRIPT_ID;
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtm.js?id=${ETCH_GTM_CONTAINER_ID}`;
    document.head.appendChild(script);
  }
}

export function normalizeGoogleTagId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toUpperCase();
  return VALID_GOOGLE_TAG_RE.test(trimmed) ? trimmed : null;
}

export function ensureTenantGoogleTagLoaded(rawTagId: string | null | undefined): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const tagId = normalizeGoogleTagId(rawTagId);
  if (!tagId) return;

  const scriptId = `${TENANT_TAG_SCRIPT_PREFIX}${tagId}`;
  if (document.getElementById(scriptId)) return;

  initDataLayerGtag();
  const script = document.createElement("script");
  script.id = scriptId;
  script.async = true;
  if (tagId.startsWith("GTM-")) {
    script.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tagId)}`;
  } else {
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tagId)}`;
    window.gtag?.("config", tagId);
  }
  document.head.appendChild(script);
}
