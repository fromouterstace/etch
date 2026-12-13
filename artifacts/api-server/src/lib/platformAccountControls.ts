import { eq, sql } from "drizzle-orm";
import {
  db,
  platformAdminAccountControlsTable,
  sessionsTable,
  type PlatformAccountStatus,
} from "@workspace/db";

export async function getPlatformAccountStatus(userId: string): Promise<PlatformAccountStatus> {
  const [row] = await db
    .select({ status: platformAdminAccountControlsTable.status })
    .from(platformAdminAccountControlsTable)
    .where(eq(platformAdminAccountControlsTable.userId, userId))
    .limit(1);
  return row?.status ?? "active";
}

export async function getPlatformAccountControl(userId: string) {
  const [row] = await db
    .select()
    .from(platformAdminAccountControlsTable)
    .where(eq(platformAdminAccountControlsTable.userId, userId))
    .limit(1);
  return row ?? null;
}

export async function revokeUserSessions(userId: string): Promise<number> {
  const deleted = await db
    .delete(sessionsTable)
    .where(sql`${sessionsTable.sess}->'user'->>'id' = ${userId}`)
    .returning({ sid: sessionsTable.sid });
  return deleted.length;
}
