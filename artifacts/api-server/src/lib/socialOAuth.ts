import crypto from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db, usersTable, type User } from "@workspace/db";
import { SUPER_ADMIN_EMAIL } from "./superAdmin";

export type SocialProvider = "google" | "microsoft";

export interface SocialProviderConfig {
  provider: SocialProvider;
  clientId: string;
  clientSecret: string;
  tenantId?: string;
}

function getGoogleProviderConfig(): SocialProviderConfig | null {
  const clientId = (process.env.GOOGLE_OAUTH_CLIENT_ID ?? process.env.GOOGLE_CLIENT_ID ?? "").trim();
  const clientSecret = (process.env.GOOGLE_OAUTH_CLIENT_SECRET ?? process.env.GOOGLE_CLIENT_SECRET ?? "").trim();
  if (!clientId || !clientSecret) return null;
  return { provider: "google", clientId, clientSecret };
}

function getMicrosoftProviderConfig(): SocialProviderConfig | null {
  const clientId = (process.env.MICROSOFT_OAUTH_CLIENT_ID ?? process.env.MICROSOFT_CLIENT_ID ?? "").trim();
  const clientSecret = (process.env.MICROSOFT_OAUTH_CLIENT_SECRET ?? process.env.MICROSOFT_CLIENT_SECRET ?? "").trim();
  const tenantId = (process.env.MICROSOFT_OAUTH_TENANT_ID ?? process.env.MICROSOFT_TENANT_ID ?? "common").trim() || "common";
  if (!clientId || !clientSecret) return null;
  return { provider: "microsoft", clientId, clientSecret, tenantId };
}

export function getSocialProviderConfig(provider: SocialProvider): SocialProviderConfig | null {
  const configReaders = {
    google: getGoogleProviderConfig,
    microsoft: getMicrosoftProviderConfig,
  };
  return configReaders[provider]();
}

export function getConfiguredSocialProviders(): { google: boolean; microsoft: boolean } {
  return {
    google: Boolean(getSocialProviderConfig("google")),
    microsoft: Boolean(getSocialProviderConfig("microsoft")),
  };
}

export function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
  return { codeVerifier, codeChallenge };
}

export function buildSocialAuthorizeUrl(input: {
  provider: SocialProvider;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  tenantId?: string;
}): string {
  const base =
    input.provider === "google"
      ? "https://accounts.google.com/o/oauth2/v2/auth"
      : `https://login.microsoftonline.com/${encodeURIComponent(input.tenantId ?? "common")}/oauth2/v2.0/authorize`;

  const params = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: input.provider === "google" ? "openid email profile" : "openid email profile User.Read",
    state: input.state,
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return `${base}?${params.toString()}`;
}

export interface SocialUserProfile {
  provider: SocialProvider;
  providerUserId: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  profileImageUrl: string | null;
}

function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const parts = jwt.split(".");
  if (parts.length < 2) return {};
  try {
    return JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

type SocialTokenResponse = {
  access_token?: string;
  id_token?: string;
};

async function exchangeSocialCodeForTokens(input: {
  config: SocialProviderConfig;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<SocialTokenResponse> {
  const { config } = input;
  const tokenUrl = config.provider === "google"
    ? "https://oauth2.googleapis.com/token"
    : `https://login.microsoftonline.com/${encodeURIComponent(config.tenantId ?? "common")}/oauth2/v2.0/token`;
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code: input.code,
    redirect_uri: input.redirectUri,
    grant_type: "authorization_code",
    code_verifier: input.codeVerifier,
  });

  const tokenRes = await fetch(tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!tokenRes.ok) {
    throw new Error(`${config.provider} token exchange failed (HTTP ${tokenRes.status})`);
  }
  return (await tokenRes.json()) as SocialTokenResponse;
}

async function readGoogleProfile(accessToken: string): Promise<SocialUserProfile> {
  const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!infoRes.ok) throw new Error(`Google userinfo fetch failed (HTTP ${infoRes.status})`);
  const info = (await infoRes.json()) as {
    sub?: string;
    email?: string;
    given_name?: string;
    family_name?: string;
    name?: string;
    picture?: string;
  };
  if (!info.sub || !info.email) throw new Error("Google account did not provide an email address.");
  return {
    provider: "google",
    providerUserId: info.sub,
    email: info.email.trim().toLowerCase(),
    firstName: info.given_name ?? info.name?.split(/\s+/)[0] ?? null,
    lastName: info.family_name ?? info.name?.split(/\s+/).slice(1).join(" ") ?? null,
    profileImageUrl: info.picture ?? null,
  };
}

type MicrosoftIdentity = {
  email: string;
  fullName: string;
  subject: string;
};

function microsoftIdentityFromToken(idToken?: string): MicrosoftIdentity {
  const claims = idToken ? decodeJwtPayload(idToken) : {};
  const email =
    (typeof claims.email === "string" && claims.email) ||
    (typeof claims.preferred_username === "string" && claims.preferred_username) ||
    "";
  const subject =
    (typeof claims.oid === "string" && claims.oid) ||
    (typeof claims.sub === "string" && claims.sub) ||
    "";
  return {
    email,
    fullName: typeof claims.name === "string" ? claims.name : "",
    subject,
  };
}

async function enrichMicrosoftIdentity(
  identity: MicrosoftIdentity,
  accessToken?: string,
): Promise<MicrosoftIdentity> {
  if (identity.email && identity.fullName) return identity;
  if (!accessToken) return identity;

  const meRes = await fetch("https://graph.microsoft.com/v1.0/me", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!meRes.ok) return identity;
  const me = (await meRes.json()) as {
    mail?: string;
    userPrincipalName?: string;
    givenName?: string;
    surname?: string;
    displayName?: string;
  };
  return {
    email: identity.email || me.mail || me.userPrincipalName || "",
    fullName: identity.fullName || me.displayName || [me.givenName, me.surname].filter(Boolean).join(" "),
    subject: identity.subject,
  };
}

async function readMicrosoftProfile(tokens: SocialTokenResponse): Promise<SocialUserProfile> {
  const identity = await enrichMicrosoftIdentity(
    microsoftIdentityFromToken(tokens.id_token),
    tokens.access_token,
  );
  if (!identity.email) throw new Error("Microsoft account did not provide an email address.");
  const parts = identity.fullName.trim().split(/\s+/).filter(Boolean);
  return {
    provider: "microsoft",
    providerUserId: identity.subject || identity.email.toLowerCase(),
    email: identity.email.trim().toLowerCase(),
    firstName: parts[0] ?? null,
    lastName: parts.length > 1 ? parts.slice(1).join(" ") : null,
    profileImageUrl: null,
  };
}

export async function exchangeSocialCodeForProfile(input: {
  config: SocialProviderConfig;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<SocialUserProfile> {
  const tokens = await exchangeSocialCodeForTokens(input);
  if (input.config.provider === "google") {
    return readGoogleProfile(tokens.access_token ?? "");
  }
  return readMicrosoftProfile(tokens);
}

/**
 * Links a Google or Microsoft login to an existing user account by email
 * (preserving memberships and super-admin status), or creates a new user row.
 */
export async function upsertSocialUser(profile: SocialUserProfile): Promise<User> {
  const emailLower = profile.email.trim().toLowerCase();
  const grantSuperAdmin = emailLower === SUPER_ADMIN_EMAIL;

  const [existingByEmail] = await db
    .select()
    .from(usersTable)
    .where(sql`lower(${usersTable.email}) = ${emailLower}`)
    .limit(1);

  if (existingByEmail) {
    const [updated] = await db
      .update(usersTable)
      .set({
        firstName: existingByEmail.firstName ?? profile.firstName,
        lastName: existingByEmail.lastName ?? profile.lastName,
        profileImageUrl: existingByEmail.profileImageUrl ?? profile.profileImageUrl,
        ...(grantSuperAdmin ? { isSuperAdmin: true } : {}),
        updatedAt: new Date(),
      })
      .where(eq(usersTable.id, existingByEmail.id))
      .returning();
    return updated!;
  }

  const userId = `${profile.provider}:${profile.providerUserId}`;
  const [created] = await db
    .insert(usersTable)
    .values({
      id: userId,
      email: emailLower,
      firstName: profile.firstName,
      lastName: profile.lastName,
      profileImageUrl: profile.profileImageUrl,
      isSuperAdmin: grantSuperAdmin,
    })
    .onConflictDoUpdate({
      target: usersTable.id,
      set: {
        email: emailLower,
        firstName: profile.firstName,
        lastName: profile.lastName,
        profileImageUrl: profile.profileImageUrl,
        ...(grantSuperAdmin ? { isSuperAdmin: true } : {}),
        updatedAt: new Date(),
      },
    })
    .returning();
  return created!;
}
