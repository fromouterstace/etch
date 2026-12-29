import assert from "node:assert/strict";
import { it } from "node:test";
import { redactForLog } from "./monitor-event-log.js";

it("keeps emails and credentials out of monitor console logs", () => {
  const out = redactForLog("user stacy@example.com token=abc123 postgres://u:p@host/db");
  assert.doesNotMatch(out, /stacy@|abc123|u:p/);
  assert.match(out, /s\*\*\*@example\.com/);
});
