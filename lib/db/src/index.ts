import { drizzle } from "drizzle-orm/node-postgres";
import { AsyncLocalStorage } from "node:async_hooks";
import pg from "pg";
import * as schema from "./schema";
import { sql } from "drizzle-orm";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

export const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const rootDb = drizzle(pool, { schema });
type TenantTransaction = Parameters<Parameters<typeof rootDb.transaction>[0]>[0];
type DbContext = {
  transaction: TenantTransaction;
  organizationId: number | null;
  bypass: boolean;
};

const dbContext = new AsyncLocalStorage<DbContext>();

export const db = new Proxy(rootDb, {
  get(target, property) {
    const activeDb = dbContext.getStore()?.transaction ?? target;
    const value = Reflect.get(activeDb, property, activeDb);
    return typeof value === "function" ? value.bind(activeDb) : value;
  },
});

async function runRlsTransaction<T>(
  organizationId: number | null,
  bypass: boolean,
  fn: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  const current = dbContext.getStore();
  if (current) {
    if (current.organizationId === organizationId && current.bypass === bypass) {
      return dbContext.run(current, () => fn(current.transaction));
    }
    const setContext = async (tx: TenantTransaction) => {
      await tx.execute(
        sql`SELECT set_config('app.current_organization_id', ${organizationId === null ? "" : String(organizationId)}, true)`,
      );
      await tx.execute(
        sql`SELECT set_config('app.tenant_rls_bypass', ${bypass ? "true" : "false"}, true)`,
      );
      return dbContext.run(
        { transaction: tx, organizationId, bypass },
        () => fn(tx),
      );
    };
    try {
      return await current.transaction.transaction(setContext);
    } finally {
      await current.transaction.execute(
        sql`SELECT set_config('app.current_organization_id', ${current.organizationId === null ? "" : String(current.organizationId)}, true)`,
      );
      await current.transaction.execute(
        sql`SELECT set_config('app.tenant_rls_bypass', ${current.bypass ? "true" : "false"}, true)`,
      );
    }
  }

  return rootDb.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.current_organization_id', ${organizationId === null ? "" : String(organizationId)}, true)`,
    );
    await tx.execute(
      sql`SELECT set_config('app.tenant_rls_bypass', ${bypass ? "true" : "false"}, true)`,
    );
    return dbContext.run(
      { transaction: tx, organizationId, bypass },
      () => fn(tx),
    );
  });
}

export function getCurrentRlsOrganizationId(): number | null {
  return dbContext.getStore()?.organizationId ?? null;
}

export function withTenantTransaction<T>(
  organizationId: number,
  fn: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  if (!Number.isInteger(organizationId) || organizationId < 1) {
    throw new Error("A positive organization ID is required for tenant-scoped work.");
  }
  return runRlsTransaction(organizationId, false, fn);
}

export function withTrustedRlsTransaction<T>(
  fn: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  return runRlsTransaction(null, true, fn);
}

export * from "./schema";
export * from "./rls";
