import fs from "node:fs";

export interface LoggedEvent {
  what: string;
  initiatedBy: string;
}

/** Console logs must not carry emails or credentials, even when the Discord alert does. */
export function redactForLog(text: string): string {
  return text
    .replace(/[`*]/g, "")
    .replace(/([\w.+-])[\w.+-]*@([\w-]+\.[\w.-]+)/g, "$1***@$2")
    .replace(/\b(postgres(?:ql)?:\/\/)\S+/gi, "$1[redacted]")
    .replace(/(\/api\/webhooks\/\d+\/)[\w-]+/g, "$1[redacted]")
    .replace(/((?:key|token|secret|password)[\w-]*[=:]\s*)\S+/gi, "$1[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

export function logSentEvents(monitor: string, channel: string, events: LoggedEvent[]): void {
  const lines = events.map(
    (event, i) =>
      `  ${i + 1}. ${redactForLog(event.what)} | initiated by: ${redactForLog(event.initiatedBy)}`,
  );
  console.log([`[${monitor}] Sent ${events.length} event(s) to Discord ${channel}`, ...lines].join("\n"));
}

/** Short process label (script name and PID) without its full, possibly sensitive, arguments. */
export function describeProcess(pid: number): string {
  try {
    const args = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").filter(Boolean);
    const script = [...args].reverse().find((arg) => /\.(ts|js|mjs|cjs)$/.test(arg));
    const name = (script ?? args[0] ?? "unknown").split("/").slice(-2).join("/");
    return `${name} (pid ${pid})`;
  } catch {
    return `pid ${pid} (already exited)`;
  }
}

function socketInode(localPort: number, remotePort: number): string | null {
  const hex = (port: number) => `:${port.toString(16).toUpperCase().padStart(4, "0")}`;
  const rows = fs.readFileSync("/proc/net/tcp", "utf8").split("\n").slice(1);
  for (const row of rows) {
    const cols = row.trim().split(/\s+/);
    if (cols[1]?.endsWith(hex(localPort)) && cols[2]?.endsWith(hex(remotePort))) return cols[9] ?? null;
  }
  return null;
}

function holdsSocket(pid: string, target: string): boolean {
  try {
    return fs.readdirSync(`/proc/${pid}/fd`).some((fd) => {
      try {
        return fs.readlinkSync(`/proc/${pid}/fd/${fd}`) === target;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

/** Finds which process owns an open TCP connection. */
export function describeConnectionOwner(localPort: number, remotePort: number): string {
  try {
    const inode = socketInode(localPort, remotePort);
    if (!inode || inode === "0") return "unknown (connection already closed)";
    const pid = fs
      .readdirSync("/proc")
      .find((entry) => /^\d+$/.test(entry) && holdsSocket(entry, `socket:[${inode}]`));
    return pid ? describeProcess(Number(pid)) : "unknown (owning process not visible)";
  } catch {
    return "unknown";
  }
}
