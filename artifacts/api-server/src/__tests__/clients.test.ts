import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CLIENT_TAGS } from "@workspace/db";
import { normalizeClientName, normalizeClientTags } from "../routes/clients.js";

describe("Clients — canonical tags and name normalization", () => {
  it("supports all six canonical client tags in deterministic order and deduplicates input", () => {
    const normalized = normalizeClientTags([
      "Realtor",
      "home owner",
      "architect",
      "ARCHITECT",
      "designer",
      "contractor",
      "fabricator",
    ]);

    assert.deepEqual(normalized, [...CLIENT_TAGS]);
  });

  it("drops unknown tags and handles empty or missing tag lists", () => {
    assert.deepEqual(normalizeClientTags(["vip", "architect", "unknown"]), ["architect"]);
    assert.deepEqual(normalizeClientTags(undefined), []);
    assert.deepEqual(normalizeClientTags(null), []);
  });

  it("normalizes client names consistently for duplicate detection", () => {
    assert.equal(normalizeClientName("  River   Oaks Studio "), "river oaks studio");
  });
});
