import * as Sentry from "@sentry/react";

const dsn = import.meta.env.VITE_SENTRY_DSN?.trim();

if (dsn) {
  const isProduction = import.meta.env.PROD;
  Sentry.init({
    dsn,
    environment:
      import.meta.env.VITE_SENTRY_ENVIRONMENT?.trim() ||
      (isProduction ? "production" : "development"),
    release: import.meta.env.VITE_SENTRY_RELEASE?.trim() || undefined,
    integrations: [
      Sentry.browserTracingIntegration(),
    ],
    tracesSampleRate: isProduction ? 0.1 : 1.0,
    tracePropagationTargets: [/^\//],
    replaysSessionSampleRate: isProduction ? 0.1 : 1.0,
    replaysOnErrorSampleRate: 1.0,
  });

  window.setTimeout(() => {
    void import("@sentry/replay")
      .then(({ replayIntegration }) => {
        Sentry.getClient()?.addIntegration(replayIntegration());
      })
      .catch((error: unknown) => {
        console.error("Sentry Replay could not be loaded.", error);
      });
  }, 1_000);
}
