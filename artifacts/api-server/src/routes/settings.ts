import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, appSettingsTable } from "@workspace/db";

const router: IRouter = Router();

export const DEFAULT_SALES_TAX_RATE_PERCENT = 8.25;
export const DEFAULT_PROCESSING_FEE_PERCENT = 3.0;

export async function getOrCreateAppSettings() {
  const [existing] = await db
    .select()
    .from(appSettingsTable)
    .where(eq(appSettingsTable.key, "default"));
  if (existing) return existing;

  const [created] = await db
    .insert(appSettingsTable)
    .values({
      key: "default",
      salesTaxRatePercent: DEFAULT_SALES_TAX_RATE_PERCENT,
      paymentProcessingFeePercent: DEFAULT_PROCESSING_FEE_PERCENT,
      updatedBy: "SYSTEM",
    })
    .onConflictDoNothing()
    .returning();

  if (created) return created;
  const [reloaded] = await db
    .select()
    .from(appSettingsTable)
    .where(eq(appSettingsTable.key, "default"));
  return reloaded!;
}

router.get("/settings", async (_req, res, next) => {
  try {
    const row = await getOrCreateAppSettings();
    res.json({
      salesTaxRatePercent: row.salesTaxRatePercent,
      paymentProcessingFeePercent: row.paymentProcessingFeePercent,
      updatedBy: row.updatedBy ?? null,
      updatedAt: row.updatedAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

router.patch("/settings", async (req, res, next) => {
  try {
    const body = req.body as {
      salesTaxRatePercent?: unknown;
      paymentProcessingFeePercent?: unknown;
      updatedBy?: unknown;
    };

    const current = await getOrCreateAppSettings();
    const nextTax =
      body.salesTaxRatePercent !== undefined
        ? Number(body.salesTaxRatePercent)
        : current.salesTaxRatePercent;
    const nextFee =
      body.paymentProcessingFeePercent !== undefined
        ? Number(body.paymentProcessingFeePercent)
        : current.paymentProcessingFeePercent;

    if (!Number.isFinite(nextTax) || nextTax < 0 || nextTax > 100) {
      res.status(400).json({ error: "Sales tax rate must be a percentage between 0 and 100." });
      return;
    }
    if (!Number.isFinite(nextFee) || nextFee < 0 || nextFee > 100) {
      res.status(400).json({ error: "Payment processing fee must be a percentage between 0 and 100." });
      return;
    }

    const updatedBy =
      typeof body.updatedBy === "string" && body.updatedBy.trim() ? body.updatedBy.trim() : null;

    const [updated] = await db
      .update(appSettingsTable)
      .set({
        salesTaxRatePercent: Math.round(nextTax * 1000) / 1000,
        paymentProcessingFeePercent: Math.round(nextFee * 1000) / 1000,
        updatedBy,
        updatedAt: new Date(),
      })
      .where(eq(appSettingsTable.key, "default"))
      .returning();

    res.json({
      salesTaxRatePercent: updated!.salesTaxRatePercent,
      paymentProcessingFeePercent: updated!.paymentProcessingFeePercent,
      updatedBy: updated!.updatedBy ?? null,
      updatedAt: updated!.updatedAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

export default router;
