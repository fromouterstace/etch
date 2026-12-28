export function parseAllowedBrowserOrigins(raw: string | undefined): Set<string> {
  const origins = new Set<string>();
  for (const value of (raw ?? "").split(",")) {
    const candidate = value.trim();
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      const localHttp =
        url.protocol === "http:" &&
        (url.hostname === "localhost" || url.hostname === "127.0.0.1");
      if (
        (url.protocol === "https:" || localHttp) &&
        url.origin === candidate &&
        !url.username &&
        !url.password
      ) {
        origins.add(url.origin);
      }
    } catch {
      // Invalid entries are ignored; origins must be exact and scheme-qualified.
    }
  }
  return origins;
}

export function isAllowedBrowserOrigin(
  origin: string | null,
  fetchSite: string | null,
  allowedOrigins: ReadonlySet<string>,
  expectedOrigin: string | null = null,
): boolean {
  if (!origin) return fetchSite !== "cross-site";
  if (fetchSite === "same-origin") return true;
  return origin === expectedOrigin || allowedOrigins.has(origin);
}

export function shouldBlockBrowserRequest(
  method: string,
  origin: string | null,
  fetchSite: string | null,
  allowedOrigins: ReadonlySet<string>,
  expectedOrigin: string | null = null,
): boolean {
  const allowed = isAllowedBrowserOrigin(origin, fetchSite, allowedOrigins, expectedOrigin);
  if (origin && !allowed) return true;
  const mutating = ["POST", "PUT", "PATCH", "DELETE"].includes(method.toUpperCase());
  return mutating && fetchSite === "cross-site" && !allowed;
}
