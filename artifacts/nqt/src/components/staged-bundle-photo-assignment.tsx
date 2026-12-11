import { useEffect, useState, type ChangeEvent } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";

const MAX_PHOTO_BYTES = 20 * 1024 * 1024;

export interface StagedBundlePhotoTarget {
  key: string;
  material: string;
  bundleSeq: number;
  bundleCount: number;
  files: File[];
}

interface Props {
  targets: StagedBundlePhotoTarget[];
  onFilesChange: (key: string, files: File[]) => void;
}

function StagedPhotoPreview({ file, onRemove }: { file: File; onRemove: () => void }) {
  const [previewUrl, setPreviewUrl] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <div className="flex min-w-0 items-center gap-2 rounded-md border p-1.5">
      {previewUrl && <img src={previewUrl} alt="" className="h-10 w-12 rounded object-cover" />}
      <span className="min-w-0 flex-1 truncate text-[11px]" title={file.name}>{file.name}</span>
      <Button type="button" size="icon" variant="ghost" className="h-7 w-7 shrink-0" aria-label={`Remove ${file.name}`} onClick={onRemove}>
        <Trash2 className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}

function isPhoto(file: File): boolean {
  const type = file.type.toLowerCase();
  const name = file.name.toLowerCase();
  return type === "image/jpeg" || type === "image/jpg" || type === "image/png" || type === "image/webp" ||
    name.endsWith(".jpg") || name.endsWith(".jpeg") || name.endsWith(".png") || name.endsWith(".webp");
}

export function StagedBundlePhotoAssignment({ targets, onFilesChange }: Props) {
  const [error, setError] = useState("");
  const handleFiles = (target: StagedBundlePhotoTarget, event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) return;
    const invalid = files.find((file) => !isPhoto(file) || file.size <= 0 || file.size > MAX_PHOTO_BYTES);
    if (invalid) {
      setError(`${invalid.name} must be a JPEG, PNG, or WEBP image of 20 MB or less.`);
      return;
    }
    setError("");
    onFilesChange(target.key, [...target.files, ...files]);
  };

  if (!targets.length) return null;

  return (
    <section className="space-y-3 rounded-xl border bg-background p-4" data-testid="staged-bundle-photo-assignment">
      <div>
        <h3 className="text-sm font-semibold">Assign bundle photos</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Choose photos for each planned crate now. etch creates the numeric bundle_id when you commit the invoice, then links each photo to that ID. Photos stay in this dialog until commit.
        </p>
      </div>
      <div className="space-y-2">
        {targets.map((target) => (
          <article key={target.key} className="space-y-2 rounded-lg border p-3" data-testid={`planned-bundle-photo-${target.key}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold">Planned bundle {target.bundleSeq} of {target.bundleCount}</div>
                <div className="truncate text-[11px] text-muted-foreground">{target.material}</div>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium hover:bg-muted">
                <ImagePlus className="h-3.5 w-3.5" />
                Add photos
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                  multiple
                  className="sr-only"
                  aria-label={`Photos for planned bundle ${target.bundleSeq}`}
                  data-testid={`input-planned-bundle-photo-${target.key}`}
                  onChange={(event) => handleFiles(target, event)}
                />
              </label>
            </div>
            {target.files.length > 0 ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {target.files.map((file, index) => (
                  <StagedPhotoPreview
                    key={`${file.name}-${file.size}-${index}`}
                    file={file}
                    onRemove={() => onFilesChange(target.key, target.files.filter((_, i) => i !== index))}
                  />
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-amber-700">No photo selected for this planned bundle.</p>
            )}
          </article>
        ))}
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </section>
  );
}
