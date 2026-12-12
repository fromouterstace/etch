const GTM_CONTAINER_ID = "GTM-P3K59J6B";
const GTM_SCRIPT_ID = "etch-gtm-script";

const PUBLIC_EXACT_PATHS = new Set(["/", "/login", "/own-your-data", "/pricing", "/onsite-inventory"]);

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

export function isPublicFacingPath(pathname: string): boolean {
  const normalized = pathname.split("?")[0]?.replace(/\/+$/, "") || "/";
  if (PUBLIC_EXACT_PATHS.has(normalized)) return true;
  if (normalized.startsWith("/showroom/")) return true;
  return false;
}

export function ensurePublicGtmLoaded(pathname: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (!isPublicFacingPath(pathname)) return;

  window.dataLayer = window.dataLayer || [];
  if (!window.gtag) {
    window.gtag = function gtag(...args: unknown[]) {
      window.dataLayer?.push(args);
    };
    window.gtag("js", new Date());
  }

  if (!document.getElementById(GTM_SCRIPT_ID)) {
    const script = document.createElement("script");
    script.id = GTM_SCRIPT_ID;
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtm.js?id=${GTM_CONTAINER_ID}`;
    document.head.appendChild(script);
  }
}
