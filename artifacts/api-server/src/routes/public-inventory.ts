import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import { and, asc, eq, isNull } from "drizzle-orm";
import {
  db,
  birthstonesTable,
  DEFAULT_ORG_SLUG,
  organizationsTable,
  slabsTable,
} from "@workspace/db";

const router: IRouter = Router();

const SHOWROOM_DEN_PATTERN = /^2\.([1-9]|10)\.[0-9]$/;

export function isPublicShowroomSlab(slab: {
  status: number;
  whId: number;
  movementStage: number;
  activeQuoteId: number | null;
  denCode: string;
}): boolean {
  return (
    slab.status === 1 &&
    slab.whId === 2 &&
    slab.movementStage === 15 &&
    slab.activeQuoteId == null &&
    SHOWROOM_DEN_PATTERN.test(slab.denCode)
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

    const [rows, birthstones] = await Promise.all([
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
    ]);

    const bsMap = new Map(birthstones.map((b) => [b.id, b]));
    const slabs = rows
      .filter((s) => isPublicShowroomSlab(s))
      .map((s) => {
        const bs = bsMap.get(s.birthstoneId);
        return {
          id: s.id,
          qbrSlabId: s.qbrSlabId,
          denCode: s.denCode,
          stoneClassName: bs?.stoneClassName ?? "Natural Stone",
          speciesName: bs?.stoneSpeciesName ?? "Stone Slab",
          finishName: bs?.stoneFinishName ?? "Polished",
          lengthIn: s.lengthIn,
          widthIn: s.widthIn,
          sqFt: Math.round(s.sqFt * 100) / 100,
          salesQuotePrice: s.salesQuotePrice ?? null,
        };
      })
      .sort(
        (a, b) =>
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
