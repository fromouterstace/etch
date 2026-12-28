import "./lib/outbound-guard-bootstrap";
import "./instrument";
import { runMigrations } from "stripe-replit-sync";
import { ensureTenantRlsPolicies } from "@workspace/db";
import app from "./app";
import { logger } from "./lib/logger";
import { seedDatabaseIfEmpty } from "./lib/seed";
import { backfillSupplierContactOrganizations } from "./lib/tenant-bootstrap";
import { getStripeSync } from "./lib/stripeClient";
import { startInvoiceRefundWindowScheduler } from "./lib/refund-window-transitions";
import { runTrackedBackgroundJob } from "./lib/platformJobs";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

async function initStripe(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return;

  try {
    logger.info("Initializing Stripe schema...");
    await runMigrations({ databaseUrl });
    const stripeSync = await getStripeSync();

    const domain = process.env.REPLIT_DOMAINS?.split(",")[0]?.trim();
    if (domain) {
      const webhookUrl = `https://${domain}/api/stripe/webhook`;
      await stripeSync.findOrCreateManagedWebhook(webhookUrl);
      logger.info({ webhookUrl }, "Stripe managed webhook ready");
    }

    void runTrackedBackgroundJob({
      jobKey: "stripe_backfill_sync",
      safeRetry: false,
      initiatedBy: "startup",
      skipIfRunning: true,
      execute: async () => {
        await stripeSync.syncBackfill();
        return { synced: true };
      },
    })
      .then((res) => {
        if (res?.status === "succeeded") logger.info("Stripe data backfill complete");
        else if (res?.status === "failed") logger.warn({ error: res.errorSummary }, "Stripe data backfill failed");
      })
      .catch((err) => logger.warn({ err }, "Stripe data backfill tracking failed"));
  } catch (err) {
    logger.warn({ err }, "Stripe initialization skipped or failed");
  }
}

async function start(): Promise<void> {
  try {
    await seedDatabaseIfEmpty();
    await backfillSupplierContactOrganizations();
    await ensureTenantRlsPolicies();
    logger.info("PostgreSQL tenant RLS policies verified");
  } catch (err) {
    logger.error({ err }, "Failed to seed database or apply RLS policies");
    process.exit(1);
  }

  await initStripe();

  app.listen(port, (err) => {
    if (err) {
      logger.error({ err }, "Error listening on port");
      process.exit(1);
    }

    startInvoiceRefundWindowScheduler();
    logger.info({ port }, "Server listening");
  });
}

void start();
