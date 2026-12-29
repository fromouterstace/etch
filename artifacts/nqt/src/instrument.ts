import type { ErrorInfo } from "react";

const dsn = import.meta.env.VITE_SENTRY_DSN?.trim();

let sentrySdk: Promise<typeof import("@sentry/react") | null> | null = null;

function loadSentry() {
  if (!dsn) return Promise.resolve(null);
  if (sentrySdk) return sentrySdk;

  const isProduction = import.meta.env.PROD;
  sentrySdk = import("@sentry/react")
    .then((Sentry) => {
      Sentry.init({
        dsn,
        environment:
          import.meta.env.VITE_SENTRY_ENVIRONMENT?.trim() ||
          (isProduction ? "production" : "development"),
        release: import.meta.env.VITE_SENTRY_RELEASE?.trim() || undefined,
        integrations: [Sentry.browserTracingIntegration()],
        tracesSampleRate: isProduction ? 0.1 : 1.0,
        tracePropagationTargets: [/^\//],
        replaysSessionSampleRate: isProduction ? 0.1 : 1.0,
        replaysOnErrorSampleRate: 1.0,
      });
      return Sentry;
    })
    .catch((error: unknown) => {
      console.error("Sentry could not be loaded.", error);
      return null;
    });
  return sentrySdk;
}

export function initializeSentry() {
  void loadSentry().then((Sentry) => {
    if (!Sentry) return;
    window.setTimeout(() => {
      void import("@sentry/replay")
        .then(({ replayIntegration }) => {
          Sentry.getClient()?.addIntegration(replayIntegration());
        })
        .catch((error: unknown) => {
          console.error("Sentry Replay could not be loaded.", error);
        });
    }, 1_000);
  });
}

export function reportReactError(error: unknown, errorInfo: ErrorInfo) {
  void loadSentry().then((Sentry) => {
    Sentry?.reactErrorHandler()(error, errorInfo);
  });
}
