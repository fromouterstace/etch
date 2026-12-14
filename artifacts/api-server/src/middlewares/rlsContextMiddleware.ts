import type { NextFunction, Request, Response } from "express";
import {
  getCurrentRlsOrganizationId,
  withTenantTransaction,
  withTrustedRlsTransaction,
} from "@workspace/db";
import { getTenantOrgId } from "./tenantMiddleware";

const earlyCommitters = new WeakMap<Request, () => Promise<void>>();

export async function commitRequestRlsTransaction(req: Request): Promise<void> {
  const commit = earlyCommitters.get(req);
  if (!commit) return;
  earlyCommitters.delete(req);
  await commit();
}

export function holdRequestInTransaction(
  req: Request,
  res: Response,
  next: NextFunction,
  open: (work: () => Promise<void>) => Promise<unknown>,
): void {
  const originalEnd = res.end.bind(res);
  let releaseWork: (() => void) | undefined;
  let rollbackWork: ((error: Error) => void) | undefined;
  let transactionStarted = false;
  let endQueued = false;
  let settled = false;
  let transactionPromise: Promise<unknown> = Promise.resolve();

  earlyCommitters.set(req, async () => {
    if (settled || !transactionStarted || !releaseWork) return;
    settled = true;
    releaseWork();
    await transactionPromise;
  });

  res.end = ((...args: unknown[]) => {
    if (endQueued) return res;
    endQueued = true;
    earlyCommitters.delete(req);
    if (settled || !transactionStarted || !releaseWork || !rollbackWork) {
      originalEnd(...args as Parameters<Response["end"]>);
      return res;
    }
    settled = true;
    if (res.statusCode >= 500) {
      rollbackWork(new Error(`Request returned HTTP ${res.statusCode}; rolling back its tenant transaction.`));
    } else {
      releaseWork();
    }
    void transactionPromise.then(
      () => originalEnd(...args as Parameters<Response["end"]>),
      (error: unknown) => {
        if (res.statusCode >= 500 || res.headersSent) {
          originalEnd(...args as Parameters<Response["end"]>);
          return;
        }
        req.log?.error({ err: error }, "RLS request transaction failed before response");
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json");
        originalEnd(JSON.stringify({ error: "Tenant transaction failed." }));
      },
    );
    return res;
  }) as Response["end"];

  transactionPromise = open(
    () =>
      new Promise<void>((resolve, reject) => {
        transactionStarted = true;
        releaseWork = resolve;
        rollbackWork = reject;
        res.once("close", () => {
          if (!endQueued && !settled) {
            settled = true;
            earlyCommitters.delete(req);
            rollbackWork?.(new Error("Client disconnected before the tenant transaction completed."));
          }
        });
        try {
          next();
        } catch (error) {
          reject(error);
        }
      }),
  );
  void transactionPromise.catch((error: unknown) => {
    if (endQueued || res.headersSent) return;
    earlyCommitters.delete(req);
    req.log?.error({ err: error }, "RLS request transaction failed before response");
    res.statusCode = 500;
    res.json({ error: "Tenant transaction failed." });
  });
}

export function tenantRlsContextMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const organizationId = getTenantOrgId(req);
  if (getCurrentRlsOrganizationId() === organizationId) {
    next();
    return;
  }
  holdRequestInTransaction(req, res, next, (work) =>
    withTenantTransaction(organizationId, async () => work()),
  );
}

export function trustedRlsContextMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  holdRequestInTransaction(req, res, next, (work) =>
    withTrustedRlsTransaction(async () => work()),
  );
}
