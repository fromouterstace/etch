import { useMemo, useState, useRef, type ChangeEvent } from "react";
import { useLocation } from "wouter";
import {
  Sparkles,
  Upload,
  FileText,
  AlertTriangle,
  CheckCircle2,
  ShieldCheck,
  Building2,
  Plus,
  Trash2,
  ArrowRight,
  Loader2,
  Info,
} from "lucide-react";
import {
  useIngestSupplierInvoice,
  useCommitSupplierInvoice,
  useAddBundlePhoto,
  useRequestUploadUrl,
  type Supplier,
  type InvoiceIngestResult,
  type SupplierInput,
  type IngestedInvoiceMeta,
  type IngestedLineItem,
  type InvoiceCommitResult,
} from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { useOperator } from "@/lib/operator";
import { useInvalidateAll } from "@/lib/invalidate";
import { errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import { useAuth } from "@workspace/replit-auth-web";
import { BundlePhotoAssignment } from "@/components/bundle-photo-assignment";
import { StagedBundlePhotoAssignment } from "@/components/staged-bundle-photo-assignment";

const SAMPLE_NEW_SUPPLIER_INVOICE = `COMMERCIAL INVOICE & PACKING LIST
Supplier: Brasigran Stone Exports Ltda.
Origin: Cachoeiro de Itapemirim, Espirito Santo, Brazil
Contact: Lucas Oliveira | exports@brasigran.com.br | +55 28 3522-9104
Invoice No: BRG-2026-4412
Invoice Date: 2026-12-08
Container No: TCF26-058
Vessel ETA Houston: 2026-12-28
Currency: USD

LINE ITEMS:
1) Patagonia Quartzite Polished (2cm)
   - Block: BLK-7741 | Bundle Code: BG-118
   - Quantity: 2 bundles x 6 slabs = 12 slabs
   - Avg Slab Size: 122" x 74" (62.69 sq ft/slab)
   - Unit Price: $1,420.00 / m² (~$131.92 / sq ft)

2) Mont Blanc Quartzite Honed (3cm)
   - Block: BLK-7749 | Bundle Code: BG-119
   - Quantity: 1 bundle x 5 slabs = 5 slabs
   - Avg Slab Size: 118" x 72" (59.00 sq ft/slab)
   - Unit Price: $114.50 / sq ft

Invoice Total: $133,004.50 USD`;

const SAMPLE_EXISTING_SUPPLIER_INVOICE = `COMMERCIAL INVOICE
Vendor: Terra Granite & Marble Brazil
Invoice #: TGM-BR-9012
Date: 2026-12-09
Container: TCF26-059
ETA Port of Houston: 2026-12-29

Items:
1. Taj Mahal Quartzite — Leathered Finish
   2 Bundles, 5 Slabs per bundle, 63.0 sq ft avg
   Block: BLK-955, Bundle Ref: BR-4510
   Rate: $118.00 / sq ft

Total: $74,340.00 USD`;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existingSuppliers: Supplier[];
}

type Step = "upload" | "verify" | "done";

export function SupplierInvoiceIngestDialog({ open, onOpenChange, existingSuppliers }: Props) {
  const [, navigate] = useLocation();
  const { code: operatorCode } = useOperator();
  const auth = useAuth();
  const inv = useInvalidateAll();
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<Step>("upload");
  const [invoiceText, setInvoiceText] = useState("");
  const [fileName, setFileName] = useState<string>("");
  const [mimeType, setMimeType] = useState<string>("");
  const [fileBase64, setFileBase64] = useState<string>("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadedDocument, setUploadedDocument] = useState<{
    objectPath: string;
    fileName: string;
    contentType: string;
    size: number;
  } | null>(null);
  const [isUploadingDocument, setIsUploadingDocument] = useState(false);

  // Editable verification state populated by Claude
  const [ingestResult, setIngestResult] = useState<InvoiceIngestResult | null>(null);
  const [createNewSupplier, setCreateNewSupplier] = useState(false);
  const [supplierForm, setSupplierForm] = useState<SupplierInput>({
    supplierCode: "",
    name: "",
    country: "",
    contactName: "",
    contactEmail: "",
    contactPhone: "",
    notes: "",
  });
  const [invoiceMeta, setInvoiceMeta] = useState<IngestedInvoiceMeta>({
    vendorInvoiceNumber: "",
    containerNumber: "",
    invoiceDate: null,
    etaDate: null,
    currency: "USD",
    totalAmount: null,
  });
  const [lineItems, setLineItems] = useState<IngestedLineItem[]>([]);
  const [stagedBundlePhotos, setStagedBundlePhotos] = useState<Record<string, File[]>>({});
  const [isSavingStagedPhotos, setIsSavingStagedPhotos] = useState(false);
  const [stagedPhotoProgress, setStagedPhotoProgress] = useState("");
  const [stagedPhotoError, setStagedPhotoError] = useState("");

  // Explicit Data Integrity confirmation gates
  const [supplierConfirmed, setSupplierConfirmed] = useState(false);
  const [metaConfirmed, setMetaConfirmed] = useState(false);
  const [itemsConfirmed, setItemsConfirmed] = useState(false);
  const [resolvedPrompts, setResolvedPrompts] = useState<Record<string, boolean>>({});

  const [ingestError, setIngestError] = useState<string>("");
  const [commitResult, setCommitResult] = useState<InvoiceCommitResult | null>(null);

  const ingestMutation = useIngestSupplierInvoice();
  const commitMutation = useCommitSupplierInvoice();
  const addBundlePhotoMutation = useAddBundlePhoto();
  const uploadUrlMutation = useRequestUploadUrl();

  const stagedPhotoTargets = useMemo(
    () => lineItems.flatMap((item, lineIndex) =>
      Array.from({ length: item.bundleCount }, (_, index) => {
        const bundleSeq = index + 1;
        const key = `${lineIndex}:${bundleSeq}`;
        return {
          key,
          material: `${item.stoneClassName} · ${item.stoneSpeciesName} · ${item.stoneFinishName}`,
          bundleSeq,
          bundleCount: item.bundleCount,
          files: stagedBundlePhotos[key] ?? [],
        };
      }),
    ),
    [lineItems, stagedBundlePhotos],
  );
  const stagedPhotoCount = Object.values(stagedBundlePhotos).reduce((sum, files) => sum + files.length, 0);

  const resetAll = () => {
    setStep("upload");
    setInvoiceText("");
    setFileName("");
    setMimeType("");
    setFileBase64("");
    setSelectedFile(null);
    setUploadedDocument(null);
    setIsUploadingDocument(false);
    setIngestError("");
    setIngestResult(null);
    setSupplierConfirmed(false);
    setMetaConfirmed(false);
    setItemsConfirmed(false);
    setResolvedPrompts({});
    setCommitResult(null);
    setStagedBundlePhotos({});
    setIsSavingStagedPhotos(false);
    setStagedPhotoProgress("");
    setStagedPhotoError("");
  };

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      resetAll();
    }
    onOpenChange(nextOpen);
  };

  const inferClientMime = (file: File): string => {
    if (file.type === "image/jpg") return "image/jpeg";
    if (file.type) return file.type;
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".pdf")) return "application/pdf";
    if (lower.endsWith(".png")) return "image/png";
    if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
    if (lower.endsWith(".webp")) return "image/webp";
    if (lower.endsWith(".csv")) return "text/csv";
    if (lower.endsWith(".txt")) return "text/plain";
    return "application/octet-stream";
  };

  const compressImageIfNeeded = (dataUrl: string, maxDim = 2000): Promise<string> =>
    new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.85));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIngestError("");
    setSelectedFile(file);
    setUploadedDocument(null);
    const detectedMime = inferClientMime(file);
    setFileName(file.name);
    setMimeType(detectedMime);
    const reader = new FileReader();
    reader.onload = async () => {
      const raw = typeof reader.result === "string" ? reader.result : "";
      if (detectedMime.startsWith("image/") && file.size > 3.5 * 1024 * 1024) {
        const compressed = await compressImageIfNeeded(raw);
        setMimeType("image/jpeg");
        setFileBase64(compressed);
      } else {
        setFileBase64(raw);
      }
    };
    reader.readAsDataURL(file);
  };

  const runClaudeIngest = () => {
    setIngestError("");
    if (!fileBase64 && !invoiceText.trim()) {
      setIngestError("Please upload a PDF, image, or text file, or paste invoice text first.");
      return;
    }

    ingestMutation.mutate(
      {
        data: {
          fileName: fileName || undefined,
          mimeType: mimeType || undefined,
          fileBase64: fileBase64 || undefined,
          invoiceText: invoiceText.trim() || undefined,
        },
      },
      {
        onSuccess: (res) => {
          setIngestError("");
          setIngestResult(res);
          const isNew = res.supplierMatch.matchStatus === "new";
          setCreateNewSupplier(isNew);
          setSupplierForm({
            supplierCode: res.supplierMatch.proposedSupplier.supplierCode,
            name: res.supplierMatch.proposedSupplier.name,
            country: res.supplierMatch.proposedSupplier.country ?? "",
            contactName: res.supplierMatch.proposedSupplier.contactName ?? "",
            contactEmail: res.supplierMatch.proposedSupplier.contactEmail ?? "",
            contactPhone: res.supplierMatch.proposedSupplier.contactPhone ?? "",
            notes: res.supplierMatch.proposedSupplier.notes ?? "",
          });
          setInvoiceMeta(res.invoiceMeta);
          setLineItems(res.lineItems);
          setSupplierConfirmed(false);
          setMetaConfirmed(false);
          setItemsConfirmed(false);
          setResolvedPrompts({});
          setStagedBundlePhotos({});
          setStagedPhotoError("");
          setStep("verify");
        },
        onError: (err) => {
          const message = errMsg(err);
          setIngestError(message);
          toast({
            title: "Claude ingest failed",
            description: message,
            variant: "destructive",
          });
        },
      },
    );
  };

  const selectExistingSupplier = (supCode: string) => {
    const found = existingSuppliers.find((s) => s.supplierCode === supCode);
    if (!found) return;
    setCreateNewSupplier(false);
    setSupplierForm({
      supplierCode: found.supplierCode,
      name: found.name,
      country: found.country ?? "",
      contactName: found.contactName ?? "",
      contactEmail: found.contactEmail ?? "",
      contactPhone: found.contactPhone ?? "",
      notes: found.notes ?? "",
    });
    setSupplierConfirmed(false);
  };

  const updateLineItem = (idx: number, patch: Partial<IngestedLineItem>) => {
    setLineItems((prev) => prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)));
    if (patch.bundleCount != null) {
      const maxBundles = patch.bundleCount;
      setStagedBundlePhotos((prev) => {
        const next: Record<string, File[]> = {};
        for (const [key, files] of Object.entries(prev)) {
          const [lineStr, seqStr] = key.split(":");
          if (Number(lineStr) === idx && Number(seqStr) > maxBundles) continue;
          next[key] = files;
        }
        return next;
      });
    }
    setItemsConfirmed(false);
  };

  const removeLineItem = (idx: number) => {
    setLineItems((prev) => prev.filter((_, i) => i !== idx));
    setStagedBundlePhotos((prev) => {
      const next: Record<string, File[]> = {};
      for (const [key, files] of Object.entries(prev)) {
        const [lineStr, seqStr] = key.split(":");
        const lineNum = Number(lineStr);
        if (lineNum === idx) continue;
        const shiftedLine = lineNum > idx ? lineNum - 1 : lineNum;
        next[`${shiftedLine}:${seqStr}`] = files;
      }
      return next;
    });
    setItemsConfirmed(false);
  };

  const addBlankLineItem = () => {
    setLineItems((prev) => [
      ...prev,
      {
        rawDescription: "Manual stone line item",
        stoneClassId: "QTE",
        stoneClassName: "Quartzite",
        stoneSpeciesId: "NEW",
        stoneSpeciesName: "New Species",
        stoneFinishId: "POL",
        stoneFinishName: "Polished",
        existingBirthstoneId: null,
        bundleCount: 1,
        totalSlabCount: 5,
        sqFtPerSlab: 61.67,
        pricePerSqFt: 100,
        supplierBundleCode: null,
        supplierBlockCode: null,
        confidence: 1,
        warnings: [],
      },
    ]);
    setItemsConfirmed(false);
  };

  const allPromptsResolved =
    !ingestResult ||
    ingestResult.integrityPrompts.every((p) => Boolean(resolvedPrompts[p.id]));

  const canCommit =
    supplierConfirmed &&
    metaConfirmed &&
    itemsConfirmed &&
    allPromptsResolved &&
    supplierForm.supplierCode.trim().length >= 2 &&
    supplierForm.name.trim().length >= 1 &&
    invoiceMeta.vendorInvoiceNumber.trim().length >= 1 &&
    invoiceMeta.containerNumber.trim().length >= 1 &&
    lineItems.length > 0;

  const inferPhotoContentType = (file: File): "image/jpeg" | "image/png" | "image/webp" | null => {
    const mime = file.type.toLowerCase();
    if (mime === "image/jpg" || mime === "image/jpeg") return "image/jpeg";
    if (mime === "image/png") return "image/png";
    if (mime === "image/webp") return "image/webp";
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
    if (lower.endsWith(".png")) return "image/png";
    if (lower.endsWith(".webp")) return "image/webp";
    return null;
  };

  const handleCommit = async () => {
    if (!canCommit || isUploadingDocument || isSavingStagedPhotos || commitMutation.isPending) return;
    if ((selectedFile || stagedPhotoCount > 0) && !auth.isAuthenticated) {
      auth.login(window.location.pathname);
      return;
    }

    setIsUploadingDocument(true);
    setStagedPhotoError("");
    setStagedPhotoProgress("");
    try {
      let document = uploadedDocument;
      if (selectedFile && !document) {
        const contentType = inferClientMime(selectedFile);
        const upload = await uploadUrlMutation.mutateAsync({
          data: {
            name: selectedFile.name,
            size: selectedFile.size,
            contentType,
          },
        });
        const uploadResponse = await fetch(upload.uploadURL, {
          method: "PUT",
          headers: { "Content-Type": contentType },
          body: selectedFile,
        });
        if (!uploadResponse.ok) {
          throw new Error("Could not upload the invoice document to private storage.");
        }
        document = {
          objectPath: upload.objectPath,
          fileName: selectedFile.name,
          contentType,
          size: selectedFile.size,
        };
        setUploadedDocument(document);
      }

      const res = await commitMutation.mutateAsync({
        data: {
          createNewSupplier,
          supplier: supplierForm,
          invoiceMeta,
          lineItems,
          performedBy: operatorCode || "OPS_KD_MGR",
          ...(document ? { document } : {}),
        },
      });

      const stagedUploads: Array<{ bundleId: number; file: File }> = [];
      for (const created of res.createdBundles) {
        const key = `${created.lineItemIndex}:${created.bundleSeq}`;
        const files = stagedBundlePhotos[key] ?? [];
        for (const file of files) {
          stagedUploads.push({ bundleId: created.bundleId, file });
        }
      }

      let failedPhotos = 0;
      let lastPhotoError = "";
      if (stagedUploads.length > 0) {
        setIsSavingStagedPhotos(true);
        for (const [index, entry] of stagedUploads.entries()) {
          setStagedPhotoProgress(`Uploading bundle photo ${index + 1} of ${stagedUploads.length}...`);
          try {
            const contentType = inferPhotoContentType(entry.file);
            if (!contentType) {
              throw new Error(`${entry.file.name} is not a JPEG, PNG, or WEBP image.`);
            }
            const upload = await uploadUrlMutation.mutateAsync({
              data: {
                name: entry.file.name,
                size: entry.file.size,
                contentType,
              },
            });
            const putResponse = await fetch(upload.uploadURL, {
              method: "PUT",
              headers: { "Content-Type": contentType },
              body: entry.file,
            });
            if (!putResponse.ok) {
              throw new Error(`Could not upload ${entry.file.name} to private storage.`);
            }
            await addBundlePhotoMutation.mutateAsync({
              bundleId: entry.bundleId,
              data: {
                objectPath: upload.objectPath,
                fileName: entry.file.name.slice(0, 255),
                contentType,
                size: entry.file.size,
              },
            });
          } catch (photoErr) {
            failedPhotos += 1;
            lastPhotoError = errMsg(photoErr);
          }
        }
        setIsSavingStagedPhotos(false);
        setStagedPhotoProgress("");
      }

      if (failedPhotos > 0) {
        setStagedPhotoError(
          `${failedPhotos} staged bundle photo(s) could not be saved (${lastPhotoError}). You can retry uploading them below.`,
        );
      } else {
        setStagedBundlePhotos({});
      }

      inv();
      setCommitResult(res);
      setStep("done");
      toast({
        title: "Supplier invoice committed",
        description:
          stagedUploads.length > 0 && failedPhotos === 0
            ? `${res.orderCode} · ${lineItems.length} material orders / ${res.slabsCreated} slabs · ${stagedUploads.length} bundle photo(s) attached`
            : `${res.orderCode} · ${lineItems.length} material orders / ${res.slabsCreated} slabs at Den ${res.denCode}`,
      });
    } catch (error) {
      toast({
        title: selectedFile ? "Invoice document or commit failed" : "Commit failed",
        description: errMsg(error),
        variant: "destructive",
      });
    } finally {
      setIsUploadingDocument(false);
      setIsSavingStagedPhotos(false);
      setStagedPhotoProgress("");
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="rounded-xl max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl font-bold">
            <Sparkles className="w-5 h-5 text-blue-600" />
            Claude Supplier Invoice Ingest
          </DialogTitle>
          <p className="text-xs text-muted-foreground">
            Claude reads your invoice, maps it to an existing supplier (or proposes a new one), and
            prompts you to verify every field for data integrity before writing to NQT.
          </p>
        </DialogHeader>

        {/* Step Indicator */}
        <div className="flex items-center gap-2 text-xs py-2 border-y border-border">
          <span
            className={cn(
              "px-2.5 py-1 rounded-full font-medium",
              step === "upload"
                ? "bg-foreground text-background"
                : "bg-emerald-50 text-emerald-700",
            )}
          >
            1. Provide Invoice
          </span>
          <ArrowRight className="w-3.5 h-3.5 text-muted-foreground" />
          <span
            className={cn(
              "px-2.5 py-1 rounded-full font-medium",
              step === "verify"
                ? "bg-foreground text-background"
                : step === "done"
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-secondary text-muted-foreground",
            )}
          >
            2. Data Integrity Review
          </span>
          <ArrowRight className="w-3.5 h-3.5 text-muted-foreground" />
          <span
            className={cn(
              "px-2.5 py-1 rounded-full font-medium",
              step === "done"
                ? "bg-emerald-600 text-white"
                : "bg-secondary text-muted-foreground",
            )}
          >
            3. Committed to NQT
          </span>
        </div>

        {/* STEP 1: UPLOAD / PASTE */}
        {step === "upload" && (
          <div className="space-y-4 py-2">
            {ingestError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-lg p-3 text-xs flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <div className="space-y-0.5">
                  <div className="font-semibold">Claude ingest failed</div>
                  <div>{ingestError}</div>
                </div>
              </div>
            )}
            {!auth.isAuthenticated && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-secondary/30 p-3">
                <p className="text-xs text-muted-foreground" data-testid="text-invoice-login-required">
                  Sign in to attach and securely store invoice documents. You can still paste invoice text.
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={auth.isLoading}
                  onClick={() => auth.login(window.location.pathname)}
                  data-testid="button-login-for-invoice"
                >
                  Sign in
                </Button>
              </div>
            )}
            <div
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                "border-2 border-dashed border-border rounded-xl p-6 text-center transition-colors bg-secondary/30",
                auth.isAuthenticated
                  ? "hover:border-foreground/40 cursor-pointer"
                  : "cursor-not-allowed opacity-70",
              )}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv"
                onChange={handleFileChange}
                disabled={auth.isLoading || !auth.isAuthenticated}
                className="hidden"
                data-testid="input-invoice-file"
              />
              <Upload className="w-7 h-7 mx-auto text-muted-foreground mb-2" />
              {fileName ? (
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-foreground">{fileName}</p>
                  <p className="text-xs text-emerald-700">
                    File ready for Claude ingest ({mimeType})
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  <p className="text-sm font-medium text-foreground">
                    Click to upload supplier invoice or packing list
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Supports PDF, PNG, JPG, WEBP, CSV, or TXT
                  </p>
                </div>
              )}
            </div>

            <p className="text-xs text-muted-foreground">
              Upload the invoice document Claude will read. In the next step (Data Integrity Review), you can assign photos to each extracted bundle before committing.
            </p>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <Label className="text-xs font-medium text-muted-foreground">
                  Or paste invoice / packing list text
                </Label>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs rounded-md"
                    data-testid="button-sample-existing"
                    onClick={() => setInvoiceText(SAMPLE_EXISTING_SUPPLIER_INVOICE)}
                  >
                    <FileText className="w-3 h-3" />
                    Sample: Existing Supplier (TGM)
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs rounded-md"
                    data-testid="button-sample-new"
                    onClick={() => setInvoiceText(SAMPLE_NEW_SUPPLIER_INVOICE)}
                  >
                    <FileText className="w-3 h-3" />
                    Sample: New Supplier (Brasigran)
                  </Button>
                </div>
              </div>
              <Textarea
                data-testid="textarea-invoice-text"
                value={invoiceText}
                onChange={(e) => setInvoiceText(e.target.value)}
                rows={8}
                placeholder="Paste commercial invoice or supplier packing list text here..."
                className="font-mono text-xs rounded-lg"
              />
            </div>

            <DialogFooter>
              <Button variant="outline" className="rounded-lg" onClick={() => handleClose(false)}>
                Cancel
              </Button>
              <Button
                data-testid="button-run-claude-ingest"
                className="rounded-lg"
                disabled={ingestMutation.isPending || (!fileBase64 && !invoiceText.trim())}
                onClick={runClaudeIngest}
              >
                {ingestMutation.isPending ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Claude is reading invoice...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    Analyze with Claude
                  </>
                )}
              </Button>
            </DialogFooter>
          </div>
        )}

        {/* STEP 2: DATA INTEGRITY VERIFICATION */}
        {step === "verify" && ingestResult && (
          <div className="space-y-5 py-2">
            {/* Claude Summary Banner */}
            <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-3.5 text-sm text-blue-950">
              <div className="flex items-center gap-2 font-semibold text-xs uppercase tracking-wide text-blue-700 mb-1">
                <Sparkles className="w-3.5 h-3.5" />
                Claude Analysis Summary
              </div>
              <p>{ingestResult.summary}</p>
            </div>

            {/* GATE 1: SUPPLIER MAPPING */}
            <div className="bg-card border border-card-border rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-foreground" />
                  <h3 className="font-semibold text-sm">1. Supplier Mapping</h3>
                  <span
                    className={cn(
                      "px-2 py-0.5 rounded-full text-xs font-medium",
                      ingestResult.supplierMatch.matchStatus === "exact"
                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                        : ingestResult.supplierMatch.matchStatus === "fuzzy"
                          ? "bg-amber-50 text-amber-800 border border-amber-200"
                          : "bg-rose-50 text-rose-700 border border-rose-200",
                    )}
                  >
                    {ingestResult.supplierMatch.matchStatus === "exact"
                      ? `Matched Existing (${ingestResult.supplierMatch.matchedSupplierCode})`
                      : ingestResult.supplierMatch.matchStatus === "fuzzy"
                        ? "Fuzzy Match — Verify"
                        : "New Supplier Will Be Created"}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setCreateNewSupplier(false);
                      setSupplierConfirmed(false);
                    }}
                    className={cn(
                      "px-2.5 py-1 rounded-md border transition-colors",
                      !createNewSupplier
                        ? "bg-foreground text-background border-foreground"
                        : "bg-card border-border",
                    )}
                  >
                    Map to Existing
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreateNewSupplier(true);
                      setSupplierConfirmed(false);
                    }}
                    className={cn(
                      "px-2.5 py-1 rounded-md border transition-colors",
                      createNewSupplier
                        ? "bg-foreground text-background border-foreground"
                        : "bg-card border-border",
                    )}
                  >
                    Create New Supplier
                  </button>
                </div>
              </div>

              <p className="text-xs text-muted-foreground">
                {ingestResult.supplierMatch.matchReasoning} (Confidence:{" "}
                {Math.round(ingestResult.supplierMatch.confidence * 100)}%)
              </p>

              {!createNewSupplier ? (
                <div className="space-y-2">
                  <Label className="text-xs text-muted-foreground">Select Existing TCF Supplier</Label>
                  <div className="flex flex-wrap gap-2">
                    {existingSuppliers.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => selectExistingSupplier(s.supplierCode)}
                        className={cn(
                          "px-3 py-1.5 rounded-lg border text-xs transition-colors flex items-center gap-2",
                          supplierForm.supplierCode === s.supplierCode
                            ? "bg-foreground text-background border-foreground"
                            : "bg-secondary/50 border-border hover:border-foreground/50",
                        )}
                      >
                        <span className="font-mono font-semibold">{s.supplierCode}</span>
                        <span>{s.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <Label className="text-xs text-muted-foreground">New Supplier Code *</Label>
                    <Input
                      maxLength={6}
                      value={supplierForm.supplierCode}
                      onChange={(e) => {
                        setSupplierForm((f) => ({
                          ...f,
                          supplierCode: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""),
                        }));
                        setSupplierConfirmed(false);
                      }}
                      className="font-mono rounded-lg mt-1"
                    />
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">Supplier Name *</Label>
                    <Input
                      value={supplierForm.name}
                      onChange={(e) => {
                        setSupplierForm((f) => ({ ...f, name: e.target.value }));
                        setSupplierConfirmed(false);
                      }}
                      className="rounded-lg mt-1"
                    />
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">Country / Origin</Label>
                    <Input
                      value={supplierForm.country ?? ""}
                      onChange={(e) => setSupplierForm((f) => ({ ...f, country: e.target.value }))}
                      className="rounded-lg mt-1"
                    />
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">Contact Name</Label>
                    <Input
                      value={supplierForm.contactName ?? ""}
                      onChange={(e) =>
                        setSupplierForm((f) => ({ ...f, contactName: e.target.value }))
                      }
                      className="rounded-lg mt-1"
                    />
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">Contact Email</Label>
                    <Input
                      value={supplierForm.contactEmail ?? ""}
                      onChange={(e) =>
                        setSupplierForm((f) => ({ ...f, contactEmail: e.target.value }))
                      }
                      className="rounded-lg mt-1"
                    />
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">Contact Phone</Label>
                    <Input
                      value={supplierForm.contactPhone ?? ""}
                      onChange={(e) =>
                        setSupplierForm((f) => ({ ...f, contactPhone: e.target.value }))
                      }
                      className="rounded-lg mt-1"
                    />
                  </div>
                </div>
              )}

              <label className="flex items-center gap-2.5 pt-2 border-t border-border/60 cursor-pointer text-xs font-medium">
                <Checkbox
                  data-testid="check-confirm-supplier"
                  checked={supplierConfirmed}
                  onCheckedChange={(v) => setSupplierConfirmed(Boolean(v))}
                />
                <span>
                  {createNewSupplier
                    ? `I confirm creating new supplier ${supplierForm.supplierCode} (${supplierForm.name}).`
                    : `I confirm mapping this invoice to existing supplier ${supplierForm.supplierCode} (${supplierForm.name}).`}
                </span>
              </label>
            </div>

            {/* GATE 2: INVOICE & CONTAINER METADATA */}
            <div className="bg-card border border-card-border rounded-xl p-4 space-y-3">
              <h3 className="font-semibold text-sm">2. Invoice & Container Metadata</h3>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <Label className="text-xs text-muted-foreground">Vendor Invoice # *</Label>
                  <Input
                    value={invoiceMeta.vendorInvoiceNumber}
                    onChange={(e) => {
                      setInvoiceMeta((m) => ({ ...m, vendorInvoiceNumber: e.target.value }));
                      setMetaConfirmed(false);
                    }}
                    className="font-mono rounded-lg mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Container Number *</Label>
                  <Input
                    value={invoiceMeta.containerNumber}
                    onChange={(e) => {
                      setInvoiceMeta((m) => ({
                        ...m,
                        containerNumber: e.target.value.toUpperCase(),
                      }));
                      setMetaConfirmed(false);
                    }}
                    className="font-mono rounded-lg mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">ETA Date</Label>
                  <Input
                    type="date"
                    value={invoiceMeta.etaDate ?? ""}
                    onChange={(e) =>
                      setInvoiceMeta((m) => ({ ...m, etaDate: e.target.value || null }))
                    }
                    className="font-mono rounded-lg mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Invoice Total ({invoiceMeta.currency})</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={invoiceMeta.totalAmount ?? ""}
                    onChange={(e) =>
                      setInvoiceMeta((m) => ({
                        ...m,
                        totalAmount: e.target.value ? Number(e.target.value) : null,
                      }))
                    }
                    className="font-mono rounded-lg mt-1"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2.5 pt-2 border-t border-border/60 cursor-pointer text-xs font-medium">
                <Checkbox
                  data-testid="check-confirm-meta"
                  checked={metaConfirmed}
                  onCheckedChange={(v) => setMetaConfirmed(Boolean(v))}
                />
                <span>I confirm the vendor invoice number, container ID, and ETA date.</span>
              </label>
            </div>

            {/* GATE 3: BIRTHSTONE & BUNDLE/SLAB LINE ITEMS */}
            <div className="bg-card border border-card-border rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-sm">
                  3. Extracted Birthstones, Crates & Slabs ({lineItems.length})
                </h3>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs rounded-md"
                  onClick={addBlankLineItem}
                >
                  <Plus className="w-3 h-3" />
                  Add Line
                </Button>
              </div>

              <div className="space-y-3">
                {lineItems.map((item, idx) => {
                  const previewCode = `${supplierForm.supplierCode}${item.stoneClassId}${item.stoneSpeciesId}${item.stoneFinishId}`.toUpperCase();
                  return (
                    <div
                      key={idx}
                      className="border border-border rounded-lg p-3 bg-secondary/20 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded bg-foreground text-background">
                              {previewCode}
                            </span>
                            <span
                              className={cn(
                                "text-[11px] px-2 py-0.5 rounded-full font-medium",
                                item.existingBirthstoneId
                                  ? "bg-emerald-50 text-emerald-700"
                                  : "bg-blue-50 text-blue-700",
                              )}
                            >
                              {item.existingBirthstoneId ? "Existing Birthstone" : "New Birthstone"}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {item.rawDescription}
                            </span>
                          </div>
                        </div>
                        {lineItems.length > 1 && (
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 text-muted-foreground hover:text-destructive"
                            onClick={() => removeLineItem(idx)}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                        <div>
                          <Label className="text-[10px] font-mono uppercase text-muted-foreground">
                            Class ID
                          </Label>
                          <Input
                            maxLength={6}
                            value={item.stoneClassId}
                            onChange={(e) =>
                              updateLineItem(idx, { stoneClassId: e.target.value.toUpperCase() })
                            }
                            className="h-8 font-mono text-xs rounded-md"
                          />
                        </div>
                        <div>
                          <Label className="text-[10px] font-mono uppercase text-muted-foreground">
                            Class Name
                          </Label>
                          <Input
                            value={item.stoneClassName}
                            onChange={(e) =>
                              updateLineItem(idx, { stoneClassName: e.target.value })
                            }
                            className="h-8 text-xs rounded-md"
                          />
                        </div>
                        <div>
                          <Label className="text-[10px] font-mono uppercase text-muted-foreground">
                            Species ID
                          </Label>
                          <Input
                            maxLength={6}
                            value={item.stoneSpeciesId}
                            onChange={(e) =>
                              updateLineItem(idx, { stoneSpeciesId: e.target.value.toUpperCase() })
                            }
                            className="h-8 font-mono text-xs rounded-md"
                          />
                        </div>
                        <div>
                          <Label className="text-[10px] font-mono uppercase text-muted-foreground">
                            Species Name
                          </Label>
                          <Input
                            value={item.stoneSpeciesName}
                            onChange={(e) =>
                              updateLineItem(idx, { stoneSpeciesName: e.target.value })
                            }
                            className="h-8 text-xs rounded-md"
                          />
                        </div>
                        <div>
                          <Label className="text-[10px] font-mono uppercase text-muted-foreground">
                            Finish ID
                          </Label>
                          <Input
                            maxLength={6}
                            value={item.stoneFinishId}
                            onChange={(e) =>
                              updateLineItem(idx, { stoneFinishId: e.target.value.toUpperCase() })
                            }
                            className="h-8 font-mono text-xs rounded-md"
                          />
                        </div>
                        <div>
                          <Label className="text-[10px] font-mono uppercase text-muted-foreground">
                            Finish Name
                          </Label>
                          <Input
                            value={item.stoneFinishName}
                            onChange={(e) =>
                              updateLineItem(idx, { stoneFinishName: e.target.value })
                            }
                            className="h-8 text-xs rounded-md"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div>
                          <Label className="text-[10px] font-mono uppercase text-muted-foreground">
                            Crates
                          </Label>
                          <Input
                            type="number"
                            min={1}
                            value={item.bundleCount}
                            onChange={(e) =>
                              updateLineItem(idx, { bundleCount: Math.max(1, Number(e.target.value) || 1) })
                            }
                            className="h-8 font-mono text-xs rounded-md"
                          />
                        </div>
                        <div>
                          <Label className="text-[10px] font-mono uppercase text-muted-foreground">
                            Total Slabs
                          </Label>
                          <Input
                            type="number"
                            min={1}
                            value={item.totalSlabCount}
                            onChange={(e) =>
                              updateLineItem(idx, {
                                totalSlabCount: Math.max(1, Number(e.target.value) || 1),
                              })
                            }
                            className="h-8 font-mono text-xs rounded-md"
                          />
                        </div>
                        <div>
                          <Label className="text-[10px] font-mono uppercase text-muted-foreground">
                            Sq Ft / Slab
                          </Label>
                          <Input
                            type="number"
                            step="0.01"
                            min={1}
                            value={item.sqFtPerSlab}
                            onChange={(e) =>
                              updateLineItem(idx, { sqFtPerSlab: Number(e.target.value) || 61.67 })
                            }
                            className="h-8 font-mono text-xs rounded-md"
                          />
                        </div>
                        <div>
                          <Label className="text-[10px] font-mono uppercase text-muted-foreground">
                            Price ($/sq ft)
                          </Label>
                          <Input
                            type="number"
                            step="0.01"
                            min={0}
                            value={item.pricePerSqFt}
                            onChange={(e) =>
                              updateLineItem(idx, { pricePerSqFt: Number(e.target.value) || 0 })
                            }
                            className="h-8 font-mono text-xs rounded-md"
                          />
                        </div>
                      </div>

                      {item.warnings.length > 0 && (
                        <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5 flex items-start gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{item.warnings.join(" · ")}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <label className="flex items-center gap-2.5 pt-2 border-t border-border/60 cursor-pointer text-xs font-medium">
                <Checkbox
                  data-testid="check-confirm-items"
                  checked={itemsConfirmed}
                  onCheckedChange={(v) => setItemsConfirmed(Boolean(v))}
                />
                <span>
                  I confirm all Birthstone codes, crate and total slab quantities, and $/sq ft pricing.
                </span>
              </label>
            </div>

            {/* GATE 4: CLAUDE'S SPECIFIC DATA INTEGRITY PROMPTS */}
            {ingestResult.integrityPrompts.length > 0 && (
              <div className="bg-card border border-card-border rounded-xl p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-amber-600" />
                  <h3 className="font-semibold text-sm">
                    4. Claude Data Integrity Prompts ({ingestResult.integrityPrompts.length})
                  </h3>
                </div>

                <div className="space-y-2.5">
                  {ingestResult.integrityPrompts.map((p) => {
                    const checked = Boolean(resolvedPrompts[p.id]);
                    return (
                      <div
                        key={p.id}
                        className={cn(
                          "rounded-lg border p-3 text-xs space-y-1.5 transition-colors",
                          checked
                            ? "bg-emerald-50/50 border-emerald-200"
                            : p.severity === "critical"
                              ? "bg-rose-50/60 border-rose-200"
                              : p.severity === "warning"
                                ? "bg-amber-50/60 border-amber-200"
                                : "bg-secondary/40 border-border",
                        )}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5 font-semibold text-foreground">
                              {p.severity === "info" ? (
                                <Info className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                              ) : (
                                <AlertTriangle
                                  className={cn(
                                    "w-3.5 h-3.5 shrink-0",
                                    p.severity === "critical" ? "text-rose-600" : "text-amber-600",
                                  )}
                                />
                              )}
                              <span>{p.question}</span>
                            </div>
                            <p className="text-muted-foreground pl-5">{p.recommendation}</p>
                          </div>
                          <label className="flex items-center gap-1.5 shrink-0 cursor-pointer font-medium">
                            <Checkbox
                              data-testid={"check-prompt-" + p.id}
                              checked={checked}
                              onCheckedChange={(v) =>
                                setResolvedPrompts((prev) => ({ ...prev, [p.id]: Boolean(v) }))
                              }
                            />
                            <span>Verified</span>
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* SECTION 5: BUNDLE PHOTOS (OPTIONAL BEFORE COMMIT) */}
            <StagedBundlePhotoAssignment
              targets={stagedPhotoTargets}
              onFilesChange={(key, files) =>
                setStagedBundlePhotos((prev) => ({ ...prev, [key]: files }))
              }
            />

            <DialogFooter className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <Button variant="outline" className="rounded-lg" onClick={() => setStep("upload")}>
                Back to Upload
              </Button>
              <div className="flex items-center gap-2">
                {!canCommit && (
                  <span className="text-xs text-amber-700">
                    Confirm all integrity checks above to enable commit
                  </span>
                )}
                <Button
                  data-testid="button-commit-invoice"
                  className="rounded-lg"
                  disabled={!canCommit || commitMutation.isPending || isUploadingDocument || isSavingStagedPhotos}
                  onClick={handleCommit}
                >
                  {isUploadingDocument || isSavingStagedPhotos || commitMutation.isPending ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {stagedPhotoProgress ||
                        (selectedFile && !uploadedDocument ? "Uploading document..." : "Committing...")}
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      {stagedPhotoCount > 0
                        ? `Commit Invoice & Upload ${stagedPhotoCount} Photo${stagedPhotoCount === 1 ? "" : "s"}`
                        : "Commit Verified Invoice"}
                    </>
                  )}
                </Button>
              </div>
            </DialogFooter>
          </div>
        )}

        {/* STEP 3: COMMITTED SUMMARY */}
        {step === "done" && commitResult && (
          <div className="space-y-4 py-4">
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-emerald-800 font-bold text-base">
                <CheckCircle2 className="w-5 h-5" />
                Invoice Ingested & Verified in etch
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="bg-white rounded-lg p-3 border border-emerald-100">
                  <div className="text-muted-foreground">Supplier</div>
                  <div className="font-mono font-bold text-sm mt-0.5">
                    {commitResult.supplierCode}
                  </div>
                  <div className="text-emerald-700">
                    {commitResult.supplierCreated ? "New supplier created" : "Existing supplier"}
                  </div>
                </div>
                <div className="bg-white rounded-lg p-3 border border-emerald-100">
                  <div className="text-muted-foreground">Supplier Order · Den {commitResult.denCode}</div>
                  <div className="font-mono font-bold text-sm mt-0.5">
                    {commitResult.orderCode}
                  </div>
                  <div className="text-emerald-700">{commitResult.containersCreated.length} material orders</div>
                </div>
                <div className="bg-white rounded-lg p-3 border border-emerald-100">
                  <div className="text-muted-foreground">Crates Created</div>
                  <div className="font-mono font-bold text-sm mt-0.5">
                    {commitResult.bundlesCreated}
                  </div>
                </div>
                <div className="bg-white rounded-lg p-3 border border-emerald-100">
                  <div className="text-muted-foreground">Slabs Created</div>
                  <div className="font-mono font-bold text-sm mt-0.5">
                    {commitResult.slabsCreated}
                  </div>
                </div>
              </div>
              {commitResult.birthstonesCreated.length > 0 && (
                <div className="text-xs text-emerald-900">
                  New Birthstones registered:{" "}
                  <span className="font-mono font-semibold">
                    {commitResult.birthstonesCreated.join(", ")}
                  </span>
                </div>
              )}
            </div>

            {stagedPhotoError && (
              <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
                {stagedPhotoError}
              </p>
            )}

            <BundlePhotoAssignment
              invoiceId={commitResult.invoiceId}
              requiredBundles={commitResult.createdBundles}
            />

            <DialogFooter>
              <Button variant="outline" className="rounded-lg" onClick={resetAll}>
                Ingest Another Invoice
              </Button>
              <Button
                className="rounded-lg"
                onClick={() => {
                  handleClose(false);
                  navigate("/inventory");
                }}
              >
                View in Natural Stone Inventory
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
