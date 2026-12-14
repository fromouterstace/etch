import { execFileSync } from "node:child_process";
import os from "node:os";

export interface MonitorActorContext {
  replitAccount: string;
  ipv4: string;
  ipv6: string;
}

const IP_CACHE_TTL_MS = 5 * 60 * 1000;
let cachedIps: { ipv4: string; ipv6: string; fetchedAt: number } | null = null;

function readGitIdentity(): string | null {
  try {
    const name = execFileSync("git", ["config", "--get", "user.name"], {
      encoding: "utf8",
      timeout: 1500,
    }).trim();
    const email = execFileSync("git", ["config", "--get", "user.email"], {
      encoding: "utf8",
      timeout: 1500,
    }).trim();
    if (name && email) return `${name} <${email}>`;
    return name || email || null;
  } catch {
    return null;
  }
}

export function resolveReplitAccountLabel(): string {
  const owner = process.env.REPL_OWNER?.trim();
  const slug = process.env.REPL_SLUG?.trim();
  const gitId = readGitIdentity();
  const osUser = os.userInfo().username;

  const parts: string[] = [];
  if (owner) parts.push(`@${owner}`);
  if (slug) parts.push(`(${slug})`);
  if (!owner && gitId) parts.push(gitId);
  if (parts.length === 0) parts.push(osUser || "unknown");
  return parts.join(" ");
}

function readInterfaceIps(): { ipv4: string | null; ipv6: string | null } {
  const external = Object.values(os.networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .filter((addr) => !addr.internal);
  return {
    ipv4: external.find((addr) => addr.family === "IPv4")?.address ?? null,
    ipv6: external.find((addr) => addr.family === "IPv6")?.address ?? null,
  };
}

async function fetchIpFromUrl(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const text = (await res.text()).trim();
    return text.length > 0 && text.length <= 64 ? text : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveMonitorActorContext(): Promise<MonitorActorContext> {
  const replitAccount = resolveReplitAccountLabel();
  const now = Date.now();
  if (cachedIps && now - cachedIps.fetchedAt < IP_CACHE_TTL_MS) {
    return {
      replitAccount,
      ipv4: cachedIps.ipv4,
      ipv6: cachedIps.ipv6,
    };
  }

  const local = readInterfaceIps();
  const [publicV4, publicV6] = await Promise.all([
    fetchIpFromUrl("https://api4.ipify.org"),
    fetchIpFromUrl("https://api6.ipify.org"),
  ]);

  const ipv4 = publicV4 ?? local.ipv4 ?? "unavailable";
  const ipv6 = publicV6 ?? local.ipv6 ?? "unavailable";
  cachedIps = { ipv4, ipv6, fetchedAt: now };

  return { replitAccount, ipv4, ipv6 };
}
