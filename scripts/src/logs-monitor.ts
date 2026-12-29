import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildLogsAlertPayload,
  diffDocumentationSnapshots,
  inspectLoggingDocumentation,
  parseAppLogLine,
  type AppLogEvent,
  type DiscordLogsEmbedPayload,
  type DocumentationSnapshot,
} from "./logs-monitor-core.js";
import { logSentEvents } from "./monitor-event-log.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, "..", "..");
const POLL_MS = Math.max(3000, Number(process.env.LOGS_MONITOR_POLL_MS ?? 5000) || 5000);
const LOG_FILE_PATH = process.env.APP_LOG_FILE_PATH?.trim() || "/tmp/etch-api-alert-logs.jsonl";
const DOC_FILES = [
  "docs/observability-and-logging.md",
  "README.md",
  "replit.md",
] as const;
const ENVIRONMENT =
  process.env.REPLIT_DEPLOYMENT === "1" ? "production" : process.env.NODE_ENV || "development";
const HOST_LABEL = process.env.REPLIT_DEV_DOMAIN || os.hostname() || "replit-workspace";
const ALERT_COOLDOWN_MS = Math.max(
  60_000,
  Number(process.env.LOGS_MONITOR_COOLDOWN_MS ?? 300_000) || 300_000,
);

function getWebhookUrl(): string | null {
  const url = process.env.DISCORD_LOGS_CHANNEL_WEBHOOK?.trim();
  return url || null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function parseRetryAfterMs(res: Response): Promise<number> {
  try {
    const body = (await res.json()) as { retry_after?: number };
    if (typeof body.retry_after === "number" && body.retry_after > 0) {
      return Math.ceil(body.retry_after * 1000) + 150;
    }
  } catch {
    // Use the conservative fallback below.
  }
  return 2150;
}

async function postToDiscord(url: string, payload: DiscordLogsEmbedPayload): Promise<void> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (response.ok) return;
    if (response.status === 429 && attempt < 3) {
      await sleep(await parseRetryAfterMs(response));
      continue;
    }
    throw new Error(`Discord #logs alert failed (HTTP ${response.status})`);
  }
}

function readDocumentationSnapshot(): DocumentationSnapshot {
  return Object.fromEntries(
    DOC_FILES.map((relativePath) => {
      try {
        return [
          relativePath,
          fs.readFileSync(path.join(WORKSPACE_ROOT, relativePath), "utf8"),
        ];
      } catch {
        return [relativePath, null];
      }
    }),
  );
}

class JsonlLogTailer {
  private offset = 0;
  private pending = "";

  constructor(private readonly filePath: string) {
    try {
      this.offset = fs.statSync(filePath).size;
    } catch {
      this.offset = 0;
    }
  }

  readNewEvents(): AppLogEvent[] {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(this.filePath);
    } catch {
      return [];
    }
    if (stat.size < this.offset) {
      this.offset = 0;
      this.pending = "";
    }
    if (stat.size === this.offset) return [];

    const length = Math.min(stat.size - this.offset, 512 * 1024);
    const buffer = Buffer.alloc(length);
    const fd = fs.openSync(this.filePath, "r");
    try {
      fs.readSync(fd, buffer, 0, length, this.offset);
      this.offset += length;
    } finally {
      fs.closeSync(fd);
    }

    const lines = `${this.pending}${buffer.toString("utf8")}`.split("\n");
    this.pending = lines.pop() ?? "";
    return lines
      .map((line) => line.trim())
      .filter(Boolean)
      .map(parseAppLogLine)
      .filter((event): event is AppLogEvent => event !== null);
  }
}

function eventKey(event: AppLogEvent): string {
  return event.requestId
    ? `request:${event.requestId}:${event.statusCode ?? event.severity}`
    : `${event.severity}:${event.method}:${event.route}:${event.statusCode}:${event.message}`;
}

function filterByCooldown(
  events: AppLogEvent[],
  lastSentByKey: Map<string, number>,
  now: number,
): { events: AppLogEvent[]; keys: string[] } {
  const keys: string[] = [];
  const seenInBatch = new Set<string>();
  const filtered = events.filter((event) => {
    const key = eventKey(event);
    const lastSent = lastSentByKey.get(key) ?? 0;
    if (seenInBatch.has(key) || now - lastSent < ALERT_COOLDOWN_MS) return false;
    seenInBatch.add(key);
    keys.push(key);
    return true;
  });
  return { events: filtered, keys };
}

async function sendTestAlert(): Promise<void> {
  const url = getWebhookUrl();
  if (!url) throw new Error("Missing DISCORD_LOGS_CHANNEL_WEBHOOK in Replit Secrets.");
  const payload = buildLogsAlertPayload({
    events: [
      {
        severity: "warn",
        timestamp: new Date().toISOString(),
        message: "Test alert; no application data included.",
        method: "GET",
        route: "/api/healthz",
        statusCode: 200,
        requestId: "test-request-id",
        errorType: null,
      },
    ],
    documentationChanges: [],
    documentationIssues: inspectLoggingDocumentation(readDocumentationSnapshot()),
    context: {
      environment: ENVIRONMENT,
      host: HOST_LABEL,
      nowIso: new Date().toISOString(),
    },
  });
  payload.embeds[0]!.title = "[TEST] etch. App Logs Monitor connected to #logs";
  await postToDiscord(url, payload);
  console.log("PASS  Sent test alert to Discord #logs.");
}

function describeSentLogs(events: AppLogEvent[], changes: string[], includeIssues: boolean, issues: string[]) {
  const documentation = includeIssues ? [...changes, ...issues] : changes;
  return [
    ...events.map((e) => ({
      what: `app ${e.severity}: ${e.errorType ?? ""} ${e.message} ${e.statusCode ?? ""}`,
      initiatedBy: e.route
        ? `${e.method ?? ""} ${e.route} (request ${e.requestId ?? "unknown"})`
        : "API server, no request attached",
    })),
    ...documentation.map((change) => ({
      what: `logging documentation: ${change}`,
      initiatedBy: "documentation check",
    })),
  ];
}

async function runDaemon(): Promise<void> {
  const webhookUrl = getWebhookUrl();
  if (!webhookUrl) {
    console.warn(
      "[logs-monitor] DISCORD_LOGS_CHANNEL_WEBHOOK is not set in Replit Secrets; standing by.",
    );
    await new Promise(() => {});
    return;
  }

  const tailer = new JsonlLogTailer(LOG_FILE_PATH);
  const lastSentByKey = new Map<string, number>();
  let previousDocs = readDocumentationSnapshot();
  let previousIssueKey = "";
  let pendingEvents: AppLogEvent[] = [];
  let polling = false;

  const pollOnce = async () => {
    if (polling) return;
    polling = true;
    try {
      pendingEvents.push(...tailer.readNewEvents());
      if (pendingEvents.length > 500) pendingEvents = pendingEvents.slice(-500);

      const currentDocs = readDocumentationSnapshot();
      const docChanges = diffDocumentationSnapshots(previousDocs, currentDocs);
      const docIssues = inspectLoggingDocumentation(currentDocs);
      const issueKey = docIssues.join("\n");
      const issueChanged = issueKey !== previousIssueKey;
      const recoveryChanges =
        previousIssueKey && !issueKey ? ["Logging documentation coverage restored"] : [];
      const filtered = filterByCooldown(pendingEvents, lastSentByKey, Date.now());
      const reportDocIssue = issueChanged && docIssues.length > 0;
      const allDocChanges = [...docChanges, ...recoveryChanges];

      if (filtered.events.length > 0 || allDocChanges.length > 0 || reportDocIssue) {
        const payload = buildLogsAlertPayload({
          events: filtered.events,
          documentationChanges: allDocChanges,
          documentationIssues: reportDocIssue ? docIssues : [],
          context: {
            environment: ENVIRONMENT,
            host: HOST_LABEL,
            nowIso: new Date().toISOString(),
          },
        });
        await postToDiscord(webhookUrl, payload);
        const sentAt = Date.now();
        for (const key of filtered.keys) lastSentByKey.set(key, sentAt);
        logSentEvents("logs-monitor", "#logs", describeSentLogs(filtered.events, allDocChanges, reportDocIssue, docIssues));
      }

      pendingEvents = [];
      previousDocs = currentDocs;
      previousIssueKey = issueKey;

      for (const [key, sentAt] of lastSentByKey) {
        if (Date.now() - sentAt > ALERT_COOLDOWN_MS * 4) lastSentByKey.delete(key);
      }
    } catch (error) {
      console.error("[logs-monitor] Poll error:", error);
    } finally {
      polling = false;
    }
  };

  const timer = setInterval(() => void pollOnce(), POLL_MS);
  console.log(
    `[logs-monitor] Watching ${LOG_FILE_PATH} + ${DOC_FILES.length} documentation files (poll=${POLL_MS}ms) -> Discord #logs`,
  );

  const shutdown = () => {
    clearInterval(timer);
    console.log("[logs-monitor] Stopped.");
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
    const docs = readDocumentationSnapshot();
    const issues = inspectLoggingDocumentation(docs);
    const exists = fs.existsSync(LOG_FILE_PATH);
    console.log(
      `[logs-monitor] Snapshot ok: logFile=${exists ? "present" : "waiting"}, docs=${issues.length === 0 ? "covered" : `${issues.length} issue(s)`}`,
    );
    if (issues.length > 0) console.log(issues.join("\n"));
    return;
  }
  await runDaemon();
}

void main().catch((error) => {
  console.error("[logs-monitor] Fatal error:", error);
  process.exit(1);
});
