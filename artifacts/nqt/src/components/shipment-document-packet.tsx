import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Circle,
  ExternalLink,
  FileText,
  Loader2,
  Scale,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { usd } from "@/lib/fmt";
import { cn } from "@/lib/utils";

export type ShipmentDocType =
  | "inspection_report"
  | "proforma_invoice"
  | "bill_of_lading"
  | "certificate_of_origin"
  | "fumigation_certificate"
  | "cbp_form_7501"
  | "freight_forwarder_invoice";

export interface ShipmentDocDefinition {
  docType: ShipmentDocType;
  label: string;
  shortLabel: string;
  denStage: string;
  movementStage: number;
  phaseLabel: string;
  description: string;
  supportsCostExtraction: boolean;
}

export interface ShipmentDocumentRecord {
  id: number;
  orderId: number | null;
  procurementPlanId: number | null;
  supplierId: number | null;
  supplierCode: string | null;
  containerNumber: string | null;
  docType: ShipmentDocType;
  denStage: string;
  documentRef: string | null;
  documentDate: string | null;
  objectPath: string;
  fileName: string;
  contentType: string;
  fileSize: number;
  customsDutyUsd: number | null;
  freightLogisticsUsd: number | null;
  dutyPassThroughUsd: number | null;
  totalAmountUsd: number | null;
  notes: string | null;
  uploadedBy: string | null;
  createdAt: string;
  documentUrl: string;
}

export interface LandedCostReconciliation {
  fobTotalUsd: number;
  customsDutyUsd: number;
  freightLogisticsUsd: number;
  totalAdditionalLandedUsd: number;
  totalLandedUsd: number;
  totalSqFt: number;
  addedCostPerSqft: number;
  landedCostPerSqft: number;
  dutyDeduplicated: boolean;
  dutyVarianceUsd: number;
}

interface ShipmentDocumentsResponse {
  definitions: ShipmentDocDefinition[];
  resolvedOrderId?: number | null;
  documents: ShipmentDocumentRecord[];
  landedCost: LandedCostReconciliation | null;
}

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

const PLAN_DOC_TYPES: ShipmentDocType[] = ["inspection_report", "proforma_invoice"];

export interface ShipmentDocumentPacketProps {
  mode: "plan" | "order" | "supplier";
  orderId?: number | null;
  procurementPlanId?: number | null;
  supplierId?: number | null;
  supplierCode?: string | null;
  containerNumber?: string | null;
  highlightDenStage?: string | null;
  compact?: boolean;
}

export function ShipmentDocumentPacket({
  mode,
  orderId,
  procurementPlanId,
  supplierId,
  supplierCode,
  containerNumber,
  highlightDenStage,
  compact = false,
}: ShipmentDocumentPacketProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const queryParams = useMemo(() => {
    const p = new URLSearchParams();
    if (orderId) p.set("orderId", String(orderId));
    if (procurementPlanId && !orderId) p.set("procurementPlanId", String(procurementPlanId));
    if (supplierId && !orderId && !procurementPlanId) p.set("supplierId", String(supplierId));
    if (supplierCode && !orderId && !procurementPlanId && !supplierId) {
      p.set("supplierCode", supplierCode);
    }
    if (containerNumber && !orderId && !procurementPlanId && !supplierId) {
      p.set("containerNumber", containerNumber);
    }
    return p.toString();
  }, [orderId, procurementPlanId, supplierId, supplierCode, containerNumber]);

  const queryKey = ["shipment-documents", queryParams];

  const { data, isLoading } = useQuery<ShipmentDocumentsResponse>({
    queryKey,
    queryFn: async () => {
      const res = await fetch(apiUrl(`/api/shipment-documents?${queryParams}`), {
        credentials: "include",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as ShipmentDocumentsResponse;
    },
    enabled: Boolean(queryParams),
  });

  const definitions = data?.definitions ?? [];
  const documents = data?.documents ?? [];
  const landedCost = data?.landedCost ?? null;
  const effectiveOrderId = orderId ?? data?.resolvedOrderId ?? null;

  const visibleDefinitions = useMemo(() => {
    if (mode === "plan") {
      return definitions.filter((d) => PLAN_DOC_TYPES.includes(d.docType));
    }
    return definitions;
  }, [definitions, mode]);

  const docsByType = useMemo(() => {
    const map = new Map<ShipmentDocType, ShipmentDocumentRecord[]>();
    for (const d of documents) {
      const list = map.get(d.docType) ?? [];
      list.push(d);
      map.set(d.docType, list);
    }
    return map;
  }, [documents]);

  // Upload dialog state
  const [uploadOpen, setUploadOpen] = useState(false);
  const [selectedDocType, setSelectedDocType] = useState<ShipmentDocType>(
    mode === "plan" ? "inspection_report" : "bill_of_lading",
  );
  const [uploading, setUploading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [applyingCost, setApplyingCost] = useState(false);
  const [autoExtract, setAutoExtract] = useState(true);

  const [objectPath, setObjectPath] = useState("");
  const [fileName, setFileName] = useState("");
  const [contentType, setContentType] = useState("application/pdf");
  const [fileSize, setFileSize] = useState(0);
  const [documentRef, setDocumentRef] = useState("");
  const [documentDate, setDocumentDate] = useState("");
  const [docContainerNumber, setDocContainerNumber] = useState(containerNumber ?? "");
  const [customsDutyUsd, setCustomsDutyUsd] = useState("");
  const [freightLogisticsUsd, setFreightLogisticsUsd] = useState("");
  const [dutyPassThroughUsd, setDutyPassThroughUsd] = useState("");
  const [totalAmountUsd, setTotalAmountUsd] = useState("");
  const [notes, setNotes] = useState("");
  const [metadataJson, setMetadataJson] = useState<Record<string, unknown> | null>(null);

  const resetForm = (docType: ShipmentDocType) => {
    setSelectedDocType(docType);
    setObjectPath("");
    setFileName("");
    setContentType("application/pdf");
    setFileSize(0);
    setDocumentRef("");
    setDocumentDate("");
    setDocContainerNumber(containerNumber ?? "");
    setCustomsDutyUsd("");
    setFreightLogisticsUsd("");
    setDutyPassThroughUsd("");
    setTotalAmountUsd("");
    setNotes("");
    setMetadataJson(null);
  };

  const openUploadFor = (docType: ShipmentDocType) => {
    resetForm(docType);
    setUploadOpen(true);
  };

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    setUploading(true);
    try {
      const mime = file.type || "application/pdf";
      const urlRes = await fetch(apiUrl("/api/storage/uploads/request-url"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ name: file.name, size: file.size, contentType: mime }),
      });
      if (!urlRes.ok) {
        const err = (await urlRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || "Failed to request upload URL.");
      }
      const { uploadURL, objectPath: nextPath } = (await urlRes.json()) as {
        uploadURL: string;
        objectPath: string;
      };

      const putRes = await fetch(uploadURL, {
        method: "PUT",
        headers: { "Content-Type": mime },
        body: file,
      });
      if (!putRes.ok) throw new Error("Failed to upload file to storage.");

      setObjectPath(nextPath);
      setFileName(file.name);
      setContentType(mime);
      setFileSize(file.size);

      if (autoExtract) {
        setAnalyzing(true);
        try {
          const analyzeRes = await fetch(apiUrl("/api/shipment-documents/analyze"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({
              objectPath: nextPath,
              docType: selectedDocType,
              fileName: file.name,
              contentType: mime,
            }),
          });
          if (analyzeRes.ok) {
            const extracted = (await analyzeRes.json()) as {
              documentRef?: string | null;
              documentDate?: string | null;
              containerNumber?: string | null;
              customsDutyUsd?: number | null;
              freightLogisticsUsd?: number | null;
              dutyPassThroughUsd?: number | null;
              totalAmountUsd?: number | null;
              notes?: string | null;
              metadataJson?: Record<string, unknown> | null;
            };
            if (extracted.documentRef) setDocumentRef(extracted.documentRef);
            if (extracted.documentDate) setDocumentDate(extracted.documentDate);
            if (extracted.containerNumber && !docContainerNumber) {
              setDocContainerNumber(extracted.containerNumber);
            }
            if (extracted.customsDutyUsd != null) setCustomsDutyUsd(String(extracted.customsDutyUsd));
            if (extracted.freightLogisticsUsd != null) {
              setFreightLogisticsUsd(String(extracted.freightLogisticsUsd));
            }
            if (extracted.dutyPassThroughUsd != null) {
              setDutyPassThroughUsd(String(extracted.dutyPassThroughUsd));
            }
            if (extracted.totalAmountUsd != null) setTotalAmountUsd(String(extracted.totalAmountUsd));
            if (extracted.notes) setNotes(extracted.notes);
            if (extracted.metadataJson) setMetadataJson(extracted.metadataJson);
            toast({ title: "Claude extracted document details", description: "Review and save below." });
          }
        } catch {
          // Non-fatal: user can still enter fields manually
        } finally {
          setAnalyzing(false);
        }
      }
    } catch (err) {
      toast({
        title: "Upload failed",
        description: err instanceof Error ? err.message : "Could not upload document.",
        variant: "destructive",
      });
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async () => {
    if (!objectPath || !fileName) {
      toast({ title: "Select a PDF or image first", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const def = definitions.find((d) => d.docType === selectedDocType);
      const parseNum = (s: string) => {
        const t = s.trim();
        if (!t) return null;
        const n = Number(t);
        return Number.isFinite(n) && n >= 0 ? n : null;
      };
      const res = await fetch(apiUrl("/api/shipment-documents"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          orderId: orderId ?? null,
          procurementPlanId: procurementPlanId ?? null,
          supplierId: supplierId ?? null,
          supplierCode: supplierCode ?? null,
          containerNumber: docContainerNumber || containerNumber || null,
          docType: selectedDocType,
          denStage: def?.denStage ?? highlightDenStage ?? "0.0.2",
          documentRef: documentRef.trim() || null,
          documentDate: documentDate.trim() || null,
          objectPath,
          fileName,
          contentType,
          fileSize,
          customsDutyUsd: parseNum(customsDutyUsd),
          freightLogisticsUsd: parseNum(freightLogisticsUsd),
          dutyPassThroughUsd: parseNum(dutyPassThroughUsd),
          totalAmountUsd: parseNum(totalAmountUsd),
          metadataJson,
          notes: notes.trim() || null,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || "Failed to save document.");
      }
      await queryClient.invalidateQueries({ queryKey: ["shipment-documents"] });
      toast({ title: "Shipment document saved", description: `${def?.shortLabel ?? selectedDocType} attached.` });
      setUploadOpen(false);
    } catch (err) {
      toast({
        title: "Save failed",
        description: err instanceof Error ? err.message : "Could not save document.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (docId: number) => {
    try {
      const res = await fetch(apiUrl(`/api/shipment-documents/${docId}`), {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to archive document.");
      await queryClient.invalidateQueries({ queryKey: ["shipment-documents"] });
      toast({ title: "Document archived" });
    } catch (err) {
      toast({
        title: "Archive failed",
        description: err instanceof Error ? err.message : "Could not archive document.",
        variant: "destructive",
      });
    }
  };

  const handleApplyLandedCost = async () => {
    if (!effectiveOrderId) return;
    setApplyingCost(true);
    try {
      const res = await fetch(apiUrl("/api/shipment-documents/apply-landed-cost"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ orderId: effectiveOrderId }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || "Failed to apply landed cost.");
      }
      const result = (await res.json()) as { updatedSlabs: number; landedCost: LandedCostReconciliation };
      toast({
        title: "Landed cost applied to slab ledger",
        description: `Updated ${result.updatedSlabs} slabs (+${usd(result.landedCost.addedCostPerSqft)}/ft² landed).`,
      });
      await queryClient.invalidateQueries({ queryKey: ["shipment-documents"] });
    } catch (err) {
      toast({
        title: "Landed cost update failed",
        description: err instanceof Error ? err.message : "Could not apply landed cost.",
        variant: "destructive",
      });
    } finally {
      setApplyingCost(false);
    }
  };

  const uploadedCount = visibleDefinitions.filter((d) => (docsByType.get(d.docType)?.length ?? 0) > 0).length;

  return (
    <div
      className={cn(
        "rounded-lg border border-border/70 bg-muted/20",
        compact ? "p-2.5 space-y-2" : "p-4 space-y-3",
      )}
      data-testid={`shipment-document-packet-${mode}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-primary" />
          <span className="text-xs font-semibold tracking-tight">
            {mode === "supplier" ? "Shipment Compliance & Customs Documents" : "Shipment Document Packet"}
          </span>
          <Badge variant="outline" className="text-[10px] font-mono">
            {uploadedCount}/{visibleDefinitions.length || (mode === "plan" ? 2 : 7)} attached
          </Badge>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 text-xs gap-1.5"
          onClick={() => openUploadFor(visibleDefinitions[0]?.docType ?? "bill_of_lading")}
        >
          <Upload className="h-3 w-3" />
          Upload Document
        </Button>
      </div>

      {isLoading ? (
        <div className="text-xs text-muted-foreground py-2 flex items-center gap-1.5">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Loading shipment documents...
        </div>
      ) : mode === "supplier" ? (
        documents.length === 0 ? (
          <p className="text-xs text-muted-foreground py-2">
            No shipment compliance, customs, or freight documents uploaded for this supplier yet.
          </p>
        ) : (
          <div className="divide-y divide-border/60 rounded-md border border-border/60 bg-background">
            {documents.map((doc) => {
              const def = definitions.find((d) => d.docType === doc.docType);
              return (
                <div key={doc.id} className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="secondary" className="text-[10px] font-mono">
                        Den {doc.denStage}
                      </Badge>
                      <span className="font-semibold">{def?.label ?? doc.docType}</span>
                      {doc.containerNumber && (
                        <span className="font-mono text-[11px] text-muted-foreground">
                          · {doc.containerNumber}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-muted-foreground flex flex-wrap gap-2">
                      <span>{doc.fileName}</span>
                      {doc.documentRef && <span>Ref: {doc.documentRef}</span>}
                      {doc.documentDate && <span>Date: {doc.documentDate}</span>}
                      {doc.customsDutyUsd != null && <span>CBP Duty: {usd(doc.customsDutyUsd)}</span>}
                      {doc.freightLogisticsUsd != null && (
                        <span>Logistics: {usd(doc.freightLogisticsUsd)}</span>
                      )}
                      {doc.totalAmountUsd != null && <span>Total: {usd(doc.totalAmountUsd)}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <a
                      href={apiUrl(doc.documentUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium hover:bg-muted"
                    >
                      View PDF
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground hover:text-destructive"
                      onClick={() => void handleDelete(doc.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {visibleDefinitions.map((def) => {
            const attached = docsByType.get(def.docType) ?? [];
            const isHighlighted = highlightDenStage === def.denStage;
            return (
              <div
                key={def.docType}
                className={cn(
                  "rounded-md border px-2.5 py-2 text-xs flex flex-col justify-between gap-1.5 bg-background",
                  isHighlighted ? "border-primary/60 ring-1 ring-primary/20" : "border-border/60",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-1.5 min-w-0">
                    {attached.length > 0 ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <Circle className="h-3.5 w-3.5 text-muted-foreground/60 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <div className="font-medium leading-tight truncate">{def.shortLabel}</div>
                      <div className="text-[10px] font-mono text-muted-foreground">Den {def.denStage}</div>
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5 text-[11px] shrink-0"
                    onClick={() => openUploadFor(def.docType)}
                  >
                    <Upload className="h-3 w-3 mr-1" />
                    {attached.length > 0 ? "Add" : "Upload"}
                  </Button>
                </div>

                {attached.length > 0 && (
                  <div className="space-y-1 pl-5">
                    {attached.map((doc) => (
                      <div
                        key={doc.id}
                        className="flex items-center justify-between gap-1.5 text-[11px] text-muted-foreground"
                      >
                        <a
                          href={apiUrl(doc.documentUrl)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="truncate text-primary hover:underline inline-flex items-center gap-1"
                        >
                          <span className="truncate">{doc.documentRef || doc.fileName}</span>
                          <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleDelete(doc.id)}
                          className="text-muted-foreground/70 hover:text-destructive shrink-0"
                          title="Archive document"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {mode === "order" && landedCost && landedCost.totalAdditionalLandedUsd > 0 && (
        <div
          className="rounded-md border border-amber-300/70 bg-amber-50/70 dark:bg-amber-950/20 p-2.5 space-y-2 text-xs"
          data-testid="landed-cost-reconciliation-card"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-amber-950 dark:text-amber-200">
              <Scale className="h-3.5 w-3.5" />
              Landed Cost Reconciliation
              {landedCost.dutyDeduplicated && (
                <Badge variant="outline" className="text-[10px] border-emerald-400 text-emerald-800">
                  CBP Duty Deduplicated
                </Badge>
              )}
            </div>
            {effectiveOrderId && (
              <Button
                type="button"
                size="sm"
                className="h-7 text-[11px]"
                disabled={applyingCost}
                onClick={() => void handleApplyLandedCost()}
              >
                {applyingCost ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : null}
                Apply Landed Cost to Slabs
              </Button>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px]">
            <div>
              <div className="text-[10px] text-muted-foreground font-sans">FOB Total</div>
              <div className="font-semibold">{usd(landedCost.fobTotalUsd)}</div>
            </div>
            <div>
              <div className="text-[10px] text-muted-foreground font-sans">CBP Duty (7501)</div>
              <div className="font-semibold">{usd(landedCost.customsDutyUsd)}</div>
            </div>
            <div>
              <div className="text-[10px] text-muted-foreground font-sans">Freight &amp; Drayage</div>
              <div className="font-semibold">{usd(landedCost.freightLogisticsUsd)}</div>
            </div>
            <div>
              <div className="text-[10px] text-muted-foreground font-sans">Added Landed / ft²</div>
              <div className="font-bold text-amber-900 dark:text-amber-200">
                +{usd(landedCost.addedCostPerSqft)}/ft²
              </div>
            </div>
          </div>
        </div>
      )}

      <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Upload Shipment Document</DialogTitle>
            <DialogDescription>
              Attach a PDF or image to this {mode === "plan" ? "container plan" : mode === "order" ? "shipment order" : "supplier"} packet.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            <div className="space-y-1">
              <Label htmlFor="doc-type-select">Document Type</Label>
              <select
                id="doc-type-select"
                value={selectedDocType}
                onChange={(e) => setSelectedDocType(e.target.value as ShipmentDocType)}
                className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                {(visibleDefinitions.length > 0 ? visibleDefinitions : definitions).map((d) => (
                  <option key={d.docType} value={d.docType}>
                    [Den {d.denStage}] {d.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/30 px-3 py-2">
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoExtract}
                  onChange={(e) => setAutoExtract(e.target.checked)}
                />
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                Auto-extract reference, date &amp; landed-cost figures with Claude
              </label>
            </div>

            <div className="space-y-1">
              <Label>PDF or Image File</Label>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,image/jpeg,image/png,image/webp"
                className="block w-full text-xs file:mr-3 file:rounded-md file:border file:border-input file:bg-background file:px-3 file:py-1.5 file:text-xs"
                onChange={(e) => void handleFileChange(e.target.files?.[0] ?? null)}
              />
              {(uploading || analyzing) && (
                <div className="text-xs text-primary flex items-center gap-1.5 pt-1">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {uploading ? "Uploading to secure storage..." : "Claude is extracting document metadata..."}
                </div>
              )}
              {fileName && !uploading && !analyzing && (
                <div className="text-xs text-emerald-700">Uploaded: {fileName}</div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label htmlFor="doc-ref">Document Ref #</Label>
                <Input
                  id="doc-ref"
                  value={documentRef}
                  onChange={(e) => setDocumentRef(e.target.value)}
                  placeholder="e.g. 97N-0623626-0 or 5177170"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="doc-date">Document Date</Label>
                <Input
                  id="doc-date"
                  value={documentDate}
                  onChange={(e) => setDocumentDate(e.target.value)}
                  placeholder="YYYY-MM-DD"
                />
              </div>
            </div>

            {(selectedDocType === "cbp_form_7501" ||
              selectedDocType === "freight_forwarder_invoice" ||
              selectedDocType === "proforma_invoice") && (
              <div className="grid grid-cols-2 gap-2">
                {selectedDocType === "cbp_form_7501" && (
                  <div className="space-y-1">
                    <Label htmlFor="doc-duty">CBP Total Duty + HMF/MPF ($)</Label>
                    <Input
                      id="doc-duty"
                      type="number"
                      step="0.01"
                      value={customsDutyUsd}
                      onChange={(e) => setCustomsDutyUsd(e.target.value)}
                      placeholder="8646.12"
                    />
                  </div>
                )}
                {selectedDocType === "freight_forwarder_invoice" && (
                  <>
                    <div className="space-y-1">
                      <Label htmlFor="doc-logistics">Ocean Freight &amp; Logistics ($)</Label>
                      <Input
                        id="doc-logistics"
                        type="number"
                        step="0.01"
                        value={freightLogisticsUsd}
                        onChange={(e) => setFreightLogisticsUsd(e.target.value)}
                        placeholder="5155.00"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="doc-pass-through">CBP Duty Pass-Through ($)</Label>
                      <Input
                        id="doc-pass-through"
                        type="number"
                        step="0.01"
                        value={dutyPassThroughUsd}
                        onChange={(e) => setDutyPassThroughUsd(e.target.value)}
                        placeholder="8646.12"
                      />
                    </div>
                  </>
                )}
                <div className="space-y-1">
                  <Label htmlFor="doc-total">Document Total ($)</Label>
                  <Input
                    id="doc-total"
                    type="number"
                    step="0.01"
                    value={totalAmountUsd}
                    onChange={(e) => setTotalAmountUsd(e.target.value)}
                    placeholder="13801.12"
                  />
                </div>
              </div>
            )}

            <div className="space-y-1">
              <Label htmlFor="doc-notes">Notes</Label>
              <Input
                id="doc-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Vessel, seal #, payment terms, or customs notes"
              />
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setUploadOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!objectPath || uploading || analyzing || saving}
              onClick={() => void handleSave()}
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : null}
              Save Document
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
