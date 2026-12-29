import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const API_BASE = process.env.SMOKE_API_URL ?? "http://127.0.0.1:8080";
const WEB_BASE = process.env.SMOKE_WEB_URL ?? "http://127.0.0.1:25843";
const ROOT = resolve(process.cwd(), "..");

const PROTECTED_API_ROUTES = [
  "/api/birthstones",
  "/api/containers",
  "/api/material-orders",
  "/api/physical-containers",
  "/api/bundles",
  "/api/slabs",
  "/api/inventory/rollups",
  "/api/dens/map",
  "/api/suppliers",
  "/api/procurement/plans",
  "/api/dashboard/summary",
  "/api/clients",
  "/api/ship-to-contacts?clientId=1",
  "/api/quotes",
  "/api/invoices",
  "/api/sales/stacy/dashboard",
  "/api/settings",
  "/api/settings/organization",
  "/api/settings/facilities",
  "/api/settings/email-provider",
  "/api/settings/ai-provider",
  "/api/settings/payment-provider",
  "/api/billing/plans",
  "/api/billing/subscription",
  "/api/billing/usage",
  "/api/invitations",
  "/api/super-admin/overview",
  "/api/super-admin/seo-audits",
  "/api/governance/roles",
  "/api/governance/users",
  "/api/governance/deletions",
  "/api/standards/stages",
  "/api/movements",
  "/api/reporting/overview",
  "/api/reporting/export",
  "/api/reporting/saved",
  "/api/reporting/views/inventory_summary",
  "/api/finance/summary",
  "/api/finance/standard-costs",
  "/api/finance/cost-allocations",
  "/api/finance/inventory-receipts",
  "/api/finance/inventory-issues",
  "/api/finance/invoices/1/line-item-costs",
  "/api/finance/invoices/1/cost-basis",
  "/api/suppliers/invoices/1/bundle-photos",
  "/api/storage/bundle-photos/1",
  "/api/storage/shipment-documents/1",
  "/api/onboarding/status",
  "/api/oauth/square/status",
  "/api/oauth/square/start",
  "/api/oauth/square/callback",
  "/api/oauth/stripe/status",
  "/api/oauth/stripe/start",
  "/api/oauth/stripe/callback",
  "/api/shipment-documents",
  "/api/super-admin/operations/feature-flags",
  "/api/super-admin/operations/quota-overrides",
  "/api/super-admin/operations/announcements",
  "/api/super-admin/operations/metrics",
  "/api/super-admin/operations/jobs",
  "/api/super-admin/operations/health",
  "/api/super-admin/operations/database-role",
  "/api/super-admin/operations/pricing",
  "/api/super-admin/operations/storage-costs",
  "/api/files",
];

const PROTECTED_POST_ROUTES = [
  "/api/physical-containers/1/advance",
  "/api/oauth/square/disconnect",
  "/api/oauth/stripe/disconnect",
  "/api/onboarding/audit-public-inventory",
  "/api/onboarding/seed-inventory",
  "/api/super-admin/operations/pricing/update",
  "/api/finance/landed-costs",
  "/api/finance/remnants",
  "/api/finance/variances",
  "/api/finance/standard-costs",
  "/api/finance/cost-allocations",
  "/api/finance/inventory-receipts",
  "/api/finance/inventory-issues",
  "/api/files/request-upload",
  "/api/storage/uploads/request-url",
  "/api/quotes/1/resend-email",
];

const CORE_WEB_ROUTES = [
  "/",
  "/login",
  "/onboarding",
  "/onsite-inventory",
  "/showroom/tcf",
  "/inventory",
  "/slabs/98",
  "/warehouse",
  "/dens",
  "/procurement",
  "/suppliers",
  "/birthstones",
  "/clients",
  "/quotes",
  "/sales-quote-builder",
  "/sales-invoicing",
  "/sales/stacy",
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

function findDataHygieneProblems(
  leakedActivity: number,
  leakedAudit: number,
  leakedOrgs: number,
  invalidTenantFiles: number,
  invalidOverheadRates: number,
): string[] {
  const problems: string[] = [];
  if (leakedActivity !== 0) problems.push(`${leakedActivity} leaked test user_activity_events row(s) polluting DAU/WAU/MAU`);
  if (leakedAudit !== 0) problems.push(`${leakedAudit} leaked test platform_admin_audit_events row(s)`);
  if (leakedOrgs !== 0) problems.push(`${leakedOrgs} leaked test-org-* row(s) in organizations`);
  if (invalidTenantFiles !== 0) problems.push(`${invalidTenantFiles} invalid tenant file record(s) in tenants.files`);
  if (invalidOverheadRates !== 0) problems.push(`${invalidOverheadRates} organization(s) with negative or null COGS overhead rates`);
  return problems;
}

function findDatabaseInvariantProblems(values: number[], expectedRlsTables: number): string[] {
  const [
    orphanBundles,
    slabDenDrift,
    bundleDenDrift,
    invalidSlabStatus,
    invalidBundleStatus,
    orphanSupplierContacts,
    ghostMemberships,
    seatConstraintCount,
    superAdminTcfMemberships,
    enforcedRlsTables,
    leakedActivity,
    leakedAudit,
    leakedOrgs,
    nullableOrgIdColumns,
    compositeTenantFks,
    securityInvokerReportViews,
    invalidTenantFiles,
    invalidOverheadRates,
  ] = values;
  const problems: string[] = [];
  if (orphanBundles !== 0) problems.push(`${orphanBundles} orphaned active bundle(s)`);
  if (slabDenDrift !== 0) problems.push(`${slabDenDrift} slab wh_id/Den mismatch(es)`);
  if (bundleDenDrift !== 0) problems.push(`${bundleDenDrift} bundle wh_id/Den mismatch(es)`);
  if (invalidSlabStatus !== 0) problems.push(`${invalidSlabStatus} slab(s) with non-canonical status`);
  if (invalidBundleStatus !== 0) problems.push(`${invalidBundleStatus} bundle(s) with non-canonical status`);
  if (orphanSupplierContacts !== 0) problems.push(`${orphanSupplierContacts} supplier contact(s) missing organization_id`);
  if (ghostMemberships !== 0) problems.push(`${ghostMemberships} ghost active membership(s) without an active system_users seat`);
  if (seatConstraintCount !== 1) problems.push("missing DB CHECK constraint organization_memberships_active_requires_seat");
  if (superAdminTcfMemberships !== 0) problems.push(`etch.rocks@gmail.com must not hold membership in TCF (found ${superAdminTcfMemberships})`);
  if (enforcedRlsTables !== expectedRlsTables) {
    problems.push(`forced RLS policies on ${enforcedRlsTables}/${expectedRlsTables} tenant tables`);
  }
  if (nullableOrgIdColumns !== 0) {
    problems.push(`${nullableOrgIdColumns} nullable organization_id column(s) found in PostgreSQL`);
  }
  if (compositeTenantFks < 20) {
    problems.push(`expected >=20 composite tenant foreign keys, found ${compositeTenantFks}`);
  }
  if (securityInvokerReportViews < 5) {
    problems.push(`expected >=5 security_invoker views in reports schema, found ${securityInvokerReportViews}`);
  }
  return [
    ...problems,
    ...findDataHygieneProblems(leakedActivity, leakedAudit, leakedOrgs, invalidTenantFiles, invalidOverheadRates),
  ];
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
        failures.push(`GET ${path} returned HTTP ${res.status} (expected 401)`);
      }
    }
    for (const path of PROTECTED_POST_ROUTES) {
      const res = await fetch(`${API_BASE}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      if (res.status !== 401) {
        failures.push(`POST ${path} returned HTTP ${res.status} (expected 401)`);
      }
    }
    if (failures.length > 0) {
      throw new Error(`Unauthenticated access allowed: ${failures.join("; ")}`);
    }
    const total = PROTECTED_API_ROUTES.length + PROTECTED_POST_ROUTES.length;
    return `${total}/${total} protected routes enforce HTTP 401`;
  });

  await check("Public showroom & onsite-inventory API & page", async () => {
    const { data } = await fetchJson<{
      organizationSlug: string;
      companyName: string;
      companyWebsiteUrl: string;
      totalAvailableSlabs: number;
      slabs: Array<{ denCode: string; photoUrl?: string | null }>;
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
    const photoSlab = data.slabs.find((s) => Boolean(s.photoUrl));
    if (photoSlab?.photoUrl) {
      const photoRes = await fetch(`${API_BASE}${photoSlab.photoUrl}`);
      if (!photoRes.ok) throw new Error(`Public showroom photo returned HTTP ${photoRes.status}`);
      if (!(photoRes.headers.get("content-type") ?? "").startsWith("image/")) {
        throw new Error(`Public showroom photo returned non-image Content-Type: ${photoRes.headers.get("content-type")}`);
      }
      if (photoRes.headers.get("x-content-type-options") !== "nosniff") {
        throw new Error("Public showroom photo missing X-Content-Type-Options: nosniff");
      }
    }
    const missingPhotoRes = await fetch(`${API_BASE}/api/public/showroom/tcf/bundle-photos/999999999`);
    if (missingPhotoRes.status !== 404) {
      throw new Error(`Expected 404 for unknown showroom photo, got HTTP ${missingPhotoRes.status}`);
    }
    const pageRes = await fetch(`${WEB_BASE}/showroom/tcf`);
    if (!pageRes.ok) throw new Error(`HTTP ${pageRes.status} on /showroom/tcf`);
    const missingRes = await fetch(`${API_BASE}/api/public/showroom/nonexistent-tenant-smoke`);
    if (missingRes.status !== 404) {
      throw new Error(`Expected 404 for unknown showroom slug, got HTTP ${missingRes.status}`);
    }
    return `slug=${data.organizationSlug}, ${data.totalAvailableSlabs} showroom slab(s), photo boundary verified, unknown slug returns 404, website=${data.companyWebsiteUrl}`;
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

  await check("Production and development framing policies", async () => {
    const replConfig = readFileSync(join(ROOT, ".replit"), "utf8");
    const productionAncestors = replConfig.match(/frame-ancestors\s+([^;]+);/)?.[1]?.trim();
    if (productionAncestors !== "'self'") {
      throw new Error(`Production frame-ancestors must be self-only; found ${productionAncestors ?? "none"}`);
    }

    const webResponse = await fetch(`${WEB_BASE}/`);
    const policy = webResponse.headers.get("content-security-policy") ?? "";
    const developmentAncestors = policy.split(";").map((part) => part.trim())
      .find((part) => part.startsWith("frame-ancestors "));
    const ancestorSources = new Set(developmentAncestors?.replace(/^frame-ancestors\s+/, "").split(/\s+/) ?? []);
    const allowedDevelopmentSources = new Set(["'self'", "https://*.replit.com", "https://*.replit.dev"]);
    if (!ancestorSources.has("'self'") || [...ancestorSources].some((source) => !allowedDevelopmentSources.has(source))) {
      throw new Error(`Development framing may only allow self and Replit preview origins; found ${developmentAncestors ?? "none"}`);
    }
    return `production is self-only; development allows only Replit preview origins`;
  });

  await check("Database SSOT & forced RLS invariants", async () => {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
      throw new Error("DATABASE_URL is not set; cannot verify live DB SSOT invariants");
    }
    const rlsFile = readFileSync(join(ROOT, "lib/db/src/rls.ts"), "utf8");
    const rlsArrayMatch = rlsFile.match(/TENANT_RLS_TABLES\s*=\s*\[([\s\S]*?)\]\s*as const/);
    const rlsTables = Array.from((rlsArrayMatch?.[1] ?? "").matchAll(/"([a-z_]+\.[a-z_]+)"/g), (m) => m[1]);
    if (rlsTables.length === 0) {
      throw new Error("Failed to parse TENANT_RLS_TABLES from lib/db/src/rls.ts");
    }
    const tableListSql = rlsTables.map((t) => `'${t}'`).join(", ");
    const query = `
      SELECT
        (SELECT COUNT(*) FROM inventory.bundles b
          WHERE b.status = 1
            AND NOT EXISTS (SELECT 1 FROM inventory.slabs s WHERE s.bundle_id = b.id AND s.status = 1)) AS orphan_bundles,
        (SELECT COUNT(*) FROM inventory.slabs
          WHERE status = 1 AND (split_part(den_code, '.', 1) !~ '^[0-9]+$' OR wh_id <> split_part(den_code, '.', 1)::integer)) AS slab_den_drift,
        (SELECT COUNT(*) FROM inventory.bundles
          WHERE status = 1 AND (split_part(den_code, '.', 1) !~ '^[0-9]+$' OR wh_id <> split_part(den_code, '.', 1)::integer)) AS bundle_den_drift,
        (SELECT COUNT(*) FROM inventory.slabs WHERE status NOT IN (-1, 1)) AS invalid_slab_status,
        (SELECT COUNT(*) FROM inventory.bundles WHERE status NOT IN (-1, 1)) AS invalid_bundle_status,
        (SELECT COUNT(*) FROM public.supplier_contacts WHERE organization_id IS NULL) AS orphan_supplier_contacts,
        (SELECT COUNT(*) FROM tenants.organization_memberships m
          LEFT JOIN users.system_users s
            ON s.id = m.system_user_id AND s.organization_id = m.organization_id
          WHERE m.is_active = true AND (m.system_user_id IS NULL OR s.id IS NULL OR s.is_active = false)) AS ghost_memberships,
        (SELECT COUNT(*) FROM pg_constraint
          WHERE conname = 'organization_memberships_active_requires_seat') AS seat_constraint_count,
        (SELECT COUNT(*) FROM tenants.organization_memberships m
          JOIN users.users u ON u.id = m.user_id
          WHERE m.organization_id = 1 AND lower(u.email) = 'etch.rocks@gmail.com') AS super_admin_tcf_memberships,
        (SELECT COUNT(*) FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          JOIN pg_policy p ON p.polrelid = c.oid AND p.polname = 'tenant_isolation_policy'
          WHERE CONCAT(n.nspname, '.', c.relname) IN (${tableListSql})
            AND c.relrowsecurity AND c.relforcerowsecurity) AS enforced_rls_tables,
        (SELECT COUNT(*) FROM users.user_activity_events WHERE user_id LIKE 'test-%') AS leaked_test_activity,
        (SELECT COUNT(*) FROM users.platform_admin_audit_events WHERE actor_email LIKE '%@example.test' OR actor_id LIKE 'test-%') AS leaked_test_audit,
        (SELECT COUNT(*) FROM tenants.organizations WHERE slug LIKE 'test-org-%') AS leaked_test_orgs,
        (SELECT COUNT(*) FROM information_schema.columns c
          JOIN information_schema.tables t
            ON t.table_schema = c.table_schema
           AND t.table_name = c.table_name
           AND t.table_type = 'BASE TABLE'
          WHERE c.table_schema NOT IN ('pg_catalog', 'information_schema', 'stripe')
            AND NOT (c.table_schema = 'tenants' AND c.table_name = 'onboarding_assistant_states')
            AND c.column_name = 'organization_id'
            AND c.is_nullable = 'YES') AS nullable_org_id_columns,
        (SELECT COUNT(*) FROM pg_constraint
          WHERE contype = 'f'
            AND array_length(conkey, 1) >= 2
            AND pg_get_constraintdef(oid) LIKE 'FOREIGN KEY (organization_id,%') AS composite_tenant_fks,
        (SELECT COUNT(*) FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'reports'
            AND c.relkind = 'v'
            AND c.reloptions @> ARRAY['security_invoker=true']) AS security_invoker_report_views,
        (SELECT COUNT(*) FROM tenants.files
          WHERE status <> 'deleted' AND (size_bytes < 0 OR storage_key NOT LIKE 'tenants/%' AND storage_key NOT LIKE 'orgs/%' AND storage_key NOT LIKE 'uploads/%')) AS invalid_tenant_files,
        (SELECT COUNT(*) FROM tenants.organizations
          WHERE equipment_wear_cost_per_sqft IS NULL OR equipment_wear_cost_per_sqft < 0
             OR employment_cost_per_sqft IS NULL OR employment_cost_per_sqft < 0) AS invalid_overhead_rates;
    `;
    const raw = execFileSync("psql", [databaseUrl, "-t", "-A", "-F", "|", "-c", query], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    const values = raw.split("|").map(Number);
    const enforcedRlsTables = values[9];
    const compositeTenantFks = values[14];
    const securityInvokerReportViews = values[15];

    const problems = findDatabaseInvariantProblems(values, rlsTables.length);
    if (problems.length > 0) {
      throw new Error(problems.join("; "));
    }
    return `0 orphan bundles, 0 Den/status drift, 0 nullable org_id cols, ${compositeTenantFks} composite tenant FKs, ${securityInvokerReportViews} security_invoker report views, 0 leaked test records, ${enforcedRlsTables}/${rlsTables.length} forced RLS tables`;
  });

  await check("Global TCF reference catalog & QBR standards", async () => {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
      throw new Error("DATABASE_URL is not set");
    }
    const q = `
      SELECT
        (SELECT COUNT(*) FROM tcf.stone_classes),
        (SELECT COUNT(*) FROM tcf.stone_species),
        (SELECT COUNT(*) FROM tcf.stones),
        (SELECT COUNT(*) FROM tcf.stone_finishes),
        (SELECT COUNT(*) FROM tcf.user_roles),
        (SELECT COUNT(*) FROM tcf.conversion_factors WHERE significant_digits = 4),
        (SELECT COUNT(*) FROM tcf.qbr_identifiers WHERE example ~ regex_pattern),
        (SELECT COUNT(*) FROM tcf.product_journey);
    `;
    const [classes, species, stones, finishes, roles, factors, qbrIds, journey] = execFileSync(
      "psql",
      [databaseUrl, "-t", "-A", "-F", "|", "-c", q],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    )
      .trim()
      .split("|")
      .map(Number);
    if (classes < 31 || species < 454 || stones < 460 || finishes < 33 || roles < 12 || factors < 4 || qbrIds < 7 || journey !== 23) {
      throw new Error(
        `Unexpected TCF catalog counts: classes=${classes}, species=${species}, stones=${stones}, finishes=${finishes}, roles=${roles}, factors=${factors}, qbrIds=${qbrIds}, journey=${journey}`,
      );
    }
    return `${classes} classes, ${species} species, ${stones} stones, ${finishes} finishes, ${roles} roles, ${factors} 4-sig-fig factors, ${qbrIds} QBR specs, ${journey} journey stages`;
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
