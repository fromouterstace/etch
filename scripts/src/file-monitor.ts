import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  buildDiscordAlertPayload,
  buildDiscordGitAlertPayload,
  classifySeverity,
  DEFAULT_WATCH_ROOTS,
  diffRemoteRefs,
  normalizeRelativePath,
  parseGitHubRepoSlug,
  parseGitReflogLine,
  shouldIgnorePath,
  type DiscordEmbedPayload,
  type FileChangeEvent,
  type FileChangeKind,
} from "./file-monitor-core.js";
import { logSentEvents } from "./monitor-event-log.js";
import { resolveMonitorActorContext } from "./monitor-context.js";

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, "..", "..");

const DEBOUNCE_MS = Math.max(
  250,
  Number(process.env.FILE_MONITOR_DEBOUNCE_MS ?? 2000) || 2000,
);
const GITHUB_POLL_MS = Math.max(
  10000,
  Number(process.env.FILE_MONITOR_GITHUB_POLL_MS ?? 30000) || 30000,
);

const ENVIRONMENT =
  process.env.REPLIT_DEPLOYMENT === "1"
    ? "production"
    : process.env.NODE_ENV || "development";

const HOST_LABEL =
  process.env.REPLIT_DEV_DOMAIN || os.hostname() || "replit-workspace";

type DiscordTransport =
  | { kind: "webhook"; url: string }
  | { kind: "bot"; token: string; channelId: string };

function resolveWatchTargets(): string[] {
  const custom = process.env.FILE_MONITOR_PATHS?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const candidates =
    custom && custom.length > 0 ? custom : [...DEFAULT_WATCH_ROOTS];
  return candidates
    .map((rel) => path.resolve(WORKSPACE_ROOT, rel))
    .filter((abs) => fs.existsSync(abs));
}

function getDiscordTransport(): DiscordTransport | null {
  const webhookUrl =
    process.env.DISCORD_ALERTS_CHANNEL_WEBHOOK?.trim() ||
    process.env.DISCORD_ALERTS_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    return { kind: "webhook", url: webhookUrl };
  }
  const botToken = process.env.DISCORD_BOT_TOKEN?.trim();
  const channelId = process.env.DISCORD_ALERTS_CHANNEL_ID?.trim();
  if (botToken && channelId) {
    return { kind: "bot", token: botToken, channelId };
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function parseRetryAfterMs(res: Response): Promise<number> {
  try {
    const data = (await res.json()) as { retry_after?: number };
    if (typeof data.retry_after === "number" && data.retry_after > 0) {
      return Math.ceil(data.retry_after * 1000) + 150;
    }
  } catch {
    // Fallback to default backoff
  }
  return 2150;
}

async function postToDiscord(payload: DiscordEmbedPayload): Promise<void> {
  const transport = getDiscordTransport();
  if (!transport) {
    throw new Error(
      "Missing DISCORD_ALERTS_CHANNEL_WEBHOOK (or DISCORD_BOT_TOKEN + DISCORD_ALERTS_CHANNEL_ID) in Replit Secrets.",
    );
  }

  const isWebhook = transport.kind === "webhook";
  const url = isWebhook
    ? transport.url
    : `https://discord.com/api/v10/channels/${transport.channelId}/messages`;
  const headers: Record<string, string> = isWebhook
    ? { "Content-Type": "application/json" }
    : { "Content-Type": "application/json", Authorization: `Bot ${transport.token}` };
  const body = JSON.stringify(isWebhook ? payload : { embeds: payload.embeds });

  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(url, { method: "POST", headers, body });
    if (res.ok) return;
    if (res.status === 429 && attempt < 3) {
      await sleep(await parseRetryAfterMs(res));
      continue;
    }
    const detail = (await res.text()).slice(0, 300);
    throw new Error(`Discord alert failed (HTTP ${res.status}): ${detail}`);
  }
}

function statSafe(absPath: string): fs.Stats | null {
  try {
    return fs.statSync(absPath);
  } catch {
    return null;
  }
}

async function getOriginRepoSlug(): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["remote", "get-url", "origin"],
      { cwd: WORKSPACE_ROOT, timeout: 5000 },
    );
    return parseGitHubRepoSlug(stdout);
  } catch {
    return null;
  }
}

async function fetchRemoteBranchRefs(): Promise<Map<string, string>> {
  const refs = new Map<string, string>();
  const { stdout } = await execFileAsync(
    "git",
    ["ls-remote", "--heads", "origin"],
    {
      cwd: WORKSPACE_ROOT,
      timeout: 10000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    },
  );
  for (const line of stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [sha, ref] = trimmed.split(/\s+/);
    if (sha && ref) refs.set(ref.replace(/^refs\/heads\//, ""), sha);
  }
  return refs;
}

function indexDirectoryFiles(rootAbs: string, knownFiles: Set<string>): void {
  const stack = [rootAbs];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const entryAbs = path.join(dir, entry.name);
      const rel = normalizeRelativePath(WORKSPACE_ROOT, entryAbs);
      if (shouldIgnorePath(rel)) continue;
      if (entry.isDirectory()) stack.push(entryAbs);
      else if (entry.isFile()) knownFiles.add(rel);
    }
  }
}

function attachWatcher(
  targetAbs: string,
  knownFiles: Set<string>,
  onChange: (baseAbs: string, filename: string | null) => void,
): fs.FSWatcher | null {
  const stats = statSafe(targetAbs);
  if (!stats) return null;

  if (stats.isDirectory()) {
    indexDirectoryFiles(targetAbs, knownFiles);
    return fs.watch(targetAbs, { recursive: true }, (_eventType, filename) => {
      onChange(targetAbs, filename ? String(filename) : null);
    });
  }

  knownFiles.add(normalizeRelativePath(WORKSPACE_ROOT, targetAbs));
  return fs.watch(targetAbs, () => {
    onChange(targetAbs, null);
  });
}

function classifyFileKind(
  rel: string,
  stats: fs.Stats | null,
  knownFiles: Set<string>,
): FileChangeKind {
  if (!stats) {
    knownFiles.delete(rel);
    return "deleted";
  }
  if (!knownFiles.has(rel)) {
    knownFiles.add(rel);
    return "created";
  }
  return "modified";
}

function attachGitReflogWatcher(
  repoSlug: string | null,
  onGitEvent: (payload: DiscordEmbedPayload) => void,
): fs.FSWatcher | null {
  const gitLogsDir = path.join(WORKSPACE_ROOT, ".git", "logs");
  if (!fs.existsSync(gitLogsDir)) return null;

  const offsets = new Map<string, number>();
  const seedOffsets = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) seedOffsets(abs);
      else if (entry.isFile()) offsets.set(abs, statSafe(abs)?.size ?? 0);
    }
  };
  seedOffsets(gitLogsDir);

  return fs.watch(gitLogsDir, { recursive: true }, (_eventType, filename) => {
    if (!filename) return;
    const abs = path.resolve(gitLogsDir, String(filename));
    const stats = statSafe(abs);
    if (!stats || !stats.isFile()) return;

    const prevOffset = offsets.get(abs) ?? 0;
    if (stats.size <= prevOffset) {
      offsets.set(abs, stats.size);
      return;
    }

    const buf = Buffer.alloc(stats.size - prevOffset);
    const fd = fs.openSync(abs, "r");
    try {
      fs.readSync(fd, buf, 0, buf.length, prevOffset);
    } finally {
      fs.closeSync(fd);
    }
    offsets.set(abs, stats.size);

    const refName = path.relative(gitLogsDir, abs).split(path.sep).join("/");
    for (const line of buf.toString("utf8").split("\n")) {
      const parsed = parseGitReflogLine(refName, line.trim(), repoSlug);
      if (!parsed || parsed.kind === "other") continue;
      void resolveMonitorActorContext().then((actor) => {
        onGitEvent(
          buildDiscordGitAlertPayload(parsed, {
            environment: ENVIRONMENT,
            host: HOST_LABEL,
            nowIso: new Date().toISOString(),
            ...actor,
          }),
        );
      });
    }
  });
}

function startGitHubRemotePoller(
  repoSlug: string | null,
  onGitEvent: (payload: DiscordEmbedPayload) => void,
): NodeJS.Timeout {
  let prevRefs: Map<string, string> | null = null;
  let polling = false;
  let warnedAuth = false;

  const pollOnce = async () => {
    if (polling) return;
    polling = true;
    try {
      const nextRefs = await fetchRemoteBranchRefs();
      warnedAuth = false;
      if (prevRefs !== null) {
        const changes = diffRemoteRefs(prevRefs, nextRefs, repoSlug);
        if (changes.length > 0) {
          const actor = await resolveMonitorActorContext();
          for (const change of changes) {
            onGitEvent(
              buildDiscordGitAlertPayload(change, {
                environment: ENVIRONMENT,
                host: HOST_LABEL,
                nowIso: new Date().toISOString(),
                ...actor,
              }),
            );
          }
        }
      }
      prevRefs = nextRefs;
    } catch (err) {
      if (!warnedAuth) {
        warnedAuth = true;
        console.warn(
          "[file-monitor] Remote GitHub polling paused (no non-interactive git credentials); local .git push/pull watching remains active.",
          err instanceof Error ? err.message.split("\n")[0] : "",
        );
      }
    } finally {
      polling = false;
    }
  };

  void pollOnce();
  return setInterval(() => {
    void pollOnce();
  }, GITHUB_POLL_MS);
}

async function sendTestAlert(): Promise<void> {
  const nowIso = new Date().toISOString();
  const [repoSlug, actor] = await Promise.all([
    getOriginRepoSlug(),
    resolveMonitorActorContext(),
  ]);
  const payload = buildDiscordAlertPayload(
    [
      {
        kind: "modified",
        relativePath: "scripts/src/file-monitor.ts",
        sizeBytes: statSafe(__filename)?.size ?? 0,
        observedAtIso: nowIso,
        severity: "info",
      },
    ],
    { environment: ENVIRONMENT, host: HOST_LABEL, nowIso, ...actor },
  );
  payload.embeds[0].title = "[TEST] etch. file & GitHub monitor connected to #alerts";
  payload.embeds[0].description = [
    "Realtime monitoring is live for **#alerts**.",
    `**Watched roots:** ${DEFAULT_WATCH_ROOTS.length} app paths`,
    `**GitHub repo:** \`${repoSlug ?? "origin"}\` (pushes, pulls, fetches, and remote branch updates)`,
  ].join("\n");
  await postToDiscord(payload);
  console.log("PASS  Sent test alert to Discord #alerts.");
}

async function runWatcher(): Promise<void> {
  const targets = resolveWatchTargets();
  const transport = getDiscordTransport();
  if (targets.length === 0 || !transport) {
    console.error(
      !transport
        ? "Missing DISCORD_ALERTS_CHANNEL_WEBHOOK in Replit Secrets."
        : `No watch targets exist under ${WORKSPACE_ROOT}`,
    );
    process.exit(1);
  }

  const repoSlug = await getOriginRepoSlug();
  const knownFiles = new Set<string>();
  const pending: FileChangeEvent[] = [];
  let flushTimer: NodeJS.Timeout | null = null;
  let flushing = false;

  const sendAlertSafe = (payload: DiscordEmbedPayload, label: string) => {
    const { title, description } = payload.embeds[0];
    void postToDiscord(payload)
      .then(() =>
        logSentEvents("file-monitor", "#alerts", [
          { what: `${label}: ${title}. ${description}`, initiatedBy: "git author shown in the event, if any" },
        ]),
      )
      .catch((err) =>
        console.error(`[file-monitor] Failed to deliver ${label}:`, err),
      );
  };

  const flushPending = async () => {
    if (flushing || pending.length === 0) return;
    flushing = true;
    const batch = pending.splice(0, pending.length);
    try {
      const actor = await resolveMonitorActorContext();
      const payload = buildDiscordAlertPayload(batch, {
        environment: ENVIRONMENT,
        host: HOST_LABEL,
        nowIso: new Date().toISOString(),
        ...actor,
      });
      await postToDiscord(payload);
      logSentEvents(
        "file-monitor",
        "#alerts",
        batch.map((e) => ({
          what: `file ${e.kind}: ${e.relativePath}`,
          initiatedBy: "not recorded (file watching cannot see which process wrote)",
        })),
      );
    } catch (err) {
      console.error("[file-monitor] Failed to deliver file alert:", err);
    } finally {
      flushing = false;
      if (pending.length > 0) scheduleFlush();
    }
  };

  const scheduleFlush = () => {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(() => {
      void flushPending();
    }, DEBOUNCE_MS);
  };

  const handleChange = (baseAbs: string, filename: string | null) => {
    const absPath = filename ? path.resolve(baseAbs, filename) : baseAbs;
    const rel = normalizeRelativePath(WORKSPACE_ROOT, absPath);
    if (shouldIgnorePath(rel)) return;
    const stats = statSafe(absPath);
    if (stats?.isDirectory()) return;

    pending.push({
      kind: classifyFileKind(rel, stats, knownFiles),
      relativePath: rel,
      sizeBytes: stats ? stats.size : null,
      observedAtIso: new Date().toISOString(),
      severity: classifySeverity(rel),
    });
    scheduleFlush();
  };

  const watchers = targets
    .map((targetAbs) => attachWatcher(targetAbs, knownFiles, handleChange))
    .filter((w): w is fs.FSWatcher => w !== null);

  const gitWatcher = attachGitReflogWatcher(repoSlug, (payload) => {
    sendAlertSafe(payload, "GitHub/git activity alert");
  });
  if (gitWatcher) watchers.push(gitWatcher);

  const remotePoller = startGitHubRemotePoller(repoSlug, (payload) => {
    sendAlertSafe(payload, "GitHub remote alert");
  });

  console.log(
    `[file-monitor] Watching ${targets.length} app path(s) (${knownFiles.size} files) + GitHub (${repoSlug ?? "origin"}, poll=${GITHUB_POLL_MS}ms) via Discord ${transport.kind}`,
  );

  const shutdown = () => {
    if (flushTimer) clearTimeout(flushTimer);
    clearInterval(remotePoller);
    for (const watcher of watchers) watcher.close();
    console.log("[file-monitor] Stopped.");
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  if (args.has("--test")) {
    await sendTestAlert();
    return;
  }
  if (args.has("--once")) {
    const targets = resolveWatchTargets();
    const repoSlug = await getOriginRepoSlug();
    const remoteRefs = await fetchRemoteBranchRefs().catch(() => new Map<string, string>());
    console.log(
      `[file-monitor] Resolved ${targets.length} watch target(s), repo=${repoSlug ?? "none"}, remote branches=${remoteRefs.size}`,
    );
    return;
  }
  await runWatcher();
}

void main().catch((err) => {
  console.error("[file-monitor] Fatal error:", err);
  process.exit(1);
});
