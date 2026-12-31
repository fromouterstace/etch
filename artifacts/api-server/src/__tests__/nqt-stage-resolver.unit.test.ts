import assert from "node:assert/strict";
import test from "node:test";
import { resolveDenForStage } from "../lib/nqt-standards";

test("canonical stage resolver preserves the Site 2 payment Den", () => {
  assert.equal(resolveDenForStage(18).denCode, "2.0.6");
});

test("inherited object method names cannot be called as stage resolvers", () => {
  const result = resolveDenForStage("constructor" as unknown as number);

  assert.equal(result.denCode, "0.0.0");
});
