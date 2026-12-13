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
  X,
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
  | "freight_forwarder_invoice"
  | "pre_packing_list";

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

interface StagedIngestItem {
  localId: string;
  fileName: string;
  contentType: string;
  fileSize: number;
  status: "uploading" | "analyzing" | "ready" | "error";
  error?: string;
  objectPath: string;
  docType: ShipmentDocType;
  denStage: string;
  documentRef: string;
  documentDate: string;
  containerNumber: string;
  customsDutyUsd: string;
  freightLogisticsUsd: string;
  dutyPassThroughUsd: string;
  totalAmountUsd: string;
  notes: string;
  metadataJson: Record<string, unknown> | null;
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

function buildShipmentQueryParams(input: {
  orderId?: number | null;
  procurementPlanId?: number | null;
  supplierId?: number | null;
  supplierCode?: string | null;
  containerNumber?: string | null;
}): string {
  const p = new URLSearchParams();
  if (input.orderId) {
    p.set("orderId", String(input.orderId));
    return p.toString();
  }
  if (input.procurementPlanId) {
    p.set("procurementPlanId", String(input.procurementPlanId));
    return p.toString();
  }
  if (input.supplierId) {
    p.set("supplierId", String(input.supplierId));
    return p.toString();
  }
  if (input.supplierCode) p.set("supplierCode", input.supplierCode);
  if (input.containerNumber) p.set("containerNumber", input.containerNumber);
  return p.toString();
}

function parseNonNegNumber(s: string): number | null {
  const t = s.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

type ExtractedShipmentDoc = {
  docType: ShipmentDocType;
  denStage: string;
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

function mapExtractedToStagedPatch(
  extracted: ExtractedShipmentDoc,
  fallbackContainer: string | null | undefined,
): Partial<StagedIngestItem> {
  const toStr = (v: number | null | undefined) => (v != null ? String(v) : "");
  return {
    status: "ready",
    docType: extracted.docType,
    denStage: extracted.denStage,
    documentRef: extracted.documentRef ?? "",
    documentDate: extracted.documentDate ?? "",
    containerNumber: extracted.containerNumber ?? fallbackContainer ?? "",
    customsDutyUsd: toStr(extracted.customsDutyUsd),
    freightLogisticsUsd: toStr(extracted.freightLogisticsUsd),
    dutyPassThroughUsd: toStr(extracted.dutyPassThroughUsd),
    totalAmountUsd: toStr(extracted.totalAmountUsd),
    notes: extracted.notes ?? "",
    metadataJson: extracted.metadataJson ?? null,
  };
}

async function uploadFileForShipmentAnalysis(file: File): Promise<{ objectPath: string; mime: string }> {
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
  const { uploadURL, objectPath } = (await urlRes.json()) as { uploadURL: string; objectPath: string };
  const putRes = await fetch(uploadURL, { method: "PUT", headers: { "Content-Type": mime }, body: file });
  if (!putRes.ok) throw new Error("Failed to upload file to storage.");
  return { objectPath, mime };
}

async function analyzeUploadedShipmentFile(input: {
  objectPath: string;
  hint: ShipmentDocType | null;
  fileName: string;
  mime: string;
}): Promise<ExtractedShipmentDoc> {
  const analyzeRes = await fetch(apiUrl("/api/shipment-documents/analyze"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({
      objectPath: input.objectPath,
      docType: input.hint ?? "auto",
      fileName: input.fileName,
      contentType: input.mime,
    }),
  });
  if (!analyzeRes.ok) {
    const err = (await analyzeRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || "Claude analysis failed.");
  }
  return (await analyzeRes.json()) as ExtractedShipmentDoc;
}

function StagedItemStatusBadge({
  item,
  def,
}: {
  item: StagedIngestItem;
  def: ShipmentDocDefinition | undefined;
}) {
  if (item.status === "uploading") {
    return (
      <Badge variant="outline" className="text-[10px] gap-1">
        <Loader2 className="h-2.5 w-2.5 animate-spin" />Uploading...
      </Badge>
    );
  }
  if (item.status === "analyzing") {
    return (
      <Badge variant="secondary" className="text-[10px] gap-1">
        <Sparkles className="h-2.5 w-2.5 animate-pulse text-primary" />Claude analyzing...
      </Badge>
    );
  }
  if (item.status === "ready") {
    return (
      <Badge className="text-[10px] bg-emerald-600 text-white font-mono">
        Den {def?.denStage ?? item.denStage} · {def?.shortLabel ?? item.docType}
      </Badge>
    );
  }
  return <Badge variant="destructive" className="text-[10px]">Error</Badge>;
}

async function postShipmentDocumentItem(input: {
  item: StagedIngestItem;
  def: ShipmentDocDefinition | undefined;
  effectiveOrderId: number | null;
  procurementPlanId?: number | null;
  supplierId?: number | null;
  supplierCode?: string | null;
  containerNumber?: string | null;
}): Promise<void> {
  const { item, def } = input;
  const res = await fetch(apiUrl("/api/shipment-documents"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({
      orderId: input.effectiveOrderId ?? null,
      procurementPlanId: input.procurementPlanId ?? null,
      supplierId: input.supplierId ?? null,
      supplierCode: input.supplierCode ?? null,
      containerNumber: item.containerNumber || input.containerNumber || null,
      docType: item.docType,
      denStage: def?.denStage ?? item.denStage ?? "0.0.2",
      documentRef: item.documentRef.trim() || null,
      documentDate: item.documentDate.trim() || null,
      objectPath: item.objectPath,
      fileName: item.fileName,
      contentType: item.contentType,
      fileSize: item.fileSize,
      customsDutyUsd: parseNonNegNumber(item.customsDutyUsd),
      freightLogisticsUsd: parseNonNegNumber(item.freightLogisticsUsd),
      dutyPassThroughUsd: parseNonNegNumber(item.dutyPassThroughUsd),
      totalAmountUsd: parseNonNegNumber(item.totalAmountUsd),
      metadataJson: item.metadataJson,
      notes: item.notes.trim() || null,
    }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Failed to save ${item.fileName}.`);
  }
}

function SupplierShipmentDocsList({
  documents,
  definitions,
  onPreview,
  onDelete,
}: {
  documents: ShipmentDocumentRecord[];
  definitions: ShipmentDocDefinition[];
  onPreview: (doc: ShipmentDocumentRecord) => void;
  onDelete: (id: number) => void;
}) {
  if (documents.length === 0) {
    return (
      <p className="text-xs text-muted-foreground py-2">
        No shipment compliance, customs, or freight documents ingested yet. Click{" "}
        <span className="font-medium text-foreground">Ingest Shipping Docs with Claude</span> to drop one or multiple PDFs at once.
      </p>
    );
  }
  return (
    <div className="divide-y divide-border/60 rounded-md border border-border/60 bg-background">
      {documents.map((doc) => {
        const def = definitions.find((d) => d.docType === doc.docType);
        return (
          <div key={doc.id} className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => onPreview(doc)}
              className="space-y-0.5 min-w-0 text-left hover:text-primary transition-colors cursor-pointer"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="secondary" className="text-[10px] font-mono">Den {doc.denStage}</Badge>
                <span className="font-semibold underline-offset-2 hover:underline">{def?.label ?? doc.docType}</span>
                {doc.containerNumber && <span className="font-mono text-[11px] text-muted-foreground">· {doc.containerNumber}</span>}
              </div>
              <div className="text-[11px] text-muted-foreground flex flex-wrap gap-2">
                <span>{doc.fileName}</span>
                {doc.documentRef && <span>Ref: {doc.documentRef}</span>}
                {doc.documentDate && <span>Date: {doc.documentDate}</span>}
                {doc.customsDutyUsd != null && <span>CBP Duty: {usd(doc.customsDutyUsd)}</span>}
                {doc.freightLogisticsUsd != null && <span>Logistics: {usd(doc.freightLogisticsUsd)}</span>}
                {doc.totalAmountUsd != null && <span>Total: {usd(doc.totalAmountUsd)}</span>}
              </div>
              {doc.notes && <div className="text-[11px] text-muted-foreground/90">{doc.notes}</div>}
            </button>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-[11px]" onClick={() => onPreview(doc)}>
                Preview
              </Button>
              <a href={apiUrl(doc.documentUrl)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium hover:bg-muted">
                Open<ExternalLink className="h-3 w-3" />
              </a>
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-destructive" onClick={() => onDelete(doc.id)}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ShipmentDocChecklistGrid({
  visibleDefinitions,
  docsByType,
  highlightDenStage,
  onOpenIngest,
  onPreview,
  onDelete,
}: {
  visibleDefinitions: ShipmentDocDefinition[];
  docsByType: Map<ShipmentDocType, ShipmentDocumentRecord[]>;
  highlightDenStage?: string | null;
  onOpenIngest: (docType?: ShipmentDocType) => void;
  onPreview: (doc: ShipmentDocumentRecord) => void;
  onDelete: (id: number) => void;
}) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
      {visibleDefinitions.map((def) => {
        const attached = docsByType.get(def.docType) ?? [];
        const isHighlighted = highlightDenStage === def.denStage;
        const primaryDoc = attached[0] ?? null;
        return (
          <div
            key={def.docType}
            className={cn(
              "rounded-md border px-2.5 py-2 text-xs flex flex-col justify-between gap-1.5 bg-background transition-colors",
              isHighlighted ? "border-primary/60 ring-1 ring-primary/20" : "border-border/60",
              primaryDoc && "hover:border-primary/50",
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <button
                type="button"
                disabled={!primaryDoc}
                onClick={() => primaryDoc && onPreview(primaryDoc)}
                className={cn(
                  "flex items-start gap-1.5 min-w-0 text-left",
                  primaryDoc ? "cursor-pointer hover:text-primary" : "cursor-default",
                )}
                title={primaryDoc ? `Click to view ${def.label}` : undefined}
              >
                {attached.length > 0 ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" /> : <Circle className="h-3.5 w-3.5 text-muted-foreground/60 shrink-0 mt-0.5" />}
                <div className="min-w-0">
                  <div className={cn("font-medium leading-tight truncate", primaryDoc && "underline-offset-2 hover:underline")}>
                    {def.shortLabel}
                    {attached.length > 1 && <span className="ml-1 text-[10px] font-mono text-muted-foreground">({attached.length})</span>}
                  </div>
                  <div className="text-[10px] font-mono text-muted-foreground">Den {def.denStage}</div>
                </div>
              </button>
              <Button type="button" size="sm" variant="ghost" className="h-6 px-1.5 text-[11px] shrink-0" onClick={() => onOpenIngest(def.docType)}>
                <Sparkles className="h-3 w-3 mr-1" />{attached.length > 0 ? "Add" : "Ingest"}
              </Button>
            </div>
            {attached.length > 0 && (
              <div className="space-y-1 pl-5">
                {attached.map((doc) => (
                  <div key={doc.id} className="flex items-center justify-between gap-1.5 text-[11px] text-muted-foreground">
                    <button
                      type="button"
                      onClick={() => onPreview(doc)}
                      className="truncate text-primary hover:underline inline-flex items-center gap-1 text-left cursor-pointer"
                      data-testid={`button-preview-shipment-doc-${doc.id}`}
                    >
                      <span className="truncate">{doc.documentRef || doc.fileName}</span>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <a
                        href={apiUrl(doc.documentUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-muted-foreground hover:text-primary"
                        title="Open in new tab"
                      >
                        <ExternalLink className="h-3 w-3" />
                      </a>
                      <button type="button" onClick={() => onDelete(doc.id)} className="text-muted-foreground/70 hover:text-destructive" title="Archive document">
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function ShipmentDocPreviewDialog({
  doc,
  def,
  onClose,
}: {
  doc: ShipmentDocumentRecord | null;
  def: ShipmentDocDefinition | undefined;
  onClose: () => void;
}) {
  if (!doc) return null;
  const url = apiUrl(doc.documentUrl);
  return (
    <Dialog open={Boolean(doc)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-4xl h-[85vh] flex flex-col">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <div className="space-y-0.5 min-w-0">
              <DialogTitle className="flex items-center gap-2 text-base">
                <Badge variant="secondary" className="font-mono text-[10px]">Den {doc.denStage}</Badge>
                <span className="truncate">{def?.label ?? doc.docType}</span>
              </DialogTitle>
              <DialogDescription className="text-xs truncate">
                {doc.fileName}
                {doc.documentRef ? ` · Ref: ${doc.documentRef}` : ""}
                {doc.documentDate ? ` · ${doc.documentDate}` : ""}
              </DialogDescription>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <a
                href={url}
                download={doc.fileName}
                className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-muted"
              >
                Download
              </a>
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border bg-primary text-primary-foreground px-2.5 py-1 text-xs font-medium hover:bg-primary/90"
              >
                Open in New Tab
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        </DialogHeader>
        {doc.notes && (
          <p className="text-xs text-muted-foreground bg-muted/40 rounded-md px-3 py-1.5">{doc.notes}</p>
        )}
        <div className="flex-1 min-h-0 rounded-md border border-border overflow-hidden bg-muted/20">
          <iframe
            src={url}
            title={doc.fileName}
            className="w-full h-full border-0 bg-white"
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function LandedCostReconciliationCard({
  landedCost,
  effectiveOrderId,
  applyingCost,
  onApply,
}: {
  landedCost: NonNullable<ShipmentDocumentsResponse["landedCost"]>;
  effectiveOrderId: number | null;
  applyingCost: boolean;
  onApply: () => void;
}) {
  return (
    <div className="rounded-md border border-amber-300/70 bg-amber-50/70 dark:bg-amber-950/20 p-2.5 space-y-2 text-xs" data-testid="landed-cost-reconciliation-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-amber-950 dark:text-amber-200">
          <Scale className="h-3.5 w-3.5" />
          Landed Cost Reconciliation
          {landedCost.dutyDeduplicated && <Badge variant="outline" className="text-[10px] border-emerald-400 text-emerald-800">CBP Duty Deduplicated</Badge>}
        </div>
        {effectiveOrderId && (
          <Button type="button" size="sm" className="h-7 text-[11px]" disabled={applyingCost} onClick={onApply}>
            {applyingCost ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : null}
            Apply Landed Cost to Slabs
          </Button>
        )}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px]">
        <div><div className="text-[10px] text-muted-foreground font-sans">FOB Total</div><div className="font-semibold">{usd(landedCost.fobTotalUsd)}</div></div>
        <div><div className="text-[10px] text-muted-foreground font-sans">CBP Duty (7501)</div><div className="font-semibold">{usd(landedCost.customsDutyUsd)}</div></div>
        <div><div className="text-[10px] text-muted-foreground font-sans">Freight &amp; Drayage</div><div className="font-semibold">{usd(landedCost.freightLogisticsUsd)}</div></div>
        <div><div className="text-[10px] text-muted-foreground font-sans">Added Landed / ft²</div><div className="font-bold text-amber-900 dark:text-amber-200">+{usd(landedCost.addedCostPerSqft)}/ft²</div></div>
      </div>
    </div>
  );
}

function ShipmentIngestDialog({
  open,
  onOpenChange,
  fileInputRef,
  stagedItems,
  definitions,
  readyCount,
  processingCount,
  committing,
  onFilesSelected,
  onRemoveStaged,
  onUpdateStaged,
  onCommitAll,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  stagedItems: StagedIngestItem[];
  definitions: ShipmentDocDefinition[];
  readyCount: number;
  processingCount: number;
  committing: boolean;
  onFilesSelected: (files: FileList | null) => void;
  onRemoveStaged: (localId: string) => void;
  onUpdateStaged: (localId: string, patch: Partial<StagedIngestItem>) => void;
  onCommitAll: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            Ingest Shipping Documents with Claude
          </DialogTitle>
          <DialogDescription>
            Select one or multiple shipping PDFs (B/L, CBP Form 7501, Forwarder Invoice, Proforma, Inspection Report, Origin Declaration, Fumigation Cert). Claude will automatically classify each document, assign its Den stage, and extract references, dates, container numbers, and landed-cost figures.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 overflow-y-auto pr-1 py-1">
          <label className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary/40 bg-primary/5 hover:bg-primary/10 transition-colors p-6 cursor-pointer text-center" data-testid="dropzone-claude-shipping-docs">
            <Upload className="h-6 w-6 text-primary" />
            <div className="text-sm font-medium">Click to select shipping PDFs or images (multiple files supported)</div>
            <div className="text-xs text-muted-foreground">PDF, JPG, PNG, or WEBP up to 20 MB each · Claude auto-detects document type &amp; Den stage</div>
            <input ref={fileInputRef} type="file" multiple accept=".pdf,.eml,image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => onFilesSelected(e.target.files)} />
          </label>

          {stagedItems.length > 0 && (
            <div className="space-y-3">
              {stagedItems.map((item) => {
                const def = definitions.find((d) => d.docType === item.docType);
                const showCostFields = item.docType === "cbp_form_7501" || item.docType === "freight_forwarder_invoice" || item.docType === "proforma_invoice";
                return (
                  <div key={item.localId} className="rounded-lg border border-border bg-card p-3 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold truncate">{item.fileName}</span>
                          <StagedItemStatusBadge item={item} def={def} />
                        </div>
                        {item.error && <div className="text-destructive text-[11px]">{item.error}</div>}
                      </div>
                      <button type="button" onClick={() => onRemoveStaged(item.localId)} className="text-muted-foreground hover:text-destructive p-0.5" title="Remove">
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {item.status === "ready" && (
                      <div className="space-y-2 pt-1 border-t border-border/60">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <div className="space-y-1">
                            <Label className="text-[10px] uppercase text-muted-foreground">Detected Type</Label>
                            <select
                              value={item.docType}
                              onChange={(e) => {
                                const nextType = e.target.value as ShipmentDocType;
                                const nextDef = definitions.find((d) => d.docType === nextType);
                                onUpdateStaged(item.localId, { docType: nextType, denStage: nextDef?.denStage ?? item.denStage });
                              }}
                              className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs"
                            >
                              {definitions.map((d) => <option key={d.docType} value={d.docType}>[Den {d.denStage}] {d.shortLabel}</option>)}
                            </select>
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[10px] uppercase text-muted-foreground">Document Ref #</Label>
                            <Input className="h-8 text-xs font-mono" value={item.documentRef} onChange={(e) => onUpdateStaged(item.localId, { documentRef: e.target.value })} />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[10px] uppercase text-muted-foreground">Date · Container #</Label>
                            <div className="grid grid-cols-2 gap-1">
                              <Input className="h-8 text-xs font-mono" value={item.documentDate} placeholder="YYYY-MM-DD" onChange={(e) => onUpdateStaged(item.localId, { documentDate: e.target.value })} />
                              <Input className="h-8 text-xs font-mono" value={item.containerNumber} placeholder="FCIU..." onChange={(e) => onUpdateStaged(item.localId, { containerNumber: e.target.value })} />
                            </div>
                          </div>
                        </div>

                        {showCostFields && (
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            {item.docType === "cbp_form_7501" && (
                              <div className="space-y-1">
                                <Label className="text-[10px] uppercase text-muted-foreground">CBP Duty + Fees ($)</Label>
                                <Input type="number" step="0.01" className="h-8 text-xs font-mono" value={item.customsDutyUsd} onChange={(e) => onUpdateStaged(item.localId, { customsDutyUsd: e.target.value })} />
                              </div>
                            )}
                            {item.docType === "freight_forwarder_invoice" && (
                              <>
                                <div className="space-y-1">
                                  <Label className="text-[10px] uppercase text-muted-foreground">Freight &amp; Logistics ($)</Label>
                                  <Input type="number" step="0.01" className="h-8 text-xs font-mono" value={item.freightLogisticsUsd} onChange={(e) => onUpdateStaged(item.localId, { freightLogisticsUsd: e.target.value })} />
                                </div>
                                <div className="space-y-1">
                                  <Label className="text-[10px] uppercase text-muted-foreground">CBP Duty Pass-Through ($)</Label>
                                  <Input type="number" step="0.01" className="h-8 text-xs font-mono" value={item.dutyPassThroughUsd} onChange={(e) => onUpdateStaged(item.localId, { dutyPassThroughUsd: e.target.value })} />
                                </div>
                              </>
                            )}
                            <div className="space-y-1">
                              <Label className="text-[10px] uppercase text-muted-foreground">Total ($)</Label>
                              <Input type="number" step="0.01" className="h-8 text-xs font-mono" value={item.totalAmountUsd} onChange={(e) => onUpdateStaged(item.localId, { totalAmountUsd: e.target.value })} />
                            </div>
                          </div>
                        )}

                        <div className="space-y-1">
                          <Label className="text-[10px] uppercase text-muted-foreground">Claude Summary / Notes</Label>
                          <Input className="h-8 text-xs" value={item.notes} onChange={(e) => onUpdateStaged(item.localId, { notes: e.target.value })} />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" disabled={readyCount === 0 || processingCount > 0 || committing} onClick={onCommitAll}>
            {committing ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <Sparkles className="h-3.5 w-3.5 mr-1.5" />}
            Commit {readyCount > 0 ? `${readyCount} ` : ""}{readyCount === 1 ? "Document" : "Documents"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ShipmentPacketHeader({
  mode,
  uploadedCount,
  totalSlots,
  onOpenIngest,
}: {
  mode: "plan" | "order" | "supplier";
  uploadedCount: number;
  totalSlots: number;
  onOpenIngest: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <FileText className="h-4 w-4 text-primary" />
        <span className="text-xs font-semibold tracking-tight">
          {mode === "supplier" ? "Shipment Compliance & Customs Documents" : "Shipment Document Packet"}
        </span>
        <Badge variant="outline" className="text-[10px] font-mono">
          {uploadedCount}/{totalSlots || (mode === "plan" ? 2 : 8)} attached
        </Badge>
      </div>
      <Button type="button" size="sm" variant="default" className="h-7 text-xs gap-1.5" onClick={onOpenIngest}>
        <Sparkles className="h-3 w-3" />
        Ingest Shipping Docs with Claude
      </Button>
    </div>
  );
}

function shouldShowLandedCostCard(
  mode: "plan" | "order" | "supplier",
  landedCost: ShipmentDocumentsResponse["landedCost"] | null,
): landedCost is NonNullable<ShipmentDocumentsResponse["landedCost"]> {
  return mode === "order" && Boolean(landedCost) && (landedCost?.totalAdditionalLandedUsd ?? 0) > 0;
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
  const [previewDoc, setPreviewDoc] = useState<ShipmentDocumentRecord | null>(null);

  const queryParams = useMemo(
    () => buildShipmentQueryParams({ orderId, procurementPlanId, supplierId, supplierCode, containerNumber }),
    [orderId, procurementPlanId, supplierId, supplierCode, containerNumber],
  );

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

  // Claude-first multi-file ingestion dialog state
  const [ingestOpen, setIngestOpen] = useState(false);
  const [hintDocType, setHintDocType] = useState<ShipmentDocType | null>(null);
  const [stagedItems, setStagedItems] = useState<StagedIngestItem[]>([]);
  const [committing, setCommitting] = useState(false);
  const [applyingCost, setApplyingCost] = useState(false);

  const openIngestDialog = (hint?: ShipmentDocType) => {
    setHintDocType(hint ?? null);
    setStagedItems([]);
    setIngestOpen(true);
  };

  const updateStaged = (localId: string, patch: Partial<StagedIngestItem>) => {
    setStagedItems((prev) => prev.map((it) => (it.localId === localId ? { ...it, ...patch } : it)));
  };

  const removeStaged = (localId: string) => {
    setStagedItems((prev) => prev.filter((it) => it.localId !== localId));
  };

  const ingestSingleFile = async (file: File, localId: string, hint: ShipmentDocType | null) => {
    try {
      const { objectPath, mime } = await uploadFileForShipmentAnalysis(file);
      updateStaged(localId, { objectPath, status: "analyzing" });
      const extracted = await analyzeUploadedShipmentFile({ objectPath, hint, fileName: file.name, mime });
      updateStaged(localId, mapExtractedToStagedPatch(extracted, containerNumber));
    } catch (err) {
      updateStaged(localId, {
        status: "error",
        error: err instanceof Error ? err.message : "Could not ingest document.",
      });
    }
  };

  const handleFilesSelected = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    const newItems: StagedIngestItem[] = files.map((file, idx) => ({
      localId: `${Date.now()}-${idx}-${file.name}`,
      fileName: file.name,
      contentType: file.type || "application/pdf",
      fileSize: file.size,
      status: "uploading",
      objectPath: "",
      docType: hintDocType ?? "bill_of_lading",
      denStage: highlightDenStage ?? "0.0.2",
      documentRef: "",
      documentDate: "",
      containerNumber: containerNumber ?? "",
      customsDutyUsd: "",
      freightLogisticsUsd: "",
      dutyPassThroughUsd: "",
      totalAmountUsd: "",
      notes: "",
      metadataJson: null,
    }));

    setStagedItems((prev) => [...prev, ...newItems]);
    for (let i = 0; i < files.length; i++) {
      void ingestSingleFile(files[i]!, newItems[i]!.localId, hintDocType);
    }
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleCommitAll = async () => {
    const readyItems = stagedItems.filter((it) => it.status === "ready" && it.objectPath);
    if (readyItems.length === 0) return;

    setCommitting(true);
    try {
      for (const item of readyItems) {
        const def = definitions.find((d) => d.docType === item.docType);
        await postShipmentDocumentItem({
          item,
          def,
          effectiveOrderId,
          procurementPlanId,
          supplierId,
          supplierCode,
          containerNumber,
        });
      }

      await queryClient.invalidateQueries({ queryKey: ["shipment-documents"] });
      toast({
        title: `Committed ${readyItems.length} shipping ${readyItems.length === 1 ? "document" : "documents"}`,
        description: "Claude-extracted metadata and landed-cost fields saved to the packet.",
      });
      setIngestOpen(false);
      setStagedItems([]);
    } catch (err) {
      toast({
        title: "Commit failed",
        description: err instanceof Error ? err.message : "Could not commit shipping documents.",
        variant: "destructive",
      });
    } finally {
      setCommitting(false);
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
  const readyCount = stagedItems.filter((it) => it.status === "ready").length;
  const processingCount = stagedItems.filter(
    (it) => it.status === "uploading" || it.status === "analyzing",
  ).length;

  return (
    <div
      className={cn(
        "rounded-lg border border-border/70 bg-muted/20",
        compact ? "p-2.5 space-y-2" : "p-4 space-y-3",
      )}
      data-testid={`shipment-document-packet-${mode}`}
    >
      <ShipmentPacketHeader
        mode={mode}
        uploadedCount={uploadedCount}
        totalSlots={visibleDefinitions.length}
        onOpenIngest={() => openIngestDialog()}
      />

      {isLoading ? (
        <div className="text-xs text-muted-foreground py-2 flex items-center gap-1.5">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Loading shipment documents...
        </div>
      ) : mode === "supplier" ? (
        <SupplierShipmentDocsList
          documents={documents}
          definitions={definitions}
          onPreview={(doc) => setPreviewDoc(doc)}
          onDelete={(id) => void handleDelete(id)}
        />
      ) : (
        <ShipmentDocChecklistGrid
          visibleDefinitions={visibleDefinitions}
          docsByType={docsByType}
          highlightDenStage={highlightDenStage}
          onOpenIngest={openIngestDialog}
          onPreview={(doc) => setPreviewDoc(doc)}
          onDelete={(id) => void handleDelete(id)}
        />
      )}

      <ShipmentDocPreviewDialog
        doc={previewDoc}
        def={definitions.find((d) => d.docType === previewDoc?.docType)}
        onClose={() => setPreviewDoc(null)}
      />

      {shouldShowLandedCostCard(mode, landedCost) && (
        <LandedCostReconciliationCard
          landedCost={landedCost}
          effectiveOrderId={effectiveOrderId}
          applyingCost={applyingCost}
          onApply={() => void handleApplyLandedCost()}
        />
      )}

      <ShipmentIngestDialog
        open={ingestOpen}
        onOpenChange={setIngestOpen}
        fileInputRef={fileInputRef}
        stagedItems={stagedItems}
        definitions={definitions}
        readyCount={readyCount}
        processingCount={processingCount}
        committing={committing}
        onFilesSelected={handleFilesSelected}
        onRemoveStaged={removeStaged}
        onUpdateStaged={updateStaged}
        onCommitAll={() => void handleCommitAll()}
      />
    </div>
  );
}
