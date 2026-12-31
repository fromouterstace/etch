import {
  ExchangeMobileAuthorizationCodeBody,
  ExchangeMobileAuthorizationCodeResponse,
  GetCurrentAuthUserResponse,
  LogoutMobileSessionResponse,
} from '@workspace/api-zod';
import {
  db,
  platformAdminAccountControlsTable,
  platformAdminAuditEventsTable,
  platformAdminImpersonationSessionsTable,
  usersTable,
} from '@workspace/db';
import { and, eq, isNull } from 'drizzle-orm';
import { Router, type IRouter, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import * as oidc from 'openid-client';

import {
  clearSession,
  createSession,
  deleteSession,
  getOidcConfig,
  getSessionId,
  getSession,
  ISSUER_URL,
  SESSION_COOKIE,
  SESSION_TTL,
  type SessionData,
} from '../lib/auth';
import {
  ACTIVE_ORG_COOKIE,
  getPreferredOrgIdFromRequest,
  resolveUserAuthTenantState,
} from '../middlewares/tenantMiddleware';
import {
  getPlatformAdminRole,
  isMasterAdminIdentity,
  SUPER_ADMIN_EMAIL,
} from '../lib/superAdmin';
import { getPlatformAccountStatus } from '../lib/platformAccountControls';
import {
  buildSocialAuthorizeUrl,
  createPkcePair,
  exchangeSocialCodeForProfile,
  getConfiguredSocialProviders,
  getSocialProviderConfig,
  upsertSocialUser,
  type SocialProvider,
} from '../lib/socialOAuth';
import {
  redirectToInternalPath,
  redirectToOAuthProvider,
  resolveTrustedAppOrigin,
  safeInternalPath,
} from '../lib/safe-redirect';

const OIDC_COOKIE_TTL = 10 * 60 * 1000;
const authRateLimitMiddleware = rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
});

const router: IRouter = Router();

function getOrigin(req: Request): string | null {
  return resolveTrustedAppOrigin({
    forwardedHost: req.headers['x-forwarded-host'],
    forwardedProto: req.headers['x-forwarded-proto'],
    host: req.get('host'),
    protocol: req.protocol,
    secure: req.secure,
  });
}

function setSessionCookie(res: Response, sid: string) {
  res.cookie(SESSION_COOKIE, sid, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL,
  });
}

async function createBrowserSession(req: Request, data: SessionData): Promise<string> {
  return createSession(data, req.cookies?.[SESSION_COOKIE]);
}

function setOidcCookie(res: Response, name: string, value: string) {
  res.cookie(name, value, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: OIDC_COOKIE_TTL,
  });
}

function getSafeReturnTo(value: unknown): string {
  return safeInternalPath(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getErrorStatus(
  value: Record<string, unknown>,
): number | string | undefined {
  if (typeof value.status === 'number' || typeof value.status === 'string') {
    return value.status;
  }
  if (
    typeof value.statusCode === 'number' ||
    typeof value.statusCode === 'string'
  ) {
    return value.statusCode;
  }
  return undefined;
}

function getSafeErrorMetadata(error: unknown) {
  if (!isRecord(error)) {
    return { errorName: typeof error };
  }

  const errorStatus = getErrorStatus(error);
  const causeStatus = isRecord(error.cause)
    ? getErrorStatus(error.cause)
    : undefined;

  return {
    errorName: error instanceof Error ? error.name : 'Error',
    errorStatus: errorStatus ?? causeStatus,
  };
}

async function upsertUser(claims: Record<string, unknown>) {
  const email = (claims.email as string) || null;
  const grantSuperAdmin =
    email != null && email.trim().toLowerCase() === SUPER_ADMIN_EMAIL;
  const userData = {
    id: claims.sub as string,
    email,
    firstName: (claims.first_name as string) || null,
    lastName: (claims.last_name as string) || null,
    profileImageUrl: (claims.profile_image_url || claims.picture) as
      | string
      | null,
    isSuperAdmin: grantSuperAdmin,
  };

  const [user] = await db
    .insert(usersTable)
    .values(userData)
    .onConflictDoUpdate({
      target: usersTable.id,
      set: {
        ...userData,
        updatedAt: new Date(),
      },
    })
    .returning();
  return user;
}

router.get('/auth/user', async (req: Request, res: Response, next) => {
  try {
    if (!req.isAuthenticated() || !req.user?.id) {
      res.json(
        GetCurrentAuthUserResponse.parse({
          user: null,
          organization: null,
          membership: null,
          organizations: [],
          supportImpersonation: null,
        }),
      );
      return;
    }

    const [{ tenant, organizations }, platformAdminRole, accountControl] = await Promise.all([
      resolveUserAuthTenantState(req.user.id, getPreferredOrgIdFromRequest(req)),
      req.supportImpersonation ? Promise.resolve(null) : getPlatformAdminRole(req.user.id, req.user.email),
      db
        .select({ emailVerifiedOverrideAt: platformAdminAccountControlsTable.emailVerifiedOverrideAt })
        .from(platformAdminAccountControlsTable)
        .where(eq(platformAdminAccountControlsTable.userId, req.user.id))
        .limit(1)
        .then((rows) => rows[0] ?? null),
    ]);
    res.json(
      GetCurrentAuthUserResponse.parse({
        user: {
          ...req.user,
          isSuperAdmin: platformAdminRole === 'master_admin',
          platformAdminRole,
          isMasterAdmin: !req.supportImpersonation && isMasterAdminIdentity(req.user.email),
          isEmailVerifiedByAdmin: accountControl?.emailVerifiedOverrideAt != null,
        },
        organization: tenant
          ? {
              id: tenant.organizationId,
              slug: tenant.organizationSlug,
              name: tenant.organizationName,
              logoUrl: tenant.organizationLogoUrl,
              websiteUrl: tenant.organizationWebsiteUrl,
            }
          : null,
        membership: tenant
          ? {
              role: tenant.role,
              systemUserId: tenant.systemUserId,
              userCode: tenant.userCode,
              fullName: tenant.fullName,
              team: tenant.team,
              seatRole: tenant.seatRole,
            }
          : null,
        organizations,
        supportImpersonation: req.supportImpersonation ?? null,
      }),
    );
  } catch (err) {
    next(err);
  }
});

router.post('/auth/switch-organization', async (req: Request, res: Response, next) => {
  try {
    if (!req.isAuthenticated() || !req.user?.id) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const targetOrgId = Number(req.body?.organizationId);
    if (!Number.isInteger(targetOrgId) || targetOrgId <= 0) {
      res.status(400).json({ error: 'Valid organizationId is required.' });
      return;
    }

    const { tenant, organizations: orgs } = await resolveUserAuthTenantState(req.user.id, targetOrgId);
    if (!orgs.some((o) => o.id === targetOrgId)) {
      res.status(403).json({ error: 'You do not have active membership in that organization.' });
      return;
    }

    if (!tenant || tenant.organizationId !== targetOrgId) {
      res.status(403).json({ error: 'Organization is not active.' });
      return;
    }

    const isHttps =
      req.secure ||
      req.headers['x-forwarded-proto'] === 'https' ||
      process.env.NODE_ENV === 'production';
    res.cookie(ACTIVE_ORG_COOKIE, String(targetOrgId), {
      httpOnly: true,
      secure: isHttps,
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });

    res.json({
      organization: {
        id: tenant.organizationId,
        slug: tenant.organizationSlug,
        name: tenant.organizationName,
        logoUrl: tenant.organizationLogoUrl,
        websiteUrl: tenant.organizationWebsiteUrl,
      },
      membership: {
        role: tenant.role,
        systemUserId: tenant.systemUserId,
        userCode: tenant.userCode,
        fullName: tenant.fullName,
        team: tenant.team,
        seatRole: tenant.seatRole,
      },
      organizations: orgs,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/auth/providers', (_req: Request, res: Response) => {
  res.json(getConfiguredSocialProviders());
});

for (const provider of ['google', 'microsoft'] as const satisfies readonly SocialProvider[]) {
  router.get(`/auth/${provider}`, authRateLimitMiddleware, (req: Request, res: Response) => {
    const config = getSocialProviderConfig(provider);
    if (!config) {
      res.status(503).json({
        error: `${provider === 'google' ? 'Google' : 'Microsoft'} sign-in is not configured yet. Add ${
          provider === 'google'
            ? 'GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET'
            : 'MICROSOFT_OAUTH_CLIENT_ID and MICROSOFT_OAUTH_CLIENT_SECRET'
        } in Secrets.`,
      });
      return;
    }

    const origin = getOrigin(req);
    if (!origin) {
      res.status(400).json({ error: 'Untrusted application host.' });
      return;
    }
    const redirectUri = `${origin}/api/auth/${provider}/callback`;
    const returnTo = getSafeReturnTo(req.query.returnTo);
    const state = oidc.randomState();
    const { codeVerifier, codeChallenge } = createPkcePair();

    const cookieOpts = {
      httpOnly: true,
      secure: origin.startsWith('https://'),
      sameSite: 'lax' as const,
      path: '/',
      maxAge: OIDC_COOKIE_TTL,
    };

    res.cookie(`social_${provider}_state`, state, cookieOpts);
    res.cookie(`social_${provider}_verifier`, codeVerifier, cookieOpts);
    res.cookie(`social_${provider}_return_to`, returnTo, cookieOpts);

    const authorizeUrl = buildSocialAuthorizeUrl({
      provider,
      clientId: config.clientId,
      redirectUri,
      state,
      codeChallenge,
      tenantId: config.tenantId,
    });
    const providerOrigin = provider === 'google'
      ? 'https://accounts.google.com'
      : 'https://login.microsoftonline.com';
    redirectToOAuthProvider(res, authorizeUrl, providerOrigin);
  });

  router.get(`/auth/${provider}/callback`, authRateLimitMiddleware, async (req: Request, res: Response) => {
    const config = getSocialProviderConfig(provider);
    const savedState = req.cookies?.[`social_${provider}_state`];
    const codeVerifier = req.cookies?.[`social_${provider}_verifier`];
    const returnTo = getSafeReturnTo(req.cookies?.[`social_${provider}_return_to`]);

    res.clearCookie(`social_${provider}_state`, { path: '/' });
    res.clearCookie(`social_${provider}_verifier`, { path: '/' });
    res.clearCookie(`social_${provider}_return_to`, { path: '/' });

    if (!config) {
      res.redirect(`/login?auth_error=${encodeURIComponent(`${provider}_not_configured`)}`);
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    if (!code || !state || !savedState || state !== savedState || !codeVerifier) {
      res.redirect(`/login?auth_error=${encodeURIComponent('invalid_oauth_state')}`);
      return;
    }

    try {
      const origin = getOrigin(req);
      if (!origin) {
        res.status(400).send('Untrusted application host.');
        return;
      }
      const redirectUri = `${origin}/api/auth/${provider}/callback`;
      const profile = await exchangeSocialCodeForProfile({
        config,
        code,
        redirectUri,
        codeVerifier,
      });
      const dbUser = await upsertSocialUser(profile);
      if (await getPlatformAccountStatus(dbUser.id) !== 'active') {
        res.redirect('/login?auth_error=account_restricted');
        return;
      }

      const sessionId = await createBrowserSession(req, {
        user: {
          id: dbUser.id,
          email: dbUser.email,
          firstName: dbUser.firstName,
          lastName: dbUser.lastName,
          profileImageUrl: dbUser.profileImageUrl,
        },
        access_token: `${provider}_oauth`,
        expires_at: Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60,
      });

      setSessionCookie(res, sessionId);
      redirectToInternalPath(res, returnTo);
    } catch (err) {
      req.log.error({ err, provider }, 'Social OAuth callback failed');
      res.redirect(`/login?auth_error=${encodeURIComponent(`${provider}_login_failed`)}`);
    }
  });
}

router.get('/login', authRateLimitMiddleware, async (req: Request, res: Response) => {
  const config = await getOidcConfig();
  const origin = getOrigin(req);
  if (!origin) {
    res.status(400).json({ error: 'Untrusted application host.' });
    return;
  }
  const callbackUrl = `${origin}/api/callback`;

  const returnTo = getSafeReturnTo(req.query.returnTo);

  const state = oidc.randomState();
  const nonce = oidc.randomNonce();
  const codeVerifier = oidc.randomPKCECodeVerifier();
  const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);

  const redirectTo = oidc.buildAuthorizationUrl(config, {
    redirect_uri: callbackUrl,
    scope: 'openid email profile offline_access',
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    prompt: 'login consent',
    state,
    nonce,
  });

  setOidcCookie(res, 'code_verifier', codeVerifier);
  setOidcCookie(res, 'nonce', nonce);
  setOidcCookie(res, 'state', state);
  setOidcCookie(res, 'return_to', returnTo);

  redirectToOAuthProvider(res, redirectTo.href, new URL(ISSUER_URL).origin);
});

// Query params are not validated because the OIDC provider may include
// parameters not expressed in the schema.
router.get('/callback', authRateLimitMiddleware, async (req: Request, res: Response) => {
  const config = await getOidcConfig();
  const origin = getOrigin(req);
  if (!origin) {
    res.status(400).send('Untrusted application host.');
    return;
  }
  const callbackUrl = `${origin}/api/callback`;

  const codeVerifier = req.cookies?.code_verifier;
  const nonce = req.cookies?.nonce;
  const expectedState = req.cookies?.state;

  if (!codeVerifier || !expectedState) {
    res.redirect('/api/login');
    return;
  }

  const currentUrl = new URL(
    `${callbackUrl}?${new URL(req.url, origin).searchParams}`,
  );

  let tokens: oidc.TokenEndpointResponse & oidc.TokenEndpointResponseHelpers;
  try {
    tokens = await oidc.authorizationCodeGrant(config, currentUrl, {
      pkceCodeVerifier: codeVerifier,
      expectedNonce: nonce,
      expectedState,
      idTokenExpected: true,
    });
  } catch {
    res.redirect('/api/login');
    return;
  }

  const returnTo = getSafeReturnTo(req.cookies?.return_to);

  res.clearCookie('code_verifier', { path: '/' });
  res.clearCookie('nonce', { path: '/' });
  res.clearCookie('state', { path: '/' });
  res.clearCookie('return_to', { path: '/' });

  const claims = tokens.claims();
  if (!claims) {
    res.redirect('/api/login');
    return;
  }

  const dbUser = await upsertUser(claims as unknown as Record<string, unknown>);
  if (await getPlatformAccountStatus(dbUser.id) !== 'active') {
    res.status(403).send('Account access is restricted. Contact support.');
    return;
  }

  const now = Math.floor(Date.now() / 1000);
  const sessionData: SessionData = {
    user: {
      id: dbUser.id,
      email: dbUser.email,
      firstName: dbUser.firstName,
      lastName: dbUser.lastName,
      profileImageUrl: dbUser.profileImageUrl,
    },
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
    expires_at: tokens.expiresIn() ? now + tokens.expiresIn()! : claims.exp,
  };

  const sid = await createBrowserSession(req, sessionData);
  setSessionCookie(res, sid);
  redirectToInternalPath(res, returnTo);
});

router.post('/logout', async (req: Request, res: Response) => {
  const config = await getOidcConfig();
  const origin = getOrigin(req);
  const returnTo = getSafeReturnTo(req.query.returnTo);

  const sid = req.cookies?.[SESSION_COOKIE];
  const session = sid ? await getSession(sid) : null;
  const impersonationId = session?.supportImpersonationId;
  if (impersonationId) {
    const [impersonation] = await db
      .select()
      .from(platformAdminImpersonationSessionsTable)
      .where(eq(platformAdminImpersonationSessionsTable.id, impersonationId))
      .limit(1);
    if (impersonation && !impersonation.endedAt) {
      const reason = 'Impersonation ended because the admin signed out.';
      const endedAt = new Date();
      await db.transaction(async (tx) => {
        const [ended] = await tx
          .update(platformAdminImpersonationSessionsTable)
          .set({ endedAt, endedReason: reason })
          .where(and(
            eq(platformAdminImpersonationSessionsTable.id, impersonationId),
            isNull(platformAdminImpersonationSessionsTable.endedAt),
          ))
          .returning({ id: platformAdminImpersonationSessionsTable.id });
        if (!ended) return;
        await tx.insert(platformAdminAuditEventsTable).values({
          actorId: impersonation.actorUserId,
          actorEmail: impersonation.actorEmail,
          actorRole: impersonation.actorRole,
          action: 'impersonation.end',
          targetType: 'user',
          targetId: impersonation.targetUserId,
          reason,
          changes: { impersonationSessionId: impersonationId, endedAutomatically: true },
        });
      });
    }
  }
  await clearSession(res, sid);

  if (!origin) {
    res.json({ redirectUrl: returnTo || '/' });
    return;
  }
  const postLogoutRedirectUrl = new URL(returnTo, `${origin}/`).href;
  const endSessionUrl = oidc.buildEndSessionUrl(config, {
    client_id: process.env.REPL_ID!,
    post_logout_redirect_uri: postLogoutRedirectUrl,
  });

  res.json({ redirectUrl: endSessionUrl.href });
});

router.post(
  '/mobile-auth/token-exchange',
  authRateLimitMiddleware,
  async (req: Request, res: Response) => {
    const parsed = ExchangeMobileAuthorizationCodeBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Missing or invalid required parameters' });
      return;
    }

    const { code, code_verifier, redirect_uri, state, nonce } = parsed.data;

    try {
      const config = await getOidcConfig();

      const callbackUrl = new URL(redirect_uri);
      callbackUrl.searchParams.set('code', code);
      callbackUrl.searchParams.set('state', state);
      callbackUrl.searchParams.set('iss', ISSUER_URL);

      const tokens = await oidc.authorizationCodeGrant(config, callbackUrl, {
        pkceCodeVerifier: code_verifier,
        expectedNonce: nonce ?? undefined,
        expectedState: state,
        idTokenExpected: true,
      });

      const claims = tokens.claims();
      if (!claims) {
        res.status(401).json({ error: 'No claims in ID token' });
        return;
      }

      const dbUser = await upsertUser(
        claims as unknown as Record<string, unknown>,
      );
      if (await getPlatformAccountStatus(dbUser.id) !== 'active') {
        res.status(403).json({ error: 'Account access is restricted.' });
        return;
      }

      const now = Math.floor(Date.now() / 1000);
      const sessionData: SessionData = {
        user: {
          id: dbUser.id,
          email: dbUser.email,
          firstName: dbUser.firstName,
          lastName: dbUser.lastName,
          profileImageUrl: dbUser.profileImageUrl,
        },
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
        expires_at: tokens.expiresIn() ? now + tokens.expiresIn()! : claims.exp,
      };

      const sid = await createSession(sessionData);
      res.json(ExchangeMobileAuthorizationCodeResponse.parse({ token: sid }));
    } catch (err) {
      req.log.error(getSafeErrorMetadata(err), 'Mobile token exchange error');
      res.status(500).json({ error: 'Token exchange failed' });
    }
  },
);

router.post('/mobile-auth/logout', async (req: Request, res: Response) => {
  const sid = getSessionId(req);
  if (sid) {
    await deleteSession(sid);
  }
  res.json(LogoutMobileSessionResponse.parse({ success: true }));
});

export default router;
