import type { Response } from "express";

export type RequestOriginHeaders = {
  forwardedHost?: string | string[];
  forwardedProto?: string | string[];
  host?: string | null;
  protocol?: string;
  secure?: boolean;
};

function firstHeaderValue(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw?.split(",")[0]?.trim() || null;
}

function normalizeHost(value: string): { hostname: string; host: string; port: string } | null {
  if (!value || /[\s/@\\?#]/.test(value)) return null;
  try {
    const url = new URL(`https://${value}`);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    if (!hostname) return null;
    return {
      hostname,
      host: url.host.toLowerCase().replace(/\.$/, ""),
      port: url.port,
    };
  } catch {
    return null;
  }
}

function configuredHostnames(env: NodeJS.ProcessEnv): Set<string> {
  const hosts = new Set<string>();
  for (const configured of [
    ...(env.REPLIT_DOMAINS ?? "").split(","),
    env.REPLIT_DEV_DOMAIN ?? "",
  ]) {
    const value = configured.trim();
    if (!value) continue;
    const host = normalizeHost(value.replace(/^https?:\/\//i, ""));
    if (host && (!host.port || host.port === "443")) hosts.add(host.hostname);
  }
  return hosts;
}

function isLocalHostname(hostname: string): boolean {
  return hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "[::1]";
}

function resolveConfiguredOrigin(
  parsedHost: { hostname: string; host: string; port: string },
  headers: RequestOriginHeaders,
  env: NodeJS.ProcessEnv,
): string | null {
  if (!configuredHostnames(env).has(parsedHost.hostname)) return null;
  if (parsedHost.port && parsedHost.port !== "443") return null;
  const forwardedProto = firstHeaderValue(headers.forwardedProto);
  if (forwardedProto && forwardedProto.toLowerCase() !== "https") return null;
  return `https://${parsedHost.host}`;
}

function resolveLocalDevelopmentOrigin(
  parsedHost: { hostname: string; host: string },
  headers: RequestOriginHeaders,
  env: NodeJS.ProcessEnv,
): string | null {
  if (env.NODE_ENV === "production" || !isLocalHostname(parsedHost.hostname)) return null;
  const protocol =
    firstHeaderValue(headers.forwardedProto)?.toLowerCase() ??
    (headers.secure ? "https" : headers.protocol?.toLowerCase()) ??
    "http";
  if (protocol !== "http" && protocol !== "https") return null;
  return `${protocol}://${parsedHost.host}`;
}

export function resolveTrustedAppOrigin(
  headers: RequestOriginHeaders,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const rawHost =
    firstHeaderValue(headers.forwardedHost) ??
    firstHeaderValue(headers.host ?? undefined);
  if (!rawHost) return null;

  const parsedHost = normalizeHost(rawHost);
  if (!parsedHost) return null;
  return resolveConfiguredOrigin(parsedHost, headers, env) ??
    resolveLocalDevelopmentOrigin(parsedHost, headers, env);
}

const INTERNAL_ORIGIN = "https://etch.invalid";

function hasControlCharacters(value: string): boolean {
  return Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return code < 0x20 || code === 0x7f;
  });
}

export function safeInternalPath(value: unknown, fallback = "/"): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 2048 ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    hasControlCharacters(value)
  ) {
    return fallback;
  }
  try {
    const target = new URL(value, INTERNAL_ORIGIN);
    if (target.origin !== INTERNAL_ORIGIN) return fallback;
    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return fallback;
  }
}

export function redirectToInternalPath(res: Response, value: unknown, fallback = "/"): void {
  // nosemgrep: javascript.express.web.tainted-redirect-express.tainted-redirect-express -- safeInternalPath resolves against a fixed origin and returns only a same-origin path.
  res.status(302).location(safeInternalPath(value, fallback)).end();
}

export function redirectToOAuthProvider(
  res: Response,
  value: string,
  expectedOrigin: string,
): void {
  try {
    const target = new URL(value);
    if (
      target.protocol !== "https:" ||
      target.origin !== expectedOrigin ||
      target.username ||
      target.password ||
      target.hash
    ) {
      res.status(502).end();
      return;
    }
    // nosemgrep: javascript.express.web.tainted-redirect-express.tainted-redirect-express -- the destination is HTTPS and its origin must exactly match the configured OAuth provider.
    res.status(302).location(target.href).end();
  } catch {
    res.status(502).end();
  }
}
