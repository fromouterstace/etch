export type DbAlertSeverity = "critical" | "warning" | "info";

export interface TableStatRow {
  schema: string;
  table: string;
  inserts: number;
  updates: number;
  deletes: number;
  liveTuples: number;
}

export interface TableDataDelta {
  fqName: string;
  schema: string;
  table: string;
  insertsDelta: number;
  updatesDelta: number;
  deletesDelta: number;
  liveTuples: number;
  severity: DbAlertSeverity;
}

export interface SchemaColumnRow {
  schema: string;
  table: string;
  column: string;
  dataType: string;
  isNullable: string;
}

export interface RlsPolicyRow {
  schema: string;
  table: string;
  policyName: string;
  cmd: string;
}

export interface SchemaChangeEvent {
  kind:
    | "TABLE_ADDED"
    | "TABLE_DROPPED"
    | "COLUMN_ADDED"
    | "COLUMN_DROPPED"
    | "COLUMN_ALTERED"
    | "POLICY_ADDED"
    | "POLICY_DROPPED";
  target: string;
  detail: string;
  severity: DbAlertSeverity;
}

export interface WatchdogFileEvent {
  relativePath: string;
  kind: "modified" | "deleted" | "restored";
  previousHash: string | null;
  currentHash: string | null;
  sizeBytes: number | null;
}

export interface DiscordBackendEmbedPayload {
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

export const WATCHDOG_MONITORED_FILES = [
  "scripts/src/file-monitor.ts",
  "scripts/src/file-monitor-core.ts",
] as const;

const CRITICAL_SCHEMAS = new Set(["users", "tenants"]);
const WARNING_SCHEMAS = new Set(["finance", "payments", "sales"]);

export function classifyTableSeverity(
  schema: string,
  deletesDelta: number,
): DbAlertSeverity {
  if (CRITICAL_SCHEMAS.has(schema) || deletesDelta > 0) return "critical";
  if (WARNING_SCHEMAS.has(schema)) return "warning";
  return "info";
}

function severityRank(s: DbAlertSeverity): number {
  if (s === "critical") return 3;
  if (s === "warning") return 2;
  return 1;
}

function severityColor(s: DbAlertSeverity): number {
  if (s === "critical") return 0xdc2626;
  if (s === "warning") return 0xd97706;
  return 0x2563eb;
}

export function diffTableStats(
  prev: Map<string, TableStatRow>,
  next: Map<string, TableStatRow>,
): TableDataDelta[] {
  const deltas: TableDataDelta[] = [];
  for (const [fqName, cur] of next.entries()) {
    const old = prev.get(fqName);
    if (!old) continue;
    const insertsDelta = Math.max(0, cur.inserts - old.inserts);
    const updatesDelta = Math.max(0, cur.updates - old.updates);
    const deletesDelta = Math.max(0, cur.deletes - old.deletes);
    if (insertsDelta === 0 && updatesDelta === 0 && deletesDelta === 0) continue;
    deltas.push({
      fqName,
      schema: cur.schema,
      table: cur.table,
      insertsDelta,
      updatesDelta,
      deletesDelta,
      liveTuples: cur.liveTuples,
      severity: classifyTableSeverity(cur.schema, deletesDelta),
    });
  }
  return deltas.sort((a, b) => a.fqName.localeCompare(b.fqName));
}

function collectTableSet(columns: SchemaColumnRow[]): Set<string> {
  return new Set(columns.map((c) => `${c.schema}.${c.table}`));
}

function diffTablePresence(
  prevTables: Set<string>,
  nextTables: Set<string>,
): SchemaChangeEvent[] {
  const events: SchemaChangeEvent[] = [];
  for (const table of nextTables) {
    if (!prevTables.has(table)) {
      events.push({
        kind: "TABLE_ADDED",
        target: table,
        detail: "New table detected",
        severity: "warning",
      });
    }
  }
  for (const table of prevTables) {
    if (!nextTables.has(table)) {
      events.push({
        kind: "TABLE_DROPPED",
        target: table,
        detail: "Table dropped",
        severity: "critical",
      });
    }
  }
  return events;
}

function diffColumnPresence(
  prev: SchemaColumnRow[],
  next: SchemaColumnRow[],
  prevTables: Set<string>,
  nextTables: Set<string>,
): SchemaChangeEvent[] {
  const events: SchemaChangeEvent[] = [];
  const prevCols = new Map(
    prev.map((c) => [`${c.schema}.${c.table}.${c.column}`, c]),
  );
  const nextCols = new Map(
    next.map((c) => [`${c.schema}.${c.table}.${c.column}`, c]),
  );

  for (const [key, col] of nextCols.entries()) {
    if (!prevTables.has(`${col.schema}.${col.table}`)) continue;
    const old = prevCols.get(key);
    if (!old) {
      events.push({
        kind: "COLUMN_ADDED",
        target: key,
        detail: `${col.dataType} (nullable=${col.isNullable})`,
        severity: "warning",
      });
    } else if (old.dataType !== col.dataType || old.isNullable !== col.isNullable) {
      events.push({
        kind: "COLUMN_ALTERED",
        target: key,
        detail: `${old.dataType}/${old.isNullable} -> ${col.dataType}/${col.isNullable}`,
        severity: "critical",
      });
    }
  }

  for (const [key, old] of prevCols.entries()) {
    if (nextTables.has(`${old.schema}.${old.table}`) && !nextCols.has(key)) {
      events.push({
        kind: "COLUMN_DROPPED",
        target: key,
        detail: `Dropped ${old.dataType}`,
        severity: "critical",
      });
    }
  }

  return events;
}

export function diffSchemaColumns(
  prev: SchemaColumnRow[],
  next: SchemaColumnRow[],
): SchemaChangeEvent[] {
  const prevTables = collectTableSet(prev);
  const nextTables = collectTableSet(next);
  return [
    ...diffTablePresence(prevTables, nextTables),
    ...diffColumnPresence(prev, next, prevTables, nextTables),
  ].sort((a, b) => a.target.localeCompare(b.target));
}

export function diffRlsPolicies(
  prev: RlsPolicyRow[],
  next: RlsPolicyRow[],
): SchemaChangeEvent[] {
  const events: SchemaChangeEvent[] = [];
  const prevKeys = new Set(
    prev.map((p) => `${p.schema}.${p.table}::${p.policyName}`),
  );
  const nextKeys = new Set(
    next.map((p) => `${p.schema}.${p.table}::${p.policyName}`),
  );

  for (const key of nextKeys) {
    if (!prevKeys.has(key)) {
      events.push({
        kind: "POLICY_ADDED",
        target: key,
        detail: "RLS policy added",
        severity: "critical",
      });
    }
  }
  for (const key of prevKeys) {
    if (!nextKeys.has(key)) {
      events.push({
        kind: "POLICY_DROPPED",
        target: key,
        detail: "RLS policy dropped",
        severity: "critical",
      });
    }
  }

  return events.sort((a, b) => a.target.localeCompare(b.target));
}

export interface DbAlertOptions {
  environment: string;
  host: string;
  nowIso: string;
  replitAccount?: string;
  ipv4?: string;
  ipv6?: string;
}

function buildActorFields(options: DbAlertOptions): Array<{ name: string; value: string; inline?: boolean }> {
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

export function buildDbDataAlertPayload(
  deltas: TableDataDelta[],
  options: DbAlertOptions,
): DiscordBackendEmbedPayload {
  const highest = deltas.reduce<DbAlertSeverity>(
    (acc, d) => (severityRank(d.severity) > severityRank(acc) ? d.severity : acc),
    "info",
  );
  const lines = deltas.slice(0, 15).map((d) => {
    const parts: string[] = [];
    if (d.insertsDelta > 0) parts.push(`+${d.insertsDelta} ins`);
    if (d.updatesDelta > 0) parts.push(`~${d.updatesDelta} upd`);
    if (d.deletesDelta > 0) parts.push(`-${d.deletesDelta} del`);
    return `\`${d.fqName}\`: ${parts.join(", ")} (live=${d.liveTuples})`;
  });
  if (deltas.length > 15) {
    lines.push(`...and ${deltas.length - 15} more table(s)`);
  }

  return {
    username: "etch. DB Monitor",
    embeds: [
      {
        title: `[DB ${highest.toUpperCase()}] ${deltas.length} table${deltas.length === 1 ? "" : "s"} modified`,
        description: lines.join("\n"),
        color: severityColor(highest),
        fields: [
          { name: "Environment", value: options.environment, inline: true },
          { name: "Host", value: options.host, inline: true },
          { name: "Tables", value: String(deltas.length), inline: true },
          ...buildActorFields(options),
        ],
        footer: { text: "etch. realtime database monitor -> #backend" },
        timestamp: options.nowIso,
      },
    ],
  };
}

export function buildDbSchemaAlertPayload(
  changes: SchemaChangeEvent[],
  options: DbAlertOptions,
): DiscordBackendEmbedPayload {
  const highest = changes.reduce<DbAlertSeverity>(
    (acc, c) => (severityRank(c.severity) > severityRank(acc) ? c.severity : acc),
    "warning",
  );
  const lines = changes
    .slice(0, 15)
    .map((c) => `[${c.kind}] \`${c.target}\` — ${c.detail}`);
  if (changes.length > 15) {
    lines.push(`...and ${changes.length - 15} more DDL change(s)`);
  }

  return {
    username: "etch. DB Monitor",
    embeds: [
      {
        title: `[DB SCHEMA ${highest.toUpperCase()}] ${changes.length} schema/RLS change${changes.length === 1 ? "" : "s"} detected`,
        description: lines.join("\n"),
        color: severityColor(highest),
        fields: [
          { name: "Environment", value: options.environment, inline: true },
          { name: "Host", value: options.host, inline: true },
          { name: "Changes", value: String(changes.length), inline: true },
          ...buildActorFields(options),
        ],
        footer: { text: "etch. realtime database monitor -> #backend" },
        timestamp: options.nowIso,
      },
    ],
  };
}

export function buildWatchdogAlertPayload(
  event: WatchdogFileEvent,
  options: DbAlertOptions,
): DiscordBackendEmbedPayload {
  const prevShort = event.previousHash ? event.previousHash.slice(0, 12) : "none";
  const curShort = event.currentHash ? event.currentHash.slice(0, 12) : "deleted";
  return {
    username: "etch. DB Monitor",
    embeds: [
      {
        title: `[WATCHDOG CRITICAL] File monitor script ${event.kind}`,
        description: [
          `**Protected File:** \`${event.relativePath}\``,
          `**Event:** ${event.kind.toUpperCase()}`,
          `**SHA-256:** \`${prevShort}\` -> \`${curShort}\``,
          `**Size:** ${event.sizeBytes === null ? "deleted" : `${event.sizeBytes} B`}`,
        ].join("\n"),
        color: 0xdc2626,
        fields: [
          { name: "Environment", value: options.environment, inline: true },
          { name: "Host", value: options.host, inline: true },
          { name: "Alert Channel Guard", value: "#alerts monitor", inline: true },
          ...buildActorFields(options),
        ],
        footer: { text: "etch. monitor watchdog -> #backend" },
        timestamp: options.nowIso,
      },
    ],
  };
}
