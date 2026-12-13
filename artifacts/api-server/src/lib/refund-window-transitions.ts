import { and, eq, inArray, isNotNull } from "drizzle-orm";
import {
  db,
  movementMemosTable,
  organizationsTable,
  salesInvoiceItemsTable,
  salesInvoicesTable,
  salesQuotesTable,
  slabsTable,
  withTenantTransaction,
} from "@workspace/db";
import { logger } from "./logger";
import { registerSafeRetryJobExecutor, runTrackedBackgroundJob } from "./platformJobs";

const SOLD_DEN = "3.0.0";
const FINAL_DEN = "3.0.1";
const SOLD_STAGE = 19;
const FINAL_STAGE = 20;
const SYSTEM_ACTOR = "SYSTEM_REFUND_WINDOW";
const SWEEP_INTERVAL_MS = 60_000;

export async function runInvoiceRefundWindowSweep(
  now = new Date(),
  targetOrganizationId?: number,
): Promise<number> {
  const organizations = targetOrganizationId == null
    ? await db.select({ id: organizationsTable.id }).from(organizationsTable)
    : [{ id: targetOrganizationId }];
  let totalMoved = 0;

  for (const organization of organizations) {
    try {
      totalMoved += await withTenantTransaction(organization.id, async () => {
        const invoices = await db
          .select()
          .from(salesInvoicesTable)
          .where(
            and(
              eq(salesInvoicesTable.organizationId, organization.id),
              eq(salesInvoicesTable.status, "paid"),
              eq(salesInvoicesTable.refundWindowConfigured, true),
              isNotNull(salesInvoicesTable.refundWindowHours),
              isNotNull(salesInvoicesTable.paidAt),
            ),
          );
        let movedForOrganization = 0;

        for (const invoice of invoices) {
          const hours = invoice.refundWindowHours;
          const paidAt = invoice.paidAt;
          if (hours == null || paidAt == null) continue;
          const expiryTime = paidAt.getTime() + hours * 60 * 60 * 1000;
          if (now.getTime() < expiryTime) continue;

          const inventoryItems = await db
            .select({ slabId: salesInvoiceItemsTable.slabId })
            .from(salesInvoiceItemsTable)
            .where(
              and(
                eq(salesInvoiceItemsTable.organizationId, organization.id),
                eq(salesInvoiceItemsTable.invoiceId, invoice.id),
                eq(salesInvoiceItemsTable.lineType, "inventory"),
                isNotNull(salesInvoiceItemsTable.slabId),
              ),
            );
          const slabIds = [...new Set(inventoryItems.flatMap((item) => item.slabId == null ? [] : [item.slabId]))];
          if (slabIds.length === 0) continue;

          const movedSlabs = await db
            .update(slabsTable)
            .set({
              whId: 3,
              whLocationId: 0,
              whSlot: 1,
              denCode: FINAL_DEN,
              movementStage: FINAL_STAGE,
            })
            .where(
              and(
                eq(slabsTable.organizationId, organization.id),
                inArray(slabsTable.id, slabIds),
                eq(slabsTable.status, 1),
                eq(slabsTable.whId, 3),
                eq(slabsTable.denCode, SOLD_DEN),
                eq(slabsTable.movementStage, SOLD_STAGE),
              ),
            )
            .returning({ id: slabsTable.id, qbrSlabId: slabsTable.qbrSlabId });

          if (movedSlabs.length > 0) {
            await db.insert(movementMemosTable).values(
              movedSlabs.map((slab) => ({
                organizationId: organization.id,
                entityType: "slab",
                entityId: slab.id,
                entityRef: slab.qbrSlabId,
                eventLabel: `CLOSED: Refund window expired for ${invoice.invoiceCode}`,
                fromStage: SOLD_STAGE,
                toStage: FINAL_STAGE,
                fromDen: SOLD_DEN,
                toDen: FINAL_DEN,
                performedBy: SYSTEM_ACTOR,
                notes: `Automatically moved after the ${hours}-hour refund window following full payment.`,
              })),
            );
          }
          movedForOrganization += movedSlabs.length;

          const currentSlabs = await db
            .select({
              status: slabsTable.status,
              denCode: slabsTable.denCode,
              movementStage: slabsTable.movementStage,
            })
            .from(slabsTable)
            .where(
              and(
                eq(slabsTable.organizationId, organization.id),
                inArray(slabsTable.id, slabIds),
              ),
            );
          const allSlabsFinal =
            currentSlabs.length === slabIds.length &&
            currentSlabs.every(
              (slab) => slab.status === 1 && slab.denCode === FINAL_DEN && slab.movementStage === FINAL_STAGE,
            );
          if (!allSlabsFinal) continue;

          const [closedInvoice] = await db
            .update(salesInvoicesTable)
            .set({ status: "closed" })
            .where(
              and(
                eq(salesInvoicesTable.id, invoice.id),
                eq(salesInvoicesTable.organizationId, organization.id),
                eq(salesInvoicesTable.status, "paid"),
              ),
            )
            .returning({ sourceQuoteId: salesInvoicesTable.sourceQuoteId });
          if (closedInvoice) {
            await db
              .update(salesQuotesTable)
              .set({ stage: 5 })
              .where(
                and(
                  eq(salesQuotesTable.id, closedInvoice.sourceQuoteId),
                  eq(salesQuotesTable.organizationId, organization.id),
                  eq(salesQuotesTable.stage, 4),
                ),
              );
          }
        }

        return movedForOrganization;
      });
    } catch (error) {
      logger.error({ error, organizationId: organization.id }, "Refund-window transition sweep failed for organization");
    }
  }

  return totalMoved;
}

registerSafeRetryJobExecutor("invoice_refund_window_sweep", async () => {
  const movedSlabs = await runInvoiceRefundWindowSweep();
  return { movedSlabs };
});

export function startInvoiceRefundWindowScheduler(): ReturnType<typeof setInterval> {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const outcome = await runTrackedBackgroundJob({
        jobKey: "invoice_refund_window_sweep",
        safeRetry: true,
        initiatedBy: "scheduler",
        skipIfRunning: true,
        execute: async () => {
          const movedSlabs = await runInvoiceRefundWindowSweep();
          return { movedSlabs };
        },
      });
      const moved = Number(outcome?.details?.movedSlabs ?? 0);
      if (moved > 0) logger.info({ moved }, "Expired paid invoices moved to Den 3.0.1");
    } catch (error) {
      logger.error({ error }, "Refund-window transition sweep failed");
    } finally {
      running = false;
    }
  };

  void run();
  const interval = setInterval(() => void run(), SWEEP_INTERVAL_MS);
  interval.unref();
  return interval;
}
