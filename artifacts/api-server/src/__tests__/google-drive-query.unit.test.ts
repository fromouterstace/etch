import assert from "node:assert/strict";
import test from "node:test";
import { buildDriveFolderSearchQuery, escapeDriveQueryLiteral } from "../lib/google-drive-query";

test("Drive query literals escape quotes and backslashes before query composition", () => {
  assert.equal(escapeDriveQueryLiteral("etch\\'s"), "etch\\\\\\'s");
});

test("Drive folder searches quote and escape both name and parent ID", () => {
  const query = buildDriveFolderSearchQuery("etch' tenant", "root\\id");

  assert.match(query, /name = 'etch\\' tenant'/);
  assert.match(query, /'root\\\\id' in parents/);
});
