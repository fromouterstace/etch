import { eq, sql } from "drizzle-orm";
import { db, organizationsTable } from "@workspace/db";
import { getUncachableStripeClient } from "./stripeClient";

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
      const productId = String(row.product_id);
      if (!map.has(productId)) {
        map.set(productId, {
          id: productId,
          name: String(row.product_name ?? ""),
          description: row.product_description ? String(row.product_description) : null,
          metadata: (row.product_metadata as Record<string, unknown> | null) ?? null,
          prices: [],
        });
      }
      if (row.price_id) {
        const recurring = (row.recurring as { interval?: string; interval_count?: number } | null) ?? null;
        map.get(productId)!.prices.push({
          id: String(row.price_id),
          unitAmount: row.unit_amount != null ? Number(row.unit_amount) : null,
          currency: String(row.currency ?? "usd"),
          interval: recurring?.interval ?? null,
          intervalCount: recurring?.interval_count ?? null,
          active: Boolean(row.price_active),
        });
      }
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

export async function getOrganizationStripeSubscription(organizationId: number) {
  const [org] = await db
    .select()
    .from(organizationsTable)
    .where(eq(organizationsTable.id, organizationId))
    .limit(1);

  if (!org) return null;

  let subscription: Record<string, unknown> | null = null;
  try {
    if (org.stripeSubscriptionId) {
      const result = await db.execute(
        sql`SELECT * FROM stripe.subscriptions WHERE id = ${org.stripeSubscriptionId} LIMIT 1`,
      );
      subscription = (result.rows[0] as Record<string, unknown> | undefined) ?? null;
    }

    if (!subscription && org.stripeCustomerId) {
      const result = await db.execute(
        sql`
          SELECT * FROM stripe.subscriptions
          WHERE customer = ${org.stripeCustomerId}
          ORDER BY created DESC NULLS LAST
          LIMIT 1
        `,
      );
      subscription = (result.rows[0] as Record<string, unknown> | undefined) ?? null;
      if (subscription?.id && String(subscription.id) !== org.stripeSubscriptionId) {
        await db
          .update(organizationsTable)
          .set({ stripeSubscriptionId: String(subscription.id), updatedAt: new Date() })
          .where(eq(organizationsTable.id, org.id));
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.includes("stripe.subscriptions")) throw err;
  }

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
