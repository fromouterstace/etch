import assert from "node:assert/strict";
import test from "node:test";
import {
  buildLogsAlertPayload,
  diffDocumentationSnapshots,
  inspectLoggingDocumentation,
  parseAppLogLine,
  redactLogMessage,
} from "./logs-monitor-core.js";

test("application warning logs retain correlation while redacting private details", () => {
  const event = parseAppLogLine(JSON.stringify({
    level: 50,
    time: 1797200000000,
    msg: "Failed for person@example.com with token=abc123",
    req: { id: "request-1", method: "POST", url: "/api/invoices/42?email=person@example.com" },
    res: { statusCode: 500 },
    err: { type: "Error" },
  }));
  assert.equal(event?.route, "/api/invoices/:id");
  assert.equal(event?.requestId, "request-1");
  assert.equal(event?.message.includes("person@example.com"), false);
});

test("the log monitor ignores routine info lines and malformed JSON", () => {
  assert.equal(parseAppLogLine('{"level":30,"msg":"request ok"}'), null);
  assert.equal(parseAppLogLine("not-json"), null);
  assert.equal(redactLogMessage(`sk-ant-${"api03-12345678901234567890"}`).includes("1234567890"), false);
});

test("logging documentation checks require the documented signal sources", () => {
  const issues = inspectLoggingDocumentation({
    "docs/observability-and-logging.md": "## Signal coverage\n",
    "README.md": "",
    "replit.md": "",
  });
  assert.ok(issues.some((issue) => issue.includes("public.platform_application_errors")));
  assert.ok(issues.some((issue) => issue.includes("README.md")));
});

test("documentation snapshots report which monitored files changed", () => {
  const changed = diffDocumentationSnapshots(
    { "README.md": "old", "replit.md": "same" },
    { "README.md": "new", "replit.md": "same" },
  );
  assert.deepEqual(changed, ["README.md"]);
});

test("Discord alerts separate documentation changes and sanitize log summaries", () => {
  const payload = buildLogsAlertPayload({
    events: [{
      severity: "error",
      timestamp: "2026-12-14T00:00:00.000Z",
      message: redactLogMessage("token=secret-value"),
      method: "POST",
      route: "/api/quotes",
      statusCode: 500,
      requestId: "r-1",
      errorType: "Error",
    }],
    documentationChanges: ["docs/observability-and-logging.md"],
    documentationIssues: [],
    context: { environment: "development", host: "test-host", nowIso: "2026-12-14T00:00:00.000Z" },
  });
  assert.match(payload.embeds[0]!.title, /APP LOGS ERROR/);
  assert.match(payload.embeds[0]!.description, /docs\/observability-and-logging\.md/);
  assert.equal(payload.embeds[0]!.description.includes("secret-value"), false);
});
