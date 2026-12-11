const API_BASE = process.env.SMOKE_API_URL ?? "http://127.0.0.1:8080";
const WEB_BASE = process.env.SMOKE_WEB_URL ?? "http://127.0.0.1:25843";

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
    const { data } = await fetchJson<{ status: string }>(`${API_BASE}/api/healthz`);
    if (data.status !== "ok") throw new Error(`Expected status "ok", got ${JSON.stringify(data)}`);
    return "status=ok";
  });

  await check("API auth boundary", async () => {
    const { data } = await fetchJson<{ user: unknown }>(`${API_BASE}/api/auth/user`);
    if (!("user" in data)) throw new Error("Missing user key in /api/auth/user response");
    return `user=${data.user === null ? "null" : "present"}`;
  });

  await check("API read endpoints & SSOT invariants", async () => {
    const [birthstones, containers, bundles, slabs, denMap, suppliers, procurementPlans, summary] = await Promise.all([
      fetchJson<Array<{ id: number }>>(`${API_BASE}/api/birthstones`),
      fetchJson<Array<{ id: number }>>(`${API_BASE}/api/containers`),
      fetchJson<Array<{ id: number; qbrBundleId: string; slabCount: number }>>(`${API_BASE}/api/bundles`),
      fetchJson<Array<{ id: number; qbrSlabId: string; whId: number; denCode: string }>>(`${API_BASE}/api/slabs`),
      fetchJson<{ slots: unknown[] }>(`${API_BASE}/api/dens/map`),
      fetchJson<Array<{ supplierCode: string }>>(`${API_BASE}/api/suppliers`),
      fetchJson<Array<{ status: string; denCode: string; movementStage: number }>>(`${API_BASE}/api/procurement/plans`),
      fetchJson<{ totalSlabs?: number }>(`${API_BASE}/api/dashboard/summary`),
    ]);

    const orphanBundles = bundles.data.filter((b) => b.slabCount === 0);
    if (orphanBundles.length > 0) {
      throw new Error(`Found ${orphanBundles.length} orphaned 0-slab active bundle(s): ${orphanBundles.map((b) => b.qbrBundleId).join(", ")}`);
    }

    const denMismatch = slabs.data.filter((s) => Number(s.denCode.split(".")[0]) !== s.whId);
    if (denMismatch.length > 0) {
      throw new Error(`Found ${denMismatch.length} slab(s) with whId/denCode mismatch`);
    }

    const invalidPlan = procurementPlans.data.find(
      (plan) =>
        (plan.status === "draft" && (plan.denCode !== "0.0.0" || plan.movementStage !== -2)) ||
        (plan.status === "approved" && (plan.denCode !== "0.0.1" || plan.movementStage !== -1)),
    );
    if (invalidPlan) {
      throw new Error(`Procurement plan at ${invalidPlan.denCode} does not match its ${invalidPlan.status} status`);
    }

    return `${birthstones.data.length} birthstones, ${containers.data.length} material orders, ${bundles.data.length} bundles, ${slabs.data.length} slabs, ${denMap.data.slots.length} active dens, ${suppliers.data.length} suppliers, ${procurementPlans.data.length} procurement plans (summary=${summary.status})`;
  });

  await check("Public onsite-inventory API & page", async () => {
    const { data } = await fetchJson<{
      companyName: string;
      companyWebsiteUrl: string;
      totalAvailableSlabs: number;
      slabs: Array<{ denCode: string }>;
    }>(`${API_BASE}/api/public/onsite-inventory`);
    const invalidDen = data.slabs.find((s) => !/^2\.([1-9]|10)\.[0-9]$/.test(s.denCode));
    if (invalidDen) {
      throw new Error(`Public onsite-inventory leaked non-showroom Den ${invalidDen.denCode}`);
    }
    const pageRes = await fetch(`${WEB_BASE}/onsite-inventory`);
    if (!pageRes.ok) throw new Error(`HTTP ${pageRes.status} on /onsite-inventory`);
    return `${data.totalAvailableSlabs} public showroom slab(s), website=${data.companyWebsiteUrl}`;
  });

  await check("Web root & login HTML", async () => {
    for (const path of ["/", "/login", "/procurement"]) {
      const res = await fetch(`${WEB_BASE}${path}`);
      if (!res.ok) throw new Error(`HTTP ${res.status} on ${path}`);
      const html = await res.text();
      if (!html.toLowerCase().includes("etch")) {
        throw new Error(`Response HTML on ${path} does not contain etch branding`);
      }
    }
    return "/, /login, and /procurement return 200 HTML with etch branding";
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
