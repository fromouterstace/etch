import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Request } from "express";
import { detectSpoofingHeader } from "../middlewares/securityTelemetryMiddleware.js";

const request = (headers: Record<string, string>) => ({ headers }) as unknown as Request;

describe("Spoofed client address detection", () => {
  it("accepts a single public client address", () => {
    assert.equal(detectSpoofingHeader(request({ "x-forwarded-for": "203.0.113.5" })), null);
  });

  it("flags a loopback address claimed as the origin", () => {
    const reason = detectSpoofingHeader(request({ "x-forwarded-for": "127.0.0.1, 203.0.113.5" }));

    assert.match(reason ?? "", /private\/loopback/i);
  });

  it("flags headers that disagree about the client address", () => {
    const reason = detectSpoofingHeader(request({ "x-forwarded-for": "203.0.113.5", "x-real-ip": "198.51.100.9" }));

    assert.match(reason ?? "", /conflicting/i);
  });
});
