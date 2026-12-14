import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDiscordAlertPayload,
  buildDiscordGitAlertPayload,
  classifySeverity,
  coalesceEvents,
  diffRemoteRefs,
  parseGitHubRepoSlug,
  parseGitReflogLine,
  shouldIgnorePath,
  type FileChangeEvent,
} from "./file-monitor-core.js";

describe("file-monitor-core", () => {
  it("ignores build artifacts, git metadata, and temporary swap files", () => {
    assert.equal(shouldIgnorePath("node_modules/pkg/index.js"), true);
    assert.equal(shouldIgnorePath("artifacts/api-server/dist/index.mjs"), true);
    assert.equal(shouldIgnorePath("artifacts/nqt/src/pages/dashboard.tsx.swp"), true);
    assert.equal(shouldIgnorePath("artifacts/api-server/src/app.ts"), false);
  });

  it("classifies schema, middleware, and OpenAPI contract paths as critical", () => {
    assert.equal(classifySeverity("lib/db/src/schema/sales.ts"), "critical");
    assert.equal(classifySeverity("db/production-objects.sql"), "critical");
    assert.equal(classifySeverity("artifacts/api-server/src/middlewares/authMiddleware.ts"), "critical");
    assert.equal(classifySeverity("lib/api-spec/openapi.yaml"), "critical");
    assert.equal(classifySeverity("artifacts/api-server/src/routes/quotes.ts"), "warning");
    assert.equal(classifySeverity("artifacts/nqt/src/pages/clients.tsx"), "info");
  });

  it("coalesces burst edits to the same file and elevates embed severity", () => {
    const events: FileChangeEvent[] = [
      {
        kind: "created",
        relativePath: "lib/db/src/schema/new-table.ts",
        sizeBytes: 120,
        observedAtIso: "2026-12-14T00:00:00.000Z",
        severity: "critical",
      },
      {
        kind: "modified",
        relativePath: "lib/db/src/schema/new-table.ts",
        sizeBytes: 256,
        observedAtIso: "2026-12-14T00:00:01.000Z",
        severity: "critical",
      },
      {
        kind: "modified",
        relativePath: "artifacts/nqt/src/pages/clients.tsx",
        sizeBytes: 2048,
        observedAtIso: "2026-12-14T00:00:01.000Z",
        severity: "info",
      },
    ];
    const coalesced = coalesceEvents(events);
    assert.equal(coalesced.length, 2);
    const schemaEv = coalesced.find((e) => e.relativePath === "lib/db/src/schema/new-table.ts");
    assert.equal(schemaEv?.kind, "created");
    assert.equal(schemaEv?.sizeBytes, 256);

    const payload = buildDiscordAlertPayload(events, {
      environment: "development",
      host: "etch-dev",
      nowIso: "2026-12-14T00:00:02.000Z",
    });
    assert.equal(payload.embeds[0].color, 0xdc2626);
    assert.match(payload.embeds[0].title, /\[CRITICAL\] 2 file changes detected/);
  });

  it("parses GitHub repo slugs, local reflog pushes/pulls, and remote ref diffs", () => {
    assert.equal(
      parseGitHubRepoSlug("https://github.replit.internal/fromouterstace/etch"),
      "fromouterstace/etch",
    );
    const pullEv = parseGitReflogLine(
      "HEAD",
      "1111111aaaaaaa 2222222bbbbbbb Stacey <stacey@etch.rocks> 1797221652 -0800\tpull origin main: Fast-forward",
      "fromouterstace/etch",
    );
    assert.equal(pullEv?.kind, "pull");
    assert.equal(pullEv?.author, "Stacey");

    const remoteChanges = diffRemoteRefs(
      new Map([["main", "1111111aaaaaaa"]]),
      new Map([
        ["main", "2222222bbbbbbb"],
        ["feature/alerts", "3333333ccccccc"],
      ]),
      "fromouterstace/etch",
    );
    assert.equal(remoteChanges.length, 2);
    const pushPayload = buildDiscordGitAlertPayload(remoteChanges[0], {
      environment: "production",
      host: "etch-prod",
      nowIso: "2026-12-14T00:00:02.000Z",
    });
    assert.match(pushPayload.embeds[0].title, /\[GITHUB PUSH\] fromouterstace\/etch \(main\)/);
    assert.match(
      pushPayload.embeds[0].description,
      /https:\/\/github\.com\/fromouterstace\/etch\/compare\/1111111\.\.\.2222222/,
    );
  });
});
