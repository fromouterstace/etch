import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { operatorStorageKey, resolveSavedOperatorCode } from "./operator-selection.js";

describe("sales profile selection", () => {
  it("isolates signed-in accounts and never defaults an unassigned profile to Stacy", () => {
    const users = [{ userCode: "SALES_SB_DIR" }, { userCode: "SALES_JR_REP" }];

    assert.notEqual(operatorStorageKey("account-one"), operatorStorageKey("account-two"));
    assert.equal(resolveSavedOperatorCode(null, users), "");
    assert.equal(resolveSavedOperatorCode("SALES_JR_REP", users), "SALES_JR_REP");
  });
});
