import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import http from "node:http";
import https from "node:https";

const blockedIPv4 = new BlockList();
for (const [subnet, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blockedIPv4.addSubnet(subnet, prefix, "ipv4");
}

const globalIPv6 = new BlockList();
globalIPv6.addSubnet("2000::", 3, "ipv6");

const blockedIPv6 = new BlockList();
for (const [subnet, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["::ffff:0:0", 96],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  blockedIPv6.addSubnet(subnet, prefix, "ipv6");
}

export function isPublicIpAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blockedIPv4.check(address, "ipv4");
  if (family === 6) {
    return globalIPv6.check(address, "ipv6") && !blockedIPv6.check(address, "ipv6");
  }
  return false;
}

function normalizedHostname(url: URL): string {
  return url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

function isLocalHostname(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".test") ||
    hostname.endsWith(".invalid")
  );
}

function isStandardHttpPort(url: URL): boolean {
  if (!url.port) return true;
  return url.port === (url.protocol === "https:" ? "443" : "80");
}

function isValidPublicHostname(hostname: string): boolean {
  if (!hostname || isLocalHostname(hostname)) return false;
  const family = isIP(hostname);
  if (family === 0 && !hostname.includes(".")) return false;
  return family === 0 || isPublicIpAddress(hostname);
}

export function normalizePublicHttpUrl(rawUrl: string): URL | null {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) return null;

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || !isStandardHttpPort(url)) return null;

  const hostname = normalizedHostname(url);
  if (!isValidPublicHostname(hostname)) return null;

  url.hostname = hostname;
  url.hash = "";
  return url;
}

type ResolvedAddress = { address: string; family: number };
type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;

const resolveAllAddresses: Resolver = async (hostname) => {
  const family = isIP(hostname);
  if (family !== 0) return [{ address: hostname, family }];
  return dnsLookup(hostname, { all: true, verbatim: true });
};

export async function resolvePublicAddress(
  hostname: string,
  resolver: Resolver = resolveAllAddresses,
): Promise<ResolvedAddress> {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!normalized || isLocalHostname(normalized)) {
    throw new Error("Outbound website host is local or reserved.");
  }

  const addresses = await resolver(normalized);
  if (
    addresses.length === 0 ||
    addresses.some((entry) => !isPublicIpAddress(entry.address))
  ) {
    throw new Error("Outbound website host does not resolve exclusively to public addresses.");
  }
  return addresses[0]!;
}

export interface SafePublicFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  headers?: Record<string, string>;
  userAgent?: string;
}

export interface SafePublicFetchResult {
  statusCode: number;
  text: string;
  url: string;
}

export function resolveSafePublicRedirect(currentUrl: URL, location: string): URL {
  let resolved: URL;
  try {
    resolved = new URL(location, currentUrl);
  } catch {
    throw new Error("Outbound website redirected to an invalid destination.");
  }
  const next = normalizePublicHttpUrl(resolved.toString());
  if (!next || (currentUrl.protocol === "https:" && next.protocol !== "https:")) {
    throw new Error("Outbound website redirected to a blocked destination.");
  }
  return next;
}

interface OneRequestResult {
  statusCode: number;
  text: string;
  location?: string;
}

function requestPinnedPublicHost(
  url: URL,
  address: ResolvedAddress,
  options: Required<Pick<SafePublicFetchOptions, "timeoutMs" | "maxBytes" | "headers" | "userAgent">>,
): Promise<OneRequestResult> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error, result?: OneRequestResult) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve(result!);
    };
    const headers = {
      accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.2",
      "accept-encoding": "identity",
      "user-agent": options.userAgent,
      ...options.headers,
      host: url.host,
    };
    const requestOptions: http.RequestOptions = {
      hostname: address.address,
      port: url.protocol === "https:" ? 443 : 80,
      path: `${url.pathname}${url.search}`,
      method: "GET",
      headers,
      agent: false,
    };
    const handleResponse = (response: http.IncomingMessage) => {
      const statusCode = response.statusCode ?? 0;
      const location = response.headers.location;
      const redirect = statusCode >= 300 && statusCode < 400 && Boolean(location);
      if (redirect) {
        response.resume();
        response.once("end", () => finish(undefined, { statusCode, text: "", location }));
        response.once("error", (error) => finish(error));
        return;
      }

      const contentLength = Number(response.headers["content-length"]);
      if (Number.isFinite(contentLength) && contentLength > options.maxBytes) {
        response.destroy();
        finish(new Error("Outbound website response exceeded the size limit."));
        return;
      }

      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer | string) => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.length;
        if (size > options.maxBytes) {
          response.destroy();
          finish(new Error("Outbound website response exceeded the size limit."));
          return;
        }
        chunks.push(buffer);
      });
      response.once("end", () => {
        finish(undefined, {
          statusCode,
          text: Buffer.concat(chunks).toString("utf8"),
        });
      });
      response.once("error", (error) => finish(error));
    };

    const request = url.protocol === "https:"
      ? https.request(
          {
            ...requestOptions,
            servername: isIP(normalizedHostname(url)) === 0 ? normalizedHostname(url) : undefined,
          },
          handleResponse,
        )
      : http.request(requestOptions, handleResponse);
    request.setTimeout(options.timeoutMs, () => {
      request.destroy(new Error("Outbound website request timed out."));
    });
    request.once("error", (error) => finish(error));
    request.end();
  });
}

export async function fetchPublicText(
  rawUrl: string,
  options: SafePublicFetchOptions = {},
): Promise<SafePublicFetchResult> {
  let target = normalizePublicHttpUrl(rawUrl);
  if (!target) throw new Error("Outbound URL must point to a public HTTP(S) website.");

  const timeoutMs = Math.max(1000, Math.min(options.timeoutMs ?? 8000, 60_000));
  const maxBytes = Math.max(1024, Math.min(options.maxBytes ?? 2_000_000, 12_000_000));
  const maxRedirects = Math.max(0, Math.min(options.maxRedirects ?? 3, 5));
  const requestOptions = {
    timeoutMs,
    maxBytes,
    headers: options.headers ?? {},
    userAgent: options.userAgent ?? "etch-public-site-check/1.0",
  };

  for (let redirects = 0; ; redirects += 1) {
    const host = normalizedHostname(target);
    const address = await resolvePublicAddress(host);
    const response = await requestPinnedPublicHost(target, address, requestOptions);
    if (!response.location) {
      return { statusCode: response.statusCode, text: response.text, url: target.toString() };
    }
    if (redirects >= maxRedirects) {
      throw new Error("Outbound website exceeded the redirect limit.");
    }

    target = resolveSafePublicRedirect(target, response.location);
  }
}
