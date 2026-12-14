import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDbDataAlertPayload,
  buildDbSchemaAlertPayload,
  buildWatchdogAlertPayload,
  diffRlsPolicies,
  diffSchemaColumns,
  diffTableStats,
  type TableStatRow,
} from "./db-monitor-core.js";

describe("db-monitor-core", () => {
  it("computes per-table insert/update/delete deltas and escalates critical schemas", () => {
    const prev = new Map<string, TableStatRow>([
      ["users.users", { schema: "users", table: "users", inserts: 5, updates: 2, deletes: 0, liveTuples: 5 }],
      ["inventory.slabs", { schema: "inventory", table: "slabs", inserts: 10, updates: 4, deletes: 0, liveTuples: 10 }],
    ]);
    const next = new Map<string, TableStatRow>([
      ["users.users", { schema: "users", table: "users", inserts: 6, updates: 2, deletes: 0, liveTuples: 6 }],
      ["inventory.slabs", { schema: "inventory", table: "slabs", inserts: 10, updates: 4, deletes: 0, liveTuples: 10 }],
    ]);
    const deltas = diffTableStats(prev, next);
    assert.equal(deltas.length, 1);
    assert.equal(deltas[0].fqName, "users.users");
    assert.equal(deltas[0].severity, "critical");

    const payload = buildDbDataAlertPayload(deltas, {
      environment: "production",
      host: "etch-prod",
      nowIso: "2026-12-14T00:00:00.000Z",
    });
    assert.equal(payload.embeds[0].color, 0xdc2626);
    assert.match(payload.embeds[0].description, /\+1 ins/);
  });

  it("detects schema DDL additions, alterations, drops, and RLS policy changes", () => {
    const schemaChanges = diffSchemaColumns(
      [{ schema: "sales", table: "quotes", column: "total", dataType: "integer", isNullable: "NO" }],
      [
        { schema: "sales", table: "quotes", column: "total", dataType: "numeric", isNullable: "NO" },
        { schema: "sales", table: "quotes", column: "notes", dataType: "text", isNullable: "YES" },
      ],
    );
    assert.equal(schemaChanges.length, 2);
    assert.equal(schemaChanges.some((c) => c.kind === "COLUMN_ALTERED" && c.severity === "critical"), true);
    assert.equal(schemaChanges.some((c) => c.kind === "COLUMN_ADDED" && c.severity === "warning"), true);

    const policyChanges = diffRlsPolicies(
      [{ schema: "sales", table: "quotes", policyName: "tenant_isolation", cmd: "ALL" }],
      [],
    );
    assert.equal(policyChanges.length, 1);
    assert.equal(policyChanges[0].kind, "POLICY_DROPPED");

    const payload = buildDbSchemaAlertPayload([...schemaChanges, ...policyChanges], {
      environment: "production",
      host: "etch-prod",
      nowIso: "2026-12-14T00:00:00.000Z",
    });
    assert.match(payload.embeds[0].title, /\[DB SCHEMA CRITICAL\] 3 schema\/RLS changes detected/);
  });

  it("formats critical watchdog alerts when file-monitor.ts changes", () => {
    const payload = buildWatchdogAlertPayload(
      {
        relativePath: "scripts/src/file-monitor.ts",
        kind: "modified",
        previousHash: "aaaa111122223333",
        currentHash: "bbbb444455556666",
        sizeBytes: 12345,
      },
      { environment: "production", host: "etch-prod", nowIso: "2026-12-14T00:00:00.000Z" },
    );
    assert.equal(payload.embeds[0].color, 0xdc2626);
    assert.match(payload.embeds[0].title, /\[WATCHDOG CRITICAL\]/);
    assert.match(payload.embeds[0].description, /scripts\/src\/file-monitor\.ts/);
  });
});
