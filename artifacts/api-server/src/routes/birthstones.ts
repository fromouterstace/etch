import { Router, type IRouter } from "express";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";
import { and, asc, desc, eq, inArray, ne, or } from "drizzle-orm";
import {
  db,
  suppliersTable,
  supplierContactsTable,
  supplierInvoicesTable,
  supplierPackingListsTable,
  supplierPackingListItemsTable,
  birthstonesTable,
  containersTable,
  materialOrdersTable,
  physicalContainersTable,
  bundlesTable,
  slabsTable,
  salesQuotesTable,
  quoteLineItemsTable,
  salesInvoiceItemsTable,
  procurementPlansTable,
  procurementPlanLinesTable,
  ordersTable,
} from "@workspace/db";
import {
  ListBirthstonesQueryParams,
  CreateBirthstoneBody,
  CreateSupplierBody,
  DeleteSupplierParams,
  DeleteSupplierResponse,
  AddSupplierPocBody,
  AddSupplierPocParams,
  RemoveSupplierPocParams,
  AddSupplierPocResponse,
} from "@workspace/api-zod";
import { buildMaterialCode, buildMaterialOrderCode, getStageDef } from "../lib/nqt-standards";
import { buildInventoryRollups } from "../lib/inventory-rollups";
import {
  ensureMaterialCatalogEntry,
  listMaterialCatalog,
  type MaterialCatalogEntry,
} from "../lib/material-catalog";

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

async function ensureSuppliersBackfilled(orgId: number) {
  const existing = await db
    .select()
    .from(suppliersTable)
    .where(eq(suppliersTable.organizationId, orgId));
  if (existing.length > 0) return existing;

  const birthstones = await db
    .select()
    .from(birthstonesTable)
    .where(eq(birthstonesTable.organizationId, orgId));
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
      organizationId: orgId,
      supplierCode: code.toUpperCase(),
      name,
      country: meta?.country ?? null,
      contactName: meta?.contactName ?? null,
      contactEmail: meta?.contactEmail ?? null,
      contactPhone: meta?.contactPhone ?? null,
      notes: null,
    };
  });

  const inserted = await db.insert(suppliersTable).values(rows).onConflictDoNothing().returning();
  const contacts = inserted.flatMap((supplier) => {
    const meta = DEFAULT_SUPPLIER_META[supplier.supplierCode];
    if (!meta?.contactName) return [];
    return [{
      organizationId: supplier.organizationId,
      supplierId: supplier.id,
      name: meta.contactName,
      email: meta.contactEmail || null,
      phone: meta.contactPhone || null,
      isPrimary: true,
    }];
  });
  if (contacts.length > 0) {
    await db.insert(supplierContactsTable).values(contacts);
  }
  return inserted;
}

router.get("/suppliers", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    await ensureSuppliersBackfilled(orgId);

    const [suppliers, birthstones, slabs] = await Promise.all([
      db.select().from(suppliersTable).where(eq(suppliersTable.organizationId, orgId)).orderBy(asc(suppliersTable.name)),
      db.select().from(birthstonesTable).where(eq(birthstonesTable.organizationId, orgId)),
      db.select().from(slabsTable).where(and(eq(slabsTable.organizationId, orgId), eq(slabsTable.status, 1))),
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

function trimOrNull(value: string | null | undefined): string | null {
  return value?.trim() || null;
}

function projectLegacyMaterial(
  legacy: typeof birthstonesTable.$inferSelect,
): MaterialCatalogEntry {
  return {
    id: legacy.id,
    organizationId: legacy.organizationId,
    stoneSupplierId: legacy.supplierId,
    supplierName: legacy.supplierName,
    stoneClassId: legacy.stoneClassId,
    stoneClassName: legacy.stoneClassName,
    stoneSpeciesId: legacy.stoneSpeciesId,
    stoneSpeciesName: legacy.stoneSpeciesName,
    stoneFinishId: legacy.stoneFinishId,
    stoneFinishName: legacy.stoneFinishName,
    materialCode: buildMaterialCode(
      legacy.stoneClassId,
      legacy.stoneSpeciesId,
      legacy.stoneFinishId,
    ),
    materialOrderCode: legacy.birthstoneCode,
    materialName: `${legacy.stoneSpeciesName} ${legacy.stoneFinishName}`,
    materialDescription: "",
    defaultPricePerSqFt: legacy.defaultPricePerSqFt,
  };
}

function formatMaterialCatalogRow(
  legacy: typeof birthstonesTable.$inferSelect,
  material: MaterialCatalogEntry,
  slabCount: number,
) {
  return {
    id: legacy.id,
    supplierId: material.stoneSupplierId,
    supplierName: material.supplierName,
    stoneClassId: material.stoneClassId,
    stoneClassName: material.stoneClassName,
    stoneSpeciesId: material.stoneSpeciesId,
    stoneSpeciesName: material.stoneSpeciesName,
    stoneFinishId: material.stoneFinishId,
    stoneFinishName: material.stoneFinishName,
    materialCode: material.materialCode,
    materialOrderCode: material.materialOrderCode,
    materialName: material.materialName,
    materialDescription: material.materialDescription,
    birthstoneCode: material.materialOrderCode,
    defaultPricePerSqFt: material.defaultPricePerSqFt ?? legacy.defaultPricePerSqFt,
    slabCount,
  };
}

function formatSupplierSummary(
  sup: typeof suppliersTable.$inferSelect,
  birthstoneCount: number,
  slabCount: number,
) {
  return {
    id: sup.id,
    supplierCode: sup.supplierCode,
    name: sup.name,
    country: sup.country ?? null,
    contactName: sup.contactName ?? null,
    contactEmail: sup.contactEmail ?? null,
    contactPhone: sup.contactPhone ?? null,
    notes: sup.notes ?? null,
    birthstoneCount,
    slabCount,
    createdAt: sup.createdAt.toISOString(),
  };
}

router.post("/suppliers", async (req, res, next) => {
  try {
    const parsed = CreateSupplierBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const d = parsed.data;
    const code = d.supplierCode.trim().toUpperCase();

    const orgId = getTenantOrgId(req);
    const existing = await db
      .select()
      .from(suppliersTable)
      .where(
        and(
          eq(suppliersTable.organizationId, orgId),
          eq(suppliersTable.supplierCode, code),
        ),
      );
    if (existing.length > 0) {
      res.status(400).json({ error: `Supplier code ${code} already exists.` });
      return;
    }

    const contactName = trimOrNull(d.contactName);
    const contactEmail = trimOrNull(d.contactEmail);
    const contactPhone = trimOrNull(d.contactPhone);

    const [created] = await db
      .insert(suppliersTable)
      .values({
        organizationId: orgId,
        supplierCode: code,
        name: d.name.trim(),
        country: trimOrNull(d.country),
        contactName,
        contactEmail,
        contactPhone,
        notes: trimOrNull(d.notes),
      })
      .returning();

    if (contactName) {
      await db.insert(supplierContactsTable).values({
        organizationId: orgId,
        supplierId: created!.id,
        name: contactName,
        email: contactEmail,
        phone: contactPhone,
        isPrimary: true,
      });
    }

    res.status(201).json(formatSupplierSummary(created!, 0, 0));
  } catch (err) {
    next(err);
  }
});

router.delete("/suppliers/:id", async (req, res, next) => {
  try {
    const parsedParams = DeleteSupplierParams.safeParse({
      id: Number(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id),
    });
    if (!parsedParams.success) {
      res.status(400).json({ error: parsedParams.error.message });
      return;
    }

    const orgId = getTenantOrgId(req);
    const [supplier] = await db
      .select()
      .from(suppliersTable)
      .where(
        and(
          eq(suppliersTable.organizationId, orgId),
          eq(suppliersTable.id, parsedParams.data.id),
        ),
      );
    if (!supplier) {
      res.status(404).json({ error: "Supplier not found." });
      return;
    }

    const supplierBirthstones = await db
      .select({ id: birthstonesTable.id })
      .from(birthstonesTable)
      .where(
        and(
          eq(birthstonesTable.organizationId, orgId),
          eq(birthstonesTable.supplierId, supplier.supplierCode),
        ),
      );
    const birthstoneIds = supplierBirthstones.map((b) => b.id);

    const [
      activeSlabs,
      activeContainers,
      activePlans,
      invoices,
      orders,
    ] = await Promise.all([
      birthstoneIds.length > 0
        ? db
            .select({ id: slabsTable.id })
            .from(slabsTable)
            .where(
              and(
                eq(slabsTable.organizationId, orgId),
                eq(slabsTable.status, 1),
                inArray(slabsTable.birthstoneId, birthstoneIds),
              ),
            )
            .limit(1)
        : Promise.resolve([]),
      birthstoneIds.length > 0
        ? db
            .select({ id: containersTable.id })
            .from(containersTable)
            .where(
              and(
                eq(containersTable.organizationId, orgId),
                eq(containersTable.status, 1),
                inArray(containersTable.birthstoneId, birthstoneIds),
              ),
            )
            .limit(1)
        : Promise.resolve([]),
      db
        .select({ id: procurementPlansTable.id })
        .from(procurementPlansTable)
        .where(
          and(
            eq(procurementPlansTable.organizationId, orgId),
            eq(procurementPlansTable.supplierCode, supplier.supplierCode),
            inArray(procurementPlansTable.status, ["draft", "approved"]),
          ),
        )
        .limit(1),
      db
        .select({ id: supplierInvoicesTable.id })
        .from(supplierInvoicesTable)
        .where(
          and(
            eq(supplierInvoicesTable.organizationId, orgId),
            or(
              eq(supplierInvoicesTable.supplierId, supplier.id),
              eq(supplierInvoicesTable.supplierCode, supplier.supplierCode),
            ),
          ),
        )
        .limit(1),
      db
        .select({ id: ordersTable.id })
        .from(ordersTable)
        .where(
          and(
            eq(ordersTable.organizationId, orgId),
            or(
              eq(ordersTable.supplierId, supplier.id),
              eq(ordersTable.supplierCode, supplier.supplierCode),
            ),
          ),
        )
        .limit(1),
    ]);

    if (activeSlabs.length > 0 || activeContainers.length > 0) {
      res.status(409).json({
        error: `Cannot delete ${supplier.supplierCode} while it has active inventory in the warehouse.`,
      });
      return;
    }
    if (activePlans.length > 0) {
      res.status(409).json({
        error: `Cannot delete ${supplier.supplierCode} while it has active procurement plans. Delete or reject those plans first.`,
      });
      return;
    }
    if (invoices.length > 0) {
      res.status(409).json({
        error: `Cannot delete ${supplier.supplierCode} because it has recorded supplier invoices.`,
      });
      return;
    }
    if (orders.length > 0) {
      res.status(409).json({
        error: `Cannot delete ${supplier.supplierCode} because it has recorded procurement orders.`,
      });
      return;
    }

    await db.transaction(async (tx) => {
      const archivedPlans = await tx
        .select({ id: procurementPlansTable.id })
        .from(procurementPlansTable)
        .where(
          and(
            eq(procurementPlansTable.organizationId, orgId),
            eq(procurementPlansTable.supplierCode, supplier.supplierCode),
          ),
        );
      if (archivedPlans.length > 0) {
        const archivedPlanIds = archivedPlans.map((p) => p.id);
        await tx
          .delete(procurementPlanLinesTable)
          .where(inArray(procurementPlanLinesTable.planId, archivedPlanIds));
        await tx
          .delete(procurementPlansTable)
          .where(inArray(procurementPlansTable.id, archivedPlanIds));
      }

      if (birthstoneIds.length > 0) {
        const inactiveSlabs = await tx
          .select({ id: slabsTable.id })
          .from(slabsTable)
          .where(
            and(
              eq(slabsTable.organizationId, orgId),
              ne(slabsTable.status, 1),
              inArray(slabsTable.birthstoneId, birthstoneIds),
            ),
          );
        if (inactiveSlabs.length > 0) {
          const inactiveSlabIds = inactiveSlabs.map((s) => s.id);
          await tx
            .update(quoteLineItemsTable)
            .set({ slabId: null })
            .where(inArray(quoteLineItemsTable.slabId, inactiveSlabIds));
          await tx
            .update(salesInvoiceItemsTable)
            .set({ slabId: null })
            .where(inArray(salesInvoiceItemsTable.slabId, inactiveSlabIds));
          await tx.delete(slabsTable).where(inArray(slabsTable.id, inactiveSlabIds));
        }

        const inactiveContainers = await tx
          .select({ id: containersTable.id })
          .from(containersTable)
          .where(
            and(
              eq(containersTable.organizationId, orgId),
              ne(containersTable.status, 1),
              inArray(containersTable.birthstoneId, birthstoneIds),
            ),
          );
        if (inactiveContainers.length > 0) {
          const inactiveContainerIds = inactiveContainers.map((c) => c.id);
          await tx
            .delete(bundlesTable)
            .where(inArray(bundlesTable.containerId, inactiveContainerIds));
          await tx
            .delete(containersTable)
            .where(inArray(containersTable.id, inactiveContainerIds));
        }

        await tx
          .delete(birthstonesTable)
          .where(
            and(
              eq(birthstonesTable.organizationId, orgId),
              inArray(birthstonesTable.id, birthstoneIds),
            ),
          );
      }

      await tx
        .delete(suppliersTable)
        .where(
          and(
            eq(suppliersTable.organizationId, orgId),
            eq(suppliersTable.id, supplier.id),
          ),
        );
    });

    res.json(
      DeleteSupplierResponse.parse({
        deleted: true,
        id: supplier.id,
        supplierCode: supplier.supplierCode,
        name: supplier.name,
      }),
    );
  } catch (err) {
    next(err);
  }
});

function slugifySupplier(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

async function findSupplierByParam(rawParam: string, orgId: number) {
  await ensureSuppliersBackfilled(orgId);
  const paramLower = rawParam.toLowerCase();
  const paramSlug = slugifySupplier(rawParam);
  const allSuppliers = await db
    .select()
    .from(suppliersTable)
    .where(eq(suppliersTable.organizationId, orgId));
  return allSuppliers.find(
    (supplier) =>
      supplier.supplierCode.toLowerCase() === paramLower ||
      supplier.name.toLowerCase() === paramLower ||
      slugifySupplier(supplier.name) === paramSlug,
  );
}

async function ensureLegacySupplierPoc(supplier: typeof suppliersTable.$inferSelect): Promise<void> {
  const existingContacts = await db
    .select({ id: supplierContactsTable.id })
    .from(supplierContactsTable)
    .where(and(
      eq(supplierContactsTable.organizationId, supplier.organizationId),
      eq(supplierContactsTable.supplierId, supplier.id),
    ))
    .limit(1);
  if (existingContacts.length > 0) return;

  const name = supplier.contactName?.trim() || supplier.contactEmail?.trim();
  if (!name) return;

  await db.insert(supplierContactsTable).values({
    organizationId: supplier.organizationId,
    supplierId: supplier.id,
    name,
    email: supplier.contactEmail?.trim() || null,
    phone: supplier.contactPhone?.trim() || null,
    isPrimary: true,
  });
}

router.post("/suppliers/:supplierName/pocs", async (req, res, next) => {
  try {
    const params = AddSupplierPocParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const body = AddSupplierPocBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }

    const rawParam = decodeURIComponent(params.data.supplierName).trim();
    const supplier = await findSupplierByParam(rawParam, getTenantOrgId(req));
    if (!supplier) {
      res.status(404).json({ error: `Supplier "${rawParam}" not found.` });
      return;
    }

    const activeContacts = await db
      .select()
      .from(supplierContactsTable)
      .where(and(
        eq(supplierContactsTable.organizationId, supplier.organizationId),
        eq(supplierContactsTable.supplierId, supplier.id),
        eq(supplierContactsTable.status, 1),
      ));
    const isPrimary = activeContacts.length === 0;
    const [created] = await db
      .insert(supplierContactsTable)
      .values({
        organizationId: supplier.organizationId,
        supplierId: supplier.id,
        name: body.data.name.trim(),
        title: body.data.title?.trim() || null,
        email: body.data.email?.trim() || null,
        phone: body.data.phone?.trim() || null,
        isPrimary,
      })
      .returning();

    if (isPrimary) {
      await db
        .update(suppliersTable)
        .set({
          contactName: created!.name,
          contactEmail: created!.email,
          contactPhone: created!.phone,
        })
        .where(and(
          eq(suppliersTable.id, supplier.id),
          eq(suppliersTable.organizationId, supplier.organizationId),
        ));
    }

    res.status(201).json(AddSupplierPocResponse.parse({
      ...created,
      title: created!.title ?? null,
      email: created!.email ?? null,
      phone: created!.phone ?? null,
      createdAt: created!.createdAt.toISOString(),
    }));
  } catch (err) {
    next(err);
  }
});

router.delete("/suppliers/:supplierName/pocs/:pocId", async (req, res, next) => {
  try {
    const params = RemoveSupplierPocParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const rawParam = decodeURIComponent(params.data.supplierName).trim();
    const supplier = await findSupplierByParam(rawParam, getTenantOrgId(req));
    if (!supplier) {
      res.status(404).json({ error: `Supplier "${rawParam}" not found.` });
      return;
    }

    const [contact] = await db
      .select()
      .from(supplierContactsTable)
      .where(and(
        eq(supplierContactsTable.organizationId, getTenantOrgId(req)),
        eq(supplierContactsTable.id, params.data.pocId),
        eq(supplierContactsTable.supplierId, supplier.id),
        eq(supplierContactsTable.status, 1),
      ));
    if (!contact) {
      res.status(404).json({ error: "Supplier point of contact not found." });
      return;
    }

    await db
      .update(supplierContactsTable)
      .set({ status: 0, isPrimary: false })
      .where(and(
        eq(supplierContactsTable.id, contact.id),
        eq(supplierContactsTable.organizationId, getTenantOrgId(req)),
      ));

    if (contact.isPrimary) {
      const [nextPrimary] = await db
        .select()
        .from(supplierContactsTable)
        .where(and(
          eq(supplierContactsTable.organizationId, supplier.organizationId),
          eq(supplierContactsTable.supplierId, supplier.id),
          eq(supplierContactsTable.status, 1),
        ))
        .orderBy(asc(supplierContactsTable.createdAt), asc(supplierContactsTable.id))
        .limit(1);
      if (nextPrimary) {
        await db
          .update(supplierContactsTable)
          .set({ isPrimary: true })
          .where(and(
            eq(supplierContactsTable.id, nextPrimary.id),
            eq(supplierContactsTable.organizationId, supplier.organizationId),
          ));
      }
      await db
        .update(suppliersTable)
        .set({
          contactName: nextPrimary?.name ?? null,
          contactEmail: nextPrimary?.email ?? null,
          contactPhone: nextPrimary?.phone ?? null,
        })
        .where(and(
          eq(suppliersTable.id, supplier.id),
          eq(suppliersTable.organizationId, supplier.organizationId),
        ));
    }

    res.sendStatus(204);
  } catch (err) {
    next(err);
  }
});

function computeSupplierSlabFinancials(
  supSlabs: Array<typeof slabsTable.$inferSelect>,
  bsMap: Map<number, typeof birthstonesTable.$inferSelect>,
  birthstones: Array<typeof birthstonesTable.$inferSelect>,
) {
  let inventoryValue = 0;
  let quotedPipelineValue = 0;
  let realizedRevenue = 0;
  let pricePerSqFtSum = 0;

  for (const s of supSlabs) {
    const unitRate = bsMap.get(s.birthstoneId)?.defaultPricePerSqFt ?? 100;
    pricePerSqFtSum += unitRate;
    const val = s.salesQuotePrice ?? Math.round(unitRate * s.sqFt);
    if (s.whId === 3) {
      realizedRevenue += val;
    } else if (s.activeQuoteId != null) {
      quotedPipelineValue += val;
    } else {
      inventoryValue += val;
    }
  }

  let avgPricePerSqFt = 0;
  if (supSlabs.length > 0) {
    avgPricePerSqFt = Math.round((pricePerSqFtSum / supSlabs.length) * 100) / 100;
  } else if (birthstones.length > 0) {
    const sum = birthstones.reduce((a, b) => a + b.defaultPricePerSqFt, 0);
    avgPricePerSqFt = Math.round((sum / birthstones.length) * 100) / 100;
  }

  return {
    inventoryValue: Math.round(inventoryValue * 100) / 100,
    quotedPipelineValue: Math.round(quotedPipelineValue * 100) / 100,
    realizedRevenue: Math.round(realizedRevenue * 100) / 100,
    avgPricePerSqFt,
  };
}

function buildSupplierPackingListRef(containerNumber: string, orderCode: string | null): string | null {
  if (!orderCode) return null;
  const normalizedContainer = containerNumber.replace(/[\s-]/g, "");
  const orderMatch = orderCode.match(/^(\d+)\.(\d+)\.(.+)$/);
  return orderMatch
    ? `${normalizedContainer}_${orderMatch[1]}.${Number(orderMatch[2]) + 1}.${orderMatch[3]}`
    : `${normalizedContainer}_${orderCode}`;
}

function buildMappedPackingListCounts(
  items: Array<{ supplierPackingListId: number; bundleId: number; slabId: number }>,
) {
  const mapped = new Map<number, { bundles: Set<number>; slabs: Set<number> }>();
  for (const item of items) {
    const counts = mapped.get(item.supplierPackingListId) ?? {
      bundles: new Set<number>(),
      slabs: new Set<number>(),
    };
    counts.bundles.add(item.bundleId);
    counts.slabs.add(item.slabId);
    mapped.set(item.supplierPackingListId, counts);
  }
  return mapped;
}

function formatIngestedInvoicePackingList(
  invoice: typeof supplierInvoicesTable.$inferSelect,
  packingList: typeof supplierPackingListsTable.$inferSelect | undefined,
  mappedCountsByPackingListId: Map<number, { bundles: Set<number>; slabs: Set<number> }>,
) {
  if (!packingList) return null;
  const mappedCounts = mappedCountsByPackingListId.get(packingList.id);
  return {
    id: packingList.id,
    supplierPackingListRef: buildSupplierPackingListRef(invoice.containerNumber, invoice.orderCode ?? null),
    packingListNumber: packingList.packingListNumber ?? null,
    documentUrl: `/api/storage/packing-lists/${packingList.id}/document`,
    documentFileName: packingList.documentFileName,
    totalBundleCount: packingList.totalBundleCount,
    totalSlabCount: packingList.totalSlabCount,
    mappedBundleCount: mappedCounts?.bundles.size ?? 0,
    mappedSlabCount: mappedCounts?.slabs.size ?? 0,
    summary: packingList.summary,
    ingestedBy: packingList.ingestedBy,
    createdAt: packingList.createdAt.toISOString(),
  };
}

function formatPerformanceInvoices(input: {
  ingestedInvoices: Array<typeof supplierInvoicesTable.$inferSelect>;
  supContainers: Array<typeof containersTable.$inferSelect>;
  packingListByInvoiceId: Map<number, typeof supplierPackingListsTable.$inferSelect>;
  mappedCountsByPackingListId: Map<number, { bundles: Set<number>; slabs: Set<number> }>;
}) {
  const seenInvoiceNums = new Set(input.ingestedInvoices.map((i) => i.vendorInvoiceNumber));
  const derivedContainerInvoices = input.supContainers
    .filter((c) => !seenInvoiceNums.has(c.vendorInvoiceNumber))
    .map((c) => ({
      id: -c.id,
      orderCode: null,
      supplierInvoiceRef: null,
      vendorInvoiceNumber: c.vendorInvoiceNumber,
      containerNumber: c.containerNumber,
      documentUrl: null,
      documentFileName: null,
      invoiceDate: c.createdAt.toISOString().slice(0, 10),
      etaDate: c.etaDate ?? null,
      currency: "USD",
      totalAmount: null,
      ingestedBy: "OPS_KD_MGR",
      createdAt: c.createdAt.toISOString(),
      packingList: null,
    }));

  const formattedIngested = input.ingestedInvoices.map((i) => ({
    id: i.id,
    orderCode: i.orderCode ?? null,
    supplierInvoiceRef: i.orderCode
      ? `${i.containerNumber.replace(/[\s-]/g, "")}_${i.orderCode}`
      : null,
    vendorInvoiceNumber: i.vendorInvoiceNumber,
    containerNumber: i.containerNumber,
    documentUrl: i.documentObjectPath ? `/api/storage/invoices/${i.id}/document` : null,
    documentFileName: i.documentFileName ?? null,
    invoiceDate: i.invoiceDate ?? null,
    etaDate: i.etaDate ?? null,
    currency: i.currency,
    totalAmount: i.totalAmount ?? null,
    ingestedBy: i.ingestedBy,
    createdAt: i.createdAt.toISOString(),
    packingList: formatIngestedInvoicePackingList(
      i,
      input.packingListByInvoiceId.get(i.id),
      input.mappedCountsByPackingListId,
    ),
  }));

  return [...formattedIngested, ...derivedContainerInvoices];
}

function formatPerformanceSlabBirthstone(bs: typeof birthstonesTable.$inferSelect | undefined) {
  return {
    birthstoneCode: bs?.birthstoneCode ?? "",
    speciesName: bs?.stoneSpeciesName ?? "",
    stoneClassName: bs?.stoneClassName ?? "",
    finishName: bs?.stoneFinishName ?? "",
    supplierName: bs?.supplierName ?? "",
  };
}

function formatPerformanceSlab(
  s: typeof slabsTable.$inferSelect,
  bsMap: Map<number, typeof birthstonesTable.$inferSelect>,
  quoteMap: Map<number, typeof salesQuotesTable.$inferSelect>,
) {
  const q = s.activeQuoteId ? quoteMap.get(s.activeQuoteId) : null;
  return {
    id: s.id,
    bundleId: s.bundleId,
    containerId: s.containerId,
    slabSeq: s.slabSeq,
    qbrSlabId: s.qbrSlabId,
    qbrRightRef: s.qbrRightRef,
    ...formatPerformanceSlabBirthstone(bsMap.get(s.birthstoneId)),
    lengthIn: s.lengthIn,
    widthIn: s.widthIn,
    sqFt: s.sqFt,
    salesQuotePrice: s.salesQuotePrice ?? null,
    whId: s.whId,
    whLocationId: s.whLocationId ?? null,
    whSlot: s.whSlot ?? null,
    denCode: s.denCode,
    originalDenCode: s.originalDenCode ?? null,
    movementStage: s.movementStage,
    stageLabel: getStageDef(s.movementStage).warehouseEvent,
    activeQuoteId: s.activeQuoteId ?? null,
    activeQuoteCode: q?.quoteCode ?? null,
    status: s.status,
  };
}

router.get("/suppliers/:supplierName/performance", async (req, res, next) => {
  try {
    const orgId = getTenantOrgId(req);
    await ensureSuppliersBackfilled(orgId);

    const rawParam = decodeURIComponent(req.params.supplierName ?? "").trim();
    const sup = await findSupplierByParam(rawParam, orgId);

    if (!sup) {
      res.status(404).json({ error: `Supplier "${rawParam}" not found.` });
      return;
    }
    await ensureLegacySupplierPoc(sup);
    const [
      birthstones,
      materialCatalog,
      allMaterialOrders,
      allPhysicalContainers,
      allContainers,
      allBundles,
      allSlabs,
      allQuotes,
      ingestedInvoices,
      pocs,
    ] = await Promise.all([
        db
          .select()
          .from(birthstonesTable)
          .where(and(eq(birthstonesTable.organizationId, orgId), eq(birthstonesTable.supplierId, sup.supplierCode))),
        listMaterialCatalog(orgId),
        db.select().from(materialOrdersTable).where(and(eq(materialOrdersTable.organizationId, orgId), eq(materialOrdersTable.status, 1))),
        db.select().from(physicalContainersTable).where(and(eq(physicalContainersTable.organizationId, orgId), eq(physicalContainersTable.status, 1))),
        db.select().from(containersTable).where(and(eq(containersTable.organizationId, orgId), eq(containersTable.status, 1))),
        db.select().from(bundlesTable).where(and(eq(bundlesTable.organizationId, orgId), eq(bundlesTable.status, 1))),
        db.select().from(slabsTable).where(and(eq(slabsTable.organizationId, orgId), eq(slabsTable.status, 1))),
        db.select().from(salesQuotesTable).where(eq(salesQuotesTable.organizationId, orgId)),
        db
          .select()
          .from(supplierInvoicesTable)
          .where(and(eq(supplierInvoicesTable.organizationId, orgId), eq(supplierInvoicesTable.supplierCode, sup.supplierCode)))
          .orderBy(desc(supplierInvoicesTable.createdAt)),
        db
          .select()
          .from(supplierContactsTable)
          .where(and(
          eq(supplierContactsTable.organizationId, orgId),
            eq(supplierContactsTable.supplierId, sup.id),
            eq(supplierContactsTable.status, 1),
          ))
          .orderBy(desc(supplierContactsTable.isPrimary), asc(supplierContactsTable.createdAt)),
      ]);
    const catalogByCode = new Map(materialCatalog.map((entry) => [entry.materialOrderCode, entry]));
    const physicalById = new Map(allPhysicalContainers.map((row) => [row.id, row]));
    const materialOrderByLegacyId = new Map(
      allMaterialOrders.flatMap((row) =>
        row.legacyContainerRowId == null ? [] : [[row.legacyContainerRowId, row] as const]),
    );
    const enrichedBirthstones = birthstones.map((bs) => {
      const entry = catalogByCode.get(bs.birthstoneCode);
      return entry
        ? {
            ...bs,
            supplierName: entry.supplierName,
            stoneClassName: entry.stoneClassName,
            stoneSpeciesName: entry.stoneSpeciesName,
            stoneFinishName: entry.stoneFinishName,
            defaultPricePerSqFt: entry.defaultPricePerSqFt ?? bs.defaultPricePerSqFt,
          }
        : bs;
    });
    const enrichedContainers = allContainers.map((c) => {
      const order = materialOrderByLegacyId.get(c.id);
      const physical = order?.physicalContainerRowId != null ? physicalById.get(order.physicalContainerRowId) : undefined;
      return physical
        ? { ...c, containerNumber: physical.containerId, qbrContainerId: order!.materialOrderId }
        : c;
    });

    const ingestedPackingLists = ingestedInvoices.length
      ? await db
          .select()
          .from(supplierPackingListsTable)
          .where(inArray(
            supplierPackingListsTable.supplierInvoiceId,
            ingestedInvoices.map((invoice) => invoice.id),
          ))
      : [];
    const packingListItems = ingestedPackingLists.length
      ? await db
          .select({
            supplierPackingListId: supplierPackingListItemsTable.supplierPackingListId,
            bundleId: supplierPackingListItemsTable.bundleId,
            slabId: supplierPackingListItemsTable.slabId,
          })
          .from(supplierPackingListItemsTable)
          .where(inArray(
            supplierPackingListItemsTable.supplierPackingListId,
            ingestedPackingLists.map((packingList) => packingList.id),
          ))
      : [];
    const mappedCountsByPackingListId = buildMappedPackingListCounts(packingListItems);
    const packingListByInvoiceId = new Map(
      ingestedPackingLists.map((packingList) => [packingList.supplierInvoiceId, packingList]),
    );

    const bsIds = new Set(enrichedBirthstones.map((b) => b.id));
    const bsMap = new Map(enrichedBirthstones.map((b) => [b.id, b]));
    const quoteMap = new Map(allQuotes.map((q) => [q.id, q]));

    const supContainers = enrichedContainers.filter((c) => bsIds.has(c.birthstoneId));
    const supContainerIds = new Set(supContainers.map((c) => c.id));
    const supBundles = allBundles.filter((b) => supContainerIds.has(b.containerId));
    const supSlabs = allSlabs.filter((s) => bsIds.has(s.birthstoneId));
    const inventoryRollups = buildInventoryRollups({
      materialOrders: supContainers.map((row) => ({
        id: row.id,
        orderId: row.orderId,
        supplierInvoiceId: row.supplierInvoiceId,
        containerNumber: row.containerNumber,
        vendorInvoiceNumber: row.vendorInvoiceNumber,
        denCode: row.denCode,
        whId: row.whId,
        status: row.status,
        supplierCode: sup.supplierCode,
      })),
      bundles: supBundles.map((row) => ({
        id: row.id,
        containerId: row.containerId,
        whId: row.whId,
        status: row.status,
        supplierCode: sup.supplierCode,
      })),
      slabs: supSlabs.map((row) => ({
        id: row.id,
        whId: row.whId,
        movementStage: row.movementStage,
        status: row.status,
        sqFt: row.slabSqft ?? row.sqFt,
        supplierCode: sup.supplierCode,
      })),
    });

    const slabCountByBs = new Map<number, number>();
    const slabCountByContainer = new Map<number, number>();
    const bundleCountByContainer = new Map<number, number>();
    for (const b of supBundles) {
      bundleCountByContainer.set(b.containerId, (bundleCountByContainer.get(b.containerId) ?? 0) + 1);
    }
    for (const s of supSlabs) {
      slabCountByBs.set(s.birthstoneId, (slabCountByBs.get(s.birthstoneId) ?? 0) + 1);
      slabCountByContainer.set(s.containerId, (slabCountByContainer.get(s.containerId) ?? 0) + 1);
    }

    const totalSlabs = inventoryRollups.totalSlabs;
    const totalSqFt = Math.round(inventoryRollups.totalSquareFeet * 100) / 100;
    const availableShowroomSlabs = supSlabs.filter(
      (s) => s.movementStage === 15 && s.activeQuoteId == null,
    ).length;
    const lockedInQuotesSlabs = supSlabs.filter(
      (s) =>
        (s.movementStage === 14 && s.activeQuoteId != null) ||
        s.movementStage === 16 ||
        s.movementStage === 17 ||
        s.movementStage === 18,
    ).length;
    const slabsByWarehouse = new Map(inventoryRollups.byWarehouse.map((row) => [row.whId, row.slabCount]));
    const soldSlabs = slabsByWarehouse.get(3) ?? 0;
    const inTransitSlabs = slabsByWarehouse.get(0) ?? 0;
    const houstonSlabs = slabsByWarehouse.get(1) ?? 0;

    const sellThroughRate =
      totalSlabs > 0
        ? Math.round(((soldSlabs + lockedInQuotesSlabs) / totalSlabs) * 1000) / 10
        : 0;

    const financials = computeSupplierSlabFinancials(supSlabs, bsMap, enrichedBirthstones);
    const invoices = formatPerformanceInvoices({
      ingestedInvoices,
      supContainers,
      packingListByInvoiceId,
      mappedCountsByPackingListId,
    });

    res.json({
      supplier: formatSupplierSummary(sup, birthstones.length, totalSlabs),
      pocs: pocs.map((poc) => ({
        id: poc.id,
        name: poc.name,
        title: poc.title ?? null,
        email: poc.email ?? null,
        phone: poc.phone ?? null,
        isPrimary: poc.isPrimary,
        createdAt: poc.createdAt.toISOString(),
      })),
      metrics: {
        totalContainers: new Set(
          supContainers.map(
            (c) => `${c.containerNumber.replace(/-\d+$/, "").replace(/[\s-]/g, "")}::${c.vendorInvoiceNumber}`,
          ),
        ).size,
        totalBundles: inventoryRollups.totalBundles,
        totalSlabs,
        totalSqFt,
        availableShowroomSlabs,
        lockedInQuotesSlabs,
        soldSlabs,
        inTransitSlabs,
        houstonSlabs,
        sellThroughRate,
        inventoryValue: financials.inventoryValue,
        quotedPipelineValue: financials.quotedPipelineValue,
        realizedRevenue: financials.realizedRevenue,
        avgPricePerSqFt: financials.avgPricePerSqFt,
        invoiceCount: invoices.length,
      },
      birthstones: enrichedBirthstones.map((b) => ({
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
        slabCount: slabCountByBs.get(b.id) ?? 0,
      })),
      containers: supContainers.map((c) => {
        const bs = bsMap.get(c.birthstoneId);
        return {
          id: c.id,
          containerNumber: c.containerNumber,
          vendorInvoiceNumber: c.vendorInvoiceNumber,
          birthstoneId: c.birthstoneId,
          birthstoneCode: bs?.birthstoneCode ?? "",
          qbrContainerId: c.qbrContainerId,
          whId: c.whId,
          denCode: c.denCode,
          movementStage: c.movementStage,
          stageLabel: getStageDef(c.movementStage).warehouseEvent,
          status: c.status,
          bundleCount: bundleCountByContainer.get(c.id) ?? 0,
          slabCount: slabCountByContainer.get(c.id) ?? 0,
          etaDate: c.etaDate ?? null,
          createdAt: c.createdAt.toISOString(),
        };
      }),
      invoices,
      slabs: supSlabs.map((s) => formatPerformanceSlab(s, bsMap, quoteMap)),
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

    const orgId = getTenantOrgId(req);
    const [catalogRows, legacyRows, slabs] = await Promise.all([
      listMaterialCatalog(orgId),
      db.select().from(birthstonesTable).where(eq(birthstonesTable.organizationId, orgId)),
      db.select().from(slabsTable).where(and(eq(slabsTable.organizationId, orgId), eq(slabsTable.status, 1))),
    ]);

    // Prefer the normalized TCF catalog. Legacy-only rows remain readable
    // until all existing writers have moved over and their foreign keys are cut over.
    const catalogByCode = new Map(catalogRows.map((row) => [row.materialOrderCode, row]));
    const countByBs = new Map<number, number>();
    for (const s of slabs) {
      countByBs.set(s.birthstoneId, (countByBs.get(s.birthstoneId) ?? 0) + 1);
    }

    let result = legacyRows.map((legacy) => formatMaterialCatalogRow(
      legacy,
      catalogByCode.get(legacy.birthstoneCode) ?? projectLegacyMaterial(legacy),
      countByBs.get(legacy.id) ?? 0,
    ));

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
          b.materialOrderCode.toLowerCase().includes(q) ||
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
    const materialOrderCode = buildMaterialOrderCode(
      d.supplierId,
      buildMaterialCode(
        d.stoneClassId,
        d.stoneSpeciesId,
        d.stoneFinishId,
      ),
    );

    const orgId = getTenantOrgId(req);
    const existing = await db
      .select()
      .from(birthstonesTable)
      .where(and(
        eq(birthstonesTable.organizationId, orgId),
        eq(birthstonesTable.birthstoneCode, materialOrderCode),
      ));
    if (existing.length > 0) {
      res.status(400).json({ error: `Material order code ${materialOrderCode} already exists.` });
      return;
    }

    const [created] = await db.transaction(async (tx) => {
      await ensureMaterialCatalogEntry(tx, {
        organizationId: orgId,
        stoneSupplierId: d.supplierId,
        supplierName: d.supplierName,
        stoneClassId: d.stoneClassId,
        stoneClassName: d.stoneClassName,
        stoneSpeciesId: d.stoneSpeciesId,
        stoneSpeciesName: d.stoneSpeciesName,
        stoneFinishId: d.stoneFinishId,
        stoneFinishName: d.stoneFinishName,
        defaultPricePerSqFt: d.defaultPricePerSqFt,
      });

      await tx
        .insert(suppliersTable)
        .values({
          organizationId: orgId,
          supplierCode: d.supplierId.toUpperCase(),
          name: d.supplierName.trim(),
        })
        .onConflictDoNothing();

      return tx
        .insert(birthstonesTable)
        .values({
          organizationId: orgId,
          supplierId: d.supplierId.toUpperCase(),
          supplierName: d.supplierName.trim(),
          stoneClassId: d.stoneClassId.toUpperCase(),
          stoneClassName: d.stoneClassName.trim(),
          stoneSpeciesId: d.stoneSpeciesId.toUpperCase(),
          stoneSpeciesName: d.stoneSpeciesName.trim(),
          stoneFinishId: d.stoneFinishId.toUpperCase(),
          stoneFinishName: d.stoneFinishName.trim(),
          birthstoneCode: materialOrderCode,
          defaultPricePerSqFt: d.defaultPricePerSqFt,
        })
        .returning();
    });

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
      materialCode: buildMaterialCode(d.stoneClassId, d.stoneSpeciesId, d.stoneFinishId),
      materialOrderCode,
      materialName: `${d.stoneSpeciesName.trim()} ${d.stoneFinishName.trim()}`,
      materialDescription: "",
      birthstoneCode: created!.birthstoneCode,
      defaultPricePerSqFt: created!.defaultPricePerSqFt,
      slabCount: 0,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
