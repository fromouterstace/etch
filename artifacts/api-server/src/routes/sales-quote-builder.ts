import { Router, type IRouter } from "express";
import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  clientsTable,
  shipToContactsTable,
  paymentTransactionsTable,
  quoteLineItemsTable,
  salesQuotesTable,
  slabsTable,
  systemUsersTable,
  withTenantTransaction,
} from "@workspace/db";
import {
  loadSlabMaterialDetails,
} from "../lib/material-catalog";
import {
  claimReservedSlabRow,
  lockAvailableShowroomSlabs,
  recordSlabMemo,
  recordSlabMemosBatch,
  releaseReservedSlabRow,
  releaseReservedSlabRowsBatch,
} from "../lib/slab-reservation";
import {
  QUOTE_STAGE_LABELS,
  SALES_QUOTE_TIME_ZONE,
  buildQuoteCode,
  deriveThreeLetterInitials,
  extractInitialsFromUserCode,
  formatMmDdYyyyInTimeZone,
  resolveDenForStage,
} from "../lib/nqt-standards";
import { sendSalesQuoteEmail, type QuoteEmailResult } from "../lib/gmail-sender";
import { assertSalesObjectOwner, resolveAuthenticatedSeat } from "../lib/sales-ownership";
import { getOrCreateAppSettings, loadDecryptedPaymentProvider } from "./settings";
import { PAYMENT_PROVIDER_REGISTRY } from "../lib/payment-providers";
import { getFacilityZoneCounts } from "../lib/facilities";
import { commitRequestRlsTransaction } from "../middlewares/rlsContextMiddleware";

const router: IRouter = Router();

const SHOWROOM_DEN_PATTERN = /^2\.([1-9]|10)\.[0-9]$/;

export function computeQuotePricing(input: {
  subtotal: number;
  discountMode?: "amount" | "percent";
  discountValue?: number;
  salesTaxRatePercent: number;
  paymentProcessingFeePercent: number;
}) {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const subtotal = round2(Math.max(0, input.subtotal));
  const mode = input.discountMode === "percent" ? "percent" : "amount";
  const rawVal = Number.isFinite(input.discountValue) ? Math.max(0, Number(input.discountValue)) : 0;

  const discountPercent = mode === "percent" ? Math.min(100, rawVal) : null;
  const discountAmount =
    mode === "percent"
      ? round2(subtotal * (discountPercent! / 100))
      : round2(Math.min(subtotal, rawVal));

  const taxableSubtotal = round2(Math.max(0, subtotal - discountAmount));
  const salesTaxRatePercent = Math.max(0, input.salesTaxRatePercent);
  const paymentProcessingFeePercent = Math.max(0, input.paymentProcessingFeePercent);

  const salesTaxAmount = round2(taxableSubtotal * (salesTaxRatePercent / 100));
  const cashTotal = round2(taxableSubtotal + salesTaxAmount);
  const processingFeeAmount = round2(cashTotal * (paymentProcessingFeePercent / 100));
  const totalAmount = round2(cashTotal + processingFeeAmount);

  return {
    subtotal,
    discountMode: mode,
    discountPercent,
    discountAmount,
    taxableSubtotal,
    salesTaxRatePercent,
    salesTaxAmount,
    cashTotal,
    paymentProcessingFeePercent,
    processingFeeAmount,
    totalAmount,
  };
}

export function parseShowroomDen(denCode: string | null | undefined): {
  denCode: string;
  whLocationId: number;
  whSlot: number;
} {
  if (denCode && SHOWROOM_DEN_PATTERN.test(denCode)) {
    const [, loc, slot] = denCode.split(".").map(Number);
    return { denCode, whLocationId: loc!, whSlot: slot! };
  }
  return { denCode: "2.1.0", whLocationId: 1, whSlot: 0 };
}

export function nextQuoteSequenceForRepDate(
  existingQuoteCodes: string[],
  initials: string,
  date = new Date(),
  timeZone = SALES_QUOTE_TIME_ZONE,
): number {
  const prefix = `${deriveThreeLetterInitials(initials)}${formatMmDdYyyyInTimeZone(date, timeZone)}`;
  let maxSeq = 0;
  for (const code of existingQuoteCodes) {
    if (code.startsWith(prefix)) {
      const tail = Number(code.slice(prefix.length));
      if (Number.isInteger(tail) && tail > maxSeq) {
        maxSeq = tail;
      }
    }
  }
  return maxSeq + 1;
}

async function resolveRepProfile(salesRepUserId: string, organizationId: number) {
  const [user] = await db
    .select()
    .from(systemUsersTable)
    .where(
      and(
        eq(systemUsersTable.organizationId, organizationId),
        eq(systemUsersTable.userCode, salesRepUserId),
      ),
    );
  const fullName = user?.fullName ?? salesRepUserId;
  const initials = user
    ? deriveThreeLetterInitials(user.initials, user.fullName)
    : extractInitialsFromUserCode(salesRepUserId);
  return { fullName, initials };
}

async function recalculateTotals(quoteId: number, organizationId: number) {
  const items = await db
    .select()
    .from(quoteLineItemsTable)
    .where(
      and(
        eq(quoteLineItemsTable.quoteId, quoteId),
        eq(quoteLineItemsTable.organizationId, organizationId),
      ),
    );

  let subtotal = 0;
  let discountTotal = 0;
  for (const item of items) {
    if (item.lineType === "inventory") {
      subtotal += item.amount;
    } else if (item.amount < 0) {
      discountTotal += Math.abs(item.amount);
    } else {
      subtotal += item.amount;
    }
  }
  const totalAmount = Math.max(0, Math.round((subtotal - discountTotal) * 100) / 100);
  await db
    .update(salesQuotesTable)
    .set({
      subtotal: Math.round(subtotal * 100) / 100,
      discountTotal: Math.round(discountTotal * 100) / 100,
      totalAmount,
    })
    .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, organizationId)));
}

function formatBuilderQuoteShipToAndDeposit(quote: typeof salesQuotesTable.$inferSelect) {
  const depositPercent = quote.depositPercent ?? 50;
  return {
    shipToContactId: quote.shipToContactId ?? null,
    shipToName: quote.shipToName ?? null,
    shipToCompany: quote.shipToCompany ?? null,
    shipToEmail: quote.shipToEmail ?? null,
    shipToPhone: quote.shipToPhone ?? null,
    shipToAddress: quote.shipToAddress ?? null,
    depositPercent,
    depositAmount: Math.round(quote.totalAmount * (depositPercent / 100) * 100) / 100,
  };
}

function formatBuilderDetail(
  quote: typeof salesQuotesTable.$inferSelect,
  items: Array<typeof quoteLineItemsTable.$inferSelect>,
  slabs: Array<typeof slabsTable.$inferSelect>,
) {
  const sortedItems = [...items].sort((a, b) => a.lineNumber - b.lineNumber);
  const slabIds = sortedItems.map((i) => i.slabId).filter((id): id is number => id != null);
  const slabMap = new Map(slabs.map((s) => [s.id, s]));

  return {
    quote: {
      id: quote.id,
      quoteCode: quote.quoteCode,
      clientId: quote.clientId ?? null,
      invoiceCode: quote.invoiceCode ?? null,
      transactionId: quote.transactionId ?? null,
      clientName: quote.clientName,
      clientEmail: quote.clientEmail ?? null,
      clientPhone: quote.clientPhone ?? null,
      employeeInitials: quote.employeeInitials,
      salesRepUserId: quote.salesRepUserId,
      stage: quote.stage,
      stageLabel: QUOTE_STAGE_LABELS[quote.stage] ?? `Stage ${quote.stage}`,
      subtotal: quote.subtotal,
      discountTotal: quote.discountTotal,
      totalAmount: quote.totalAmount,
      ...formatBuilderQuoteShipToAndDeposit(quote),
      slabCount: slabIds.length,
      status: quote.status,
      quotedAt: quote.quotedAt ? quote.quotedAt.toISOString() : null,
      invoicedAt: quote.invoicedAt ? quote.invoicedAt.toISOString() : null,
      cancelledAt: quote.cancelledAt ? quote.cancelledAt.toISOString() : null,
      paidAt: quote.paidAt ? quote.paidAt.toISOString() : null,
      createdAt: quote.createdAt.toISOString(),
    },
    lineItems: sortedItems.map((i) => {
      const s = i.slabId ? slabMap.get(i.slabId) : undefined;
      return {
        id: i.id,
        quoteId: i.quoteId,
        lineNumber: i.lineNumber,
        lineType: i.lineType as "inventory" | "sales_metadata",
        slabId: i.slabId ?? null,
        qbrSlabId: s?.qbrSlabId ?? null,
        denCode: s?.denCode ?? null,
        originalDenCode: s?.originalDenCode ?? null,
        sqFt: s?.sqFt ?? null,
        description: i.description,
        amount: i.amount,
      };
    }),
  };
}

async function buildBuilderDetail(quoteId: number, organizationId: number) {
  const [quote] = await db
    .select()
    .from(salesQuotesTable)
    .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, organizationId)));
  if (!quote) return null;

  const items = await db
    .select()
    .from(quoteLineItemsTable)
    .where(
      and(
        eq(quoteLineItemsTable.quoteId, quoteId),
        eq(quoteLineItemsTable.organizationId, organizationId),
      ),
    );

  const slabIds = items.map((i) => i.slabId).filter((id): id is number => id != null);
  const slabs =
    slabIds.length > 0
      ? await db
          .select()
          .from(slabsTable)
          .where(and(eq(slabsTable.organizationId, organizationId), inArray(slabsTable.id, slabIds)))
      : [];

  return formatBuilderDetail(quote, items, slabs);
}

router.post("/quotes/draft", async (req, res, next) => {
  try {
    const authSeat = await resolveAuthenticatedSeat(req);
    const body = req.body as { salesRepUserId?: unknown };
    const requestedRepId =
      typeof body.salesRepUserId === "string" && body.salesRepUserId.trim()
        ? body.salesRepUserId.trim()
        : "";
    if (authSeat && requestedRepId && requestedRepId !== authSeat.userCode) {
      res.status(403).json({ error: "You can only create sales quotes under your own user account." });
      return;
    }
    const salesRepUserId = authSeat?.userCode || requestedRepId;
    if (!salesRepUserId) {
      res.status(400).json({ error: "salesRepUserId is required to start a draft quote." });
      return;
    }

    const rep = await resolveRepProfile(salesRepUserId, req.tenant!.organizationId);
    const existing = await db
      .select({ quoteCode: salesQuotesTable.quoteCode })
      .from(salesQuotesTable)
      .where(eq(salesQuotesTable.organizationId, req.tenant!.organizationId));
    const now = new Date();
    const timeZone = req.tenant!.organizationTimeZone;
    const seq = nextQuoteSequenceForRepDate(
      existing.map((q) => q.quoteCode),
      rep.initials,
      now,
      timeZone,
    );
    const quoteCode = buildQuoteCode(rep.initials, seq, now, timeZone);

    const [created] = await db
      .insert(salesQuotesTable)
      .values({
        organizationId: req.tenant!.organizationId,
        quoteCode,
        clientName: "Pending Contact",
        clientEmail: null,
        clientPhone: null,
        employeeInitials: rep.initials,
        salesRepUserId,
        stage: -1,
        status: 1,
        createdAt: now,
      })
      .returning();

    res.status(201).json(await buildBuilderDetail(created!.id, req.tenant!.organizationId));
  } catch (err) {
    next(err);
  }
});

router.patch("/quotes/:id/contact", async (req, res, next) => {
  try {
    const quoteId = Number(req.params.id);
    if (!Number.isInteger(quoteId) || quoteId <= 0) {
      res.status(400).json({ error: "Invalid quote ID." });
      return;
    }

    const body = req.body as { clientName?: unknown; clientEmail?: unknown; clientPhone?: unknown };
    const clientName =
      typeof body.clientName === "string" ? body.clientName.trim().replace(/\s+/g, " ") : "";
    if (!clientName) {
      res.status(400).json({ error: "Contact name is required." });
      return;
    }
    const clientEmail = typeof body.clientEmail === "string" && body.clientEmail.trim() ? body.clientEmail.trim() : null;
    const clientPhone = typeof body.clientPhone === "string" && body.clientPhone.trim() ? body.clientPhone.trim() : null;

    const [quote] = await db
      .select()
      .from(salesQuotesTable)
      .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, req.tenant!.organizationId)));
    if (!quote || quote.status !== 1) {
      res.status(404).json({ error: "Draft quote not found." });
      return;
    }
    const ownerCheck = await assertSalesObjectOwner(req, quote.salesRepUserId, "sales quote");
    if (!ownerCheck.ok) {
      res.status(ownerCheck.status).json({ error: ownerCheck.error });
      return;
    }

    const nameKey = clientName.normalize("NFKC").toLowerCase();
    const [client] = await db
      .insert(clientsTable)
      .values({
        organizationId: req.tenant!.organizationId,
        nameKey,
        name: clientName,
        email: clientEmail,
        phone: clientPhone,
        status: 1,
      })
      .onConflictDoUpdate({
        target: [clientsTable.organizationId, clientsTable.nameKey],
        set: {
          name: clientName,
          status: 1,
          ...(clientEmail !== null ? { email: clientEmail } : {}),
          ...(clientPhone !== null ? { phone: clientPhone } : {}),
          updatedAt: new Date(),
        },
      })
      .returning({ id: clientsTable.id });

    await db
      .update(salesQuotesTable)
      .set({ clientId: client!.id, clientName, clientEmail, clientPhone })
      .where(
        and(
          eq(salesQuotesTable.id, quoteId),
          eq(salesQuotesTable.organizationId, req.tenant!.organizationId),
        ),
      );

    res.json(await buildBuilderDetail(quoteId, req.tenant!.organizationId));
  } catch (err) {
    next(err);
  }
});

async function resolveShipToPayload(
  organizationId: number,
  quoteClientId: number | null,
  body: {
    shipToContactId?: unknown;
    name?: unknown;
    company?: unknown;
    email?: unknown;
    phone?: unknown;
    address?: unknown;
  },
) {
  const existingId = body.shipToContactId != null ? Number(body.shipToContactId) : null;
  if (existingId != null && isPositiveInt(existingId)) {
    const [row] = await db
      .select()
      .from(shipToContactsTable)
      .where(and(eq(shipToContactsTable.id, existingId), eq(shipToContactsTable.organizationId, organizationId)));
    if (!row) return { error: "Selected Ship To contact was not found." as const };
    return { row };
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const company = typeof body.company === "string" ? body.company.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const address = typeof body.address === "string" && body.address.trim() ? body.address.trim() : null;
  if (!name || !company || !email || !phone) {
    return { error: "Ship To name, company, email, and phone are required." as const };
  }
  const [created] = await db
    .insert(shipToContactsTable)
    .values({ organizationId, clientId: quoteClientId, name, company, email, phone, address, status: 1 })
    .returning();
  return { row: created! };
}

router.patch("/quotes/:id/ship-to", async (req, res, next) => {
  try {
    const quoteId = Number(req.params.id);
    if (!isPositiveInt(quoteId)) {
      res.status(400).json({ error: "Invalid quote ID." });
      return;
    }
    const orgId = req.tenant!.organizationId;
    const [quote] = await db
      .select()
      .from(salesQuotesTable)
      .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, orgId)));
    if (!quote || quote.status !== 1) {
      res.status(404).json({ error: "Draft quote not found." });
      return;
    }
    const ownerCheck = await assertSalesObjectOwner(req, quote.salesRepUserId, "sales quote");
    if (!ownerCheck.ok) {
      res.status(ownerCheck.status).json({ error: ownerCheck.error });
      return;
    }
    const resolved = await resolveShipToPayload(orgId, quote.clientId ?? null, req.body ?? {});
    if ("error" in resolved) {
      res.status(400).json({ error: resolved.error });
      return;
    }
    const { row } = resolved;
    await db
      .update(salesQuotesTable)
      .set({
        shipToContactId: row.id,
        shipToName: row.name,
        shipToCompany: row.company,
        shipToEmail: row.email,
        shipToPhone: row.phone,
        shipToAddress: row.address ?? null,
      })
      .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, orgId)));
    res.json(await buildBuilderDetail(quoteId, orgId));
  } catch (err) {
    next(err);
  }
});

function isPositiveInt(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

function formatSlabLineDescription(
  bs: { stoneSpeciesName?: string; stoneClassName?: string; stoneFinishName?: string } | undefined,
  slab: { qbrSlabId: string; sqFt: number },
): string {
  const species = bs?.stoneSpeciesName ?? "Stone";
  const stoneClass = bs?.stoneClassName ?? "";
  const finish = bs?.stoneFinishName ?? "";
  return `${species} ${stoneClass} ${finish} (${slab.qbrSlabId}) — ${slab.sqFt} sq ft`;
}

function resolveAttachSlabPrice(
  slab: { salesQuotePrice: number | null; sqFt: number },
  bs: { defaultPricePerSqFt?: number | null } | undefined,
): number {
  return slab.salesQuotePrice ?? Math.round((bs?.defaultPricePerSqFt ?? 100) * slab.sqFt);
}

function parseNonEmptyTrimmed(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

router.post("/quotes/:id/attach-slab", async (req, res, next) => {
  try {
    const quoteId = Number(req.params.id);
    const body = req.body as { slabId?: unknown; performedBy?: unknown };
    const slabId = Number(body.slabId);
    const performedBy = parseNonEmptyTrimmed(body.performedBy);

    if (!isPositiveInt(quoteId) || !isPositiveInt(slabId) || !performedBy) {
      res.status(400).json({ error: "quoteId, slabId, and performedBy are required." });
      return;
    }

    const [quote] = await db
      .select()
      .from(salesQuotesTable)
      .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, req.tenant!.organizationId)));
    if (!quote || quote.status !== 1 || quote.stage !== -1) {
      res.status(400).json({ error: "Slabs can only be attached to an Open Sales Draft." });
      return;
    }
    const ownerCheck = await assertSalesObjectOwner(req, quote.salesRepUserId, "sales quote");
    if (!ownerCheck.ok) {
      res.status(ownerCheck.status).json({ error: ownerCheck.error });
      return;
    }

    const locked = await lockAvailableShowroomSlabs(req.tenant!.organizationId, [slabId]);
    if (!locked.ok) {
      res.status(locked.status).json({ error: locked.error });
      return;
    }
    const slab = locked.slabs[0]!;

    const materialDetails = (await loadSlabMaterialDetails(quote.organizationId, [slab])).get(slab.id);
    const price = resolveAttachSlabPrice(slab, materialDetails);

    const existingItems = await db
      .select()
      .from(quoteLineItemsTable)
      .where(and(eq(quoteLineItemsTable.quoteId, quote.id), eq(quoteLineItemsTable.organizationId, quote.organizationId)));
    const oddNums = existingItems.filter((i) => i.lineType === "inventory").map((i) => i.lineNumber);
    const nextOddLine = oddNums.length > 0 ? Math.max(...oddNums) + 2 : 1;

    const claimed = await claimReservedSlabRow({
      organizationId: quote.organizationId,
      slab,
      quoteId: quote.id,
      nextStage: 15,
      retailPrice: price,
    });
    if (!claimed) {
      res.status(409).json({ error: `Slab ${slab.qbrSlabId} was just reserved by another quote.` });
      return;
    }

    await db.insert(quoteLineItemsTable).values({
      organizationId: quote.organizationId,
      quoteId: quote.id,
      lineNumber: nextOddLine,
      lineType: "inventory",
      slabId: slab.id,
      description: formatSlabLineDescription(materialDetails, slab),
      amount: price,
    });

    await recordSlabMemo({
      organizationId: quote.organizationId,
      slabId: slab.id,
      slabRef: slab.qbrSlabId,
      fromDen: slab.denCode,
      toDen: slab.denCode,
      fromStage: 15,
      toStage: 15,
      eventLabel: `Temporary Hold — Reserved on Draft Sales Quote ${quote.quoteCode}`,
      performedBy,
      notes: `Physical location preserved at Bay ${slab.denCode}; removed from public /onsite-inventory while draft ${quote.quoteCode} is open.`,
    });

    await recalculateTotals(quote.id, quote.organizationId);
    res.json(await buildBuilderDetail(quote.id, quote.organizationId));
  } catch (err) {
    next(err);
  }
});

router.delete("/quotes/:id/attach-slab/:slabId", async (req, res, next) => {
  try {
    const quoteId = Number(req.params.id);
    const slabId = Number(req.params.slabId);
    const performedBy =
      typeof req.query.performedBy === "string" && req.query.performedBy.trim()
        ? req.query.performedBy.trim()
        : "SALES_REP";

    if (!Number.isInteger(quoteId) || quoteId <= 0 || !Number.isInteger(slabId) || slabId <= 0) {
      res.status(400).json({ error: "Invalid quoteId or slabId." });
      return;
    }

    const [quote] = await db
      .select()
      .from(salesQuotesTable)
      .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, req.tenant!.organizationId)));
    if (!quote || quote.stage !== -1) {
      res.status(400).json({ error: "Slabs can only be removed from an Open Sales Draft." });
      return;
    }
    const ownerCheck = await assertSalesObjectOwner(req, quote.salesRepUserId, "sales quote");
    if (!ownerCheck.ok) {
      res.status(ownerCheck.status).json({ error: ownerCheck.error });
      return;
    }

    const [slab] = await db
      .select()
      .from(slabsTable)
      .where(
        and(
          eq(slabsTable.id, slabId),
          eq(slabsTable.organizationId, req.tenant!.organizationId),
          eq(slabsTable.activeQuoteId, quoteId),
        ),
      );
    if (!slab) {
      res.status(404).json({ error: "Slab is not attached to this draft quote." });
      return;
    }

    const releasedDen = await releaseReservedSlabRow({
      organizationId: quote.organizationId,
      slab,
    });

    await db
      .delete(quoteLineItemsTable)
      .where(
        and(
          eq(quoteLineItemsTable.quoteId, quoteId),
          eq(quoteLineItemsTable.organizationId, quote.organizationId),
          eq(quoteLineItemsTable.slabId, slab.id),
        ),
      );

    await recordSlabMemo({
      organizationId: quote.organizationId,
      slabId: slab.id,
      slabRef: slab.qbrSlabId,
      fromDen: slab.denCode,
      toDen: releasedDen,
      fromStage: slab.movementStage,
      toStage: 15,
      eventLabel: `Released from Draft Sales Quote ${quote.quoteCode}`,
      performedBy,
      notes: `Reservation released at Showroom Bay ${releasedDen}.`,
    });

    await recalculateTotals(quoteId, quote.organizationId);
    res.json(await buildBuilderDetail(quoteId, quote.organizationId));
  } catch (err) {
    next(err);
  }
});

router.post("/quotes/:id/cancel-draft", async (req, res, next) => {
  try {
    const quoteId = Number(req.params.id);
    const body = req.body as { performedBy?: unknown };
    const performedBy =
      typeof body.performedBy === "string" && body.performedBy.trim() ? body.performedBy.trim() : "SALES_REP";

    if (!Number.isInteger(quoteId) || quoteId <= 0) {
      res.status(400).json({ error: "Invalid quote ID." });
      return;
    }

    const [quote] = await db
      .select()
      .from(salesQuotesTable)
      .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, req.tenant!.organizationId)));
    if (!quote) {
      res.status(404).json({ error: "Draft quote not found." });
      return;
    }
    if (quote.stage !== -1) {
      res.status(400).json({ error: "Only an unfinalized Open Sales Draft can be cancelled." });
      return;
    }
    const ownerCheck = await assertSalesObjectOwner(req, quote.salesRepUserId, "sales quote");
    if (!ownerCheck.ok) {
      res.status(ownerCheck.status).json({ error: ownerCheck.error });
      return;
    }

    const heldSlabs = await db
      .select()
      .from(slabsTable)
      .where(
        and(
          eq(slabsTable.organizationId, quote.organizationId),
          eq(slabsTable.activeQuoteId, quote.id),
        ),
      );

    const releasedDenBySlabId = await releaseReservedSlabRowsBatch(
      quote.organizationId,
      heldSlabs,
    );
    await recordSlabMemosBatch(
      quote.organizationId,
      heldSlabs.map((slab) => {
        const releasedDen = releasedDenBySlabId.get(slab.id) ?? slab.denCode;
        return {
          slabId: slab.id,
          slabRef: slab.qbrSlabId,
          fromDen: slab.denCode,
          toDen: releasedDen,
          fromStage: slab.movementStage,
          toStage: 15,
          eventLabel: `Cancelled Draft Sales Quote ${quote.quoteCode} — Released at Bay ${releasedDen}`,
          performedBy,
          notes: "Sales rep cancelled unfinalized draft; slab restored to showroom availability.",
        };
      }),
    );
    const releasedSlabs = heldSlabs.map((slab) => ({
      slabId: slab.id,
      qbrSlabId: slab.qbrSlabId,
      restoredDen: releasedDenBySlabId.get(slab.id) ?? slab.denCode,
    }));

    await db
      .update(salesQuotesTable)
      .set({ stage: 0, status: -1 })
      .where(
        and(
          eq(salesQuotesTable.id, quote.id),
          eq(salesQuotesTable.organizationId, quote.organizationId),
        ),
      );

    res.json({
      cancelled: true,
      quoteId: quote.id,
      quoteCode: quote.quoteCode,
      releasedSlabs,
    });
  } catch (err) {
    next(err);
  }
});

async function replaceQuoteSalesMetadata(input: {
  organizationId: number;
  quoteId: number;
  discountDescription: string;
  pricing: ReturnType<typeof computeQuotePricing>;
}): Promise<Array<typeof quoteLineItemsTable.$inferSelect>> {
  await db
    .delete(quoteLineItemsTable)
    .where(
      and(
        eq(quoteLineItemsTable.organizationId, input.organizationId),
        eq(quoteLineItemsTable.quoteId, input.quoteId),
        eq(quoteLineItemsTable.lineType, "sales_metadata"),
      ),
    );

  const rows: Array<typeof quoteLineItemsTable.$inferInsert> = [];
  if (input.pricing.discountAmount > 0) {
    const label =
      input.pricing.discountPercent != null
        ? `${input.discountDescription} (${input.pricing.discountPercent}%)`
        : input.discountDescription;
    rows.push({
      organizationId: input.organizationId,
      quoteId: input.quoteId,
      lineNumber: 2,
      lineType: "sales_metadata",
      slabId: null,
      description: label,
      amount: -input.pricing.discountAmount,
    });
  }
  if (input.pricing.salesTaxAmount > 0) {
    rows.push({
      organizationId: input.organizationId,
      quoteId: input.quoteId,
      lineNumber: 4,
      lineType: "sales_metadata",
      slabId: null,
      description: `Sales Tax (${input.pricing.salesTaxRatePercent}%)`,
      amount: input.pricing.salesTaxAmount,
    });
  }
  if (input.pricing.processingFeeAmount > 0) {
    rows.push({
      organizationId: input.organizationId,
      quoteId: input.quoteId,
      lineNumber: 6,
      lineType: "sales_metadata",
      slabId: null,
      description: `Payment Processing Fee (${input.pricing.paymentProcessingFeePercent}%)`,
      amount: input.pricing.processingFeeAmount,
    });
  }
  if (rows.length > 0) {
    return db.insert(quoteLineItemsTable).values(rows).returning();
  }
  return [];
}

async function moveHeldSlabsToQuoteDen(input: {
  organizationId: number;
  quoteCode: string;
  clientName: string;
  performedBy: string;
  heldSlabs: Array<typeof slabsTable.$inferSelect>;
  resolvedQuoteDen: ReturnType<typeof resolveDenForStage>;
}): Promise<void> {
  if (input.heldSlabs.length === 0) return;
  const quoteDen = input.resolvedQuoteDen.denCode;
  const slabIds = input.heldSlabs.map((slab) => slab.id);
  await db
    .update(slabsTable)
    .set({ movementStage: 16 })
    .where(
      and(
        eq(slabsTable.organizationId, input.organizationId),
        inArray(slabsTable.id, slabIds),
      ),
    );
  await recordSlabMemosBatch(
    input.organizationId,
    input.heldSlabs.map((slab) => ({
      slabId: slab.id,
      slabRef: slab.qbrSlabId,
      fromDen: slab.denCode,
      toDen: slab.denCode,
      fromStage: slab.movementStage,
      toStage: 16,
      eventLabel: `Finalized Sales Quote ${input.quoteCode} — Reserved at Bay ${slab.denCode} (${quoteDen})`,
      performedBy: input.performedBy,
      notes: `Bundled with ${input.heldSlabs.length} slab(s) for ${input.clientName}.`,
    })),
  );
}

async function attachQuotePaymentLink(input: {
  organizationId: number;
  organizationSlug: string;
  quote: typeof salesQuotesTable.$inferSelect;
  heldSlabCount: number;
  quoteDen: string;
  performedBy: string;
  pricing: ReturnType<typeof computeQuotePricing>;
}) {
  const providerConfig = await withTenantTransaction(input.organizationId, () =>
    loadDecryptedPaymentProvider(input.organizationSlug, input.organizationId),
  );
  if (!providerConfig.enabled) return null;

  const adapter = PAYMENT_PROVIDER_REGISTRY[providerConfig.provider];
  const paymentLink = await adapter.createInvoicePaymentLink(providerConfig, {
    invoiceCode: input.quote.quoteCode,
    quoteCode: input.quote.quoteCode,
    clientName: input.quote.clientName,
    clientEmail: input.quote.clientEmail ?? null,
    totalAmountUsd: input.pricing.totalAmount,
    cashTotalUsd: input.pricing.cashTotal,
    description: `Sales Quote ${input.quote.quoteCode} (${input.heldSlabCount} slab(s) · Den ${input.quoteDen})`,
  });

  if (paymentLink?.paymentUrl) {
    await withTenantTransaction(input.organizationId, async () => {
      await db
        .update(salesQuotesTable)
        .set({
          paymentUrl: paymentLink.paymentUrl,
          paymentProviderName: paymentLink.providerName,
        })
        .where(
          and(
            eq(salesQuotesTable.id, input.quote.id),
            eq(salesQuotesTable.organizationId, input.organizationId),
          ),
        );
      await db.insert(paymentTransactionsTable).values({
        organizationId: input.organizationId,
        salesQuoteId: input.quote.id,
        provider: providerConfig.provider,
        paymentMethod: "card",
        status: "pending",
        amount: input.pricing.totalAmount,
        currency: "USD",
        recordedBy: input.performedBy,
      });
    });
  }
  return paymentLink;
}

function parseFinalizeDiscount(body: {
  discountDescription?: unknown;
  discountMode?: unknown;
  discountValue?: unknown;
  discountAmount?: unknown;
}) {
  const discountMode: "amount" | "percent" = body.discountMode === "percent" ? "percent" : "amount";
  const discountValue =
    body.discountValue !== undefined ? Number(body.discountValue) : Number(body.discountAmount ?? 0);
  const discountDescription =
    parseNonEmptyTrimmed(body.discountDescription) || "Sales Courtesy Discount";
  return { discountMode, discountValue, discountDescription };
}

function validateFinalizableQuote(
  quote: typeof salesQuotesTable.$inferSelect | undefined,
): string | null {
  if (!quote || quote.status !== 1 || quote.stage !== -1) {
    return "Only an Open Sales Draft can be finalized.";
  }
  if (!quote.clientName || quote.clientName === "Pending Contact") {
    return "Select or create a contact before finalizing this sales quote.";
  }
  return null;
}

async function deliverFinalizedQuoteEmail(input: {
  sendEmail: unknown;
  tenant: { organizationId: number; organizationSlug: string; organizationName: string };
  quote: typeof salesQuotesTable.$inferSelect;
  quoteDen: string;
  rep: { fullName: string; initials: string; email?: string | null };
  pricing: ReturnType<typeof computeQuotePricing>;
  paymentLink: { paymentUrl?: string | null; providerName?: string | null } | null;
  lineItems: Array<{ qbrSlabId: string | null; description: string; amount: number; lineType: string }>;
}): Promise<QuoteEmailResult> {
  if (input.sendEmail === false || !input.quote.clientEmail) {
    return {
      sent: false,
      messageId: null,
      fromEmail: null,
      toEmail: input.quote.clientEmail ?? "",
      error: input.quote.clientEmail
        ? null
        : "Contact has no email address; quote finalized without sending email.",
    };
  }
  return sendSalesQuoteEmail({
    organizationId: input.tenant.organizationId,
    organizationSlug: input.tenant.organizationSlug,
    companyName: input.tenant.organizationName,
    toEmail: input.quote.clientEmail,
    clientName: input.quote.clientName,
    quoteCode: input.quote.quoteCode,
    quoteDen: input.quoteDen,
    salesRepName: input.rep.fullName,
    salesRepInitials: input.rep.initials,
    salesRepEmail: input.rep.email ?? null,
    subtotal: input.pricing.subtotal,
    discountTotal: input.pricing.discountAmount,
    salesTaxRatePercent: input.pricing.salesTaxRatePercent,
    salesTaxAmount: input.pricing.salesTaxAmount,
    cashTotal: input.pricing.cashTotal,
    paymentProcessingFeePercent: input.pricing.paymentProcessingFeePercent,
    processingFeeAmount: input.pricing.processingFeeAmount,
    totalAmount: input.pricing.totalAmount,
    paymentUrl: input.paymentLink?.paymentUrl ?? null,
    paymentProviderName: input.paymentLink?.providerName ?? null,
    lineItems: input.lineItems,
  });
}

router.post("/quotes/:id/finalize", async (req, res, next) => {
  try {
    const quoteId = Number(req.params.id);
    const body = req.body as {
      performedBy?: unknown;
      discountDescription?: unknown;
      discountMode?: unknown;
      discountValue?: unknown;
      discountAmount?: unknown;
      depositPercent?: unknown;
      sendEmail?: unknown;
    };
    const performedBy = parseNonEmptyTrimmed(body.performedBy);

    if (!isPositiveInt(quoteId) || !performedBy) {
      res.status(400).json({ error: "quoteId and performedBy are required." });
      return;
    }

    const [quote] = await db
      .select()
      .from(salesQuotesTable)
      .where(and(eq(salesQuotesTable.id, quoteId), eq(salesQuotesTable.organizationId, req.tenant!.organizationId)));
    const quoteError = validateFinalizableQuote(quote);
    if (quoteError || !quote) {
      res.status(400).json({ error: quoteError ?? "Only an Open Sales Draft can be finalized." });
      return;
    }
    const ownerCheck = await assertSalesObjectOwner(req, quote.salesRepUserId, "sales quote");
    if (!ownerCheck.ok) {
      res.status(ownerCheck.status).json({ error: ownerCheck.error });
      return;
    }

    const heldSlabs = await db
      .select()
      .from(slabsTable)
      .where(
        and(
          eq(slabsTable.organizationId, quote.organizationId),
          eq(slabsTable.activeQuoteId, quote.id),
        ),
      );
    if (heldSlabs.length === 0) {
      res.status(400).json({ error: "Attach at least one available showroom slab before finalizing." });
      return;
    }

    const inventoryItems = await db
      .select()
      .from(quoteLineItemsTable)
      .where(
        and(
          eq(quoteLineItemsTable.organizationId, quote.organizationId),
          eq(quoteLineItemsTable.quoteId, quote.id),
          eq(quoteLineItemsTable.lineType, "inventory"),
        ),
      );
    const inventorySubtotal = inventoryItems.reduce((sum, i) => sum + i.amount, 0);

    const settings = await getOrCreateAppSettings(req.tenant!.organizationId);
    const { discountMode, discountValue, discountDescription } = parseFinalizeDiscount(body);

    const pricing = computeQuotePricing({
      subtotal: inventorySubtotal,
      discountMode,
      discountValue,
      salesTaxRatePercent: settings.salesTaxRatePercent,
      paymentProcessingFeePercent: settings.paymentProcessingFeePercent,
    });

    const metadataItems = await replaceQuoteSalesMetadata({
      organizationId: quote.organizationId,
      quoteId: quote.id,
      discountDescription,
      pricing,
    });

    const rawDeposit = body.depositPercent !== undefined ? Number(body.depositPercent) : (quote.depositPercent ?? 50);
    const depositPercent = Number.isFinite(rawDeposit) ? Math.min(100, Math.max(0, rawDeposit)) : 50;

    const { wh2ZoneCount } = await getFacilityZoneCounts(
      req.tenant!.organizationId,
      req.tenant!.organizationName,
    );
    const resolvedQuoteDen = resolveDenForStage(16, {
      quoteCode: quote.quoteCode,
      zoneCount: wh2ZoneCount,
    });
    const quoteDen = resolvedQuoteDen.denCode;

    await moveHeldSlabsToQuoteDen({
      organizationId: quote.organizationId,
      quoteCode: quote.quoteCode,
      clientName: quote.clientName,
      performedBy,
      heldSlabs,
      resolvedQuoteDen,
    });

    const [updatedQuote] = await db
      .update(salesQuotesTable)
      .set({
        subtotal: pricing.subtotal,
        discountTotal: pricing.discountAmount,
        depositPercent,
        totalAmount: pricing.totalAmount,
        stage: 1,
        quotedAt: new Date(),
      })
      .where(
        and(
          eq(salesQuotesTable.id, quote.id),
          eq(salesQuotesTable.organizationId, quote.organizationId),
        ),
      )
      .returning();

    const rep = await resolveRepProfile(quote.salesRepUserId, quote.organizationId);
    const finalizedSlabs = heldSlabs.map((slab) => ({ ...slab, movementStage: 16 }));
    const detail = formatBuilderDetail(
      updatedQuote ?? quote,
      [...inventoryItems, ...metadataItems],
      finalizedSlabs,
    );

    // Commit DB transaction and release connection/locks before external payment & email I/O.
    await commitRequestRlsTransaction(req);

    const paymentLink = await attachQuotePaymentLink({
      organizationId: quote.organizationId,
      organizationSlug: req.tenant!.organizationSlug,
      quote: updatedQuote ?? quote,
      heldSlabCount: heldSlabs.length,
      quoteDen,
      performedBy,
      pricing,
    });

    const emailResult = await deliverFinalizedQuoteEmail({
      sendEmail: body.sendEmail,
      tenant: req.tenant!,
      quote: updatedQuote ?? quote,
      quoteDen,
      rep,
      pricing,
      paymentLink,
      lineItems: detail.lineItems.map((i) => ({
        qbrSlabId: i.qbrSlabId,
        description: i.description,
        amount: i.amount,
        lineType: i.lineType,
      })),
    });

    res.json({
      ...detail,
      pricing,
      paymentLink,
      emailResult,
    });
  } catch (err) {
    next(err);
  }
});

function extractRatePercent(description: string | undefined, fallback: number): number {
  const match = description?.match(/(\d+(?:\.\d+)?)\s*%/);
  return match ? Number(match[1]) : fallback;
}

function extractQuoteMetadata(
  items: NonNullable<Awaited<ReturnType<typeof buildBuilderDetail>>>["lineItems"],
  quoteCode: string,
) {
  const taxItem = items.find((i) => i.lineType === "sales_metadata" && i.description.toLowerCase().includes("sales tax"));
  const feeItem = items.find((i) => i.lineType === "sales_metadata" && i.description.toLowerCase().includes("processing fee"));
  const firstSlabDen = items.find((i) => i.lineType === "inventory" && i.denCode)?.denCode ?? `2.0.4.${quoteCode}`;
  return {
    salesTaxAmount: taxItem?.amount ?? 0,
    processingFeeAmount: feeItem?.amount ?? 0,
    salesTaxRatePercent: extractRatePercent(taxItem?.description, 8.25),
    paymentProcessingFeePercent: extractRatePercent(feeItem?.description, 3.0),
    firstSlabDen,
  };
}

function buildResendEmailPayload(
  tenant: { organizationId: number; organizationSlug: string; organizationName: string },
  quote: typeof salesQuotesTable.$inferSelect,
  items: NonNullable<Awaited<ReturnType<typeof buildBuilderDetail>>>["lineItems"],
  rep?: { fullName: string; initials: string; email?: string | null } | null,
  paymentOverride?: { paymentUrl?: string | null; providerName?: string | null } | null,
) {
  const meta = extractQuoteMetadata(items, quote.quoteCode);
  return {
    organizationId: tenant.organizationId,
    organizationSlug: tenant.organizationSlug,
    companyName: tenant.organizationName,
    toEmail: quote.clientEmail!.trim(),
    clientName: quote.clientName,
    quoteCode: quote.quoteCode,
    quoteDen: meta.firstSlabDen,
    salesRepName: rep?.fullName || quote.salesRepUserId || "Sales Representative",
    salesRepInitials: rep?.initials || quote.employeeInitials || "REP",
    salesRepEmail: rep?.email ?? null,
    subtotal: quote.subtotal,
    discountTotal: quote.discountTotal,
    salesTaxRatePercent: meta.salesTaxRatePercent,
    salesTaxAmount: meta.salesTaxAmount,
    cashTotal: Math.round((quote.totalAmount - meta.processingFeeAmount) * 100) / 100,
    paymentProcessingFeePercent: meta.paymentProcessingFeePercent,
    processingFeeAmount: meta.processingFeeAmount,
    totalAmount: quote.totalAmount,
    paymentUrl: paymentOverride?.paymentUrl ?? quote.paymentUrl ?? null,
    paymentProviderName: paymentOverride?.providerName ?? quote.paymentProviderName ?? null,
    lineItems: items.map((i) => ({
      qbrSlabId: i.qbrSlabId,
      description: i.description,
      amount: i.amount,
      lineType: i.lineType,
    })),
  };
}

router.post("/quotes/:id/resend-email", async (req, res, next) => {
  try {
    const quoteId = Number(req.params.id);
    if (!Number.isInteger(quoteId) || quoteId <= 0) {
      res.status(400).json({ error: "Invalid quote id" });
      return;
    }
    const orgId = req.tenant!.organizationId;
    const [quote] = await db
      .select()
      .from(salesQuotesTable)
      .where(and(eq(salesQuotesTable.organizationId, orgId), eq(salesQuotesTable.id, quoteId)))
      .limit(1);
    if (!quote) {
      res.status(404).json({ error: "Sales quote not found" });
      return;
    }
    if (!quote.clientEmail?.trim()) {
      res.status(400).json({ error: "This quote has no client email address on file." });
      return;
    }
    const ownerCheck = await assertSalesObjectOwner(req, quote.salesRepUserId, "sales quote");
    if (!ownerCheck.ok) {
      res.status(ownerCheck.status).json({ error: ownerCheck.error });
      return;
    }

    const detail = await buildBuilderDetail(quoteId, orgId);
    if (!detail) {
      res.status(404).json({ error: "Sales quote not found" });
      return;
    }

    const [rep] = quote.salesRepUserId
      ? await db
          .select({
            fullName: systemUsersTable.fullName,
            initials: systemUsersTable.initials,
            email: systemUsersTable.email,
          })
          .from(systemUsersTable)
          .where(
            and(
              eq(systemUsersTable.organizationId, orgId),
              eq(systemUsersTable.userCode, quote.salesRepUserId),
            ),
          )
          .limit(1)
      : [];

    let paymentLink: { paymentUrl?: string | null; providerName?: string | null; message?: string | null } | null = null;
    if (!quote.paymentUrl) {
      const taxItem = detail.lineItems.find(
        (i) => i.lineType === "sales_metadata" && i.description.toLowerCase().includes("sales tax"),
      );
      const feeItem = detail.lineItems.find(
        (i) => i.lineType === "sales_metadata" && i.description.toLowerCase().includes("processing fee"),
      );
      const inventoryCount = detail.lineItems.filter((i) => i.lineType === "inventory").length;
      const pricing = computeQuotePricing({
        subtotal: quote.subtotal,
        discountMode: "amount",
        discountValue: quote.discountTotal,
        salesTaxRatePercent: extractRatePercent(taxItem?.description, 8.25),
        paymentProcessingFeePercent: extractRatePercent(feeItem?.description, 3.0),
      });
      paymentLink = await attachQuotePaymentLink({
        organizationId: orgId,
        organizationSlug: req.tenant!.organizationSlug,
        quote,
        heldSlabCount: inventoryCount,
        quoteDen: `2.0.4.${quote.quoteCode}`,
        performedBy: quote.salesRepUserId || "SYSTEM",
        pricing,
      });
    }

    const emailResult = await sendSalesQuoteEmail(
      buildResendEmailPayload(req.tenant!, quote, detail.lineItems, rep ?? null, paymentLink),
    );
    res.json({ emailResult, paymentLink });
  } catch (err) {
    next(err);
  }
});

export default router;
