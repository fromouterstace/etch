import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import { and, asc, eq, isNull } from "drizzle-orm";
import {
  db,
  birthstonesTable,
  bundlesTable,
  DEFAULT_ORG_SLUG,
  organizationFacilitiesTable,
  organizationsTable,
  slabsTable,
  suppliersTable,
  withTenantTransaction,
} from "@workspace/db";

const router: IRouter = Router();

const SHOWROOM_DEN_PATTERN = /^(2[A-Z]?)\.([1-9]\d*)\.(\d+)$/;

export type PublicStorefrontInfo = {
  siteKey: string;
  code: string;
  name: string;
  zoneCount: number;
  baysPerZone: number;
};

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

  if (!storefronts || storefronts.length === 0) {
    if (zone < 1 || zone > 20 || bay < 0 || bay > 9) return null;
    return {
      siteKey: prefix,
      code: "SHW",
      name: `Retail Storefront ${prefix}`,
      zoneCount: 20,
      baysPerZone: 10,
    };
  }

  // Exact siteKey match first (e.g. "2A" -> 2A, "2B" -> 2B, "2" -> 2)
  let matched = storefronts.find((sf) => sf.siteKey === prefix);
  // Backward compatibility: if tenant upgraded from single storefront ("2") to multi ("2A", "2B"...),
  // existing slabs stored as "2.x.y" belong to primary storefront "2A" (first storefront).
  if (!matched && prefix === "2") {
    matched = storefronts[0];
  }
  if (!matched) return null;

  if (zone < 1 || zone > matched.zoneCount || bay < 0 || bay >= matched.baysPerZone) {
    return null;
  }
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

    const [rows, birthstones, bundles, allFacilities, suppliers] = await withTenantTransaction(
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
            .select()
            .from(birthstonesTable)
            .where(eq(birthstonesTable.organizationId, org.id)),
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

    const bsMap = new Map(birthstones.map((b) => [b.id, b]));
    const bundleMap = new Map(bundles.map((b) => [b.id, b.qbrBundleId]));
    const supplierCountryMap = new Map(
      suppliers.map((sup) => [sup.supplierCode.toUpperCase(), sup.country?.trim() || null]),
    );

    const slabs = rows
      .flatMap((s) => {
        if (!isPublicShowroomSlab(s, storefronts)) return [];
        const sf = resolveStorefrontForDen(s.denCode, storefronts)!;
        const bs = bsMap.get(s.birthstoneId);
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
            stoneClassName: bs?.stoneClassName ?? "Natural Stone",
            speciesName: bs?.stoneSpeciesName ?? "Stone Slab",
            finishName: bs?.stoneFinishName ?? "Polished",
            countryOfOrigin: bs ? (supplierCountryMap.get(bs.supplierId.toUpperCase()) ?? null) : null,
            lengthIn: s.lengthIn,
            widthIn: s.widthIn,
            sqFt: Math.round(s.sqFt * 100) / 100,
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
