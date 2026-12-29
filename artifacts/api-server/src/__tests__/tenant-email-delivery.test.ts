import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { db, emailProviderConfigsTable } from "@workspace/db";
import { deliverTenantEmail } from "../lib/gmail-sender.js";
import { encryptCredentials } from "../lib/payment-providers.js";
import { createTestOrganization } from "./helpers/test-auth.js";

const apiKey = `key_${randomBytes(8).toString("hex")}`;
const raw = Buffer.from("Subject: Quote TST121120261\r\n\r\n<p>Quote</p>").toString("base64url");

/** Sends through a tenant's provider with the provider's API replaced, so no real email leaves the machine. */
async function send(provider: "resend" | "postmark", reply: Response) {
  const { org, cleanup } = await createTestOrganization("Email Tenant");
  const realFetch = globalThis.fetch;
  const requests: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
  try {
    await db.insert(emailProviderConfigsTable).values({
      organizationId: org.id, organizationKey: org.slug, provider, fromEmail: "sales@example.test",
      encryptedCredentials: encryptCredentials({ apiKey, serverToken: apiKey }),
    });
    globalThis.fetch = async (input, init) => {
      requests.push({ url: String(input), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
      return reply;
    };
    const result = await deliverTenantEmail({ organizationId: org.id, toEmail: "client@example.test", rawBase64Url: raw });
    return { result, requests };
  } finally {
    globalThis.fetch = realFetch;
    await db.delete(emailProviderConfigsTable).where(eq(emailProviderConfigsTable.organizationId, org.id));
    await cleanup();
  }
}

describe("Tenant email delivery", () => {
  it("sends through the tenant's Resend account with the tenant's key and sender", async () => {
    const { result, requests } = await send("resend", Response.json({ id: "re_1" }));

    assert.equal(result.messageId, "re_1");
    assert.equal(requests[0]?.headers.get("authorization"), `Bearer ${apiKey}`);
    assert.deepEqual(
      [requests[0]?.url, requests[0]?.body.from, requests[0]?.body.subject],
      ["https://api.resend.com/emails", "sales@example.test", "Quote TST121120261"],
    );
  });

  it("sends through the tenant's Postmark server with the tenant's token", async () => {
    const { result, requests } = await send("postmark", Response.json({ MessageID: "pm_1" }));

    assert.equal(result.messageId, "pm_1");
    assert.equal(requests[0]?.headers.get("x-postmark-server-token"), apiKey);
    assert.equal(requests[0]?.url, "https://api.postmarkapp.com/email");
  });

  it("reports a rejected message as not sent", async () => {
    const { result } = await send("resend", new Response("invalid recipient", { status: 422 }));

    assert.equal(result.sent, false);
    assert.match(result.error ?? "", /HTTP 422/);
  });
});
