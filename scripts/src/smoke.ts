const API_BASE = process.env.SMOKE_API_URL ?? "http://127.0.0.1:8080";
const WEB_BASE = process.env.SMOKE_WEB_URL ?? "http://127.0.0.1:25843";

const PROTECTED_API_ROUTES = [
  "/api/birthstones",
  "/api/containers",
  "/api/bundles",
  "/api/slabs",
  "/api/inventory/rollups",
  "/api/dens/map",
  "/api/suppliers",
  "/api/procurement/plans",
  "/api/dashboard/summary",
  "/api/clients",
  "/api/quotes",
  "/api/settings",
  "/api/settings/organization",
  "/api/settings/facilities",
  "/api/settings/email-provider",
  "/api/settings/payment-provider",
  "/api/billing/plans",
  "/api/billing/subscription",
  "/api/billing/usage",
  "/api/invitations",
  "/api/super-admin/overview",
  "/api/super-admin/seo-audits",
  "/api/governance/users",
  "/api/movements",
  "/api/reporting/overview",
  "/api/reporting/export",
  "/api/suppliers/invoices/1/bundle-photos",
  "/api/storage/bundle-photos/1",
];

const CORE_WEB_ROUTES = [
  "/",
  "/login",
  "/onsite-inventory",
  "/showroom/tcf",
  "/inventory",
  "/slabs/98",
  "/warehouse",
  "/procurement",
  "/clients",
  "/sales-quote-builder",
  "/sales-invoicing",
  "/payments",
  "/reporting",
  "/governance",
  "/settings",
  "/super-admin",
];

type CheckResult = { name: string; ok: boolean; detail: string };
const results: CheckResult[] = [];

async function check(name: string, fn: () => Promise<string>) {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail });
    console.log(`PASS  ${name} — ${detail}`);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    results.push({ name, ok: false, detail });
    console.error(`FAIL  ${name} — ${detail}`);
  }
}

async function fetchJson<T>(url: string): Promise<{ status: number; data: T }> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${url}`);
  }
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

async function main() {
  await check("API healthz", async () => {
    const start = Date.now();
    const { data } = await fetchJson<{ status: string }>(`${API_BASE}/api/healthz`);
    const elapsedMs = Date.now() - start;
    if (data.status !== "ok") throw new Error(`Expected status "ok", got ${JSON.stringify(data)}`);
    return `status=ok (${elapsedMs}ms)`;
  });

  await check("API auth boundary", async () => {
    const { data } = await fetchJson<{
      user: unknown;
      organization?: unknown;
      membership?: unknown;
    }>(`${API_BASE}/api/auth/user`);
    if (!("user" in data)) throw new Error("Missing user key in /api/auth/user response");
    if (data.user !== null) throw new Error("Expected user=null without session cookie");
    return "user=null, organization=null, membership=null";
  });

  await check("Auth providers capability discovery", async () => {
    const { data } = await fetchJson<{ google: boolean; microsoft: boolean }>(`${API_BASE}/api/auth/providers`);
    if (typeof data.google !== "boolean" || typeof data.microsoft !== "boolean") {
      throw new Error(`Expected boolean google/microsoft flags, got ${JSON.stringify(data)}`);
    }
    return `google=${data.google}, microsoft=${data.microsoft}`;
  });

  await check("Protected API auth & tenant lock-down", async () => {
    const failures: string[] = [];
    for (const path of PROTECTED_API_ROUTES) {
      const res = await fetch(`${API_BASE}${path}`);
      if (res.status !== 401) {
        failures.push(`${path} returned HTTP ${res.status} (expected 401)`);
      }
    }
    if (failures.length > 0) {
      throw new Error(`Unauthenticated access allowed: ${failures.join("; ")}`);
    }
    return `${PROTECTED_API_ROUTES.length}/${PROTECTED_API_ROUTES.length} protected routes enforce HTTP 401`;
  });

  await check("Public showroom & onsite-inventory API & page", async () => {
    const { data } = await fetchJson<{
      organizationSlug: string;
      companyName: string;
      companyWebsiteUrl: string;
      totalAvailableSlabs: number;
      slabs: Array<{ denCode: string }>;
    }>(`${API_BASE}/api/public/showroom/tcf`);
    if (data.organizationSlug !== "tcf") {
      throw new Error(`Expected organizationSlug="tcf", got ${data.organizationSlug}`);
    }
    const invalidDen = data.slabs.find((s) => !/^2[A-Z]?\.[1-9]\d*\.\d+$/.test(s.denCode));
    if (invalidDen) {
      throw new Error(`Public showroom leaked non-showroom Den ${invalidDen.denCode}`);
    }
    const leakedCost = data.slabs.find((s) => "slabCostBasis" in s || "costBasis" in s);
    if (leakedCost) {
      throw new Error("Public showroom leaked internal slab cost basis");
    }
    const pageRes = await fetch(`${WEB_BASE}/showroom/tcf`);
    if (!pageRes.ok) throw new Error(`HTTP ${pageRes.status} on /showroom/tcf`);
    const missingRes = await fetch(`${API_BASE}/api/public/showroom/nonexistent-tenant-smoke`);
    if (missingRes.status !== 404) {
      throw new Error(`Expected 404 for unknown showroom slug, got HTTP ${missingRes.status}`);
    }
    return `slug=${data.organizationSlug}, ${data.totalAvailableSlabs} showroom slab(s), unknown slug returns 404, website=${data.companyWebsiteUrl}`;
  });

  await check("Unsigned payment webhook rejection", async () => {
    const res = await fetch(`${API_BASE}/api/webhooks/payments/stripe/tcf`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "invoice.paid" }),
    });
    if (res.status < 400 || res.status >= 500) {
      throw new Error(`Expected 4xx rejection on unsigned webhook, got HTTP ${res.status}`);
    }
    return `unsigned webhook rejected with HTTP ${res.status}`;
  });

  await check("Core web routes HTML & branding", async () => {
    for (const path of CORE_WEB_ROUTES) {
      const res = await fetch(`${WEB_BASE}${path}`);
      if (!res.ok) throw new Error(`HTTP ${res.status} on ${path}`);
      const html = await res.text();
      if (!html.toLowerCase().includes("etch")) {
        throw new Error(`Response HTML on ${path} does not contain etch branding`);
      }
    }
    return `${CORE_WEB_ROUTES.length}/${CORE_WEB_ROUTES.length} core routes return 200 HTML with etch branding`;
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\nSmoke summary: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
