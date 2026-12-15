import { Router, type IRouter } from "express";
import { and, desc, eq } from "drizzle-orm";
import { findDuplicateOrganizationIdentity } from "../lib/organization-identity";
import { refreshSquareCredentials } from "../lib/squareOAuth";
import {
  db,
  aiExecutionLogsTable,
  aiProviderConfigsTable,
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
      showroomPriceVisibility: org.showroomPriceVisibility,
      googleTagId: org.googleTagId ?? null,
      employeeCount: org.employeeCount ?? null,
      companyAddress: org.companyAddress ?? null,
      phoneNumber: org.phoneNumber ?? null,
      timeZone: org.timeZone,
      equipmentWearCostPerSqft: Number(org.equipmentWearCostPerSqft ?? 0.33),
      employmentCostPerSqft: Number(org.employmentCostPerSqft ?? 0.33),
      updatedAt: org.updatedAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

function parseOptionalBoundedText(
  raw: unknown,
  fallback: string | null,
  maxLen: number,
  errorMessage: string,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, value: fallback };
  if (raw === null) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, error: errorMessage };
  const trimmed = raw.trim() || null;
  if (trimmed && trimmed.length > maxLen) return { ok: false, error: errorMessage };
  return { ok: true, value: trimmed };
}

function parseEmployeeCountPatch(
  raw: unknown,
  fallback: number | null,
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, value: fallback };
  if (raw == null || raw === "") return { ok: true, value: null };
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1 || num > 1_000_000) {
    return { ok: false, error: "Employee count must be a whole number between 1 and 1,000,000." };
  }
  return { ok: true, value: num };
}

function parseOrganizationTimeZonePatch(
  raw: unknown,
  fallback: string,
): { ok: true; value: string } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, value: fallback };
  if (typeof raw !== "string" || !raw.trim() || raw.trim().length > 100) {
    return { ok: false, error: "Organization time zone must be a valid IANA time zone." };
  }
  const value = raw.trim();
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return { ok: true, value };
  } catch {
    return { ok: false, error: "Organization time zone must be a valid IANA time zone." };
  }
}

const GOOGLE_TAG_ID_RE = /^(GTM-[A-Z0-9]{4,12}|G-[A-Z0-9]{4,14}|AW-[0-9]{6,14})$/i;

function parseGoogleTagIdPatch(
  raw: unknown,
  fallback: string | null,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, value: fallback };
  if (raw === null) return { ok: true, value: null };
  if (typeof raw !== "string") {
    return { ok: false, error: "Google Tag ID must be a valid GTM-, G-, or AW- ID." };
  }
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return { ok: true, value: null };
  if (!GOOGLE_TAG_ID_RE.test(trimmed)) {
    return {
      ok: false,
      error: "Google Tag ID must look like GTM-XXXXXXX, G-XXXXXXXXXX, or AW-XXXXXXXXXX.",
    };
  }
  return { ok: true, value: trimmed };
}

function parseCostPerSqftPatch(
  raw: unknown,
  fallback: string,
  label: string,
): { ok: true; value: string } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, value: fallback };
  const num = typeof raw === "string" ? Number(raw.trim()) : Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 1000) {
    return { ok: false, error: `${label} must be a non-negative dollar amount per ft² (0 to 1000).` };
  }
  return { ok: true, value: num.toFixed(4) };
}

function parseOverheadRatesPatch(
  body: { googleTagId?: unknown; equipmentWearCostPerSqft?: unknown; employmentCostPerSqft?: unknown },
  current: typeof organizationsTable.$inferSelect,
) {
  const googleTag = parseGoogleTagIdPatch(body.googleTagId, current.googleTagId ?? null);
  if (!googleTag.ok) return googleTag;
  const equipWear = parseCostPerSqftPatch(
    body.equipmentWearCostPerSqft,
    current.equipmentWearCostPerSqft ?? "0.3300",
    "Cost of equipment wear and tear",
  );
  if (!equipWear.ok) return equipWear;
  const empCost = parseCostPerSqftPatch(
    body.employmentCostPerSqft,
    current.employmentCostPerSqft ?? "0.3300",
    "Cost of employment",
  );
  if (!empCost.ok) return empCost;
  return {
    ok: true as const,
    googleTagId: googleTag.value,
    equipmentWearCostPerSqft: equipWear.value,
    employmentCostPerSqft: empCost.value,
  };
}

function parseShowroomPriceVisibility(raw: unknown, current: string) {
  const value = raw === undefined ? current : String(raw);
  if (value === "public" || value === "hidden" || value === "quote_only") {
    return { ok: true as const, value };
  }
  return { ok: false as const, error: "Choose public, hidden, or quote-only showroom pricing." };
}

function parseOrganizationIdentity(
  body: { name?: unknown; logoUrl?: unknown; websiteUrl?: unknown },
  current: typeof organizationsTable.$inferSelect,
) {
  const name = body.name !== undefined ? String(body.name).trim() : current.name;
  if (!name || name.length > 160) {
    return { ok: false as const, error: "Company name must be between 1 and 160 characters." };
  }
  const logoUrl = body.logoUrl !== undefined ? normalizeOptionalHttpUrl(body.logoUrl) : current.logoUrl ?? null;
  if (logoUrl === "invalid") return { ok: false as const, error: "Logo URL must be a valid http(s) URL." };
  const websiteUrl = body.websiteUrl !== undefined
    ? normalizeOptionalHttpUrl(body.websiteUrl)
    : current.websiteUrl ?? null;
  if (websiteUrl === "invalid") return { ok: false as const, error: "Website URL must be a valid http(s) URL." };
  return { ok: true as const, data: { name, logoUrl, websiteUrl } };
}

function parseOrganizationPatchFields(
  body: {
    name?: unknown;
    logoUrl?: unknown;
    websiteUrl?: unknown;
    showroomPriceVisibility?: unknown;
    googleTagId?: unknown;
    employeeCount?: unknown;
    companyAddress?: unknown;
    phoneNumber?: unknown;
    timeZone?: unknown;
    equipmentWearCostPerSqft?: unknown;
    employmentCostPerSqft?: unknown;
  },
  current: typeof organizationsTable.$inferSelect,
) {
  const identity = parseOrganizationIdentity(body, current);
  if (!identity.ok) return identity;
  const showroomPrice = parseShowroomPriceVisibility(
    body.showroomPriceVisibility,
    current.showroomPriceVisibility,
  );
  if (!showroomPrice.ok) return showroomPrice;
  const employeeCount = parseEmployeeCountPatch(body.employeeCount, current.employeeCount);
  if (!employeeCount.ok) return employeeCount;
  const address = parseOptionalBoundedText(
    body.companyAddress,
    current.companyAddress,
    500,
    "Company address must be 500 characters or fewer.",
  );
  if (!address.ok) return address;
  const phone = parseOptionalBoundedText(
    body.phoneNumber,
    current.phoneNumber,
    60,
    "Phone number must be 60 characters or fewer.",
  );
  if (!phone.ok) return phone;
  const timeZone = parseOrganizationTimeZonePatch(body.timeZone, current.timeZone);
  if (!timeZone.ok) return timeZone;

  const overhead = parseOverheadRatesPatch(body, current);
  if (!overhead.ok) return overhead;

  return {
    ok: true as const,
    data: {
      ...identity.data,
      showroomPriceVisibility: showroomPrice.value,
      googleTagId: overhead.googleTagId,
      employeeCount: employeeCount.value,
      companyAddress: address.value,
      phoneNumber: phone.value,
      timeZone: timeZone.value,
      equipmentWearCostPerSqft: overhead.equipmentWearCostPerSqft,
      employmentCostPerSqft: overhead.employmentCostPerSqft,
    },
  };
}

function parseRefundWindowPatch(
  raw: unknown,
  current: { refundWindowHours: number | null; refundWindowConfigured: boolean },
):
  | { ok: true; refundWindowHours: number | null; refundWindowConfigured: boolean }
  | { ok: false; error: string } {
  if (raw === undefined) {
    return {
      ok: true,
      refundWindowHours: current.refundWindowHours,
      refundWindowConfigured: current.refundWindowConfigured,
    };
  }
  if (raw === null) {
    return { ok: true, refundWindowHours: null, refundWindowConfigured: true };
  }
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > 8760) {
    return {
      ok: false,
      error: "Refund window must be a whole number of hours between 0 and 8760, or null for no refund window.",
    };
  }
  return { ok: true, refundWindowHours: raw, refundWindowConfigured: true };
}

function safeDecryptExistingCreds(
  sameProvider: boolean,
  encryptedCredentials: string | null,
): Record<string, string> {
  if (!sameProvider || !encryptedCredentials) return {};
  try {
    return decryptCredentials(encryptedCredentials);
  } catch {
    return {};
  }
}

function trimOptionalSettingString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

router.patch("/settings/organization", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const body = req.body as {
      name?: unknown;
      logoUrl?: unknown;
      websiteUrl?: unknown;
      showroomPriceVisibility?: unknown;
      googleTagId?: unknown;
      employeeCount?: unknown;
      companyAddress?: unknown;
      phoneNumber?: unknown;
      timeZone?: unknown;
      equipmentWearCostPerSqft?: unknown;
      employmentCostPerSqft?: unknown;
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

    const parsed = parseOrganizationPatchFields(body, current);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    if (
      await findDuplicateOrganizationIdentity({
        name: parsed.data.name,
        websiteUrl: parsed.data.websiteUrl,
        emailDomain: current.ownerEmailDomain,
        excludeOrganizationId: orgId,
      })
    ) {
      res.status(409).json({
        error: "A company with this name already uses the same website or owner email domain.",
      });
      return;
    }

    const [updated] = await db
      .update(organizationsTable)
      .set({
        ...parsed.data,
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
      showroomPriceVisibility: updated!.showroomPriceVisibility,
      googleTagId: updated!.googleTagId ?? null,
      employeeCount: updated!.employeeCount ?? null,
      companyAddress: updated!.companyAddress ?? null,
      phoneNumber: updated!.phoneNumber ?? null,
      timeZone: updated!.timeZone,
      equipmentWearCostPerSqft: Number(updated!.equipmentWearCostPerSqft ?? 0.33),
      employmentCostPerSqft: Number(updated!.employmentCostPerSqft ?? 0.33),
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
    const refundPatch = parseRefundWindowPatch(body.refundWindowHours, current);
    if (!refundPatch.ok) {
      res.status(400).json({ error: refundPatch.error });
      return;
    }

    const updatedBy = getTenantActorCode(req);

    const [updated] = await db
      .update(appSettingsTable)
      .set({
        salesTaxRatePercent: Math.round(nextTax * 1000) / 1000,
        paymentProcessingFeePercent: Math.round(nextFee * 1000) / 1000,
        refundWindowHours: refundPatch.refundWindowHours,
        refundWindowConfigured: refundPatch.refundWindowConfigured,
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

function mergeIncomingPaymentCredentials(
  existing: Record<string, string>,
  incoming: unknown,
  providerRaw: string,
): Record<string, string> {
  const merged: Record<string, string> = { ...existing };
  if (incoming && typeof incoming === "object") {
    for (const [k, v] of Object.entries(incoming as Record<string, unknown>)) {
      const trimmed = trimOptionalSettingString(v);
      if (trimmed) merged[k] = trimmed;
    }
  }
  if (providerRaw === "stripe_connect" && merged.secretKey) {
    delete merged.connectedVia;
    delete merged.stripeScope;
    delete merged.livemode;
    delete merged.connectedAt;
  }
  return merged;
}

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
    const existingCreds = safeDecryptExistingCreds(
      current.provider === providerRaw,
      current.encryptedCredentials,
    );
    const mergedCreds = mergeIncomingPaymentCredentials(existingCreds, body.credentials, providerRaw);

    const hasAnyCreds = Object.keys(mergedCreds).length > 0;
    const encryptedCredentials =
      providerRaw === "manual_cash" || !hasAnyCreds ? null : encryptCredentials(mergedCreds);
    const firstSecret = Object.values(mergedCreds)[0] ?? null;
    const credentialHint =
      providerRaw === "manual_cash" || !firstSecret ? null : maskSecret(firstSecret);

    const displayName =
      trimOptionalSettingString(body.displayName) ?? PAYMENT_PROVIDER_REGISTRY[providerRaw].name;
    const accountId = trimOptionalSettingString(body.accountId);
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
    const mergedCreds: Record<string, string> = {
      ...safeDecryptExistingCreds(current.provider === provider, current.encryptedCredentials),
    };
    const apiKey = trimOptionalSettingString(body.apiKey);
    const serverToken = trimOptionalSettingString(body.serverToken);
    if (apiKey) mergedCreds.apiKey = apiKey;
    if (serverToken) mergedCreds.serverToken = serverToken;

    const hasCreds = Object.keys(mergedCreds).length > 0;
    const encryptedCredentials =
      provider === "workspace_gmail" || !hasCreds ? null : encryptCredentials(mergedCreds);
    const firstSecret = mergedCreds.apiKey ?? mergedCreds.serverToken ?? null;
    const credentialHint =
      provider === "workspace_gmail" || !firstSecret ? null : maskSecret(firstSecret);

    const fromName = trimOptionalSettingString(body.fromName);
    const fromEmail = trimOptionalSettingString(body.fromEmail);
    const replyToEmail = trimOptionalSettingString(body.replyToEmail);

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

const DEFAULT_AI_PROVIDER_CONFIG = {
  provider: "anthropic",
  useOwnKey: false,
  hasApiKey: false,
  credentialHint: null as string | null,
  customBaseUrl: null as string | null,
  zeroDataRetention: false,
  maxConcurrentRequests: 3,
  maxRequestsPerMinute: 20,
  updatedBy: null as string | null,
  updatedAt: null as Date | null,
};

function serializeAiProviderConfig(row: typeof aiProviderConfigsTable.$inferSelect | undefined) {
  if (!row) return { ...DEFAULT_AI_PROVIDER_CONFIG };
  return {
    provider: row.provider,
    useOwnKey: row.useOwnKey,
    hasApiKey: Boolean(row.encryptedCredentials),
    credentialHint: row.credentialHint,
    customBaseUrl: row.customBaseUrl,
    zeroDataRetention: row.zeroDataRetention,
    maxConcurrentRequests: row.maxConcurrentRequests,
    maxRequestsPerMinute: row.maxRequestsPerMinute,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt,
  };
}

function resolveAiCredentials(
  body: Record<string, unknown>,
  existing: typeof aiProviderConfigsTable.$inferSelect | undefined,
): { encryptedCredentials: string | null; credentialHint: string | null } {
  if (body.clearApiKey === true) {
    return { encryptedCredentials: null, credentialHint: null };
  }
  const rawApiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
  if (rawApiKey) {
    return {
      encryptedCredentials: encryptCredentials({ apiKey: rawApiKey }),
      credentialHint: maskSecret(rawApiKey),
    };
  }
  return {
    encryptedCredentials: existing?.encryptedCredentials ?? null,
    credentialHint: existing?.credentialHint ?? null,
  };
}

function parseBoundedInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val === "number" && Number.isInteger(val) && val >= min && val <= max) return val;
  return fallback;
}

function pickBoolean(val: unknown, fallback: boolean): boolean {
  return typeof val === "boolean" ? val : fallback;
}

function buildAiProviderUpdate(
  body: Record<string, unknown>,
  existing: typeof aiProviderConfigsTable.$inferSelect | undefined,
  updatedBy: string,
) {
  const { encryptedCredentials, credentialHint } = resolveAiCredentials(body, existing);
  const desiredOwnKey = pickBoolean(body.useOwnKey, existing?.useOwnKey ?? false);
  const customBaseUrl =
    typeof body.customBaseUrl === "string"
      ? body.customBaseUrl.trim() || null
      : (existing?.customBaseUrl ?? null);
  return {
    useOwnKey: desiredOwnKey && Boolean(encryptedCredentials),
    encryptedCredentials,
    credentialHint,
    customBaseUrl,
    zeroDataRetention: pickBoolean(body.zeroDataRetention, existing?.zeroDataRetention ?? false),
    maxConcurrentRequests: parseBoundedInt(body.maxConcurrentRequests, 1, 20, existing?.maxConcurrentRequests ?? 3),
    maxRequestsPerMinute: parseBoundedInt(body.maxRequestsPerMinute, 1, 200, existing?.maxRequestsPerMinute ?? 20),
    updatedBy,
    updatedAt: new Date(),
  };
}

router.get("/settings/ai-provider", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const [[cfg], recentLogs] = await Promise.all([
      db.select().from(aiProviderConfigsTable).where(eq(aiProviderConfigsTable.organizationId, orgId)).limit(1),
      db
        .select({
          id: aiExecutionLogsTable.id,
          purpose: aiExecutionLogsTable.purpose,
          model: aiExecutionLogsTable.model,
          usedTenantKey: aiExecutionLogsTable.usedTenantKey,
          inputTokens: aiExecutionLogsTable.inputTokens,
          outputTokens: aiExecutionLogsTable.outputTokens,
          latencyMs: aiExecutionLogsTable.latencyMs,
          status: aiExecutionLogsTable.status,
          errorCode: aiExecutionLogsTable.errorCode,
          createdAt: aiExecutionLogsTable.createdAt,
        })
        .from(aiExecutionLogsTable)
        .where(eq(aiExecutionLogsTable.organizationId, orgId))
        .orderBy(desc(aiExecutionLogsTable.createdAt))
        .limit(50),
    ]);
    res.json({
      config: serializeAiProviderConfig(cfg),
      recentExecutions: recentLogs,
    });
  } catch (err) {
    next(err);
  }
});

router.put("/settings/ai-provider", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const [existing] = await db
      .select()
      .from(aiProviderConfigsTable)
      .where(eq(aiProviderConfigsTable.organizationId, orgId))
      .limit(1);

    const updatedBy = getTenantActorCode(req) ?? req.user?.email ?? "system";
    const values = buildAiProviderUpdate(body, existing, updatedBy);

    const [saved] = existing
      ? await db
          .update(aiProviderConfigsTable)
          .set(values)
          .where(eq(aiProviderConfigsTable.organizationId, orgId))
          .returning()
      : await db
          .insert(aiProviderConfigsTable)
          .values({ organizationId: orgId, provider: "anthropic", ...values })
          .returning();

    res.json({ config: serializeAiProviderConfig(saved) });
  } catch (err) {
    next(err);
  }
});

export default router;
