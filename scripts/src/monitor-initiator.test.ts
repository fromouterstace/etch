import assert from "node:assert/strict";
import { connect, createServer, type AddressInfo } from "node:net";
import { once } from "node:events";
import { it } from "node:test";
import { describeConnectionOwner, describeProcess } from "./monitor-event-log.js";

it("names the process that opened a monitored connection", async () => {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const remotePort = (server.address() as AddressInfo).port;
  const client = connect(remotePort, "127.0.0.1");
  await once(client, "connect");
  try {
    assert.match(describeConnectionOwner(client.localPort!, remotePort), new RegExp(`\\(pid ${process.pid}\\)$`));
  } finally {
    client.destroy();
    server.close();
  }
});

it("says the initiator is unknown instead of guessing", () => {
  assert.match(describeConnectionOwner(1, 1), /^unknown/);
  assert.equal(describeProcess(2 ** 30), `pid ${2 ** 30} (already exited)`);
});
