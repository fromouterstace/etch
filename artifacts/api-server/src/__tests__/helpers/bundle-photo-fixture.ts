import { eq } from "drizzle-orm";
import {
  birthstonesTable,
  bundlePhotosTable,
  bundlesTable,
  containersTable,
  db,
  slabsTable,
  supplierInvoicesTable,
} from "@workspace/db";
import { canonicalSupplierInvoice } from "../fixtures/canonical-supplier-documents.js";

export async function createInvoiceBundle(organizationId: number) {
  const [invoice] = await db.insert(supplierInvoicesTable).values({
    organizationId,
    orderCode: "126.7.THR",
    supplierCode: canonicalSupplierInvoice.supplierCode,
    supplierName: canonicalSupplierInvoice.supplierName,
    vendorInvoiceNumber: canonicalSupplierInvoice.vendorInvoiceNumber,
    containerNumber: canonicalSupplierInvoice.containerNumber,
    denCode: "0.0.1",
    movementStage: -1,
    currency: "USD",
    ingestedBy: "TEST_CANON",
  }).returning();
  const [birthstone] = await db.insert(birthstonesTable).values({
    organizationId,
    supplierId: canonicalSupplierInvoice.supplierCode,
    supplierName: canonicalSupplierInvoice.supplierName,
    stoneClassId: "QTE",
    stoneClassName: "Quartzite",
    stoneSpeciesId: "BEL",
    stoneSpeciesName: "Bellagio",
    stoneFinishId: "POL",
    stoneFinishName: "Polished",
    birthstoneCode: "THRQTEBELPOL",
    defaultPricePerSqFt: 95,
  }).returning();
  const [container] = await db.insert(containersTable).values({
    organizationId,
    containerNumber: canonicalSupplierInvoice.containerNumber,
    vendorInvoiceNumber: invoice!.vendorInvoiceNumber,
    supplierInvoiceId: invoice!.id,
    birthstoneId: birthstone!.id,
    qbrContainerId: "126.1.THRQTEBELPOL",
    whId: 0,
    denCode: "0.0.1",
    movementStage: -1,
  }).returning();
  const [bundle] = await db.insert(bundlesTable).values({
    organizationId,
    containerId: container!.id,
    bundleSeq: 1,
    qbrBundleId: "126.1.THRQTEBELPOL.1",
    qbrLeftRef: "FCIU 638409-5_126.1.THRQTEBELPOL.1",
    supplierBundleCode: "169460TH",
    whId: 0,
    denCode: "0.0.1",
    movementStage: -1,
  }).returning();
  await db.insert(slabsTable).values(
    Array.from({ length: 5 }, (_, index) => ({
      organizationId,
      bundleId: bundle!.id,
      containerId: container!.id,
      birthstoneId: birthstone!.id,
      slabSeq: index + 1,
      qbrSlabId: `126.1.THRQTEBELPOL.1.${index + 1}`,
      qbrRightRef: `THRQTEBELPOL.${index + 1}_FCIU6384095`,
      slabWidth: 120,
      slabHeight: 74,
      slabSqft: 61.67,
      whId: 0,
      denCode: "0.0.1",
      movementStage: -1,
    })),
  );

  return {
    invoiceId: invoice!.id,
    bundleId: bundle!.id,
    cleanup: async () => {
      await db.delete(bundlePhotosTable).where(eq(bundlePhotosTable.organizationId, organizationId));
      await db.delete(slabsTable).where(eq(slabsTable.bundleId, bundle!.id));
      await db.delete(bundlesTable).where(eq(bundlesTable.id, bundle!.id));
      await db.delete(containersTable).where(eq(containersTable.id, container!.id));
      await db.delete(birthstonesTable).where(eq(birthstonesTable.id, birthstone!.id));
      await db.delete(supplierInvoicesTable).where(eq(supplierInvoicesTable.id, invoice!.id));
    },
  };
}
