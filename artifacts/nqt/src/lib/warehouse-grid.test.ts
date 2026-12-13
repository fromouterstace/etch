import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildZone0Rollups,
  countPhysicalBayOccupancy,
  partitionHoldInSlabs,
  type GridSlotLike,
} from "./warehouse-grid.js";

function makeSlot(
  denCode: string,
  whId: number,
  slabs: Array<{ id: number; bundleId: number; denCode?: string; activeQuoteId?: number | null }>,
): GridSlotLike {
  return {
    denCode,
    whId,
    label: denCode,
    isVirtual: true,
    slabCount: slabs.length,
    slabs: slabs.map((s) => ({ ...s, denCode: s.denCode ?? denCode })),
    orderCount: 0,
    orders: [],
  };
}

describe("Warehouse Grid — Zone 0 Roll-Ups, Bay Occupancy & 2.0.2 Draft Partition", () => {
  it("rolls up Site 1 outbound bundle Dens into 1.0.4, 1.0.5, and 1.0.6", () => {
    const slots = new Map<string, GridSlotLike>([
      ["1.0.4.126.1.THRQTEBELPOL.1", makeSlot("1.0.4.126.1.THRQTEBELPOL.1", 1, [{ id: 1, bundleId: 10 }, { id: 2, bundleId: 10 }])],
      ["1.0.5.126.1.THRQTEBELPOL.2", makeSlot("1.0.5.126.1.THRQTEBELPOL.2", 1, [{ id: 3, bundleId: 11 }])],
      ["1.0.6.126.1.THRQTEBELPOL.3", makeSlot("1.0.6.126.1.THRQTEBELPOL.3", 1, [{ id: 4, bundleId: 12 }])],
    ]);

    const rollups = buildZone0Rollups(slots, "HOU", "TCF");
    assert.equal(rollups.get("1.0.4")?.slabCount, 2);
    assert.equal(rollups.get("1.0.5")?.slabCount, 1);
    assert.equal(rollups.get("1.0.6")?.slabCount, 1);
  });

  it("rolls up Site 2 quote, invoice, and payment Dens into 2.0.4, 2.0.5, and 2.0.6", () => {
    const slots = new Map<string, GridSlotLike>([
      ["2.0.4.SBR121120261", makeSlot("2.0.4.SBR121120261", 2, [{ id: 10, bundleId: 1 }])],
      ["2.0.4.SBR121120262", makeSlot("2.0.4.SBR121120262", 2, [{ id: 11, bundleId: 1 }])],
      ["2.0.5.112112026SBR", makeSlot("2.0.5.112112026SBR", 2, [{ id: 12, bundleId: 2 }])],
      ["2.0.6", makeSlot("2.0.6", 2, [{ id: 13, bundleId: 3 }, { id: 14, bundleId: 3 }])],
    ]);

    const rollups = buildZone0Rollups(slots, "HOU", "TCF");
    assert.equal(rollups.get("2.0.4")?.slabCount, 2);
    assert.equal(rollups.get("2.0.5")?.slabCount, 1);
    assert.equal(rollups.get("2.0.6")?.slabCount, 2);
  });

  it("rolls up physical-bay reserved slabs at stages 16, 17, and 18 into 2.0.4, 2.0.5, and 2.0.6", () => {
    const slots = new Map<string, GridSlotLike>([
      [
        "2.1.3",
        {
          denCode: "2.1.3",
          whId: 2,
          label: "Bay 2.1.3",
          isVirtual: false,
          slabCount: 3,
          slabs: [
            { id: 21, bundleId: 1, denCode: "2.1.3", movementStage: 16, activeQuoteId: 101 },
            { id: 22, bundleId: 1, denCode: "2.1.3", movementStage: 17, activeQuoteId: 102 },
            { id: 23, bundleId: 1, denCode: "2.1.3", movementStage: 18, activeQuoteId: 103 },
          ],
          orderCount: 0,
          orders: [],
        },
      ],
    ]);

    const rollups = buildZone0Rollups(slots, "HOU", "TCF");
    assert.deepEqual(rollups.get("2.0.4")?.slabs.map((s) => s.id), [21]);
    assert.deepEqual(rollups.get("2.0.5")?.slabs.map((s) => s.id), [22]);
    assert.deepEqual(rollups.get("2.0.6")?.slabs.map((s) => s.id), [23]);
  });

  it("counts occupied physical bays and total slabs for any custom zone configuration", () => {
    const bayCodes = ["2.1.0", "2.1.1", "2.1.2", "2.2.0"];
    const slots = new Map<string, GridSlotLike>([
      ["2.1.0", makeSlot("2.1.0", 2, [{ id: 1, bundleId: 1 }, { id: 2, bundleId: 1 }])],
      ["2.2.0", makeSlot("2.2.0", 2, [{ id: 3, bundleId: 2 }])],
    ]);

    const stats = countPhysicalBayOccupancy(bayCodes, slots);
    assert.deepEqual(stats, { occupiedBays: 2, totalBays: 4, totalSlabs: 3 });
  });

  it("separates 2.0.2 slabs locked in an open sales draft from slabs awaiting a showroom bay", () => {
    const { awaitingBay, draftLocked } = partitionHoldInSlabs([
      { id: 1, bundleId: 1, denCode: "2.0.2", activeQuoteId: null },
      { id: 2, bundleId: 1, denCode: "2.0.2", activeQuoteId: 42 },
      { id: 3, bundleId: 2, denCode: "2.0.2", activeQuoteId: null },
    ]);

    assert.deepEqual(awaitingBay.map((s) => s.id), [1, 3]);
    assert.deepEqual(draftLocked.map((s) => s.id), [2]);
  });
});
