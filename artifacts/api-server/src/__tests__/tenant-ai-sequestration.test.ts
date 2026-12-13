import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import {
  aiExecutionLogsTable,
  aiProviderConfigsTable,
  db,
  ensureTenantRlsPolicies,
} from "@workspace/db";
import app from "../app.js";
import { hashJson, signAnalysis, verifyAnalysis } from "../routes/packing-list-ingest.js";
import { createTestOrganization, createTestSession } from "./helpers/test-auth.js";

let server: Server;
let baseUrl = "";

before(async () => {
  await ensureTenantRlsPolicies();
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

describe("Tenant AI Sequestration — BYOK Encryption & Cross-Tenant Isolation", () => {
  it("encrypts per-tenant BYOK Anthropic keys, never leaks plaintext, and isolates configs across orgs", async () => {
    const { org: orgA, cleanup: cleanupA } = await createTestOrganization("AI Seq Tenant A");
    const { org: orgB, cleanup: cleanupB } = await createTestOrganization("AI Seq Tenant B");
    const sessionA = await createTestSession({ organizationId: orgA.id, role: "owner" });
    const sessionB = await createTestSession({ organizationId: orgB.id, role: "owner" });

    try {
      const fakeKey = "tenant-anthropic-demo-key-9876543210";
      const putRes = await fetch(`${baseUrl}/api/settings/ai-provider`, {
        method: "PUT",
        headers: { ...sessionA.headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          useOwnKey: true,
          apiKey: fakeKey,
          zeroDataRetention: true,
          maxConcurrentRequests: 4,
          maxRequestsPerMinute: 30,
        }),
      });
      assert.equal(putRes.status, 200);
      const putText = await putRes.text();
      assert.ok(!putText.includes(fakeKey), "Plaintext API key must never appear in response");

      const [stored] = await db
        .select()
        .from(aiProviderConfigsTable)
        .where(eq(aiProviderConfigsTable.organizationId, orgA.id));
      assert.ok(stored?.encryptedCredentials);
      assert.ok(!stored.encryptedCredentials.includes(fakeKey), "API key must be encrypted at rest");

      const [resA, resB] = await Promise.all([
        fetch(`${baseUrl}/api/settings/ai-provider`, { headers: sessionA.headers }),
        fetch(`${baseUrl}/api/settings/ai-provider`, { headers: sessionB.headers }),
      ]);
      const bodyA = (await resA.json()) as { config: { useOwnKey: boolean; hasApiKey: boolean; zeroDataRetention: boolean } };
      const bodyB = (await resB.json()) as { config: { useOwnKey: boolean; hasApiKey: boolean; zeroDataRetention: boolean } };
      assert.equal(bodyA.config.useOwnKey, true);
      assert.equal(bodyA.config.hasApiKey, true);
      assert.equal(bodyA.config.zeroDataRetention, true);
      assert.equal(bodyB.config.useOwnKey, false);
      assert.equal(bodyB.config.hasApiKey, false);
    } finally {
      await db.delete(aiExecutionLogsTable).where(eq(aiExecutionLogsTable.organizationId, orgA.id));
      await db.delete(aiProviderConfigsTable).where(eq(aiProviderConfigsTable.organizationId, orgA.id));
      await sessionA.cleanup();
      await sessionB.cleanup();
      await cleanupA();
      await cleanupB();
    }
  });

  it("rejects packing-list HMAC analysisToken when replayed under a different organizationId", () => {
    const sampleResult = { supplierInvoiceId: 42, matchedSlabs: 10 };
    const token = signAnalysis({
      organizationId: 101,
      supplierInvoiceId: 42,
      fileSha256: "abc123",
      resultSha256: hashJson(sampleResult),
      expiresAt: Date.now() + 60_000,
    });
    assert.ok(verifyAnalysis(token, 101, 42, sampleResult), "Token must verify for its owning organization");
    assert.equal(
      verifyAnalysis(token, 202, 42, sampleResult),
      null,
      "Token must be rejected when replayed by a different organization",
    );
  });
});
