import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { builtinModules } from "node:module";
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
  "artifacts/nqt/src/pages/dashboard.tsx",
  "artifacts/nqt/src/pages/inventory.tsx",
  "artifacts/nqt/src/pages/stone-inventory.tsx",
  "artifacts/nqt/src/pages/supplier-detail.tsx",
  "artifacts/nqt/src/pages/quotes.tsx",
  "artifacts/nqt/src/pages/sales-invoicing.tsx",
  "artifacts/nqt/src/pages/sales-quote-builder.tsx",
  "artifacts/nqt/src/pages/settings.tsx",
  "artifacts/nqt/src/pages/payments.tsx",
  "artifacts/nqt/src/lib/fmt.ts",
  "artifacts/nqt/src/lib/dens.ts",
  "artifacts/nqt/src/components/supplier-invoice-ingest-dialog.tsx",
  "artifacts/nqt/src/components/order-cost-basis-card.tsx",
  "artifacts/nqt/src/components/shipment-document-packet.tsx",
  "artifacts/api-server/src/routes/invoice-ingest.ts",
  "artifacts/api-server/src/routes/packing-list-ingest.ts",
  "artifacts/api-server/src/routes/bundle-confirm.ts",
];

const FORBIDDEN_SINGLE_TENANT_STRINGS: Array<{ label: string; regex: RegExp }> = [
  { label: "Hardcoded 'Texas Counter Fitters' in dynamic prompt/UI", regex: /Texas Counter Fitters/ },
  { label: "Hardcoded 'TCF-DELTA' label", regex: /\bTCF-DELTA\b/ },
  { label: "Hardcoded 'HOU Hold-In' label", regex: /\bHOU Hold-In\b/ },
  { label: "Hardcoded 'TCF Showroom' label", regex: /\bTCF Showroom\b/ },
  { label: "Hardcoded 'Available · TCF' label", regex: /Available\s*·\s*TCF/ },
  { label: "Hardcoded 'Site HOU' label", regex: /\bSite HOU\b/ },
  { label: "Hardcoded 'Site TCF' label", regex: /\bSite TCF\b/ },
  { label: "Hardcoded 'Select Existing TCF Supplier' label", regex: /Select Existing TCF Supplier/ },
  { label: "Unscoped cross-tenant localStorage key 'nqt-goals'", regex: /localStorage\.(get|set)Item\("nqt-goals"\)/ },
];

const PUBLIC_AUTH_UI_FILES = [
  "artifacts/nqt/src/pages/login.tsx",
  "artifacts/nqt/src/pages/home.tsx",
];

const REQUIRED_RLS_TABLES = [
  "public.suppliers",
  "public.birthstones",
  "public.supplier_contacts",
  "public.platform_quota_overrides",
  "public.platform_rate_limit_windows",
  "tenants.deletion_requests",
  "tenants.app_settings",
  "tenants.email_provider_configs",
  "tenants.ai_provider_configs",
  "tenants.ai_execution_logs",
  "tenants.files",
  "tenants.tenant_storage_usage",
  "tenants.organization_invitations",
  "tenants.organization_usage_events",
  "tenants.tenant_feature_flag_overrides",
  "tenants.tenant_seo_audits",
  "users.system_users",
  "users.user_activity_events",
  "tcf.stone_suppliers",
  "tcf.material_order_codes",
  "community.clients",
  "community.ship_to_contacts",
  "procurement.orders",
  "procurement.supplier_invoices",
  "procurement.supplier_invoice_items",
  "procurement.containers",
  "procurement.physical_containers",
  "procurement.material_orders",
  "procurement.supplier_packing_lists",
  "procurement.supplier_packing_list_bundles",
  "procurement.supplier_packing_list_items",
  "procurement.procurement_plans",
  "procurement.procurement_plan_lines",
  "procurement.shipment_documents",
  "inventory.bundles",
  "inventory.slabs",
  "inventory.bundle_photos",
  "inventory.remnants",
  "sales.sales_quotes",
  "sales.quote_line_items",
  "sales.quote_edit_events",
  "sales.sales_invoices",
  "sales.sales_invoice_items",
  "sales.sales_goals",
  "operations.movement_memos",
  "payments.payment_provider_configs",
  "payments.payment_transactions",
  "finance.slab_cost_ledger",
  "finance.landed_cost_allocations",
  "finance.cost_layers",
  "finance.cogs_entries",
  "finance.pricing_variances",
  "finance.standard_costs",
  "finance.cost_allocations",
  "finance.inventory_receipts",
  "finance.inventory_issues",
  "warehouse.organization_facilities",
  "warehouse.dens",
  "reports.saved_reports",
];

const RLS_SCHEMA_FILES: Record<string, string> = {
  "public.suppliers": "lib/db/src/schema/birthstones.ts",
  "public.birthstones": "lib/db/src/schema/birthstones.ts",
  "public.supplier_contacts": "lib/db/src/schema/supplier-contacts.ts",
  "users.system_users": "lib/db/src/schema/governance.ts",
  "tenants.deletion_requests": "lib/db/src/schema/governance.ts",
  "tenants.app_settings": "lib/db/src/schema/settings.ts",
  "tenants.email_provider_configs": "lib/db/src/schema/settings.ts",
  "tenants.ai_provider_configs": "lib/db/src/schema/settings.ts",
  "tenants.ai_execution_logs": "lib/db/src/schema/settings.ts",
  "tenants.files": "lib/db/src/schema/files.ts",
  "tenants.tenant_storage_usage": "lib/db/src/schema/files.ts",
  "tenants.organization_invitations": "lib/db/src/schema/invitations.ts",
  "tenants.organization_usage_events": "lib/db/src/schema/usage.ts",
  "tenants.tenant_feature_flag_overrides": "lib/db/src/schema/platform-operations.ts",
  "tenants.tenant_seo_audits": "lib/db/src/schema/activity.ts",
  "users.user_activity_events": "lib/db/src/schema/activity.ts",
  "tcf.stone_suppliers": "lib/db/src/schema/tcf-catalog.ts",
  "tcf.material_order_codes": "lib/db/src/schema/tcf-catalog.ts",
  "community.clients": "lib/db/src/schema/clients.ts",
  "community.ship_to_contacts": "lib/db/src/schema/clients.ts",
  "procurement.orders": "lib/db/src/schema/procurement.ts",
  "procurement.supplier_invoices": "lib/db/src/schema/birthstones.ts",
  "procurement.supplier_invoice_items": "lib/db/src/schema/procurement.ts",
  "procurement.containers": "lib/db/src/schema/inventory.ts",
  "procurement.physical_containers": "lib/db/src/schema/procurement.ts",
  "procurement.material_orders": "lib/db/src/schema/procurement.ts",
  "procurement.supplier_packing_lists": "lib/db/src/schema/supplier-packing-lists.ts",
  "procurement.supplier_packing_list_bundles": "lib/db/src/schema/supplier-packing-lists.ts",
  "procurement.supplier_packing_list_items": "lib/db/src/schema/supplier-packing-lists.ts",
  "procurement.procurement_plans": "lib/db/src/schema/procurement.ts",
  "procurement.procurement_plan_lines": "lib/db/src/schema/procurement.ts",
  "procurement.shipment_documents": "lib/db/src/schema/shipment-documents.ts",
  "inventory.bundles": "lib/db/src/schema/inventory.ts",
  "inventory.slabs": "lib/db/src/schema/inventory.ts",
  "inventory.bundle_photos": "lib/db/src/schema/bundle-photos.ts",
  "inventory.remnants": "lib/db/src/schema/inventory.ts",
  "sales.sales_quotes": "lib/db/src/schema/quotes.ts",
  "sales.quote_line_items": "lib/db/src/schema/quotes.ts",
  "sales.quote_edit_events": "lib/db/src/schema/quote-edit-events.ts",
  "sales.sales_invoices": "lib/db/src/schema/sales-invoices.ts",
  "sales.sales_invoice_items": "lib/db/src/schema/sales-invoices.ts",
  "sales.sales_goals": "lib/db/src/schema/sales-goals.ts",
  "operations.movement_memos": "lib/db/src/schema/movements.ts",
  "payments.payment_provider_configs": "lib/db/src/schema/settings.ts",
  "payments.payment_transactions": "lib/db/src/schema/payments.ts",
  "finance.slab_cost_ledger": "lib/db/src/schema/finance.ts",
  "finance.landed_cost_allocations": "lib/db/src/schema/finance.ts",
  "finance.cost_layers": "lib/db/src/schema/finance.ts",
  "finance.cogs_entries": "lib/db/src/schema/finance.ts",
  "finance.pricing_variances": "lib/db/src/schema/finance.ts",
  "finance.standard_costs": "lib/db/src/schema/finance.ts",
  "finance.cost_allocations": "lib/db/src/schema/finance.ts",
  "finance.inventory_receipts": "lib/db/src/schema/finance.ts",
  "finance.inventory_issues": "lib/db/src/schema/finance.ts",
  "warehouse.organization_facilities": "lib/db/src/schema/facilities.ts",
  "warehouse.dens": "lib/db/src/schema/warehouse.ts",
  "reports.saved_reports": "lib/db/src/schema/reports.ts",
};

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

// Guardrail: the invariant checklist, coverage map, and runnable test files must stay in sync.
const testingCanonContent = readFileSync(join(ROOT, "docs/testing-canon.md"), "utf8");
const coverageAuditContent = readFileSync(join(ROOT, "docs/test-coverage-audit.md"), "utf8");
const invariantSection =
  testingCanonContent.match(/## Mandatory etch Invariants Under Test([\s\S]*?)(?=\n## )/)?.[1] ?? "";
const invariantNumbers = [...invariantSection.matchAll(/^\s*(\d+)\.\s+\*\*/gm)].map((match) => Number(match[1]));
const coverageNumbers = [...coverageAuditContent.matchAll(/^\|\s*(\d+)\s*\|/gm)].map((match) => Number(match[1]));
if (invariantNumbers.length === 0 || invariantNumbers.join(",") !== coverageNumbers.join(",")) {
  failures.push("Testing canon / coverage audit drift: invariant numbers must match in order");
}
for (const [, testFile] of coverageAuditContent.matchAll(/`([A-Za-z0-9.-]+\.test\.ts)`/g)) {
  if (!sourceFiles.some((file) => file.endsWith(`/${testFile}`))) {
    failures.push(`Coverage audit references a missing test file: ${testFile}`);
  }
}

// Guardrail: the root gate sequence and Replit Project workflow must run the same checks.
const rootPackage = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
  scripts?: Record<string, string>;
};
const expectedGates = ["canon-check", "lint", "typecheck", "test", "smoke", "build"];
const expectedCheckScript = expectedGates.map((gate) => `pnpm run ${gate}`).join(" && ");
if (rootPackage.scripts?.check !== expectedCheckScript) {
  failures.push(`Gate drift: package.json check must run ${expectedCheckScript}`);
}
const replitConfig = readFileSync(join(ROOT, ".replit"), "utf8");
const projectWorkflow =
  replitConfig.match(/\[\[workflows\.workflow\]\]\s*\nname = "Project"([\s\S]*?)(?=\n\[\[workflows\.workflow\]\]|\s*$)/)?.[1] ?? "";
for (const gate of expectedGates) {
  if (!projectWorkflow.includes(`args = "${gate}"`)) {
    failures.push(`Gate drift: Replit Project workflow is missing "${gate}"`);
  }
}

// Guardrail: operational API router must bind the authenticated tenant to a request-local DB transaction.
const routesIndexPath = join(ROOT, "artifacts/api-server/src/routes/index.ts");
const routesIndexContent = readFileSync(routesIndexPath, "utf8");
if (!/router\.use\(\s*requireAuth\s*,\s*requireTenant\s*,\s*tenantRlsContextMiddleware\s*,\s*requireActiveTrialForWrites\s*\)/.test(routesIndexContent)) {
  failures.push(
    "Tenant gate violation: protected routes must bind a request-scoped tenant RLS transaction between requireTenant and write gating",
  );
}

// Guardrail: RLS must be forced and fail closed without a tenant or explicitly trusted context.
const rlsPath = join(ROOT, "lib/db/src/rls.ts");
const rlsContent = readFileSync(rlsPath, "utf8");
for (const table of REQUIRED_RLS_TABLES) {
  if (!rlsContent.includes(`"${table}"`)) {
    failures.push(`RLS registry violation: "${table}" missing from TENANT_RLS_TABLES in lib/db/src/rls.ts`);
  }
}
for (const [table, schemaRel] of Object.entries(RLS_SCHEMA_FILES)) {
  if (!REQUIRED_RLS_TABLES.includes(table)) {
    failures.push(`RLS schema guard violation: "${table}" is not in REQUIRED_RLS_TABLES`);
  }
  const schemaContent = readFileSync(join(ROOT, schemaRel), "utf8");
  if (!schemaContent.includes('organizationId: integer("organization_id")')) {
    failures.push(`RLS schema violation: "${table}" must own an organization_id column in ${schemaRel}`);
  }
}
if (!/ALTER TABLE \$\{target\} FORCE ROW LEVEL SECURITY/.test(rlsContent)) {
  failures.push("RLS policy violation: every tenant table must FORCE ROW LEVEL SECURITY");
}
if (
  !/app\.tenant_rls_bypass/.test(rlsContent) ||
  !/organization_id\s*=\s*NULLIF\(current_setting\('app\.current_organization_id', true\), ''\)::integer/.test(rlsContent) ||
  /current_setting\('app\.current_organization_id', true\)[\s\S]{0,80}IS NULL\s+OR/.test(rlsContent)
) {
  failures.push("RLS policy violation: missing tenant equality or fail-closed trusted-context policy");
}

const serverIndexContent = readFileSync(join(ROOT, "artifacts/api-server/src/index.ts"), "utf8");
if (!serverIndexContent.includes("ensureTenantRlsPolicies")) {
  failures.push("Startup RLS violation: artifacts/api-server/src/index.ts must invoke ensureTenantRlsPolicies()");
}
if (
  serverIndexContent.indexOf("await backfillSupplierContactOrganizations") === -1 ||
  serverIndexContent.indexOf("await ensureTenantRlsPolicies") === -1 ||
  serverIndexContent.indexOf("await backfillSupplierContactOrganizations") > serverIndexContent.indexOf("await ensureTenantRlsPolicies")
) {
  failures.push("RLS data backfill violation: supplier contact organizations must be backfilled before RLS policy setup");
}
if (!/Failed to seed database or apply RLS policies[\s\S]{0,120}process\.exit\(1\)/.test(serverIndexContent)) {
  failures.push("Startup fail-closed violation: API server must exit(1) if seeding, backfill, or RLS setup fails");
}

// Guardrail: every Drizzle schema table declaring organization_id (except platform/auth tables) must be in TENANT_RLS_TABLES
const NON_TENANT_RLS_EXEMPT = new Set([
  "tenants.organization_memberships",
]);
// Vanessa creates a user-bound draft before the user has an organization; the API
// binds organization_id immediately after workspace creation.
const NULLABLE_ORGANIZATION_ID_EXEMPT = new Set([
  "tenants.onboarding_assistant_states",
]);
const SCHEMA_VAR_TO_NAME: Record<string, string> = {
  tenantsSchema: "tenants",
  usersSchema: "users",
  communitySchema: "community",
  procurementSchema: "procurement",
  inventorySchema: "inventory",
  salesSchema: "sales",
  operationsSchema: "operations",
  paymentsSchema: "payments",
  financeSchema: "finance",
  warehouseSchema: "warehouse",
  tcfSchema: "tcf",
  reportsSchema: "reports",
};
const schemaDir = join(ROOT, "lib/db/src/schema");
for (const fileName of readdirSync(schemaDir)) {
  if (!fileName.endsWith(".ts") || fileName === "index.ts" || fileName === "schemas.ts") continue;
  const content = readFileSync(join(schemaDir, fileName), "utf8");
  const tableDecls = Array.from(
    content.matchAll(/export\s+const\s+\w+\s*=\s*(pgTable|(\w+Schema)\.table)\(\s*"([a-z_]+)"/g),
  );
  for (let i = 0; i < tableDecls.length; i++) {
    const match = tableDecls[i]!;
    const start = match.index ?? 0;
    const end = tableDecls[i + 1]?.index ?? content.length;
    const block = content.slice(start, end);
    if (!block.includes('"organization_id"')) continue;
    const schemaName = match[1] === "pgTable" ? "public" : (SCHEMA_VAR_TO_NAME[match[2] ?? ""] ?? "public");
    if (!/integer\(\s*"organization_id"\s*\)[\s\S]{0,80}\.notNull\(\)/.test(block)
      && !NULLABLE_ORGANIZATION_ID_EXEMPT.has(`${schemaName}.${match[3]}`)) {
      failures.push(`Nullable tenant column violation: "${match[3]}" (in lib/db/src/schema/${fileName}) must declare organization_id .notNull()`);
    }
    const qualified = `${schemaName}.${match[3]}`;
    if (NON_TENANT_RLS_EXEMPT.has(qualified)) continue;
    if (!rlsContent.includes(`"${qualified}"`)) {
      failures.push(`Unregistered tenant table: "${qualified}" (in lib/db/src/schema/${fileName}) has organization_id but is missing from TENANT_RLS_TABLES`);
    }
  }
}

// Guardrail: public showroom route must never leak internal slab cost basis
const publicInventoryContent = readFileSync(join(ROOT, "artifacts/api-server/src/routes/public-inventory.ts"), "utf8");
if (/\bslabCostBasis\b/.test(publicInventoryContent)) {
  failures.push("Public showroom privacy violation: public-inventory.ts must never expose slabCostBasis");
}
const dbIndexContent = readFileSync(join(ROOT, "lib/db/src/index.ts"), "utf8");
if (
  !dbIndexContent.includes("AsyncLocalStorage") ||
  !dbIndexContent.includes("new Proxy(rootDb") ||
  !dbIndexContent.includes("withTenantTransaction") ||
  !dbIndexContent.includes("current.transaction.transaction(setContext)") ||
  !dbIndexContent.includes("current.bypass ? \"true\" : \"false\"")
) {
  failures.push("RLS context violation: tenant transactions must isolate nested contexts and restore parent policy settings");
}
const drizzledbConfig = readFileSync(join(ROOT, "lib/db/drizzle.config.ts"), "utf8");
for (const requiredSchema of [
  "public",
  "tenants",
  "users",
  "tcf",
  "community",
  "procurement",
  "inventory",
  "sales",
  "operations",
  "payments",
  "finance",
  "warehouse",
  "reports",
]) {
  if (!drizzledbConfig.includes(`"${requiredSchema}"`)) {
    failures.push(`Schema filter violation: "${requiredSchema}" missing from lib/db/drizzle.config.ts`);
  }
}
const reportingRoute = readFileSync(join(ROOT, "artifacts/api-server/src/routes/reporting.ts"), "utf8");
const reportingLogic = readFileSync(join(ROOT, "artifacts/api-server/src/lib/reporting.ts"), "utf8");
if (
  !reportingRoute.includes("salesInvoicesTable") ||
  !reportingRoute.includes("paymentTransactionsTable") ||
  !reportingLogic.includes("periodCollectedPayments") ||
  !reportingLogic.includes("periodPaidInvoices")
) {
  failures.push("Financial SSOT violation: reporting must use invoice snapshots and paid payment-ledger rows for realized sales");
}
const paymentWebhookRoute = readFileSync(join(ROOT, "artifacts/api-server/src/lib/payment-webhooks.ts"), "utf8");
if (!paymentWebhookRoute.includes("withTenantTransaction(org.id") || paymentWebhookRoute.includes("trustedRlsContextMiddleware")) {
  failures.push("Payment webhook isolation violation: resolve the tenant and handle webhooks in that tenant's RLS transaction");
}
const onboardingRoutes = readFileSync(join(ROOT, "artifacts/api-server/src/routes/onboarding.ts"), "utf8");
const onboardingIndex = readFileSync(join(ROOT, "artifacts/api-server/src/routes/index.ts"), "utf8");
for (const route of ["audit-public-inventory", "seed-inventory"]) {
  const routePattern = new RegExp(
    `router\\.post\\([\\s\\S]{0,160}\\/onboarding\\/${route}[\\s\\S]{0,220}requireTenant,\\s*tenantRlsContextMiddleware`,
  );
  if (!routePattern.test(onboardingRoutes)) {
    failures.push(`Onboarding isolation violation: "${route}" must use tenant-scoped RLS after tenant resolution`);
  }
}
if (
  !onboardingIndex.includes("authenticatedOnboardingRoute") ||
  !onboardingIndex.includes("/onboarding/audit-public-inventory") ||
  !onboardingIndex.includes("/onboarding/seed-inventory")
) {
  failures.push("Trusted RLS bypass violation: authenticated onboarding operations must not inherit pre-tenant bypass");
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

// Guardrail: procurement, reporting, and finance routes must enforce tenant organizationId scoping
for (const tenantRouteRel of [
  "artifacts/api-server/src/routes/procurement.ts",
  "artifacts/api-server/src/routes/reporting.ts",
  "artifacts/api-server/src/routes/finance.ts",
]) {
  const tenantRouteContent = readFileSync(join(ROOT, tenantRouteRel), "utf8");
  if (!/organizationId/.test(tenantRouteContent)) {
    failures.push(`Tenant scoping violation: ${tenantRouteRel} must scope queries by organizationId`);
  }
}

// Guardrail: global TCF reference catalog tables must remain global (no organization_id, not in TENANT_RLS_TABLES)
const tcfSchemaContent = readFileSync(join(ROOT, "lib/db/src/schema/tcf-catalog.ts"), "utf8");
for (const globalTcfTable of [
  "stone_classes",
  "stone_species",
  "stones",
  "stone_finishes",
  "material_codes",
  "user_roles",
  "conversion_factors",
  "qbr_birthstone_tokens",
  "qbr_birthstone_compositions",
  "qbr_segments",
  "qbr_identifiers",
  "product_journey",
]) {
  if (!tcfSchemaContent.includes(`"${globalTcfTable}"`)) {
    failures.push(`Global TCF catalog violation: "tcf.${globalTcfTable}" missing from lib/db/src/schema/tcf-catalog.ts`);
  }
  if (rlsContent.includes(`"tcf.${globalTcfTable}"`)) {
    failures.push(`Global TCF catalog violation: "tcf.${globalTcfTable}" must be global and NOT in TENANT_RLS_TABLES`);
  }
}

// Guardrail: 4 significant digits hard rule in unit-conversions.ts
const unitConvContent = readFileSync(join(ROOT, "artifacts/api-server/src/lib/unit-conversions.ts"), "utf8");
if (!unitConvContent.includes("CANONICAL_SIGNIFICANT_DIGITS = 4")) {
  failures.push("Unit conversion canon violation: CANONICAL_SIGNIFICANT_DIGITS must be locked to 4");
}

// Guardrail: routes must never import raw Anthropic SDK singleton directly; every Claude call must go through lib/tenant-claude.ts
for (const routeFile of readdirSync(join(ROOT, "artifacts/api-server/src/routes"))) {
  if (!routeFile.endsWith(".ts")) continue;
  const routeContent = readFileSync(join(ROOT, "artifacts/api-server/src/routes", routeFile), "utf8");
  if (routeContent.includes("@workspace/integrations-anthropic-ai")) {
    failures.push(
      `Claude tenant-sequestration violation: artifacts/api-server/src/routes/${routeFile} must use lib/tenant-claude.ts instead of importing @workspace/integrations-anthropic-ai directly`,
    );
  }
}

// Guardrail: packing-list HMAC analysisToken must bind organizationId
const packingListRouteContent = readFileSync(
  join(ROOT, "artifacts/api-server/src/routes/packing-list-ingest.ts"),
  "utf8",
);
if (!packingListRouteContent.includes("payload.organizationId !== organizationId")) {
  failures.push(
    "Packing-list token isolation violation: verifyAnalysis must verify payload.organizationId === organizationId",
  );
}

// Guardrail: Tenant-Scoped Claude Gateway must enforce cache-bleed rejection, prompt-injection framing, and tenant metadata attribution
const tenantClaudeContent = readFileSync(
  join(ROOT, "artifacts/api-server/src/lib/tenant-claude.ts"),
  "utf8",
);
for (const requiredGuard of [
  "assertNoCrossTenantPromptCache",
  "UNTRUSTED_DATA_SYSTEM_GUARDRAIL",
  "metadata: { user_id:",
]) {
  if (!tenantClaudeContent.includes(requiredGuard)) {
    failures.push(`Claude gateway guardrail violation: "${requiredGuard}" missing from lib/tenant-claude.ts`);
  }
}

// Guardrail: Google Drive integration must isolate per-tenant folders
const googleDriveContent = readFileSync(
  join(ROOT, "artifacts/api-server/src/lib/google-drive.ts"),
  "utf8",
);
if (!googleDriveContent.includes("tenant_${organizationId}_")) {
  failures.push("Google Drive isolation violation: google-drive.ts must scope folders per tenant (tenant_${organizationId}_...)");
}

// Guardrail: every document, photo, and file ingestion route must wire into tenant-files.ts and never regress to legacy /objects/uploads/ regexes
for (const fileRouteRel of [
  "artifacts/api-server/src/routes/storage.ts",
  "artifacts/api-server/src/routes/invoice-ingest.ts",
  "artifacts/api-server/src/routes/packing-list-ingest.ts",
  "artifacts/api-server/src/routes/shipment-documents.ts",
  "artifacts/api-server/src/routes/bundle-photos.ts",
]) {
  const fileRouteContent = readFileSync(join(ROOT, fileRouteRel), "utf8");
  if (!fileRouteContent.includes("../lib/tenant-files")) {
    failures.push(`Tenant file tracking violation: ${fileRouteRel} must wire into lib/tenant-files.ts`);
  }
  if (fileRouteContent.includes("/^\\/objects\\/uploads\\/[a-f0-9-]{36}$/")) {
    failures.push(`Legacy upload path regex violation: ${fileRouteRel} must use isCanonicalTenantUploadPath instead of hardcoded /objects/uploads/`);
  }
}
for (const downloadRouteRel of [
  "artifacts/api-server/src/routes/storage.ts",
  "artifacts/api-server/src/routes/shipment-documents.ts",
]) {
  const downloadContent = readFileSync(join(ROOT, downloadRouteRel), "utf8");
  if (!downloadContent.includes("X-Content-Type-Options") || !downloadContent.includes("recordTenantStorageUsage")) {
    failures.push(`Download security & egress metering violation: ${downloadRouteRel} must set X-Content-Type-Options: nosniff and call recordTenantStorageUsage`);
  }
}

// Guardrail: finance COGS/landed-cost/variance tables must use exact bigint cents + currency
const financeSchemaContent = readFileSync(join(ROOT, "lib/db/src/schema/finance.ts"), "utf8");
for (const requiredCol of ["total_amount_cents", "amount_cents", "cost_cents", "variance_cents", "currency"]) {
  if (!financeSchemaContent.includes(`"${requiredCol}"`)) {
    failures.push(`Finance exact-money violation: "${requiredCol}" missing from lib/db/src/schema/finance.ts`);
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

// Guardrail: mandatory seat enforcement (no ghost memberships without active system_users seat)
const tenantMiddlewareContent = readFileSync(
  join(ROOT, "artifacts/api-server/src/middlewares/tenantMiddleware.ts"),
  "utf8",
);
if (tenantMiddlewareContent.includes('"Organization Member"')) {
  failures.push(
    "Ghost membership violation: tenantMiddleware.ts must never synthesize a fallback Organization Member without an active system_users seat",
  );
}
if (
  !tenantMiddlewareContent.includes("r.systemUserId != null") ||
  !tenantMiddlewareContent.includes("!seat || !seat.isActive")
) {
  failures.push(
    "Seat enforcement violation: tenantMiddleware.ts must require a linked, active system_users seat for every membership",
  );
}

// Guardrail: 1 email = 1 org/tenant & invited-email verification in onboarding.ts
const onboardingRouteContent = readFileSync(
  join(ROOT, "artifacts/api-server/src/routes/onboarding.ts"),
  "utf8",
);
if (!onboardingRouteContent.includes("findExistingActiveOrgForUser")) {
  failures.push(
    "1-email-1-org violation: onboarding.ts must enforce findExistingActiveOrgForUser on org creation and invite acceptance",
  );
}
if (!onboardingRouteContent.includes("invitedEmail !== signedInEmail")) {
  failures.push(
    "Invitation guardrail violation: onboarding.ts must enforce exact invited-email match before accepting an invitation",
  );
}
if (!onboardingRouteContent.includes("setActiveOrgCookie")) {
  failures.push(
    "Active-org cookie violation: onboarding.ts must set etch_active_org on org creation, completion, and invite acceptance",
  );
}

// Guardrail: authenticated APIs must set private, no-store and Vary: Cookie to prevent cross-org 304 caching
if (
  !routesIndexContent.includes('"private, no-store"') ||
  !routesIndexContent.includes('"Vary", "Cookie"')
) {
  failures.push(
    "Cross-org cache violation: routes/index.ts must set Cache-Control: private, no-store and Vary: Cookie on authenticated API routes",
  );
}

// Guardrail: test helpers must clean up user_activity_events and platform_admin_audit_events so DAU/WAU/MAU never includes synthetic test data
const testAuthHelperContent = readFileSync(
  join(ROOT, "artifacts/api-server/src/__tests__/helpers/test-auth.ts"),
  "utf8",
);
if (
  !testAuthHelperContent.includes("userActivityEventsTable") ||
  !testAuthHelperContent.includes("platformAdminAuditEventsTable") ||
  !testAuthHelperContent.includes("tenantFilesTable") ||
  !testAuthHelperContent.includes("aiProviderConfigsTable")
) {
  failures.push(
    "Operational-metrics hygiene violation: test-auth.ts must clean up user_activity_events, platform_admin_audit_events, tenant_files, and ai_provider_configs",
  );
}

// Guardrail: master-admin operations router must require platform-admin role, trusted RLS context, and required audit reason
const opsRouterContent = readFileSync(
  join(ROOT, "artifacts/api-server/src/routes/super-admin-operations.ts"),
  "utf8",
);
if (
  !opsRouterContent.includes('router.use("/super-admin/operations", requirePlatformAdmin, trustedRlsContextMiddleware, requireAdminReason)')
) {
  failures.push(
    "Master-admin operations guard violation: super-admin-operations.ts must enforce requirePlatformAdmin, trustedRlsContextMiddleware, and requireAdminReason",
  );
}

// Guardrail: public showroom bundle-photo endpoint must only serve photos for unheld Site 2 showroom slabs with nosniff
if (
  !publicInventoryContent.includes("eq(slabsTable.whId, 2)") ||
  !publicInventoryContent.includes("eq(slabsTable.movementStage, 15)") ||
  !publicInventoryContent.includes("isNull(slabsTable.activeQuoteId)") ||
  !publicInventoryContent.includes('"X-Content-Type-Options", "nosniff"')
) {
  failures.push(
    "Public showroom photo boundary violation: public-inventory.ts must restrict bundle photos to unheld Site 2 showroom slabs and set X-Content-Type-Options: nosniff",
  );
}

// Guardrail: custom-schema migrations (0019 finance tables & 0020 overhead rate columns) must remain mirrored in db/production-objects.sql
const prodObjectsContent = readFileSync(join(ROOT, "db/production-objects.sql"), "utf8");
for (const requiredToken of [
  "equipment_wear_cost_per_sqft",
  "employment_cost_per_sqft",
  "finance.standard_costs",
  "finance.cost_allocations",
]) {
  if (!prodObjectsContent.includes(requiredToken)) {
    failures.push(`Production schema mirror violation: db/production-objects.sql missing "${requiredToken}"`);
  }
}

// Guardrails: browser boundary, session, build, supply-chain, and monitor-log rules (testing canon 25-27).
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const apiApp = read("artifacts/api-server/src/app.ts");
if (/origin:\s*(true|["']\*["'])/.test(apiApp) || !apiApp.includes("shouldBlockBrowserRequest") || !apiApp.includes("app.use(csrfProtectionMiddleware)")) {
  failures.push("Browser boundary violation: app.ts must keep the origin allowlist and CSRF middleware, with no wildcard CORS");
}
const authRoutes = read("artifacts/api-server/src/routes/auth.ts");
if (!/httpOnly: true,\s*secure: true,\s*sameSite: 'lax'/.test(authRoutes) || !authRoutes.includes("createSession(data, req.cookies?.[SESSION_COOKIE])")) {
  failures.push("Session violation: auth.ts must set httpOnly/secure/sameSite cookies and replace the previous session on login");
}
if (!/frame-ancestors 'self';/.test(read(".replit"))) {
  failures.push("Framing violation: production CSP in .replit must keep frame-ancestors 'self' only");
}
if (!/sourcemap:\s*false/.test(read("artifacts/nqt/vite.config.ts"))) {
  failures.push("Build violation: the public web build must not emit source maps");
}
const apiDependencies = (JSON.parse(read("artifacts/api-server/package.json")) as { dependencies: Record<string, string> }).dependencies;
for (const external of ["@anthropic-ai/sdk", "drizzle-orm", "express", "pg", "zod"]) {
  if (!apiDependencies[external]) failures.push(`Build violation: externalized package "${external}" must be a direct api-server dependency`);
}
if (/(tarball:|git\+|type: git)/.test(read("pnpm-lock.yaml"))) {
  failures.push("Supply-chain violation: pnpm-lock.yaml must not pull packages from Git or direct downloads");
}
if (Number(read("pnpm-workspace.yaml").match(/^minimumReleaseAge:\s*(\d+)/m)?.[1] ?? 0) < 1440) {
  failures.push("Supply-chain violation: minimumReleaseAge must be at least 1440 minutes");
}
for (const file of readdirSync(join(ROOT, "scripts/src")).filter((name) => name.endsWith("-monitor.ts"))) {
  if (!read(`scripts/src/${file}`).includes("logSentEvents(")) {
    failures.push(`Monitor log violation: ${file} must log each sent event and its initiator with logSentEvents`);
  }
}

// Guardrail: sign-out is POST-only, so a link or page visit to /api/logout leaves the user signed in.
for (const file of walk(join(ROOT, "artifacts/nqt/src"))) {
  if (/(href=\{?|location(\.href)?\s*=\s*)[^\n]*\/api\/logout/.test(readFileSync(file, "utf8"))) {
    failures.push(`Sign-out violation: ${file.slice(ROOT.length + 1)} must use useAuth().logout, not a link to /api/logout`);
  }
}

// Guardrail: inventory is soft-deleted; only the documented tenant purge may hard-delete.
const hardDeleteAllowed = ["routes/super-admin.ts"];
for (const file of walk(join(ROOT, "artifacts/api-server/src"))) {
  if (file.includes("__tests__") || hardDeleteAllowed.some((allowed) => file.endsWith(allowed))) continue;
  if (/\.delete\((slabs|bundles|containers|materialOrders|physicalContainers)Table\)/.test(readFileSync(file, "utf8"))) {
    failures.push(`Soft-delete violation: ${file.slice(ROOT.length + 1)} hard-deletes inventory rows; set status = -1`);
  }
}

// Guardrail: every import is a dependency declared by its own package or the workspace root.
const manifestNames = (path: string) => {
  const manifest = JSON.parse(read(path)) as Record<string, Record<string, string> | string | undefined>;
  return ["dependencies", "devDependencies", "peerDependencies"].flatMap((key) => Object.keys(manifest[key] ?? {}));
};
const rootDependencies = manifestNames("package.json");
const IMPORT_PATTERN = /(?:^\s*(?:import|export)\b[^'"`;]*?\bfrom\s*|^\s*import\s*|\bimport\(\s*)["']([^"'.][^"']*)["']/gm;
const isExternalPackage = (specifier: string) =>
  !/^(node:|@\/|@assets\/|virtual:|bun:)/.test(specifier) && !builtinModules.includes(specifier.split("/")[0]!);
const workspacePackages = ["artifacts", "lib", "lib/integrations"]
  .flatMap((parent) => (existsSync(join(ROOT, parent)) ? readdirSync(join(ROOT, parent)).map((name) => `${parent}/${name}`) : []))
  .concat("scripts")
  .filter((dir) => existsSync(join(ROOT, dir, "package.json")));
for (const dir of workspacePackages) {
  const declared = new Set([...rootDependencies, ...manifestNames(`${dir}/package.json`)]);
  const srcDir = join(ROOT, dir, "src");
  for (const file of existsSync(srcDir) ? walk(srcDir) : []) {
    if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
    for (const [, specifier] of readFileSync(file, "utf8").matchAll(IMPORT_PATTERN)) {
      const name = specifier!.split("/").slice(0, specifier!.startsWith("@") ? 2 : 1).join("/");
      if (isExternalPackage(specifier!) && !declared.has(name)) {
        failures.push(`Dependency violation: ${file.slice(ROOT.length + 1)} imports "${name}", which ${dir}/package.json does not declare`);
      }
    }
  }
}

// Guardrail (brand): the tagline is exact, and new screens use the shared wordmark instead of retyping it.
const RETYPED_WORDMARK_ALLOWED = ["pages/home.tsx", "pages/onboarding.tsx", "pages/vanessa-onboarding.tsx", "components/etch-wordmark.tsx"];
for (const file of walk(join(ROOT, "artifacts/nqt/src"))) {
  const text = readFileSync(file, "utf8").replace(/<\/?span[^>]*>/g, "");
  const rel = file.slice(ROOT.length + 1);
  if ((text.match(/unsiloed/gi)?.length ?? 0) !== (text.match(/Your business, unsiloed\./g)?.length ?? 0)) {
    failures.push(`Brand violation: ${rel} must use the exact tagline "Your business, unsiloed."`);
  }
  if (/>\s*tch\b|^\s*tch\.?\s*$/m.test(text) && !RETYPED_WORDMARK_ALLOWED.some((allowed) => file.endsWith(allowed))) {
    failures.push(`Brand violation: ${rel} must use EtchWordmark instead of retyping the logo`);
  }
}

if (failures.length > 0) {
  for (const f of failures) console.error(`FAIL  ${f}`);
  process.exit(1);
}

console.log(
  `PASS  Canon & hygiene check — ${sourceFiles.length} source files scanned, ${testFileCount} test files verified (0 focused/skipped tests, 0 leaked secrets, tenant gate & RLS registry & dynamic facility/prompt checks passed)`,
);
