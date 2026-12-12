import { and, eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { db, salesGoalsTable, salesQuotesTable, systemUsersTable } from "@workspace/db";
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
