import posthog from "posthog-js";

let initialized = false;

export function initPostHog(): boolean {
  if (initialized || typeof window === "undefined") return initialized;
  const key = import.meta.env.VITE_POSTHOG_KEY?.trim();
  if (!key) return false;

  const rawHost = import.meta.env.VITE_POSTHOG_HOST?.trim() || "";
  const host = /^https?:\/\//i.test(rawHost)
    ? rawHost
    : "https://us.i.posthog.com";

  posthog.init(key, {
    api_host: host,
    capture_pageview: false,
    capture_pageleave: true,
    autocapture: true,
    person_profiles: "identified_only",
  });
  initialized = true;
  return true;
}

export function isPostHogReady(): boolean {
  return initialized;
}

export function capturePageview(path: string): void {
  if (!initialized) return;
  posthog.capture("$pageview", {
    $current_url: window.location.href,
    path,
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
  if (!initialized) return;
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
}

export function resetPostHog(): void {
  if (!initialized) return;
  posthog.reset();
}

export function capturePostHogEvent(
  event: string,
  properties?: Record<string, unknown>,
): void {
  if (!initialized) return;
  posthog.capture(event, properties);
}
