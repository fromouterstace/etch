import type { AuthUser } from '@workspace/api-zod';
import { type NextFunction, type Request, type Response } from 'express';
import * as oidc from 'openid-client';
import { and, eq, isNull } from 'drizzle-orm';
import {
  db,
  platformAdminAuditEventsTable,
  platformAdminImpersonationSessionsTable,
  usersTable,
} from '@workspace/db';

import {
  clearSession,
  getOidcConfig,
  getSession,
  getSessionId,
  SESSION_COOKIE,
  updateSession,
  type SessionData,
} from '../lib/auth';
import { randomBytes } from 'node:crypto';
import { getPlatformAdminRole } from '../lib/superAdmin';
import { getPlatformAccountStatus } from '../lib/platformAccountControls';

export type SupportImpersonationContext = {
  id: number;
  actorUserId: string;
  actorEmail: string;
  actorRole: 'master_admin' | 'support';
  targetUserId: string;
  targetEmail: string | null;
  targetOrganizationId: number | null;
  startedAt: string;
  reason: string;
};

declare global {
  namespace Express {
    interface User extends AuthUser {}

    interface Request {
      isAuthenticated(): this is AuthedRequest;

      user?: User | undefined;
      platformAdminActor?: User | undefined;
      platformAdminRole?: 'master_admin' | 'support' | 'read_only' | null;
      supportImpersonation?: SupportImpersonationContext;
    }

    export interface AuthedRequest {
      user: User;
    }
  }
}

async function refreshIfExpired(
  sid: string,
  session: SessionData,
): Promise<SessionData | null> {
  const now = Math.floor(Date.now() / 1000);
  if (!session.expires_at || now <= session.expires_at) return session;

  if (!session.refresh_token) return null;

  try {
    const config = await getOidcConfig();
    const tokens = await oidc.refreshTokenGrant(config, session.refresh_token);
    session.access_token = tokens.access_token;
    session.refresh_token = tokens.refresh_token ?? session.refresh_token;
    session.expires_at = tokens.expiresIn()
      ? now + tokens.expiresIn()!
      : session.expires_at;
    await updateSession(sid, session);
    return session;
  } catch {
    return null;
  }
}

async function endInvalidImpersonation(input: {
  id: number;
  actor: AuthUser;
  actorRole: string;
  targetUserId: string;
  reason: string;
}) {
  const endedAt = new Date();
  await db.transaction(async (tx) => {
    const [ended] = await tx
      .update(platformAdminImpersonationSessionsTable)
      .set({ endedAt, endedReason: input.reason })
      .where(and(
        eq(platformAdminImpersonationSessionsTable.id, input.id),
        isNull(platformAdminImpersonationSessionsTable.endedAt),
      ))
      .returning({ id: platformAdminImpersonationSessionsTable.id });
    if (!ended) return;
    await tx.insert(platformAdminAuditEventsTable).values({
      actorId: input.actor.id,
      actorEmail: input.actor.email ?? 'unknown',
      actorRole: input.actorRole,
      action: 'impersonation.end',
      targetType: 'user',
      targetId: input.targetUserId,
      reason: input.reason,
      changes: { impersonationSessionId: input.id, endedAutomatically: true },
    });
  });
}

async function applySupportImpersonation(req: Request, sid: string, session: SessionData) {
  const impersonationId = session.supportImpersonationId;
  if (!impersonationId) return;

  const [impersonation] = await db
    .select()
    .from(platformAdminImpersonationSessionsTable)
    .where(eq(platformAdminImpersonationSessionsTable.id, impersonationId))
    .limit(1);
  if (!impersonation || impersonation.endedAt || impersonation.actorUserId !== session.user.id) {
    delete session.supportImpersonationId;
    await updateSession(sid, session);
    return;
  }

  const actorRole = await getPlatformAdminRole(session.user.id, session.user.email);
  const [target] = await db
    .select({
      id: usersTable.id,
      email: usersTable.email,
      firstName: usersTable.firstName,
      lastName: usersTable.lastName,
      profileImageUrl: usersTable.profileImageUrl,
    })
    .from(usersTable)
    .where(eq(usersTable.id, impersonation.targetUserId))
    .limit(1);
  const targetStatus = target ? await getPlatformAccountStatus(target.id) : "deleted";
  if (!target || targetStatus !== "active" || (actorRole !== "master_admin" && actorRole !== "support")) {
    const reason = !target || targetStatus !== "active"
      ? `Impersonation ended because the target account is ${targetStatus}.`
      : "Impersonation ended because the actor no longer has support access.";
    await endInvalidImpersonation({
      id: impersonation.id,
      actor: session.user,
      actorRole: actorRole ?? impersonation.actorRole,
      targetUserId: impersonation.targetUserId,
      reason,
    });
    delete session.supportImpersonationId;
    await updateSession(sid, session);
    return;
  }

  req.platformAdminActor = session.user;
  req.platformAdminRole = actorRole;
  req.supportImpersonation = {
    id: impersonation.id,
    actorUserId: impersonation.actorUserId,
    actorEmail: impersonation.actorEmail,
    actorRole,
    targetUserId: target.id,
    targetEmail: target.email,
    targetOrganizationId: impersonation.targetOrganizationId,
    startedAt: impersonation.startedAt.toISOString(),
    reason: impersonation.reason,
  };
  req.user = {
    id: target.id,
    email: target.email,
    firstName: target.firstName,
    lastName: target.lastName,
    profileImageUrl: target.profileImageUrl,
  };
}

export async function authMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  req.isAuthenticated = function (this: Request) {
    return this.user != null;
  } as Request['isAuthenticated'];

  const sid = getSessionId(req);
  if (!sid) {
    next();
    return;
  }

  const session = await getSession(sid);
  if (!session?.user?.id) {
    await clearSession(res, sid);
    next();
    return;
  }

  const refreshed = await refreshIfExpired(sid, session);
  if (!refreshed) {
    await clearSession(res, sid);
    next();
    return;
  }

  const actorStatus = await getPlatformAccountStatus(refreshed.user.id);
  if (actorStatus !== 'active') {
    await clearSession(res, sid);
    next();
    return;
  }

  req.user = refreshed.user;
  const isCookieSession = !req.headers.authorization?.startsWith('Bearer ') &&
    req.cookies?.[SESSION_COOKIE] === sid;
  if (isCookieSession) {
    if (!refreshed.csrfToken) {
      refreshed.csrfToken = randomBytes(32).toString('base64url');
      await updateSession(sid, refreshed);
    }
    res.setHeader('X-CSRF-Token', refreshed.csrfToken);
    (res.locals as { csrfToken?: string }).csrfToken = refreshed.csrfToken;
  }
  await applySupportImpersonation(req, sid, refreshed);
  next();
}

export function supportImpersonationReadOnlyGuard(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (!req.supportImpersonation) {
    next();
    return;
  }
  const path = req.originalUrl.split('?', 1)[0];
  if (path.startsWith('/api/super-admin/') && path !== '/api/super-admin/impersonation/stop') {
    res.status(403).json({ error: 'Platform-admin routes are unavailable while viewing an account.' });
    return;
  }
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) ||
      (req.method === 'POST' && path === '/api/super-admin/impersonation/stop')) {
    next();
    return;
  }
  res.status(403).json({ error: 'Writes are disabled while viewing an account.' });
}
