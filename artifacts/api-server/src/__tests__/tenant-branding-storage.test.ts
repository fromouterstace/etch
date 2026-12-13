import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import app from "../app.js";
import { buildQuoteEmailRaw } from "../lib/gmail-sender.js";
import { isObjectPathAllowedForOrg } from "../lib/objectStorage.js";
import {
  createTestOrganization,
  createTestSession,
} from "./helpers/test-auth.js";

let server: Server;
let baseUrl = "";

before(async () => {
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe("Tenant Object Storage Prefix & Email Branding — Pure Unit Rules", () => {
  it("enforces organization_id object path prefixes and restricts legacy paths to org 1", () => {
    assert.equal(isObjectPathAllowedForOrg("/objects/orgs/2/uploads/doc.pdf", 2), true);
    assert.equal(isObjectPathAllowedForOrg("/objects/orgs/2/uploads/doc.pdf", 1), false);
    assert.equal(isObjectPathAllowedForOrg("/objects/uploads/legacy.pdf", 1), true);
    assert.equal(isObjectPathAllowedForOrg("/objects/uploads/legacy.pdf", 2), false);
  });

  it("renders tenant companyName in outbound quote email subjects and footers", () => {
    const raw = buildQuoteEmailRaw({
      companyName: "Austin Granite House",
      toEmail: "buyer@example.com",
      clientName: "Buyer",
      quoteCode: "AGH121120261",
      salesRepName: "Alex",
      salesRepInitials: "AGH",
      subtotal: 1000,
      discountTotal: 0,
      totalAmount: 1000,
      lineItems: [],
    });
    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    const subjectMatch = decoded.match(/^Subject: =\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=$/m);
    const decodedSubject = subjectMatch ? Buffer.from(subjectMatch[1], "base64").toString("utf8") : "";

    assert.equal(decodedSubject, "👋 Buyer - Austin Granite House Sales Quote AGH121120261");
    assert.equal(decoded.includes("Texas Counter Fitters"), false);
  });
});

describe("API Contract — Tenant Showroom & Organization Branding", () => {
  it("serves tenant-scoped public showroom at /api/public/showroom/:slug and returns 404 for unknown slugs", async () => {
    const [okRes, missingRes] = await Promise.all([
      fetch(`${baseUrl}/api/public/showroom/tcf`),
      fetch(`${baseUrl}/api/public/showroom/no-such-distributor`),
    ]);
    const okBody = (await okRes.json()) as { organizationSlug: string; companyName: string };

    assert.equal(okRes.status, 200);
    assert.equal(okBody.organizationSlug, "tcf");
    assert.equal(missingRes.status, 404);
  });

  it("updates organization branding independently per tenant via PATCH /api/settings/organization", async () => {
    const { org, cleanup: cleanupOrg } = await createTestOrganization("Hill Country Stone");
    const session = await createTestSession({ organizationId: org.id, role: "owner" });
    const websiteUrl = `https://hillcountrystone-${org.id}.example`;

    try {
      const patchRes = await fetch(`${baseUrl}/api/settings/organization`, {
        method: "PATCH",
        headers: { ...session.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Hill Country Stone Co",
          websiteUrl,
          logoUrl: `${websiteUrl}/logo.png`,
        }),
      });
      assert.equal(patchRes.status, 200);

      const showroomRes = await fetch(`${baseUrl}/api/public/showroom/${org.slug}`);
      const showroom = (await showroomRes.json()) as {
        companyName: string;
        companyLogoUrl: string;
        companyWebsiteUrl: string;
        totalAvailableSlabs: number;
      };
      assert.equal(showroom.companyName, "Hill Country Stone Co");
      assert.equal(showroom.companyLogoUrl, `${websiteUrl}/logo.png`);
      assert.equal(showroom.totalAvailableSlabs, 0);
    } finally {
      await session.cleanup();
      await cleanupOrg();
    }
  });
});
