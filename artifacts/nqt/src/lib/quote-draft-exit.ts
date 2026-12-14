export interface DraftExitTarget {
  addEventListener(type: "pagehide", listener: () => void): void;
  removeEventListener(type: "pagehide", listener: () => void): void;
}

export interface DraftCancelFetchOptions {
  method: "POST";
  credentials: "include";
  keepalive: true;
  headers: { "content-type": "application/json" };
  body: string;
}

export type DraftCancelFetch = (url: string, init: DraftCancelFetchOptions) => Promise<unknown>;

export interface DraftExitController {
  readonly quoteId: number;
  cancelIfAbandoned(): boolean;
  suppress(): void;
  restore(): void;
}

export function createDraftExitController(params: {
  quoteId: number;
  buildUrl: (path: string) => string;
  getPerformedBy: () => string;
  fetchImpl: DraftCancelFetch;
}): DraftExitController {
  let enabled = true;
  let sent = false;

  return {
    quoteId: params.quoteId,
    cancelIfAbandoned() {
      if (!enabled || sent) return false;
      enabled = false;
      sent = true;
      void params
        .fetchImpl(params.buildUrl(`/api/quotes/${params.quoteId}/cancel-draft`), {
          method: "POST",
          credentials: "include",
          keepalive: true,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ performedBy: params.getPerformedBy() }),
        })
        .catch(() => undefined);
      return true;
    },
    suppress() {
      enabled = false;
      sent = true;
    },
    restore() {
      enabled = true;
      sent = false;
    },
  };
}

export function attachDraftExitCleanup(
  target: DraftExitTarget,
  controller: DraftExitController,
): () => void {
  const onPageHide = () => {
    controller.cancelIfAbandoned();
  };
  target.addEventListener("pagehide", onPageHide);
  return () => {
    target.removeEventListener("pagehide", onPageHide);
    controller.cancelIfAbandoned();
  };
}
