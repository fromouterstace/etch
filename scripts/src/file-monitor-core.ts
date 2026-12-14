import path from "node:path";

export type FileChangeKind = "created" | "modified" | "deleted";
export type AlertSeverity = "critical" | "warning" | "info";
export type GitActivityKind =
  | "push"
  | "pull"
  | "fetch"
  | "commit"
  | "merge"
  | "rebase"
  | "checkout"
  | "branch_created"
  | "branch_deleted"
  | "other";

export interface FileChangeEvent {
  kind: FileChangeKind;
  relativePath: string;
  sizeBytes: number | null;
  observedAtIso: string;
  severity: AlertSeverity;
}

export interface GitActivityEvent {
  kind: GitActivityKind;
  refName: string;
  oldSha: string;
  newSha: string;
  author: string;
  message: string;
  repoSlug: string | null;
  source: "local-git" | "github-remote";
}

export interface DiscordEmbedPayload {
  username: string;
  embeds: Array<{
    title: string;
    description: string;
    color: number;
    fields: Array<{ name: string; value: string; inline?: boolean }>;
    footer: { text: string };
    timestamp: string;
  }>;
}

export const DEFAULT_WATCH_ROOTS = [
  "artifacts/api-server/src",
  "artifacts/nqt/src",
  "lib/db/src/schema",
  "lib/api-spec/openapi.yaml",
  "db/production-objects.sql",
  "scripts/src",
  "package.json",
  "pnpm-workspace.yaml",
] as const;

const IGNORED_SEGMENTS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".local",
  ".agents",
  ".config",
  ".cache",
  "generated",
  "coverage",
]);

const IGNORED_SUFFIXES = [
  ".log",
  ".tsbuildinfo",
  ".tmp",
  ".swp",
  ".swo",
  "~",
  ".DS_Store",
];

const CRITICAL_PREFIXES = [
  "lib/db/src/schema/",
  "db/production-objects.sql",
  "artifacts/api-server/src/middlewares/",
  "artifacts/api-server/src/lib/nqt-standards.ts",
  "lib/api-spec/openapi.yaml",
  "package.json",
  "pnpm-workspace.yaml",
];

const WARNING_PREFIXES = [
  "artifacts/api-server/src/routes/",
  "artifacts/api-server/src/lib/",
  "artifacts/api-server/src/app.ts",
  "artifacts/api-server/src/index.ts",
  "artifacts/api-server/src/instrument.ts",
];

export function normalizeRelativePath(workspaceRoot: string, filePath: string): string {
  const rel = path.isAbsolute(filePath)
    ? path.relative(workspaceRoot, filePath)
    : filePath;
  return rel.split(path.sep).join("/").replace(/^\.\//, "");
}

export function shouldIgnorePath(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!normalized || normalized.startsWith("..")) return true;
  const segments = normalized.split("/");
  if (segments.some((seg) => IGNORED_SEGMENTS.has(seg))) return true;
  return IGNORED_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

export function classifySeverity(relativePath: string): AlertSeverity {
  const normalized = relativePath.replace(/\\/g, "/").replace(/^\.\//, "");
  if (
    CRITICAL_PREFIXES.some(
      (prefix) => normalized === prefix || normalized.startsWith(prefix),
    )
  ) {
    return "critical";
  }
  if (
    WARNING_PREFIXES.some(
      (prefix) => normalized === prefix || normalized.startsWith(prefix),
    )
  ) {
    return "warning";
  }
  return "info";
}

export function coalesceEvents(events: FileChangeEvent[]): FileChangeEvent[] {
  const byPath = new Map<string, FileChangeEvent>();
  for (const event of events) {
    const prev = byPath.get(event.relativePath);
    if (!prev) {
      byPath.set(event.relativePath, event);
      continue;
    }
    const mergedKind: FileChangeKind =
      prev.kind === "created" && event.kind === "modified"
        ? "created"
        : event.kind;
    byPath.set(event.relativePath, { ...event, kind: mergedKind });
  }
  return [...byPath.values()].sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath),
  );
}

export function parseGitHubRepoSlug(remoteUrl: string): string | null {
  const trimmed = remoteUrl.trim().replace(/\.git$/, "");
  const match = trimmed.match(/(?:github[^/:]*)[/:]([^/\s]+\/[^/\s]+)$/i);
  return match ? match[1] : null;
}

function classifyGitAction(message: string, refName: string): GitActivityKind {
  const lower = message.toLowerCase();
  if (lower.startsWith("pull")) return "pull";
  if (lower.includes("push")) return "push";
  if (lower.startsWith("fetch")) return "fetch";
  if (lower.startsWith("merge")) return "merge";
  if (lower.startsWith("rebase")) return "rebase";
  if (lower.startsWith("commit")) return "commit";
  if (lower.startsWith("checkout")) return "checkout";
  if (refName.startsWith("refs/remotes/")) return "fetch";
  return "other";
}

export function parseGitReflogLine(
  refName: string,
  line: string,
  repoSlug: string | null,
): GitActivityEvent | null {
  const tabIdx = line.indexOf("\t");
  if (tabIdx === -1) return null;
  const meta = line.slice(0, tabIdx).trim();
  const message = line.slice(tabIdx + 1).trim();
  const parts = meta.split(/\s+/);
  if (parts.length < 3) return null;

  const oldSha = parts[0];
  const newSha = parts[1];
  const authorEnd = meta.indexOf("<");
  const author =
    authorEnd > 0
      ? meta.slice(oldSha.length + newSha.length + 2, authorEnd).trim()
      : parts[2];

  return {
    kind: classifyGitAction(message, refName),
    refName,
    oldSha,
    newSha,
    author: author || "unknown",
    message,
    repoSlug,
    source: "local-git",
  };
}

export function diffRemoteRefs(
  prevRefs: Map<string, string>,
  nextRefs: Map<string, string>,
  repoSlug: string | null,
): GitActivityEvent[] {
  const events: GitActivityEvent[] = [];
  for (const [refName, newSha] of nextRefs.entries()) {
    const oldSha = prevRefs.get(refName);
    if (!oldSha) {
      events.push({
        kind: "branch_created",
        refName,
        oldSha: "0000000",
        newSha,
        author: "github-remote",
        message: `Branch created on origin (${refName})`,
        repoSlug,
        source: "github-remote",
      });
    } else if (oldSha !== newSha) {
      events.push({
        kind: "push",
        refName,
        oldSha,
        newSha,
        author: "github-remote",
        message: `Remote push detected on origin (${refName})`,
        repoSlug,
        source: "github-remote",
      });
    }
  }
  for (const [refName, oldSha] of prevRefs.entries()) {
    if (!nextRefs.has(refName)) {
      events.push({
        kind: "branch_deleted",
        refName,
        oldSha,
        newSha: "0000000",
        author: "github-remote",
        message: `Branch deleted on origin (${refName})`,
        repoSlug,
        source: "github-remote",
      });
    }
  }
  return events;
}

function severityRank(severity: AlertSeverity): number {
  if (severity === "critical") return 3;
  if (severity === "warning") return 2;
  return 1;
}

function severityColor(severity: AlertSeverity): number {
  if (severity === "critical") return 0xdc2626;
  if (severity === "warning") return 0xd97706;
  return 0x2563eb;
}

function gitEventColor(kind: GitActivityKind): number {
  if (kind === "push" || kind === "branch_created") return 0x7c3aed;
  if (kind === "pull" || kind === "fetch" || kind === "merge") return 0x059669;
  if (kind === "branch_deleted") return 0xdc2626;
  return 0x2563eb;
}

function formatSize(sizeBytes: number | null): string {
  if (sizeBytes === null) return "deleted";
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  return `${(sizeBytes / 1024).toFixed(1)} KB`;
}

export interface FileAlertOptions {
  environment: string;
  host: string;
  nowIso: string;
  replitAccount?: string;
  ipv4?: string;
  ipv6?: string;
}

function buildActorFields(
  options: FileAlertOptions,
): Array<{ name: string; value: string; inline?: boolean }> {
  const fields: Array<{ name: string; value: string; inline?: boolean }> = [];
  if (options.replitAccount) {
    fields.push({ name: "Replit Account", value: options.replitAccount, inline: true });
  }
  if (options.ipv4) {
    fields.push({ name: "IPv4", value: options.ipv4, inline: true });
  }
  if (options.ipv6) {
    fields.push({ name: "IPv6", value: options.ipv6, inline: true });
  }
  return fields;
}

export function buildDiscordAlertPayload(
  events: FileChangeEvent[],
  options: FileAlertOptions,
): DiscordEmbedPayload {
  const merged = coalesceEvents(events);
  const highestSeverity = merged.reduce<AlertSeverity>(
    (acc, item) =>
      severityRank(item.severity) > severityRank(acc) ? item.severity : acc,
    "info",
  );

  const visible = merged.slice(0, 15);
  const lines = visible.map((ev) => {
    const tag =
      ev.kind === "created" ? "ADD" : ev.kind === "deleted" ? "DEL" : "MOD";
    return `[${tag}] \`${ev.relativePath}\` (${ev.severity}, ${formatSize(ev.sizeBytes)})`;
  });
  if (merged.length > visible.length) {
    lines.push(`...and ${merged.length - visible.length} more file(s)`);
  }

  const label =
    highestSeverity === "critical"
      ? "CRITICAL"
      : highestSeverity === "warning"
        ? "WARNING"
        : "INFO";

  return {
    username: "etch. File Monitor",
    embeds: [
      {
        title: `[${label}] ${merged.length} file change${merged.length === 1 ? "" : "s"} detected`,
        description: lines.join("\n"),
        color: severityColor(highestSeverity),
        fields: [
          { name: "Environment", value: options.environment, inline: true },
          { name: "Host", value: options.host, inline: true },
          { name: "Files", value: String(merged.length), inline: true },
          ...buildActorFields(options),
        ],
        footer: { text: "etch. realtime file monitor -> #alerts" },
        timestamp: options.nowIso,
      },
    ],
  };
}

export function buildDiscordGitAlertPayload(
  event: GitActivityEvent,
  options: FileAlertOptions,
): DiscordEmbedPayload {
  const shortOld = event.oldSha.slice(0, 7);
  const shortNew = event.newSha.slice(0, 7);
  const isZeroOld = /^0+$/.test(event.oldSha);
  const isZeroNew = /^0+$/.test(event.newSha);

  const compareUrl =
    event.repoSlug && !isZeroOld && !isZeroNew
      ? `https://github.com/${event.repoSlug}/compare/${shortOld}...${shortNew}`
      : event.repoSlug && !isZeroNew
        ? `https://github.com/${event.repoSlug}/commit/${shortNew}`
        : null;

  const actionLabel = event.kind.replace("_", " ").toUpperCase();
  const descriptionParts = [
    `**Action:** ${actionLabel}`,
    `**Ref:** \`${event.refName}\``,
    `**Range:** \`${shortOld}\` -> \`${shortNew}\``,
    `**Message:** ${event.message || "(no message)"}`,
  ];
  if (compareUrl) {
    descriptionParts.push(`**GitHub:** ${compareUrl}`);
  }

  return {
    username: "etch. File Monitor",
    embeds: [
      {
        title: `[GITHUB ${actionLabel}] ${event.repoSlug ?? "etch"} (${event.refName})`,
        description: descriptionParts.join("\n"),
        color: gitEventColor(event.kind),
        fields: [
          { name: "Source", value: event.source, inline: true },
          { name: "Author", value: event.author, inline: true },
          { name: "Environment", value: options.environment, inline: true },
          ...buildActorFields(options),
        ],
        footer: { text: "etch. realtime file & GitHub monitor -> #alerts" },
        timestamp: options.nowIso,
      },
    ],
  };
}
