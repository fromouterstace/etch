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

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 30,
  idleTimeoutMillis: 30_000,
});
const rootDb = drizzle(pool, { schema });
type TenantTransaction = Parameters<Parameters<typeof rootDb.transaction>[0]>[0];
type DbContext = {
  transaction: TenantTransaction;
  organizationId: number | null;
  bypass: boolean;
  released: boolean;
};

const dbContext = new AsyncLocalStorage<DbContext>();

export const db = new Proxy(rootDb, {
  get(target, property) {
    const store = dbContext.getStore();
    const activeDb = store && !store.released ? store.transaction : target;
    const value = Reflect.get(activeDb, property, activeDb);
    return typeof value === "function" ? value.bind(activeDb) : value;
  },
});

function serializeClientQueries(tx: TenantTransaction): () => void {
  const txLike = tx as unknown as {
    session?: { client?: { query?: (...args: unknown[]) => unknown } };
    $client?: { query?: (...args: unknown[]) => unknown };
  };
  const client = txLike.session?.client ?? txLike.$client;
  if (!client || typeof client.query !== "function") {
    return () => {};
  }
  const hadOwnQuery = Object.prototype.hasOwnProperty.call(client, "query");
  const rawQuery = client.query;
  let tail: Promise<unknown> = Promise.resolve();
  client.query = ((...args: unknown[]) => {
    const hasCallback = typeof args[args.length - 1] === "function";
    if (hasCallback) {
      return rawQuery.apply(client, args);
    }
    const run = tail.then(
      () => rawQuery.apply(client, args),
      () => rawQuery.apply(client, args),
    );
    tail = run.catch(() => {});
    return run;
  }) as typeof client.query;
  return () => {
    if (hadOwnQuery) {
      client.query = rawQuery;
    } else {
      delete client.query;
    }
  };
}

async function applyRlsConfig(
  tx: TenantTransaction,
  organizationId: number | null,
  bypass: boolean,
): Promise<void> {
  await tx.execute(
    sql`SELECT set_config('app.current_organization_id', ${organizationId === null ? "" : String(organizationId)}, true), set_config('app.tenant_rls_bypass', ${bypass ? "true" : "false"}, true)`,
  );
}

async function runRlsTransaction<T>(
  organizationId: number | null,
  bypass: boolean,
  fn: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  const current = dbContext.getStore();
  if (current && !current.released) {
    if (current.organizationId === organizationId && current.bypass === bypass) {
      return dbContext.run(current, () => fn(current.transaction));
    }
    const setContext = async (tx: TenantTransaction) => {
      await applyRlsConfig(tx, organizationId, bypass);
      const nestedCtx: DbContext = {
        transaction: tx,
        organizationId,
        bypass,
        released: false,
      };
      try {
        return await dbContext.run(nestedCtx, () => fn(tx));
      } finally {
        nestedCtx.released = true;
      }
    };
    try {
      return await current.transaction.transaction(setContext);
    } finally {
      await current.transaction.execute(
        sql`SELECT set_config('app.current_organization_id', ${current.organizationId === null ? "" : String(current.organizationId)}, true), set_config('app.tenant_rls_bypass', ${current.bypass ? "true" : "false"}, true)`,
      );
    }
  }

  return rootDb.transaction(async (tx) => {
    const restoreClientQuery = serializeClientQueries(tx);
    const ctx: DbContext = {
      transaction: tx,
      organizationId,
      bypass,
      released: false,
    };
    try {
      await applyRlsConfig(tx, organizationId, bypass);
      return await dbContext.run(ctx, () => fn(tx));
    } finally {
      ctx.released = true;
      restoreClientQuery();
    }
  });
}

export function getCurrentRlsOrganizationId(): number | null {
  const store = dbContext.getStore();
  return store && !store.released ? store.organizationId : null;
}

export function getCurrentRlsContext(): { organizationId: number | null; bypass: boolean } | null {
  const store = dbContext.getStore();
  if (!store || store.released) return null;
  return { organizationId: store.organizationId, bypass: store.bypass };
}

export function runOutsideDbContext<T>(fn: () => T): T {
  return dbContext.exit(fn);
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
