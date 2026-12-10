import { Router, type IRouter } from "express";
import { asc, eq } from "drizzle-orm";
import { db, suppliersTable, birthstonesTable, slabsTable } from "@workspace/db";
import {
  ListBirthstonesQueryParams,
  CreateBirthstoneBody,
  CreateSupplierBody,
} from "@workspace/api-zod";
import { buildBirthstoneCode } from "../lib/nqt-standards";

const router: IRouter = Router();

const DEFAULT_SUPPLIER_META: Record<
  string,
  { country: string; contactName: string; contactEmail: string; contactPhone: string }
> = {
  TGM: {
    country: "Brazil (Espirito Santo)",
    contactName: "Rafael Mendes",
    contactEmail: "exports@terragranite.com.br",
    contactPhone: "+55 27 3322-4100",
  },
  VEX: {
    country: "Brazil (Vitoria)",
    contactName: "Camila Souza",
    contactEmail: "sales@vitoriaexotics.com.br",
    contactPhone: "+55 27 3201-8890",
  },
  ITL: {
    country: "Italy (Carrara)",
    contactName: "Marco Conti",
    contactEmail: "export@carrarapietra.it",
    contactPhone: "+39 0585 77421",
  },
};

async function ensureSuppliersBackfilled() {
  const existing = await db.select().from(suppliersTable);
  if (existing.length > 0) return existing;

  const birthstones = await db.select().from(birthstonesTable);
  const seen = new Map<string, string>();
  for (const b of birthstones) {
    if (!seen.has(b.supplierId)) {
      seen.set(b.supplierId, b.supplierName);
    }
  }
  if (seen.size === 0) return [];

  const rows = Array.from(seen.entries()).map(([code, name]) => {
    const meta = DEFAULT_SUPPLIER_META[code];
    return {
      supplierCode: code.toUpperCase(),
      name,
      country: meta?.country ?? null,
      contactName: meta?.contactName ?? null,
      contactEmail: meta?.contactEmail ?? null,
      contactPhone: meta?.contactPhone ?? null,
      notes: null,
    };
  });

  return db.insert(suppliersTable).values(rows).onConflictDoNothing().returning();
}

router.get("/suppliers", async (_req, res, next) => {
  try {
    await ensureSuppliersBackfilled();

    const [suppliers, birthstones, slabs] = await Promise.all([
      db.select().from(suppliersTable).orderBy(asc(suppliersTable.name)),
      db.select().from(birthstonesTable),
      db.select().from(slabsTable).where(eq(slabsTable.status, 1)),
    ]);

    const bsById = new Map(birthstones.map((b) => [b.id, b]));
    const bsCountBySupplier = new Map<string, number>();
    for (const b of birthstones) {
      bsCountBySupplier.set(b.supplierId, (bsCountBySupplier.get(b.supplierId) ?? 0) + 1);
    }
    const slabCountBySupplier = new Map<string, number>();
    for (const s of slabs) {
      const bs = bsById.get(s.birthstoneId);
      if (bs) {
        slabCountBySupplier.set(
          bs.supplierId,
          (slabCountBySupplier.get(bs.supplierId) ?? 0) + 1,
        );
      }
    }

    res.json(
      suppliers.map((sup) => ({
        id: sup.id,
        supplierCode: sup.supplierCode,
        name: sup.name,
        country: sup.country ?? null,
        contactName: sup.contactName ?? null,
        contactEmail: sup.contactEmail ?? null,
        contactPhone: sup.contactPhone ?? null,
        notes: sup.notes ?? null,
        birthstoneCount: bsCountBySupplier.get(sup.supplierCode) ?? 0,
        slabCount: slabCountBySupplier.get(sup.supplierCode) ?? 0,
        createdAt: sup.createdAt.toISOString(),
      })),
    );
  } catch (err) {
    next(err);
  }
});

router.post("/suppliers", async (req, res, next) => {
  try {
    const parsed = CreateSupplierBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const d = parsed.data;
    const code = d.supplierCode.trim().toUpperCase();

    const existing = await db
      .select()
      .from(suppliersTable)
      .where(eq(suppliersTable.supplierCode, code));
    if (existing.length > 0) {
      res.status(400).json({ error: `Supplier code ${code} already exists.` });
      return;
    }

    const [created] = await db
      .insert(suppliersTable)
      .values({
        supplierCode: code,
        name: d.name.trim(),
        country: d.country?.trim() || null,
        contactName: d.contactName?.trim() || null,
        contactEmail: d.contactEmail?.trim() || null,
        contactPhone: d.contactPhone?.trim() || null,
        notes: d.notes?.trim() || null,
      })
      .returning();

    res.status(201).json({
      id: created!.id,
      supplierCode: created!.supplierCode,
      name: created!.name,
      country: created!.country ?? null,
      contactName: created!.contactName ?? null,
      contactEmail: created!.contactEmail ?? null,
      contactPhone: created!.contactPhone ?? null,
      notes: created!.notes ?? null,
      birthstoneCount: 0,
      slabCount: 0,
      createdAt: created!.createdAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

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

    // Ensure supplier exists in suppliers table too
    await db
      .insert(suppliersTable)
      .values({
        supplierCode: d.supplierId.toUpperCase(),
        name: d.supplierName,
      })
      .onConflictDoNothing();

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
