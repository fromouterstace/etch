import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isSalesProfile } from "./operator-selection.js";

describe("sales profile selection", () => {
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
  });

  it("excludes deactivated profiles from sales selections", () => {
    assert.equal(isSalesProfile({ team: "SALES", role: "REP", isActive: false }), false);
  });
});
