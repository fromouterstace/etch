import { Router, type IRouter, type Response } from "express";
import { execFile } from "node:child_process";
import { and, eq, inArray, like, or, sql } from "drizzle-orm";
import { promisify } from "node:util";
import { resolve } from "node:path";
import { auditInventorySections } from "../lib/onboarding-claude-audit";
import { fetchPublicText, resolvePublicAddress } from "../lib/safe-public-fetch";
import {
  appSettingsTable,
  birthstonesTable,
  bundlesTable,
  containersTable,
  db,
  emailProviderConfigsTable,
  materialOrdersTable,
  ordersTable,
  onboardingAssistantStatesTable,
  organizationFacilitiesTable,
  organizationInvitationsTable,
  organizationMembershipsTable,
  organizationsTable,
  paymentProviderConfigsTable,
  physicalContainersTable,
  slabsTable,
  suppliersTable,
  systemUsersTable,
  userRolesTable,
  usersTable,
} from "@workspace/db";
import { ensureMaterialCatalogEntry } from "../lib/material-catalog";
import { buildMaterialOrderId, nextOrderOrdinalForYear } from "../lib/procurement";
import {
  ACTIVE_ORG_COOKIE,
  getTenantOrgId,
  requireAuth,
  requireTenant,
} from "../middlewares/tenantMiddleware";
import { tenantRlsContextMiddleware } from "../middlewares/rlsContextMiddleware";
import { requireActiveTrialForWrites } from "../middlewares/trialEnforcementMiddleware";
import {
  checkAiIngestQuota,
  checkSlabQuota,
  DEFAULT_TRIAL_DAYS,
  recordUsageEvent,
} from "../lib/usageQuotas";
import { computeSiteKeysForGroup, validateFacilityInput } from "../lib/facilities";
import { hashInviteToken, slugifyOrganizationName } from "../lib/invitations";
import {
  extractEmailDomain,
  findDuplicateOrganizationIdentity,
} from "../lib/organization-identity";
import { buildMaterialCode, buildMaterialOrderCode } from "../lib/nqt-standards";
import {
  extractPageTextForAudit,
  isEmptyDynamicInventoryShell,
  normalizeAuditedInventoryItems,
  splitInventoryAuditText,
  validatePublicInventoryUrl,
  type AuditedInventoryItem,
} from "../lib/onboarding-inventory-audit";

const router: IRouter = Router();
const execFileAsync = promisify(execFile);

type FacilityInput = {
  name?: unknown;
  code?: unknown;
  zoneCount?: unknown;
  baysPerZone?: unknown;
  type?: unknown;
};
type CombinedFacilityInput = FacilityInput & { type: "warehouse" | "storefront" };
type OrganizationOnboardingBody = {
  companyName?: unknown;
  slug?: unknown;
  websiteUrl?: unknown;
  employeeCount?: unknown;
  companyAddress?: unknown;
  phoneNumber?: unknown;
  contactEmail?: unknown;
  firstName?: unknown;
  lastName?: unknown;
  roleCode?: unknown;
  warehouseName?: unknown;
  warehouseCode?: unknown;
  warehouseZones?: unknown;
  showroomName?: unknown;
  showroomCode?: unknown;
  showroomZones?: unknown;
  warehouses?: FacilityInput[];
  storefronts?: FacilityInput[];
  facilities?: unknown;
};
type ValidatedOnboardingFacility =
  Extract<ReturnType<typeof validateFacilityInput>, { ok: true }>["value"] & {
    sortOrder: number;
  };
type OrganizationProfile = {
  companyName: string;
  employeeCount: number | null;
  companyAddress: string | null;
  phoneNumber: string | null;
  slugBase: string;
  websiteUrl: string | null;
};
type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string; status?: 400 | 409 | 413 };

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function parseOptionalText(value: unknown, label: string, maxLength: number): ParseResult<string | null> {
  if (value == null) return { ok: true, value: null };
  if (typeof value !== "string") {
    return { ok: false, error: `${label} must be ${maxLength} characters or fewer.` };
  }
  const normalized = value.trim() || null;
  if (normalized && normalized.length > maxLength) {
    return { ok: false, error: `${label} must be ${maxLength} characters or fewer.` };
  }
  return { ok: true, value: normalized };
}

type ConfirmedInviteeProfile = {
  firstName: string;
  middleInitial: string | null;
  lastName: string;
  phoneNumber: string | null;
};

function parseConfirmedInviteeProfile(body: unknown): ParseResult<ConfirmedInviteeProfile> {
  const input = typeof body === "object" && body !== null ? body as Record<string, unknown> : {};
  const firstName = typeof input.firstName === "string" ? input.firstName.trim() : "";
  const lastName = typeof input.lastName === "string" ? input.lastName.trim() : "";
  if (!firstName || firstName.length > 80) {
    return { ok: false, error: "First name must be between 1 and 80 characters." };
  }
  if (!lastName || lastName.length > 80) {
    return { ok: false, error: "Last name must be between 1 and 80 characters." };
  }

  const rawMiddleInitial =
    typeof input.middleInitial === "string" ? input.middleInitial.trim().replace(/\.$/, "") : input.middleInitial;
  const middleInitial = parseOptionalText(rawMiddleInitial, "Middle initial", 1);
  if (!middleInitial.ok) return middleInitial;
  if (!middleInitial.value) {
    return { ok: false, error: "Middle initial is required." };
  }
  const phoneNumber = parseOptionalText(input.phoneNumber, "Phone number", 60);
  if (!phoneNumber.ok) return phoneNumber;

  return {
    ok: true,
    value: {
      firstName,
      middleInitial: middleInitial.value.toLocaleUpperCase(),
      lastName,
      phoneNumber: phoneNumber.value,
    },
  };
}

function parseWebsiteUrl(value: unknown): ParseResult<string | null> {
  const error = "Website URL must be a valid http(s) URL.";
  if (value == null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, error };
  if (!value.trim()) return { ok: true, value: null };
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, error };
    return { ok: true, value: url.toString() };
  } catch {
    return { ok: false, error };
  }
}

function parseOrganizationProfile(body: OrganizationOnboardingBody): ParseResult<OrganizationProfile> {
  const companyName = typeof body.companyName === "string" ? body.companyName.trim() : "";
  if (!companyName || companyName.length > 160) {
    return { ok: false, error: "Company name must be between 1 and 160 characters." };
  }

  const employeeCount = body.employeeCount == null || body.employeeCount === ""
    ? null
    : Number(body.employeeCount);
  if (
    employeeCount != null
    && (!Number.isInteger(employeeCount) || employeeCount < 1 || employeeCount > 1_000_000)
  ) {
    return { ok: false, error: "Employee count must be a whole number between 1 and 1,000,000." };
  }

  const companyAddress = parseOptionalText(body.companyAddress, "Company address", 500);
  if (!companyAddress.ok) return companyAddress;
  const phoneNumber = parseOptionalText(body.phoneNumber, "Phone number", 60);
  if (!phoneNumber.ok) return phoneNumber;
  const websiteUrl = parseWebsiteUrl(body.websiteUrl);
  if (!websiteUrl.ok) return websiteUrl;

  return {
    ok: true,
    value: {
      companyName,
      employeeCount,
      companyAddress: companyAddress.value,
      phoneNumber: phoneNumber.value,
      slugBase: nonEmptyString(body.slug)
        ? slugifyOrganizationName(String(body.slug))
        : slugifyOrganizationName(companyName),
      websiteUrl: websiteUrl.value,
    },
  };
}

async function resolveOrganizationProfile(
  body: OrganizationOnboardingBody,
  email: string | null | undefined,
): Promise<ParseResult<OrganizationProfile & { ownerEmailDomain: string | null }>> {
  const parsed = parseOrganizationProfile(body);
  if (!parsed.ok) return parsed;
  const ownerEmailDomain = extractEmailDomain(email);
  const duplicate = await findDuplicateOrganizationIdentity({
    name: parsed.value.companyName,
    websiteUrl: parsed.value.websiteUrl,
    emailDomain: ownerEmailDomain,
  });
  if (duplicate) {
    return {
      ok: false,
      status: 409,
      error: "A company with this name already uses the same website or owner email domain.",
    };
  }
  return { ok: true, value: { ...parsed.value, ownerEmailDomain } };
}

async function resolveUniqueOrganizationSlug(slugBase: string): Promise<string> {
  const existing = await db
    .select({ slug: organizationsTable.slug })
    .from(organizationsTable)
    .where(like(organizationsTable.slug, `${slugBase}%`));
  const usedSlugs = new Set(existing.map((row) => row.slug));
  let desiredSlug = slugBase;
  let suffix = 2;
  while (usedSlugs.has(desiredSlug)) {
    desiredSlug = `${slugBase}-${suffix}`;
    suffix += 1;
  }
  return desiredSlug;
}

function isCombinedFacility(value: unknown): value is CombinedFacilityInput {
  if (!value || typeof value !== "object") return false;
  const type = (value as FacilityInput).type;
  return type === "warehouse" || type === "storefront";
}

function selectFacilityInputs(
  explicit: FacilityInput[] | undefined,
  combined: CombinedFacilityInput[] | undefined,
  type: CombinedFacilityInput["type"],
  fallback: FacilityInput[],
): FacilityInput[] {
  if (Array.isArray(explicit) && explicit.length > 0) return explicit;
  const matching = combined?.filter((facility) => facility.type === type);
  return matching?.length ? matching : fallback;
}

function parseFacilityInputs(
  body: OrganizationOnboardingBody,
  companyName: string,
):
  | { ok: true; warehouses: FacilityInput[]; storefronts: FacilityInput[] }
  | { ok: false; error: string } {
  if (body.facilities !== undefined && !Array.isArray(body.facilities)) {
    return { ok: false, error: "Facilities must be a list of warehouse and storefront locations." };
  }
  const combined = Array.isArray(body.facilities) ? body.facilities : undefined;
  if (combined && !combined.every(isCombinedFacility)) {
    return { ok: false, error: "Each facility must be a warehouse or storefront." };
  }
  return {
    ok: true,
    warehouses: selectFacilityInputs(
      body.warehouses,
      combined,
      "warehouse",
      [{
        code: nonEmptyString(body.warehouseCode) ?? "WH1",
        name: nonEmptyString(body.warehouseName) ?? `${companyName} Warehouse`,
        zoneCount: body.warehouseZones != null ? Number(body.warehouseZones) : 10,
        baysPerZone: 10,
      }],
    ),
    storefronts: selectFacilityInputs(
      body.storefronts,
      combined,
      "storefront",
      [{
        code: nonEmptyString(body.showroomCode) ?? "SHW",
        name: nonEmptyString(body.showroomName) ?? `${companyName} Retail Storefront`,
        zoneCount: body.showroomZones != null ? Number(body.showroomZones) : 10,
        baysPerZone: 10,
      }],
    ),
  };
}

function buildFacilityValidationInput(
  facility: FacilityInput,
  whId: 1 | 2,
  siteKey: string,
  companyName: string,
  index: number,
) {
  const label = whId === 1 ? "Warehouse" : "Retail Storefront";
  const defaultCode = whId === 1
    ? (index === 0 ? "WH1" : `WH${String.fromCharCode(65 + index)}`)
    : (index === 0 ? "SHW" : `ST${String.fromCharCode(65 + index)}`);
  return {
    whId,
    siteKey,
    code: nonEmptyString(facility.code) ?? defaultCode,
    name: nonEmptyString(facility.name) ?? `${companyName} ${label} ${siteKey}`,
    zoneCount: facility.zoneCount != null ? Number(facility.zoneCount) : 10,
    baysPerZone: facility.baysPerZone != null ? Number(facility.baysPerZone) : 10,
    isShowroom: whId === 2,
  };
}

function validateFacilityGroup(
  facilities: FacilityInput[],
  whId: 1 | 2,
  companyName: string,
): { ok: true; value: ValidatedOnboardingFacility[] } | { ok: false; error: string } {
  const siteKeys = computeSiteKeysForGroup(whId, facilities.length);
  const validated: ValidatedOnboardingFacility[] = [];
  for (let index = 0; index < facilities.length; index++) {
    const facility = facilities[index]!;
    const result = validateFacilityInput(
      buildFacilityValidationInput(facility, whId, siteKeys[index]!, companyName, index),
    );
    if (!result.ok) return { ok: false, error: result.error };
    validated.push({ ...result.value, sortOrder: index });
  }
  return { ok: true, value: validated };
}

function validateOnboardingFacilities(
  body: OrganizationOnboardingBody,
  companyName: string,
): ParseResult<ValidatedOnboardingFacility[]> {
  const inputs = parseFacilityInputs(body, companyName);
  if (!inputs.ok) return inputs;
  const warehouses = validateFacilityGroup(inputs.warehouses, 1, companyName);
  if (!warehouses.ok) return warehouses;
  const storefronts = validateFacilityGroup(inputs.storefronts, 2, companyName);
  if (!storefronts.ok) return storefronts;
  return { ok: true, value: [...warehouses.value, ...storefronts.value] };
}

function setActiveOrgCookie(res: Response, organizationId: number): void {
  const isHttps =
    res.req?.secure ||
    res.req?.headers["x-forwarded-proto"] === "https" ||
    process.env.NODE_ENV === "production";
  res.cookie(ACTIVE_ORG_COOKIE, String(organizationId), {
    httpOnly: true,
    secure: isHttps,
    sameSite: "lax",
    path: "/",
    maxAge: 30 * 24 * 60 * 60 * 1000,
  });
}

function ownerIdentity(
  firstName: string | null | undefined,
  lastName: string | null | undefined,
  email: string | null | undefined,
): { fullName: string; initials: string } {
  const fullName = [firstName, lastName].filter(Boolean).join(" ").trim() || email || "Owner";
  const initials = fullName
    .split(/\s+/)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("")
    .slice(0, 3) || "OWN";
  return { fullName, initials };
}

async function findExistingActiveOrgForUser(
  userId: string,
  email: string | null | undefined,
): Promise<{ organizationId: number; organizationName: string } | null> {
  const normalizedEmail = email?.trim().toLowerCase() || null;
  const rows = await db
    .select({
      organizationId: organizationsTable.id,
      organizationName: organizationsTable.name,
      organizationStatus: organizationsTable.status,
      membershipActive: organizationMembershipsTable.isActive,
      memberUserId: organizationMembershipsTable.userId,
      memberEmail: usersTable.email,
    })
    .from(organizationMembershipsTable)
    .innerJoin(
      organizationsTable,
      eq(organizationMembershipsTable.organizationId, organizationsTable.id),
    )
    .leftJoin(usersTable, eq(organizationMembershipsTable.userId, usersTable.id))
    .where(
      normalizedEmail
        ? or(
            eq(organizationMembershipsTable.userId, userId),
            sql`lower(${usersTable.email}) = ${normalizedEmail}`,
          )
        : eq(organizationMembershipsTable.userId, userId),
    );

  const match = rows.find((r) => r.membershipActive && r.organizationStatus === "active");
  if (!match) return null;
  return {
    organizationId: match.organizationId,
    organizationName: match.organizationName,
  };
}

class OnboardingInputError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

async function requireOnboardingProfile(
  body: OrganizationOnboardingBody,
  email: string | null | undefined,
): Promise<OrganizationProfile & { ownerEmailDomain: string | null }> {
  const result = await resolveOrganizationProfile(body, email);
  if (!result.ok) throw new OnboardingInputError(result.error, result.status ?? 400);
  return result.value;
}

function requireOnboardingFacilities(
  body: OrganizationOnboardingBody,
  companyName: string,
): ValidatedOnboardingFacility[] {
  const result = validateOnboardingFacilities(body, companyName);
  if (!result.ok) throw new OnboardingInputError(result.error);
  return result.value;
}

async function resolveOnboardingRole(
  body: OrganizationOnboardingBody,
  state: typeof onboardingAssistantStatesTable.$inferSelect | undefined,
): Promise<{ roleCode: string; roleTeam: "SALES" | "WH" | "OPS" | "FIN" | "EXEC" }> {
  const roleCode = nonEmptyString(body.roleCode) ?? state?.data.roleCode ?? "OWN";
  const [role] = await db
    .select({ roleCode: userRolesTable.roleCode })
    .from(userRolesTable)
    .where(and(
      eq(userRolesTable.roleCode, roleCode),
      eq(userRolesTable.scope, "tenant"),
      eq(userRolesTable.isPlatformInternal, false),
    ))
    .limit(1);
  if (!role) throw new OnboardingInputError("Choose a valid canonical etch role.");
  const teams: Record<string, "SALES" | "WH" | "OPS" | "FIN" | "EXEC"> = {
    OWN: "EXEC", ADM: "FIN", ACC: "FIN", PRO: "OPS", WHM: "WH",
    WHA: "WH", SLM: "SALES", SLS: "SALES", VWR: "OPS", EXT: "OPS",
  };
  const roleTeam = teams[roleCode];
  if (!roleTeam) throw new OnboardingInputError("That canonical etch role cannot be assigned during onboarding.");
  return { roleCode, roleTeam };
}

function resolveOnboardingIdentity(body: OrganizationOnboardingBody, user: Express.User) {
  const firstName = nonEmptyString(body.firstName)?.trim().slice(0, 100) ?? user.firstName?.trim() ?? "";
  const lastName = nonEmptyString(body.lastName)?.trim().slice(0, 100) ?? user.lastName?.trim() ?? "";
  const contactEmail = nonEmptyString(body.contactEmail)?.trim().toLowerCase().slice(0, 320)
    ?? user.email?.trim().toLowerCase() ?? "";
  if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
    throw new OnboardingInputError("Enter a valid contact email.");
  }
  return { firstName, lastName, contactEmail };
}

async function insertOnboardingOrganization(
  profile: OrganizationProfile & { ownerEmailDomain: string | null },
  slug: string,
): Promise<typeof organizationsTable.$inferSelect> {
  const [organization] = await db.insert(organizationsTable).values({
    slug,
    name: profile.companyName,
    websiteUrl: profile.websiteUrl,
    ownerEmailDomain: profile.ownerEmailDomain,
    onboardingComplete: false,
    employeeCount: profile.employeeCount,
    companyAddress: profile.companyAddress,
    phoneNumber: profile.phoneNumber,
    planTier: "trial",
    trialEndsAt: new Date(Date.now() + DEFAULT_TRIAL_DAYS * 24 * 60 * 60 * 1000),
    status: "active",
  }).returning();
  if (!organization) throw new Error("Could not create the organization.");
  return organization;
}

async function addOnboardingOwner(
  organizationId: number,
  organizationSlug: string,
  roleCode: string,
  roleTeam: "SALES" | "WH" | "OPS" | "FIN" | "EXEC",
  profile: OrganizationProfile,
  identity: ReturnType<typeof resolveOnboardingIdentity>,
  user: Express.User,
): Promise<void> {
  const owner = ownerIdentity(identity.firstName || user.firstName, identity.lastName || user.lastName, identity.contactEmail || user.email);
  const fullName = `${identity.firstName} ${identity.lastName}`.trim() || owner.fullName;
  const initials = `${identity.firstName.charAt(0)}${identity.lastName.charAt(0)}`.trim().toUpperCase() || owner.initials;
  const [seat] = await db.insert(systemUsersTable).values({
    organizationId,
    userCode: `${roleTeam}_${initials}_${roleCode}`,
    fullName,
    firstName: identity.firstName || null,
    lastName: identity.lastName || null,
    email: identity.contactEmail || null,
    phoneNumber: profile.phoneNumber,
    team: roleTeam,
    initials,
    role: roleCode,
    canApproveDeletionKey: roleCode === "OWN" ? "owner" : roleCode === "ADM" ? "finance_admin" : "none",
    isActive: true,
  }).returning();
  if (!seat) throw new Error("Could not create the onboarding user profile.");
  await db.insert(organizationMembershipsTable).values({
    organizationId, userId: user.id, systemUserId: seat.id, role: "admin", isActive: true,
  });
  await db.insert(appSettingsTable).values({
    organizationId, key: "default", salesTaxRatePercent: 8.25, paymentProcessingFeePercent: 3,
  }).onConflictDoNothing();
  await db.insert(emailProviderConfigsTable).values({
    organizationId, organizationKey: organizationSlug, provider: "workspace_gmail", enabled: true,
  }).onConflictDoNothing();
}

async function saveOnboardingOrganizationState(
  state: typeof onboardingAssistantStatesTable.$inferSelect | undefined,
  userId: string,
  organizationId: number,
  organizationSlug: string,
  roleCode: string,
  profile: OrganizationProfile,
  identity: ReturnType<typeof resolveOnboardingIdentity>,
): Promise<void> {
  const assistantData = {
    ...state?.data,
    ...identity,
    phoneNumber: profile.phoneNumber ?? "",
    companyName: profile.companyName,
    companyAddress: profile.companyAddress ?? "",
    websiteUrl: profile.websiteUrl ?? "",
    roleCode,
    organizationSlug,
  };
  if (state) {
    await db.update(onboardingAssistantStatesTable).set({
      organizationId,
      currentStep: "payments",
      completedSteps: Array.from(new Set([...state.completedSteps, "intro"])),
      data: assistantData,
      updatedAt: new Date(),
    }).where(eq(onboardingAssistantStatesTable.userId, userId));
    return;
  }
  await db.insert(onboardingAssistantStatesTable).values({
    userId, organizationId, currentStep: "payments", completedSteps: ["intro"], data: assistantData,
  }).onConflictDoNothing();
}

async function createOnboardingOrganization(req: Parameters<typeof requireAuth>[0]) {
  const user = req.user!;
  const existing = await findExistingActiveOrgForUser(user.id, user.email);
  if (existing) throw new OnboardingInputError(
    `This email is already associated with ${existing.organizationName}. Each email address can belong to only one organization.`,
    409,
    {
      existingOrganizationId: existing.organizationId,
      existingOrganizationName: existing.organizationName,
    },
  );
  const body = req.body as OrganizationOnboardingBody;
  const profile = await requireOnboardingProfile(body, user.email);
  const facilities = requireOnboardingFacilities(body, profile.companyName);
  const [assistantState] = await db.select().from(onboardingAssistantStatesTable)
    .where(eq(onboardingAssistantStatesTable.userId, user.id)).limit(1);
  const { roleCode, roleTeam } = await resolveOnboardingRole(body, assistantState);
  const identity = resolveOnboardingIdentity(body, user);
  const slug = await resolveUniqueOrganizationSlug(profile.slugBase);
  const organization = await insertOnboardingOrganization(profile, slug);
  await db.insert(organizationFacilitiesTable).values(facilities.map((facility) => ({
    organizationId: organization.id, ...facility,
  })));
  await addOnboardingOwner(organization.id, organization.slug, roleCode, roleTeam, profile, identity, user);
  await saveOnboardingOrganizationState(
    assistantState, user.id, organization.id, organization.slug, roleCode, profile, identity,
  );
  return { organization, facilities, roleCode };
}

type InvitationRecord = typeof organizationInvitationsTable.$inferSelect;
type InvitationUser = {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
};

function invitationAcceptanceError(
  invite: InvitationRecord,
  rawSignedInEmail: string | null | undefined,
): { status: number; error: string } | null {
  if (invite.status !== "pending") {
    return { status: 409, error: `This invitation has already been ${invite.status}.` };
  }
  if (invite.expiresAt.getTime() < Date.now()) {
    return { status: 410, error: "This invitation has expired." };
  }
  const invitedEmail = invite.email?.trim().toLowerCase() ?? "";
  const signedInEmail = rawSignedInEmail?.trim().toLowerCase() ?? "";
  if (!invitedEmail || !signedInEmail || invitedEmail !== signedInEmail) {
    return {
      status: 403,
      error: `This invitation was issued to ${invite.email}. Sign in with that invited email address to accept it.`,
    };
  }
  return null;
}

function invitedMemberRole(invite: InvitationRecord): "admin" | "warehouse_lead" | "sales_director" | "member" {
  if (invite.role === "admin") return "admin";
  if (invite.role !== "manager") return "member";
  return invite.team === "WAREHOUSE" ? "warehouse_lead" : "sales_director";
}

async function ensureInvitationMembership(
  invite: InvitationRecord,
  user: InvitationUser,
  profile: ConfirmedInviteeProfile,
): Promise<void> {
  const [existing] = await db
    .select()
    .from(organizationMembershipsTable)
    .where(and(
      eq(organizationMembershipsTable.organizationId, invite.organizationId),
      eq(organizationMembershipsTable.userId, user.id),
    ))
    .limit(1);
  const role = invitedMemberRole(invite);
  const fullName = [profile.firstName, profile.middleInitial, profile.lastName].filter(Boolean).join(" ");
  const initials = `${profile.firstName[0]}${profile.lastName[0]}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
  if (existing?.systemUserId != null) {
    await db
      .update(systemUsersTable)
      .set({
        fullName,
        firstName: profile.firstName,
        middleName: profile.middleInitial,
        lastName: profile.lastName,
        phoneNumber: profile.phoneNumber,
      })
      .where(eq(systemUsersTable.id, existing.systemUserId));
  }
  if (existing?.isActive) return;
  if (existing && existing.systemUserId != null) {
    await db
      .update(organizationMembershipsTable)
      .set({ isActive: true, role })
      .where(eq(organizationMembershipsTable.id, existing.id));
    return;
  }

  const [seat] = await db
    .insert(systemUsersTable)
    .values({
      organizationId: invite.organizationId,
      userCode: `${invite.team}_${initials}${String(Date.now()).slice(-3)}_${invite.seatRole}`,
      fullName,
      firstName: profile.firstName,
      middleName: profile.middleInitial,
      lastName: profile.lastName,
      email: user.email ?? invite.email,
      phoneNumber: profile.phoneNumber,
      team: invite.team,
      initials,
      role: invite.seatRole,
      canApproveDeletionKey: invite.role === "admin" ? "finance_admin" : "none",
      isActive: true,
    })
    .returning();

  if (existing) {
    await db
      .update(organizationMembershipsTable)
      .set({ systemUserId: seat!.id, isActive: true, role })
      .where(eq(organizationMembershipsTable.id, existing.id));
  } else {
    await db.insert(organizationMembershipsTable).values({
      organizationId: invite.organizationId,
      userId: user.id,
      systemUserId: seat!.id,
      role,
      isActive: true,
    });
  }
}

router.get(
  "/onboarding/status",
  requireAuth,
  requireTenant,
  tenantRlsContextMiddleware,
  async (req, res, next) => {
    try {
      const organizationId = getTenantOrgId(req);
      const [org] = await db
        .select({
          id: organizationsTable.id,
          name: organizationsTable.name,
          slug: organizationsTable.slug,
          websiteUrl: organizationsTable.websiteUrl,
          logoUrl: organizationsTable.logoUrl,
          planTier: organizationsTable.planTier,
          trialEndsAt: organizationsTable.trialEndsAt,
          stripeSubscriptionId: organizationsTable.stripeSubscriptionId,
          onboardingComplete: organizationsTable.onboardingComplete,
        })
        .from(organizationsTable)
        .where(eq(organizationsTable.id, organizationId))
        .limit(1);

      if (!org) {
        res.status(404).json({ error: "Organization not found." });
        return;
      }

      const [activeSlabs, showroomSlabs, paymentConfigs, memberships, invitations] = await Promise.all([
        db
          .select({ id: slabsTable.id })
          .from(slabsTable)
          .where(and(eq(slabsTable.organizationId, organizationId), eq(slabsTable.status, 1)))
          .limit(1),
        db
          .select({ id: slabsTable.id })
          .from(slabsTable)
          .where(
            and(
              eq(slabsTable.organizationId, organizationId),
              eq(slabsTable.status, 1),
              eq(slabsTable.whId, 2),
            ),
          )
          .limit(1),
        db
          .select({ id: paymentProviderConfigsTable.id })
          .from(paymentProviderConfigsTable)
          .where(
            and(
              eq(paymentProviderConfigsTable.organizationId, organizationId),
              eq(paymentProviderConfigsTable.enabled, true),
              inArray(paymentProviderConfigsTable.provider, ["stripe", "square"]),
            ),
          )
          .limit(1),
        db
          .select({ id: organizationMembershipsTable.id })
          .from(organizationMembershipsTable)
          .where(
            and(
              eq(organizationMembershipsTable.organizationId, organizationId),
              eq(organizationMembershipsTable.isActive, true),
            ),
          )
          .limit(2),
        db
          .select({ id: organizationInvitationsTable.id })
          .from(organizationInvitationsTable)
          .where(eq(organizationInvitationsTable.organizationId, organizationId))
          .limit(1),
      ]);

      const missingSteps: Array<{ key: string; label: string; href: string }> = [];
      if (activeSlabs.length === 0) {
        missingSteps.push({
          key: "inventory",
          label: "Import Inventory",
          href: "/onboarding?step=inventory",
        });
      }
      if (paymentConfigs.length === 0) {
        missingSteps.push({
          key: "payments",
          label: "Connect Payment Processor",
          href: "/onboarding?step=payments",
        });
      }
      if (!org.websiteUrl?.trim() || showroomSlabs.length === 0) {
        missingSteps.push({
          key: "showroom",
          label: "Add Public Inventory to Site",
          href: "/onboarding?step=showroom",
        });
      }
      if (memberships.length <= 1 && invitations.length === 0) {
        missingSteps.push({
          key: "team",
          label: "Invite Colleagues",
          href: "/onboarding?step=team",
        });
      }

      const totalSteps = 5;
      const completedCount = totalSteps - missingSteps.length;
      const hasActiveSubscription = Boolean(org.stripeSubscriptionId);
      const trialDaysRemaining =
        org.trialEndsAt != null
          ? Math.max(0, Math.ceil((new Date(org.trialEndsAt).getTime() - Date.now()) / (24 * 60 * 60 * 1000)))
          : null;

      res.json({
        organizationId: org.id,
        organizationName: org.name,
        organizationSlug: org.slug,
        totalSteps,
        completedCount,
        missingSteps,
        isComplete: missingSteps.length === 0,
        planTier: org.planTier,
        trialEndsAt: org.trialEndsAt ? new Date(org.trialEndsAt).toISOString() : null,
        trialDaysRemaining,
        hasActiveSubscription,
        onboardingComplete: org.onboardingComplete,
      });
    } catch (err) {
      next(err);
    }
  },
);
const MAX_ONBOARDING_IMPORT_BYTES = 100 * 1024 * 1024;

// Public preview of an invitation link (never exposes tokenHash or internal IDs)
router.get("/onboarding/invitations/:token", async (req, res, next) => {
  try {
    const rawToken = String(req.params.token ?? "").trim();
    if (!rawToken) {
      res.status(400).json({ error: "Invitation token is required." });
      return;
    }

    const tokenHash = hashInviteToken(rawToken);
    const [row] = await db
      .select({
        id: organizationInvitationsTable.id,
        email: organizationInvitationsTable.email,
        role: organizationInvitationsTable.role,
        team: organizationInvitationsTable.team,
        seatRole: organizationInvitationsTable.seatRole,
        invitedByName: organizationInvitationsTable.invitedByName,
        status: organizationInvitationsTable.status,
        expiresAt: organizationInvitationsTable.expiresAt,
        organizationName: organizationsTable.name,
        organizationSlug: organizationsTable.slug,
      })
      .from(organizationInvitationsTable)
      .innerJoin(
        organizationsTable,
        eq(organizationInvitationsTable.organizationId, organizationsTable.id),
      )
      .where(eq(organizationInvitationsTable.tokenHash, tokenHash))
      .limit(1);

    if (!row) {
      res.status(404).json({ error: "Invitation not found." });
      return;
    }

    const expired = row.expiresAt.getTime() < Date.now();
    res.json({
      organizationName: row.organizationName,
      organizationSlug: row.organizationSlug,
      email: row.email,
      role: row.role,
      team: row.team,
      invitedByName: row.invitedByName ?? "Team Admin",
      status: expired && row.status === "pending" ? "expired" : row.status,
      expiresAt: row.expiresAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

// Self-serve organization creation for authenticated users who don't belong to an org yet
router.post("/onboarding/organization", requireAuth, async (req, res, next) => {
  try {
    const result = await createOnboardingOrganization(req);
    setActiveOrgCookie(res, result.organization.id);
    res.status(201).json({
      organization: {
        id: result.organization.id,
        slug: result.organization.slug,
        name: result.organization.name,
        onboardingComplete: result.organization.onboardingComplete,
        websiteUrl: result.organization.websiteUrl ?? null,
        employeeCount: result.organization.employeeCount ?? null,
        companyAddress: result.organization.companyAddress ?? null,
        phoneNumber: result.organization.phoneNumber ?? null,
        roleCode: result.roleCode,
      },
      facilities: result.facilities,
    });
  } catch (err) {
    if (err instanceof OnboardingInputError) {
      res.status(err.statusCode).json({ error: err.message, ...err.details });
      return;
    }
    next(err);
  }
});

router.post("/onboarding/complete", requireAuth, async (req, res, next) => {
  try {
    const body = req.body as { slug?: unknown };
    const slug = typeof body.slug === "string" ? body.slug.trim() : "";
    if (!slug) {
      res.status(400).json({ error: "Organization slug is required." });
      return;
    }

    const [membership] = await db
      .select({ organizationId: organizationsTable.id })
      .from(organizationMembershipsTable)
      .innerJoin(
        organizationsTable,
        eq(organizationMembershipsTable.organizationId, organizationsTable.id),
      )
      .where(
        and(
          eq(organizationsTable.slug, slug),
          eq(organizationMembershipsTable.userId, req.user!.id),
          inArray(organizationMembershipsTable.role, ["owner", "admin"]),
          eq(organizationMembershipsTable.isActive, true),
        ),
      )
      .limit(1);

    if (!membership) {
      res.status(404).json({ error: "Onboarding organization not found." });
      return;
    }

    const [assistantState] = await db
      .select({
        currentStep: onboardingAssistantStatesTable.currentStep,
        data: onboardingAssistantStatesTable.data,
      })
      .from(onboardingAssistantStatesTable)
      .where(
        and(
          eq(onboardingAssistantStatesTable.userId, req.user!.id),
          eq(onboardingAssistantStatesTable.organizationId, membership.organizationId),
        ),
      )
      .limit(1);
    const requiredPolicies = ["terms_of_use", "gdpr", "ccpa", "own_your_data"];
    if (
      assistantState?.currentStep !== "complete" ||
      !requiredPolicies.every((policy) => assistantState.data.acceptedPolicies?.includes(policy)) ||
      !assistantState.data.policyAcceptedAt
    ) {
      res.status(409).json({
        error: "Review and accept the Terms of Use, GDPR notice, CCPA notice, and Own Your Data policy before finishing onboarding.",
      });
      return;
    }

    const [organization] = await db
      .update(organizationsTable)
      .set({ onboardingComplete: true, updatedAt: new Date() })
      .where(eq(organizationsTable.id, membership.organizationId))
      .returning({ slug: organizationsTable.slug });

    setActiveOrgCookie(res, membership.organizationId);

    res.json({ completed: true, slug: organization!.slug });
  } catch (err) {
    next(err);
  }
});

// Accept an invitation as the signed-in user
router.post("/onboarding/invitations/:token/accept", requireAuth, async (req, res, next) => {
  try {
    const user = req.user!;
    const rawToken = String(req.params.token ?? "").trim();
    const tokenHash = hashInviteToken(rawToken);

    const [invite] = await db
      .select()
      .from(organizationInvitationsTable)
      .where(eq(organizationInvitationsTable.tokenHash, tokenHash))
      .limit(1);

    if (!invite) {
      res.status(404).json({ error: "Invitation not found." });
      return;
    }
    const acceptanceError = invitationAcceptanceError(invite, user.email);
    if (acceptanceError) {
      res.status(acceptanceError.status).json({ error: acceptanceError.error });
      return;
    }

    const profile = parseConfirmedInviteeProfile(req.body);
    if (!profile.ok) {
      res.status(400).json({ error: profile.error });
      return;
    }

    // Enforce 1 email = 1 org/tenant: block joining a second, different organization
    const existingOrg = await findExistingActiveOrgForUser(user.id, user.email);
    if (existingOrg && existingOrg.organizationId !== invite.organizationId) {
      res.status(409).json({
        error: `This email is already associated with ${existingOrg.organizationName}. Each email address can belong to only one organization.`,
        existingOrganizationId: existingOrg.organizationId,
        existingOrganizationName: existingOrg.organizationName,
      });
      return;
    }

    await ensureInvitationMembership(invite, user, profile.value);

    await db
      .update(organizationInvitationsTable)
      .set({ status: "accepted", acceptedAt: new Date() })
      .where(eq(organizationInvitationsTable.id, invite.id));

    const [org] = await db
      .select()
      .from(organizationsTable)
      .where(eq(organizationsTable.id, invite.organizationId))
      .limit(1);

    setActiveOrgCookie(res, invite.organizationId);

    res.json({
      accepted: true,
      organization: org ? { id: org.id, slug: org.slug, name: org.name } : null,
    });
  } catch (err) {
    next(err);
  }
});

function makeCodeSegment(input: string, length: number, fallback: string): string {
  const cleaned = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return (cleaned || fallback).slice(0, length).padEnd(Math.min(length, 3), "X");
}

type OnboardingTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const ONBOARDING_CLASS_CODES: Record<string, string> = {
  granite: "GRA", quartzite: "QTE", marble: "MRB", dolomite: "DOL", quartz: "QTZ",
  "engineered quartz": "QTZ", soapstone: "SOA", onyx: "ONX", travertine: "TRV",
  limestone: "LIM", sandstone: "SND", slate: "SLT", schist: "SCH", porcelain: "PRC",
};
const ONBOARDING_FINISH_CODES: Record<string, string> = {
  polished: "POL", honed: "HON", leathered: "LTH", satin: "SAT", brushed: "BRS",
  flamed: "FLM", "river washed": "RIV", "river-washed": "RIV",
};

function materialCodes(item: AuditedInventoryItem) {
  const classId = ONBOARDING_CLASS_CODES[item.stoneClassName.trim().toLowerCase()]
    ?? makeCodeSegment(item.stoneClassName, 3, "NAT");
  const speciesId = makeCodeSegment(item.speciesName, 3, "SPE");
  const finishId = ONBOARDING_FINISH_CODES[item.finishName.trim().toLowerCase()]
    ?? makeCodeSegment(item.finishName, 3, "POL");
  return { classId, speciesId, finishId, materialOrderCode: buildMaterialOrderCode("ONB", buildMaterialCode(classId, speciesId, finishId)) };
}

async function ensureOnboardingBirthstone(
  tx: OnboardingTransaction,
  organizationId: number,
  supplierName: string,
  item: AuditedInventoryItem,
  codes: ReturnType<typeof materialCodes>,
): Promise<{ row: typeof birthstonesTable.$inferSelect; created: boolean }> {
  const unitSqFt = Math.round(((item.lengthIn * item.widthIn) / 144) * 100) / 100;
  const defaultPricePerSqFt = item.salesQuotePrice != null && unitSqFt > 0
    ? Math.round((item.salesQuotePrice / unitSqFt) * 100) / 100
    : 45;
  await ensureMaterialCatalogEntry(tx, {
    organizationId,
    stoneSupplierId: "ONB",
    supplierName: item.supplierName || supplierName,
    stoneClassId: codes.classId,
    stoneClassName: item.stoneClassName,
    stoneSpeciesId: codes.speciesId,
    stoneSpeciesName: item.speciesName,
    stoneFinishId: codes.finishId,
    stoneFinishName: item.finishName,
    defaultPricePerSqFt,
  });
  const [existing] = await tx.select().from(birthstonesTable).where(and(
    eq(birthstonesTable.organizationId, organizationId),
    eq(birthstonesTable.birthstoneCode, codes.materialOrderCode),
  )).limit(1);
  if (existing) return { row: existing, created: false };
  const [inserted] = await tx.insert(birthstonesTable).values({
    organizationId,
    supplierId: "ONB",
    supplierName: item.supplierName || supplierName,
    stoneClassId: codes.classId,
    stoneClassName: item.stoneClassName,
    stoneSpeciesId: codes.speciesId,
    stoneSpeciesName: item.speciesName,
    stoneFinishId: codes.finishId,
    stoneFinishName: item.finishName,
    birthstoneCode: codes.materialOrderCode,
    defaultPricePerSqFt,
  }).returning();
  if (!inserted) throw new Error("Could not create the onboarding material record.");
  return { row: inserted, created: true };
}

async function createOnboardingMaterialOrder(tx: OnboardingTransaction, args: {
  organizationId: number;
  item: AuditedInventoryItem;
  whId: 1 | 2;
  targetDen: string;
  targetStage: 7 | 14;
  dateStamp: string;
  orderId: number;
  physicalContainerId: number;
  batchContainerId: string;
  orderOrdinal: number;
  sequence: number;
  materialOrderCode: string;
  birthstoneId: number;
}) {
  const qbrContainerId = buildMaterialOrderId(args.orderOrdinal, args.sequence, args.materialOrderCode);
  const [container] = await tx.insert(containersTable).values({
    organizationId: args.organizationId,
    orderId: args.orderId,
    containerNumber: `${args.batchContainerId}-${String(args.sequence).padStart(3, "0")}`,
    vendorInvoiceNumber: `ONB-AUDIT-${args.dateStamp}`,
    birthstoneId: args.birthstoneId,
    qbrContainerId,
    whId: args.whId,
    denCode: args.targetDen,
    movementStage: args.targetStage,
    status: 1,
  }).returning();
  if (!container) throw new Error("Could not create the onboarding container.");
  const [materialOrder] = await tx.insert(materialOrdersTable).values({
    organizationId: args.organizationId,
    orderRowId: args.orderId,
    physicalContainerRowId: args.physicalContainerId,
    materialOrderId: qbrContainerId,
    materialOrderCode: args.materialOrderCode,
    bundleCount: 1,
    slabCount: args.item.slabCount,
    status: 1,
    legacyContainerRowId: container.id,
  }).returning();
  if (!materialOrder) throw new Error("Could not create the onboarding material order.");
  return { container, materialOrder, qbrContainerId };
}

async function insertOnboardingSlab(tx: OnboardingTransaction, args: {
  organizationId: number;
  item: AuditedInventoryItem;
  whId: 1 | 2;
  targetDen: string;
  targetStage: 7 | 14;
  bundleId: number;
  containerId: number;
  materialOrderId: number;
  birthstoneId: number;
  qbrBundleId: string;
  slabSeq: number;
}) {
  const detail = args.item.slabDetails?.[args.slabSeq - 1];
  const slabWidth = detail?.lengthIn ?? args.item.lengthIn;
  const slabHeight = detail?.widthIn ?? args.item.widthIn;
  const slabSqFt = Math.round(((slabWidth * slabHeight) / 144) * 100) / 100;
  await tx.insert(slabsTable).values({
    organizationId: args.organizationId,
    bundleId: args.bundleId,
    containerId: args.containerId,
    materialOrderRowId: args.materialOrderId,
    birthstoneId: args.birthstoneId,
    slabSeq: args.slabSeq,
    qbrSlabId: `${args.qbrBundleId}.${args.slabSeq}`,
    qbrRightRef: `${args.qbrBundleId}.${args.slabSeq}`,
    slabNo: detail?.slabNo ?? String(args.slabSeq),
    slabWidth,
    slabHeight,
    slabSqft: slabSqFt,
    slabSetRetailPrice: args.item.salesQuotePrice,
    externalImageUrl: detail?.imageUrl ?? args.item.imageUrls?.[0] ?? null,
    whId: args.whId,
    denCode: args.targetDen,
    originalDenCode: args.targetDen,
    movementStage: args.targetStage,
    status: 1,
  });
}

async function createOnboardingSlabs(tx: OnboardingTransaction, args: {
  organizationId: number;
  item: AuditedInventoryItem;
  whId: 1 | 2;
  targetDen: string;
  targetStage: 7 | 14;
  bundleId: number;
  containerId: number;
  materialOrderId: number;
  birthstoneId: number;
  qbrBundleId: string;
}): Promise<number> {
  for (let slabSeq = 1; slabSeq <= args.item.slabCount; slabSeq += 1) {
    await insertOnboardingSlab(tx, { ...args, slabSeq });
  }
  return args.item.slabCount;
}

async function createOnboardingBundleAndSlabs(tx: OnboardingTransaction, args: {
  organizationId: number;
  item: AuditedInventoryItem;
  whId: 1 | 2;
  targetDen: string;
  targetStage: 7 | 14;
  orderId: number;
  materialOrderId: number;
  containerId: number;
  birthstoneId: number;
  qbrContainerId: string;
  sequence: number;
}): Promise<number> {
  const qbrBundleId = `${args.qbrContainerId}.1`;
  const [bundle] = await tx.insert(bundlesTable).values({
    organizationId: args.organizationId,
    orderId: args.orderId,
    containerId: args.containerId,
    materialOrderRowId: args.materialOrderId,
    bundleSeq: 1,
    qbrBundleId,
    qbrLeftRef: `${args.qbrContainerId}.1`,
    supplierBundleCode: args.item.bundleCode || `ONB-${args.sequence}`,
    supplierBlockCode: args.item.blockCode || null,
    externalImageUrl: args.item.imageUrls?.[0] ?? null,
    whId: args.whId,
    denCode: args.targetDen,
    movementStage: args.targetStage,
    status: 1,
  }).returning();
  if (!bundle) throw new Error("Could not create the onboarding bundle.");
  return createOnboardingSlabs(tx, {
    ...args,
    bundleId: bundle.id,
    qbrBundleId,
  });
}

async function seedOnboardingItem(tx: OnboardingTransaction, args: {
  organizationId: number;
  supplierName: string;
  item: AuditedInventoryItem;
  whId: 1 | 2;
  targetDen: string;
  targetStage: 7 | 14;
  dateStamp: string;
  orderId: number;
  physicalContainerId: number;
  batchContainerId: string;
  orderOrdinal: number;
  sequence: number;
}): Promise<{ birthstoneCreated: boolean; slabCount: number }> {
  const codes = materialCodes(args.item);
  const birthstone = await ensureOnboardingBirthstone(
    tx, args.organizationId, args.supplierName, args.item, codes,
  );
  const rows = await createOnboardingMaterialOrder(tx, {
    ...args,
    materialOrderCode: codes.materialOrderCode,
    birthstoneId: birthstone.row.id,
  });
  const slabCount = await createOnboardingBundleAndSlabs(tx, {
    ...args,
    materialOrderId: rows.materialOrder.id,
    containerId: rows.container.id,
    birthstoneId: birthstone.row.id,
    qbrContainerId: rows.qbrContainerId,
  });
  return { birthstoneCreated: birthstone.created, slabCount };
}

type InventoryAuditInput = {
  normalizedUrl: string;
  suppliedContent: string;
  sourceName: string;
  consent?: unknown;
};

function parseInventoryAuditInput(body: {
  url?: unknown;
  content?: unknown;
  sourceName?: unknown;
  consent?: unknown;
}): ParseResult<InventoryAuditInput> {
  const rawUrl = typeof body.url === "string" ? body.url.trim() : "";
  const suppliedContent = typeof body.content === "string" ? body.content.trim() : "";
  const sourceName = typeof body.sourceName === "string" ? body.sourceName.trim().slice(0, 120) : "";
  if (!rawUrl && !suppliedContent) {
    return { ok: false, status: 400, error: "Enter a public inventory URL or upload/paste an inventory export." };
  }
  if (Buffer.byteLength(suppliedContent, "utf8") > MAX_ONBOARDING_IMPORT_BYTES) {
    return { ok: false, status: 413, error: "Inventory imports can be up to 100 MB." };
  }
  if (!rawUrl) return { ok: true, value: { normalizedUrl: "", suppliedContent, sourceName, consent: body.consent } };
  const urlCheck = validatePublicInventoryUrl(rawUrl);
  if (!urlCheck.ok) return { ok: false, status: 400, error: urlCheck.error };
  return { ok: true, value: { normalizedUrl: urlCheck.url, suppliedContent, sourceName, consent: body.consent } };
}

async function runSlabWareAudit(
  normalizedUrl: string,
  warn: (message: string) => void,
): Promise<SlabWareOnboardingResult | null> {
  if (!normalizedUrl || !new URL(normalizedUrl).hostname.toLowerCase().endsWith(".slabware.com")) return null;
  try {
    return await runSlabWareOnboardingScript(normalizedUrl);
  } catch {
    warn("Deterministic SlabWare onboarding script failed");
    return null;
  }
}

async function fetchAuditText(
  normalizedUrl: string,
  suppliedContent: string,
  scriptAudit: SlabWareOnboardingResult | null,
): Promise<{ pageTitle: string; text: string }> {
  const fetched = await fetchInventoryHtml(normalizedUrl, suppliedContent);
  if (!fetched.ok && !scriptAudit) throw new OnboardingInputError(fetched.error, 422, { code: fetched.code });
  const html = fetched.ok ? fetched.html : "";
  if (isEmptyDynamicInventoryShell(html) && !scriptAudit) {
    throw new OnboardingInputError(
      "This page source only contains inventory filters; its live slab list loads separately in the browser. Upload a SlabWare inventory CSV/export or paste the rendered slab rows instead.",
      422,
      { code: "INVENTORY_SOURCE_IS_DYNAMIC_SHELL" },
    );
  }
  const extracted = extractPageTextForAudit(html);
  if (extracted.text.length < 40 && !scriptAudit) {
    throw new OnboardingInputError(
      "The inventory source returned almost no readable text. Upload a CSV export or paste the inventory text below so Claude can audit it.",
      422,
    );
  }
  return extracted;
}

async function auditClaudeSections(
  args: {
    organizationId: number;
    actorId: string;
    chunks: string[];
    source: string;
    pageTitle: string;
  },
  scriptAudit: SlabWareOnboardingResult | null,
  log: { info: (data: object, message: string) => void; warn: (data: object, message: string) => void },
): Promise<ReturnType<typeof normalizeAuditedInventoryItems>> {
  if (args.chunks.length === 0) return [];
  try {
    return await auditInventorySections({
      ...args,
      onProgress: (completed, total) => log.info({ completed, total }, "Onboarding inventory audit section completed"),
    });
  } catch (error) {
    if (!scriptAudit) throw error;
    log.warn({ code: "CLAUDE_AUDIT_FELL_BACK_TO_SLABWARE_SCRIPT" }, "Claude inventory audit failed; using the deterministic SlabWare report");
    return [];
  }
}

function combineInventoryAudits(
  claudeItems: ReturnType<typeof normalizeAuditedInventoryItems>,
  scriptAudit: SlabWareOnboardingResult | null,
  chunks: string[],
): { items: ReturnType<typeof normalizeAuditedInventoryItems>; summary: string } {
  const scriptItems = scriptAudit ? normalizeAuditedInventoryItems(scriptAudit.items) : [];
  if (claudeItems.length === 0 && scriptItems.length === 0) {
    throw new OnboardingInputError(
      "No inventory rows could be verified. Try a public inventory page, upload a spreadsheet, or paste an export.",
      422,
    );
  }
  const items = scriptItems.length > 0
    ? scriptItems.map((item) => {
        const match = claudeItems.find((candidate) =>
          candidate.speciesName.toLocaleLowerCase() === item.speciesName.toLocaleLowerCase()
          && candidate.finishName.toLocaleLowerCase() === item.finishName.toLocaleLowerCase(),
        );
        return { ...item, stoneClassName: match?.stoneClassName ?? item.stoneClassName, facilityWhId: 1 as const };
      })
    : claudeItems;
  const claudeCount = claudeItems.reduce((sum, item) => sum + item.slabCount, 0);
  const scriptCount = scriptAudit?.verification.slabCount ?? 0;
  const countNote = scriptAudit && claudeItems.length > 0 && claudeCount !== scriptCount
    ? ` Count check needs review: Claude grouped ${claudeCount} slabs while the script found ${scriptCount}.`
    : "";
  const scriptNote = scriptAudit
    ? ` SlabWare script: ${scriptAudit.verification.bundleCount} bundles, ${scriptCount} unique slab records, ID checksum ${scriptAudit.verification.slabIdChecksum}; ${scriptAudit.verification.countMismatches.length} bundle count discrepancy(s).`
    : "";
  const summary = scriptAudit
    ? `AI review found ${claudeItems.length} material group(s); the deterministic SlabWare script found ${items.length} groups and ${scriptCount} slabs.${scriptNote}${countNote}`
    : `Audited ${chunks.length} inventory section(s) and found ${items.length} distinct stone item(s).`;
  return { items, summary };
}

async function requireSavedInventoryConsent(
  request: Parameters<typeof requireAuth>[0],
  organizationId: number,
  consent: unknown,
): Promise<void> {
  const [state] = await db.select({ data: onboardingAssistantStatesTable.data })
    .from(onboardingAssistantStatesTable)
    .where(and(
      eq(onboardingAssistantStatesTable.userId, request.user!.id),
      eq(onboardingAssistantStatesTable.organizationId, organizationId),
    ))
    .limit(1);
  if (consent !== true || state?.data.inventoryConsent !== true) {
    throw new OnboardingInputError(
      "Give and save inventory-sharing consent before collecting or reviewing inventory data.",
      409,
    );
  }
}

async function auditWithClaudeAndRecord(args: {
  request: Parameters<typeof requireAuth>[0];
  organizationId: number;
  quotaAllowed: boolean;
  scriptAudit: SlabWareOnboardingResult | null;
  chunks: string[];
  input: InventoryAuditInput;
  pageTitle: string;
}): Promise<ReturnType<typeof normalizeAuditedInventoryItems>> {
  if (!args.quotaAllowed) return [];
  const items = await auditClaudeSections({
    organizationId: args.organizationId,
    actorId: args.request.user!.id,
    chunks: args.chunks,
    source: args.input.normalizedUrl || args.input.sourceName || "the supplied inventory export",
    pageTitle: args.pageTitle,
  }, args.scriptAudit, args.request.log);
  if (items.length > 0) {
    await recordUsageEvent(
      args.organizationId,
      "ai_onboarding_audit",
      1,
      args.input.normalizedUrl || args.input.sourceName || "uploaded inventory export",
    );
  }
  return items;
}

async function runOnboardingInventoryAudit(args: {
  request: Parameters<typeof requireAuth>[0];
  input: InventoryAuditInput;
}): Promise<Record<string, unknown>> {
  const { request, input } = args;
  const organizationId = getTenantOrgId(request);
  await requireSavedInventoryConsent(request, organizationId, input.consent);
  const scriptAudit = await runSlabWareAudit(input.normalizedUrl, (message) => {
    request.log.warn({ code: "SLABWARE_SCRIPT_UNAVAILABLE" }, message);
  });
  const quota = await checkAiIngestQuota(organizationId, 1);
  if (!quota.allowed && !scriptAudit) {
    throw new OnboardingInputError(quota.error ?? "The inventory audit quota is unavailable.", 402, { code: quota.code });
  }
  const { pageTitle, text } = await fetchAuditText(input.normalizedUrl, input.suppliedContent, scriptAudit);
  const chunks = splitInventoryAuditText(text);
  const claudeItems = await auditWithClaudeAndRecord({
    request, organizationId, quotaAllowed: quota.allowed, scriptAudit, chunks, input, pageTitle,
  });
  const { items, summary } = combineInventoryAudits(claudeItems, scriptAudit, chunks);
  return {
    sourceUrl: input.normalizedUrl || null,
    sourceName: input.sourceName || null,
    pageTitle: pageTitle || (scriptAudit ? "SlabWare Public Inventory" : ""),
    summary,
    items,
    verification: scriptAudit?.verification ?? null,
  };
}

type InventoryFetchResult =
  | { ok: true; html: string }
  | { ok: false; error: string; code: string };

type SlabWareOnboardingResult = {
  summary: string;
  items: unknown[];
  verification: {
    bundleCount: number;
    slabCount: number;
    uniqueSlabIds: number;
    slabIdChecksum: number;
    listedSlabCount: number;
    countMismatches: Array<{ bundleId: number; listed: number; captured: number }>;
  };
};

async function runSlabWareOnboardingScript(url: string): Promise<SlabWareOnboardingResult> {
  const parsedUrl = new URL(url);
  if (
    parsedUrl.protocol !== "https:" ||
    parsedUrl.port ||
    parsedUrl.username ||
    parsedUrl.password ||
    !parsedUrl.hostname.toLowerCase().endsWith(".slabware.com")
  ) {
    throw new Error("The deterministic SlabWare script only supports public SlabWare portals.");
  }
  await resolvePublicAddress(parsedUrl.hostname);
  const scriptPath = resolve(process.cwd(), "scripts/slabware_inventory.py");
  const { stdout } = await execFileAsync(
    "python3",
    [scriptPath, url, "--onboarding-json"],
    { timeout: 180_000, maxBuffer: 20 * 1024 * 1024 },
  );
  const parsed = JSON.parse(stdout.trim()) as SlabWareOnboardingResult;
  if (!Array.isArray(parsed.items) || !parsed.verification) {
    throw new Error("The SlabWare script returned an invalid inventory report.");
  }
  return parsed;
}

async function fetchInventoryHtml(
  normalizedUrl: string,
  suppliedContent: string,
): Promise<InventoryFetchResult> {
  if (suppliedContent) return { ok: true, html: suppliedContent };
  try {
    const response = await fetchPublicText(normalizedUrl, {
      timeoutMs: 60_000,
      maxBytes: 10_000_000,
      maxRedirects: 3,
      userAgent: "etch-inventory-auditor/1.0 (+https://etch.rocks)",
      headers: {
        accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
      },
    });
    if (response.statusCode < 200 || response.statusCode >= 300) {
      const blocked = response.statusCode === 401 || response.statusCode === 403;
      return {
        ok: false,
        error: blocked
          ? `The inventory site blocked automated access (HTTP ${response.statusCode}). Download its CSV inventory export and upload it here, or paste the inventory text below.`
          : `Could not fetch ${normalizedUrl} (HTTP ${response.statusCode}). Verify the page is publicly accessible, or upload its CSV export below.`,
        code: blocked ? "INVENTORY_SITE_BLOCKED" : "INVENTORY_FETCH_FAILED",
      };
    }
    return { ok: true, html: response.text };
  } catch (error) {
    return {
      ok: false,
      error: `Could not reach ${normalizedUrl}: ${error instanceof Error ? error.message : "network timeout"}. Upload a CSV inventory export or paste the inventory text below instead.`,
      code: "INVENTORY_FETCH_FAILED",
    };
  }
}

// Claude audits a new tenant's public inventory URL and returns an editable review table
router.post(
  "/onboarding/audit-public-inventory",
  requireAuth,
  requireTenant,
  tenantRlsContextMiddleware,
  requireActiveTrialForWrites,
  async (req, res, next) => {
    try {
      const body = req.body as { url?: unknown; content?: unknown; sourceName?: unknown; consent?: unknown };
      const inputResult = parseInventoryAuditInput(body);
      if (!inputResult.ok) {
        res.status(inputResult.status ?? 400).json({ error: inputResult.error });
        return;
      }
      const result = await runOnboardingInventoryAudit({ request: req, input: inputResult.value });
      res.json(result);
    } catch (err) {
      if (err instanceof OnboardingInputError) {
        res.status(err.statusCode).json({ error: err.message, ...err.details });
        return;
      }
      next(err);
    }
  },
);

// Commit approved audited inventory into Den 2.0.2 (Stage 14 · Retail Storefront Hold-In)
router.post(
  "/onboarding/seed-inventory",
  requireAuth,
  requireTenant,
  tenantRlsContextMiddleware,
  requireActiveTrialForWrites,
  async (req, res, next) => {
    try {
      const orgId = getTenantOrgId(req);
      const body = req.body as {
        sourceUrl?: unknown;
        items?: unknown[];
      };

      const items = normalizeAuditedInventoryItems(Array.isArray(body.items) ? body.items : [])
        .map((item) => ({ ...item, facilityWhId: item.facilityWhId ?? 1 }));
      if (items.length === 0) {
        res.status(400).json({ error: "Approve at least one stone item to seed into Site 1 or Site 2 Hold-in." });
        return;
      }

      const [assistantState] = await db
        .select()
        .from(onboardingAssistantStatesTable)
        .where(
          and(
            eq(onboardingAssistantStatesTable.userId, req.user!.id),
            eq(onboardingAssistantStatesTable.organizationId, orgId),
          ),
        )
        .limit(1);
      if (assistantState?.data.inventoryConsent !== true || assistantState.data.reviewApproved !== true) {
        res.status(409).json({ error: "Save inventory consent and confirm the reviewed rows before importing." });
        return;
      }
      if (assistantState.data.inventorySeededAt) {
        res.status(409).json({ error: "This reviewed inventory has already been imported." });
        return;
      }

      const totalSlabs = items.reduce((sum, item) => sum + item.slabCount, 0);
      const slabQuota = await checkSlabQuota(orgId, totalSlabs);
      if (!slabQuota.allowed) {
        res.status(402).json({ error: slabQuota.error, code: slabQuota.code });
        return;
      }

      const sourceUrl = typeof body.sourceUrl === "string" ? body.sourceUrl.trim().slice(0, 300) : "";
      const now = new Date();
      const dateStamp = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}${String(now.getUTCDate()).padStart(2, "0")}`;
      const batchToken = String(now.getTime()).slice(-4);
      const result = await db.transaction(async (tx) => {
        // 1. Ensure canonical Onboarding supplier exists for this tenant
        let [supplier] = await tx
          .select()
          .from(suppliersTable)
          .where(
            and(
              eq(suppliersTable.organizationId, orgId),
              eq(suppliersTable.supplierCode, "ONB"),
            ),
          )
          .limit(1);

        if (!supplier) {
          const [insertedSupplier] = await tx
            .insert(suppliersTable)
            .values({
              organizationId: orgId,
              supplierCode: "ONB",
              name: "Onboarding Inventory Audit",
              notes: sourceUrl ? `Seeded from public inventory page: ${sourceUrl}` : "Seeded during trial onboarding",
            })
            .returning();
          supplier = insertedSupplier!;
        }

        let seededBirthstones = 0;
        let seededBundles = 0;
        let seededSlabs = 0;

        const existingOrders = await tx
          .select({ orderCode: ordersTable.orderCode })
          .from(ordersTable)
          .where(and(eq(ordersTable.organizationId, orgId), eq(ordersTable.supplierCode, "ONB")));
        const existingOrderCodes = existingOrders.map((row) => row.orderCode);
        const batchContainerIds: string[] = [];
        const batchOrderIds: number[] = [];

        for (const whId of [1, 2] as const) {
          const siteItems = items.filter((item) => item.facilityWhId === whId);
          if (siteItems.length === 0) continue;
          const targetDen = `${whId}.0.2`;
          const targetStage: 7 | 14 = whId === 1 ? 7 : 14;
          const orderOrdinal = nextOrderOrdinalForYear(existingOrderCodes, now);
          const batchOrderCode = `${orderOrdinal}.${siteItems.length}.ONB`;
          const batchContainerId = `ONBU${batchToken}${String(orderOrdinal % 1000).padStart(3, "0")}`;
          batchContainerIds.push(batchContainerId);
          const [parentOrder] = await tx
            .insert(ordersTable)
            .values({
              organizationId: orgId,
              orderCode: batchOrderCode,
              supplierId: supplier.id,
              supplierCode: "ONB",
              supplierName: supplier.name,
              containerNumber: batchContainerId,
              denCode: targetDen,
              movementStage: targetStage,
              status: 1,
            })
            .returning();
          batchOrderIds.push(parentOrder!.id);
          const [physicalContainer] = await tx
            .insert(physicalContainersTable)
            .values({
              organizationId: orgId,
              orderRowId: parentOrder!.id,
              containerId: batchContainerId,
              vendorInvoiceNumber: `ONB-AUDIT-${dateStamp}`,
              denCode: targetDen,
              movementStage: targetStage,
              status: 1,
            })
            .returning();

          for (let idx = 0; idx < siteItems.length; idx += 1) {
            const seededItem = await seedOnboardingItem(tx, {
              organizationId: orgId,
              supplierName: supplier.name,
              item: siteItems[idx]!,
              whId,
              targetDen,
              targetStage,
              dateStamp,
              orderId: parentOrder!.id,
              physicalContainerId: physicalContainer!.id,
              batchContainerId,
              orderOrdinal,
              sequence: idx + 1,
            });
            if (seededItem.birthstoneCreated) seededBirthstones += 1;
            seededBundles += 1;
            seededSlabs += seededItem.slabCount;
          }
          existingOrderCodes.push(batchOrderCode);
        }

        const seeded = {
          seededBirthstones,
          seededBundles,
          seededSlabs,
          batchContainerIds,
          batchOrderIds,
        };
        const [updatedState] = await tx
          .update(onboardingAssistantStatesTable)
          .set({
            data: {
              ...assistantState!.data,
              inventorySeededAt: new Date().toISOString(),
              inventoryBatchContainerIds: batchContainerIds,
              inventoryBatchOrderIds: batchOrderIds,
            },
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(onboardingAssistantStatesTable.userId, req.user!.id),
              eq(onboardingAssistantStatesTable.organizationId, orgId),
            ),
          )
          .returning();
        if (!updatedState) throw new Error("Could not save the inventory import result.");
        return seeded;
      });

      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },
);

export default router;
