import { sql } from "drizzle-orm";
import { db } from "./index";

export const TENANT_RLS_TABLES = [
  // public (core tenant & master catalogs)
  "public.suppliers",
  "public.birthstones",
  // TCF normalized material catalog
  "tcf.stone_suppliers",
  "tcf.stone_classes",
  "tcf.stone_species",
  "tcf.stone_finishes",
  "tcf.material_codes",
  "tcf.material_order_codes",
  "community.clients",
  "public.system_users",
  "public.deletion_requests",
  "public.app_settings",
  "public.email_provider_configs",
  "public.organization_invitations",
  "public.organization_usage_events",
  "public.user_activity_events",
  "public.platform_feature_flags",
  "public.platform_quota_overrides",
  "public.platform_rate_limit_windows",
  // procurement
  "procurement.orders",
  "procurement.supplier_invoices",
  "procurement.supplier_invoice_items",
  "public.supplier_contacts",
  "procurement.containers",
  "procurement.physical_containers",
  "procurement.material_orders",
  "procurement.supplier_packing_lists",
  "procurement.supplier_packing_list_items",
  "procurement.procurement_plans",
  "procurement.procurement_plan_lines",
  "procurement.shipment_documents",
  // inventory
  "inventory.bundles",
  "inventory.slabs",
  "inventory.bundle_photos",
  // sales
  "sales.sales_quotes",
  "sales.quote_line_items",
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
  // warehouse
  "warehouse.organization_facilities",
  "warehouse.dens",
] as const;

export function parseQualifiedTable(qualified: string): { schema: string; table: string } {
  const [schema, table] = qualified.includes(".") ? qualified.split(".", 2) : ["public", qualified];
  return { schema: schema!, table: table! };
}

export async function ensureTenantRlsPolicies(): Promise<void> {
  for (const qualified of TENANT_RLS_TABLES) {
    const { schema, table } = parseQualifiedTable(qualified);
    const target = `"${schema}"."${table}"`;
    await db.execute(sql.raw(`ALTER TABLE ${target} ENABLE ROW LEVEL SECURITY`));
    await db.execute(sql.raw(`ALTER TABLE ${target} FORCE ROW LEVEL SECURITY`));
    await db.execute(sql.raw(`DROP POLICY IF EXISTS tenant_isolation_policy ON ${target}`));
    await db.execute(
      sql.raw(`
        CREATE POLICY tenant_isolation_policy ON ${target}
        USING (
          COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
          OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
        )
        WITH CHECK (
          COALESCE(NULLIF(current_setting('app.tenant_rls_bypass', true), ''), 'false') = 'true'
          OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
        )
      `),
    );
  }
}
