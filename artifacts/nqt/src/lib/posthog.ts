type PostHogClient = typeof import("posthog-js").default;
type PostHogAction = (client: PostHogClient) => void;

interface PostHogConfig {
  key: string;
  host: string;
}

let initialized = false;
let client: PostHogClient | null = null;
let loading: Promise<void> | null = null;
const pendingActions: PostHogAction[] = [];

function getPostHogConfig(): PostHogConfig | null {
  if (typeof window === "undefined") return null;
  const key = import.meta.env.VITE_POSTHOG_KEY?.trim();
  if (!key) return null;

  const rawHost = import.meta.env.VITE_POSTHOG_HOST?.trim() || "";
  const host = /^https?:\/\//i.test(rawHost) ? rawHost : "https://us.i.posthog.com";
  return { key, host };
}

function loadPostHog(): void {
  const config = getPostHogConfig();
  if (!config || initialized || loading) return;

  loading = import("posthog-js")
    .then(({ default: posthog }) => {
      posthog.init(config.key, {
        api_host: config.host,
        capture_pageview: false,
        capture_pageleave: true,
        autocapture: true,
        person_profiles: "identified_only",
      });
      client = posthog;
      initialized = true;
      for (const action of pendingActions.splice(0)) action(posthog);
    })
    .catch((error: unknown) => {
      pendingActions.length = 0;
      console.error("PostHog could not be loaded.", error);
    })
    .finally(() => {
      loading = null;
    });
}

function runWhenReady(action: PostHogAction): void {
  if (client && initialized) {
    action(client);
    return;
  }

  if (!getPostHogConfig()) return;
  pendingActions.push(action);
  loadPostHog();
}

export function initPostHog(): void {
  loadPostHog();
}

export function isPostHogReady(): boolean {
  return initialized;
}

export function capturePageview(path: string): void {
  const currentUrl = typeof window === "undefined" ? "" : window.location.href;
  runWhenReady((posthog) => {
    posthog.capture("$pageview", {
      $current_url: currentUrl,
      path,
    });
  });
}

export function identifyPostHogUser(input: {
  id: string;
  email?: string | null;
  name?: string | null;
  organizationId?: number | null;
  organizationName?: string | null;
  organizationSlug?: string | null;
  role?: string | null;
}): void {
  runWhenReady((posthog) => {
    posthog.identify(input.id, {
      ...(input.email ? { email: input.email } : {}),
      ...(input.name ? { name: input.name } : {}),
      ...(input.organizationId != null ? { organization_id: input.organizationId } : {}),
      ...(input.organizationName ? { organization_name: input.organizationName } : {}),
      ...(input.organizationSlug ? { organization_slug: input.organizationSlug } : {}),
      ...(input.role ? { role: input.role } : {}),
    });
    if (input.organizationId != null) {
      posthog.group("organization", String(input.organizationId), {
        ...(input.organizationName ? { name: input.organizationName } : {}),
        ...(input.organizationSlug ? { slug: input.organizationSlug } : {}),
      });
    }
  });
}

export function resetPostHog(): void {
  runWhenReady((posthog) => posthog.reset());
}

export function capturePostHogEvent(
  event: string,
  properties?: Record<string, unknown>,
): void {
  runWhenReady((posthog) => posthog.capture(event, properties));
}
