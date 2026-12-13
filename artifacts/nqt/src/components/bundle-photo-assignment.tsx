import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { ImagePlus, LoaderCircle, Trash2 } from "lucide-react";
import {
  useAddBundlePhoto,
  useDeleteBundlePhoto,
  useGetSupplierInvoiceBundlePhotos,
  useRequestUploadUrl,
  type BundlePhoto,
} from "@workspace/api-client-react";
import { useAuth } from "@workspace/replit-auth-web";
import { Button } from "@/components/ui/button";
import { useInvalidateAll } from "@/lib/invalidate";
import { errMsg } from "@/lib/fmt";

const MAX_PHOTO_BYTES = 20 * 1024 * 1024;
const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;
type SupportedImageType = "image/jpeg" | "image/png" | "image/webp";

export interface BundlePhotoTarget {
  bundleId: number;
  bundleQbrId: string;
}

interface Props {
  invoiceId: number;
  requiredBundles?: BundlePhotoTarget[];
  requireOnePerBundle?: boolean;
  onAllAssignedChange?: (complete: boolean) => void;
}

function imageContentType(file: File): SupportedImageType | null {
  const mime = file.type.toLowerCase();
  if (mime === "image/jpg") return "image/jpeg";
  if (mime === "image/jpeg" || mime === "image/png" || mime === "image/webp") return mime;
  const name = file.name.toLowerCase();
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".webp")) return "image/webp";
  return null;
}

function BundlePhotoStatusBanners({
  auth,
  photosQuery,
  hasGroups,
}: {
  auth: ReturnType<typeof useAuth>;
  photosQuery: { isLoading: boolean; isError: boolean };
  hasGroups: boolean;
}) {
  const showEmpty =
    !auth.isLoading && auth.isAuthenticated && !photosQuery.isLoading && !photosQuery.isError && !hasGroups;
  return (
    <>
      {!auth.isAuthenticated && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
          <span>Sign in to upload and manage private bundle photos.</span>
          <Button type="button" size="sm" variant="outline" onClick={() => auth.login(window.location.pathname)}>
            Sign in
          </Button>
        </div>
      )}
      {photosQuery.isLoading && <p className="text-xs text-muted-foreground">Loading bundle photos…</p>}
      {photosQuery.isError && (
        <p role="alert" className="text-xs text-destructive">
          Could not load bundle photo assignments. Retry this step.
        </p>
      )}
      {showEmpty && <p className="text-xs text-muted-foreground">No active bundles were found for this invoice.</p>}
    </>
  );
}

function BundlePhotoHeader({
  bundleQbrId,
  bundleId,
  supplierBundleCode,
  supplierBlockCode,
  photoCount,
}: {
  bundleQbrId: string;
  bundleId: number;
  supplierBundleCode?: string | null;
  supplierBlockCode?: string | null;
  photoCount: number;
}) {
  const label = photoCount ? `${photoCount} photo${photoCount === 1 ? "" : "s"} assigned` : "Photo needed";
  const subtitleParts = [
    supplierBundleCode ? `crate_code ${supplierBundleCode}` : null,
    supplierBlockCode ? `block_code ${supplierBlockCode}` : null,
  ].filter(Boolean);
  const subtitle = subtitleParts.length > 0 ? subtitleParts.join(" · ") : `bundle_id ${bundleId}`;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <div className="font-mono text-sm font-semibold">{bundleQbrId}</div>
        <div className="font-mono text-xs text-muted-foreground">{subtitle}</div>
      </div>
      <div className={`text-xs font-medium ${photoCount ? "text-emerald-700" : "text-amber-700"}`}>
        {label}
      </div>
    </div>
  );
}

async function uploadValidatedBundlePhoto(input: {
  file: File;
  bundleId: number;
  requestUploadUrl: ReturnType<typeof useRequestUploadUrl>["mutateAsync"];
  addBundlePhoto: ReturnType<typeof useAddBundlePhoto>["mutateAsync"];
}) {
  const contentType = imageContentType(input.file);
  if (!contentType) {
    throw new Error(`${input.file.name} is not a JPEG, PNG, or WEBP image.`);
  }
  if (input.file.size <= 0 || input.file.size > MAX_PHOTO_BYTES) {
    throw new Error(`${input.file.name} must be 20 MB or smaller.`);
  }
  const upload = await input.requestUploadUrl({
    data: { name: input.file.name, size: input.file.size, contentType },
  });
  const response = await fetch(upload.uploadURL, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: input.file,
  });
  if (!response.ok) throw new Error(`Could not upload ${input.file.name} to private storage.`);
  await input.addBundlePhoto({
    bundleId: input.bundleId,
    data: {
      objectPath: upload.objectPath,
      fileName: input.file.name.slice(0, 255),
      contentType,
      size: input.file.size,
    },
  });
}

function BundlePhotoCard({
  bundle,
  isAuthenticated,
  isBusy,
  isLoading,
  uploadProgress,
  inputRef,
  onFiles,
  onDelete,
  onTriggerUpload,
}: {
  bundle: {
    bundleId: number;
    bundleQbrId: string;
    supplierBundleCode?: string | null;
    supplierBlockCode?: string | null;
    photos: BundlePhoto[];
  };
  isAuthenticated: boolean;
  isBusy: boolean;
  isLoading: boolean;
  uploadProgress: string;
  inputRef: (el: HTMLInputElement | null) => void;
  onFiles: (bundleId: number, event: ChangeEvent<HTMLInputElement>) => void;
  onDelete: (bundleId: number, photoId: number) => void;
  onTriggerUpload: () => void;
}) {
  return (
    <article
      className="space-y-3 rounded-lg border p-3"
      data-testid={`bundle-photo-card-${bundle.bundleId}`}
    >
      <BundlePhotoHeader
        bundleQbrId={bundle.bundleQbrId}
        bundleId={bundle.bundleId}
        supplierBundleCode={bundle.supplierBundleCode}
        supplierBlockCode={bundle.supplierBlockCode}
        photoCount={bundle.photos.length}
      />

      {bundle.photos.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {bundle.photos.map((photo: BundlePhoto) => (
            <div key={photo.id} className="group relative overflow-hidden rounded-md border">
              <img
                src={apiUrl(photo.imageUrl)}
                alt={`${bundle.bundleQbrId} — ${photo.fileName}`}
                className="h-24 w-full object-cover"
                loading="lazy"
              />
              <div className="flex items-center justify-between gap-1 p-1.5">
                <span className="truncate text-[10px] text-muted-foreground" title={photo.fileName}>
                  {photo.fileName}
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${photo.fileName} from ${bundle.bundleQbrId}`}
                  onClick={() => onDelete(bundle.bundleId, photo.id)}
                  disabled={!isAuthenticated || isBusy}
                  className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        multiple
        className="hidden"
        aria-label={`Photos for bundle ${bundle.bundleQbrId}`}
        data-testid={`input-bundle-photo-${bundle.bundleId}`}
        onChange={(event) => void onFiles(bundle.bundleId, event)}
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={onTriggerUpload}
        disabled={!isAuthenticated || isBusy || isLoading}
        data-testid={`button-add-bundle-photo-${bundle.bundleId}`}
      >
        {isBusy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
        {isBusy ? uploadProgress || "Saving…" : "Add photos"}
      </Button>
    </article>
  );
}

function resolveBundlePhotoGroups(
  requiredBundles: BundlePhotoTarget[] | undefined,
  storedBundles: Array<{
    bundleId: number;
    bundleQbrId: string;
    supplierBundleCode?: string | null;
    supplierBlockCode?: string | null;
    photos: BundlePhoto[];
  }>,
) {
  if (!requiredBundles) return storedBundles;
  return requiredBundles.map((target) => {
    const stored = storedBundles.find((bundle) => bundle.bundleId === target.bundleId);
    return {
      bundleId: target.bundleId,
      bundleQbrId: target.bundleQbrId || stored?.bundleQbrId || `Bundle ${target.bundleId}`,
      supplierBundleCode: stored?.supplierBundleCode ?? null,
      supplierBlockCode: stored?.supplierBlockCode ?? null,
      photos: stored?.photos ?? [],
    };
  });
}

function computePhotoAssignmentSummary(input: {
  isLoading: boolean;
  isError: boolean;
  requireOnePerBundle: boolean;
  groups: Array<{ bundleId: number; bundleQbrId: string; photos: BundlePhoto[] }>;
}) {
  const missingPhotoCount = input.groups.filter((bundle) => bundle.photos.length === 0).length;
  const ready = !input.isLoading && !input.isError;
  return {
    missingPhotoCount,
    allHavePhotos: ready && input.groups.length > 0 && missingPhotoCount === 0,
    showMissingNotice: input.requireOnePerBundle && ready && missingPhotoCount > 0,
  };
}

export function BundlePhotoAssignment({
  invoiceId,
  requiredBundles,
  requireOnePerBundle = false,
  onAllAssignedChange,
}: Props) {
  const auth = useAuth();
  const invalidate = useInvalidateAll();
  const inputRefs = useRef<Record<number, HTMLInputElement | null>>({});
  const [busyBundleId, setBusyBundleId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [uploadProgress, setUploadProgress] = useState("");
  const photosQuery = useGetSupplierInvoiceBundlePhotos(invoiceId, {
    query: { enabled: invoiceId > 0 && auth.isAuthenticated, refetchOnMount: "always" },
  });
  const uploadUrl = useRequestUploadUrl();
  const addPhoto = useAddBundlePhoto();
  const deletePhoto = useDeleteBundlePhoto();
  const storedBundles = photosQuery.data?.bundles ?? [];
  const groups = useMemo(
    () => resolveBundlePhotoGroups(requiredBundles, storedBundles),
    [requiredBundles, storedBundles],
  );
  const { missingPhotoCount, allHavePhotos, showMissingNotice } = computePhotoAssignmentSummary({
    isLoading: photosQuery.isLoading,
    isError: photosQuery.isError,
    requireOnePerBundle,
    groups,
  });

  useEffect(() => {
    if (requireOnePerBundle) onAllAssignedChange?.(allHavePhotos);
  }, [allHavePhotos, onAllAssignedChange, requireOnePerBundle]);

  const handleFiles = async (bundleId: number, event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) return;
    setError("");
    setUploadProgress("");
    setBusyBundleId(bundleId);
    let uploaded = 0;
    try {
      for (const [index, file] of files.entries()) {
        setUploadProgress(`Uploading ${index + 1} of ${files.length}…`);
        await uploadValidatedBundlePhoto({
          file,
          bundleId,
          requestUploadUrl: uploadUrl.mutateAsync,
          addBundlePhoto: addPhoto.mutateAsync,
        });
        uploaded += 1;
      }
    } catch (caught) {
      setError(errMsg(caught));
    } finally {
      setBusyBundleId(null);
      setUploadProgress("");
      if (uploaded > 0) invalidate();
    }
  };

  const handleDelete = async (bundleId: number, photoId: number) => {
    setError("");
    setBusyBundleId(bundleId);
    try {
      await deletePhoto.mutateAsync({ bundleId, photoId });
      invalidate();
    } catch (caught) {
      setError(errMsg(caught));
    } finally {
      setBusyBundleId(null);
    }
  };

  return (
    <section className="space-y-3 rounded-xl border bg-background p-4" data-testid="bundle-photo-assignment">
      <div>
        <h3 className="text-sm font-semibold">Bundle photos</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {requireOnePerBundle
            ? "Add at least one photo to every assigned bundle before saving the packing list."
            : "Attach photos to each bundle now. Any missing bundle photos will be requested in the packing-list wizard."}
        </p>
      </div>

      <BundlePhotoStatusBanners auth={auth} photosQuery={photosQuery} hasGroups={groups.length > 0} />

      <div className="space-y-3">
        {groups.map((bundle) => (
          <BundlePhotoCard
            key={bundle.bundleId}
            bundle={bundle}
            isAuthenticated={auth.isAuthenticated}
            isBusy={busyBundleId === bundle.bundleId}
            isLoading={photosQuery.isLoading}
            uploadProgress={uploadProgress}
            inputRef={(element) => { inputRefs.current[bundle.bundleId] = element; }}
            onFiles={handleFiles}
            onDelete={handleDelete}
            onTriggerUpload={() => inputRefs.current[bundle.bundleId]?.click()}
          />
        ))}
      </div>

      {showMissingNotice && (
        <p className="text-xs font-medium text-amber-700">
          {missingPhotoCount} bundle(s) still need a photo.
        </p>
      )}
      {requireOnePerBundle && allHavePhotos && (
        <p className="text-xs font-medium text-emerald-700">Every assigned bundle has at least one photo.</p>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </section>
  );
}
