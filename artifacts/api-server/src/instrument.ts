import * as Sentry from "@sentry/node";

const dsn = process.env.SENTRY_DSN?.trim();
const isTest = process.env.NODE_ENV === "test";
const isProduction =
  process.env.REPLIT_DEPLOYMENT === "1" || process.env.NODE_ENV === "production";

if (dsn && !isTest) {
  Sentry.init({
    dsn,
    environment:
      process.env.SENTRY_ENVIRONMENT?.trim() ||
      (isProduction ? "production" : process.env.NODE_ENV || "development"),
    release:
      process.env.SENTRY_RELEASE?.trim() ||
      process.env.REPLIT_DEPLOYMENT_ID?.trim() ||
      undefined,
    tracesSampleRate: isProduction ? 0.1 : 1.0,
    integrations: [
      Sentry.pinoIntegration({
        log: { levels: ["warn", "error", "fatal"] },
      }),
    ],
  });
}
