import { and, asc, eq, inArray } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  AddBundlePhotoBody,
  AddBundlePhotoParams,
  AddBundlePhotoResponse,
  DeleteBundlePhotoParams,
  DeleteBundlePhotoResponse,
  GetSupplierInvoiceBundlePhotosParams,
  GetSupplierInvoiceBundlePhotosResponse,
} from "@workspace/api-zod";
import {
  bundlePhotosTable,
  bundlesTable,
  containersTable,
  db,
  materialOrdersTable,
  supplierInvoicesTable,
} from "@workspace/db";
import { ObjectStorageService, isObjectPathAllowedForOrg } from "../lib/objectStorage";
import {
  finalizeTenantFileByObjectPath,
  isCanonicalTenantUploadPath,
  softDeleteTenantFileByObjectPath,
} from "../lib/tenant-files";
import { getTenantOrgId } from "../middlewares/tenantMiddleware";

const router: IRouter = Router();
const objectStorage = new ObjectStorageService();
const MAX_PHOTO_BYTES = 20 * 1024 * 1024;
const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function isValidBundlePhotoUpload(
  organizationId: number,
  photo: { objectPath: string; contentType: string; size: number },
): boolean {
  return photo.size <= MAX_PHOTO_BYTES
    && PHOTO_TYPES.has(photo.contentType)
    && isCanonicalTenantUploadPath(photo.objectPath, organizationId)
    && isObjectPathAllowedForOrg(photo.objectPath, organizationId);
}

function photoUrl(photoId: number): string {
  return `/api/storage/bundle-photos/${photoId}`;
}

router.get("/suppliers/invoices/:invoiceId/bundle-photos", async (req, res): Promise<void> => {
  const params = GetSupplierInvoiceBundlePhotosParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const organizationId = getTenantOrgId(req);
  const [invoice] = await db
    .select({ id: supplierInvoicesTable.id })
    .from(supplierInvoicesTable)
    .where(and(
      eq(supplierInvoicesTable.id, params.data.invoiceId),
      eq(supplierInvoicesTable.organizationId, organizationId),
    ))
    .limit(1);
  if (!invoice) {
    res.status(404).json({ error: "Supplier invoice not found." });
    return;
  }

  const canonicalMaterialOrders = await db
    .select({ id: materialOrdersTable.id })
    .from(materialOrdersTable)
    .where(and(
      eq(materialOrdersTable.organizationId, organizationId),
      eq(materialOrdersTable.status, 1),
      eq(materialOrdersTable.supplierInvoiceId, invoice.id),
    ));

  const canonicalIds = canonicalMaterialOrders.map((row) => row.id);
  const bundleRows = canonicalIds.length > 0
    ? await db
        .select({
          bundleId: bundlesTable.id,
          bundleQbrId: bundlesTable.qbrBundleId,
          bundleSeq: bundlesTable.bundleSeq,
          supplierBundleCode: bundlesTable.supplierBundleCode,
          supplierBlockCode: bundlesTable.supplierBlockCode,
        })
        .from(bundlesTable)
        .where(and(
          eq(bundlesTable.organizationId, organizationId),
          eq(bundlesTable.status, 1),
          inArray(bundlesTable.materialOrderRowId, canonicalIds),
        ))
        .orderBy(asc(bundlesTable.bundleSeq), asc(bundlesTable.id))
    : await db
        .select({
          bundleId: bundlesTable.id,
          bundleQbrId: bundlesTable.qbrBundleId,
          bundleSeq: bundlesTable.bundleSeq,
          supplierBundleCode: bundlesTable.supplierBundleCode,
          supplierBlockCode: bundlesTable.supplierBlockCode,
        })
        .from(bundlesTable)
        .innerJoin(containersTable, eq(containersTable.id, bundlesTable.containerId))
        .where(and(
          eq(bundlesTable.organizationId, organizationId),
          eq(bundlesTable.status, 1),
          eq(containersTable.organizationId, organizationId),
          eq(containersTable.status, 1),
          eq(containersTable.supplierInvoiceId, invoice.id),
        ))
        .orderBy(asc(bundlesTable.bundleSeq), asc(bundlesTable.id));

  const photoRows = bundleRows.length
    ? await db
        .select()
        .from(bundlePhotosTable)
        .where(and(
          eq(bundlePhotosTable.organizationId, organizationId),
          inArray(bundlePhotosTable.bundleId, bundleRows.map((bundle) => bundle.bundleId)),
        ))
        .orderBy(asc(bundlePhotosTable.createdAt), asc(bundlePhotosTable.id))
    : [];
  const photosByBundle = new Map<number, typeof photoRows>();
  for (const photo of photoRows) {
    const rows = photosByBundle.get(photo.bundleId) ?? [];
    rows.push(photo);
    photosByBundle.set(photo.bundleId, rows);
  }

  res.json(GetSupplierInvoiceBundlePhotosResponse.parse({
    invoiceId: invoice.id,
    bundles: bundleRows.map((bundle) => ({
      ...bundle,
      photos: (photosByBundle.get(bundle.bundleId) ?? []).map((photo) => ({
        id: photo.id,
        bundleId: photo.bundleId,
        fileName: photo.fileName,
        contentType: photo.contentType,
        size: photo.size,
        imageUrl: photoUrl(photo.id),
        createdAt: photo.createdAt,
      })),
    })),
  }));
});

router.post("/bundles/:bundleId/photos", async (req, res): Promise<void> => {
  const params = AddBundlePhotoParams.safeParse(req.params);
  const body = AddBundlePhotoBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const organizationId = getTenantOrgId(req);
  const bundleId = params.data.bundleId;
  const { objectPath, fileName, contentType, size } = body.data;
  if (!isValidBundlePhotoUpload(organizationId, { objectPath, contentType, size })) {
    res.status(400).json({ error: "Upload a JPEG, PNG, or WEBP bundle photo of 20 MB or less." });
    return;
  }

  const [bundle] = await db
    .select({ id: bundlesTable.id })
    .from(bundlesTable)
    .where(and(
      eq(bundlesTable.id, bundleId),
      eq(bundlesTable.organizationId, organizationId),
      eq(bundlesTable.status, 1),
    ))
    .limit(1);
  if (!bundle) {
    res.status(404).json({ error: "Bundle not found." });
    return;
  }

  try {
    const objectFile = await objectStorage.getObjectEntityFile(objectPath);
    const [metadata] = await objectFile.getMetadata();
    if (Number(metadata.size) !== size || metadata.contentType !== contentType) {
      res.status(400).json({ error: "Uploaded photo metadata does not match the stored image." });
      return;
    }
  } catch {
    res.status(400).json({ error: "The uploaded bundle photo could not be found in private storage." });
    return;
  }

  try {
    const [photo] = await db
      .insert(bundlePhotosTable)
      .values({ organizationId, bundleId, objectPath, fileName, contentType, size })
      .returning();
    await finalizeTenantFileByObjectPath({
      organizationId,
      objectPath,
      originalName: fileName,
      mimeType: contentType,
      sizeBytes: size,
      uploadedBy: req.user?.id ?? null,
    });
    res.status(201).json(AddBundlePhotoResponse.parse({
      id: photo!.id,
      bundleId: photo!.bundleId,
      fileName: photo!.fileName,
      contentType: photo!.contentType,
      size: photo!.size,
      imageUrl: photoUrl(photo!.id),
      createdAt: photo!.createdAt,
    }));
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      res.status(409).json({ error: "This uploaded photo is already assigned." });
      return;
    }
    throw error;
  }
});

router.delete("/bundles/:bundleId/photos/:photoId", async (req, res): Promise<void> => {
  const params = DeleteBundlePhotoParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const organizationId = getTenantOrgId(req);
  const [photo] = await db
    .select()
    .from(bundlePhotosTable)
    .where(and(
      eq(bundlePhotosTable.id, params.data.photoId),
      eq(bundlePhotosTable.bundleId, params.data.bundleId),
      eq(bundlePhotosTable.organizationId, organizationId),
    ))
    .limit(1);
  if (!photo || !isObjectPathAllowedForOrg(photo.objectPath, organizationId)) {
    res.status(404).json({ error: "Bundle photo not found." });
    return;
  }

  try {
    const file = await objectStorage.getObjectEntityFile(photo.objectPath);
    await file.delete({ ignoreNotFound: true });
  } catch (error) {
    req.log.error({ err: error, photoId: photo.id }, "Could not remove bundle photo from private storage");
    res.status(500).json({ error: "Could not remove the stored bundle photo." });
    return;
  }

  await db
    .delete(bundlePhotosTable)
    .where(and(
      eq(bundlePhotosTable.id, photo.id),
      eq(bundlePhotosTable.organizationId, organizationId),
    ));
  await softDeleteTenantFileByObjectPath(organizationId, photo.objectPath, photo.size);
  res.json(DeleteBundlePhotoResponse.parse({ deleted: true }));
});

export default router;
