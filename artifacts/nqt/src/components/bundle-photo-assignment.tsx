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
  const groups = useMemo(() => {
    if (!requiredBundles) return storedBundles;
    return requiredBundles.map((target) => {
      const stored = storedBundles.find((bundle) => bundle.bundleId === target.bundleId);
      return {
        bundleId: target.bundleId,
        bundleQbrId: target.bundleQbrId || stored?.bundleQbrId || `Bundle ${target.bundleId}`,
        photos: stored?.photos ?? [],
      };
    });
  }, [requiredBundles, storedBundles]);
  const allHavePhotos =
    !photosQuery.isLoading &&
    !photosQuery.isError &&
    groups.length > 0 &&
    groups.every((bundle) => bundle.photos.length > 0);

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
        const contentType = imageContentType(file);
        if (!contentType) {
          throw new Error(`${file.name} is not a JPEG, PNG, or WEBP image.`);
        }
        if (file.size <= 0 || file.size > MAX_PHOTO_BYTES) {
          throw new Error(`${file.name} must be 20 MB or smaller.`);
        }
        setUploadProgress(`Uploading ${index + 1} of ${files.length}…`);
        const upload = await uploadUrl.mutateAsync({
          data: { name: file.name, size: file.size, contentType },
        });
        const response = await fetch(upload.uploadURL, {
          method: "PUT",
          headers: { "Content-Type": contentType },
          body: file,
        });
        if (!response.ok) throw new Error(`Could not upload ${file.name} to private storage.`);
        await addPhoto.mutateAsync({
          bundleId,
          data: {
            objectPath: upload.objectPath,
            fileName: file.name.slice(0, 255),
            contentType,
            size: file.size,
          },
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
        <p role="alert" className="text-xs text-destructive">Could not load bundle photo assignments. Retry this step.</p>
      )}
      {!auth.isLoading && auth.isAuthenticated && !photosQuery.isLoading && !photosQuery.isError && groups.length === 0 && (
        <p className="text-xs text-muted-foreground">No active bundles were found for this invoice.</p>
      )}

      <div className="space-y-3">
        {groups.map((bundle) => (
          <article
            key={bundle.bundleId}
            className="space-y-3 rounded-lg border p-3"
            data-testid={`bundle-photo-card-${bundle.bundleId}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-mono text-sm font-semibold">{bundle.bundleQbrId}</div>
                <div className="text-xs text-muted-foreground">bundle_id {bundle.bundleId}</div>
              </div>
              <div className={`text-xs font-medium ${bundle.photos.length ? "text-emerald-700" : "text-amber-700"}`}>
                {bundle.photos.length ? `${bundle.photos.length} photo${bundle.photos.length === 1 ? "" : "s"} assigned` : "Photo needed"}
              </div>
            </div>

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
                        onClick={() => handleDelete(bundle.bundleId, photo.id)}
                        disabled={!auth.isAuthenticated || busyBundleId === bundle.bundleId}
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
              ref={(element) => { inputRefs.current[bundle.bundleId] = element; }}
              type="file"
              accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
              multiple
              className="hidden"
              aria-label={`Photos for bundle ${bundle.bundleQbrId}`}
              data-testid={`input-bundle-photo-${bundle.bundleId}`}
              onChange={(event) => void handleFiles(bundle.bundleId, event)}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => inputRefs.current[bundle.bundleId]?.click()}
              disabled={!auth.isAuthenticated || busyBundleId === bundle.bundleId || photosQuery.isLoading}
              data-testid={`button-add-bundle-photo-${bundle.bundleId}`}
            >
              {busyBundleId === bundle.bundleId
                ? <LoaderCircle className="h-4 w-4 animate-spin" />
                : <ImagePlus className="h-4 w-4" />}
              {busyBundleId === bundle.bundleId ? uploadProgress || "Saving…" : "Add photos"}
            </Button>
          </article>
        ))}
      </div>

      {requireOnePerBundle && groups.length > 0 && !allHavePhotos && !photosQuery.isLoading && !photosQuery.isError && (
        <p className="text-xs font-medium text-amber-700">
          {groups.filter((bundle) => bundle.photos.length === 0).length} bundle(s) still need a photo.
        </p>
      )}
      {requireOnePerBundle && allHavePhotos && (
        <p className="text-xs font-medium text-emerald-700">Every assigned bundle has at least one photo.</p>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </section>
  );
}
