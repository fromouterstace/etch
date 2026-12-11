import { sql } from "drizzle-orm";
import { db } from "./index";

export const TENANT_RLS_TABLES = [
  "suppliers",
  "supplier_invoices",
  "birthstones",
  "containers",
  "bundles",
  "slabs",
  "movement_memos",
  "clients",
  "sales_quotes",
  "sales_goals",
  "procurement_plans",
  "system_users",
  "deletion_requests",
  "app_settings",
  "payment_provider_configs",
  "email_provider_configs",
  "organization_facilities",
  "organization_invitations",
  "organization_usage_events",
  "user_activity_events",
  "bundle_photos",
] as const;

export async function ensureTenantRlsPolicies(): Promise<void> {
  for (const table of TENANT_RLS_TABLES) {
    await db.execute(sql.raw(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`));
    await db.execute(sql.raw(`DROP POLICY IF EXISTS tenant_isolation_policy ON "${table}"`));
    await db.execute(
      sql.raw(`
        CREATE POLICY tenant_isolation_policy ON "${table}"
        USING (
          NULLIF(current_setting('app.current_organization_id', true), '') IS NULL
          OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
        )
        WITH CHECK (
          NULLIF(current_setting('app.current_organization_id', true), '') IS NULL
          OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::integer
        )
      `),
    );
  }
}

export async function withTenantTransaction<T>(
  organizationId: number,
  fn: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.current_organization_id', ${String(organizationId)}, true)`,
    );
    return fn(tx);
  });
}
