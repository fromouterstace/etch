import { useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Info,
  Loader2,
  Package,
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
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useOperator } from "@/lib/operator";
import { useInvalidateAll } from "@/lib/invalidate";
import { errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";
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

function openPackingListAuthLogin(auth: ReturnType<typeof useAuth>) {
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
}

interface PackingListQcApprovals {
  identityConfirmed: boolean;
  bundlesSlabsConfirmed: boolean;
  photosReviewed: boolean;
}

const INITIAL_QC_APPROVALS: PackingListQcApprovals = {
  identityConfirmed: false,
  bundlesSlabsConfirmed: false,
  photosReviewed: false,
};

function allQcApproved(
  qc: PackingListQcApprovals,
  analysis: PackingListIngestResult | null,
  resolvedPrompts: Record<string, boolean>,
): boolean {
  if (!qc.identityConfirmed || !qc.bundlesSlabsConfirmed || !qc.photosReviewed) return false;
  return (analysis?.integrityPrompts ?? []).every((p) => Boolean(resolvedPrompts[p.id]));
}

interface GroupedBundleSlabs {
  bundleId: number;
  bundleQbrId: string;
  supplierBundleCode: string;
  supplierBlockCode: string | null;
  slabs: PackingListIngestResult["slabItems"];
  totalSqFt: number;
  totalSqM: number;
}

function groupSlabsByBundle(items: PackingListIngestResult["slabItems"]): GroupedBundleSlabs[] {
  const byBundle = new Map<number, GroupedBundleSlabs>();
  for (const item of items) {
    const existing = byBundle.get(item.bundleId);
    if (existing) {
      existing.slabs.push(item);
      existing.totalSqFt += item.slabSqft ?? 0;
      existing.totalSqM += item.slabSqm ?? 0;
    } else {
      byBundle.set(item.bundleId, {
        bundleId: item.bundleId,
        bundleQbrId: item.bundleQbrId,
        supplierBundleCode: item.supplierBundleCode,
        supplierBlockCode: item.supplierBlockCode ?? null,
        slabs: [item],
        totalSqFt: item.slabSqft ?? 0,
        totalSqM: item.slabSqm ?? 0,
      });
    }
  }
  return Array.from(byBundle.values());
}

function QcApprovalCheckbox({
  id,
  checked,
  label,
  onChange,
}: {
  id: string;
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      htmlFor={id}
      className="flex items-start gap-2.5 rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-xs leading-relaxed text-foreground cursor-pointer hover:bg-muted/50"
    >
      <Checkbox
        id={id}
        data-testid={id}
        checked={checked}
        onCheckedChange={(val) => onChange(val === true)}
        className="mt-0.5"
      />
      <span>{label}</span>
    </label>
  );
}

function parseNullableNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

type EditableSlabPatch = Partial<
  Pick<
    PackingListIngestResult["slabItems"][number],
    | "supplierSlabNumber"
    | "supplierBundleCode"
    | "supplierBlockCode"
    | "slabWidth"
    | "slabHeight"
    | "slabCm"
    | "slabSqft"
    | "slabSqm"
    | "slabNetKg"
    | "slabGrossKg"
  >
>;

function BundleWithNestedSlabsCard({
  group,
  onUpdateBundle,
  onUpdateSlab,
}: {
  group: GroupedBundleSlabs;
  onUpdateBundle: (bundleId: number, patch: { supplierBundleCode?: string; supplierBlockCode?: string | null }) => void;
  onUpdateSlab: (slabId: number, patch: EditableSlabPatch) => void;
}) {
  const cellInputCls =
    "h-7 rounded border border-input bg-background px-1.5 text-[11px] font-mono focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary";
  return (
    <div className="rounded-xl border border-border bg-background overflow-hidden">
      <div className="bg-muted/30 px-3.5 py-2.5 border-b border-border/60 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-foreground px-2 py-0.5 font-mono text-[11px] font-semibold text-background">
              {group.bundleQbrId}
            </span>
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-medium text-emerald-800">
              Matched bundle_id {group.bundleId}
            </span>
          </div>
          <div className="text-right font-mono text-[11px]">
            <span className="font-semibold text-foreground">
              {group.slabs.length} {group.slabs.length === 1 ? "slab" : "slabs"}
            </span>
            <span className="text-muted-foreground">
              {" "}· {group.totalSqFt.toFixed(2)} ft² · {group.totalSqM.toFixed(3)} m²
            </span>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Supplier Crate / Bundle Code</div>
            <Input
              value={group.supplierBundleCode}
              onChange={(e) => onUpdateBundle(group.bundleId, { supplierBundleCode: e.target.value })}
              className="h-8 font-mono text-xs bg-background"
              placeholder="Crate code"
            />
          </div>
          <div className="space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Block Code</div>
            <Input
              value={group.supplierBlockCode ?? ""}
              onChange={(e) => onUpdateBundle(group.bundleId, { supplierBlockCode: e.target.value.trim() || null })}
              className="h-8 font-mono text-xs bg-background"
              placeholder="Optional block code"
            />
          </div>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-[11px]">
          <thead className="bg-muted/20 text-left text-[10px] uppercase tracking-wide text-muted-foreground border-b border-border/50">
            <tr>
              <th className="px-2 py-1.5">Assigned Slab ID</th>
              <th className="px-2 py-1.5">Slab #</th>
              <th className="px-2 py-1.5">W (in)</th>
              <th className="px-2 py-1.5">H (in)</th>
              <th className="px-2 py-1.5">CM</th>
              <th className="px-2 py-1.5">SqFt</th>
              <th className="px-2 py-1.5">SqMt</th>
              <th className="px-2 py-1.5">Net Kg</th>
              <th className="px-2 py-1.5">Gross Kg</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40 font-mono">
            {group.slabs.map((item) => (
              <tr key={`${item.rowNumber}-${item.slabId}`} className="hover:bg-muted/20">
                <td className="px-2 py-1.5 font-medium text-foreground whitespace-nowrap">{item.slabQbrId}</td>
                <td className="px-1.5 py-1">
                  <input
                    type="text"
                    aria-label={`Supplier slab number for ${item.slabQbrId}`}
                    value={item.supplierSlabNumber ?? ""}
                    onChange={(e) => onUpdateSlab(item.slabId, { supplierSlabNumber: e.target.value.trim() || null })}
                    className={cn(cellInputCls, "w-20")}
                    placeholder="—"
                  />
                </td>
                <td className="px-1.5 py-1">
                  <input
                    type="number"
                    step="0.01"
                    aria-label={`Width for ${item.slabQbrId}`}
                    value={item.slabWidth ?? ""}
                    onChange={(e) => onUpdateSlab(item.slabId, { slabWidth: parseNullableNumber(e.target.value) })}
                    className={cn(cellInputCls, "w-16 text-right")}
                    placeholder="—"
                  />
                </td>
                <td className="px-1.5 py-1">
                  <input
                    type="number"
                    step="0.01"
                    aria-label={`Height for ${item.slabQbrId}`}
                    value={item.slabHeight ?? ""}
                    onChange={(e) => onUpdateSlab(item.slabId, { slabHeight: parseNullableNumber(e.target.value) })}
                    className={cn(cellInputCls, "w-16 text-right")}
                    placeholder="—"
                  />
                </td>
                <td className="px-1.5 py-1">
                  <input
                    type="number"
                    step="0.1"
                    aria-label={`Thickness cm for ${item.slabQbrId}`}
                    value={item.slabCm ?? ""}
                    onChange={(e) => onUpdateSlab(item.slabId, { slabCm: parseNullableNumber(e.target.value) })}
                    className={cn(cellInputCls, "w-14 text-right")}
                    placeholder="—"
                  />
                </td>
                <td className="px-1.5 py-1">
                  <input
                    type="number"
                    step="0.01"
                    aria-label={`SqFt for ${item.slabQbrId}`}
                    value={item.slabSqft ?? ""}
                    onChange={(e) => onUpdateSlab(item.slabId, { slabSqft: parseNullableNumber(e.target.value) })}
                    className={cn(cellInputCls, "w-16 text-right")}
                    placeholder="—"
                  />
                </td>
                <td className="px-1.5 py-1">
                  <input
                    type="number"
                    step="0.0001"
                    aria-label={`SqMt for ${item.slabQbrId}`}
                    value={item.slabSqm ?? ""}
                    onChange={(e) => onUpdateSlab(item.slabId, { slabSqm: parseNullableNumber(e.target.value) })}
                    className={cn(cellInputCls, "w-16 text-right")}
                    placeholder="—"
                  />
                </td>
                <td className="px-1.5 py-1">
                  <input
                    type="number"
                    step="0.01"
                    aria-label={`Net Kg for ${item.slabQbrId}`}
                    value={item.slabNetKg ?? ""}
                    onChange={(e) => onUpdateSlab(item.slabId, { slabNetKg: parseNullableNumber(e.target.value) })}
                    className={cn(cellInputCls, "w-16 text-right")}
                    placeholder="—"
                  />
                </td>
                <td className="px-1.5 py-1">
                  <input
                    type="number"
                    step="0.01"
                    aria-label={`Gross Kg for ${item.slabQbrId}`}
                    value={item.slabGrossKg ?? ""}
                    onChange={(e) => onUpdateSlab(item.slabId, { slabGrossKg: parseNullableNumber(e.target.value) })}
                    className={cn(cellInputCls, "w-16 text-right")}
                    placeholder="—"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PackingListIntegrityPromptsGate({
  prompts,
  resolvedPrompts,
  onTogglePrompt,
}: {
  prompts: NonNullable<PackingListIngestResult["integrityPrompts"]>;
  resolvedPrompts: Record<string, boolean>;
  onTogglePrompt: (id: string, checked: boolean) => void;
}) {
  if (prompts.length === 0) return null;
  return (
    <div className="rounded-lg border border-border bg-card p-3.5 space-y-3">
      <div className="flex items-center gap-2 text-xs font-semibold">
        <ShieldCheck className="h-4 w-4 text-amber-600" />
        4. Claude Data Integrity Prompts ({prompts.length})
      </div>
      <div className="space-y-2.5">
        {prompts.map((p) => {
          const checked = Boolean(resolvedPrompts[p.id]);
          const cardClass = checked
            ? "bg-emerald-50/50 border-emerald-200"
            : p.severity === "critical"
              ? "bg-rose-50/60 border-rose-200"
              : p.severity === "warning"
                ? "bg-amber-50/60 border-amber-200"
                : "bg-secondary/40 border-border";
          return (
            <div key={p.id} className={cn("rounded-lg border p-3 text-xs space-y-1.5 transition-colors", cardClass)}>
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 font-semibold text-foreground">
                    {p.severity === "info" ? (
                      <Info className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    ) : (
                      <AlertTriangle className={cn("w-3.5 h-3.5 shrink-0", p.severity === "critical" ? "text-rose-600" : "text-amber-600")} />
                    )}
                    <span>{p.question}</span>
                  </div>
                  <p className="text-muted-foreground pl-5">{p.recommendation}</p>
                </div>
                <label className="flex items-center gap-1.5 shrink-0 cursor-pointer font-medium">
                  <Checkbox
                    data-testid={`check-packing-list-prompt-${p.id}`}
                    checked={checked}
                    onCheckedChange={(v) => onTogglePrompt(p.id, Boolean(v))}
                  />
                  <span>Verified</span>
                </label>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PackingListReviewStep({
  analysis,
  effectiveInvoiceId,
  photoTargets,
  qcApprovals,
  resolvedPrompts,
  onUpdatePackingListNumber,
  onUpdateBundle,
  onUpdateSlab,
  onQcChange,
  onTogglePrompt,
  onAllAssignedChange,
}: {
  analysis: PackingListIngestResult;
  effectiveInvoiceId: number | null;
  photoTargets: BundlePhotoTarget[];
  qcApprovals: PackingListQcApprovals;
  resolvedPrompts: Record<string, boolean>;
  onUpdatePackingListNumber: (val: string | null) => void;
  onUpdateBundle: (bundleId: number, patch: { supplierBundleCode?: string; supplierBlockCode?: string | null }) => void;
  onUpdateSlab: (slabId: number, patch: EditableSlabPatch) => void;
  onQcChange: (patch: Partial<PackingListQcApprovals>) => void;
  onTogglePrompt: (id: string, checked: boolean) => void;
  onAllAssignedChange: (ok: boolean) => void;
}) {
  const matched = analysis.identityMatches && analysis.countsMatch;
  const bundleGroups = useMemo(() => groupSlabsByBundle(analysis.slabItems), [analysis.slabItems]);

  return (
    <div className="max-h-[65vh] space-y-4 overflow-y-auto pr-1">
      <div className={`rounded-lg border p-3 ${matched ? "border-blue-200 bg-blue-50/70 dark:border-blue-900 dark:bg-blue-950/30" : "border-amber-300 bg-amber-50/70 dark:border-amber-900 dark:bg-amber-950/30"}`}>
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-300">
          {matched ? <Sparkles className="h-3.5 w-3.5" /> : <XCircle className="h-4 w-4 text-amber-600" />}
          {matched ? "Claude Analysis Summary" : "Packing list cannot be committed yet"}
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-foreground">{analysis.summary}</p>
      </div>

      {analysis.mismatches.length > 0 && (
        <ul className="list-disc space-y-1 rounded-lg border border-amber-200 bg-amber-50/60 p-4 pl-8 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
          {analysis.mismatches.map((mismatch, index) => <li key={index}>{mismatch}</li>)}
        </ul>
      )}

      <div className="rounded-lg border border-border bg-card p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <ShieldCheck className="h-4 w-4 text-primary" />
            1. Packing List Identity &amp; Count Verification
          </div>
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${matched ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
            {matched ? "Matched to Invoice" : "Mismatch Detected"}
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Vendor Invoice #</div>
            <Input value={analysis.invoiceNumber} readOnly className="h-8 font-mono text-xs bg-muted/40" />
          </div>
          <div className="space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Container Number</div>
            <Input value={analysis.containerNumber} readOnly className="h-8 font-mono text-xs bg-muted/40" />
          </div>
          <div className="space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Packing List #</div>
            <Input
              value={analysis.packingListNumber ?? ""}
              onChange={(e) => onUpdatePackingListNumber(e.target.value.trim() || null)}
              className="h-8 font-mono text-xs bg-background"
              placeholder="Optional ref #"
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-md border border-border/70 bg-background p-2.5">
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Invoice Expects</div>
            <div className="mt-0.5 font-mono font-semibold">
              {analysis.expectedTotals.bundleCount} crates · {analysis.expectedTotals.slabCount} slabs
            </div>
          </div>
          <div className="rounded-md border border-border/70 bg-background p-2.5">
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Packing List Reads</div>
            <div className="mt-0.5 font-mono font-semibold">
              {analysis.reportedTotals.bundleCount} crates · {analysis.reportedTotals.slabCount} slabs
            </div>
          </div>
        </div>
        <QcApprovalCheckbox
          id="qc-packing-list-identity"
          checked={qcApprovals.identityConfirmed}
          label="I confirm the vendor invoice number, container ID, and total crate and slab counts match the physical packing list."
          onChange={(identityConfirmed) => onQcChange({ identityConfirmed })}
        />
      </div>

      <div className="rounded-lg border border-border bg-card p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <Package className="h-4 w-4 text-primary" />
            2. Bundles &amp; Nested Slabs ({bundleGroups.length} bundles · {analysis.slabItems.length} slabs)
          </div>
        </div>
        <div className="space-y-3">
          {bundleGroups.map((group) => (
            <BundleWithNestedSlabsCard
              key={group.bundleId}
              group={group}
              onUpdateBundle={onUpdateBundle}
              onUpdateSlab={onUpdateSlab}
            />
          ))}
        </div>
        <QcApprovalCheckbox
          id="qc-packing-list-bundles-slabs"
          checked={qcApprovals.bundlesSlabsConfirmed}
          label={`I verified all ${bundleGroups.length} bundles, their supplier crate/block codes, and all ${analysis.slabItems.length} nested slab IDs and dimensions.`}
          onChange={(bundlesSlabsConfirmed) => onQcChange({ bundlesSlabsConfirmed })}
        />
      </div>

      <div className="rounded-lg border border-border bg-card p-3.5 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <CheckCircle2 className="h-4 w-4 text-primary" />
          3. Bundle Photos &amp; Visual Quality Control
        </div>
        <BundlePhotoAssignment
          invoiceId={effectiveInvoiceId ?? 0}
          requiredBundles={photoTargets}
          onAllAssignedChange={onAllAssignedChange}
        />
        <QcApprovalCheckbox
          id="qc-packing-list-photos"
          checked={qcApprovals.photosReviewed}
          label="I reviewed the assigned bundle photos (and approve advancing any remaining unphotographed bundles to warehouse slotting)."
          onChange={(photosReviewed) => onQcChange({ photosReviewed })}
        />
      </div>

      <PackingListIntegrityPromptsGate
        prompts={analysis.integrityPrompts ?? []}
        resolvedPrompts={resolvedPrompts}
        onTogglePrompt={onTogglePrompt}
      />
    </div>
  );
}

function formatSupplierPackingListId(
  containerNumber: string | null | undefined,
  orderCode: string | null | undefined,
): string | null {
  if (!containerNumber || !orderCode) return null;
  const normalizedContainer = containerNumber.replace(/[\s-]/g, "").toUpperCase();
  const match = orderCode.trim().match(/^(\d+)\.\d+\.([A-Z0-9]+)$/i);
  if (!match) return `${normalizedContainer}_${orderCode.trim()}`;
  return `${normalizedContainer}_${match[1]}.8.${match[2].toUpperCase()}`;
}

function PackingListDoneStep({
  supplierPackingListId,
  analysis,
  savedPackingList,
}: {
  supplierPackingListId: string | null;
  analysis: PackingListIngestResult | null;
  savedPackingList: PackingListCommitResult;
}) {
  const invoiceNumber = analysis?.invoiceNumber;
  const packingListNumber = analysis?.packingListNumber;
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-900 dark:bg-emerald-950/30">
        {supplierPackingListId ? (
          <>
            <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">
              supplier_packing_list_id
            </div>
            <div className="mt-0.5 font-mono text-base font-bold text-foreground" data-testid="text-committed-packing-list-id">
              {supplierPackingListId}
            </div>
            <div className="mt-0.5 font-mono text-xs text-muted-foreground">
              Invoice {invoiceNumber ?? "—"}
              {packingListNumber ? ` · Vendor PL # ${packingListNumber}` : ""}
            </div>
          </>
        ) : (
          <div className="font-semibold">{invoiceNumber ?? "Linked invoice"}</div>
        )}
        <div className="mt-1.5 text-sm text-muted-foreground">
          {savedPackingList.mappedBundleCount} bundles · {savedPackingList.mappedSlabCount} slabs assigned
          {savedPackingList.movedToDen ? ` · Unpacked to Den ${savedPackingList.movedToDen}` : ""}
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
        Open {supplierPackingListId ? `${supplierPackingListId} (${savedPackingList.documentFileName})` : savedPackingList.documentFileName}
      </a>
      <p className="text-sm text-muted-foreground">
        {savedPackingList.movedToDen
          ? `The unpacked bundles and nested slabs now report in Den ${savedPackingList.movedToDen}, and the document is stored on the supplier detail page.`
          : "The saved document now appears beside its invoice on the supplier detail page with every bundle_id and slab_id assigned."}
      </p>
    </div>
  );
}

function MappedInvoicesPhotoSelector({
  performanceError,
  mappedInvoices,
  activeMappedPhotoInvoiceId,
  onMappedPhotoInvoiceChange,
}: {
  performanceError: boolean;
  mappedInvoices: Array<{ id: number; vendorInvoiceNumber: string; containerNumber: string; orderCode?: string | null }>;
  activeMappedPhotoInvoiceId: number | null;
  onMappedPhotoInvoiceChange: (id: number | null) => void;
}) {
  return (
    <div className="space-y-3 rounded-lg border bg-muted/40 p-3 text-sm">
      <p className="text-muted-foreground">
        {performanceError
          ? "Could not load this supplier's invoices."
          : "All saved invoices for this supplier already have a mapped packing list."}
      </p>
      {mappedInvoices.length > 0 && (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="mapped-invoice-photos" className="text-xs">Manage bundle photos for a mapped invoice</Label>
            <select
              id="mapped-invoice-photos"
              data-testid="select-mapped-invoice-photos"
              className="h-9 w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm"
              value={activeMappedPhotoInvoiceId ?? ""}
              onChange={(event) => onMappedPhotoInvoiceChange(event.target.value ? Number(event.target.value) : null)}
            >
              {mappedInvoices.map((invoice) => (
                <option key={invoice.id} value={invoice.id}>
                  {invoice.vendorInvoiceNumber} · {invoice.containerNumber}
                  {invoice.orderCode ? ` · ${invoice.orderCode}` : ""}
                </option>
              ))}
            </select>
          </div>
          {activeMappedPhotoInvoiceId && <BundlePhotoAssignment invoiceId={activeMappedPhotoInvoiceId} />}
        </div>
      )}
    </div>
  );
}

function derivePackingListInvoices(input: {
  rawInvoices: Array<{
    id: number;
    vendorInvoiceNumber: string;
    containerNumber: string;
    orderCode?: string | null;
    packingList?: { mappedSlabCount: number } | null;
  }>;
  lockedInvoice: LockedPackingListInvoice | null;
  supplierInvoiceId: number | null;
  mappedPhotoInvoiceId: number | null;
}) {
  const all = input.rawInvoices.filter((invoice) => invoice.id > 0);
  const availableInvoices = all.filter((inv) => !inv.packingList || inv.packingList.mappedSlabCount === 0);
  const mappedInvoices = all.filter((inv) => Boolean(inv.packingList && inv.packingList.mappedSlabCount > 0));
  const activeMappedPhotoInvoiceId =
    input.mappedPhotoInvoiceId && mappedInvoices.some((inv) => inv.id === input.mappedPhotoInvoiceId)
      ? input.mappedPhotoInvoiceId
      : (mappedInvoices[0]?.id ?? null);
  const effectiveInvoiceId = input.lockedInvoice ? input.lockedInvoice.supplierInvoiceId : input.supplierInvoiceId;
  const selectedInvoice = input.lockedInvoice
    ? {
        id: input.lockedInvoice.supplierInvoiceId,
        vendorInvoiceNumber: input.lockedInvoice.vendorInvoiceNumber,
        containerNumber: input.lockedInvoice.containerNumber,
        orderCode: input.lockedInvoice.orderCode,
      }
    : all.find((inv) => inv.id === input.supplierInvoiceId);
  return { availableInvoices, mappedInvoices, activeMappedPhotoInvoiceId, effectiveInvoiceId, selectedInvoice };
}

function PackingListUploadStep({
  advanceToDen102,
  lockedInvoice,
  existingSuppliers,
  supplierCode,
  selectedSupplier,
  supplierInvoiceId,
  performanceLoading,
  performanceError,
  availableInvoices,
  mappedInvoices,
  activeMappedPhotoInvoiceId,
  selectedInvoice,
  effectiveInvoiceId,
  fileInputRef,
  selectedFile,
  isAuthenticated,
  onSupplierChange,
  onInvoiceChange,
  onMappedPhotoInvoiceChange,
  onFileChange,
}: {
  advanceToDen102: boolean;
  lockedInvoice: LockedPackingListInvoice | null;
  existingSuppliers: Supplier[];
  supplierCode: string;
  selectedSupplier: Supplier | undefined;
  supplierInvoiceId: number | null;
  performanceLoading: boolean;
  performanceError: boolean;
  availableInvoices: Array<{ id: number; vendorInvoiceNumber: string; containerNumber: string; orderCode?: string | null }>;
  mappedInvoices: Array<{ id: number; vendorInvoiceNumber: string; containerNumber: string; orderCode?: string | null }>;
  activeMappedPhotoInvoiceId: number | null;
  selectedInvoice: { id: number; vendorInvoiceNumber: string; containerNumber: string; orderCode?: string | null } | undefined;
  effectiveInvoiceId: number | null;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  selectedFile: File | null;
  isAuthenticated: boolean;
  onSupplierChange: (code: string) => void;
  onInvoiceChange: (id: number | null) => void;
  onMappedPhotoInvoiceChange: (id: number | null) => void;
  onFileChange: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <div className="space-y-4">
      {lockedInvoice ? (
        <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-3 text-sm dark:border-blue-900 dark:bg-blue-950/30">
          <div className="font-mono font-semibold">{lockedInvoice.orderCode}</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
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
                onChange={(event) => onSupplierChange(event.target.value)}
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
                disabled={!selectedSupplier || performanceLoading}
                onChange={(event) => onInvoiceChange(event.target.value ? Number(event.target.value) : null)}
              >
                <option value="">{performanceLoading ? "Loading invoices…" : "Choose an invoice"}</option>
                {availableInvoices.map((invoice) => (
                  <option key={invoice.id} value={invoice.id}>
                    {invoice.vendorInvoiceNumber} · {invoice.containerNumber}
                    {invoice.orderCode ? ` · ${invoice.orderCode}` : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {selectedSupplier && !performanceLoading && availableInvoices.length === 0 && (
            <MappedInvoicesPhotoSelector
              performanceError={performanceError}
              mappedInvoices={mappedInvoices}
              activeMappedPhotoInvoiceId={activeMappedPhotoInvoiceId}
              onMappedPhotoInvoiceChange={onMappedPhotoInvoiceChange}
            />
          )}

          {selectedInvoice && (
            <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-3 text-sm dark:border-blue-900 dark:bg-blue-950/30">
              <div className="font-semibold">{selectedInvoice.vendorInvoiceNumber} · {selectedInvoice.containerNumber}</div>
              <div className="mt-1 text-xs text-muted-foreground">
                The packing list will be stored against this invoice record and mapped to its saved bundles and slabs.
              </div>
            </div>
          )}
        </>
      )}

      <div className="space-y-2">
        <input
          ref={fileInputRef}
          id="packing-list-file"
          data-testid="input-packing-list-file"
          type="file"
          accept={ACCEPTED_FILES}
          onChange={onFileChange}
          className="sr-only"
        />
        <label
          htmlFor="packing-list-file"
          className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-border bg-muted/20 px-6 py-8 text-center cursor-pointer transition-colors hover:border-blue-400 hover:bg-blue-50/30"
        >
          <Upload className="h-6 w-6 text-muted-foreground mb-2" />
          {selectedFile ? (
            <>
              <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                <FileText className="h-4 w-4 text-blue-600" />
                {selectedFile.name}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB · Click to replace file
              </p>
            </>
          ) : (
            <>
              <div className="text-sm font-semibold text-foreground">Click to upload supplier packing list</div>
              <p className="mt-1 text-xs text-muted-foreground">Supports PDF, PNG, JPG, WEBP, CSV, or TXT (20 MB max)</p>
            </>
          )}
        </label>
        <p className="text-xs text-muted-foreground">
          {advanceToDen102
            ? "Upload the supplier packing list Claude will read. Existing bundle photos for this order are recalled below, and any missing photos can be added now or in Data Integrity Review before moving to Den 1.0.2."
            : "Upload the supplier packing list Claude will read. Existing bundle photos for this order are recalled below, and any missing photos can be added now or in Data Integrity Review before committing."}
        </p>
      </div>

      {!isAuthenticated && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          Sign in is required to save the document in private storage.
        </div>
      )}

      {effectiveInvoiceId && <BundlePhotoAssignment invoiceId={effectiveInvoiceId} />}
    </div>
  );
}

function PackingListDialogFooter({
  step,
  busy,
  ingestPending,
  effectiveInvoiceId,
  selectedFile,
  fileBase64,
  analysis,
  qcApproved,
  advanceToDen102,
  onAnalyze,
  onBackToUpload,
  onSave,
  onClose,
}: {
  step: Step;
  busy: boolean;
  ingestPending: boolean;
  effectiveInvoiceId: number | null;
  selectedFile: File | null;
  fileBase64: string;
  analysis: PackingListIngestResult | null;
  qcApproved: boolean;
  advanceToDen102: boolean;
  onAnalyze: () => void;
  onBackToUpload: () => void;
  onSave: () => void;
  onClose: () => void;
}) {
  const canSave = Boolean(analysis && analysis.identityMatches && analysis.countsMatch && qcApproved && !busy);
  return (
    <DialogFooter className="gap-2 sm:gap-2">
      {step === "done" ? (
        <Button onClick={onClose} className="rounded-lg">Done</Button>
      ) : (
        <Button variant="outline" onClick={onClose} disabled={busy} className="rounded-lg">Cancel</Button>
      )}
      {step === "upload" && (
        <Button data-testid="button-analyze-packing-list" onClick={onAnalyze} disabled={!effectiveInvoiceId || !selectedFile || !fileBase64 || busy} className="rounded-lg">
          {ingestPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          Analyze with Claude
        </Button>
      )}
      {step === "review" && (
        <>
          <Button variant="outline" onClick={onBackToUpload} disabled={busy} className="rounded-lg">
            <Upload className="h-4 w-4" />Replace file
          </Button>
          <Button data-testid="button-save-packing-list" onClick={onSave} disabled={!canSave} className="rounded-lg">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
            {advanceToDen102 ? "Assign IDs & Move to 1.0.2" : "Save & Assign IDs"}
          </Button>
        </>
      )}
    </DialogFooter>
  );
}

function buildPackingListSavedToast(
  saved: PackingListCommitResult,
  vendorInvoiceNumber: string | undefined,
) {
  if (saved.movedToDen) {
    return {
      title: `Packing list assigned & moved to ${saved.movedToDen}`,
      description: `${saved.mappedBundleCount} bundles and ${saved.mappedSlabCount} slabs assigned and moved to Den ${saved.movedToDen}.`,
    };
  }
  return {
    title: "Supplier packing list saved",
    description: `${saved.mappedBundleCount} bundles and ${saved.mappedSlabCount} slabs linked to ${vendorInvoiceNumber ?? "the invoice"}.`,
  };
}

function isPackingListReadyToSave(input: {
  analysis: PackingListIngestResult | null;
  selectedFile: File | null;
  effectiveInvoiceId: number | null;
  qcApproved: boolean;
}): boolean {
  const { analysis, selectedFile, effectiveInvoiceId, qcApproved } = input;
  return Boolean(analysis && selectedFile && effectiveInvoiceId && qcApproved && analysis.identityMatches && analysis.countsMatch);
}

function PackingListDialogHeader({ step }: { step: Step }) {
  const pillCls = (active: boolean) =>
    active
      ? "rounded-full bg-foreground px-3 py-1 text-xs font-medium text-background"
      : "px-2 py-1 text-xs text-muted-foreground";
  return (
    <DialogHeader className="space-y-2">
      <DialogTitle className="flex items-center gap-2 text-xl font-bold">
        {step === "done" ? <CheckCircle2 className="h-5 w-5 text-emerald-600" /> : <Sparkles className="h-5 w-5 text-blue-600" />}
        {step === "done" ? "Packing List Committed" : "Claude Supplier Packing List Ingest"}
      </DialogTitle>
      <p className="text-xs text-muted-foreground">
        Claude reads your supplier packing list, verifies crate and slab counts against the invoice, and assigns every slab to its saved bundle_id and slab_id.
      </p>
      <div className="flex flex-wrap items-center gap-1.5 pt-1">
        <span className={pillCls(step === "upload")}>1. Provide Packing List</span>
        <span className="text-xs text-muted-foreground">→</span>
        <span className={pillCls(step === "review")}>2. Data Integrity Review</span>
        <span className="text-xs text-muted-foreground">→</span>
        <span className={pillCls(step === "done")}>3. Committed to etch</span>
      </div>
    </DialogHeader>
  );
}

function patchAnalysisBundle(
  cur: PackingListIngestResult | null,
  bundleId: number,
  patch: { supplierBundleCode?: string; supplierBlockCode?: string | null },
): PackingListIngestResult | null {
  if (!cur) return cur;
  return {
    ...cur,
    slabItems: cur.slabItems.map((item) => (item.bundleId === bundleId ? { ...item, ...patch } : item)),
  };
}

function patchAnalysisSlab(
  cur: PackingListIngestResult | null,
  slabId: number,
  patch: EditableSlabPatch,
): PackingListIngestResult | null {
  if (!cur) return cur;
  return {
    ...cur,
    slabItems: cur.slabItems.map((item) => (item.slabId === slabId ? { ...item, ...patch } : item)),
  };
}

function patchPackingListNumber(
  cur: PackingListIngestResult | null,
  packingListNumber: string | null,
): PackingListIngestResult | null {
  return cur ? { ...cur, packingListNumber } : cur;
}

function resolveCommittedPackingListId(
  analysis: PackingListIngestResult | null,
  selectedInvoice: { containerNumber?: string | null; orderCode?: string | null } | undefined,
): string | null {
  return formatSupplierPackingListId(
    analysis?.containerNumber ?? selectedInvoice?.containerNumber,
    selectedInvoice?.orderCode,
  );
}

function isPackingListBusy(a: boolean, b: boolean, c: boolean): boolean {
  return a || b || c;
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
  const [, setBundlePhotosComplete] = useState(false);
  const [qcApprovals, setQcApprovals] = useState<PackingListQcApprovals>(INITIAL_QC_APPROVALS);
  const [resolvedPrompts, setResolvedPrompts] = useState<Record<string, boolean>>({});

  const selectedSupplier = existingSuppliers.find((supplier) => supplier.supplierCode === supplierCode);
  const performanceQuery = useGetSupplierPerformance(selectedSupplier?.name ?? "", {
    query: { enabled: !lockedInvoice && Boolean(selectedSupplier) },
  });
  const { availableInvoices, mappedInvoices, activeMappedPhotoInvoiceId, effectiveInvoiceId, selectedInvoice } =
    derivePackingListInvoices({
      rawInvoices: performanceQuery.data?.invoices ?? [],
      lockedInvoice,
      supplierInvoiceId,
      mappedPhotoInvoiceId,
    });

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
    setQcApprovals(INITIAL_QC_APPROVALS);
    setResolvedPrompts({});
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
      setQcApprovals(INITIAL_QC_APPROVALS);
      setResolvedPrompts({});
      setStep("review");
    } catch (caught) {
      setError(errMsg(caught));
    }
  };

  const qcApproved = allQcApproved(qcApprovals, analysis, resolvedPrompts);
  const canSavePackingList = isPackingListReadyToSave({
    analysis,
    selectedFile,
    effectiveInvoiceId,
    qcApproved,
  });

  const savePackingList = async () => {
    if (!canSavePackingList) return;
    if (!auth.isAuthenticated) {
      openPackingListAuthLogin(auth);
      return;
    }

    setError("");
    try {
      const file = selectedFile!;
      const invId = effectiveInvoiceId!;
      const contentType = inferMimeType(file);
      const upload = await uploadUrlMutation.mutateAsync({
        data: { name: file.name, size: file.size, contentType },
      });
      const uploadResponse = await fetch(upload.uploadURL, {
        method: "PUT",
        headers: { "Content-Type": contentType },
        body: file,
      });
      if (!uploadResponse.ok) {
        throw new Error("Could not upload the packing-list document to private storage.");
      }

      const saved = await commitMutation.mutateAsync({
        data: {
          supplierInvoiceId: invId,
          result: analysis!,
          document: { objectPath: upload.objectPath, fileName: file.name, contentType, size: file.size },
          performedBy: operatorCode || "OPS_KD_MGR",
          advanceToDen102,
        },
      });
      setSavedPackingList(saved);
      setStep("done");
      invalidate();
      onCommitted?.(saved);
      toast(buildPackingListSavedToast(saved, selectedInvoice?.vendorInvoiceNumber));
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

  const busy = isPackingListBusy(ingestMutation.isPending, commitMutation.isPending, uploadUrlMutation.isPending);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto rounded-xl">
        <PackingListDialogHeader step={step} />

        {step === "upload" && (
          <PackingListUploadStep
            advanceToDen102={advanceToDen102}
            lockedInvoice={lockedInvoice}
            existingSuppliers={existingSuppliers}
            supplierCode={supplierCode}
            selectedSupplier={selectedSupplier}
            supplierInvoiceId={supplierInvoiceId}
            performanceLoading={performanceQuery.isLoading}
            performanceError={performanceQuery.isError}
            availableInvoices={availableInvoices}
            mappedInvoices={mappedInvoices}
            activeMappedPhotoInvoiceId={activeMappedPhotoInvoiceId}
            selectedInvoice={selectedInvoice}
            effectiveInvoiceId={effectiveInvoiceId}
            fileInputRef={fileInputRef}
            selectedFile={selectedFile}
            isAuthenticated={auth.isAuthenticated}
            onSupplierChange={(value) => {
              setSupplierCode(value);
              setSupplierInvoiceId(null);
              setMappedPhotoInvoiceId(null);
              setAnalysis(null);
              setStep("upload");
            }}
            onInvoiceChange={(id) => {
              setSupplierInvoiceId(id);
              setAnalysis(null);
              setStep("upload");
            }}
            onMappedPhotoInvoiceChange={setMappedPhotoInvoiceId}
            onFileChange={handleFileChange}
          />
        )}

        {step === "review" && analysis && (
          <PackingListReviewStep
            analysis={analysis}
            effectiveInvoiceId={effectiveInvoiceId}
            photoTargets={photoTargets}
            qcApprovals={qcApprovals}
            resolvedPrompts={resolvedPrompts}
            onUpdatePackingListNumber={(packingListNumber) =>
              setAnalysis((cur) => patchPackingListNumber(cur, packingListNumber))
            }
            onUpdateBundle={(bundleId, patch) => setAnalysis((cur) => patchAnalysisBundle(cur, bundleId, patch))}
            onUpdateSlab={(slabId, patch) => setAnalysis((cur) => patchAnalysisSlab(cur, slabId, patch))}
            onQcChange={(patch) => setQcApprovals((cur) => ({ ...cur, ...patch }))}
            onTogglePrompt={(id, checked) => setResolvedPrompts((cur) => ({ ...cur, [id]: checked }))}
            onAllAssignedChange={setBundlePhotosComplete}
          />
        )}

        {step === "done" && savedPackingList && (
          <PackingListDoneStep
            supplierPackingListId={resolveCommittedPackingListId(analysis, selectedInvoice)}
            analysis={analysis}
            savedPackingList={savedPackingList}
          />
        )}

        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

        <PackingListDialogFooter
          step={step}
          busy={busy}
          ingestPending={ingestMutation.isPending}
          effectiveInvoiceId={effectiveInvoiceId}
          selectedFile={selectedFile}
          fileBase64={fileBase64}
          analysis={analysis}
          qcApproved={qcApproved}
          advanceToDen102={advanceToDen102}
          onAnalyze={analyze}
          onBackToUpload={() => setStep("upload")}
          onSave={savePackingList}
          onClose={() => handleOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
