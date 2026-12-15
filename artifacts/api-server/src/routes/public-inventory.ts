import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import { Readable } from "node:stream";
import { and, asc, eq, isNull } from "drizzle-orm";
import {
  db,
  bundlePhotosTable,
  bundlesTable,
  DEFAULT_ORG_SLUG,
  organizationFacilitiesTable,
  organizationsTable,
  slabsTable,
  suppliersTable,
  withTenantTransaction,
} from "@workspace/db";
import { loadSlabMaterialDetails } from "../lib/material-catalog";
import { isObjectPathAllowedForOrg, ObjectNotFoundError, ObjectStorageService } from "../lib/objectStorage";
import { recordTenantStorageUsage } from "../lib/tenant-files";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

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

    const showroomPriceVisibility = org.showroomPriceVisibility ?? "quote_only";
    const { rows, bundles, allFacilities, suppliers, bundlePhotos, materialBySlabId } =
      await withTenantTransaction(org.id, async () => {
        const [rows, bundles, allFacilities, suppliers, bundlePhotos] = await Promise.all([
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
          db
            .select({
              id: bundlePhotosTable.id,
              bundleId: bundlePhotosTable.bundleId,
            })
            .from(bundlePhotosTable)
            .where(eq(bundlePhotosTable.organizationId, org.id))
            .orderBy(asc(bundlePhotosTable.createdAt), asc(bundlePhotosTable.id)),
        ]);
        const materialBySlabId = await loadSlabMaterialDetails(org.id, rows);
        return { rows, bundles, allFacilities, suppliers, bundlePhotos, materialBySlabId };
      });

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
    const bundlePhotoUrlsByBundleId = buildPublicBundlePhotoMap(org.slug, bundlePhotos);
    const supplierCountryMap = new Map(
      suppliers.map((sup) => [sup.supplierCode.toUpperCase(), sup.country?.trim() || null]),
    );

    const publicRows = rows.filter((s) => isPublicShowroomSlab(s, storefronts));
    const availableCountByBundleId = new Map<number, number>();
    for (const s of publicRows) {
      availableCountByBundleId.set(s.bundleId, (availableCountByBundleId.get(s.bundleId) ?? 0) + 1);
    }

    const slabs = publicRows
      .map((s) => {
        const sf = resolveStorefrontForDen(s.denCode, storefronts)!;
        const material = materialBySlabId.get(s.id);
        const displayDenCode = s.denCode.replace(/^2[A-Z]?\./, `${sf.siteKey}.`);
        const photoUrls = valueOr(bundlePhotoUrlsByBundleId.get(s.bundleId), []);
        return {
          id: s.id,
          bundleId: s.bundleId,
          qbrSlabId: s.qbrSlabId,
          qbrBundleId: valueOr(bundleMap.get(s.bundleId), null),
          bundleAvailableSlabCount: valueOr(availableCountByBundleId.get(s.bundleId), 1),
          denCode: displayDenCode,
          storefrontSiteKey: sf.siteKey,
          storefrontCode: sf.code,
          storefrontName: sf.name,
          locationContainer: `${sf.siteKey}.0.3`,
          stoneClassName: valueOr(material?.stoneClassName, "Natural Stone"),
          speciesName: valueOr(material?.stoneSpeciesName, "Stone Slab"),
          finishName: valueOr(material?.stoneFinishName, "Polished"),
          countryOfOrigin: resolveMaterialOrigin(material, supplierCountryMap),
          thicknessCm: valueOr(s.slabCm, null),
          lengthIn: s.lengthIn,
          widthIn: s.widthIn,
          sqFt: Math.round((s.slabSqft ?? s.sqFt) * 100) / 100,
          salesQuotePrice: showroomPriceVisibility === "public" ? valueOr(s.salesQuotePrice, null) : null,
          priceLabel: showroomPriceVisibility === "hidden" ? "Pricing hidden" : "Call for quote",
          photoUrl: valueOr(photoUrls[0], null),
          photoUrls,
        };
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

function buildPublicBundlePhotoMap(
  slug: string,
  bundlePhotos: Array<{ id: number; bundleId: number }>,
): Map<number, string[]> {
  const map = new Map<number, string[]>();
  const encodedSlug = encodeURIComponent(slug);
  for (const photo of bundlePhotos) {
    const url = `/api/public/showroom/${encodedSlug}/bundle-photos/${photo.id}`;
    const list = map.get(photo.bundleId);
    if (list) list.push(url);
    else map.set(photo.bundleId, [url]);
  }
  return map;
}

function resolveMaterialOrigin(
  material: Awaited<ReturnType<typeof loadSlabMaterialDetails>> extends Map<number, infer V> ? V | undefined : never,
  supplierCountryMap: Map<string, string | null>,
): string | null {
  const code = resolveMaterialSupplierCode(material);
  return code ? (supplierCountryMap.get(code.toUpperCase()) ?? null) : null;
}

function valueOr<T>(value: T | null | undefined, fallback: T): T {
  return value ?? fallback;
}

function resolveMaterialSupplierCode(
  material: Awaited<ReturnType<typeof loadSlabMaterialDetails>> extends Map<number, infer V> ? V | undefined : never,
): string | null {
  if (!material) return null;
  return "stoneSupplierId" in material ? material.stoneSupplierId : material.supplierId;
}

router.get("/public/showroom/:slug/bundle-photos/:photoId", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const normalizedSlug = String(req.params.slug ?? "").trim().toLowerCase();
    const photoId = Number(req.params.photoId);
    if (!normalizedSlug || !Number.isInteger(photoId) || photoId <= 0) {
      res.status(400).json({ error: "Invalid showroom photo request." });
      return;
    }

    const [org] = await db
      .select({ id: organizationsTable.id })
      .from(organizationsTable)
      .where(and(eq(organizationsTable.slug, normalizedSlug), eq(organizationsTable.status, "active")))
      .limit(1);

    if (!org) {
      res.status(404).json({ error: "Showroom not found." });
      return;
    }

    const result = await withTenantTransaction(org.id, async () => {
      const [photo] = await db
        .select()
        .from(bundlePhotosTable)
        .where(and(eq(bundlePhotosTable.organizationId, org.id), eq(bundlePhotosTable.id, photoId)))
        .limit(1);
      if (!photo) return null;

      // Only expose photos for bundles that currently have at least one unheld public showroom slab.
      const [publicSlab] = await db
        .select({ id: slabsTable.id })
        .from(slabsTable)
        .where(
          and(
            eq(slabsTable.organizationId, org.id),
            eq(slabsTable.bundleId, photo.bundleId),
            eq(slabsTable.status, 1),
            eq(slabsTable.whId, 2),
            eq(slabsTable.movementStage, 15),
            isNull(slabsTable.activeQuoteId),
          ),
        )
        .limit(1);
      if (!publicSlab) return null;
      return photo;
    });

    if (!result || !isObjectPathAllowedForOrg(result.objectPath, org.id)) {
      res.status(404).json({ error: "Bundle photo not available in public showroom." });
      return;
    }

    const objectFile = await objectStorageService.getObjectEntityFile(result.objectPath);
    const response = await objectStorageService.downloadObject(objectFile);
    res.status(response.status);
    res.setHeader("Content-Type", result.contentType || "image/jpeg");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=300");
    const servedBytes = Number(response.headers.get("content-length") ?? result.size ?? 0);
    void recordTenantStorageUsage(org.id, { egressBytesDelta: servedBytes, requestsDelta: 1 });

    if (response.body) {
      Readable.fromWeb(response.body as ReadableStream<Uint8Array>).pipe(res);
    } else {
      res.end();
    }
  } catch (err) {
    if (err instanceof ObjectNotFoundError) {
      res.status(404).json({ error: "Bundle photo not found in storage." });
      return;
    }
    next(err);
  }
});

router.get("/public/showroom/:slug", (req: Request, res: Response, next: NextFunction) => {
  void handlePublicShowroom(String(req.params.slug ?? ""), res, next);
});

router.get("/public/onsite-inventory", (_req: Request, res: Response, next: NextFunction) => {
  void handlePublicShowroom(DEFAULT_ORG_SLUG, res, next);
});

export default router;
