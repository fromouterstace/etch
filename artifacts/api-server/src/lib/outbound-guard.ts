const APPROVED_HTTPS_HOSTS = new Set([
  "accounts.google.com",
  "api.postmarkapp.com",
  "api.resend.com",
  "api.stripe.com",
  "connect.squareupsandbox.com",
  "connect.squareup.com",
  "connect.stripe.com",
  "graph.microsoft.com",
  "nominatim.openstreetmap.org",
  "oauth.platform.intuit.com",
  "oauth2.googleapis.com",
  "openidconnect.googleapis.com",
  "quickbooks.api.intuit.com",
  "replit.com",
  "sandbox-quickbooks.api.intuit.com",
  "storage.googleapis.com",
]);
const SLABWARE_INVENTORY_METHODS = new Map([
  ["/FullInventory.aspx", "GET"],
  ["/FullInventory.aspx/ObterListaBundles", "POST"],
  ["/FullInventory.aspx/DetalheBundleNovo", "POST"],
]);

function configuredHost(value: string | undefined, protocol = "https://"): string | null {
  if (!value?.trim()) return null;
  try {
    const candidate = value.includes("://") ? value : `${protocol}${value}`;
    return new URL(candidate).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return null;
  }
}

function trustedHttpsHosts(env: NodeJS.ProcessEnv): Set<string> {
  const hosts = new Set(APPROVED_HTTPS_HOSTS);
  for (const value of [
    env.ISSUER_URL,
    env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL,
    env.REPLIT_CONNECTORS_HOSTNAME,
    env.SENTRY_DSN,
  ]) {
    const host = configuredHost(value);
    if (host) hosts.add(host);
  }
  return hosts;
}

function isLocalStorageSidecar(target: URL): boolean {
  const hostname = target.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return target.protocol === "http:" && hostname === "127.0.0.1" && target.port === "1106";
}

function isTestLoopbackUrl(target: URL, env: NodeJS.ProcessEnv): boolean {
  if (env.NODE_ENV !== "test" || target.protocol !== "http:") return false;
  const hostname = target.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

function isApprovedHttpsUrl(target: URL, env: NodeJS.ProcessEnv): boolean {
  const hostname = target.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const standardPort = target.port === "" || target.port === "443";
  return target.protocol === "https:" && standardPort && (
    trustedHttpsHosts(env).has(hostname) || isAllowedSlabwareInventoryTarget(target, hostname)
  );
}

function isAllowedSlabwareInventoryTarget(target: URL, hostname: string): boolean {
  const isSlabwareSubdomain = hostname.endsWith(".slabware.com") &&
    hostname.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
  return isSlabwareSubdomain &&
    SLABWARE_INVENTORY_METHODS.has(target.pathname) &&
    target.search === "" &&
    target.hash === "";
}

export function isAllowedServerFetchUrl(
  rawUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  let target: URL;
  try {
    target = new URL(rawUrl);
  } catch {
    return false;
  }
  if (target.username || target.password) return false;
  if (isLocalStorageSidecar(target)) return true;
  if (isTestLoopbackUrl(target, env)) return true;
  return isApprovedHttpsUrl(target, env);
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export function createGuardedFetch(
  fetchImpl: typeof fetch,
  env: NodeJS.ProcessEnv = process.env,
): typeof fetch {
  return async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    if (!isAllowedServerFetchUrl(request.url, env)) {
      throw new Error("Outbound request blocked by the app's host allowlist.");
    }
    const target = new URL(request.url);
    const expectedSlabwareMethod = SLABWARE_INVENTORY_METHODS.get(target.pathname);
    if (
      target.hostname.toLowerCase().endsWith(".slabware.com") &&
      expectedSlabwareMethod !== request.method
    ) {
      throw new Error("Outbound SlabWare request blocked by the app's method allowlist.");
    }

    const response = await fetchImpl(request, { redirect: "manual" });
    if (REDIRECT_STATUSES.has(response.status)) {
      await response.body?.cancel();
      throw new Error("Outbound redirects are blocked by the app's host allowlist.");
    }
    return response;
  };
}

export function installServerEgressGuard(): void {
  const currentFetch = globalThis.fetch as typeof fetch & { __etchEgressGuard?: boolean };
  if (currentFetch.__etchEgressGuard) return;
  const guardedFetch = createGuardedFetch(currentFetch.bind(globalThis));
  Object.defineProperty(guardedFetch, "__etchEgressGuard", { value: true });
  globalThis.fetch = guardedFetch;
}
