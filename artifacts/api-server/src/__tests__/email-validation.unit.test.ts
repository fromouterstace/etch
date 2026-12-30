import assert from "node:assert/strict";
import test from "node:test";
import { isValidEmailAddress } from "../lib/email-validation";

test("email validation accepts a bounded address with a dotted domain", () => {
  assert.equal(isValidEmailAddress("owner@etch.rocks"), true);
});

test("email validation rejects missing separators and malformed domain labels", () => {
  assert.equal(isValidEmailAddress("owner"), false);
  assert.equal(isValidEmailAddress("owner@-etch.rocks"), false);
  assert.equal(isValidEmailAddress("owner@etch..rocks"), false);
});

test("email validation rejects oversized input before inspecting domain labels", () => {
  assert.equal(isValidEmailAddress(`${"a".repeat(255)}@etch.rocks`), false);
});
