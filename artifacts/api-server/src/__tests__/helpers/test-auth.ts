import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  aiExecutionLogsTable,
  aiProviderConfigsTable,
  appSettingsTable,
  costAllocationsTable,
  db,
  emailProviderConfigsTable,
  inventoryIssuesTable,
  inventoryReceiptsTable,
  organizationFacilitiesTable,
  organizationMembershipsTable,
  organizationsTable,
  paymentProviderConfigsTable,
  platformAdminAuditEventsTable,
  sessionsTable,
  standardCostsTable,
  supplierPackingListBundlesTable,
  systemUsersTable,
  tenantFilesTable,
  tenantStorageUsageTable,
  userActivityEventsTable,
  usersTable,
  warehouseDensTable,
  type OrganizationRole,
} from "@workspace/db";
import { SESSION_COOKIE, SESSION_TTL } from "../../lib/auth.js";

export type TestSessionHandle = {
  sid: string;
  csrfToken: string;
  userId: string;
  organizationId: number;
  cookieHeader: string;
  headers: Record<string, string>;
  cleanup: () => Promise<void>;
};

type TestSessionOptions = {
  organizationId?: number;
  role?: OrganizationRole;
  systemUserId?: number | null;
  email?: string;
  skipMembership?: boolean;
};

function seatValues(role: OrganizationRole) {
  return {
    team: role === "owner" || role === "admin" ? "EXEC" : "OPS",
    role: role === "owner" ? "OWN" : role === "admin" ? "ADM" : "USR",
    canApproveDeletionKey: role === "owner" ? "owner" : undefined,
  };
}

async function createTestMembership(input: {
  organizationId: number;
  userId: string;
  email: string;
  role: OrganizationRole;
  suffix: string;
  systemUserId?: number | null;
}): Promise<{ membershipId: number; createdSeatId: number | null }> {
  let systemUserId = input.systemUserId ?? null;
  let createdSeatId: number | null = null;
  if (systemUserId == null) {
    const [seat] = await db
      .insert(systemUsersTable)
      .values({
        organizationId: input.organizationId,
        userCode: `TEST_${input.suffix.slice(0, 6).toUpperCase()}`,
        fullName: "Test Operator",
        firstName: "Test",
        lastName: "Operator",
        email: input.email,
        ...seatValues(input.role),
        initials: "TO",
        isActive: true,
      })
      .returning({ id: systemUsersTable.id });
    systemUserId = seat!.id;
    createdSeatId = seat!.id;
  }
  const [membership] = await db
    .insert(organizationMembershipsTable)
    .values({
      organizationId: input.organizationId,
      userId: input.userId,
      systemUserId,
      role: input.role,
      isActive: true,
    })
    .returning();
  return { membershipId: membership!.id, createdSeatId };
}

export async function createTestSession(options?: TestSessionOptions): Promise<TestSessionHandle> {
  const suffix = randomBytes(6).toString("hex");
  const userId = `test-user-${suffix}`;
  const sid = `test-sid-${suffix}`;
  const csrfToken = randomBytes(32).toString("base64url");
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

  let membershipId: number | undefined;
  let createdSeatId: number | null = null;
  if (!options?.skipMembership) {
    const result = await createTestMembership({
      organizationId,
      userId,
      email,
      role,
      suffix,
      systemUserId: options?.systemUserId,
    });
    membershipId = result.membershipId;
    createdSeatId = result.createdSeatId;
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
      csrfToken,
    },
    expire,
  });

  const cookieHeader = `${SESSION_COOKIE}=${sid}`;
  return {
    sid,
    userId,
    organizationId,
    cookieHeader,
    csrfToken,
    headers: { Cookie: cookieHeader, "X-CSRF-Token": csrfToken },
    cleanup: async () => {
      await db.delete(userActivityEventsTable).where(eq(userActivityEventsTable.userId, userId));
      await db.delete(platformAdminAuditEventsTable).where(eq(platformAdminAuditEventsTable.actorId, userId));
      await db.delete(sessionsTable).where(eq(sessionsTable.sid, sid));
      if (membershipId != null) {
        await db
          .delete(organizationMembershipsTable)
          .where(eq(organizationMembershipsTable.id, membershipId));
      }
      if (createdSeatId != null) {
        await db.delete(systemUsersTable).where(eq(systemUsersTable.id, createdSeatId));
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
      await db.delete(userActivityEventsTable).where(eq(userActivityEventsTable.organizationId, org!.id));
      await db.delete(aiExecutionLogsTable).where(eq(aiExecutionLogsTable.organizationId, org!.id));
      await db.delete(aiProviderConfigsTable).where(eq(aiProviderConfigsTable.organizationId, org!.id));
      await db.delete(inventoryIssuesTable).where(eq(inventoryIssuesTable.organizationId, org!.id));
      await db.delete(inventoryReceiptsTable).where(eq(inventoryReceiptsTable.organizationId, org!.id));
      await db.delete(costAllocationsTable).where(eq(costAllocationsTable.organizationId, org!.id));
      await db.delete(standardCostsTable).where(eq(standardCostsTable.organizationId, org!.id));
      await db.delete(supplierPackingListBundlesTable).where(eq(supplierPackingListBundlesTable.organizationId, org!.id));
      await db.delete(tenantFilesTable).where(eq(tenantFilesTable.organizationId, org!.id));
      await db.delete(tenantStorageUsageTable).where(eq(tenantStorageUsageTable.organizationId, org!.id));
      await db.delete(emailProviderConfigsTable).where(eq(emailProviderConfigsTable.organizationId, org!.id));
      await db.delete(paymentProviderConfigsTable).where(eq(paymentProviderConfigsTable.organizationId, org!.id));
      await db.delete(warehouseDensTable).where(eq(warehouseDensTable.organizationId, org!.id));
      await db.delete(organizationFacilitiesTable).where(eq(organizationFacilitiesTable.organizationId, org!.id));
      await db.delete(organizationMembershipsTable).where(eq(organizationMembershipsTable.organizationId, org!.id));
      await db.delete(systemUsersTable).where(eq(systemUsersTable.organizationId, org!.id));
      await db.delete(appSettingsTable).where(eq(appSettingsTable.organizationId, org!.id));
      await db.delete(organizationsTable).where(eq(organizationsTable.id, org!.id));
    },
  };
}
