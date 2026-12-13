import { eq, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { db, organizationsTable } from "@workspace/db";
import { getUncachableStripeClient } from "./stripeClient";

type StripeRow = Record<string, unknown>;

export type AdminBillingInvoice = {
  id: string;
  number: string | null;
  status: string;
  paid: boolean;
  amountDue: number;
  amountPaid: number;
  amountRemaining: number;
  amountRefunded: number;
  currency: string;
  createdAt: string | null;
  attemptCount: number;
  attempted: boolean;
  failedPayment: boolean;
  nextPaymentAttemptAt: string | null;
  lastPaymentError: string | null;
  paymentIntentId: string | null;
  chargeId: string | null;
  livemode: boolean;
  stripeDashboardUrl: string;
  hostedInvoiceUrl: string | null;
  invoicePdfUrl: string | null;
  canRefund: boolean;
};

export type AdminBillingSnapshot = {
  stripeDataAvailable: boolean;
  hasActiveSubscription: boolean;
  stripeCustomerId: string | null;
  stripeCustomerEmail: string | null;
  customerDelinquent: boolean;
  customerDashboardUrl: string | null;
  subscription: {
    id: string;
    status: string;
    currentPeriodEndAt: string | null;
    cancelAtPeriodEnd: boolean;
    livemode: boolean;
    stripeDashboardUrl: string;
  } | null;
  invoices: AdminBillingInvoice[];
};

export class AdminStripeBillingError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly refundRequested = false,
  ) {
    super(message);
    this.name = "AdminStripeBillingError";
  }
}

function stripeDashboardUrl(path: string, id: string, livemode: boolean): string {
  return `https://dashboard.stripe.com/${livemode ? "" : "test/"}${path}/${encodeURIComponent(id)}`;
}

function isoFromUnixSeconds(raw: unknown): string | null {
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : null;
}

function stripeId(raw: unknown): string | null {
  if (typeof raw === "string" && raw) return raw;
  if (raw && typeof raw === "object" && "id" in raw && typeof raw.id === "string") return raw.id;
  return null;
}

function getLastPaymentError(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const message = (raw as Record<string, unknown>).message;
  return typeof message === "string" ? message.slice(0, 500) : null;
}

function isMissingStripeSchema(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /relation "stripe\.(customers|subscriptions|invoices|refunds)" does not exist/i.test(message);
}

function mapInvoice(row: StripeRow): AdminBillingInvoice {
  const id = String(row.id);
  const paid = Boolean(row.paid);
  const amountPaid = Number(row.amount_paid ?? 0);
  const amountRefunded = Number(row.amount_refunded ?? 0);
  const attemptCount = Number(row.attempt_count ?? 0);
  const paymentIntentId = row.payment_intent == null ? null : String(row.payment_intent);
  const chargeId = row.charge == null ? null : String(row.charge);
  const livemode = Boolean(row.livemode);
  const attempted = Boolean(row.attempted);
  return {
    id,
    number: row.number == null ? null : String(row.number),
    status: String(row.status ?? "unknown"),
    paid,
    amountDue: Number(row.amount_due ?? 0),
    amountPaid,
    amountRemaining: Number(row.amount_remaining ?? 0),
    amountRefunded,
    currency: String(row.currency ?? "usd"),
    createdAt: isoFromUnixSeconds(row.created),
    attemptCount,
    attempted,
    failedPayment: !paid && attempted && attemptCount > 0,
    nextPaymentAttemptAt: isoFromUnixSeconds(row.next_payment_attempt),
    lastPaymentError: getLastPaymentError(row.last_finalization_error),
    paymentIntentId,
    chargeId,
    livemode,
    stripeDashboardUrl: stripeDashboardUrl("invoices", id, livemode),
    hostedInvoiceUrl: typeof row.hosted_invoice_url === "string" ? row.hosted_invoice_url : null,
    invoicePdfUrl: typeof row.invoice_pdf === "string" ? row.invoice_pdf : null,
    canRefund: paid
      && amountPaid > 0
      && amountRefunded === 0
      && Boolean(paymentIntentId || chargeId),
  };
}

export async function getOrganizationAdminBilling(
  organizationId: number,
): Promise<AdminBillingSnapshot | null> {
  const [organization] = await db
    .select({
      id: organizationsTable.id,
      stripeCustomerId: organizationsTable.stripeCustomerId,
      stripeSubscriptionId: organizationsTable.stripeSubscriptionId,
    })
    .from(organizationsTable)
    .where(eq(organizationsTable.id, organizationId))
    .limit(1);
  if (!organization) return null;

  try {
    const customerRows = organization.stripeCustomerId
      ? await db.execute(sql`
          SELECT email, delinquent, livemode
          FROM stripe.customers
          WHERE id = ${organization.stripeCustomerId}
          LIMIT 1
        `)
      : { rows: [] as StripeRow[] };
    const subscriptionRows = await db.execute(sql`
      SELECT id, status, current_period_end, cancel_at_period_end, livemode
      FROM stripe.subscriptions
      WHERE (${organization.stripeSubscriptionId} IS NOT NULL AND id = ${organization.stripeSubscriptionId})
         OR (${organization.stripeCustomerId} IS NOT NULL AND customer = ${organization.stripeCustomerId})
      ORDER BY CASE WHEN id = ${organization.stripeSubscriptionId} THEN 0 ELSE 1 END, created DESC
      LIMIT 1
    `);
    const activeSubscriptionRows = await db.execute(sql`
      SELECT EXISTS (
        SELECT 1
        FROM stripe.subscriptions
        WHERE (
          (${organization.stripeCustomerId} IS NOT NULL AND customer = ${organization.stripeCustomerId})
          OR (${organization.stripeSubscriptionId} IS NOT NULL AND id = ${organization.stripeSubscriptionId})
        )
          AND status IN ('active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused')
      ) AS has_active_subscription
    `);
    const invoiceRows = await db.execute(sql`
      SELECT
        i.id,
        i.number,
        i.status,
        i.paid,
        i.amount_due,
        i.amount_paid,
        i.amount_remaining,
        i.currency,
        i.created,
        i.attempt_count,
        i.attempted,
        i.next_payment_attempt,
        i.last_finalization_error,
        i.payment_intent,
        i.charge,
        i.livemode,
        i.hosted_invoice_url,
        i.invoice_pdf,
        coalesce((
          SELECT sum(r.amount)
          FROM stripe.refunds r
          WHERE r.status = 'succeeded'
            AND (
              (i.payment_intent IS NOT NULL AND r.payment_intent = i.payment_intent)
              OR (i.charge IS NOT NULL AND r.charge = i.charge)
            )
        ), 0)::bigint AS amount_refunded
      FROM stripe.invoices i
      WHERE (${organization.stripeCustomerId} IS NOT NULL AND i.customer = ${organization.stripeCustomerId})
         OR (${organization.stripeSubscriptionId} IS NOT NULL AND i.subscription = ${organization.stripeSubscriptionId})
      ORDER BY i.created DESC
      LIMIT 12
    `);
    const customer = customerRows.rows[0] as StripeRow | undefined;
    const subscription = subscriptionRows.rows[0] as StripeRow | undefined;
    const customerLivemode = customer ? Boolean(customer.livemode) : null;
    const subscriptionLivemode = subscription ? Boolean(subscription.livemode) : null;
    const livemode = subscriptionLivemode
      ?? customerLivemode
      ?? (invoiceRows.rows[0] ? Boolean((invoiceRows.rows[0] as StripeRow).livemode) : null);
    const invoices = (invoiceRows.rows as StripeRow[]).map(mapInvoice);
    return {
      stripeDataAvailable: true,
      hasActiveSubscription: Boolean((activeSubscriptionRows.rows[0] as StripeRow | undefined)?.has_active_subscription),
      stripeCustomerId: organization.stripeCustomerId,
      stripeCustomerEmail: typeof customer?.email === "string" ? customer.email : null,
      customerDelinquent: Boolean(customer?.delinquent),
      customerDashboardUrl: organization.stripeCustomerId && livemode != null
        ? stripeDashboardUrl("customers", organization.stripeCustomerId, livemode)
        : null,
      subscription: subscription
        ? {
            id: String(subscription.id),
            status: String(subscription.status ?? "unknown"),
            currentPeriodEndAt: isoFromUnixSeconds(subscription.current_period_end),
            cancelAtPeriodEnd: Boolean(subscription.cancel_at_period_end),
            livemode: Boolean(subscription.livemode),
            stripeDashboardUrl: stripeDashboardUrl(
              "subscriptions",
              String(subscription.id),
              Boolean(subscription.livemode),
            ),
          }
        : null,
      invoices,
    };
  } catch (error) {
    if (!isMissingStripeSchema(error)) throw error;
    return {
      stripeDataAvailable: false,
      hasActiveSubscription: false,
      stripeCustomerId: organization.stripeCustomerId,
      stripeCustomerEmail: null,
      customerDelinquent: false,
      customerDashboardUrl: null,
      subscription: null,
      invoices: [],
    };
  }
}

export async function createAdminFullInvoiceRefund(params: {
  organizationId: number;
  invoiceId: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  onRequest: (details: { amount: number; currency: string; chargeId: string }) => Promise<void>;
}): Promise<{ id: string; status: string | null; amount: number; currency: string }> {
  const stripe = await getUncachableStripeClient();
  let invoice: Stripe.Invoice;
  try {
    invoice = await stripe.invoices.retrieve(params.invoiceId);
  } catch {
    throw new AdminStripeBillingError("Stripe could not verify this invoice.", 404);
  }

  const invoiceCustomerId = stripeId(invoice.customer);
  const invoiceSubscriptionId = stripeId(invoice.subscription);
  const belongsToOrganization = (params.stripeCustomerId != null && invoiceCustomerId === params.stripeCustomerId)
    || (params.stripeSubscriptionId != null && invoiceSubscriptionId === params.stripeSubscriptionId);
  if (!belongsToOrganization) {
    throw new AdminStripeBillingError("Invoice does not belong to this organization.", 404);
  }
  if (!invoice.paid || invoice.status !== "paid") {
    throw new AdminStripeBillingError("Only paid invoices can be refunded.", 409);
  }

  const paymentIntentId = stripeId(invoice.payment_intent);
  let chargeId = stripeId(invoice.charge);
  if (!chargeId && paymentIntentId) {
    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ["latest_charge"] });
    if (paymentIntent.status !== "succeeded") {
      throw new AdminStripeBillingError("The invoice payment has not succeeded.", 409);
    }
    chargeId = stripeId(paymentIntent.latest_charge);
  }
  if (!chargeId) {
    throw new AdminStripeBillingError("Stripe did not provide a refundable charge for this invoice.", 409);
  }

  const charge = await stripe.charges.retrieve(chargeId);
  if (!charge.paid || !charge.captured) {
    throw new AdminStripeBillingError("Only captured Stripe charges can be refunded.", 409);
  }
  if (charge.refunded || charge.amount_refunded > 0) {
    throw new AdminStripeBillingError("This console only supports full refunds before any refund has been issued.", 409);
  }
  if (charge.amount <= 0) {
    throw new AdminStripeBillingError("The charge has no refundable balance.", 409);
  }

  await params.onRequest({ amount: charge.amount, currency: charge.currency, chargeId });
  let refund: Stripe.Refund;
  try {
    refund = await stripe.refunds.create(
      { charge: chargeId },
      { idempotencyKey: `etch-admin-full-refund-${params.organizationId}-${params.invoiceId}` },
    );
  } catch {
    throw new AdminStripeBillingError("Stripe could not process this refund. Check the invoice in Stripe.", 502, true);
  }
  return { id: refund.id, status: refund.status, amount: refund.amount, currency: refund.currency };
}
