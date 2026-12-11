import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { and, eq, inArray, or } from "drizzle-orm";
import {
  db,
  movementMemosTable,
  organizationsTable,
  paymentProviderConfigsTable,
  quoteLineItemsTable,
  salesQuotesTable,
  slabsTable,
} from "@workspace/db";
import { decryptCredentials } from "./payment-providers";

export function verifySquareWebhookSignature(params: {
  rawBody: string;
  signatureHeader: string;
  notificationUrl: string;
  signatureKey: string;
}): boolean {
  const { rawBody, signatureHeader, notificationUrl, signatureKey } = params;
  if (!signatureHeader || !signatureKey) return false;
  const expected = createHmac("sha256", signatureKey)
    .update(notificationUrl + rawBody, "utf8")
    .digest("base64");
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(signatureHeader.trim(), "utf8");
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

export function verifyStripeWebhookSignature(params: {
  rawBody: string;
  signatureHeader: string;
  webhookSecret: string;
  nowSec?: number;
  toleranceSec?: number;
}): boolean {
  const { rawBody, signatureHeader, webhookSecret } = params;
  if (!signatureHeader || !webhookSecret) return false;

  const parts = signatureHeader.split(",").map((p) => p.trim());
  let timestamp: string | null = null;
  const v1Signatures: string[] = [];

  for (const part of parts) {
    const [k, v] = part.split("=");
    if (k === "t" && v) timestamp = v;
    if (k === "v1" && v) v1Signatures.push(v);
  }

  if (!timestamp || v1Signatures.length === 0) return false;
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum)) return false;

  const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
  const toleranceSec = params.toleranceSec ?? 300;
  if (Math.abs(nowSec - tsNum) > toleranceSec) return false;

  const expectedHex = createHmac("sha256", webhookSecret)
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");
  const expectedBuf = Buffer.from(expectedHex, "utf8");

  return v1Signatures.some((sig) => {
    const providedBuf = Buffer.from(sig, "utf8");
    return providedBuf.length === expectedBuf.length && timingSafeEqual(expectedBuf, providedBuf);
  });
}

export type ReconciliationTarget = {
  eventType: string;
  isPaid: boolean;
  externalPaymentId: string | null;
  invoiceCode: string | null;
  quoteCode: string | null;
};

function extractInvoiceCodeFromText(text: string | null | undefined): string | null {
  if (!text) return null;
  const match = text.match(/INV-[A-Za-z0-9_-]+/);
  return match ? match[0] : null;
}

export function extractInvoiceReconciliationTarget(
  provider: "square" | "stripe_connect",
  event: Record<string, unknown>,
): ReconciliationTarget {
  const eventType = String(event.type ?? "");

  if (provider === "square") {
    const data = (event.data as { object?: { payment?: Record<string, unknown> } } | undefined)?.object;
    const payment = data?.payment;
    const status = String(payment?.status ?? "").toUpperCase();
    const note = typeof payment?.note === "string" ? payment.note : null;
    const refId = typeof payment?.reference_id === "string" ? payment.reference_id : null;
    const invoiceCode = extractInvoiceCodeFromText(refId) ?? extractInvoiceCodeFromText(note) ?? refId;
    return {
      eventType,
      isPaid: (eventType === "payment.updated" || eventType === "payment.created") && status === "COMPLETED",
      externalPaymentId: payment?.id ? String(payment.id) : null,
      invoiceCode,
      quoteCode: null,
    };
  }

  const obj = (event.data as { object?: Record<string, unknown> } | undefined)?.object;
  const metadata = (obj?.metadata as Record<string, unknown> | undefined) ?? {};
  const paymentStatus = String(obj?.payment_status ?? "").toLowerCase();
  const isPaid =
    (eventType === "checkout.session.completed" && paymentStatus === "paid") ||
    eventType === "checkout.session.async_payment_succeeded";

  return {
    eventType,
    isPaid,
    externalPaymentId: obj?.payment_intent
      ? String(obj.payment_intent)
      : obj?.id
        ? String(obj.id)
        : null,
    invoiceCode:
      typeof metadata.invoice_code === "string"
        ? metadata.invoice_code
        : typeof obj?.client_reference_id === "string"
          ? obj.client_reference_id
          : null,
    quoteCode: typeof metadata.quote_code === "string" ? metadata.quote_code : null,
  };
}

export async function reconcilePaidInvoiceForTenant(params: {
  organizationId: number;
  provider: "square" | "stripe_connect";
  externalPaymentId: string | null;
  invoiceCode: string | null;
  quoteCode: string | null;
}): Promise<{ reconciled: boolean; alreadyPaid?: boolean; quoteId?: number; slabsClosed?: number }> {
  const matchClauses = [];
  if (params.invoiceCode) matchClauses.push(eq(salesQuotesTable.invoiceCode, params.invoiceCode));
  if (params.quoteCode) matchClauses.push(eq(salesQuotesTable.quoteCode, params.quoteCode));
  if (matchClauses.length === 0) return { reconciled: false };

  const [quote] = await db
    .select()
    .from(salesQuotesTable)
    .where(
      and(
        eq(salesQuotesTable.organizationId, params.organizationId),
        matchClauses.length === 1 ? matchClauses[0] : or(...matchClauses),
      ),
    )
    .limit(1);

  if (!quote) return { reconciled: false };
  if (quote.stage >= 4 && quote.paidAt != null) {
    return { reconciled: true, alreadyPaid: true, quoteId: quote.id, slabsClosed: 0 };
  }

  const now = new Date();
  const txId = params.externalPaymentId ?? `${params.provider.toUpperCase()}-${Date.now()}`;

  await db
    .update(salesQuotesTable)
    .set({
      stage: 4,
      paidAt: now,
      transactionId: txId,
    })
    .where(eq(salesQuotesTable.id, quote.id));

  const lineItems = await db
    .select({ slabId: quoteLineItemsTable.slabId })
    .from(quoteLineItemsTable)
    .where(eq(quoteLineItemsTable.quoteId, quote.id));

  const slabIds = lineItems
    .map((li) => li.slabId)
    .filter((id): id is number => id != null);

  let slabsClosed = 0;
  if (slabIds.length > 0) {
    const lockedSlabs = await db
      .select()
      .from(slabsTable)
      .where(
        and(
          eq(slabsTable.organizationId, params.organizationId),
          inArray(slabsTable.id, slabIds),
        ),
      );

    await db
      .update(slabsTable)
      .set({
        whId: 3,
        movementStage: 19,
        denCode: "3.0.0",
      })
      .where(
        and(
          eq(slabsTable.organizationId, params.organizationId),
          inArray(slabsTable.id, slabIds),
        ),
      );

    for (const slab of lockedSlabs) {
      await db.insert(movementMemosTable).values({
        organizationId: params.organizationId,
        entityType: "slab",
        entityId: slab.id,
        entityRef: slab.qbrSlabId,
        eventLabel: "Webhook Invoice Paid",
        fromStage: slab.movementStage,
        toStage: 19,
        fromDen: slab.denCode,
        toDen: "3.0.0",
        performedBy: `WEBHOOK_${params.provider.toUpperCase()}`,
        notes: `Auto-reconciled via ${params.provider} webhook (${txId}) for ${quote.invoiceCode ?? quote.quoteCode}.`,
      });
    }
    slabsClosed = lockedSlabs.length;
  }

  return { reconciled: true, alreadyPaid: false, quoteId: quote.id, slabsClosed };
}

export async function handleMerchantPaymentWebhook(req: Request, res: Response): Promise<void> {
  const rawProvider = String(req.params.provider ?? "").toLowerCase();
  const provider: "square" | "stripe_connect" | null =
    rawProvider === "square"
      ? "square"
      : rawProvider === "stripe" || rawProvider === "stripe_connect"
        ? "stripe_connect"
        : null;

  if (!provider) {
    res.status(400).json({ error: "Unsupported payment webhook provider." });
    return;
  }

  if (!Buffer.isBuffer(req.body)) {
    res.status(500).json({ error: "Webhook route must receive raw request body." });
    return;
  }

  const orgKey = String(req.params.organizationKey ?? "").trim().toLowerCase();
  const [org] = await db
    .select()
    .from(organizationsTable)
    .where(eq(organizationsTable.slug, orgKey))
    .limit(1);

  if (!org) {
    res.status(404).json({ error: "Organization not found." });
    return;
  }

  const [configRow] = await db
    .select()
    .from(paymentProviderConfigsTable)
    .where(eq(paymentProviderConfigsTable.organizationId, org.id))
    .limit(1);

  if (!configRow?.encryptedCredentials) {
    res.status(401).json({ error: "Webhook signing secret is not configured for this organization." });
    return;
  }

  let creds: Record<string, string>;
  try {
    creds = decryptCredentials(configRow.encryptedCredentials);
  } catch {
    res.status(500).json({ error: "Failed to decrypt webhook credentials." });
    return;
  }

  const rawBody = req.body.toString("utf8");
  let verified = false;

  if (provider === "square") {
    const sigHeader = String(req.headers["x-square-hmacsha256-signature"] ?? "");
    const proto = req.headers["x-forwarded-proto"] || req.protocol || "https";
    const host = req.headers["x-forwarded-host"] || req.headers.host || "";
    const notificationUrl = `${Array.isArray(proto) ? proto[0] : proto}://${Array.isArray(host) ? host[0] : host}${req.originalUrl}`;
    verified = verifySquareWebhookSignature({
      rawBody,
      signatureHeader: sigHeader,
      notificationUrl,
      signatureKey: creds.webhookSignatureKey ?? "",
    });
  } else {
    const sigHeader = String(req.headers["stripe-signature"] ?? "");
    verified = verifyStripeWebhookSignature({
      rawBody,
      signatureHeader: sigHeader,
      webhookSecret: creds.webhookSecret ?? "",
    });
  }

  if (!verified) {
    res.status(401).json({ error: "Invalid webhook signature." });
    return;
  }

  let event: Record<string, unknown>;
  try {
    event = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    res.status(400).json({ error: "Invalid JSON payload." });
    return;
  }

  const target = extractInvoiceReconciliationTarget(provider, event);
  if (!target.isPaid) {
    res.status(200).json({ received: true, reconciled: false, eventType: target.eventType });
    return;
  }

  const result = await reconcilePaidInvoiceForTenant({
    organizationId: org.id,
    provider,
    externalPaymentId: target.externalPaymentId,
    invoiceCode: target.invoiceCode,
    quoteCode: target.quoteCode,
  });

  res.status(200).json({ received: true, eventType: target.eventType, ...result });
}
