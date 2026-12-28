import { execFileSync } from "node:child_process";
import os from "node:os";

export interface MonitorActorContext {
  replitAccount: string;
  ipv4: string;
  ipv6: string;
}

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

export async function resolveMonitorActorContext(): Promise<MonitorActorContext> {
  return {
    replitAccount: resolveReplitAccountLabel(),
    ipv4: "not collected",
    ipv6: "not collected",
  };
}
