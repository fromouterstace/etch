import { and, eq, inArray, or, sql } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  db,
  paymentTransactionsTable,
  salesGoalsTable,
  salesInvoicesTable,
  salesQuotesTable,
  systemUsersTable,
  type SalesGoalKpiTargetRecord,
} from "@workspace/db";
import {
  GetSalesRepDashboardParams,
  GetSalesRepDashboardQueryParams,
  GetSalesRepDashboardResponse,
  SetSalesRepGoalBody,
  SetSalesRepGoalParams,
  SetSalesRepGoalResponse,
} from "@workspace/api-zod";
import { QUOTE_STAGE_LABELS } from "../lib/nqt-standards";
import {
  canSetSalesGoals,
  computeSalesDashboardMetrics,
  isSalesRepUser,
  resolveSalesDashboardWindow,
  salesRepSlug,
} from "../lib/sales-dashboard";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";

const router: IRouter = Router();

function quoteStageLabel(quote: {
  stage: number;
  cancelledAt: Date | null;
  status: number;
}): string {
  if (quote.stage === 0 && (quote.cancelledAt || quote.status === 1)) return "Closed Lost";
  if (quote.stage === 0 && quote.status === -1) return "Closed Draft";
  return QUOTE_STAGE_LABELS[quote.stage] ?? `Stage ${quote.stage}`;
}

function getStringParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

async function findSalesRep(username: string, orgId: number) {
  const users = await db
    .select()
    .from(systemUsersTable)
    .where(eq(systemUsersTable.organizationId, orgId));
  const matches = users.filter(
    (user) => isSalesRepUser(user) && salesRepSlug(user.fullName) === username,
  );
  return matches.length === 1 ? matches[0] : null;
}

type QuotePaymentAggregate = {
  paidCount: number;
  paidTotal: number;
  refundedTotal: number;
};

function buildQuotePaymentStats(
  quote: typeof salesQuotesTable.$inferSelect,
  aggregatesByQuoteId: Map<number, QuotePaymentAggregate>,
) {
  const agg = aggregatesByQuoteId.get(quote.id);
  const paidCount = agg?.paidCount ?? 0;
  const paidTotal = agg?.paidTotal ?? 0;
  const refundedTotal = agg?.refundedTotal ?? 0;
  const isMarkedPaid = Boolean(quote.paidAt) || quote.stage >= 4;
  const rawNetPaid = Math.max(0, Math.round((paidTotal - refundedTotal) * 100) / 100);
  const amountPaid = isMarkedPaid && rawNetPaid === 0 ? quote.totalAmount : rawNetPaid;
  const paymentCount = paidCount > 0 ? paidCount : isMarkedPaid && quote.totalAmount > 0 ? 1 : 0;
  const balanceDue = Math.max(0, Math.round((quote.totalAmount - amountPaid) * 100) / 100);
  const percentPaid =
    quote.totalAmount > 0
      ? Math.min(100, Math.round((amountPaid / quote.totalAmount) * 1000) / 10)
      : isMarkedPaid
        ? 100
        : 0;
  return { paymentCount, amountPaid, balanceDue, percentPaid };
}

function normalizeGoalKpiTargets(
  rawTargets: SalesGoalKpiTargetRecord[] | null | undefined,
  legacyAmount: number,
): SalesGoalKpiTargetRecord[] {
  const deduped = new Map<SalesGoalKpiTargetRecord["kpi"], SalesGoalKpiTargetRecord>();
  for (const item of rawTargets ?? []) {
    const rounded = Math.round(Number(item.target) * 100) / 100;
    if (!Number.isFinite(rounded) || rounded < 0) continue;
    const trimmedLabel = item.label?.trim() || null;
    deduped.set(item.kpi, { kpi: item.kpi, target: rounded, label: trimmedLabel });
  }
  if (deduped.size === 0 && legacyAmount > 0) {
    deduped.set("closed_revenue", { kpi: "closed_revenue", target: Math.round(legacyAmount * 100) / 100, label: null });
  }
  return Array.from(deduped.values());
}

function serializeGoal(goal: typeof salesGoalsTable.$inferSelect, month: string) {
  return {
    month,
    amount: goal.amount,
    kpiTargets: normalizeGoalKpiTargets(goal.kpiTargets, goal.amount),
    setBy: goal.setBy,
    updatedAt: goal.updatedAt.toISOString(),
  };
}

function pickRevenueGoalRef(
  serializedGoal: ReturnType<typeof serializeGoal> | null,
): { kpi: "closed_revenue" | "invoiced_revenue" | "quoted_revenue"; target: number } | null {
  if (!serializedGoal) return null;
  for (const kpi of ["closed_revenue", "invoiced_revenue", "quoted_revenue"] as const) {
    const match = serializedGoal.kpiTargets.find((t) => t.kpi === kpi && t.target > 0);
    if (match) return { kpi, target: match.target };
  }
  return serializedGoal.amount > 0 ? { kpi: "closed_revenue", target: serializedGoal.amount } : null;
}

async function loadRepPaymentAggregatesByQuoteId(
  orgId: number,
  quoteIds: number[],
): Promise<Map<number, QuotePaymentAggregate>> {
  const aggregatesByQuoteId = new Map<number, QuotePaymentAggregate>();
  if (quoteIds.length === 0) return aggregatesByQuoteId;

  const invoices = await db
    .select({ id: salesInvoicesTable.id, sourceQuoteId: salesInvoicesTable.sourceQuoteId })
    .from(salesInvoicesTable)
    .where(
      and(
        eq(salesInvoicesTable.organizationId, orgId),
        inArray(salesInvoicesTable.sourceQuoteId, quoteIds),
      ),
    );
  const quoteIdByInvoiceId = new Map<number, number>();
  const invoiceIds: number[] = [];
  for (const inv of invoices) {
    invoiceIds.push(inv.id);
    if (inv.sourceQuoteId != null) quoteIdByInvoiceId.set(inv.id, inv.sourceQuoteId);
  }

  const paymentPredicate =
    invoiceIds.length > 0
      ? or(
          inArray(paymentTransactionsTable.salesQuoteId, quoteIds),
          inArray(paymentTransactionsTable.salesInvoiceId, invoiceIds),
        )
      : inArray(paymentTransactionsTable.salesQuoteId, quoteIds);

  const paymentAggRows = await db
    .select({
      salesQuoteId: paymentTransactionsTable.salesQuoteId,
      salesInvoiceId: paymentTransactionsTable.salesInvoiceId,
      status: paymentTransactionsTable.status,
      rowCount: sql<number>`count(*)::int`,
      amountSum: sql<number>`coalesce(sum(${paymentTransactionsTable.amount}), 0)::double precision`,
    })
    .from(paymentTransactionsTable)
    .where(
      and(
        eq(paymentTransactionsTable.organizationId, orgId),
        paymentPredicate,
        inArray(paymentTransactionsTable.status, ["paid", "refunded"]),
      ),
    )
    .groupBy(
      paymentTransactionsTable.salesQuoteId,
      paymentTransactionsTable.salesInvoiceId,
      paymentTransactionsTable.status,
    );

  for (const row of paymentAggRows) {
    const targetQuoteId =
      row.salesQuoteId ??
      (row.salesInvoiceId != null ? quoteIdByInvoiceId.get(row.salesInvoiceId) : undefined);
    if (targetQuoteId == null) continue;
    const agg = aggregatesByQuoteId.get(targetQuoteId) ?? {
      paidCount: 0,
      paidTotal: 0,
      refundedTotal: 0,
    };
    if (row.status === "paid") {
      agg.paidCount += Number(row.rowCount ?? 0);
      agg.paidTotal += Number(row.amountSum ?? 0);
    } else if (row.status === "refunded") {
      agg.refundedTotal += Number(row.amountSum ?? 0);
    }
    aggregatesByQuoteId.set(targetQuoteId, agg);
  }

  return aggregatesByQuoteId;
}

router.get("/sales/:username/dashboard", async (req, res, next): Promise<void> => {
  try {
    const params = GetSalesRepDashboardParams.safeParse({
      username: getStringParam(req.params.username),
    });
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const query = GetSalesRepDashboardQueryParams.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: query.error.message });
      return;
    }
    const orgId = getTenantOrgId(req);
    const username = params.data.username;
    const rep = await findSalesRep(username, orgId);
    if (!rep) {
      res.status(404).json({ error: "Sales representative not found." });
      return;
    }

    const month = new Date().toISOString().slice(0, 7);
    const window = resolveSalesDashboardWindow({
      range: query.data.range,
      from: query.data.from,
      to: query.data.to,
    });

    const [quotes, [goal]] = await Promise.all([
      db
        .select()
        .from(salesQuotesTable)
        .where(
          and(
            eq(salesQuotesTable.organizationId, orgId),
            eq(salesQuotesTable.salesRepUserId, rep.userCode),
          ),
        ),
      db
        .select()
        .from(salesGoalsTable)
        .where(
          and(
            eq(salesGoalsTable.organizationId, orgId),
            eq(salesGoalsTable.salesRepUserId, rep.userCode),
            eq(salesGoalsTable.month, `${month}-01`),
          ),
        )
        .limit(1),
    ]);
    quotes.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const paymentAggregatesByQuoteId = await loadRepPaymentAggregatesByQuoteId(
      orgId,
      quotes.map((quote) => quote.id),
    );

    const serializedGoal = goal ? serializeGoal(goal, month) : null;
    const revenueGoalRef = pickRevenueGoalRef(serializedGoal);

    res.json(GetSalesRepDashboardResponse.parse({
      rep: {
        userCode: rep.userCode,
        username: salesRepSlug(rep.fullName),
        fullName: rep.fullName,
        role: rep.role,
      },
      month,
      window: {
        range: window.range,
        label: window.label,
        from: window.from,
        to: window.to,
      },
      goal: serializedGoal,
      metrics: computeSalesDashboardMetrics(quotes, window, revenueGoalRef),
      quotes: quotes.map((quote) => ({
        id: quote.id,
        quoteCode: quote.quoteCode,
        invoiceCode: quote.invoiceCode ?? null,
        clientName: quote.clientName,
        stage: quote.stage,
        stageLabel: quoteStageLabel(quote),
        subtotal: quote.subtotal,
        discountTotal: quote.discountTotal,
        totalAmount: quote.totalAmount,
        status: quote.status,
        quotedAt: quote.quotedAt?.toISOString() ?? null,
        invoicedAt: quote.invoicedAt?.toISOString() ?? null,
        cancelledAt: quote.cancelledAt?.toISOString() ?? null,
        paidAt: quote.paidAt?.toISOString() ?? null,
        createdAt: quote.createdAt.toISOString(),
        ...buildQuotePaymentStats(quote, paymentAggregatesByQuoteId),
      })),
    }));
  } catch (err) {
    next(err);
  }
});

router.put("/sales/:username/goal", async (req, res, next): Promise<void> => {
  try {
    const params = SetSalesRepGoalParams.safeParse({
      username: getStringParam(req.params.username),
    });
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = SetSalesRepGoalBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }
    const orgId = getTenantOrgId(req);
    const username = params.data.username;
    const rep = await findSalesRep(username, orgId);
    if (!rep) {
      res.status(404).json({ error: "Sales representative not found." });
      return;
    }

    const { month, amount, kpiTargets, setBy } = body.data;

    const [manager] = await db
      .select()
      .from(systemUsersTable)
      .where(
        and(
          eq(systemUsersTable.organizationId, orgId),
          eq(systemUsersTable.userCode, setBy),
        ),
      )
      .limit(1);
    if (!manager || !canSetSalesGoals(manager)) {
      res.status(403).json({ error: "Only Sales Managers, Directors, Owners, and Admins can set sales goals." });
      return;
    }

    const normalizedTargets = normalizeGoalKpiTargets(kpiTargets, amount ?? 0);
    const closedRevenueTarget =
      normalizedTargets.find((item) => item.kpi === "closed_revenue")?.target ??
      Math.round((amount ?? 0) * 100) / 100;

    const [goal] = await db
      .insert(salesGoalsTable)
      .values({
        organizationId: orgId,
        salesRepUserId: rep.userCode,
        month: `${month}-01`,
        amount: closedRevenueTarget,
        kpiTargets: normalizedTargets,
        setBy,
      })
      .onConflictDoUpdate({
        target: [salesGoalsTable.organizationId, salesGoalsTable.salesRepUserId, salesGoalsTable.month],
        set: {
          amount: closedRevenueTarget,
          kpiTargets: normalizedTargets,
          setBy,
          updatedAt: new Date(),
        },
      })
      .returning();

    res.json(SetSalesRepGoalResponse.parse(serializeGoal(goal!, month)));
  } catch (err) {
    next(err);
  }
});

export default router;
