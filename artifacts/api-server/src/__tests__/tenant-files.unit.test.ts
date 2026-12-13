import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDownloadSecurityHeaders,
  buildTenantStorageKey,
  detectMimeTypeFromBytes,
  estimateMonthlyStorageCostCents,
  isInlineDisplayForbidden,
} from "../lib/tenant-files.js";

describe("Tenant Files & Storage Cost Attribution — Pure Unit Rules", () => {
  it("builds canonical single-bucket per-tenant storage keys using UUIDs", () => {
    assert.equal(
      buildTenantStorageKey(42, "123e4567-e89b-12d3-a456-426614174000"),
      "tenants/42/123e4567-e89b-12d3-a456-426614174000",
    );
  });

  it("detects real MIME types from magic bytes and blocks inline HTML/SVG scripts", () => {
    assert.equal(detectMimeTypeFromBytes(Buffer.from("%PDF-1.7\n...")), "application/pdf");
    assert.equal(detectMimeTypeFromBytes(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
    assert.equal(detectMimeTypeFromBytes(Buffer.from("<svg onload=alert(1)>")), "image/svg+xml");
    assert.equal(isInlineDisplayForbidden("image/svg+xml"), true);
    assert.equal(isInlineDisplayForbidden("text/html"), true);

    const svgHeaders = buildDownloadSecurityHeaders("image/svg+xml", 'evil"file.svg');
    assert.equal(svgHeaders["Content-Type"], "application/octet-stream");
    assert.equal(svgHeaders["X-Content-Type-Options"], "nosniff");
    assert.ok(svgHeaders["Content-Disposition"]?.startsWith("attachment;"));
  });

  it("attributes monthly storage, egress, request, and processing costs in exact cents", () => {
    const gb = 1024 ** 3;
    const cost = estimateMonthlyStorageCostCents({
      storageBytes: 10 * gb,     // 10 GB * $0.02 = $0.20 (20 cents)
      egressBytes: 5 * gb,       // 5 GB * $0.12  = $0.60 (60 cents)
      requests: 20_000,          // 2 * 0.5 cents = 1 cent
      processingUnits: 100,      // 100 * 0.1 cents = 10 cents
    });
    assert.deepEqual(cost, {
      storageCents: 20,
      egressCents: 60,
      requestCents: 1,
      processingCents: 10,
      totalCents: 91,
    });
  });
});
