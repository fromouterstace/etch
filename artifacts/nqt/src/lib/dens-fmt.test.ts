import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FACILITIES, denCountFor } from "./dens.js";
import { errMsg, phaseOf, usd } from "./fmt.js";

describe("Frontend Warehouse Dens & Formatters", () => {
  it("defines canonical Den counts per facility and keeps every Den prefixed by its whId", () => {
    assert.deepEqual(
      [denCountFor(0), denCountFor(1), denCountFor(2), denCountFor(3)],
      [7, 103, 103, 2],
    );
    for (const facility of FACILITIES) {
      for (const zone of facility.zones) {
        for (const code of zone.codes) {
          assert.equal(
            Number(code.split(".")[0]),
            facility.id,
            `Den ${code} must start with facility id ${facility.id}`,
          );
        }
      }
    }
  });

  it("formats USD values, resolves phase fallbacks, and extracts API error messages", () => {
    assert.equal(usd(10547.57), "$10,547.57");
    assert.equal(usd(null), "—");
    assert.equal(phaseOf(99).id, 0);
    assert.equal(errMsg({ data: { error: "Conflict" } }), "Conflict");
  });
});
