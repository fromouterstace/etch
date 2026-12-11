import { useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  CheckCircle2,
  FileText,
  Loader2,
  ShieldCheck,
  Sparkles,
  Upload,
  XCircle,
} from "lucide-react";
import {
  useCommitSupplierPackingList,
  useGetSupplierPerformance,
  useIngestSupplierPackingList,
  useRequestUploadUrl,
  type PackingListCommitResult,
  type PackingListIngestResult,
  type Supplier,
} from "@workspace/api-client-react";
import { useAuth } from "@workspace/replit-auth-web";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useOperator } from "@/lib/operator";
import { useInvalidateAll } from "@/lib/invalidate";
import { errMsg } from "@/lib/fmt";
import { BundlePhotoAssignment, type BundlePhotoTarget } from "@/components/bundle-photo-assignment";

export interface LockedPackingListInvoice {
  supplierInvoiceId: number;
  supplierCode: string;
  supplierName: string;
  vendorInvoiceNumber: string;
  containerNumber: string;
  orderCode: string;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existingSuppliers: Supplier[];
  lockedInvoice?: LockedPackingListInvoice | null;
  advanceToDen102?: boolean;
  onCommitted?: (result: PackingListCommitResult) => void;
}

type Step = "upload" | "review" | "done";

const MAX_FILE_SIZE = 20 * 1024 * 1024;
const ACCEPTED_FILES = ".pdf,.png,.jpg,.jpeg,.webp,.csv,.txt";

function inferMimeType(file: File): string {
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf")) return "application/pdf";
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  if (name.endsWith(".webp")) return "image/webp";
  if (name.endsWith(".csv")) return "text/csv";
  if (name.endsWith(".txt")) return "text/plain";
  if (file.type === "image/jpg") return "image/jpeg";
  return file.type || "application/octet-stream";
}

export function SupplierPackingListIngestDialog({
  open,
  onOpenChange,
  existingSuppliers,
  lockedInvoice = null,
  advanceToDen102 = false,
  onCommitted,
}: Props) {
  const auth = useAuth();
  const { code: operatorCode } = useOperator();
  const { toast } = useToast();
  const invalidate = useInvalidateAll();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>("upload");
  const [supplierCode, setSupplierCode] = useState("");
  const [supplierInvoiceId, setSupplierInvoiceId] = useState<number | null>(null);
  const [mappedPhotoInvoiceId, setMappedPhotoInvoiceId] = useState<number | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileBase64, setFileBase64] = useState("");
  const [analysis, setAnalysis] = useState<PackingListIngestResult | null>(null);
  const [savedPackingList, setSavedPackingList] = useState<PackingListCommitResult | null>(null);
  const [error, setError] = useState("");
  const [bundlePhotosComplete, setBundlePhotosComplete] = useState(false);

  const selectedSupplier = existingSuppliers.find((supplier) => supplier.supplierCode === supplierCode);
  const performanceQuery = useGetSupplierPerformance(selectedSupplier?.name ?? "", {
    query: { enabled: !lockedInvoice && Boolean(selectedSupplier) },
  });
  const allSupplierInvoices = (performanceQuery.data?.invoices ?? []).filter((invoice) => invoice.id > 0);
  const availableInvoices = allSupplierInvoices.filter(
    (invoice) => !invoice.packingList || invoice.packingList.mappedSlabCount === 0,
  );
  const mappedInvoices = allSupplierInvoices.filter(
    (invoice) => Boolean(invoice.packingList && invoice.packingList.mappedSlabCount > 0),
  );
  const activeMappedPhotoInvoiceId =
    mappedPhotoInvoiceId && mappedInvoices.some((inv) => inv.id === mappedPhotoInvoiceId)
      ? mappedPhotoInvoiceId
      : (mappedInvoices[0]?.id ?? null);
  const effectiveInvoiceId = lockedInvoice ? lockedInvoice.supplierInvoiceId : supplierInvoiceId;
  const selectedInvoice = lockedInvoice
    ? {
        id: lockedInvoice.supplierInvoiceId,
        vendorInvoiceNumber: lockedInvoice.vendorInvoiceNumber,
        containerNumber: lockedInvoice.containerNumber,
        orderCode: lockedInvoice.orderCode,
      }
    : availableInvoices.find((invoice) => invoice.id === supplierInvoiceId);

  const ingestMutation = useIngestSupplierPackingList();
  const commitMutation = useCommitSupplierPackingList();
  const uploadUrlMutation = useRequestUploadUrl();

  const reset = () => {
    setStep("upload");
    setSupplierCode("");
    setSupplierInvoiceId(null);
    setMappedPhotoInvoiceId(null);
    setSelectedFile(null);
    setFileBase64("");
    setAnalysis(null);
    setSavedPackingList(null);
    setError("");
    setBundlePhotosComplete(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) reset();
    onOpenChange(nextOpen);
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size <= 0 || file.size > MAX_FILE_SIZE) {
      setError("Choose a file between 1 byte and 20 MB.");
      event.target.value = "";
      return;
    }
    setError("");
    setSelectedFile(file);
    setFileBase64("");
    setAnalysis(null);
    setBundlePhotosComplete(false);
    setStep("upload");
    const reader = new FileReader();
    reader.onload = () => setFileBase64(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => setError("The selected file could not be read.");
    reader.readAsDataURL(file);
  };

  const analyze = async () => {
    if (!effectiveInvoiceId || !selectedFile || !fileBase64) {
      setError("Select an existing supplier invoice and upload its packing list.");
      return;
    }
    setError("");
    try {
      const result = await ingestMutation.mutateAsync({
        data: {
          supplierInvoiceId: effectiveInvoiceId,
          fileName: selectedFile.name,
          mimeType: inferMimeType(selectedFile),
          fileBase64,
        },
      });
      setAnalysis(result);
      setBundlePhotosComplete(false);
      setStep("review");
    } catch (caught) {
      setError(errMsg(caught));
    }
  };

  const savePackingList = async () => {
    if (!analysis || !selectedFile || !effectiveInvoiceId || !bundlePhotosComplete) return;
    if (!analysis.identityMatches || !analysis.countsMatch) return;
    if (!auth.isAuthenticated) {
      const loginUrl = `/api/login?returnTo=${encodeURIComponent(window.location.pathname || "/")}`;
      try {
        if (window.self !== window.top) {
          window.open(loginUrl, "_blank", "noopener,noreferrer");
          return;
        }
      } catch {
        window.open(loginUrl, "_blank", "noopener,noreferrer");
        return;
      }
      auth.login(window.location.pathname);
      return;
    }

    setError("");
    try {
      const contentType = inferMimeType(selectedFile);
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
        throw new Error("Could not upload the packing-list document to private storage.");
      }

      const saved = await commitMutation.mutateAsync({
        data: {
          supplierInvoiceId: effectiveInvoiceId,
          result: analysis,
          document: {
            objectPath: upload.objectPath,
            fileName: selectedFile.name,
            contentType,
            size: selectedFile.size,
          },
          performedBy: operatorCode || "OPS_KD_MGR",
          advanceToDen102,
        },
      });
      setSavedPackingList(saved);
      setStep("done");
      invalidate();
      onCommitted?.(saved);
      toast({
        title: saved.movedToDen
          ? `Packing list assigned & moved to ${saved.movedToDen}`
          : "Supplier packing list saved",
        description: saved.movedToDen
          ? `${saved.mappedBundleCount} bundles and ${saved.mappedSlabCount} slabs assigned and moved to Den ${saved.movedToDen}.`
          : `${saved.mappedBundleCount} bundles and ${saved.mappedSlabCount} slabs linked to ${selectedInvoice?.vendorInvoiceNumber ?? "the invoice"}.`,
      });
    } catch (caught) {
      setError(errMsg(caught));
    }
  };

  const photoTargets = useMemo<BundlePhotoTarget[]>(() => {
    if (!analysis) return [];
    const unique = new Map<number, string>();
    for (const item of analysis.slabItems) {
      unique.set(item.bundleId, item.bundleQbrId);
    }
    return Array.from(unique, ([bundleId, bundleQbrId]) => ({ bundleId, bundleQbrId }));
  }, [analysis]);

  const busy = ingestMutation.isPending || commitMutation.isPending || uploadUrlMutation.isPending;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl font-bold">
            {step === "done" ? <CheckCircle2 className="h-5 w-5 text-emerald-600" /> : <Sparkles className="h-5 w-5 text-blue-600" />}
            {step === "done" ? "Packing list saved" : "Add Supplier Packing List"}
          </DialogTitle>
        </DialogHeader>

        {step === "upload" && (
          <div className="space-y-5">
            <p className="text-sm text-muted-foreground">
              {advanceToDen102
                ? "Upload the supplier packing list for this order. Claude will read every slab row and assign each item to its saved bundle_id and slab_id. Before saving, add at least one photo to every assigned bundle."
                : "Select the invoice this packing list belongs to. Claude will compare invoice and container references, verify crate and slab counts, and map each row to its saved bundle_id and slab_id. Before saving, add at least one photo to every assigned bundle."}
            </p>

            {lockedInvoice ? (
              <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-3 text-sm dark:border-blue-900 dark:bg-blue-950/30">
                <div className="font-mono font-semibold">{lockedInvoice.orderCode}</div>
                <div className="mt-0.5 text-muted-foreground">
                  {lockedInvoice.supplierName} · Invoice {lockedInvoice.vendorInvoiceNumber} · Container {lockedInvoice.containerNumber}
                </div>
              </div>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="packing-list-supplier">Supplier</Label>
                    <select
                      id="packing-list-supplier"
                      data-testid="select-packing-list-supplier"
                      className="h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      value={supplierCode}
                      onChange={(event) => {
                        setSupplierCode(event.target.value);
                        setSupplierInvoiceId(null);
                        setMappedPhotoInvoiceId(null);
                        setAnalysis(null);
                        setStep("upload");
                      }}
                    >
                      <option value="">Choose a supplier</option>
                      {existingSuppliers.map((supplier) => (
                        <option key={supplier.supplierCode} value={supplier.supplierCode}>
                          {supplier.supplierCode} — {supplier.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="packing-list-invoice">Supplier invoice</Label>
                    <select
                      id="packing-list-invoice"
                      data-testid="select-packing-list-invoice"
                      className="h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                      value={supplierInvoiceId ?? ""}
                      disabled={!selectedSupplier || performanceQuery.isLoading}
                      onChange={(event) => {
                        setSupplierInvoiceId(event.target.value ? Number(event.target.value) : null);
                        setAnalysis(null);
                        setStep("upload");
                      }}
                    >
                      <option value="">
                        {performanceQuery.isLoading ? "Loading invoices…" : "Choose an invoice"}
                      </option>
                      {availableInvoices.map((invoice) => (
                        <option key={invoice.id} value={invoice.id}>
                          {invoice.vendorInvoiceNumber} · {invoice.containerNumber}
                          {invoice.orderCode ? ` · ${invoice.orderCode}` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {selectedSupplier && !performanceQuery.isLoading && availableInvoices.length === 0 && (
                  <div className="space-y-3 rounded-lg border bg-muted/40 p-3 text-sm">
                    <p className="text-muted-foreground">
                      {performanceQuery.isError
                        ? "Could not load this supplier's invoices."
                        : "All saved invoices for this supplier already have a mapped packing list."}
                    </p>
                    {mappedInvoices.length > 0 && (
                      <div className="space-y-3">
                        <div className="space-y-1.5">
                          <Label htmlFor="mapped-invoice-photos" className="text-xs">
                            Manage bundle photos for a mapped invoice
                          </Label>
                          <select
                            id="mapped-invoice-photos"
                            data-testid="select-mapped-invoice-photos"
                            className="h-9 w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm"
                            value={activeMappedPhotoInvoiceId ?? ""}
                            onChange={(event) =>
                              setMappedPhotoInvoiceId(event.target.value ? Number(event.target.value) : null)
                            }
                          >
                            {mappedInvoices.map((invoice) => (
                              <option key={invoice.id} value={invoice.id}>
                                {invoice.vendorInvoiceNumber} · {invoice.containerNumber}
                                {invoice.orderCode ? ` · ${invoice.orderCode}` : ""}
                              </option>
                            ))}
                          </select>
                        </div>
                        {activeMappedPhotoInvoiceId && (
                          <BundlePhotoAssignment invoiceId={activeMappedPhotoInvoiceId} />
                        )}
                      </div>
                    )}
                  </div>
                )}

                {selectedInvoice && (
                  <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-3 text-sm dark:border-blue-900 dark:bg-blue-950/30">
                    <div className="font-semibold">
                      {selectedInvoice.vendorInvoiceNumber} · {selectedInvoice.containerNumber}
                    </div>
                    <div className="mt-1 text-muted-foreground">
                      The packing list will be stored against this invoice record and mapped to its saved bundles and slabs.
                    </div>
                  </div>
                )}
              </>
            )}

            {effectiveInvoiceId && (
              <BundlePhotoAssignment invoiceId={effectiveInvoiceId} />
            )}

            <div className="space-y-2">
              <Label htmlFor="packing-list-file">Packing-list document</Label>
              <input
                ref={fileInputRef}
                id="packing-list-file"
                data-testid="input-packing-list-file"
                type="file"
                accept={ACCEPTED_FILES}
                onChange={handleFileChange}
                className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-3 file:py-2 file:text-sm file:font-medium"
              />
              {selectedFile && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <FileText className="h-4 w-4" />
                  {selectedFile.name} · {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB
                </div>
              )}
              <p className="text-xs text-muted-foreground">PDF, image, CSV, or text; 20 MB maximum.</p>
            </div>

            {!auth.isAuthenticated && (
              <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                Sign in is required to save the document in private storage.
              </div>
            )}
          </div>
        )}

        {step === "review" && analysis && (
          <div className="max-h-[65vh] space-y-4 overflow-y-auto pr-1">
            <div className={`rounded-lg border p-3 ${analysis.identityMatches && analysis.countsMatch ? "border-emerald-200 bg-emerald-50/70 dark:border-emerald-900 dark:bg-emerald-950/30" : "border-amber-300 bg-amber-50/70 dark:border-amber-900 dark:bg-amber-950/30"}`}>
              <div className="flex items-center gap-2 font-semibold">
                {analysis.identityMatches && analysis.countsMatch
                  ? <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  : <XCircle className="h-4 w-4 text-amber-600" />}
                {analysis.identityMatches && analysis.countsMatch ? "Packing list matches the invoice" : "Packing list cannot be saved yet"}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                Invoice {analysis.invoiceNumber} · Container {analysis.containerNumber}
                {analysis.packingListNumber ? ` · Packing list ${analysis.packingListNumber}` : ""}
              </p>
              <p className="mt-2 text-sm">{analysis.summary}</p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border p-3">
                <div className="text-xs uppercase tracking-wide text-muted-foreground">Invoice expects</div>
                <div className="mt-1 font-mono font-semibold">
                  {analysis.expectedTotals.bundleCount} crates · {analysis.expectedTotals.slabCount} slabs
                </div>
              </div>
              <div className="rounded-lg border p-3">
                <div className="text-xs uppercase tracking-wide text-muted-foreground">Packing list reads</div>
                <div className="mt-1 font-mono font-semibold">
                  {analysis.reportedTotals.bundleCount} crates · {analysis.reportedTotals.slabCount} slabs
                </div>
              </div>
            </div>

            <BundlePhotoAssignment
              invoiceId={effectiveInvoiceId ?? 0}
              requiredBundles={photoTargets}
              requireOnePerBundle
              onAllAssignedChange={setBundlePhotosComplete}
            />

            <div className="space-y-2">
              {analysis.lineItems.map((line, index) => (
                <div key={`${line.materialOrderCode}-${index}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
                  <div>
                    <div className="font-mono font-semibold">{line.materialOrderCode || "Unmatched material"}</div>
                    <div className="text-muted-foreground">{line.materialDescription || "No description extracted"}</div>
                    {line.supplierBundleCodes.length > 0 && (
                      <div className="mt-1 font-mono text-xs text-muted-foreground">
                        Supplier crates: {line.supplierBundleCodes.join(", ")}
                      </div>
                    )}
                  </div>
                  <div className="text-right font-mono">{line.bundleCount} crates · {line.slabCount} slabs</div>
                </div>
              ))}
            </div>

            {analysis.slabItems.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Audit Assignment Preview ({analysis.slabItems.length} slab rows mapped)
                </div>
                <div className="max-h-56 overflow-auto rounded-lg border">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-muted/90 font-medium text-muted-foreground">
                      <tr>
                        <th className="px-2.5 py-1.5">Row</th>
                        <th className="px-2.5 py-1.5">Slab No</th>
                        <th className="px-2.5 py-1.5">Bundle</th>
                        <th className="px-2.5 py-1.5">W × H (in)</th>
                        <th className="px-2.5 py-1.5">CM</th>
                        <th className="px-2.5 py-1.5">SqFt / SqMt</th>
                        <th className="px-2.5 py-1.5">Net / Gross Kg</th>
                        <th className="px-2.5 py-1.5">Assigned Bundle ID</th>
                        <th className="px-2.5 py-1.5">Assigned Slab ID</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y font-mono">
                      {analysis.slabItems.map((item) => (
                        <tr key={`${item.rowNumber}-${item.slabId}`}>
                          <td className="px-2.5 py-1.5 text-muted-foreground">{item.rowNumber}</td>
                          <td className="px-2.5 py-1.5">{item.supplierSlabNumber ?? "—"}</td>
                          <td className="px-2.5 py-1.5">{item.supplierBundleCode}</td>
                          <td className="px-2.5 py-1.5">
                            {item.slabWidth != null && item.slabHeight != null
                              ? `${item.slabWidth.toFixed(2)} × ${item.slabHeight.toFixed(2)}`
                              : "—"}
                          </td>
                          <td className="px-2.5 py-1.5">{item.slabCm != null ? item.slabCm.toFixed(1) : "—"}</td>
                          <td className="px-2.5 py-1.5">
                            {item.slabSqft != null ? item.slabSqft.toFixed(2) : "—"} /{" "}
                            {item.slabSqm != null ? item.slabSqm.toFixed(4) : "—"}
                          </td>
                          <td className="px-2.5 py-1.5">
                            {item.slabNetKg != null ? item.slabNetKg.toFixed(2) : "—"} /{" "}
                            {item.slabGrossKg != null ? item.slabGrossKg.toFixed(2) : "—"}
                          </td>
                          <td className="px-2.5 py-1.5">{item.bundleQbrId}</td>
                          <td className="px-2.5 py-1.5">{item.slabQbrId}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {analysis.mismatches.length > 0 && (
              <ul className="list-disc space-y-1 rounded-lg border border-amber-200 bg-amber-50/60 p-4 pl-8 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
                {analysis.mismatches.map((mismatch, index) => <li key={index}>{mismatch}</li>)}
              </ul>
            )}
          </div>
        )}

        {step === "done" && savedPackingList && (
          <div className="space-y-4">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-900 dark:bg-emerald-950/30">
              <div className="font-semibold">{analysis?.invoiceNumber ?? "Linked invoice"}</div>
              <div className="mt-1 text-sm text-muted-foreground">
                {savedPackingList.mappedBundleCount} bundles · {savedPackingList.mappedSlabCount} slabs assigned
                {savedPackingList.movedToDen ? ` · Moved to Den ${savedPackingList.movedToDen}` : ""}
              </div>
            </div>
            <a
              href={savedPackingList.documentUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 text-sm text-primary underline-offset-4 hover:underline"
              data-testid="link-saved-packing-list"
            >
              <FileText className="h-4 w-4" />
              Open {savedPackingList.documentFileName}
            </a>
            <p className="text-sm text-muted-foreground">
              {savedPackingList.movedToDen
                ? `The unpacked bundles and nested slabs now report in Den ${savedPackingList.movedToDen}, and the document is stored on the supplier detail page.`
                : "The saved document now appears beside its invoice on the supplier detail page with every bundle_id and slab_id assigned."}
            </p>
          </div>
        )}

        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

        <DialogFooter className="gap-2 sm:gap-2">
          {step === "upload" && (
            <Button
              data-testid="button-analyze-packing-list"
              onClick={analyze}
              disabled={!effectiveInvoiceId || !selectedFile || !fileBase64 || busy}
              className="rounded-lg"
            >
              {ingestMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              Analyze with Claude
            </Button>
          )}
          {step === "review" && (
            <>
              <Button variant="outline" onClick={() => setStep("upload")} disabled={busy} className="rounded-lg">
                <Upload className="h-4 w-4" />
                Replace file
              </Button>
              <Button
                data-testid="button-save-packing-list"
                onClick={savePackingList}
                disabled={!analysis || !analysis.identityMatches || !analysis.countsMatch || !bundlePhotosComplete || busy}
                className="rounded-lg"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                {advanceToDen102 ? "Assign IDs & Move to 1.0.2" : "Save & Assign IDs"}
              </Button>
            </>
          )}
          {step === "done" && (
            <Button onClick={() => handleOpenChange(false)} className="rounded-lg">Done</Button>
          )}
          {step !== "done" && (
            <Button variant="outline" onClick={() => handleOpenChange(false)} disabled={busy} className="rounded-lg">
              Cancel
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
