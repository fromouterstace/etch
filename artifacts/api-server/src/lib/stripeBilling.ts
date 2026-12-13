import { eq, sql } from "drizzle-orm";
import { db, organizationsTable } from "@workspace/db";
import { getStripeSync, getUncachableStripeClient } from "./stripeClient";

export type BillingPrice = {
  id: string;
  unitAmount: number | null;
  currency: string;
  interval: string | null;
  intervalCount: number | null;
  active: boolean;
};

export type BillingPlan = {
  id: string;
  name: string;
  description: string | null;
  metadata: Record<string, unknown> | null;
  prices: BillingPrice[];
};

function appendBillingPlanRow(map: Map<string, BillingPlan>, row: Record<string, unknown>): void {
  const productId = String(row.product_id);
  let plan = map.get(productId);
  if (!plan) {
    plan = {
      id: productId,
      name: String(row.product_name ?? ""),
      description: row.product_description ? String(row.product_description) : null,
      metadata: (row.product_metadata as Record<string, unknown> | null) ?? null,
      prices: [],
    };
    map.set(productId, plan);
  }
  if (!row.price_id) return;

  const recurring = (row.recurring as { interval?: string; interval_count?: number } | null) ?? null;
  plan.prices.push({
    id: String(row.price_id),
    unitAmount: row.unit_amount != null ? Number(row.unit_amount) : null,
    currency: String(row.currency ?? "usd"),
    interval: recurring?.interval ?? null,
    intervalCount: recurring?.interval_count ?? null,
    active: Boolean(row.price_active),
  });
}

export async function listSyncedBillingPlans(): Promise<BillingPlan[]> {
  try {
    const result = await db.execute(sql`
      WITH active_products AS (
        SELECT id, name, description, metadata, active
        FROM stripe.products
        WHERE active = true
        ORDER BY id
        LIMIT 25
      )
      SELECT
        p.id AS product_id,
        p.name AS product_name,
        p.description AS product_description,
        p.metadata AS product_metadata,
        pr.id AS price_id,
        pr.unit_amount,
        pr.currency,
        pr.recurring,
        pr.active AS price_active
      FROM active_products p
      LEFT JOIN stripe.prices pr ON pr.product = p.id AND pr.active = true
      ORDER BY pr.unit_amount ASC NULLS LAST, p.id ASC
    `);

    const map = new Map<string, BillingPlan>();
    for (const row of result.rows as Array<Record<string, unknown>>) {
      appendBillingPlanRow(map, row);
    }
    return Array.from(map.values());
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("relation \"stripe.products\" does not exist")) {
      return [];
    }
    throw err;
  }
}

export async function listLiveStripeBillingPlans(): Promise<{ plans: BillingPlan[]; liveStripeConnected: boolean }> {
  try {
    const stripe = await getUncachableStripeClient();
    const [products, prices] = await Promise.all([
      stripe.products.list({ active: true, limit: 25 }),
      stripe.prices.list({ active: true, limit: 100 }),
    ]);
    const pricesByProduct = new Map<string, BillingPrice[]>();
    for (const pr of prices.data) {
      const productId = typeof pr.product === "string" ? pr.product : pr.product.id;
      const list = pricesByProduct.get(productId) ?? [];
      list.push({
        id: pr.id,
        unitAmount: pr.unit_amount,
        currency: pr.currency,
        interval: pr.recurring?.interval ?? null,
        intervalCount: pr.recurring?.interval_count ?? null,
        active: pr.active,
      });
      pricesByProduct.set(productId, list);
    }
    const plans: BillingPlan[] = products.data.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description ?? null,
      metadata: p.metadata ?? null,
      prices: (pricesByProduct.get(p.id) ?? []).sort((a, b) => (a.unitAmount ?? 0) - (b.unitAmount ?? 0)),
    }));
    return { plans, liveStripeConnected: true };
  } catch {
    return { plans: await listSyncedBillingPlans(), liveStripeConnected: false };
  }
}

export async function updateStripeProductPrice(params: {
  productId: string;
  unitAmountCents: number;
  currency: string;
  interval: "month" | "year";
  nickname?: string | null;
}) {
  const stripe = await getUncachableStripeClient();
  const existingPrices = await stripe.prices.list({ product: params.productId, active: true, limit: 50 });
  const createdPrice = await stripe.prices.create({
    product: params.productId,
    unit_amount: params.unitAmountCents,
    currency: params.currency.toLowerCase(),
    recurring: { interval: params.interval },
    nickname: params.nickname || undefined,
  });

  await stripe.products.update(params.productId, { default_price: createdPrice.id });

  const archivedPriceIds: string[] = [];
  for (const oldPrice of existingPrices.data) {
    if (oldPrice.id === createdPrice.id) continue;
    if (oldPrice.recurring?.interval !== params.interval) continue;
    await stripe.prices.update(oldPrice.id, { active: false });
    archivedPriceIds.push(oldPrice.id);
  }

  void getStripeSync()
    .then((sync) => sync.syncBackfill())
    .catch(() => {});

  return {
    productId: params.productId,
    newPriceId: createdPrice.id,
    unitAmountCents: createdPrice.unit_amount ?? params.unitAmountCents,
    currency: createdPrice.currency,
    interval: params.interval,
    archivedPriceIds,
  };
}

type StripeOrganization = typeof organizationsTable.$inferSelect;
type StripeSubscriptionRow = Record<string, unknown> | null;

async function findStripeSubscriptionById(id: string): Promise<StripeSubscriptionRow> {
  const result = await db.execute(
    sql`SELECT * FROM stripe.subscriptions WHERE id = ${id} LIMIT 1`,
  );
  return (result.rows[0] as Record<string, unknown> | undefined) ?? null;
}

async function findLatestStripeSubscriptionForCustomer(customerId: string): Promise<StripeSubscriptionRow> {
  const result = await db.execute(sql`
    SELECT * FROM stripe.subscriptions
    WHERE customer = ${customerId}
    ORDER BY created DESC NULLS LAST
    LIMIT 1
  `);
  return (result.rows[0] as Record<string, unknown> | undefined) ?? null;
}

async function persistStripeSubscriptionId(organizationId: number, subscriptionId: string): Promise<void> {
  await db
    .update(organizationsTable)
    .set({ stripeSubscriptionId: subscriptionId, updatedAt: new Date() })
    .where(eq(organizationsTable.id, organizationId));
}

function isStripeSubscriptionsSchemaMissing(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("stripe.subscriptions");
}

async function loadOrganizationSubscription(org: StripeOrganization): Promise<StripeSubscriptionRow> {
  try {
    let subscription = org.stripeSubscriptionId
      ? await findStripeSubscriptionById(org.stripeSubscriptionId)
      : null;

    if (!subscription && org.stripeCustomerId) {
      subscription = await findLatestStripeSubscriptionForCustomer(org.stripeCustomerId);
      if (subscription?.id && String(subscription.id) !== org.stripeSubscriptionId) {
        await persistStripeSubscriptionId(org.id, String(subscription.id));
      }
    }
    return subscription;
  } catch (error) {
    if (!isStripeSubscriptionsSchemaMissing(error)) throw error;
    return null;
  }
}

function formatOrganizationSubscription(
  org: StripeOrganization,
  subscription: StripeSubscriptionRow,
) {
  return {
    organizationId: org.id,
    organizationSlug: org.slug,
    organizationName: org.name,
    stripeCustomerId: org.stripeCustomerId ?? null,
    stripeSubscriptionId: (subscription?.id ? String(subscription.id) : org.stripeSubscriptionId) ?? null,
    subscription: subscription
      ? {
          id: String(subscription.id),
          status: String(subscription.status ?? "unknown"),
          currentPeriodEnd: subscription.current_period_end ?? null,
          cancelAtPeriodEnd: Boolean(subscription.cancel_at_period_end),
        }
      : null,
  };
}

export async function getOrganizationStripeSubscription(organizationId: number) {
  const [org] = await db
    .select()
    .from(organizationsTable)
    .where(eq(organizationsTable.id, organizationId))
    .limit(1);

  if (!org) return null;

  const subscription = await loadOrganizationSubscription(org);
  return formatOrganizationSubscription(org, subscription);
}

export async function ensureOrganizationStripeCustomer(params: {
  organizationId: number;
  organizationSlug: string;
  organizationName: string;
  email?: string | null;
}): Promise<string> {
  const [org] = await db
    .select()
    .from(organizationsTable)
    .where(eq(organizationsTable.id, params.organizationId))
    .limit(1);

  if (org?.stripeCustomerId) return org.stripeCustomerId;

  const stripe = await getUncachableStripeClient();
  const customer = await stripe.customers.create({
    name: params.organizationName,
    email: params.email ?? undefined,
    metadata: {
      organizationId: String(params.organizationId),
      organizationSlug: params.organizationSlug,
    },
  });

  await db
    .update(organizationsTable)
    .set({ stripeCustomerId: customer.id, updatedAt: new Date() })
    .where(eq(organizationsTable.id, params.organizationId));

  return customer.id;
}

export async function createTenantBillingCheckoutSession(params: {
  customerId: string;
  priceId: string;
  organizationId: number;
  organizationSlug: string;
  successUrl: string;
  cancelUrl: string;
}) {
  const stripe = await getUncachableStripeClient();
  return await stripe.checkout.sessions.create({
    customer: params.customerId,
    line_items: [{ price: params.priceId, quantity: 1 }],
    mode: "subscription",
    metadata: {
      organizationId: String(params.organizationId),
      organizationSlug: params.organizationSlug,
    },
    success_url: params.successUrl,
    cancel_url: params.cancelUrl,
  });
}

export async function createTenantBillingPortalSession(customerId: string, returnUrl: string) {
  const stripe = await getUncachableStripeClient();
  return await stripe.billingPortal.sessions.create({
    customer: customerId,
    return_url: returnUrl,
  });
}
