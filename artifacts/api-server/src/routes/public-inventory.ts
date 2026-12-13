import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import { and, asc, eq, isNull } from "drizzle-orm";
import {
  db,
  bundlesTable,
  DEFAULT_ORG_SLUG,
  organizationFacilitiesTable,
  organizationsTable,
  slabsTable,
  suppliersTable,
  withTenantTransaction,
} from "@workspace/db";
import { loadSlabMaterialDetails } from "../lib/material-catalog";

const router: IRouter = Router();

const SHOWROOM_DEN_PATTERN = /^(2[A-Z]?)\.([1-9]\d*)\.(\d+)$/;

export type PublicStorefrontInfo = {
  siteKey: string;
  code: string;
  name: string;
  zoneCount: number;
  baysPerZone: number;
};

function legacyStorefrontForDen(
  prefix: string,
  zone: number,
  bay: number,
): PublicStorefrontInfo | null {
  if (zone < 1 || zone > 20 || bay < 0 || bay > 9) return null;
  return {
    siteKey: prefix,
    code: "SHW",
    name: `Retail Storefront ${prefix}`,
    zoneCount: 20,
    baysPerZone: 10,
  };
}

function findStorefront(prefix: string, storefronts: PublicStorefrontInfo[]): PublicStorefrontInfo | undefined {
  return storefronts.find((storefront) => storefront.siteKey === prefix)
    ?? (prefix === "2" ? storefronts[0] : undefined);
}

function containsDen(storefront: PublicStorefrontInfo, zone: number, bay: number): boolean {
  return zone >= 1
    && zone <= storefront.zoneCount
    && bay >= 0
    && bay < storefront.baysPerZone;
}

export function resolveStorefrontForDen(
  denCode: string,
  storefronts?: PublicStorefrontInfo[],
): PublicStorefrontInfo | null {
  const match = SHOWROOM_DEN_PATTERN.exec(denCode.trim());
  if (!match) return null;

  const prefix = match[1]!;
  const zone = Number(match[2]);
  const bay = Number(match[3]);
  if (!Number.isInteger(zone) || !Number.isInteger(bay)) return null;

  if (!storefronts?.length) return legacyStorefrontForDen(prefix, zone, bay);
  const matched = findStorefront(prefix, storefronts);
  if (!matched || !containsDen(matched, zone, bay)) return null;
  return matched;
}

export function isPublicShowroomSlab(
  slab: {
    status: number;
    whId: number;
    movementStage: number;
    activeQuoteId: number | null;
    denCode: string;
  },
  storefronts?: PublicStorefrontInfo[],
): boolean {
  return (
    slab.status === 1 &&
    slab.whId === 2 &&
    slab.movementStage === 15 &&
    slab.activeQuoteId == null &&
    resolveStorefrontForDen(slab.denCode, storefronts) != null
  );
}

async function handlePublicShowroom(
  slug: string,
  res: Response,
  next: NextFunction,
) {
  try {
    const normalizedSlug = slug.trim().toLowerCase();
    const [org] = await db
      .select()
      .from(organizationsTable)
      .where(
        and(
          eq(organizationsTable.slug, normalizedSlug),
          eq(organizationsTable.status, "active"),
        ),
      )
      .limit(1);

    if (!org) {
      res.status(404).json({ error: "Showroom not found." });
      return;
    }

    const [rows, bundles, allFacilities, suppliers] = await withTenantTransaction(
      org.id,
      async () =>
        Promise.all([
          db
            .select()
            .from(slabsTable)
            .where(
              and(
                eq(slabsTable.organizationId, org.id),
                eq(slabsTable.status, 1),
                eq(slabsTable.whId, 2),
                eq(slabsTable.movementStage, 15),
                isNull(slabsTable.activeQuoteId),
              ),
            )
            .orderBy(asc(slabsTable.qbrSlabId)),
          db
            .select({ id: bundlesTable.id, qbrBundleId: bundlesTable.qbrBundleId })
            .from(bundlesTable)
            .where(eq(bundlesTable.organizationId, org.id)),
          db
            .select()
            .from(organizationFacilitiesTable)
            .where(
              and(
                eq(organizationFacilitiesTable.organizationId, org.id),
                eq(organizationFacilitiesTable.whId, 2),
              ),
            )
            .orderBy(asc(organizationFacilitiesTable.sortOrder), asc(organizationFacilitiesTable.id)),
          db
            .select({
              supplierCode: suppliersTable.supplierCode,
              country: suppliersTable.country,
            })
            .from(suppliersTable)
            .where(eq(suppliersTable.organizationId, org.id)),
        ]),
    );
    const materialBySlabId = await withTenantTransaction(
      org.id,
      async () => loadSlabMaterialDetails(org.id, rows),
    );

    const storefronts: PublicStorefrontInfo[] =
      allFacilities.length > 0
        ? allFacilities.map((f) => ({
            siteKey: f.siteKey || "2",
            code: f.code,
            name: f.name,
            zoneCount: f.zoneCount,
            baysPerZone: f.baysPerZone,
          }))
        : [
            {
              siteKey: "2",
              code: org.slug === DEFAULT_ORG_SLUG ? "TCF" : "SHW",
              name: `${org.name} Showroom`,
              zoneCount: 10,
              baysPerZone: 10,
            },
          ];

    const bundleMap = new Map(bundles.map((b) => [b.id, b.qbrBundleId]));
    const supplierCountryMap = new Map(
      suppliers.map((sup) => [sup.supplierCode.toUpperCase(), sup.country?.trim() || null]),
    );

    const slabs = rows
      .flatMap((s) => {
        if (!isPublicShowroomSlab(s, storefronts)) return [];
        const sf = resolveStorefrontForDen(s.denCode, storefronts)!;
        const material = materialBySlabId.get(s.id);
        const supplierCode = material
          ? ("stoneSupplierId" in material ? material.stoneSupplierId : material.supplierId)
          : null;
        // Display normalized denCode with the resolved storefront siteKey (e.g. "2A.1.0" when multi-storefront)
        const displayDenCode = s.denCode.replace(/^2[A-Z]?\./, `${sf.siteKey}.`);
        return [
          {
            id: s.id,
            qbrSlabId: s.qbrSlabId,
            qbrBundleId: bundleMap.get(s.bundleId) ?? null,
            denCode: displayDenCode,
            storefrontSiteKey: sf.siteKey,
            storefrontCode: sf.code,
            storefrontName: sf.name,
            locationContainer: `${sf.siteKey}.0.3`,
            stoneClassName: material?.stoneClassName ?? "Natural Stone",
            speciesName: material?.stoneSpeciesName ?? "Stone Slab",
            finishName: material?.stoneFinishName ?? "Polished",
            countryOfOrigin: supplierCode ? (supplierCountryMap.get(supplierCode.toUpperCase()) ?? null) : null,
            lengthIn: s.lengthIn,
            widthIn: s.widthIn,
            sqFt: Math.round((s.slabSqft ?? s.sqFt) * 100) / 100,
            salesQuotePrice: s.salesQuotePrice ?? null,
          },
        ];
      })
      .sort(
        (a, b) =>
          a.storefrontSiteKey.localeCompare(b.storefrontSiteKey) ||
          a.speciesName.localeCompare(b.speciesName) ||
          a.finishName.localeCompare(b.finishName) ||
          a.qbrSlabId.localeCompare(b.qbrSlabId),
      );

    const totalSqFt = Math.round(slabs.reduce((sum, s) => sum + s.sqFt, 0) * 100) / 100;
    const companyWebsiteUrl =
      org.websiteUrl?.trim() ||
      (org.slug === DEFAULT_ORG_SLUG ? process.env.COMPANY_WEBSITE_URL?.trim() || "https://texascounterfitters.com" : "");

    res.setHeader("Cache-Control", "public, max-age=15");
    res.json({
      organizationSlug: org.slug,
      companyName: org.name,
      companyLogoUrl: org.logoUrl ?? null,
      companyWebsiteUrl,
      googleTagId: org.googleTagId ?? null,
      updatedAt: new Date().toISOString(),
      totalAvailableSlabs: slabs.length,
      totalSqFt,
      storefronts: storefronts.map((sf) => ({
        ...sf,
        locationContainer: `${sf.siteKey}.0.3`,
        availableSlabs: slabs.filter((s) => s.storefrontSiteKey === sf.siteKey).length,
      })),
      slabs,
    });
  } catch (err) {
    next(err);
  }
}

router.get("/public/showroom/:slug", (req: Request, res: Response, next: NextFunction) => {
  void handlePublicShowroom(String(req.params.slug ?? ""), res, next);
});

router.get("/public/onsite-inventory", (_req: Request, res: Response, next: NextFunction) => {
  void handlePublicShowroom(DEFAULT_ORG_SLUG, res, next);
});

export default router;
