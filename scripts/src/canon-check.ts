import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(process.cwd(), "..");
const IGNORE_DIRS = new Set(["node_modules", "dist", ".git", "attached_assets"]);

const SECRET_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "Live Stripe secret key", regex: /\bsk_live_[A-Za-z0-9]{16,}\b/ },
  { label: "Square access token", regex: /\bEAAAl[A-Za-z0-9_-]{24,}\b/ },
  { label: "Anthropic API key", regex: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/ },
  { label: "Resend API key", regex: /\bre_[A-Za-z0-9]{24,}\b/ },
  { label: "Google OAuth client secret", regex: /\bGOCSPX-[A-Za-z0-9_-]{20,}\b/ },
];

const TEST_FOCUS_PATTERN = /\b(it|describe|test)\.(only|skip)\s*\(/;

const DYNAMIC_FACILITY_FILES = [
  "artifacts/nqt/src/pages/warehouse.tsx",
  "artifacts/api-server/src/routes/invoice-ingest.ts",
  "artifacts/api-server/src/routes/packing-list-ingest.ts",
  "artifacts/api-server/src/routes/bundle-confirm.ts",
];

const FORBIDDEN_SINGLE_TENANT_STRINGS: Array<{ label: string; regex: RegExp }> = [
  { label: "Hardcoded 'Texas Counter Fitters' in dynamic prompt/UI", regex: /Texas Counter Fitters/ },
  { label: "Hardcoded 'TCF-DELTA' label", regex: /\bTCF-DELTA\b/ },
  { label: "Hardcoded 'HOU Hold-In' label", regex: /\bHOU Hold-In\b/ },
  { label: "Hardcoded 'TCF Showroom Dens' label", regex: /\bTCF Showroom Dens\b/ },
];

const PUBLIC_AUTH_UI_FILES = [
  "artifacts/nqt/src/pages/login.tsx",
  "artifacts/nqt/src/pages/home.tsx",
];

const REQUIRED_RLS_TABLES = [
  "public.suppliers",
  "public.birthstones",
  "community.clients",
  "public.system_users",
  "public.deletion_requests",
  "public.app_settings",
  "public.email_provider_configs",
  "public.organization_invitations",
  "public.organization_usage_events",
  "public.user_activity_events",
  "procurement.orders",
  "procurement.supplier_invoices",
  "procurement.supplier_invoice_items",
  "procurement.containers",
  "procurement.supplier_packing_lists",
  "procurement.supplier_packing_list_items",
  "procurement.procurement_plans",
  "procurement.procurement_plan_lines",
  "inventory.bundles",
  "inventory.slabs",
  "inventory.bundle_photos",
  "sales.sales_quotes",
  "sales.quote_line_items",
  "sales.sales_goals",
  "operations.movement_memos",
  "payments.payment_provider_configs",
  "payments.payment_transactions",
  "finance.slab_cost_ledger",
  "warehouse.organization_facilities",
  "warehouse.dens",
];

function walk(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (IGNORE_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walk(full, files);
    } else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) {
      files.push(full);
    }
  }
  return files;
}

const failures: string[] = [];
const sourceFiles = [
  ...walk(join(ROOT, "artifacts")),
  ...walk(join(ROOT, "lib")),
  ...walk(join(ROOT, "scripts")),
];

let testFileCount = 0;

for (const file of sourceFiles) {
  const rel = file.slice(ROOT.length + 1);
  const content = readFileSync(file, "utf8");

  for (const { label, regex } of SECRET_PATTERNS) {
    if (regex.test(content)) {
      failures.push(`Secret hygiene violation (${label}) in ${rel}`);
    }
  }

  if (/\.test\.(ts|tsx)$/.test(rel)) {
    testFileCount += 1;
    if (TEST_FOCUS_PATTERN.test(content)) {
      failures.push(`Skipped or focused test (.only/.skip) found in ${rel}`);
    }
  }

  if (DYNAMIC_FACILITY_FILES.includes(rel)) {
    for (const { label, regex } of FORBIDDEN_SINGLE_TENANT_STRINGS) {
      if (regex.test(content)) {
        failures.push(`Multi-tenant facility canon violation (${label}) in ${rel}`);
      }
    }
  }

  if (PUBLIC_AUTH_UI_FILES.includes(rel)) {
    if (/\bReplit Auth\b/i.test(content)) {
      failures.push(`Auth copy guardrail violation (internal auth provider name) in ${rel}`);
    }
  }
}

// Guardrail: operational API router must enforce requireAuth + requireTenant + requireActiveTrialForWrites
const routesIndexPath = join(ROOT, "artifacts/api-server/src/routes/index.ts");
const routesIndexContent = readFileSync(routesIndexPath, "utf8");
if (!/router\.use\(\s*requireAuth\s*,\s*requireTenant\s*,\s*requireActiveTrialForWrites\s*\)/.test(routesIndexContent)) {
  failures.push(
    "Tenant gate violation: artifacts/api-server/src/routes/index.ts must mount router.use(requireAuth, requireTenant, requireActiveTrialForWrites)",
  );
}

// Guardrail: RLS registry must cover all core tenant tables and be invoked at startup
const rlsPath = join(ROOT, "lib/db/src/rls.ts");
const rlsContent = readFileSync(rlsPath, "utf8");
for (const table of REQUIRED_RLS_TABLES) {
  if (!rlsContent.includes(`"${table}"`)) {
    failures.push(`RLS registry violation: "${table}" missing from TENANT_RLS_TABLES in lib/db/src/rls.ts`);
  }
}

const serverIndexContent = readFileSync(join(ROOT, "artifacts/api-server/src/index.ts"), "utf8");
if (!serverIndexContent.includes("ensureTenantRlsPolicies")) {
  failures.push("Startup RLS violation: artifacts/api-server/src/index.ts must invoke ensureTenantRlsPolicies()");
}

// Guardrail: every route module in artifacts/api-server/src/routes/ must be imported in routes/index.ts
const routeFiles = readdirSync(join(ROOT, "artifacts/api-server/src/routes"))
  .filter((f) => f.endsWith(".ts") && f !== "index.ts")
  .map((f) => f.replace(/\.ts$/, ""));
for (const routeName of routeFiles) {
  if (!routesIndexContent.includes(`./${routeName}`)) {
    failures.push(`Unmounted route module: artifacts/api-server/src/routes/${routeName}.ts is not imported in routes/index.ts`);
  }
}

// Guardrail: Zone 0 canonical Den resolution in nqt-standards.ts (no legacy 1.11-1.13 / 2.11-2.13 regressions)
const standardsContent = readFileSync(join(ROOT, "artifacts/api-server/src/lib/nqt-standards.ts"), "utf8");
for (const requiredPattern of [
  "1.0.4.<bundle_ID>",
  "1.0.5.<bundle_ID>",
  "1.0.6.<bundle_ID>",
  "2.0.4.<sales_quote_ID>",
  "2.0.5.<sales_invoice_ID>",
  '"2.0.6"',
]) {
  if (!standardsContent.includes(requiredPattern)) {
    failures.push(`Zone 0 Den canon violation: ${requiredPattern} missing from artifacts/api-server/src/lib/nqt-standards.ts`);
  }
}
if (/\b(1|2)\.(11|12|13)\b/.test(standardsContent)) {
  failures.push("Zone 0 Den canon violation: legacy 1.11-1.13 or 2.11-2.13 Den reference found in nqt-standards.ts");
}

// Guardrail: procurement and reporting routes must enforce tenant organizationId scoping
for (const tenantRouteRel of [
  "artifacts/api-server/src/routes/procurement.ts",
  "artifacts/api-server/src/routes/reporting.ts",
]) {
  const tenantRouteContent = readFileSync(join(ROOT, tenantRouteRel), "utf8");
  if (!/organizationId/.test(tenantRouteContent)) {
    failures.push(`Tenant scoping violation: ${tenantRouteRel} must scope queries by organizationId`);
  }
}

// Guardrail: supplier packing lists must map last-page-up and persist/expose all 13 exact slab fields
const packingIngestContent = readFileSync(
  join(ROOT, "artifacts/api-server/src/routes/packing-list-ingest.ts"),
  "utf8",
);
if (!/b\.rowNumber\s*-\s*a\.rowNumber/.test(packingIngestContent) || !/right\.rowNumber\s*-\s*left\.rowNumber/.test(packingIngestContent)) {
  failures.push(
    "Packing-list canon violation: artifacts/api-server/src/routes/packing-list-ingest.ts must sort rows last-page-up (descending rowNumber)",
  );
}
const inventorySchemaContent = readFileSync(join(ROOT, "lib/db/src/schema/inventory.ts"), "utf8");
for (const slabCol of [
  "slab_no",
  "slab_width",
  "slab_height",
  "slab_cm",
  "slab_sqft",
  "slab_sqm",
  "slab_quantity",
  "slab_net_kg",
  "slab_gross_kg",
  "slab_cost_basis",
  "slab_set_retail_price",
]) {
  if (!inventorySchemaContent.includes(`"${slabCol}"`)) {
    failures.push(`Slab packing-list schema violation: "${slabCol}" missing from lib/db/src/schema/inventory.ts`);
  }
}
for (const bundleOwnedField of [
  'supplierBundleCode: text("supplier_bundle_code")',
  'supplierBlockCode: text("supplier_block_code")',
]) {
  if (!inventorySchemaContent.includes(bundleOwnedField)) {
    failures.push(`Slab/bundle SSOT violation: "${bundleOwnedField}" missing from inventory bundle schema`);
  }
}
const inventoryRouteContent = readFileSync(join(ROOT, "artifacts/api-server/src/routes/inventory.ts"), "utf8");
if (
  !inventoryRouteContent.includes("bundleCode: bundle?.supplierBundleCode") ||
  !inventoryRouteContent.includes("blockCode: bundle?.supplierBlockCode")
) {
  failures.push("Slab/bundle SSOT violation: slab API must format supplier codes from the parent bundle");
}
for (const slabField of [
  "slabNo:",
  "slabWidth:",
  "slabHeight:",
  "slabCm:",
  "slabSqft:",
  "slabSqm:",
  "slabQuantity:",
  "bundleCode:",
  "slabNetKg:",
  "slabGrossKg:",
  "blockCode:",
  "slabCostBasis:",
  "slabSetRetailPrice:",
]) {
  if (!inventoryRouteContent.includes(slabField)) {
    failures.push(`Slab API response violation: ${slabField} missing from formatSlab in artifacts/api-server/src/routes/inventory.ts`);
  }
}

if (testFileCount === 0) {
  failures.push("No *.test.ts files discovered across workspace");
}

if (failures.length > 0) {
  for (const f of failures) console.error(`FAIL  ${f}`);
  process.exit(1);
}

console.log(
  `PASS  Canon & hygiene check — ${sourceFiles.length} source files scanned, ${testFileCount} test files verified (0 focused/skipped tests, 0 leaked secrets, tenant gate & RLS registry & dynamic facility/prompt checks passed)`,
);
