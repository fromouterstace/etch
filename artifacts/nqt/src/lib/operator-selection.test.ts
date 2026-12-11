import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isSalesProfile,
  operatorStorageKey,
  resolveSavedOperatorCode,
  resolveSavedSalesProfileCode,
} from "./operator-selection.js";

describe("sales profile selection", () => {
  it("isolates signed-in accounts and never defaults an unassigned profile to Stacy", () => {
    const users = [
      { userCode: "SALES_SB_DIR" },
      { userCode: "SALES_JR_REP", team: "SALES", role: "REP" },
    ];

    assert.notEqual(operatorStorageKey("account-one"), operatorStorageKey("account-two"));
    assert.equal(resolveSavedSalesProfileCode(null, users), "");
    assert.equal(resolveSavedSalesProfileCode("SALES_JR_REP", users), "SALES_JR_REP");
  });

  it("accepts only Sales Representative, Leader, or Director profiles", () => {
    const users = [
      { userCode: "SALES_SB_DIR", team: "SALES", role: "DIR" },
      { userCode: "WH_JM_LEAD", team: "WH", role: "LEAD" },
      { userCode: "SALES_JR_REP", team: "SALES", role: "Sales Representative" },
      { userCode: "SALES_LEAD", team: "SALES", role: "Sales Leader" },
    ];

    assert.deepEqual(
      users.filter(isSalesProfile).map((user) => user.userCode),
      ["SALES_SB_DIR", "SALES_JR_REP", "SALES_LEAD"],
    );
    assert.equal(resolveSavedSalesProfileCode("WH_JM_LEAD", users), "");
    assert.equal(resolveSavedOperatorCode(null, users), "SALES_SB_DIR");
  });

  it("excludes deactivated profiles from operator and sales selections", () => {
    const users = [
      { userCode: "OPS_KD_MGR", team: "OPS", role: "MGR", isActive: true },
      { userCode: "SALES_JR_REP", team: "SALES", role: "REP", isActive: false },
    ];

    assert.equal(resolveSavedOperatorCode("SALES_JR_REP", users), "OPS_KD_MGR");
    assert.equal(resolveSavedSalesProfileCode("SALES_JR_REP", users), "");
  });
});
