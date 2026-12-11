import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildInventoryRollups, getPhysicalOrderKey } from "../lib/inventory-rollups";

describe("canonical inventory rollups", () => {
  it("counts a physical order once across its material orders and sums exact slab area", () => {
    const result = buildInventoryRollups({
      orders: [{ id: 42, denCode: "0.0.1", status: 1, supplierCode: "THR" }],
      materialOrders: [
        { id: 1, orderId: 42, containerNumber: "FCIU6384095-1", vendorInvoiceNumber: "TH-0236", denCode: "1.0.1", whId: 1, status: 1, supplierCode: "THR" },
        { id: 2, orderId: 42, containerNumber: "FCIU6384095-2", vendorInvoiceNumber: "TH-0236", denCode: "1.0.1", whId: 1, status: 1, supplierCode: "THR" },
      ],
      bundles: [{ id: 7, containerId: 1, whId: 1, status: 1, supplierCode: "THR" }],
      slabs: [
        { id: 9, whId: 1, movementStage: 8, status: 1, sqFt: 69.1, supplierCode: "THR" },
        { id: 10, whId: 1, movementStage: 8, status: 1, sqFt: 70.2, supplierCode: "THR" },
      ],
    });
    assert.equal(result.totalOrders, 1);
    assert.equal(result.totalMaterialOrders, 2);
    assert.equal(result.totalSquareFeet, 139.3);
    assert.equal(result.byWarehouse.find((row) => row.whId === 1)?.physicalOrderCount, 1);
  });

  it("uses the canonical order identifier when grouping material orders", () => {
    const key = getPhysicalOrderKey({
      orderId: 42,
      supplierInvoiceId: 9,
      containerNumber: "FCIU6384095-1",
      vendorInvoiceNumber: "TH-0236",
    });
    assert.equal(key, "order:42");
  });
});
