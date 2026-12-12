import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import { findDuplicateOrganizationIdentity } from "../lib/organization-identity";
import { refreshSquareCredentials } from "../lib/squareOAuth";
import { getStripePlatformSecretKey } from "../lib/stripeOAuth";
import {
  db,
  appSettingsTable,
  emailProviderConfigsTable,
  organizationFacilitiesTable,
  organizationsTable,
  paymentProviderConfigsTable,
  DEFAULT_ORG_SLUG,
} from "@workspace/db";
import { getTenantActorCode, getTenantOrgId } from "../middlewares/tenantMiddleware";
import {
  addOrganizationFacility,
  deleteOrganizationFacility,
  getOrCreateOrganizationFacilities,
  validateFacilityInput,
  type FacilityUpdateInput,
} from "../lib/facilities";
import {
  PAYMENT_PROVIDER_REGISTRY,
  decryptCredentials,
  encryptCredentials,
  isValidPaymentProviderId,
  listPaymentProviderCatalog,
  maskSecret,
  type DecryptedProviderConfig,
  type PaymentProviderId,
  type ProviderMode,
} from "../lib/payment-providers";

const router: IRouter = Router();

export const DEFAULT_SALES_TAX_RATE_PERCENT = 8.25;
export const DEFAULT_PROCESSING_FEE_PERCENT = 3.0;

export async function getOrCreateAppSettings(organizationId = 1) {
  const [existing] = await db
    .select()
    .from(appSettingsTable)
    .where(
      and(
        eq(appSettingsTable.organizationId, organizationId),
        eq(appSettingsTable.key, "default"),
      ),
    );
  if (existing) return existing;

  const [created] = await db
    .insert(appSettingsTable)
    .values({
      organizationId,
      key: "default",
      salesTaxRatePercent: DEFAULT_SALES_TAX_RATE_PERCENT,
      paymentProcessingFeePercent: DEFAULT_PROCESSING_FEE_PERCENT,
      updatedBy: "SYSTEM",
    })
    .onConflictDoNothing()
    .returning();

  if (created) return created;
  const [reloaded] = await db
    .select()
    .from(appSettingsTable)
    .where(
      and(
        eq(appSettingsTable.organizationId, organizationId),
        eq(appSettingsTable.key, "default"),
      ),
    );
  return reloaded!;
}

function normalizeOptionalHttpUrl(raw: unknown): string | null | "invalid" {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") return "invalid";
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "invalid";
    return parsed.toString();
  } catch {
    return "invalid";
  }
}

router.get("/settings/organization", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const [org] = await db
      .select()
      .from(organizationsTable)
      .where(eq(organizationsTable.id, orgId))
      .limit(1);
    if (!org) {
      res.status(404).json({ error: "Organization not found." });
      return;
    }
    res.json({
      id: org.id,
      slug: org.slug,
      name: org.name,
      logoUrl: org.logoUrl ?? null,
      websiteUrl: org.websiteUrl ?? null,
      employeeCount: org.employeeCount ?? null,
      companyAddress: org.companyAddress ?? null,
      phoneNumber: org.phoneNumber ?? null,
      updatedAt: org.updatedAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

router.patch("/settings/organization", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const body = req.body as {
      name?: unknown;
      logoUrl?: unknown;
      websiteUrl?: unknown;
      employeeCount?: unknown;
      companyAddress?: unknown;
      phoneNumber?: unknown;
    };

    const [current] = await db
      .select()
      .from(organizationsTable)
      .where(eq(organizationsTable.id, orgId))
      .limit(1);
    if (!current) {
      res.status(404).json({ error: "Organization not found." });
      return;
    }

    const nextName =
      body.name !== undefined ? String(body.name).trim() : current.name;
    if (!nextName || nextName.length > 160) {
      res.status(400).json({ error: "Company name must be between 1 and 160 characters." });
      return;
    }

    const nextLogo =
      body.logoUrl !== undefined
        ? normalizeOptionalHttpUrl(body.logoUrl)
        : (current.logoUrl ?? null);
    if (nextLogo === "invalid") {
      res.status(400).json({ error: "Logo URL must be a valid http(s) URL." });
      return;
    }

    const nextWebsite =
      body.websiteUrl !== undefined
        ? normalizeOptionalHttpUrl(body.websiteUrl)
        : (current.websiteUrl ?? null);
    if (nextWebsite === "invalid") {
      res.status(400).json({ error: "Website URL must be a valid http(s) URL." });
      return;
    }
    if (
      await findDuplicateOrganizationIdentity({
        name: nextName,
        websiteUrl: nextWebsite,
        emailDomain: current.ownerEmailDomain,
        excludeOrganizationId: orgId,
      })
    ) {
      res.status(409).json({
        error: "A company with this name already uses the same website or owner email domain.",
      });
      return;
    }

    const nextEmployeeCount =
      body.employeeCount === undefined
        ? current.employeeCount
        : body.employeeCount == null || body.employeeCount === ""
          ? null
          : Number(body.employeeCount);
    if (
      nextEmployeeCount != null &&
      (!Number.isInteger(nextEmployeeCount) || nextEmployeeCount < 1 || nextEmployeeCount > 1_000_000)
    ) {
      res.status(400).json({ error: "Employee count must be a whole number between 1 and 1,000,000." });
      return;
    }

    if (
      body.companyAddress !== undefined &&
      body.companyAddress !== null &&
      typeof body.companyAddress !== "string"
    ) {
      res.status(400).json({ error: "Company address must be 500 characters or fewer." });
      return;
    }
    const nextAddress =
      body.companyAddress === undefined
        ? current.companyAddress
        : typeof body.companyAddress === "string"
          ? body.companyAddress.trim() || null
          : null;
    if (nextAddress && nextAddress.length > 500) {
      res.status(400).json({ error: "Company address must be 500 characters or fewer." });
      return;
    }

    if (
      body.phoneNumber !== undefined &&
      body.phoneNumber !== null &&
      typeof body.phoneNumber !== "string"
    ) {
      res.status(400).json({ error: "Phone number must be 60 characters or fewer." });
      return;
    }
    const nextPhone =
      body.phoneNumber === undefined
        ? current.phoneNumber
        : typeof body.phoneNumber === "string"
          ? body.phoneNumber.trim() || null
          : null;
    if (nextPhone && nextPhone.length > 60) {
      res.status(400).json({ error: "Phone number must be 60 characters or fewer." });
      return;
    }

    const [updated] = await db
      .update(organizationsTable)
      .set({
        name: nextName,
        logoUrl: nextLogo,
        websiteUrl: nextWebsite,
        employeeCount: nextEmployeeCount,
        companyAddress: nextAddress,
        phoneNumber: nextPhone,
        updatedAt: new Date(),
      })
      .where(eq(organizationsTable.id, orgId))
      .returning();

    res.json({
      id: updated!.id,
      slug: updated!.slug,
      name: updated!.name,
      logoUrl: updated!.logoUrl ?? null,
      websiteUrl: updated!.websiteUrl ?? null,
      employeeCount: updated!.employeeCount ?? null,
      companyAddress: updated!.companyAddress ?? null,
      phoneNumber: updated!.phoneNumber ?? null,
      updatedAt: updated!.updatedAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

router.get("/settings", async (req, res, next) => {
  try {
    const row = await getOrCreateAppSettings(getTenantOrgId(req));
    res.json({
      salesTaxRatePercent: row.salesTaxRatePercent,
      paymentProcessingFeePercent: row.paymentProcessingFeePercent,
      refundWindowHours: row.refundWindowHours,
      refundWindowConfigured: row.refundWindowConfigured,
      updatedBy: row.updatedBy ?? null,
      updatedAt: row.updatedAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

router.patch("/settings", async (req, res, next) => {
  try {
    const organizationId = getTenantOrgId(req);
    const body = req.body as {
      salesTaxRatePercent?: unknown;
      paymentProcessingFeePercent?: unknown;
      refundWindowHours?: unknown;
      updatedBy?: unknown;
    };

    const current = await getOrCreateAppSettings(organizationId);
    const nextTax =
      body.salesTaxRatePercent !== undefined
        ? Number(body.salesTaxRatePercent)
        : current.salesTaxRatePercent;
    const nextFee =
      body.paymentProcessingFeePercent !== undefined
        ? Number(body.paymentProcessingFeePercent)
        : current.paymentProcessingFeePercent;

    if (!Number.isFinite(nextTax) || nextTax < 0 || nextTax > 100) {
      res.status(400).json({ error: "Sales tax rate must be a percentage between 0 and 100." });
      return;
    }
    if (!Number.isFinite(nextFee) || nextFee < 0 || nextFee > 100) {
      res.status(400).json({ error: "Payment processing fee must be a percentage between 0 and 100." });
      return;
    }
    let nextRefundWindowHours = current.refundWindowHours;
    let refundWindowConfigured = current.refundWindowConfigured;
    if (body.refundWindowHours !== undefined) {
      if (body.refundWindowHours === null) {
        nextRefundWindowHours = null;
      } else if (
        typeof body.refundWindowHours !== "number" ||
        !Number.isInteger(body.refundWindowHours) ||
        body.refundWindowHours < 0 ||
        body.refundWindowHours > 8760
      ) {
        res.status(400).json({ error: "Refund window must be a whole number of hours between 0 and 8760, or null for no refund window." });
        return;
      } else {
        nextRefundWindowHours = body.refundWindowHours;
      }
      refundWindowConfigured = true;
    }

    const updatedBy = getTenantActorCode(req);

    const [updated] = await db
      .update(appSettingsTable)
      .set({
        salesTaxRatePercent: Math.round(nextTax * 1000) / 1000,
        paymentProcessingFeePercent: Math.round(nextFee * 1000) / 1000,
        refundWindowHours: nextRefundWindowHours,
        refundWindowConfigured,
        updatedBy,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(appSettingsTable.organizationId, organizationId),
          eq(appSettingsTable.key, "default"),
        ),
      )
      .returning();

    res.json({
      salesTaxRatePercent: updated!.salesTaxRatePercent,
      paymentProcessingFeePercent: updated!.paymentProcessingFeePercent,
      refundWindowHours: updated!.refundWindowHours,
      refundWindowConfigured: updated!.refundWindowConfigured,
      updatedBy: updated!.updatedBy ?? null,
      updatedAt: updated!.updatedAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

export async function getOrCreatePaymentProviderConfig(
  organizationKey = DEFAULT_ORG_SLUG,
  organizationId = 1,
) {
  const [existing] = await db
    .select()
    .from(paymentProviderConfigsTable)
    .where(eq(paymentProviderConfigsTable.organizationKey, organizationKey));
  if (existing) return existing;

  const [created] = await db
    .insert(paymentProviderConfigsTable)
    .values({
      organizationId,
      organizationKey,
      provider: "manual_cash",
      mode: "sandbox",
      displayName: "Cash / Check / Wire",
      enabled: true,
      updatedBy: "SYSTEM",
    })
    .onConflictDoNothing()
    .returning();

  if (created) return created;
  const [reloaded] = await db
    .select()
    .from(paymentProviderConfigsTable)
    .where(eq(paymentProviderConfigsTable.organizationKey, organizationKey));
  return reloaded!;
}

export async function loadDecryptedPaymentProvider(
  organizationKey = DEFAULT_ORG_SLUG,
  organizationId = 1,
): Promise<DecryptedProviderConfig> {
  const row = await getOrCreatePaymentProviderConfig(organizationKey, organizationId);
  const provider: PaymentProviderId = isValidPaymentProviderId(row.provider)
    ? row.provider
    : "manual_cash";
  const mode: ProviderMode = row.mode === "live" ? "live" : "sandbox";
  let credentials: Record<string, string> = {};
  if (row.encryptedCredentials) {
    try {
      credentials = decryptCredentials(row.encryptedCredentials);
    } catch {
      credentials = {};
    }
  }
  if (provider === "square" && credentials.connectedVia === "oauth") {
    const refreshed = await refreshSquareCredentials(mode, credentials);
    if (refreshed !== credentials) {
      await db.update(paymentProviderConfigsTable).set({
        encryptedCredentials: encryptCredentials(refreshed),
        credentialHint: maskSecret(refreshed.accessToken),
        updatedAt: new Date(),
      }).where(and(
        eq(paymentProviderConfigsTable.id, row.id),
        eq(paymentProviderConfigsTable.organizationId, organizationId),
      ));
      credentials = refreshed;
    }
  }
  return {
    provider,
    mode,
    displayName: row.displayName ?? null,
    accountId: row.accountId ?? null,
    credentials,
    enabled: row.enabled,
  };
}

function serializeProviderConfig(row: typeof paymentProviderConfigsTable.$inferSelect) {
  return {
    organizationKey: row.organizationKey,
    provider: row.provider,
    mode: row.mode,
    displayName: row.displayName ?? null,
    accountId: row.accountId ?? null,
    hasCredentials: Boolean(row.encryptedCredentials),
    credentialHint: row.credentialHint ?? null,
    enabled: row.enabled,
    webhookPath: `/api/webhooks/payments/${row.provider}/${row.organizationKey}`,
    updatedBy: row.updatedBy ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

router.get("/settings/payment-provider", async (req, res, next) => {
  try {
    const orgSlug = req.tenant!.organizationSlug;
    const orgId = req.tenant!.organizationId;
    const row = await getOrCreatePaymentProviderConfig(orgSlug, orgId);
    res.json({
      config: serializeProviderConfig(row),
      catalog: listPaymentProviderCatalog(),
    });
  } catch (err) {
    next(err);
  }
});

router.put("/settings/payment-provider", async (req, res, next) => {
  try {
    const orgSlug = req.tenant!.organizationSlug;
    const orgId = req.tenant!.organizationId;
    const body = req.body as {
      provider?: unknown;
      mode?: unknown;
      displayName?: unknown;
      accountId?: unknown;
      credentials?: unknown;
      enabled?: unknown;
      updatedBy?: unknown;
    };

    const providerRaw = typeof body.provider === "string" ? body.provider.trim() : "";
    if (!isValidPaymentProviderId(providerRaw)) {
      res.status(400).json({ error: "Unsupported payment provider." });
      return;
    }

    const mode: ProviderMode = body.mode === "live" ? "live" : "sandbox";
    const current = await getOrCreatePaymentProviderConfig(orgSlug, orgId);

    let existingCreds: Record<string, string> = {};
    if (current.provider === providerRaw && current.encryptedCredentials) {
      try {
        existingCreds = decryptCredentials(current.encryptedCredentials);
      } catch {
        existingCreds = {};
      }
    }

    const mergedCreds: Record<string, string> = { ...existingCreds };
    if (body.credentials && typeof body.credentials === "object") {
      for (const [k, v] of Object.entries(body.credentials as Record<string, unknown>)) {
        if (typeof v === "string" && v.trim()) {
          mergedCreds[k] = v.trim();
        }
      }
    }
    if (providerRaw === "stripe_connect" && mergedCreds.secretKey) {
      delete mergedCreds.connectedVia;
      delete mergedCreds.stripeScope;
      delete mergedCreds.livemode;
      delete mergedCreds.connectedAt;
    }

    const hasAnyCreds = Object.keys(mergedCreds).length > 0;
    const encryptedCredentials =
      providerRaw === "manual_cash" || !hasAnyCreds ? null : encryptCredentials(mergedCreds);
    const firstSecret = Object.values(mergedCreds)[0] ?? null;
    const credentialHint =
      providerRaw === "manual_cash" || !firstSecret ? null : maskSecret(firstSecret);

    const displayName =
      typeof body.displayName === "string" && body.displayName.trim()
        ? body.displayName.trim()
        : PAYMENT_PROVIDER_REGISTRY[providerRaw].name;
    const accountId =
      typeof body.accountId === "string" && body.accountId.trim() ? body.accountId.trim() : null;
    const enabled = body.enabled !== false;
    const updatedBy = getTenantActorCode(req);

    const [updated] = await db
      .update(paymentProviderConfigsTable)
      .set({
        provider: providerRaw,
        mode,
        displayName,
        accountId,
        encryptedCredentials,
        credentialHint,
        enabled,
        updatedBy,
        updatedAt: new Date(),
      })
      .where(eq(paymentProviderConfigsTable.organizationKey, orgSlug))
      .returning();

    res.json({
      config: serializeProviderConfig(updated!),
      catalog: listPaymentProviderCatalog(),
    });
  } catch (err) {
    next(err);
  }
});

router.post("/settings/payment-provider/test", async (req, res, next) => {
  try {
    const decrypted = await loadDecryptedPaymentProvider(
      req.tenant!.organizationSlug,
      req.tenant!.organizationId,
    );
    const adapter = PAYMENT_PROVIDER_REGISTRY[decrypted.provider];
    const result = await adapter.testConnection(decrypted);
    res.json({
      provider: decrypted.provider,
      providerName: adapter.name,
      ...result,
    });
  } catch (err) {
    next(err);
  }
});

const VALID_EMAIL_PROVIDERS = new Set(["workspace_gmail", "resend", "postmark"]);

async function getOrCreateEmailProviderConfig(organizationSlug: string, organizationId: number) {
  const [existing] = await db
    .select()
    .from(emailProviderConfigsTable)
    .where(eq(emailProviderConfigsTable.organizationId, organizationId))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(emailProviderConfigsTable)
    .values({
      organizationId,
      organizationKey: organizationSlug,
      provider: "workspace_gmail",
      enabled: true,
    })
    .returning();
  return created!;
}

function serializeEmailProviderConfig(row: typeof emailProviderConfigsTable.$inferSelect) {
  return {
    organizationKey: row.organizationKey,
    provider: row.provider,
    fromName: row.fromName ?? "",
    fromEmail: row.fromEmail ?? "",
    replyToEmail: row.replyToEmail ?? "",
    hasCredentials: Boolean(row.encryptedCredentials),
    credentialHint: row.credentialHint ?? null,
    enabled: row.enabled,
    updatedBy: row.updatedBy ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

router.get("/settings/email-provider", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const orgSlug = req.tenant?.organizationSlug ?? DEFAULT_ORG_SLUG;
    const row = await getOrCreateEmailProviderConfig(orgSlug, orgId);
    res.json(serializeEmailProviderConfig(row));
  } catch (err) {
    next(err);
  }
});

router.put("/settings/email-provider", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const orgSlug = req.tenant?.organizationSlug ?? DEFAULT_ORG_SLUG;
    const body = req.body as {
      provider?: unknown;
      fromName?: unknown;
      fromEmail?: unknown;
      replyToEmail?: unknown;
      apiKey?: unknown;
      serverToken?: unknown;
      enabled?: unknown;
    };

    const provider = typeof body.provider === "string" ? body.provider.trim() : "";
    if (!VALID_EMAIL_PROVIDERS.has(provider)) {
      res.status(400).json({ error: "Unsupported email provider. Choose workspace_gmail, resend, or postmark." });
      return;
    }

    const current = await getOrCreateEmailProviderConfig(orgSlug, orgId);
    let existingCreds: Record<string, string> = {};
    if (current.provider === provider && current.encryptedCredentials) {
      try {
        existingCreds = decryptCredentials(current.encryptedCredentials);
      } catch {
        existingCreds = {};
      }
    }

    const mergedCreds: Record<string, string> = { ...existingCreds };
    if (typeof body.apiKey === "string" && body.apiKey.trim()) {
      mergedCreds.apiKey = body.apiKey.trim();
    }
    if (typeof body.serverToken === "string" && body.serverToken.trim()) {
      mergedCreds.serverToken = body.serverToken.trim();
    }

    const hasCreds = Object.keys(mergedCreds).length > 0;
    const encryptedCredentials =
      provider === "workspace_gmail" || !hasCreds ? null : encryptCredentials(mergedCreds);
    const firstSecret = mergedCreds.apiKey ?? mergedCreds.serverToken ?? null;
    const credentialHint =
      provider === "workspace_gmail" || !firstSecret ? null : maskSecret(firstSecret);

    const fromName = typeof body.fromName === "string" && body.fromName.trim() ? body.fromName.trim() : null;
    const fromEmail = typeof body.fromEmail === "string" && body.fromEmail.trim() ? body.fromEmail.trim() : null;
    const replyToEmail =
      typeof body.replyToEmail === "string" && body.replyToEmail.trim() ? body.replyToEmail.trim() : null;

    const [updated] = await db
      .update(emailProviderConfigsTable)
      .set({
        provider,
        fromName,
        fromEmail,
        replyToEmail,
        encryptedCredentials,
        credentialHint,
        enabled: body.enabled !== false,
        updatedBy: getTenantActorCode(req),
        updatedAt: new Date(),
      })
      .where(eq(emailProviderConfigsTable.organizationId, orgId))
      .returning();

    res.json(serializeEmailProviderConfig(updated!));
  } catch (err) {
    next(err);
  }
});

function serializeFacility(f: Awaited<ReturnType<typeof getOrCreateOrganizationFacilities>>[number]) {
  return {
    id: f.id,
    whId: f.whId,
    siteKey: f.siteKey,
    sortOrder: f.sortOrder,
    code: f.code,
    name: f.name,
    zoneCount: f.zoneCount,
    baysPerZone: f.baysPerZone,
    isShowroom: f.isShowroom,
    updatedAt: f.updatedAt.toISOString(),
  };
}

router.get("/settings/facilities", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const facilities = await getOrCreateOrganizationFacilities(orgId, req.tenant?.organizationName);
    res.json({
      facilities: facilities.map(serializeFacility),
    });
  } catch (err) {
    next(err);
  }
});

router.post("/settings/facilities", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const body = req.body as {
      whId?: number;
      code?: string;
      name?: string;
      zoneCount?: number;
      baysPerZone?: number;
    };
    if (body.whId !== 1 && body.whId !== 2) {
      res.status(400).json({ error: "Facility whId must be 1 (Warehouse) or 2 (Retail Storefront)." });
      return;
    }
    const result = await addOrganizationFacility(
      orgId,
      {
        whId: body.whId,
        code: body.code,
        name: body.name,
        zoneCount: body.zoneCount,
        baysPerZone: body.baysPerZone,
      },
      req.tenant?.organizationName,
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json({
      facilities: result.facilities.map(serializeFacility),
    });
  } catch (err) {
    next(err);
  }
});

router.put("/settings/facilities", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const body = req.body as { facilities?: FacilityUpdateInput[] };
    if (!Array.isArray(body.facilities) || body.facilities.length === 0) {
      res.status(400).json({ error: "Provide at least one facility to update." });
      return;
    }

    const validated = [];
    for (const item of body.facilities) {
      const check = validateFacilityInput(item);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      validated.push(check.value);
    }

    await getOrCreateOrganizationFacilities(orgId, req.tenant?.organizationName);
    for (const fac of validated) {
      const targetWhere =
        fac.id != null
          ? and(
              eq(organizationFacilitiesTable.organizationId, orgId),
              eq(organizationFacilitiesTable.id, fac.id),
            )
          : and(
              eq(organizationFacilitiesTable.organizationId, orgId),
              eq(organizationFacilitiesTable.whId, fac.whId),
            );
      await db
        .update(organizationFacilitiesTable)
        .set({
          code: fac.code,
          name: fac.name,
          zoneCount: fac.zoneCount,
          baysPerZone: fac.baysPerZone,
          isShowroom: fac.whId === 2,
          updatedAt: new Date(),
        })
        .where(targetWhere);
    }

    const updated = await getOrCreateOrganizationFacilities(orgId, req.tenant?.organizationName);
    res.json({
      facilities: updated.map(serializeFacility),
    });
  } catch (err) {
    next(err);
  }
});

router.delete("/settings/facilities/:id", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const facilityId = Number(req.params.id);
    if (!Number.isInteger(facilityId) || facilityId <= 0) {
      res.status(400).json({ error: "Invalid facility id." });
      return;
    }
    const result = await deleteOrganizationFacility(orgId, facilityId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      facilities: result.facilities.map(serializeFacility),
    });
  } catch (err) {
    next(err);
  }
});

export default router;
