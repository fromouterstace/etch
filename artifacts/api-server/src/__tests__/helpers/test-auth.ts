import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  appSettingsTable,
  db,
  emailProviderConfigsTable,
  organizationFacilitiesTable,
  organizationMembershipsTable,
  organizationsTable,
  paymentProviderConfigsTable,
  sessionsTable,
  usersTable,
  type OrganizationRole,
} from "@workspace/db";
import { SESSION_COOKIE, SESSION_TTL } from "../../lib/auth.js";

export type TestSessionHandle = {
  sid: string;
  userId: string;
  organizationId: number;
  cookieHeader: string;
  headers: Record<string, string>;
  cleanup: () => Promise<void>;
};

export async function createTestSession(options?: {
  organizationId?: number;
  role?: OrganizationRole;
  systemUserId?: number | null;
  email?: string;
  skipMembership?: boolean;
}): Promise<TestSessionHandle> {
  const suffix = randomBytes(6).toString("hex");
  const userId = `test-user-${suffix}`;
  const sid = `test-sid-${suffix}`;
  const organizationId = options?.organizationId ?? 1;
  const role: OrganizationRole = options?.role ?? "owner";
  const email = options?.email ?? `${userId}@example.test`;

  await db.insert(usersTable).values({
    id: userId,
    email,
    firstName: "Test",
    lastName: "Operator",
    profileImageUrl: null,
  });

  let membership: { id: number } | undefined;
  if (!options?.skipMembership) {
    const [inserted] = await db
      .insert(organizationMembershipsTable)
      .values({
        organizationId,
        userId,
        systemUserId: options?.systemUserId ?? null,
        role,
        isActive: true,
      })
      .returning();
    membership = inserted;
  }

  const expire = new Date(Date.now() + SESSION_TTL);
  await db.insert(sessionsTable).values({
    sid,
    sess: {
      user: {
        id: userId,
        email,
        firstName: "Test",
        lastName: "Operator",
        profileImageUrl: null,
      },
      access_token: "test-access-token",
      expires_at: Math.floor(expire.getTime() / 1000),
    },
    expire,
  });

  const cookieHeader = `${SESSION_COOKIE}=${sid}`;
  return {
    sid,
    userId,
    organizationId,
    cookieHeader,
    headers: { Cookie: cookieHeader },
    cleanup: async () => {
      await db.delete(sessionsTable).where(eq(sessionsTable.sid, sid));
      if (membership) {
        await db
          .delete(organizationMembershipsTable)
          .where(eq(organizationMembershipsTable.id, membership.id));
      }
      await db.delete(usersTable).where(eq(usersTable.id, userId));
    },
  };
}

export async function createTestOrganization(name = "Test Stone Co") {
  const suffix = randomBytes(4).toString("hex");
  const slug = `test-org-${suffix}`;
  const [org] = await db
    .insert(organizationsTable)
    .values({ slug, name, status: "active" })
    .returning();

  return {
    org: org!,
    cleanup: async () => {
      await db.delete(emailProviderConfigsTable).where(eq(emailProviderConfigsTable.organizationId, org!.id));
      await db.delete(paymentProviderConfigsTable).where(eq(paymentProviderConfigsTable.organizationId, org!.id));
      await db.delete(organizationFacilitiesTable).where(eq(organizationFacilitiesTable.organizationId, org!.id));
      await db.delete(appSettingsTable).where(eq(appSettingsTable.organizationId, org!.id));
      await db.delete(organizationsTable).where(eq(organizationsTable.id, org!.id));
    },
  };
}
