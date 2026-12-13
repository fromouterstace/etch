import { and, eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  db,
  paymentTransactionsTable,
  salesGoalsTable,
  salesInvoicesTable,
  salesQuotesTable,
  systemUsersTable,
} from "@workspace/db";
import {
  GetSalesRepDashboardParams,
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

function buildQuotePaymentStats(
  quote: typeof salesQuotesTable.$inferSelect,
  invoiceIdByQuoteId: Map<number, number>,
  payments: Array<{ salesQuoteId: number | null; salesInvoiceId: number | null; amount: number; status: string }>,
) {
  const invoiceId = invoiceIdByQuoteId.get(quote.id) ?? null;
  const matching = payments.filter(
    (p) =>
      p.salesQuoteId === quote.id ||
      (invoiceId != null && p.salesInvoiceId === invoiceId),
  );
  const paidRows = matching.filter((p) => p.status === "paid");
  const refundedTotal = matching
    .filter((p) => p.status === "refunded")
    .reduce((sum, p) => sum + Number(p.amount ?? 0), 0);
  const paidTotal = paidRows.reduce((sum, p) => sum + Number(p.amount ?? 0), 0);
  const isMarkedPaid = Boolean(quote.paidAt) || quote.stage >= 4;
  const rawNetPaid = Math.max(0, Math.round((paidTotal - refundedTotal) * 100) / 100);
  const amountPaid = isMarkedPaid && rawNetPaid === 0 ? quote.totalAmount : rawNetPaid;
  const paymentCount = paidRows.length > 0 ? paidRows.length : isMarkedPaid && quote.totalAmount > 0 ? 1 : 0;
  const balanceDue = Math.max(0, Math.round((quote.totalAmount - amountPaid) * 100) / 100);
  const percentPaid =
    quote.totalAmount > 0
      ? Math.min(100, Math.round((amountPaid / quote.totalAmount) * 1000) / 10)
      : isMarkedPaid
        ? 100
        : 0;
  return { paymentCount, amountPaid, balanceDue, percentPaid };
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
    const orgId = getTenantOrgId(req);
    const username = params.data.username;
    const rep = await findSalesRep(username, orgId);
    if (!rep) {
      res.status(404).json({ error: "Sales representative not found." });
      return;
    }

    const month = new Date().toISOString().slice(0, 7);

    const [quotes, [goal], invoices, payments] = await Promise.all([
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
      db
        .select({ id: salesInvoicesTable.id, sourceQuoteId: salesInvoicesTable.sourceQuoteId })
        .from(salesInvoicesTable)
        .where(eq(salesInvoicesTable.organizationId, orgId)),
      db
        .select({
          salesQuoteId: paymentTransactionsTable.salesQuoteId,
          salesInvoiceId: paymentTransactionsTable.salesInvoiceId,
          amount: paymentTransactionsTable.amount,
          status: paymentTransactionsTable.status,
        })
        .from(paymentTransactionsTable)
        .where(eq(paymentTransactionsTable.organizationId, orgId)),
    ]);
    quotes.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const invoiceIdByQuoteId = new Map<number, number>();
    for (const inv of invoices) {
      if (inv.sourceQuoteId != null) invoiceIdByQuoteId.set(inv.sourceQuoteId, inv.id);
    }

    res.json(GetSalesRepDashboardResponse.parse({
      rep: {
        userCode: rep.userCode,
        username: salesRepSlug(rep.fullName),
        fullName: rep.fullName,
        role: rep.role,
      },
      month,
      goal: goal
        ? {
            month,
            amount: goal.amount,
            setBy: goal.setBy,
            updatedAt: goal.updatedAt.toISOString(),
          }
        : null,
      metrics: computeSalesDashboardMetrics(quotes, month),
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
        ...buildQuotePaymentStats(quote, invoiceIdByQuoteId, payments),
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

    const { month, amount, setBy } = body.data;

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
      res.status(403).json({ error: "Only Sales Leaders and Directors can set sales goals." });
      return;
    }

    const [goal] = await db
      .insert(salesGoalsTable)
      .values({
        organizationId: orgId,
        salesRepUserId: rep.userCode,
        month: `${month}-01`,
        amount: Math.round(amount * 100) / 100,
        setBy,
      })
      .onConflictDoUpdate({
        target: [salesGoalsTable.organizationId, salesGoalsTable.salesRepUserId, salesGoalsTable.month],
        set: {
          amount: Math.round(amount * 100) / 100,
          setBy,
          updatedAt: new Date(),
        },
      })
      .returning();

    res.json(SetSalesRepGoalResponse.parse({
      month,
      amount: goal!.amount,
      setBy: goal!.setBy,
      updatedAt: goal!.updatedAt.toISOString(),
    }));
  } catch (err) {
    next(err);
  }
});

export default router;
