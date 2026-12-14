import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { Router, type IRouter, type NextFunction, type Request, type Response } from "express";
import {
  db,
  organizationMembershipsTable,
  organizationsTable,
  platformAdminAccountControlsTable,
  platformAdminAccountMergesTable,
  platformAdminAuditEventsTable,
  platformAdminImpersonationSessionsTable,
  platformAdminRolesTable,
  sessionsTable,
  usersTable,
  type PlatformAccountStatus,
  type PlatformAdminRole,
} from "@workspace/db";
import { SESSION_COOKIE, SESSION_TTL, getSession, getSessionId } from "../lib/auth";
import {
  getPlatformAccountStatus,
  invalidatePlatformAccountStatusCache,
} from "../lib/platformAccountControls";
import { getPlatformAdminRole, isMasterAdminIdentity } from "../lib/superAdmin";
import { resolveTenantContextForUser } from "../middlewares/tenantMiddleware";
import { trustedRlsContextMiddleware } from "../middlewares/rlsContextMiddleware";

const router: IRouter = Router();
const SUPPORT_ROLES: PlatformAdminRole[] = ["master_admin", "support"];
const RECOVERY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

type AdminActor = NonNullable<Request["user"]>;
type AccountUser = {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
};

function routeParam(value: string | string[] | undefined) {
  return typeof value === "string" ? value : value?.[0] ?? "";
}

function getActor(req: Request, res: Response): AdminActor {
  return (res.locals.platformAdminActor as AdminActor | undefined) ?? req.platformAdminActor ?? req.user!;
}

function auditValues(
  req: Request,
  res: Response,
  input: { action: string; targetType: string; targetId?: string | null; changes?: unknown; reason?: string },
) {
  const actor = getActor(req, res);
  return {
    actorId: actor.id,
    actorEmail: actor.email ?? "unknown",
    actorRole: String(res.locals.platformAdminRole ?? req.platformAdminRole ?? "unknown"),
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId ?? null,
    reason: input.reason ?? String(res.locals.adminReason),
    changes: input.changes ?? {},
  };
}

async function requirePlatformAdmin(req: Request, res: Response, next: NextFunction) {
  try {
    const actor = req.platformAdminActor ?? req.user;
    if (!req.isAuthenticated() || !actor?.id) {
      res.status(401).json({ error: "Authentication required." });
      return;
    }
    const role = req.platformAdminRole ?? await getPlatformAdminRole(actor.id, actor.email);
    if (!role) {
      res.status(403).json({ error: "Platform-admin access required." });
      return;
    }
    res.locals.platformAdminActor = actor;
    res.locals.platformAdminRole = role;
    next();
  } catch (err) {
    next(err);
  }
}

function requireReason(req: Request, res: Response, next: NextFunction) {
  const raw = req.method === "GET" ? req.query.reason : req.body?.reason;
  const reason = typeof raw === "string" ? raw.trim() : "";
  if (reason.length < 5 || reason.length > 500) {
    res.status(400).json({ error: "A reason between 5 and 500 characters is required." });
    return;
  }
  res.locals.adminReason = reason;
  next();
}

function requireRole(roles: PlatformAdminRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!roles.includes(res.locals.platformAdminRole as PlatformAdminRole)) {
      res.status(403).json({ error: "Your platform role cannot perform this account action." });
      return;
    }
    next();
  };
}

const supportAccess = [requirePlatformAdmin, trustedRlsContextMiddleware, requireReason, requireRole(SUPPORT_ROLES)];
const masterAccess = [requirePlatformAdmin, trustedRlsContextMiddleware, requireReason, requireRole(["master_admin"])];

async function loadAccount(userId: string): Promise<AccountUser | null> {
  const [user] = await db
    .select({ id: usersTable.id, email: usersTable.email, firstName: usersTable.firstName, lastName: usersTable.lastName })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  return user ?? null;
}

async function hasPlatformRole(userId: string): Promise<boolean> {
  const [role] = await db
    .select({ userId: platformAdminRolesTable.userId })
    .from(platformAdminRolesTable)
    .where(eq(platformAdminRolesTable.userId, userId))
    .limit(1);
  return role != null;
}

function sessionsForUser(userId: string) {
  return sql`${sessionsTable.sess}->'user'->>'id' = ${userId}`;
}

async function endAccountImpersonations(
  tx: DbTransaction,
  userId: string,
  req: Request,
  res: Response,
  endedAt: Date,
  reason: string,
) {
  const ended = await tx
    .update(platformAdminImpersonationSessionsTable)
    .set({ endedAt, endedReason: reason })
    .where(and(
      or(
        eq(platformAdminImpersonationSessionsTable.actorUserId, userId),
        eq(platformAdminImpersonationSessionsTable.targetUserId, userId),
      ),
      isNull(platformAdminImpersonationSessionsTable.endedAt),
    ))
    .returning({
      id: platformAdminImpersonationSessionsTable.id,
      targetUserId: platformAdminImpersonationSessionsTable.targetUserId,
    });
  for (const session of ended) {
    await tx
      .update(sessionsTable)
      .set({ sess: sql`${sessionsTable.sess} - 'supportImpersonationId'` })
      .where(sql`${sessionsTable.sess}->>'supportImpersonationId' = ${String(session.id)}`);
    await tx.insert(platformAdminAuditEventsTable).values(auditValues(req, res, {
      action: "impersonation.end",
      targetType: "user",
      targetId: session.targetUserId,
      reason,
      changes: { impersonationSessionId: session.id, endedAutomatically: true },
    }));
  }
}

async function loadMergePreview(sourceUserId: string, targetUserId: string) {
  const [source, target] = await Promise.all([loadAccount(sourceUserId), loadAccount(targetUserId)]);
  if (!source || !target) return { ok: false as const, error: "Both source and destination accounts must exist.", status: 404 as const };
  if (source.id === target.id) return { ok: false as const, error: "An account cannot be merged into itself.", status: 400 as const };
  if (isMasterAdminIdentity(source.email) || isMasterAdminIdentity(target.email)) {
    return { ok: false as const, error: "The root master-admin account cannot be merged.", status: 409 as const };
  }
  if (await hasPlatformRole(source.id) || await hasPlatformRole(target.id)) {
    return { ok: false as const, error: "Remove platform-admin roles before merging accounts.", status: 409 as const };
  }
  const [sourceStatus, targetStatus] = await Promise.all([
    getPlatformAccountStatus(source.id),
    getPlatformAccountStatus(target.id),
  ]);
  if (sourceStatus !== "active" || targetStatus !== "active") {
    return { ok: false as const, error: "Both accounts must be active before they can be merged.", status: 409 as const };
  }

  const [sourceMemberships, targetMemberships] = await Promise.all([
    db
      .select({
        id: organizationMembershipsTable.id,
        organizationId: organizationMembershipsTable.organizationId,
        organizationName: organizationsTable.name,
        systemUserId: organizationMembershipsTable.systemUserId,
        role: organizationMembershipsTable.role,
        isActive: organizationMembershipsTable.isActive,
      })
      .from(organizationMembershipsTable)
      .innerJoin(organizationsTable, eq(organizationMembershipsTable.organizationId, organizationsTable.id))
      .where(eq(organizationMembershipsTable.userId, source.id))
      .orderBy(asc(organizationMembershipsTable.organizationId)),
    db
      .select({ organizationId: organizationMembershipsTable.organizationId })
      .from(organizationMembershipsTable)
      .where(eq(organizationMembershipsTable.userId, target.id)),
  ]);
  const targetOrganizationIds = new Set(targetMemberships.map((membership) => membership.organizationId));
  const conflicts = sourceMemberships
    .filter((membership) => targetOrganizationIds.has(membership.organizationId))
    .map(({ organizationId, organizationName }) => ({ organizationId, organizationName }));
  return {
    ok: true as const,
    source,
    target,
    sourceMemberships,
    conflicts,
    canMerge: conflicts.length === 0,
    confirmationPhrase: `MERGE ${source.id} INTO ${target.id}`,
  };
}

type ImpersonationStartContext = {
  ok: true;
  actor: AdminActor;
  sid: string;
  session: NonNullable<Awaited<ReturnType<typeof getSession>>>;
  targetUserId: string;
  targetOrganizationId: number | null;
};

function validateRequestedTarget(actorId: string, body: Request["body"]): Pick<ImpersonationStartContext, "targetUserId" | "targetOrganizationId"> | { error: string } {
  const targetUserId = typeof body?.targetUserId === "string" ? body.targetUserId.trim() : "";
  const targetOrganizationId = body?.targetOrganizationId == null ? null : Number(body.targetOrganizationId);
  if (!targetUserId || (targetOrganizationId != null && (!Number.isInteger(targetOrganizationId) || targetOrganizationId <= 0))) {
    return { error: "Provide a valid target user and optional organization ID." };
  }
  if (targetUserId === actorId) return { error: "You cannot view your own account as another user." };
  return { targetUserId, targetOrganizationId };
}

async function validateImpersonationStart(req: Request, res: Response): Promise<
  ImpersonationStartContext | { ok: false; status: number; error: string }
> {
  const actor = getActor(req, res);
  const sid = req.cookies?.[SESSION_COOKIE];
  if (!sid || req.headers.authorization) {
    return { ok: false, status: 400, error: "Read-only account viewing requires a browser session." };
  }
  if (req.supportImpersonation) {
    return { ok: false, status: 409, error: "End the current account view before starting another." };
  }
  const session = await getSession(sid);
  if (!session || session.user.id !== actor.id) {
    return { ok: false, status: 401, error: "The browser session has expired." };
  }
  const target = validateRequestedTarget(actor.id, req.body);
  if ("error" in target) return { ok: false, status: 400, error: target.error };
  return { ok: true, actor, sid, session, ...target };
}

async function validateImpersonationTarget(target: AccountUser, organizationId: number | null) {
  if (await getPlatformAccountStatus(target.id) !== "active") {
    return { status: 409, error: "Only active accounts can be opened in read-only view." };
  }
  if (organizationId != null && !(await resolveTenantContextForUser(target.id, organizationId))) {
    return { status: 404, error: "That user does not have an active seat in the selected organization." };
  }
  return null;
}

router.post("/super-admin/impersonation/start", ...supportAccess, async (req, res, next) => {
  try {
    const start = await validateImpersonationStart(req, res);
    if (!start.ok) {
      res.status(start.status).json({ error: start.error });
      return;
    }
    const target = await loadAccount(start.targetUserId);
    if (!target) {
      res.status(404).json({ error: "Target user not found." });
      return;
    }
    const targetError = await validateImpersonationTarget(target, start.targetOrganizationId);
    if (targetError) {
      res.status(targetError.status).json({ error: targetError.error });
      return;
    }
    const actor = start.actor;
    const { sid, session, targetOrganizationId } = start;
    const actorRole = res.locals.platformAdminRole as "master_admin" | "support";
    const startedAt = new Date();
    const context = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(platformAdminImpersonationSessionsTable)
        .values({
          actorUserId: actor.id,
          actorEmail: actor.email ?? "unknown",
          actorRole,
          targetUserId: target.id,
          targetOrganizationId,
          reason: String(res.locals.adminReason),
        })
        .returning();
      const nextSession = { ...session, supportImpersonationId: created!.id };
      const [savedSession] = await tx
        .update(sessionsTable)
        .set({ sess: nextSession as unknown as Record<string, unknown>, expire: new Date(Date.now() + SESSION_TTL) })
        .where(eq(sessionsTable.sid, sid))
        .returning({ sid: sessionsTable.sid });
      if (!savedSession) throw new Error("The browser session expired while starting the account view.");
      await tx.insert(platformAdminAuditEventsTable).values(auditValues(req, res, {
        action: "impersonation.start",
        targetType: "user",
        targetId: target.id,
        changes: { impersonationSessionId: created!.id, targetOrganizationId },
      }));
      return created!;
    });
    res.status(201).json({
      id: context.id,
      targetUserId: target.id,
      targetEmail: target.email,
      targetOrganizationId,
      startedAt: startedAt.toISOString(),
      readOnly: true,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/super-admin/impersonation/stop", ...supportAccess, async (req, res, next) => {
  try {
    const sid = getSessionId(req);
    const session = sid ? await getSession(sid) : null;
    const impersonationId = session?.supportImpersonationId;
    if (!sid || !session || !impersonationId) {
      res.status(409).json({ error: "There is no active account view to end." });
      return;
    }
    const reason = String(res.locals.adminReason);
    const endedAt = new Date();
    const actor = getActor(req, res);
    const [result] = await db.transaction(async (tx) => {
      const [ended] = await tx
        .update(platformAdminImpersonationSessionsTable)
        .set({ endedAt, endedReason: reason })
        .where(and(
          eq(platformAdminImpersonationSessionsTable.id, impersonationId),
          eq(platformAdminImpersonationSessionsTable.actorUserId, actor.id),
          isNull(platformAdminImpersonationSessionsTable.endedAt),
        ))
        .returning({ targetUserId: platformAdminImpersonationSessionsTable.targetUserId });
      if (!ended) return [null] as const;
      const { supportImpersonationId: _endedSession, ...restoredSession } = session;
      const [savedSession] = await tx
        .update(sessionsTable)
        .set({ sess: restoredSession as unknown as Record<string, unknown> })
        .where(eq(sessionsTable.sid, sid))
        .returning({ sid: sessionsTable.sid });
      if (!savedSession) throw new Error("The browser session expired while ending the account view.");
      await tx.insert(platformAdminAuditEventsTable).values(auditValues(req, res, {
        action: "impersonation.end",
        targetType: "user",
        targetId: ended.targetUserId,
        reason,
        changes: { impersonationSessionId: impersonationId },
      }));
      return [ended] as const;
    });
    if (!result) {
      res.status(409).json({ error: "The account view has already ended." });
      return;
    }
    res.json({ ended: true, targetUserId: result.targetUserId });
  } catch (err) {
    next(err);
  }
});

router.post("/super-admin/accounts/:userId/status", ...supportAccess, async (req, res, next) => {
  try {
    const user = await loadAccount(routeParam(req.params.userId));
    const status = req.body?.status as PlatformAccountStatus;
    if (!user) {
      res.status(404).json({ error: "Account not found." });
      return;
    }
    if (status !== "suspended" && status !== "banned") {
      res.status(400).json({ error: "Choose suspended or banned." });
      return;
    }
    if (status === "banned" && res.locals.platformAdminRole !== "master_admin") {
      res.status(403).json({ error: "Only master admins can ban accounts." });
      return;
    }
    if (isMasterAdminIdentity(user.email)) {
      res.status(409).json({ error: "The root master-admin account cannot be restricted." });
      return;
    }
    const priorStatus = await getPlatformAccountStatus(user.id);
    if (priorStatus === "deleted" || priorStatus === "merged") {
      res.status(409).json({ error: "Restore this account before changing its access status." });
      return;
    }
    const revokedSessions = await db.transaction(async (tx) => {
      await tx
        .insert(platformAdminAccountControlsTable)
        .values({ userId: user.id, status, statusReason: String(res.locals.adminReason), updatedAt: new Date() })
        .onConflictDoUpdate({
          target: platformAdminAccountControlsTable.userId,
          set: { status, statusReason: String(res.locals.adminReason), updatedAt: new Date() },
        });
      await endAccountImpersonations(tx, user.id, req, res, new Date(), String(res.locals.adminReason));
      const deletedSessions = await tx.delete(sessionsTable).where(sessionsForUser(user.id)).returning({ sid: sessionsTable.sid });
      const count = deletedSessions.length;
      await tx.insert(platformAdminAuditEventsTable).values(auditValues(req, res, {
        action: "account.status_change",
        targetType: "user",
        targetId: user.id,
        changes: { before: { status: priorStatus }, after: { status }, revokedSessions: count },
      }));
      return count;
    });
    invalidatePlatformAccountStatusCache(user.id);
    res.json({ userId: user.id, status, revokedSessions });
  } catch (err) {
    next(err);
  }
});

router.post("/super-admin/accounts/:userId/unlock", ...supportAccess, async (req, res, next) => {
  try {
    const user = await loadAccount(routeParam(req.params.userId));
    if (!user) {
      res.status(404).json({ error: "Account not found." });
      return;
    }
    const priorStatus = await getPlatformAccountStatus(user.id);
    if (priorStatus !== "suspended" && priorStatus !== "banned") {
      res.status(409).json({ error: "Only suspended or banned accounts can be unlocked." });
      return;
    }
    await db.transaction(async (tx) => {
      await tx
        .update(platformAdminAccountControlsTable)
        .set({ status: "active", statusReason: String(res.locals.adminReason), updatedAt: new Date() })
        .where(eq(platformAdminAccountControlsTable.userId, user.id));
      await tx.insert(platformAdminAuditEventsTable).values(auditValues(req, res, {
        action: "account.unlock",
        targetType: "user",
        targetId: user.id,
        changes: { before: { status: priorStatus }, after: { status: "active" } },
      }));
    });
    invalidatePlatformAccountStatusCache(user.id);
    res.json({ userId: user.id, status: "active" });
  } catch (err) {
    next(err);
  }
});

router.post("/super-admin/accounts/:userId/reauthenticate", ...supportAccess, async (req, res, next) => {
  try {
    const user = await loadAccount(routeParam(req.params.userId));
    if (!user) {
      res.status(404).json({ error: "Account not found." });
      return;
    }
    if (user.id === getActor(req, res).id) {
      res.status(409).json({ error: "You cannot revoke the browser session performing this action." });
      return;
    }
    const revokedSessions = await db.transaction(async (tx) => {
      await endAccountImpersonations(tx, user.id, req, res, new Date(), String(res.locals.adminReason));
      const deletedSessions = await tx.delete(sessionsTable).where(sessionsForUser(user.id)).returning({ sid: sessionsTable.sid });
      const count = deletedSessions.length;
      await tx.insert(platformAdminAuditEventsTable).values(auditValues(req, res, {
        action: "account.force_reauthentication",
        targetType: "user",
        targetId: user.id,
        changes: { revokedSessions: count },
      }));
      return count;
    });
    res.json({ userId: user.id, revokedSessions, requiresSignIn: true });
  } catch (err) {
    next(err);
  }
});

router.post("/super-admin/accounts/:userId/email-verification", ...supportAccess, async (req, res, next) => {
  try {
    const user = await loadAccount(routeParam(req.params.userId));
    const verified = req.body?.verified;
    if (!user) {
      res.status(404).json({ error: "Account not found." });
      return;
    }
    if (typeof verified !== "boolean") {
      res.status(400).json({ error: "verified must be true or false." });
      return;
    }
    const [previous] = await db
      .select({ verifiedAt: platformAdminAccountControlsTable.emailVerifiedOverrideAt })
      .from(platformAdminAccountControlsTable)
      .where(eq(platformAdminAccountControlsTable.userId, user.id))
      .limit(1);
    const verifiedAt = verified ? new Date() : null;
    await db.transaction(async (tx) => {
      await tx
        .insert(platformAdminAccountControlsTable)
        .values({
          userId: user.id,
          emailVerifiedOverrideAt: verifiedAt,
          emailVerifiedOverrideBy: verified ? getActor(req, res).email ?? getActor(req, res).id : null,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: platformAdminAccountControlsTable.userId,
          set: {
            emailVerifiedOverrideAt: verifiedAt,
            emailVerifiedOverrideBy: verified ? getActor(req, res).email ?? getActor(req, res).id : null,
            updatedAt: new Date(),
          },
        });
      await tx.insert(platformAdminAuditEventsTable).values(auditValues(req, res, {
        action: verified ? "account.email_verified_override" : "account.email_verified_override_removed",
        targetType: "user",
        targetId: user.id,
        changes: {
          before: { verified: previous?.verifiedAt != null },
          after: { verified, providerClaimChanged: false },
        },
      }));
    });
    res.json({ userId: user.id, emailVerifiedByAdmin: verified, providerClaimChanged: false });
  } catch (err) {
    next(err);
  }
});

router.post("/super-admin/accounts/:userId/delete", ...masterAccess, async (req, res, next) => {
  try {
    const user = await loadAccount(routeParam(req.params.userId));
    if (!user) {
      res.status(404).json({ error: "Account not found." });
      return;
    }
    if (isMasterAdminIdentity(user.email) || await hasPlatformRole(user.id)) {
      res.status(409).json({ error: "Remove platform-admin access before deleting this account." });
      return;
    }
    const confirmation = typeof req.body?.confirmEmail === "string" ? req.body.confirmEmail.trim() : "";
    if (confirmation !== (user.email ?? user.id)) {
      res.status(400).json({ error: "Confirmation must exactly match the account email or ID." });
      return;
    }
    const status = await getPlatformAccountStatus(user.id);
    if (status === "deleted" || status === "merged") {
      res.status(409).json({ error: "This account is already in a recovery state." });
      return;
    }
    const now = new Date();
    const recoverUntil = new Date(now.getTime() + RECOVERY_WINDOW_MS);
    const revokedSessions = await db.transaction(async (tx) => {
      await tx
        .insert(platformAdminAccountControlsTable)
        .values({
          userId: user.id,
          status: "deleted",
          statusReason: String(res.locals.adminReason),
          deletedAt: now,
          recoverUntil,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: platformAdminAccountControlsTable.userId,
          set: {
            status: "deleted",
            statusReason: String(res.locals.adminReason),
            deletedAt: now,
            recoverUntil,
            mergedIntoUserId: null,
            updatedAt: now,
          },
        });
      await endAccountImpersonations(tx, user.id, req, res, now, String(res.locals.adminReason));
      const deletedSessions = await tx.delete(sessionsTable).where(sessionsForUser(user.id)).returning({ sid: sessionsTable.sid });
      const count = deletedSessions.length;
      await tx.insert(platformAdminAuditEventsTable).values(auditValues(req, res, {
        action: "account.soft_delete",
        targetType: "user",
        targetId: user.id,
        changes: { before: { status }, after: { status: "deleted", recoverUntil: recoverUntil.toISOString() }, revokedSessions: count },
      }));
      return count;
    });
    invalidatePlatformAccountStatusCache(user.id);
    res.json({ userId: user.id, status: "deleted", recoverUntil: recoverUntil.toISOString(), revokedSessions });
  } catch (err) {
    next(err);
  }
});

router.post("/super-admin/accounts/:userId/restore", ...masterAccess, async (req, res, next) => {
  try {
    const source = await loadAccount(routeParam(req.params.userId));
    if (!source) {
      res.status(404).json({ error: "Account not found." });
      return;
    }
    const [control] = await db
      .select()
      .from(platformAdminAccountControlsTable)
      .where(eq(platformAdminAccountControlsTable.userId, source.id))
      .limit(1);
    if (!control || (control.status !== "deleted" && control.status !== "merged") || !control.recoverUntil || control.recoverUntil < new Date()) {
      res.status(409).json({ error: "This account is outside its 30-day recovery window or is not deleted." });
      return;
    }
    if (control.status === "merged") {
      const [merge] = await db
        .select()
        .from(platformAdminAccountMergesTable)
        .where(and(
          eq(platformAdminAccountMergesTable.sourceUserId, source.id),
          isNull(platformAdminAccountMergesTable.restoredAt),
        ))
        .orderBy(asc(platformAdminAccountMergesTable.mergedAt))
        .limit(1);
      if (!merge) {
        res.status(409).json({ error: "The original account merge record is unavailable." });
        return;
      }
      const target = await loadAccount(merge.targetUserId);
      if (!target || await getPlatformAccountStatus(target.id) !== "active") {
        res.status(409).json({ error: "The destination account must be active to restore this merge." });
        return;
      }
      const membershipIds = merge.membershipSnapshot.map((membership) => membership.id);
      const currentMemberships = membershipIds.length
        ? await db.select().from(organizationMembershipsTable).where(inArray(organizationMembershipsTable.id, membershipIds))
        : [];
      const unchanged = currentMemberships.length === merge.membershipSnapshot.length &&
        merge.membershipSnapshot.every((snapshot) => {
          const current = currentMemberships.find((membership) => membership.id === snapshot.id);
          return current?.userId === target.id &&
            current.organizationId === snapshot.organizationId &&
            current.systemUserId === snapshot.systemUserId &&
            current.role === snapshot.role &&
            current.isActive === snapshot.isActive;
        });
      if (!unchanged) {
        res.status(409).json({ error: "Merged memberships changed after the merge; manual review is required before recovery." });
        return;
      }
      await db.transaction(async (tx) => {
        if (membershipIds.length) {
          await tx
            .update(organizationMembershipsTable)
            .set({ userId: source.id, updatedAt: new Date() })
            .where(and(
              inArray(organizationMembershipsTable.id, membershipIds),
              eq(organizationMembershipsTable.userId, target.id),
            ));
        }
        await tx
          .update(platformAdminAccountControlsTable)
          .set({
            status: "active",
            statusReason: String(res.locals.adminReason),
            deletedAt: null,
            recoverUntil: null,
            mergedIntoUserId: null,
            updatedAt: new Date(),
          })
          .where(eq(platformAdminAccountControlsTable.userId, source.id));
        await tx
          .update(platformAdminAccountMergesTable)
          .set({ restoredAt: new Date() })
          .where(eq(platformAdminAccountMergesTable.id, merge.id));
        await tx.insert(platformAdminAuditEventsTable).values(auditValues(req, res, {
          action: "account.merge_restore",
          targetType: "user",
          targetId: source.id,
          changes: { targetUserId: target.id, restoredMembershipCount: membershipIds.length },
        }));
      });
      invalidatePlatformAccountStatusCache(source.id);
      res.json({ userId: source.id, status: "active", restoredMembershipCount: membershipIds.length });
      return;
    }

    await db.transaction(async (tx) => {
      await tx
        .update(platformAdminAccountControlsTable)
        .set({
          status: "active",
          statusReason: String(res.locals.adminReason),
          deletedAt: null,
          recoverUntil: null,
          mergedIntoUserId: null,
          updatedAt: new Date(),
        })
        .where(eq(platformAdminAccountControlsTable.userId, source.id));
      await tx.insert(platformAdminAuditEventsTable).values(auditValues(req, res, {
        action: "account.restore",
        targetType: "user",
        targetId: source.id,
        changes: { before: { status: "deleted" }, after: { status: "active" } },
      }));
    });
    invalidatePlatformAccountStatusCache(source.id);
    res.json({ userId: source.id, status: "active" });
  } catch (err) {
    next(err);
  }
});

router.post("/super-admin/accounts/:userId/purge", ...masterAccess, async (req, res, next) => {
  try {
    const user = await loadAccount(routeParam(req.params.userId));
    if (!user) {
      res.status(404).json({ error: "Account not found." });
      return;
    }
    if (isMasterAdminIdentity(user.email) || await hasPlatformRole(user.id)) {
      res.status(409).json({ error: "Remove platform-admin access before purging this account." });
      return;
    }
    const [control] = await db
      .select()
      .from(platformAdminAccountControlsTable)
      .where(eq(platformAdminAccountControlsTable.userId, user.id))
      .limit(1);
    if (!control || (control.status !== "deleted" && control.status !== "merged") || !control.recoverUntil || control.recoverUntil > new Date()) {
      res.status(409).json({ error: "Permanent cleanup is available only after the recovery window expires." });
      return;
    }
    const confirmation = typeof req.body?.confirmEmail === "string" ? req.body.confirmEmail.trim() : "";
    if (confirmation !== (user.email ?? user.id)) {
      res.status(400).json({ error: "Confirmation must exactly match the account email or ID." });
      return;
    }
    await db.transaction(async (tx) => {
      await tx.delete(sessionsTable).where(sessionsForUser(user.id));
      await tx.insert(platformAdminAuditEventsTable).values(auditValues(req, res, {
        action: "account.permanent_purge",
        targetType: "user",
        targetId: user.id,
        changes: { accountDeleted: true, recoveryWindowExpired: true },
      }));
      await tx.delete(usersTable).where(eq(usersTable.id, user.id));
    });
    res.json({ userId: user.id, purged: true });
  } catch (err) {
    next(err);
  }
});

router.post("/super-admin/accounts/:userId/merge-preview", ...masterAccess, async (req, res, next) => {
  try {
    const sourceUserId = routeParam(req.params.userId);
    const targetUserId = typeof req.body?.targetUserId === "string" ? req.body.targetUserId.trim() : "";
    if (!targetUserId) {
      res.status(400).json({ error: "Provide targetUserId." });
      return;
    }
    const preview = await loadMergePreview(sourceUserId, targetUserId);
    if (!preview.ok) {
      res.status(preview.status).json({ error: preview.error });
      return;
    }
    await db.insert(platformAdminAuditEventsTable).values(auditValues(req, res, {
      action: "account.merge_preview",
      targetType: "user",
      targetId: sourceUserId,
      changes: { targetUserId, membershipCount: preview.sourceMemberships.length, conflictCount: preview.conflicts.length },
    }));
    res.json({
      source: preview.source,
      target: preview.target,
      memberships: preview.sourceMemberships,
      conflicts: preview.conflicts,
      canMerge: preview.canMerge,
      confirmationPhrase: preview.confirmationPhrase,
      recoveryDays: 30,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/super-admin/accounts/:userId/merge", ...masterAccess, async (req, res, next) => {
  try {
    const sourceUserId = routeParam(req.params.userId);
    const targetUserId = typeof req.body?.targetUserId === "string" ? req.body.targetUserId.trim() : "";
    if (!targetUserId) {
      res.status(400).json({ error: "Provide targetUserId." });
      return;
    }
    const preview = await loadMergePreview(sourceUserId, targetUserId);
    if (!preview.ok) {
      res.status(preview.status).json({ error: preview.error });
      return;
    }
    if (!preview.canMerge) {
      res.status(409).json({ error: "These accounts share organizations. Resolve those memberships before merging." });
      return;
    }
    if (req.body?.confirmationPhrase !== preview.confirmationPhrase) {
      res.status(400).json({ error: `Confirmation must exactly match: ${preview.confirmationPhrase}` });
      return;
    }
    const now = new Date();
    const recoverUntil = new Date(now.getTime() + RECOVERY_WINDOW_MS);
    const merged = await db.transaction(async (tx) => {
      const currentSourceMemberships = await tx
        .select({
          id: organizationMembershipsTable.id,
          organizationId: organizationMembershipsTable.organizationId,
          systemUserId: organizationMembershipsTable.systemUserId,
          role: organizationMembershipsTable.role,
          isActive: organizationMembershipsTable.isActive,
        })
        .from(organizationMembershipsTable)
        .where(eq(organizationMembershipsTable.userId, sourceUserId))
        .orderBy(asc(organizationMembershipsTable.organizationId));
      const currentTargetMemberships = await tx
        .select({ organizationId: organizationMembershipsTable.organizationId })
        .from(organizationMembershipsTable)
        .where(eq(organizationMembershipsTable.userId, targetUserId));
      const targetOrganizations = new Set(currentTargetMemberships.map((row) => row.organizationId));
      if (currentSourceMemberships.some((row) => targetOrganizations.has(row.organizationId))) {
        return false;
      }
      await tx
        .update(organizationMembershipsTable)
        .set({ userId: targetUserId, updatedAt: now })
        .where(eq(organizationMembershipsTable.userId, sourceUserId));
      await tx.insert(platformAdminAccountMergesTable).values({
        sourceUserId,
        sourceEmail: preview.source.email ?? sourceUserId,
        targetUserId,
        targetEmail: preview.target.email ?? targetUserId,
        performedBy: getActor(req, res).email ?? getActor(req, res).id,
        reason: String(res.locals.adminReason),
        membershipSnapshot: currentSourceMemberships,
        mergedAt: now,
        recoverUntil,
      });
      await tx
        .insert(platformAdminAccountControlsTable)
        .values({
          userId: sourceUserId,
          status: "merged",
          statusReason: String(res.locals.adminReason),
          deletedAt: now,
          recoverUntil,
          mergedIntoUserId: targetUserId,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: platformAdminAccountControlsTable.userId,
          set: {
            status: "merged",
            statusReason: String(res.locals.adminReason),
            deletedAt: now,
            recoverUntil,
            mergedIntoUserId: targetUserId,
            updatedAt: now,
          },
        });
      await endAccountImpersonations(tx, sourceUserId, req, res, now, String(res.locals.adminReason));
      const revokedSessions = (await tx.delete(sessionsTable).where(sessionsForUser(sourceUserId)).returning({ sid: sessionsTable.sid })).length;
      await tx.insert(platformAdminAuditEventsTable).values(auditValues(req, res, {
        action: "account.merge",
        targetType: "user",
        targetId: sourceUserId,
        changes: {
          targetUserId,
          movedMembershipCount: currentSourceMemberships.length,
          recoverUntil: recoverUntil.toISOString(),
          revokedSessions,
        },
      }));
      return true;
    });
    if (!merged) {
      res.status(409).json({ error: "Account memberships changed after preview. Refresh the preview before merging." });
      return;
    }
    invalidatePlatformAccountStatusCache(sourceUserId);
    res.json({ sourceUserId, targetUserId, status: "merged", recoverUntil: recoverUntil.toISOString() });
  } catch (err) {
    next(err);
  }
});

export default router;
