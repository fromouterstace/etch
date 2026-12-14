import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  attachDraftExitCleanup,
  createDraftExitController,
  type DraftCancelFetchOptions,
  type DraftExitTarget,
} from "./quote-draft-exit.js";

function createFakeWindow(): DraftExitTarget & { firePageHide(): void } {
  const listeners = new Set<() => void>();
  return {
    addEventListener(_type, listener) {
      listeners.add(listener);
    },
    removeEventListener(_type, listener) {
      listeners.delete(listener);
    },
    firePageHide() {
      for (const listener of listeners) listener();
    },
  };
}

describe("quote draft exit cleanup", () => {
  it("sends one keepalive cancel-draft POST on pagehide and skips duplicate unmount cancellation", () => {
    const calls: Array<{ url: string; init: DraftCancelFetchOptions }> = [];
    const win = createFakeWindow();
    const controller = createDraftExitController({
      quoteId: 42,
      buildUrl: (path) => `/base${path}`,
      getPerformedBy: () => "TC0",
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
      },
    });

    const detach = attachDraftExitCleanup(win, controller);
    win.firePageHide();
    detach();

    assert.equal(calls.length, 1, "pagehide followed by unmount must send exactly one cancel request");
    assert.equal(calls[0]?.url, "/base/api/quotes/42/cancel-draft");
    assert.deepEqual(calls[0]?.init, {
      method: "POST",
      credentials: "include",
      keepalive: true,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ performedBy: "TC0" }),
    });
  });

  it("cancels an abandoned draft when the builder unmounts without pagehide", () => {
    const calls: string[] = [];
    const win = createFakeWindow();
    const controller = createDraftExitController({
      quoteId: 77,
      buildUrl: (path) => path,
      getPerformedBy: () => "SALES_SB_DIR",
      fetchImpl: async (url) => {
        calls.push(url);
      },
    });

    const detach = attachDraftExitCleanup(win, controller);
    detach();

    assert.deepEqual(calls, ["/api/quotes/77/cancel-draft"]);
  });

  it("suppresses exit cancellation after finalize or cancel and restores it if cancel fails", () => {
    const calls: string[] = [];
    const win = createFakeWindow();
    const controller = createDraftExitController({
      quoteId: 91,
      buildUrl: (path) => path,
      getPerformedBy: () => "TC0",
      fetchImpl: async (url) => {
        calls.push(url);
      },
    });

    const detach = attachDraftExitCleanup(win, controller);
    controller.suppress();
    win.firePageHide();
    assert.equal(calls.length, 0, "suppressed draft must not cancel on pagehide");

    controller.restore();
    detach();
    assert.deepEqual(calls, ["/api/quotes/91/cancel-draft"]);
  });
});
