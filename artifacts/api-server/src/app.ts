import "./lib/outbound-guard";
import * as Sentry from "@sentry/node";
import express, { type Express, type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { authMiddleware, supportImpersonationReadOnlyGuard } from "./middlewares/authMiddleware";
import { securityTelemetryMiddleware } from "./middlewares/securityTelemetryMiddleware";
import { WebhookHandlers } from "./lib/webhookHandlers";
import { handleMerchantPaymentWebhook } from "./lib/payment-webhooks";
import { recordApplicationError } from "./lib/platformOperations";

const app: Express = express();

// Raw-body webhook routes MUST be registered before express.json() so cryptographic signatures verify exact bytes.
app.post(
  "/api/stripe/webhook",
  express.raw({ type: "application/json" }),
  async (req: Request, res: Response) => {
    const signature = req.headers["stripe-signature"];
    if (!signature) {
      res.status(400).json({ error: "Missing stripe-signature" });
      return;
    }
    try {
      const sig = Array.isArray(signature) ? signature[0] : signature;
      await WebhookHandlers.processWebhook(req.body as Buffer, sig);
      res.status(200).json({ received: true });
    } catch (err) {
      logger.error({ err }, "Stripe SaaS billing webhook error");
      res.status(400).json({ error: "Webhook processing error" });
    }
  },
);

app.post(
  "/api/webhooks/payments/:provider/:organizationKey",
  express.raw({ type: "application/json" }),
  (req: Request, res: Response) => {
    void handleMerchantPaymentWebhook(req, res).catch((err: unknown) => {
      logger.error({ err }, "Merchant payment webhook failed");
      if (!res.headersSent) res.status(500).json({ error: "Webhook processing failed." });
    });
  },
);

app.use(
  pinoHttp({
    logger,
    customLogLevel(_req, res, err) {
      return err || res.statusCode >= 500 ? "error" : "info";
    },
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url
            ?.split("?")[0]
            .replace(/\b[\w.+-]+@[\w.-]+\.[A-Z]{2,}\b/gi, "[email]"),
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use((req, res, next) => {
  res.setHeader("X-Request-Id", String(req.id ?? "unknown"));
  next();
});
app.use(cors({ credentials: true, origin: true, exposedHeaders: ["X-Request-Id"] }));
app.use(cookieParser());
app.use(securityTelemetryMiddleware);
const standardJsonParser = express.json({ limit: "30mb" });
const inventoryImportJsonParser = express.json({ limit: "210mb" });
app.use((req, res, next) => {
  if (req.path === "/api/onboarding/audit-public-inventory") {
    inventoryImportJsonParser(req, res, next);
    return;
  }
  standardJsonParser(req, res, next);
});
app.use(express.urlencoded({ extended: true, limit: "30mb" }));
app.use(authMiddleware);
app.use(supportImpersonationReadOnlyGuard);

app.use("/api", router);

Sentry.setupExpressErrorHandler(app);

app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  const e = err as { status?: number; statusCode?: number; message?: string; type?: string };
  const status = e.status ?? e.statusCode ?? 500;
  const message =
    e.type === "entity.too.large"
      ? req.path === "/api/onboarding/audit-public-inventory"
        ? "Inventory imports can be up to 100 MB."
        : "Uploaded file is too large. Please upload a smaller PDF or image (under 20MB)."
      : e.message || "Internal server error";
  req.log?.error({ err, status }, "Unhandled API error");
  if (status >= 500) {
    void recordApplicationError({
      requestId: String(req.id ?? "unknown"),
      method: req.method,
      route: req.originalUrl || req.path || "unknown",
      statusCode: status,
    });
  }
  res.status(status).json({ error: message });
});

export default app;
