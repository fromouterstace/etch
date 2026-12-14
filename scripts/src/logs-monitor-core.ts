export type AppLogSeverity = "warn" | "error" | "fatal";

export interface AppLogEvent {
  severity: AppLogSeverity;
  timestamp: string;
  message: string;
  method: string | null;
  route: string | null;
  statusCode: number | null;
  requestId: string | null;
  errorType: string | null;
}

export interface LogsMonitorContext {
  environment: string;
  host: string;
  nowIso: string;
}

export interface DiscordLogsEmbedPayload {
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

export type DocumentationSnapshot = Record<string, string | null>;

const REQUIRED_DOCUMENTATION: Array<{ path: string; markers: string[] }> = [
  {
    path: "docs/observability-and-logging.md",
    markers: [
      "## Signal coverage",
      "## Privacy and retention",
      "## Discord `#logs` monitor",
      "public.platform_application_errors",
      "SENTRY_DSN",
      "DISCORD_LOGS_CHANNEL_WEBHOOK",
    ],
  },
  { path: "README.md", markers: ["docs/observability-and-logging.md"] },
  { path: "replit.md", markers: ["docs/observability-and-logging.md"] },
];

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object"
    ? value as Record<string, unknown>
    : null;
}

function cleanPath(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/")) return null;
  const path = value
    .split("?")[0]!
    .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, "/:id")
    .replace(/\/\d+(?=\/|$)/g, "/:id")
    .replace(/\b[\w.+-]+@[\w.-]+\.[A-Z]{2,}\b/gi, "[email]");
  return path.slice(0, 160);
}

export function redactLogMessage(value: string): string {
  return value
    .replace(/https?:\/\/(?:discord(?:app)?\.com)\/api\/webhooks\/\S+/gi, "[webhook URL]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\b[\w.+-]+@[\w.-]+\.[A-Z]{2,}\b/gi, "[email]")
    .replace(
      /\b(authorization|cookie|password|secret|token|api[_-]?key|client[_-]?secret)\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;]+)/gi,
      "$1=[redacted]",
    )
    .replace(/\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9_-]{8,}\b/g, "[redacted credential]")
    .replace(/\bsk-(?:ant-)?[A-Za-z0-9_-]{16,}\b/gi, "[redacted credential]")
    .replace(/\b(?:gh[pousr]_|github_pat_|xox[baprs]-|whsec_)[A-Za-z0-9_-]{12,}\b/gi, "[redacted credential]")
    .replace(/\bAIza[0-9A-Za-z_-]{30,}\b/g, "[redacted credential]")
    .slice(0, 220);
}

function resolveSeverity(value: unknown): AppLogSeverity | null {
  if (typeof value === "number") {
    if (value >= 60) return "fatal";
    if (value >= 50) return "error";
    if (value >= 40) return "warn";
    return null;
  }
  if (value === "fatal" || value === "error" || value === "warn") return value;
  return null;
}

function resolveTimestamp(value: unknown): string {
  const date = typeof value === "number"
    ? new Date(value)
    : typeof value === "string"
      ? new Date(value)
      : null;
  return date && Number.isFinite(date.getTime()) ? date.toISOString() : "unknown";
}

function parseRecord(line: string): Record<string, unknown> | null {
  try {
    return asRecord(JSON.parse(line));
  } catch {
    return null;
  }
}

function resolveMessage(record: Record<string, unknown>, err: Record<string, unknown> | null): string {
  if (typeof record.msg === "string" && record.msg) return record.msg;
  if (typeof err?.message === "string" && err.message) return err.message;
  return "Application warning or error";
}

function resolveStatusCode(
  response: Record<string, unknown> | null,
  record: Record<string, unknown>,
): number | null {
  const status = response?.statusCode ?? record.statusCode;
  return typeof status === "number" && status >= 100 && status <= 599 ? status : null;
}

function resolveRequestId(
  request: Record<string, unknown> | null,
  record: Record<string, unknown>,
): string | null {
  const id = request?.id ?? record.requestId;
  return typeof id === "string" || typeof id === "number" ? String(id).slice(0, 80) : null;
}

export function parseAppLogLine(line: string): AppLogEvent | null {
  const record = parseRecord(line);
  if (!record) return null;
  const severity = resolveSeverity(record.level);
  if (!severity) return null;

  const req = asRecord(record.req);
  const res = asRecord(record.res);
  const err = asRecord(record.err);
  return {
    severity,
    timestamp: resolveTimestamp(record.time),
    message: redactLogMessage(resolveMessage(record, err)),
    method: typeof req?.method === "string" ? req.method.slice(0, 12) : null,
    route: cleanPath(req?.url ?? req?.originalUrl),
    statusCode: resolveStatusCode(res, record),
    requestId: resolveRequestId(req, record),
    errorType: typeof err?.type === "string" ? err.type.slice(0, 80) : null,
  };
}

export function inspectLoggingDocumentation(snapshot: DocumentationSnapshot): string[] {
  const issues: string[] = [];
  for (const requirement of REQUIRED_DOCUMENTATION) {
    const content = snapshot[requirement.path];
    if (content == null) {
      issues.push(`Missing ${requirement.path}`);
      continue;
    }
    for (const marker of requirement.markers) {
      if (!content.includes(marker)) issues.push(`${requirement.path} is missing “${marker}”`);
    }
  }
  return issues;
}

export function diffDocumentationSnapshots(
  previous: DocumentationSnapshot,
  current: DocumentationSnapshot,
): string[] {
  return Object.keys(current)
    .filter((path) => previous[path] !== current[path])
    .sort();
}

function formatLogEvent(event: AppLogEvent): string {
  const request = [event.method, event.route].filter(Boolean).join(" ");
  const status = event.statusCode == null ? "" : ` HTTP ${event.statusCode}`;
  const requestId = event.requestId ? ` · req ${event.requestId}` : "";
  const errorType = event.errorType ? ` (${event.errorType})` : "";
  return `**${event.severity.toUpperCase()}** ${request || "application"}${status}${errorType}${requestId}\n${event.message}`;
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 3)}...`;
}

export function buildLogsAlertPayload(input: {
  events: AppLogEvent[];
  documentationChanges: string[];
  documentationIssues: string[];
  context: LogsMonitorContext;
}): DiscordLogsEmbedPayload {
  const sections: string[] = [];
  if (input.events.length > 0) {
    sections.push(input.events.slice(0, 10).map(formatLogEvent).join("\n\n"));
    if (input.events.length > 10) sections.push(`…and ${input.events.length - 10} more log event(s)`);
  }
  if (input.documentationChanges.length > 0) {
    sections.push(`**Documentation changed:** ${input.documentationChanges.slice(0, 8).join(", ")}`);
  }
  if (input.documentationIssues.length > 0) {
    sections.push(`**Documentation coverage issue:** ${input.documentationIssues.slice(0, 8).join("; ")}`);
  }

  const hasError = input.events.some((event) => event.severity === "error" || event.severity === "fatal");
  const title = input.events.length > 0
    ? `[APP LOGS ${hasError ? "ERROR" : "WARNING"}] ${input.events.length} event(s)`
    : input.documentationIssues.length > 0
      ? "[LOGGING DOCS] Coverage check failed"
      : "[LOGGING DOCS] Documentation updated";

  return {
    username: "etch. App Logs Monitor",
    embeds: [
      {
        title,
        description: truncate(sections.join("\n\n") || "No new application log events.", 3800),
        color: hasError ? 0xdc2626 : input.documentationIssues.length > 0 ? 0xf59e0b : 0x2563eb,
        fields: [
          { name: "Environment", value: truncate(input.context.environment, 128), inline: true },
          { name: "Host", value: truncate(input.context.host, 128), inline: true },
          { name: "Sources", value: "Pino warning/error JSONL + logging docs", inline: true },
        ],
        footer: { text: "etch. app logs & documentation monitor -> #logs" },
        timestamp: input.context.nowIso,
      },
    ],
  };
}
