import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, birthstonesTable, slabsTable } from "@workspace/db";
import { ListBirthstonesQueryParams, CreateBirthstoneBody } from "@workspace/api-zod";
import { buildBirthstoneCode } from "../lib/nqt-standards";

const router: IRouter = Router();

router.get("/birthstones", async (req, res, next) => {
  try {
    const parsed = ListBirthstonesQueryParams.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const [rows, slabs] = await Promise.all([
      db.select().from(birthstonesTable),
      db.select().from(slabsTable).where(eq(slabsTable.status, 1)),
    ]);

    const countByBs = new Map<number, number>();
    for (const s of slabs) {
      countByBs.set(s.birthstoneId, (countByBs.get(s.birthstoneId) ?? 0) + 1);
    }

    let result = rows.map((b) => ({
      id: b.id,
      supplierId: b.supplierId,
      supplierName: b.supplierName,
      stoneClassId: b.stoneClassId,
      stoneClassName: b.stoneClassName,
      stoneSpeciesId: b.stoneSpeciesId,
      stoneSpeciesName: b.stoneSpeciesName,
      stoneFinishId: b.stoneFinishId,
      stoneFinishName: b.stoneFinishName,
      birthstoneCode: b.birthstoneCode,
      defaultPricePerSqFt: b.defaultPricePerSqFt,
      slabCount: countByBs.get(b.id) ?? 0,
    }));

    if (parsed.data.stoneClass) {
      const cls = parsed.data.stoneClass.toUpperCase();
      result = result.filter(
        (b) =>
          b.stoneClassId.toUpperCase() === cls ||
          b.stoneClassName.toUpperCase().includes(cls),
      );
    }

    if (parsed.data.search) {
      const q = parsed.data.search.toLowerCase();
      result = result.filter(
        (b) =>
          b.birthstoneCode.toLowerCase().includes(q) ||
          b.stoneSpeciesName.toLowerCase().includes(q) ||
          b.supplierName.toLowerCase().includes(q) ||
          b.stoneFinishName.toLowerCase().includes(q),
      );
    }

    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post("/birthstones", async (req, res, next) => {
  try {
    const parsed = CreateBirthstoneBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const d = parsed.data;
    const birthstoneCode = buildBirthstoneCode(
      d.supplierId,
      d.stoneClassId,
      d.stoneSpeciesId,
      d.stoneFinishId,
    );

    const existing = await db
      .select()
      .from(birthstonesTable)
      .where(eq(birthstonesTable.birthstoneCode, birthstoneCode));
    if (existing.length > 0) {
      res.status(400).json({ error: `Birthstone code ${birthstoneCode} already exists.` });
      return;
    }

    const [created] = await db
      .insert(birthstonesTable)
      .values({
        supplierId: d.supplierId.toUpperCase(),
        supplierName: d.supplierName,
        stoneClassId: d.stoneClassId.toUpperCase(),
        stoneClassName: d.stoneClassName,
        stoneSpeciesId: d.stoneSpeciesId.toUpperCase(),
        stoneSpeciesName: d.stoneSpeciesName,
        stoneFinishId: d.stoneFinishId.toUpperCase(),
        stoneFinishName: d.stoneFinishName,
        birthstoneCode,
        defaultPricePerSqFt: d.defaultPricePerSqFt,
      })
      .returning();

    res.status(201).json({
      id: created!.id,
      supplierId: created!.supplierId,
      supplierName: created!.supplierName,
      stoneClassId: created!.stoneClassId,
      stoneClassName: created!.stoneClassName,
      stoneSpeciesId: created!.stoneSpeciesId,
      stoneSpeciesName: created!.stoneSpeciesName,
      stoneFinishId: created!.stoneFinishId,
      stoneFinishName: created!.stoneFinishName,
      birthstoneCode: created!.birthstoneCode,
      defaultPricePerSqFt: created!.defaultPricePerSqFt,
      slabCount: 0,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
