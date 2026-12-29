import { eq } from "drizzle-orm";
import {
  db,
  platformAdminAccountControlsTable,
  type PlatformAccountStatus,
} from "@workspace/db";

const ACCOUNT_STATUS_CACHE_TTL_MS = 30_000;
const ACCOUNT_STATUS_CACHE_MAX = 5_000;
const accountStatusCache = new Map<
  string,
  { status: PlatformAccountStatus; expiresAt: number }
>();

export function invalidatePlatformAccountStatusCache(userId?: string): void {
  if (userId === undefined) {
    accountStatusCache.clear();
    return;
  }
  accountStatusCache.delete(userId);
}

export async function getPlatformAccountStatus(userId: string): Promise<PlatformAccountStatus> {
  const now = Date.now();
  const cached = accountStatusCache.get(userId);
  if (cached && cached.expiresAt > now) {
    return cached.status;
  }

  const [row] = await db
    .select({ status: platformAdminAccountControlsTable.status })
    .from(platformAdminAccountControlsTable)
    .where(eq(platformAdminAccountControlsTable.userId, userId))
    .limit(1);
  const status: PlatformAccountStatus = row?.status ?? "active";

  if (accountStatusCache.size >= ACCOUNT_STATUS_CACHE_MAX) {
    accountStatusCache.clear();
  }
  accountStatusCache.set(userId, { status, expiresAt: now + ACCOUNT_STATUS_CACHE_TTL_MS });
  return status;
}
