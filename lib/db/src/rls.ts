import { sql } from "drizzle-orm";
import { db } from "./index";

export const TENANT_RLS_TABLES = [
  // public (legacy master catalogs & platform-scoped tenant overrides)
  "public.suppliers",
  "public.birthstones",
  "public.supplier_contacts",
  "public.platform_quota_overrides",
  "public.platform_rate_limit_windows",
  // tenants schema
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
  "tenants.onboarding_assistant_states",
  // users schema
  "users.system_users",
  "users.user_activity_events",
  // TCF normalized material catalog (tenant-scoped supplier/order tables; stone_classes/species/stones/finishes/material_codes are global)
  "tcf.stone_suppliers",
  "tcf.material_order_codes",
  "community.clients",
  "community.ship_to_contacts",
  // procurement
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
  // inventory
  "inventory.bundles",
  "inventory.slabs",
  "inventory.bundle_photos",
  "inventory.remnants",
  // sales
  "sales.sales_quotes",
  "sales.quote_line_items",
  "sales.quote_edit_events",
  "sales.sales_invoices",
  "sales.sales_invoice_items",
  "sales.sales_goals",
  // operations
  "operations.movement_memos",
  // payments
  "payments.payment_provider_configs",
  "payments.payment_transactions",
  // finance
  "finance.slab_cost_ledger",
  "finance.landed_cost_allocations",
  "finance.cost_layers",
  "finance.cogs_entries",
  "finance.pricing_variances",
  "finance.standard_costs",
  "finance.cost_allocations",
  "finance.inventory_receipts",
  "finance.inventory_issues",
  "finance.stone_class_density_overrides",
  "finance.cost_allocation_settings",
  "finance.supplier_invoice_matches",
  "finance.quickbooks_connections",
  "finance.accounting_sync_events",
  // warehouse
  "warehouse.organization_facilities",
  "warehouse.dens",
  // reports
  "reports.saved_reports",
] as const;

export function parseQualifiedTable(qualified: string): { schema: string; table: string } {
  const [schema, table] = qualified.includes(".") ? qualified.split(".", 2) : ["public", qualified];
  return { schema: schema!, table: table! };
}

function hasExpectedTenantPolicy(
  qual: string | null | undefined,
  withCheck: string | null | undefined,
): boolean {
  if (!qual || !withCheck) return false;
  return (
    qual.includes("app.tenant_rls_bypass") &&
    qual.includes("app.current_organization_id") &&
    qual.includes("organization_id") &&
    withCheck.includes("app.tenant_rls_bypass") &&
    withCheck.includes("app.current_organization_id") &&
    withCheck.includes("organization_id")
  );
}

type RlsCatalogRow = {
  qualified_name: string;
  rls_enabled: boolean;
  rls_forced: boolean;
  policy_qual: string | null;
  policy_with_check: string | null;
};

export async function ensureTenantRlsPolicies(): Promise<void> {
  const tableLiterals = TENANT_RLS_TABLES.map((t) => `'${t.replace(/'/g, "''")}'`).join(", ");
  const catalogResult = await db.execute(
    sql.raw(`
      SELECT
        n.nspname || '.' || c.relname AS qualified_name,
        c.relrowsecurity AS rls_enabled,
        c.relforcerowsecurity AS rls_forced,
        p.qual AS policy_qual,
        p.with_check AS policy_with_check
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_policies p
        ON p.schemaname = n.nspname
       AND p.tablename = c.relname
       AND p.policyname = 'tenant_isolation_policy'
      WHERE (n.nspname || '.' || c.relname) = ANY(ARRAY[${tableLiterals}])
    `),
  );

  const byTable = new Map<string, RlsCatalogRow>();
  for (const row of catalogResult.rows as unknown as RlsCatalogRow[]) {
    byTable.set(row.qualified_name, row);
  }

  const tablesToFix = TENANT_RLS_TABLES.filter((qualified) => {
    const row = byTable.get(qualified);
    return (
      !row ||
      !row.rls_enabled ||
      !row.rls_forced ||
      !hasExpectedTenantPolicy(row.policy_qual, row.policy_with_check)
    );
  });

  if (tablesToFix.length === 0) {
    return;
  }

  const statements: string[] = [];
  for (const qualified of tablesToFix) {
    const { schema, table } = parseQualifiedTable(qualified);
    const target = `"${schema}"."${table}"`;
    statements.push(
      `ALTER TABLE ${target} ENABLE ROW LEVEL SECURITY;`,
      `ALTER TABLE ${target} FORCE ROW LEVEL SECURITY;`,
      `DROP POLICY IF EXISTS tenant_isolation_policy ON ${target};`,
      `CREATE POLICY tenant_isolation_policy ON ${target}
        USING (
          COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
          OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
        )
        WITH CHECK (
          COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
          OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
        );`,
    );
  }

  await db.execute(sql.raw(`DO $rls$ BEGIN\n${statements.join("\n")}\nEND $rls$;`));
}
