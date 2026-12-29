import assert from "node:assert/strict";
import { it } from "node:test";
import { postToDiscordWithRetry } from "./monitor-runtime.js";

async function post(replies: Response[]) {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => replies[calls++]!;
  try {
    await postToDiscordWithRetry("https://discord.invalid/hook", { embeds: [] }, "Test alert");
    return calls;
  } finally {
    globalThis.fetch = realFetch;
  }
}

it("retries an alert that Discord rate-limited", async () => {
  const limited = Response.json({ retry_after: 0.001 }, { status: 429 });

  assert.equal(await post([limited, new Response(null, { status: 204 })]), 2);
});

it("reports an alert that Discord rejected", async () => {
  await assert.rejects(post([new Response("bad payload", { status: 400 })]), /Test alert failed \(HTTP 400\): bad payload/);
});
