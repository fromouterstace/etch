import { randomUUID } from 'node:crypto';
import { Readable } from 'stream';
import {
  bundlePhotosTable,
  db,
  supplierInvoicesTable,
  supplierPackingListsTable,
} from '@workspace/db';
import { and, eq } from 'drizzle-orm';
import {
  GetSupplierInvoiceDocumentParams,
  GetSupplierPackingListDocumentParams,
  GetBundlePhotoImageParams,
  RequestUploadUrlBody,
  RequestUploadUrlResponse,
} from '@workspace/api-zod';
import { Router, type IRouter, type Request, type Response } from 'express';

import {
  isObjectPathAllowedForOrg,
  ObjectNotFoundError,
  ObjectStorageService,
} from '../lib/objectStorage';
import {
  assertWithinTenantStorageQuota,
  isInlineDisplayForbidden,
  recordTenantStorageUsage,
  registerPendingTenantFile,
} from '../lib/tenant-files';
import { getTenantOrgId } from '../middlewares/tenantMiddleware';
import { redirectToInternalPath, safeInternalPath } from '../lib/safe-redirect';

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const ALLOWED_CONTENT_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'text/plain',
  'text/csv',
]);

function hasAuthenticatedSession(
  req: Request,
): req is Request & { isAuthenticated: () => boolean } {
  if (
    !('isAuthenticated' in req) ||
    typeof req.isAuthenticated !== 'function'
  ) {
    return false;
  }

  return req.isAuthenticated();
}

/**
 * POST /storage/uploads/request-url
 *
 * Request a presigned URL for file upload.
 * The client sends JSON metadata (name, size, contentType) — NOT the file.
 * Then uploads the file directly to the returned presigned URL.
 * Requires auth middleware so public callers cannot mint write-capable URLs.
 */
router.post(
  '/storage/uploads/request-url',
  async (req: Request, res: Response) => {
    if (!hasAuthenticatedSession(req)) {
      res.status(401).json({ error: 'Unauthorized' });

      return;
    }

    const parsed = RequestUploadUrlBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Missing or invalid required fields' });
      return;
    }

    try {
      const { name, size, contentType } = parsed.data;
      if (size > MAX_UPLOAD_BYTES) {
        res.status(413).json({ error: 'Invoice documents must be 20 MB or smaller.' });
        return;
      }
      if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
        res.status(415).json({ error: 'Unsupported invoice document type.' });
        return;
      }

      const organizationId = getTenantOrgId(req);
      const quota = await assertWithinTenantStorageQuota(organizationId, size);
      if (!quota.allowed) {
        res.status(402).json({ code: 'STORAGE_QUOTA_EXCEEDED', error: quota.error });
        return;
      }
      const fileId = randomUUID();
      const { uploadUrl: uploadURL, storageKey, bucketName } =
        await objectStorageService.getTenantFileUploadURL(organizationId, fileId, quota.storageBucket);
      const objectPath = `/objects/${storageKey}`;
      await registerPendingTenantFile({
        id: fileId,
        organizationId,
        storageKey,
        storageBucket: bucketName,
        originalName: name,
        sizeBytes: size,
        uploadedBy: req.user?.id ?? null,
      });

      res.json(
        RequestUploadUrlResponse.parse({
          uploadURL,
          objectPath,
          metadata: { name, size, contentType },
        }),
      );
    } catch (error) {
      req.log.error({ err: error }, 'Error generating upload URL');
      res.status(500).json({ error: 'Failed to generate upload URL' });
    }
  },
);

/**
 * GET /storage/public-objects/*
 *
 * Serve public assets from PUBLIC_OBJECT_SEARCH_PATHS.
 * These are unconditionally public — no authentication or ACL checks.
 * IMPORTANT: Always provide this endpoint when object storage is set up.
 */
router.get(
  '/storage/public-objects/*filePath',
  async (req: Request, res: Response) => {
    try {
      const raw = req.params.filePath;
      const filePath = Array.isArray(raw) ? raw.join('/') : raw;
      const file = await objectStorageService.searchPublicObject(filePath);
      if (!file) {
        res.status(404).json({ error: 'File not found' });
        return;
      }

      const response = await objectStorageService.downloadObject(file);

      res.status(response.status);
      response.headers.forEach((value, key) => res.setHeader(key, value));

      if (response.body) {
        const nodeStream = Readable.fromWeb(
          response.body as ReadableStream<Uint8Array>,
        );
        nodeStream.pipe(res);
      } else {
        res.end();
      }
    } catch (error) {
      req.log.error({ err: error }, 'Error serving public object');
      res.status(500).json({ error: 'Failed to serve public object' });
    }
  },
);

/**
 * GET /storage/objects/*
 *
 * Serve object entities from PRIVATE_OBJECT_DIR.
 * These are served from a separate path from /public-objects and can optionally
 * be protected with authentication or ACL checks based on the use case.
 */
router.get('/storage/invoices/:invoiceId/document', async (req: Request, res: Response) => {
  try {
    if (!req.isAuthenticated()) {
      const returnTo = safeInternalPath(req.originalUrl.startsWith('/api/storage/invoices/')
        ? req.originalUrl
        : '/');
      redirectToInternalPath(res, `/api/login?returnTo=${encodeURIComponent(returnTo)}`);
      return;
    }

    const params = GetSupplierInvoiceDocumentParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const organizationId = getTenantOrgId(req);
    const [invoice] = await db
      .select()
      .from(supplierInvoicesTable)
      .where(
        and(
          eq(supplierInvoicesTable.id, params.data.invoiceId),
          eq(supplierInvoicesTable.organizationId, organizationId),
        ),
      );
    if (!invoice?.documentObjectPath) {
      res.status(404).json({ error: 'Invoice document not found.' });
      return;
    }
    if (!isObjectPathAllowedForOrg(invoice.documentObjectPath, organizationId)) {
      res.status(403).json({ error: 'Document does not belong to your organization.' });
      return;
    }

    const objectFile =
      await objectStorageService.getObjectEntityFile(invoice.documentObjectPath);

    const response = await objectStorageService.downloadObject(objectFile);

    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const servedMime = response.headers.get('content-type');
    const dispMode = isInlineDisplayForbidden(servedMime) ? 'attachment' : 'inline';
    if (isInlineDisplayForbidden(servedMime)) {
      res.setHeader('Content-Type', 'application/octet-stream');
    }
    if (invoice.documentFileName) {
      const safeName = invoice.documentFileName.replace(/[\r\n"]/g, '_');
      res.setHeader(
        'Content-Disposition',
        `${dispMode}; filename*=UTF-8''${encodeURIComponent(safeName)}`,
      );
    }
    const contentLen = Number(response.headers.get('content-length') ?? 0);
    void recordTenantStorageUsage(organizationId, { egressBytesDelta: contentLen, requestsDelta: 1 });

    if (response.body) {
      const nodeStream = Readable.fromWeb(
        response.body as ReadableStream<Uint8Array>,
      );
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      req.log.warn({ err: error }, 'Object not found');
      res.status(404).json({ error: 'Object not found' });
      return;
    }
    req.log.error({ err: error }, 'Error serving invoice document');
    res.status(500).json({ error: 'Failed to serve object' });
  }
});

router.get('/storage/packing-lists/:packingListId/document', async (req: Request, res: Response) => {
  try {
    if (!req.isAuthenticated()) {
      const returnTo = safeInternalPath(req.originalUrl.startsWith('/api/storage/packing-lists/')
        ? req.originalUrl
        : '/');
      redirectToInternalPath(res, `/api/login?returnTo=${encodeURIComponent(returnTo)}`);
      return;
    }

    const params = GetSupplierPackingListDocumentParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const organizationId = getTenantOrgId(req);
    const [packingList] = await db
      .select()
      .from(supplierPackingListsTable)
      .where(eq(supplierPackingListsTable.id, params.data.packingListId));
    if (!packingList?.documentObjectPath) {
      res.status(404).json({ error: 'Packing-list document not found.' });
      return;
    }
    const [parentInvoice] = await db
      .select({ id: supplierInvoicesTable.id })
      .from(supplierInvoicesTable)
      .where(
        and(
          eq(supplierInvoicesTable.id, packingList.supplierInvoiceId),
          eq(supplierInvoicesTable.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!parentInvoice || !isObjectPathAllowedForOrg(packingList.documentObjectPath, organizationId)) {
      res.status(404).json({ error: 'Packing-list document not found.' });
      return;
    }

    const objectFile = await objectStorageService.getObjectEntityFile(packingList.documentObjectPath);
    const response = await objectStorageService.downloadObject(objectFile);
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const plMime = response.headers.get('content-type');
    const plDisp = isInlineDisplayForbidden(plMime) ? 'attachment' : 'inline';
    if (isInlineDisplayForbidden(plMime)) {
      res.setHeader('Content-Type', 'application/octet-stream');
    }
    const safeName = packingList.documentFileName.replace(/[\r\n"]/g, '_');
    res.setHeader(
      'Content-Disposition',
      `${plDisp}; filename*=UTF-8''${encodeURIComponent(safeName)}`,
    );
    const plBytes = Number(response.headers.get('content-length') ?? 0);
    void recordTenantStorageUsage(organizationId, { egressBytesDelta: plBytes, requestsDelta: 1 });

    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      req.log.warn({ err: error }, 'Packing-list object not found');
      res.status(404).json({ error: 'Object not found' });
      return;
    }
    req.log.error({ err: error }, 'Error serving packing-list document');
    res.status(500).json({ error: 'Failed to serve packing-list document' });
  }
});

router.get('/storage/bundle-photos/:photoId', async (req: Request, res: Response) => {
  try {
    if (!req.isAuthenticated()) {
      const returnTo = safeInternalPath(req.originalUrl.startsWith('/api/storage/bundle-photos/')
        ? req.originalUrl
        : '/');
      redirectToInternalPath(res, `/api/login?returnTo=${encodeURIComponent(returnTo)}`);
      return;
    }

    const params = GetBundlePhotoImageParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const organizationId = getTenantOrgId(req);
    const [photo] = await db
      .select()
      .from(bundlePhotosTable)
      .where(
        and(
          eq(bundlePhotosTable.id, params.data.photoId),
          eq(bundlePhotosTable.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!photo || !isObjectPathAllowedForOrg(photo.objectPath, organizationId)) {
      res.status(404).json({ error: 'Bundle photo not found.' });
      return;
    }

    const objectFile = await objectStorageService.getObjectEntityFile(photo.objectPath);
    const response = await objectStorageService.downloadObject(objectFile);
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const safeName = photo.fileName.replace(/[\r\n"]/g, '_');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(safeName)}`);
    const photoBytes = Number(response.headers.get('content-length') ?? photo.size ?? 0);
    void recordTenantStorageUsage(organizationId, { egressBytesDelta: photoBytes, requestsDelta: 1 });
    if (response.body) {
      const nodeStream = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      req.log.warn({ err: error }, 'Bundle photo object not found');
      res.status(404).json({ error: 'Bundle photo not found.' });
      return;
    }
    req.log.error({ err: error }, 'Error serving bundle photo');
    res.status(500).json({ error: 'Failed to serve bundle photo' });
  }
});

export default router;
