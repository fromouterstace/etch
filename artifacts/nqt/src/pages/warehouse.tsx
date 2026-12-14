import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Grid3x3, LayoutDashboard, BarChart3, RotateCw, Filter, Package, Search, ArrowRight, FileText, FileUp, Sparkles, ChevronDown, ChevronRight, ExternalLink } from "lucide-react";
import { useGetDenMap, getGetDenMapQueryKey, useListBirthstones, useListSuppliers, useGetDashboardSummary, useListSlabs, getListSlabsQueryKey, useListBundles, useListMovementMemos, useListQuotes, useAdvanceContainerStage, useAdvancePhysicalContainerStage, useAdvanceBundleStage, useAdvanceSlabStage, type Bundle, type DenSlotSummary, type MovementMemo, type SalesQuote } from "@workspace/api-client-react";
import { PageHeader, Panel, Qbr, Den, Stage, Birth, ErrorState, TableSkeleton, Empty, th, td, rowCls } from "@/components/bits";
import { SupplierPackingListIngestDialog } from "@/components/supplier-packing-list-ingest-dialog";
import { TcfBundleConfirmDialog } from "@/components/tcf-bundle-confirm-dialog";
import { ShipmentDocumentPacket } from "@/components/shipment-document-packet";
import { OrderCostBasisCard } from "@/components/order-cost-basis-card";
import { BundlePhotoAssignment } from "@/components/bundle-photo-assignment";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { FACILITIES } from "@/lib/dens";
import { buildZone0Rollups, countPhysicalBayOccupancy, partitionHoldInSlabs } from "@/lib/warehouse-grid";
import { errMsg, usd } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import { useOperator } from "@/lib/operator";
import { useToast } from "@/hooks/use-toast";
import { useInvalidateAll } from "@/lib/invalidate";
import Dashboard from "@/pages/dashboard";

export default function Warehouse() {
  const [supplier, setSupplier] = useState("all");
  const { data: stones = [] } = useListBirthstones();
  const suppliers = useMemo(() => Array.from(new Set(stones.map((s) => s.supplierName))).sort(), [stones]);
  return (
    <div>
      <PageHeader title="Enhanced QBR Warehouse System" kicker="Quarter-Birthstone-Record system with calendar year container ordinals and unified warehouse assignment views">
        <Select value={supplier} onValueChange={setSupplier}>
          <SelectTrigger data-testid="select-supplier" className="w-[180px] bg-card rounded-lg"><div className="flex items-center gap-2"><Filter className="w-3.5 h-3.5" /><SelectValue /></div></SelectTrigger>
          <SelectContent><SelectItem value="all">All Suppliers</SelectItem>{suppliers.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
        </Select>
      </PageHeader>
      <Tabs defaultValue="grid">
        <TabsList className="w-full grid grid-cols-3 bg-secondary rounded-lg h-10 mb-5">
          <TabsTrigger value="overview" data-testid="tab-overview" className="rounded-md gap-1.5"><LayoutDashboard className="w-3.5 h-3.5" />Overview</TabsTrigger>
          <TabsTrigger value="grid" data-testid="tab-grid" className="rounded-md gap-1.5"><Grid3x3 className="w-3.5 h-3.5" />Interactive Grid</TabsTrigger>
          <TabsTrigger value="qbr" data-testid="tab-qbr" className="rounded-md gap-1.5"><BarChart3 className="w-3.5 h-3.5" />QBR Dashboard</TabsTrigger>
        </TabsList>
        <TabsContent value="overview"><Dashboard embedded /></TabsContent>
        <TabsContent value="grid"><GridView supplier={supplier} supplierCodes={new Set(stones.filter((s) => s.supplierName === supplier).map((s) => s.birthstoneCode))} /></TabsContent>
        <TabsContent value="qbr"><QbrDash /></TabsContent>
      </Tabs>
    </div>
  );
}

function pluralBadge(n: number, one: string, many: string): { n: number; unit: string } {
  return { n, unit: n === 1 ? one : many };
}

function computeWh1DenCellBadge(input: {
  suffix: string;
  isPrimaryOfType: boolean;
  lookupCode: string;
  den102Count: number;
  orderCount: number;
  slabs: Array<{ bundleId: number }>;
}): { n: number; unit: string } | null {
  if (input.suffix === "0.2" && (input.isPrimaryOfType || input.lookupCode === "1.0.2")) {
    return pluralBadge(input.den102Count, "bundle", "bundles");
  }
  const showBundles = ["0.4", "0.5", "0.6"].includes(input.suffix) || (input.orderCount === 0 && input.slabs.length > 0);
  if (showBundles) return pluralBadge(new Set(input.slabs.map((s) => s.bundleId)).size, "bundle", "bundles");
  return null;
}

function computeDenCellBadge(input: {
  whId: number;
  suffix: string;
  isPrimaryOfType: boolean;
  lookupCode: string;
  den102Count: number;
  slot: { orderCount?: number; slabCount?: number; slabs: Array<{ bundleId: number; activeQuoteCode?: string | null; denCode: string }> } | undefined;
}): { n: number; unit: string } {
  const slabs = input.slot?.slabs ?? [];
  const orderCount = input.slot?.orderCount ?? 0;
  if (input.whId === 1) {
    const wh1Badge = computeWh1DenCellBadge({
      suffix: input.suffix,
      isPrimaryOfType: input.isPrimaryOfType,
      lookupCode: input.lookupCode,
      den102Count: input.den102Count,
      orderCount,
      slabs,
    });
    if (wh1Badge) return wh1Badge;
  }
  if (input.whId === 2 && ["0.4", "0.5", "0.6"].includes(input.suffix)) {
    const keys = new Set(slabs.map((s) => s.activeQuoteCode ?? s.denCode)).size;
    return input.suffix === "0.4" ? pluralBadge(keys, "quote", "quotes") : pluralBadge(keys, "invoice", "invoices");
  }
  if (orderCount > 0) return pluralBadge(orderCount, "order", "orders");
  return pluralBadge(input.slot?.slabCount ?? 0, "slab", "slabs");
}

function isSalesInvoiceOrderGroup(quote: { invoiceCode?: string | null } | undefined, denCode: string | undefined): boolean {
  if (denCode === "2.0.4" || denCode?.startsWith("2.0.4.")) return false;
  if (quote?.invoiceCode) return true;
  if (!denCode) return false;
  return denCode === "2.0.5" || denCode.startsWith("2.0.5.") || denCode === "2.0.6" || denCode.startsWith("2.12.");
}

function getWarehouseOrderActionLabel(stage: number, nextDen: string | null): string {
  if (stage === 5) return "Approve invoice & unpack to 1.0.1";
  if (stage === 6) return "Advance mapped bundles to 1.0.2";
  return `Advance entire order to ${nextDen}`;
}

function getWarehouseOrderHelperText(order: { id: number; stage: number; packingListMapped?: boolean; materials: unknown[] }): string {
  if (order.stage === 5) {
    const count = order.materials.length;
    return `Approval moves the supplier order and ${count} ${count === 1 ? "material order" : "material orders"} to Den 1.0.1; each material's bundles and slabs stay nested.`;
  }
  if (order.stage === 6 && order.id > 0 && !order.packingListMapped) {
    return "Ingest the supplier packing list with Claude to assign bundle_id and slab_id to each item, then report the unpacked bundles and nested slabs in Den 1.0.2.";
  }
  if (order.stage === 6) {
    return "Packing-list bundle_id and slab_id assignments are saved. Advance to report the unpacked bundles and nested slabs in Den 1.0.2.";
  }
  const steps = Math.max(0, 5 - order.stage);
  return `Moves the parent order, all ${order.materials.length} material orders, and their nested crates and slabs one stage. ${steps} ${steps === 1 ? "step" : "steps"} to 1.0.0.`;
}

function OrderInvoiceStatusLink({
  order,
}: {
  order: { id: number; stage: number; invoiceDocumentUrl?: string | null };
}) {
  if (order.invoiceDocumentUrl) {
    return (
      <a
        href={order.invoiceDocumentUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-1 inline-flex items-center gap-1 text-xs text-primary underline-offset-4 hover:underline"
        data-testid={`link-order-invoice-${order.id}`}
      >
        <FileText className="h-3.5 w-3.5" />
        Review supplier invoice
      </a>
    );
  }
  if (order.stage === 5) {
    return (
      <div className="mt-1 text-xs text-amber-700">
        No invoice document is attached; verify the supplier copy before approving.
      </div>
    );
  }
  return null;
}

function LocationContainerCell({
  code,
  subtitle,
  isExpanded,
  stats,
  onToggle,
}: {
  code: string;
  subtitle?: string;
  isExpanded: boolean;
  stats: { occupiedBays: number; totalBays: number };
  onToggle: () => void;
}) {
  return (
    <button
      data-testid={"den-cell-" + code}
      title={`${code} — Click to ${isExpanded ? "collapse" : "expand"} physical Dens`}
      onClick={onToggle}
      className={cn(
        "rounded-lg border px-2 py-2 text-center transition-all hover:-translate-y-0.5 hover:shadow-sm min-w-0",
        isExpanded
          ? "bg-primary/10 border-primary ring-1 ring-primary/30"
          : stats.occupiedBays > 0
            ? "bg-orange-50 border-orange-200"
            : "bg-secondary/60 border-border",
      )}
    >
      <div className="font-mono text-[12px] font-semibold text-foreground/90 truncate flex items-center justify-center gap-1">
        {code}
        {isExpanded ? <ChevronDown className="w-3 h-3 shrink-0" /> : <ChevronRight className="w-3 h-3 shrink-0" />}
      </div>
      {subtitle && <div className="text-[10px] text-muted-foreground truncate mt-0.5">{subtitle}</div>}
      <span
        className={cn(
          "inline-flex items-center gap-1 mt-1.5 text-[10.5px] font-medium px-2 py-0.5 rounded-full",
          stats.occupiedBays > 0 ? "bg-blue-500 text-white" : "bg-gray-200/80 text-foreground/70",
        )}
      >
        <Package className="w-3 h-3" />
        {stats.occupiedBays}/{stats.totalBays} bays
      </span>
    </button>
  );
}

function isSalesOrderDenCode(denCode: string | undefined): boolean {
  if (!denCode) return false;
  return (
    denCode === "2.0.4" ||
    denCode.startsWith("2.0.4.") ||
    denCode === "2.0.5" ||
    denCode.startsWith("2.0.5.") ||
    denCode === "2.0.6" ||
    denCode.startsWith("2.11.") ||
    denCode.startsWith("2.12.") ||
    denCode === "2.13" ||
    denCode.startsWith("3.")
  );
}

function isUnpackedSlabDenCode(
  denCode: string | undefined,
  wh2: { zoneCount: number; baysPerZone: number },
): boolean {
  if (!denCode) return false;
  if (denCode === "2.0.2") return true;
  const m = /^2\.(\d+)\.(\d+)$/.exec(denCode);
  if (!m) return false;
  const z = Number(m[1]);
  const b = Number(m[2]);
  return z >= 1 && z <= wh2.zoneCount && b >= 0 && b < wh2.baysPerZone;
}

function getPipelineSubtitleForDen(
  displayCode: string,
  facCode: string,
  whId: number,
  wh1Code: string,
  wh2Code: string,
): string | undefined {
  const suffix = displayCode.replace(/^[^.]+\./, "");
  if (whId === 0) {
    const otwMap: Record<string, string> = {
      "0.0": "Open; Ordered",
      "0.1": "Approved Orders",
      "0.2": "En Route Port",
      "0.3": "At Port",
      "0.4": "Customs",
      "0.5": "Released",
      "0.6": `En Route ${wh1Code}`,
    };
    return otwMap[suffix];
  }
  if (whId === 1) {
    const wh1Map: Record<string, string> = {
      "0.0": `${facCode}-IN`,
      "0.1": `${facCode}-DELTA`,
      "0.2": `${facCode}-HOLD-IN`,
      "0.3": "Location Available",
      "0.4": `${facCode}-HOLD-OUT`,
      "0.5": `${facCode}-OUT`,
      "0.6": `En Route ${wh2Code}`,
    };
    return wh1Map[suffix];
  }
  if (whId === 2) {
    const wh2Map: Record<string, string> = {
      "0.0": `${facCode}-IN`,
      "0.1": `${facCode}-DELTA`,
      "0.2": `${facCode}-HOLD-IN`,
      "0.3": "Location Available",
      "0.4": `${facCode}-HOLD-OUT`,
      "0.5": `${facCode}-OUT`,
      "0.6": "In Payment",
    };
    return wh2Map[suffix];
  }
  if (whId === 3) {
    return suffix === "0.0" ? "SOLD" : suffix === "0.1" ? "CLOSED" : undefined;
  }
  return undefined;
}

function WarehouseUnpackedSlabCard({
  s,
  selectedDenCode,
  selectedTarget,
  showroomOptions,
  wh2,
  memos,
  advancePending,
  onTargetChange,
  onMoveSlab,
}: {
  s: DenSlotSummary["slabs"][number];
  selectedDenCode: string | undefined;
  selectedTarget: string;
  showroomOptions: string[];
  wh2: { code: string; zoneCount: number; baysPerZone: number };
  memos: MovementMemo[];
  advancePending: boolean;
  onTargetChange: (val: string) => void;
  onMoveSlab: () => void;
}) {
  const isDraftLocked = selectedDenCode === "2.0.2" && s.activeQuoteId != null;
  const canMoveSlab = !isDraftLocked && s.movementStage >= 14 && s.movementStage <= 18;
  return (
    <div data-testid={`den-slab-card-${s.id}`} className="border border-border rounded-lg bg-card p-3 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div>
          <Qbr value={s.qbrSlabId} href={"/slabs/" + s.id} />
          <div className="text-xs text-muted-foreground mt-0.5">{s.speciesName} · {s.finishName}</div>
        </div>
        <div className="text-right text-xs font-mono">
          <div className="font-semibold">{usd(s.salesQuotePrice)}</div>
          <div className="text-muted-foreground">{s.sqFt.toFixed(4)} ft²</div>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        <Stage n={s.movementStage} label={s.stageLabel} />
        {s.activeQuoteCode && <span className="font-mono text-[10.5px] px-1.5 py-0.5 bg-amber-100 text-amber-900 rounded-sm">Draft {s.activeQuoteCode}</span>}
      </div>
      {isDraftLocked && (
        <div className="rounded bg-amber-50 border border-amber-200 px-2 py-1.5 text-[11px] text-amber-900">
          Held by an open Quote Builder draft — unavailable for showroom slotting until the draft is closed or finalized.
        </div>
      )}
      <BundleMovementMemosSection memos={memos} />
      {canMoveSlab && (
        <div className="grid grid-cols-[1fr_auto] gap-2 pt-1">
          <Select value={selectedTarget} onValueChange={onTargetChange}>
            <SelectTrigger aria-label={`Destination ${wh2.code} Den for ${s.qbrSlabId}`} data-testid={`select-slab-den-${s.id}`} className="h-8 rounded-sm bg-white text-xs min-w-0">
              <SelectValue placeholder={`Choose ${wh2.code} Den`} />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              {selectedDenCode !== "2.0.2" && (
                <SelectGroup>
                  <SelectLabel>{wh2.code} Hold-In</SelectLabel>
                  <SelectItem value="2.0.2">2.0.2 ({wh2.code} Hold-In)</SelectItem>
                </SelectGroup>
              )}
              <SelectGroup>
                <SelectLabel>{wh2.code} Storefront Dens (2.1.0 – 2.{wh2.zoneCount}.{wh2.baysPerZone - 1})</SelectLabel>
                {showroomOptions.map((denCode) => <SelectItem key={denCode} value={denCode}>{denCode}</SelectItem>)}
              </SelectGroup>
            </SelectContent>
          </Select>
          <Button data-testid={`button-move-slab-${s.id}`} size="sm" className="h-8 whitespace-nowrap" disabled={advancePending || !selectedTarget} onClick={onMoveSlab}>
            <ArrowRight className="h-3.5 w-3.5" />Move slab
          </Button>
        </div>
      )}
    </div>
  );
}

function WarehouseUnpackedSlabsList({
  slabs,
  selectedDenCode,
  slabTargets,
  wh2StorefrontDens,
  wh2,
  memosBySlabId,
  isPhysicalDenOccupied,
  advancePending,
  onTargetChange,
  onMoveSlab,
}: {
  slabs: DenSlotSummary["slabs"];
  selectedDenCode: string | undefined;
  slabTargets: Record<number, string>;
  wh2StorefrontDens: string[];
  wh2: { code: string; zoneCount: number; baysPerZone: number };
  memosBySlabId: Map<number, MovementMemo[]>;
  isPhysicalDenOccupied: (denCode: string) => boolean;
  advancePending: boolean;
  onTargetChange: (slabId: number, val: string) => void;
  onMoveSlab: (s: DenSlotSummary["slabs"][number], target: string) => void;
}) {
  const renderCard = (s: DenSlotSummary["slabs"][number]) => {
    const selectedTarget = slabTargets[s.id] ?? "";
    const showroomOptions = wh2StorefrontDens.filter((d) => d !== selectedDenCode && !isPhysicalDenOccupied(d));
    return (
      <WarehouseUnpackedSlabCard
        key={s.id}
        s={s}
        selectedDenCode={selectedDenCode}
        selectedTarget={selectedTarget}
        showroomOptions={showroomOptions}
        wh2={wh2}
        memos={memosBySlabId.get(s.id) ?? []}
        advancePending={advancePending}
        onTargetChange={(val) => onTargetChange(s.id, val)}
        onMoveSlab={() => { if (selectedTarget) onMoveSlab(s, selectedTarget); }}
      />
    );
  };
  if (selectedDenCode === "2.0.2") {
    const { draftLocked, awaitingBay } = partitionHoldInSlabs(slabs);
    return (
      <div className="space-y-4">
        {awaitingBay.length > 0 && (
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Priced &amp; Awaiting Showroom Bay ({awaitingBay.length})</div>
            {awaitingBay.map(renderCard)}
          </div>
        )}
        {draftLocked.length > 0 && (
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">Locked in Open Sales Draft ({draftLocked.length})</div>
            {draftLocked.map(renderCard)}
          </div>
        )}
      </div>
    );
  }
  return <>{slabs.map(renderCard)}</>;
}

function resolveSalesOrderGroupHeader(
  quote: SalesQuote | null | undefined,
  groupKey: string,
  selectedDenCode: string | undefined,
) {
  const isInvoice = isSalesInvoiceOrderGroup(quote ?? undefined, selectedDenCode);
  const primaryId = isInvoice ? (quote?.invoiceCode ?? quote?.quoteCode ?? groupKey) : (quote?.quoteCode ?? groupKey);
  const secondaryQuoteId = isInvoice && quote?.invoiceCode ? quote.quoteCode : null;
  return { isInvoice, primaryId, secondaryQuoteId };
}

function WarehouseSalesOrderGroupCard({
  groupKey,
  quote,
  orderSlabs,
  totalSqFt,
  selectedDenCode,
  slabTargets,
  wh2StorefrontDens,
  wh2,
  memosBySlabId,
  isPhysicalDenOccupied,
  advancePending,
  onTargetChange,
  onMoveSlab,
}: {
  groupKey: string;
  quote: SalesQuote | null | undefined;
  orderSlabs: DenSlotSummary["slabs"];
  totalSqFt: number;
  selectedDenCode: string | undefined;
  slabTargets: Record<number, string>;
  wh2StorefrontDens: string[];
  wh2: { code: string; zoneCount: number; baysPerZone: number };
  memosBySlabId: Map<number, MovementMemo[]>;
  isPhysicalDenOccupied: (denCode: string) => boolean;
  advancePending: boolean;
  onTargetChange: (slabId: number, val: string) => void;
  onMoveSlab: (s: DenSlotSummary["slabs"][number], target: string) => void;
}) {
  const { isInvoice, primaryId, secondaryQuoteId } = resolveSalesOrderGroupHeader(quote, groupKey, selectedDenCode);
  return (
    <div data-testid={`den-sales-order-card-${primaryId}`} className="rounded-lg border border-amber-200 bg-amber-50/50 p-3 space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[10px] font-mono uppercase tracking-wider text-amber-800 font-semibold">{isInvoice ? "Sales Invoice" : "Sales Quote"}</div>
          {quote ? (
            <Link href={`/quotes/${quote.id}`} className="font-mono text-sm font-bold text-primary hover:underline block truncate">{primaryId}</Link>
          ) : (
            <div className="font-mono text-sm font-bold truncate">{primaryId}</div>
          )}
          {secondaryQuoteId && <div className="font-mono text-[11px] text-muted-foreground">Quote {secondaryQuoteId}</div>}
          {quote && <div className="text-xs text-muted-foreground mt-0.5">{quote.clientName} · Rep {quote.employeeInitials}</div>}
        </div>
        <div className="text-right text-xs font-mono shrink-0">
          {quote && <div className="font-bold text-sm">{usd(quote.totalAmount)}</div>}
          <div className="text-muted-foreground">{orderSlabs.length} {orderSlabs.length === 1 ? "nested slab" : "nested slabs"}</div>
          <div className="text-muted-foreground">{totalSqFt.toFixed(4)} ft²</div>
        </div>
      </div>

      <div className="space-y-2 pl-2 border-l-2 border-amber-300">
        {orderSlabs.map((s) => {
          const canMoveSlab = s.movementStage >= 14 && s.movementStage <= 18;
          const selectedTarget = slabTargets[s.id] ?? "";
          const showroomOptions = wh2StorefrontDens.filter((d) => d !== selectedDenCode && !isPhysicalDenOccupied(d));
          return (
            <div key={s.id} data-testid={`den-nested-slab-${s.id}`} className="rounded-md bg-white border border-border p-2.5 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <Qbr value={s.qbrSlabId} href={"/slabs/" + s.id} />
                  <div className="text-xs text-muted-foreground mt-0.5">{s.speciesName} · {s.finishName}</div>
                </div>
                <div className="text-right text-xs font-mono">
                  <div className="font-semibold">{usd(s.salesQuotePrice)}</div>
                  <div className="text-muted-foreground">{s.sqFt.toFixed(4)} ft²</div>
                </div>
              </div>
              <BundleMovementMemosSection memos={memosBySlabId.get(s.id) ?? []} />
              {canMoveSlab && (
                <div className="grid grid-cols-[1fr_auto] gap-2">
                  <Select value={selectedTarget} onValueChange={(value) => onTargetChange(s.id, value)}>
                    <SelectTrigger aria-label={`Destination ${wh2.code} Den for ${s.qbrSlabId}`} data-testid={`select-slab-den-${s.id}`} className="h-8 rounded-sm bg-white text-xs min-w-0">
                      <SelectValue placeholder={`Choose ${wh2.code} Den`} />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      <SelectGroup>
                        <SelectLabel>{wh2.code} Hold-In</SelectLabel>
                        <SelectItem value="2.0.2">2.0.2 ({wh2.code} Hold-In)</SelectItem>
                      </SelectGroup>
                      <SelectGroup>
                        <SelectLabel>{wh2.code} Storefront Dens (2.1.0 – 2.{wh2.zoneCount}.{wh2.baysPerZone - 1})</SelectLabel>
                        {showroomOptions.map((denCode) => <SelectItem key={denCode} value={denCode}>{denCode}</SelectItem>)}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <Button data-testid={`button-move-slab-${s.id}`} size="sm" className="h-8 whitespace-nowrap" disabled={advancePending || !selectedTarget} onClick={() => { if (selectedTarget) onMoveSlab(s, selectedTarget); }}>
                    <ArrowRight className="h-3.5 w-3.5" />Move slab
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function formatDenDrawerSubtitle(input: {
  selected: DenSlotSummary | null;
  wh1Code: string;
  den102Count: number;
  isUnpackedSlabDen: boolean;
  bundleGroupCount: number;
}): string {
  const { selected, wh1Code, den102Count, isUnpackedSlabDen, bundleGroupCount } = input;
  if (!selected) return "";
  if (selected.denCode === "1.0.2") {
    return `${wh1Code}-HOLD-IN: Bundles & nested slabs awaiting ${wh1Code} Den assignment · physical · ${den102Count} ${den102Count === 1 ? "bundle" : "bundles"}`;
  }
  const kind = selected.isVirtual ? "virtual" : "physical";
  const slabCount = selected.slabCount ?? 0;
  const slabText = `${slabCount} ${slabCount === 1 ? "slab" : "slabs"}`;
  if (selected.orderCount) {
    return `${selected.label} · ${kind} · ${selected.orderCount} ${selected.orderCount === 1 ? "order" : "orders"}`;
  }
  if (!isUnpackedSlabDen && bundleGroupCount > 0) {
    return `${selected.label} · ${kind} · ${bundleGroupCount} ${bundleGroupCount === 1 ? "bundle" : "bundles"} · ${slabText}`;
  }
  return `${selected.label} · ${kind} · ${slabText}`;
}

function WarehouseExpandedBaysPanel({
  f,
  physicalZones,
  onlyOccupied,
  isBayOccupied,
  onToggleOccupiedOnly,
  onCollapse,
  renderCell,
}: {
  f: { id: number; siteKey: string; code: string; zoneCount: number; baysPerZone: number; isPrimaryOfType: boolean };
  physicalZones: Array<{ name: string; codes: string[] }>;
  onlyOccupied: boolean;
  isBayOccupied: (code: string) => boolean;
  onToggleOccupiedOnly: () => void;
  onCollapse: () => void;
  renderCell: (code: string) => React.ReactNode;
}) {
  const noOccupiedBays = onlyOccupied && physicalZones.every((z) => z.codes.every((c) => !isBayOccupied(c)));
  return (
    <div data-testid={`expanded-location-${f.siteKey}`} className="mt-4 pt-3 border-t border-border/80 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-medium text-foreground">
          {f.id === 1 ? `${f.code} Physical Storage Bays (Bundles)` : `${f.code} Physical Showroom Bays (Slabs)`} ({f.siteKey}.1.0 – {f.siteKey}.{f.zoneCount}.{f.baysPerZone - 1})
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" variant={onlyOccupied ? "default" : "outline"} className="h-7 text-xs" onClick={onToggleOccupiedOnly}>
            {onlyOccupied ? "Showing occupied only" : "Show occupied only"}
          </Button>
          <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={onCollapse}>Collapse bays</Button>
        </div>
      </div>
      {physicalZones.map((z) => {
        const visibleCodes = onlyOccupied ? z.codes.filter((c) => isBayOccupied(c)) : z.codes;
        if (onlyOccupied && visibleCodes.length === 0) return null;
        return (
          <div key={z.name}>
            <div className="text-xs text-muted-foreground mb-1.5">{z.name}</div>
            <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-8 xl:grid-cols-10 gap-2">
              {visibleCodes.map((c) => renderCell(c))}
            </div>
          </div>
        );
      })}
      {noOccupiedBays && (
        <div className="text-xs text-muted-foreground border border-dashed border-border rounded-lg p-3">
          No physical bays are currently occupied in {f.code}.
        </div>
      )}
    </div>
  );
}

function resolveDenDrawerWidth(selected: DenSlotSummary | null, bundleGroupCount: number): string {
  if ((selected?.orders?.length ?? 0) > 0) return "sm:max-w-3xl";
  if (selected?.denCode === "1.0.2" || bundleGroupCount > 0) return "sm:max-w-xl";
  return "sm:max-w-md";
}

function DenBundleSlabRows({
  bundleSlabs,
  supplierSlabById,
}: {
  bundleSlabs: DenSlotSummary["slabs"];
  supplierSlabById: Map<number, string>;
}) {
  return (
    <div className="rounded-md border border-border/80 bg-secondary/40 divide-y divide-border/60">
      {bundleSlabs.map((s) => {
        const supplierSlabNo = supplierSlabById.get(s.id);
        return (
          <Link
            key={s.id}
            href={"/slabs/" + s.id}
            data-testid={"link-den-slab-" + s.id}
            className="flex items-center justify-between gap-2 px-2.5 py-2 text-xs hover:bg-secondary transition-colors first:rounded-t-md last:rounded-b-md"
          >
            <div className="flex items-center gap-2 min-w-0">
              {supplierSlabNo && <span className="font-mono text-[11px] text-muted-foreground">#{supplierSlabNo}</span>}
              <Qbr value={s.qbrSlabId} />
            </div>
            <span className="font-mono tnum text-muted-foreground shrink-0">{s.sqFt.toFixed(4)} ft²</span>
          </Link>
        );
      })}
    </div>
  );
}

function formatCrateLabel(bundle: Bundle | null | undefined): string | null {
  if (!bundle?.supplierBundleCode) return null;
  return bundle.supplierBlockCode
    ? `Crate ${bundle.supplierBundleCode} · Block ${bundle.supplierBlockCode}`
    : `Crate ${bundle.supplierBundleCode}`;
}

function DenBundleGroupHeader({
  bundleId,
  bundle,
  first,
  slabCount,
  totalSqFt,
}: {
  bundleId: number;
  bundle: Bundle | null | undefined;
  first: DenSlotSummary["slabs"][number] | undefined;
  slabCount: number;
  totalSqFt: number;
}) {
  const title = bundle?.qbrBundleId ?? first?.qbrSlabId.replace(/\.[^.]+$/, "") ?? `Bundle #${bundleId}`;
  const weightLine = formatBundleWeightLine(bundle?.totalNetKg, bundle?.totalGrossKg);
  const crateLabel = formatCrateLabel(bundle);
  return (
    <div className="flex items-start justify-between gap-2">
      <div>
        <div className="font-mono font-semibold text-sm">{title}</div>
        {first && <div className="text-xs text-muted-foreground">{first.speciesName} · {first.finishName}</div>}
        {crateLabel && <div className="font-mono text-[11px] text-muted-foreground">{crateLabel}</div>}
      </div>
      <div className="text-right font-mono text-xs shrink-0">
        <div className="font-semibold text-foreground">{(bundle?.totalSqFt ?? totalSqFt).toFixed(4)} ft²</div>
        <div className="text-muted-foreground">{slabCount} nested {slabCount === 1 ? "slab" : "slabs"}</div>
        {weightLine && <div className="text-[10.5px] text-muted-foreground">{weightLine}</div>}
      </div>
    </div>
  );
}

function DenBundleGroupCard({
  bundleId,
  bundle,
  bundleSlabs,
  totalSqFt,
  supplierSlabById,
  memos,
  renderBundleMoveControls,
}: {
  bundleId: number;
  bundle: Bundle | null | undefined;
  bundleSlabs: DenSlotSummary["slabs"];
  totalSqFt: number;
  supplierSlabById: Map<number, string>;
  memos: MovementMemo[];
  renderBundleMoveControls: (bundle: Bundle) => React.ReactNode;
}) {
  const first = bundleSlabs[0];
  return (
    <div data-testid={`den-bundle-${bundleId}`} className="border border-border rounded-lg bg-card p-3 space-y-2">
      <DenBundleGroupHeader bundleId={bundleId} bundle={bundle} first={first} slabCount={bundleSlabs.length} totalSqFt={totalSqFt} />
      {first && <Stage n={first.movementStage} label={first.stageLabel} />}
      <DenBundleSlabRows bundleSlabs={bundleSlabs} supplierSlabById={supplierSlabById} />
      <BundleMovementMemosSection memos={memos} />
      {bundle && renderBundleMoveControls(bundle)}
    </div>
  );
}

function formatBundleWeightLine(netKg: number | null | undefined, grossKg: number | null | undefined): string | null {
  const parts: string[] = [];
  if (netKg != null) parts.push(`Net ${netKg.toFixed(2)} kg`);
  if (grossKg != null) parts.push(`Gross ${grossKg.toFixed(2)} kg`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

function BundleMovementMemosSection({ memos }: { memos: MovementMemo[] }) {
  if (memos.length === 0) return null;
  return (
    <div className="mt-2 rounded border border-border/70 bg-background/80 px-2 py-1.5 text-[10.5px]">
      <div className="mb-1 font-sans text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        Movement Memos ({memos.length})
      </div>
      <div className="max-h-28 space-y-1 overflow-y-auto">
        {memos.map((m) => (
          <div key={m.id} className="flex items-start justify-between gap-2 border-t border-border/40 pt-1 first:border-t-0 first:pt-0">
            <div className="min-w-0">
              <div className="font-mono text-[10.5px] font-medium text-foreground">
                v{m.version} · {m.fromDen} → {m.toDen}
              </div>
              <div className="truncate text-[10px] text-muted-foreground">
                {m.eventLabel}{m.performedBy ? ` · ${m.performedBy}` : ""}
              </div>
            </div>
            <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
              {new Date(m.createdAt).toLocaleDateString()}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Den102BundlesDrawerSection({
  isLoading,
  isError,
  onRetry,
  den102Bundles,
  memosByBundleId,
  wh1Code,
  renderBundleMoveControls,
}: {
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  den102Bundles: Bundle[];
  memosByBundleId: Map<number, MovementMemo[]>;
  wh1Code: string;
  renderBundleMoveControls: (bundle: Bundle) => React.ReactNode;
}) {
  if (isLoading) return <p className="text-sm text-muted-foreground">Loading bundles…</p>;
  if (isError) {
    return (
      <button type="button" className="text-sm text-destructive underline" onClick={onRetry}>
        Could not load bundles. Retry.
      </button>
    );
  }
  if (den102Bundles.length === 0) {
    return <Empty title="Den is empty" hint={`No bundles are currently awaiting ${wh1Code} Den assignment in 1.0.2.`} />;
  }
  return (
    <>
      <p className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs leading-relaxed text-amber-900">
        Move bundles individually: each button sends that bundle and its nested slabs to the selected {wh1Code} Den. Other bundles stay in 1.0.2.
      </p>
      <div className="space-y-2.5">
        {den102Bundles.map((bundle) => {
          const weightLine = formatBundleWeightLine(bundle.totalNetKg, bundle.totalGrossKg);
          const bundleMemos = memosByBundleId.get(bundle.id) ?? [];
          return (
            <div key={bundle.id} className="rounded-md border border-amber-200 bg-amber-50/70 p-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="font-mono font-semibold text-sm">{bundle.qbrBundleId}</span>
                  {bundle.supplierBundleCode && (
                    <div className="font-mono text-[11px] text-muted-foreground">
                      Crate {bundle.supplierBundleCode}
                      {bundle.supplierBlockCode ? ` · Block ${bundle.supplierBlockCode}` : ""}
                    </div>
                  )}
                </div>
                <div className="text-right font-mono text-[11px] shrink-0">
                  <div className="font-semibold text-foreground">{(bundle.totalSqFt ?? 0).toFixed(4)} ft²</div>
                  <div className="text-muted-foreground">{bundle.slabCount} nested slabs</div>
                  {weightLine && <div className="text-[10.5px] text-muted-foreground">{weightLine}</div>}
                </div>
              </div>
              {(bundle.packingListAssignments?.length ?? 0) > 0 && (
                <div className="mt-2 rounded border border-amber-200/80 bg-white/80 px-2 py-1.5 font-mono text-[10.5px]">
                  <div className="mb-1 font-sans text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Assigned Packing-List Slabs</div>
                  <div className="max-h-36 space-y-0.5 overflow-y-auto">
                    {bundle.packingListAssignments!.map((item) => (
                      <div key={`${item.rowNumber}-${item.slabId}`} className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground shrink-0">#{item.supplierSlabNumber ?? item.rowNumber}</span>
                        <span className="truncate flex-1 text-right">{item.slabQbrId}</span>
                        {item.slabSqft != null && (
                          <span className="shrink-0 text-foreground/80">{item.slabSqft.toFixed(4)} ft²</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <BundleMovementMemosSection memos={bundleMemos} />
              {renderBundleMoveControls(bundle)}
            </div>
          );
        })}
      </div>
    </>
  );
}

type FacilityConfigSummary = {
  code: string;
  name: string;
  zoneCount: number;
  baysPerZone: number;
};

type CustomFacilityRow = {
  id: number;
  whId: number;
  siteKey?: string;
  code: string;
  name: string;
  zoneCount: number;
  baysPerZone: number;
  isShowroom?: boolean;
};

function buildFacilityCard(
  whId: 1 | 2,
  fac: { siteKey?: string; code: string; name: string; zoneCount: number; baysPerZone: number },
  idx: number,
) {
  const siteKey = fac.siteKey || String(whId);
  const zone0Codes = Array.from({ length: 7 }, (_, i) => `${siteKey}.0.${i}`);
  const physicalZones = Array.from({ length: fac.zoneCount }, (_, zIdx) => ({
    name: `Zone ${zIdx + 1}`,
    codes: Array.from({ length: fac.baysPerZone }, (_, bIdx) => `${siteKey}.${zIdx + 1}.${bIdx}`),
  }));
  return {
    id: whId,
    siteKey,
    isPrimaryOfType: idx === 0,
    code: fac.code,
    name: `${fac.name} (${fac.code})`,
    zoneCount: fac.zoneCount,
    baysPerZone: fac.baysPerZone,
    zones: [{ name: "Zone 0", codes: zone0Codes }, ...physicalZones],
  };
}

function buildDynamicFacilities(
  customList: CustomFacilityRow[],
  wh1: FacilityConfigSummary,
  wh2: FacilityConfigSummary,
) {
  const customWh1 = customList.filter((f) => f.whId === 1);
  const customWh2 = customList.filter((f) => f.whId === 2);
  const otw = FACILITIES[0]!;
  const sold = FACILITIES[3]!;
  const wh1Cards =
    customWh1.length > 0
      ? customWh1.map((f, idx) => buildFacilityCard(1, f, idx))
      : [buildFacilityCard(1, { siteKey: "1", ...wh1 }, 0)];
  const wh2Cards =
    customWh2.length > 0
      ? customWh2.map((f, idx) => buildFacilityCard(2, f, idx))
      : [buildFacilityCard(2, { siteKey: "2", ...wh2 }, 0)];
  return [
    { ...otw, siteKey: "0", isPrimaryOfType: true, zoneCount: 0, baysPerZone: 7 },
    ...wh1Cards,
    ...wh2Cards,
    { ...sold, siteKey: "3", isPrimaryOfType: true, zoneCount: 0, baysPerZone: 2 },
  ];
}

function resolveFacilitySummary(
  facilities: CustomFacilityRow[] | undefined,
  whId: 1 | 2,
  defaults: FacilityConfigSummary,
): FacilityConfigSummary {
  const custom = (facilities ?? []).find((f) => f.whId === whId);
  return {
    code: custom?.code ?? defaults.code,
    name: custom?.name ?? defaults.name,
    zoneCount: custom?.zoneCount ?? defaults.zoneCount,
    baysPerZone: custom?.baysPerZone ?? defaults.baysPerZone,
  };
}

function WarehouseFacilitySection({
  f,
  expandedLocation,
  occupiedOnly,
  isBayOccupied,
  onToggleOccupiedOnly,
  onCollapse,
  getPipelineSubtitle,
  renderCell,
}: {
  f: ReturnType<typeof buildDynamicFacilities>[number];
  expandedLocation: Record<string, boolean>;
  occupiedOnly: Record<string, boolean>;
  isBayOccupied: (code: string) => boolean;
  onToggleOccupiedOnly: () => void;
  onCollapse: () => void;
  getPipelineSubtitle: (code: string, facCode: string, whId: number) => string | undefined;
  renderCell: (props: { code: string; subtitle?: string; whId: number; siteKey: string; isPrimaryOfType: boolean; physicalCodes?: string[] }) => React.ReactNode;
}) {
  const zone0 = f.zones[0];
  const physicalZones = f.zones.slice(1);
  const allPhysicalCodes = physicalZones.flatMap((z) => z.codes);
  const isPhysicalFacility = f.id === 1 || f.id === 2;
  const isExpanded = isPhysicalFacility && Boolean(expandedLocation[f.siteKey]);
  const onlyOccupied = isPhysicalFacility && Boolean(occupiedOnly[f.siteKey]);
  return (
    <div className="border border-border rounded-xl p-4" data-testid={"facility-" + f.siteKey}>
      <h4 className="font-bold flex flex-wrap items-center gap-2 mb-3">
        <Grid3x3 className="w-4 h-4" />
        <span>{f.name}</span>
        {f.id === 1 && (
          <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full bg-secondary text-muted-foreground border border-border">
            Site {f.siteKey} · Nonpublic Warehouse · Bundles &amp; Nested Slabs
          </span>
        )}
        {f.id === 2 && (
          <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20">
            Site {f.siteKey} · Public Retail Storefront · Slabs
          </span>
        )}
      </h4>
      {zone0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
          {zone0.codes.map((c) => (
            <React.Fragment key={c}>
              {renderCell({
                code: c,
                subtitle: getPipelineSubtitle(c, f.code, f.id),
                whId: f.id,
                siteKey: f.siteKey,
                isPrimaryOfType: f.isPrimaryOfType,
                physicalCodes: allPhysicalCodes,
              })}
            </React.Fragment>
          ))}
        </div>
      )}
      {isExpanded && (
        <WarehouseExpandedBaysPanel
          f={f}
          physicalZones={physicalZones}
          onlyOccupied={onlyOccupied}
          isBayOccupied={isBayOccupied}
          onToggleOccupiedOnly={onToggleOccupiedOnly}
          onCollapse={onCollapse}
          renderCell={(c) => (
            <React.Fragment key={c}>
              {renderCell({ code: c, whId: f.id, siteKey: f.siteKey, isPrimaryOfType: f.isPrimaryOfType })}
            </React.Fragment>
          )}
        />
      )}
    </div>
  );
}

function WarehouseGridBody({
  isError,
  error,
  isLoading,
  onRetry,
  dynamicFacilities,
  expandedLocation,
  occupiedOnly,
  isPhysicalDenOccupied,
  resolveLookupCode,
  onToggleOccupiedOnly,
  onCollapse,
  getPipelineSubtitle,
  renderCell,
}: {
  isError: boolean;
  error: unknown;
  isLoading: boolean;
  onRetry: () => void;
  dynamicFacilities: ReturnType<typeof buildDynamicFacilities>;
  expandedLocation: Record<string, boolean>;
  occupiedOnly: Record<string, boolean>;
  isPhysicalDenOccupied: (denCode: string) => boolean;
  resolveLookupCode: (displayCode: string, whId: number, isPrimaryOfType: boolean) => string;
  onToggleOccupiedOnly: (siteKey: string) => void;
  onCollapse: (siteKey: string) => void;
  getPipelineSubtitle: (code: string, facCode: string, whId: number) => string | undefined;
  renderCell: (props: { code: string; subtitle?: string; whId: number; siteKey: string; isPrimaryOfType: boolean; physicalCodes?: string[] }) => React.ReactNode;
}) {
  if (isError) return <ErrorState onRetry={onRetry} msg={errMsg(error)} />;
  if (isLoading) return <TableSkeleton rows={8} />;
  return (
    <div className="space-y-4">
      {dynamicFacilities.map((f) => (
        <WarehouseFacilitySection
          key={`${f.id}-${f.siteKey}`}
          f={f}
          expandedLocation={expandedLocation}
          occupiedOnly={occupiedOnly}
          isBayOccupied={(displayCode) => isPhysicalDenOccupied(resolveLookupCode(displayCode, f.id, f.isPrimaryOfType))}
          onToggleOccupiedOnly={() => onToggleOccupiedOnly(f.siteKey)}
          onCollapse={() => onCollapse(f.siteKey)}
          getPipelineSubtitle={getPipelineSubtitle}
          renderCell={renderCell}
        />
      ))}
    </div>
  );
}

function nextDenForStage(stage: number): string | null {
  if (stage === -2) return "0.0.1";
  if (stage >= -1 && stage <= 3) return `0.0.${stage + 3}`;
  if (stage === 4) return "1.0.0";
  if (stage === 5) return "1.0.1";
  if (stage === 6) return "1.0.2";
  return null;
}

function canAdvanceWarehouseOrder(order: DenSlotSummary["orders"][number]): boolean {
  if (!nextDenForStage(order.stage) || order.materials.length === 0) return false;
  return order.physicalContainerRowId != null || (order.materials[0]?.id ?? 0) > 0;
}

function WarehouseDenOrderAdvanceBlock({
  order,
  invoiceReviewed,
  setInvoiceReviewed,
  setPackingListOrder,
  advancePending,
  onAdvanceOrder,
}: {
  order: DenSlotSummary["orders"][number];
  invoiceReviewed: Record<number, boolean>;
  setInvoiceReviewed: React.Dispatch<React.SetStateAction<Record<number, boolean>>>;
  setPackingListOrder: (order: DenSlotSummary["orders"][number]) => void;
  advancePending: boolean;
  onAdvanceOrder: (order: DenSlotSummary["orders"][number]) => void;
}) {
  if (!canAdvanceWarehouseOrder(order)) return null;
  const needsPackingList = order.stage === 6 && order.id > 0 && !order.packingListMapped;
  return (
    <div className="rounded-lg border border-border bg-muted/30 p-3.5">
      {order.stage === 5 && (
        <>
          <div className="mb-2 rounded-md bg-amber-50 p-2 text-xs leading-relaxed text-amber-900">
            Arrival review at 1.0.0. Check the supplier invoice against the material orders before unpacking.
          </div>
          <label htmlFor={`invoice-reviewed-${order.id}`} className="mb-2 flex items-start gap-2 text-xs leading-relaxed text-foreground">
            <Checkbox
              id={`invoice-reviewed-${order.id}`}
              checked={invoiceReviewed[order.id] ?? false}
              onCheckedChange={(checked) => setInvoiceReviewed((current) => ({ ...current, [order.id]: checked === true }))}
            />
            <span>I reviewed the supplier invoice and confirmed it matches these material orders.</span>
          </label>
        </>
      )}
      {needsPackingList ? (
        <Button
          data-testid={`button-ingest-packing-list-${order.id}`}
          size="sm"
          className="w-full rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
          onClick={() => setPackingListOrder(order)}
        >
          <FileUp className="w-4 h-4" />
          Add Supplier Packing List
        </Button>
      ) : (
        <Button data-testid={`button-advance-order-${order.id}`} size="sm" className="w-full" disabled={advancePending || (order.stage === 5 && !invoiceReviewed[order.id])} onClick={() => onAdvanceOrder(order)}>
          <ArrowRight className="w-4 h-4" />{getWarehouseOrderActionLabel(order.stage, nextDenForStage(order.stage))}
        </Button>
      )}
      <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{getWarehouseOrderHelperText(order)}</p>
    </div>
  );
}

function WarehouseDenOrdersList({
  orders,
  selectedDenCode,
  invoiceReviewed,
  setInvoiceReviewed,
  setPackingListOrder,
  advancePending,
  onAdvanceOrder,
}: {
  orders: DenSlotSummary["orders"];
  selectedDenCode: string | undefined;
  invoiceReviewed: Record<number, boolean>;
  setInvoiceReviewed: React.Dispatch<React.SetStateAction<Record<number, boolean>>>;
  setPackingListOrder: (order: DenSlotSummary["orders"][number]) => void;
  advancePending: boolean;
  onAdvanceOrder: (order: DenSlotSummary["orders"][number]) => void;
}) {
  return (
    <div className="space-y-4">
      {orders.map((order) => (
        <div key={`order-${order.id}`} className="rounded-xl border border-border bg-card p-4 space-y-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2 font-mono">
                <span className="text-base font-semibold text-foreground">Order {order.orderCode}</span>
                {order.containerNumber && (
                  <Badge variant="outline" className="text-xs font-mono">{order.containerNumber}</Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                Unified order documentation packet for {order.supplierName} · Vendor Invoice {order.vendorInvoiceNumber} · {order.totalCrates} crates · {order.totalSlabs} slabs ordered
              </p>
            </div>
            <Stage n={order.stage} label={order.stageLabel} />
          </div>

          <div className="rounded-lg border border-border bg-background p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <FileText className="h-4 w-4 text-primary" />
                Supplier Invoice
              </div>
              <Badge variant="secondary" className="text-[10px] font-mono">Den 0.0.1 / 1.0.0</Badge>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="space-y-0.5">
                <div className="font-mono font-semibold">{order.vendorInvoiceNumber}</div>
                <div className="text-[11px] text-muted-foreground">
                  {order.supplierName} · {order.totalCrates} crates · {order.totalSlabs} slabs ordered
                </div>
              </div>
              {order.invoiceDocumentUrl ? (
                <a
                  href={order.invoiceDocumentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid={`link-order-invoice-${order.id}`}
                  className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium hover:bg-muted"
                >
                  View Invoice PDF
                  <ExternalLink className="h-3 w-3" />
                </a>
              ) : (
                <OrderInvoiceStatusLink order={order} />
              )}
            </div>
          </div>

          <div className="rounded-lg border border-border bg-background p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Package className="h-4 w-4 text-primary" />
                Material Orders ({order.materials.length})
              </div>
              <Badge variant="secondary" className="text-[10px] font-mono">{order.totalCrates} crates · {order.totalSlabs} slabs</Badge>
            </div>
            <div className="divide-y divide-border/60">
              {order.materials.map((material) => (
                <div key={material.id} className="py-2 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="space-y-0.5">
                    <div className="font-mono font-semibold">{material.materialOrderCode}</div>
                    <div className="text-[11px] text-muted-foreground">{material.speciesName} · {material.finishName}</div>
                  </div>
                  <div className="font-mono text-[11px] text-muted-foreground">
                    {material.crateCount} crates · {material.slabCount} slabs
                  </div>
                </div>
              ))}
            </div>
          </div>

          {order.containerNumber && (
            <ShipmentDocumentPacket mode="order" containerNumber={order.containerNumber} supplierCode={order.supplierCode} highlightDenStage={selectedDenCode ?? null} />
          )}

          {order.id > 0 && <OrderCostBasisCard invoiceId={order.id} />}

          {order.id > 0 && <BundlePhotoAssignment invoiceId={order.id} />}

          <WarehouseDenOrderAdvanceBlock
            order={order}
            invoiceReviewed={invoiceReviewed}
            setInvoiceReviewed={setInvoiceReviewed}
            setPackingListOrder={setPackingListOrder}
            advancePending={advancePending}
            onAdvanceOrder={onAdvanceOrder}
          />
        </div>
      ))}
    </div>
  );
}

function WarehouseDenDrawerBody(props: {
  selected: DenSlotSummary | null;
  bundles: ReturnType<typeof useListBundles>;
  den102Bundles: Bundle[];
  memosByBundleId: Map<number, MovementMemo[]>;
  memosBySlabId: Map<number, MovementMemo[]>;
  wh1: FacilityConfigSummary;
  wh2: FacilityConfigSummary;
  invoiceReviewed: Record<number, boolean>;
  setInvoiceReviewed: React.Dispatch<React.SetStateAction<Record<number, boolean>>>;
  setPackingListOrder: (order: DenSlotSummary["orders"][number]) => void;
  advanceContainerPending: boolean;
  onAdvanceOrder: (order: DenSlotSummary["orders"][number]) => void;
  isSalesOrderDen: boolean;
  isUnpackedSlabDen: boolean;
  salesOrderGroups: Array<{ key: string; quote: SalesQuote | null | undefined; slabs: DenSlotSummary["slabs"]; totalSqFt: number }>;
  sortedSelectedSlabs: DenSlotSummary["slabs"];
  slabTargets: Record<number, string>;
  setSlabTargets: React.Dispatch<React.SetStateAction<Record<number, string>>>;
  wh2StorefrontDens: string[];
  isPhysicalDenOccupied: (denCode: string) => boolean;
  advanceSlabPending: boolean;
  onMoveSlab: (s: DenSlotSummary["slabs"][number], target: string) => void;
  renderBundleMoveControls: (bundle: Bundle) => React.ReactNode;
  bundleGroupsNode: React.ReactNode;
}) {
  const { selected } = props;
  if (selected?.denCode === "1.0.2") {
    return (
      <Den102BundlesDrawerSection
        isLoading={props.bundles.isLoading}
        isError={props.bundles.isError}
        onRetry={() => props.bundles.refetch()}
        den102Bundles={props.den102Bundles}
        memosByBundleId={props.memosByBundleId}
        wh1Code={props.wh1.code}
        renderBundleMoveControls={props.renderBundleMoveControls}
      />
    );
  }
  const isEmpty = !selected?.orders.length && !selected?.slabs.length;
  return (
    <>
      <WarehouseDenOrdersList
        orders={selected?.orders ?? []}
        selectedDenCode={selected?.denCode}
        invoiceReviewed={props.invoiceReviewed}
        setInvoiceReviewed={props.setInvoiceReviewed}
        setPackingListOrder={props.setPackingListOrder}
        advancePending={props.advanceContainerPending}
        onAdvanceOrder={props.onAdvanceOrder}
      />
      {isEmpty ? <Empty title="Den is empty" hint="No orders, bundles, or slabs are assigned to this coordinate." /> : null}
      {props.isSalesOrderDen ? (
        props.salesOrderGroups.map(({ key, quote, slabs: orderSlabs, totalSqFt }) => (
          <WarehouseSalesOrderGroupCard
            key={key}
            groupKey={key}
            quote={quote}
            orderSlabs={orderSlabs}
            totalSqFt={totalSqFt}
            selectedDenCode={selected?.denCode}
            slabTargets={props.slabTargets}
            wh2StorefrontDens={props.wh2StorefrontDens}
            wh2={props.wh2}
            memosBySlabId={props.memosBySlabId}
            isPhysicalDenOccupied={props.isPhysicalDenOccupied}
            advancePending={props.advanceSlabPending}
            onTargetChange={(id, val) => props.setSlabTargets((cur) => ({ ...cur, [id]: val }))}
            onMoveSlab={props.onMoveSlab}
          />
        ))
      ) : props.isUnpackedSlabDen ? (
        <WarehouseUnpackedSlabsList
          slabs={props.sortedSelectedSlabs}
          selectedDenCode={selected?.denCode}
          slabTargets={props.slabTargets}
          wh2StorefrontDens={props.wh2StorefrontDens}
          wh2={props.wh2}
          memosBySlabId={props.memosBySlabId}
          isPhysicalDenOccupied={props.isPhysicalDenOccupied}
          advancePending={props.advanceSlabPending}
          onTargetChange={(id, val) => props.setSlabTargets((cur) => ({ ...cur, [id]: val }))}
          onMoveSlab={props.onMoveSlab}
        />
      ) : (
        props.bundleGroupsNode
      )}
    </>
  );
}

function GridView({ supplier, supplierCodes }: { supplier: string; supplierCodes: Set<string> }) {
  const { data, isLoading, isError, error, refetch, isFetching } = useGetDenMap(undefined, { query: { queryKey: getGetDenMapQueryKey(), refetchInterval: 20000 } });
  const { data: facilitiesRes } = useQuery<{
    facilities: Array<{
      id: number;
      whId: number;
      siteKey?: string;
      code: string;
      name: string;
      zoneCount: number;
      baysPerZone: number;
      isShowroom?: boolean;
    }>;
  }>({
    queryKey: ["org-facilities"],
    queryFn: async () => {
      const res = await fetch(`${import.meta.env.BASE_URL.replace(/\/$/, "")}/api/settings/facilities`, { credentials: "include" });
      if (!res.ok) return { facilities: [] };
      return (await res.json()) as {
        facilities: Array<{
          id: number;
          whId: number;
          siteKey?: string;
          code: string;
          name: string;
          zoneCount: number;
          baysPerZone: number;
          isShowroom?: boolean;
        }>;
      };
    },
  });
  const wh1 = useMemo(
    () => resolveFacilitySummary(facilitiesRes?.facilities, 1, { code: "WH1", name: "Warehouse", zoneCount: 10, baysPerZone: 10 }),
    [facilitiesRes],
  );
  const wh2 = useMemo(
    () => resolveFacilitySummary(facilitiesRes?.facilities, 2, { code: "SHW", name: "Retail Storefront", zoneCount: 10, baysPerZone: 10 }),
    [facilitiesRes],
  );
  const wh1StorageDens = useMemo(
    () =>
      Array.from({ length: wh1.zoneCount }, (_, location) =>
        Array.from({ length: wh1.baysPerZone }, (_, slot) => `1.${location + 1}.${slot}`),
      ).flat(),
    [wh1.zoneCount, wh1.baysPerZone],
  );
  const wh2StorefrontDens = useMemo(
    () =>
      Array.from({ length: wh2.zoneCount }, (_, location) =>
        Array.from({ length: wh2.baysPerZone }, (_, slot) => `2.${location + 1}.${slot}`),
      ).flat(),
    [wh2.zoneCount, wh2.baysPerZone],
  );
  const dynamicFacilities = useMemo(
    () => buildDynamicFacilities(facilitiesRes?.facilities ?? [], wh1, wh2),
    [facilitiesRes, wh1, wh2],
  );
  const bundles = useListBundles();
  const { data: allMemosData = [] } = useListMovementMemos({ limit: 500 });
  const { memosByBundleId, memosBySlabId } = useMemo(() => {
    const byBundle = new Map<number, MovementMemo[]>();
    const bySlab = new Map<number, MovementMemo[]>();
    for (const memo of allMemosData) {
      const target = memo.entityType === "bundle" ? byBundle : memo.entityType === "slab" ? bySlab : null;
      if (!target) continue;
      const list = target.get(memo.entityId) ?? [];
      list.push(memo);
      target.set(memo.entityId, list);
    }
    return { memosByBundleId: byBundle, memosBySlabId: bySlab };
  }, [allMemosData]);
  const { data: allQuotes = [] } = useListQuotes();
  const advanceContainer = useAdvanceContainerStage();
  const advancePhysicalContainer = useAdvancePhysicalContainerStage();
  const advanceBundle = useAdvanceBundleStage();
  const advanceSlab = useAdvanceSlabStage();
  const { code } = useOperator();
  const { toast } = useToast();
  const invalidate = useInvalidateAll();
  const [sel, setSel] = useState<DenSlotSummary | null>(null);
  const [expandedLocation, setExpandedLocation] = useState<Record<string, boolean>>({});
  const [occupiedOnly, setOccupiedOnly] = useState<Record<string, boolean>>({});
  const [invoiceReviewed, setInvoiceReviewed] = useState<Record<number, boolean>>({});
  const [bundleTargets, setBundleTargets] = useState<Record<number, string>>({});
  const [slabTargets, setSlabTargets] = useState<Record<number, string>>({});
  const [packingListOrder, setPackingListOrder] = useState<DenSlotSummary["orders"][number] | null>(null);
  const { data: supplierList = [] } = useListSuppliers();
  const [confirmBundle, setConfirmBundle] = useState<{ id: number; qbrBundleId: string } | null>(null);
  const map = useMemo(() => {
    const m = new Map<string, DenSlotSummary>();
    (data?.slots ?? []).forEach((s) => { const slabs = supplier === "all" ? s.slabs : s.slabs.filter((x) => supplierCodes.has(x.birthstoneCode)); m.set(s.denCode, { ...s, slabs, slabCount: supplier === "all" ? s.slabCount : slabs.length }); });
    return m;
  }, [data, supplier, supplierCodes]);
  const isPhysicalDenOccupied = (denCode: string) => {
    const slot = map.get(denCode);
    return Boolean(slot && (slot.slabCount > 0 || slot.orderCount > 0));
  };

  const rollupMap = useMemo(
    () => buildZone0Rollups(map, wh1.code, wh2.code),
    [map, wh1.code, wh2.code],
  );

  const selected = sel ? rollupMap.get(sel.denCode) ?? map.get(sel.denCode) ?? sel : null;
  const isSalesOrderDen = isSalesOrderDenCode(selected?.denCode);
  const isUnpackedSlabDen = isUnpackedSlabDenCode(selected?.denCode, wh2);
  const sortedSelectedSlabs = useMemo(
    () =>
      (selected?.slabs ?? [])
        .slice()
        .sort((a, b) => a.qbrSlabId.localeCompare(b.qbrSlabId) || a.slabSeq - b.slabSeq || a.id - b.id),
    [selected],
  );
  const quoteByCode = useMemo(() => {
    const m = new Map<string, (typeof allQuotes)[number]>();
    for (const q of allQuotes) {
      m.set(q.quoteCode, q);
      if (q.invoiceCode) m.set(q.invoiceCode, q);
    }
    return m;
  }, [allQuotes]);
  const salesOrderGroups = useMemo(() => {
    if (!isSalesOrderDen || !selected) return [];
    const extractRefFromDen = (denCode: string): string | null => {
      if (denCode.startsWith("2.0.4.") || denCode.startsWith("2.0.5.")) return denCode.slice(6);
      if (denCode.startsWith("2.11.") || denCode.startsWith("2.12.")) return denCode.slice(5);
      return null;
    };
    const grouped = new Map<string, typeof sortedSelectedSlabs>();
    for (const slab of sortedSelectedSlabs) {
      const key = slab.activeQuoteCode ?? extractRefFromDen(slab.denCode) ?? extractRefFromDen(selected.denCode) ?? "UNASSIGNED";
      const list = grouped.get(key) ?? [];
      list.push(slab);
      grouped.set(key, list);
    }
    return Array.from(grouped.entries()).map(([key, slabs]) => {
      const quote = quoteByCode.get(key) ?? null;
      const totalSqFt = slabs.reduce((sum, s) => sum + s.sqFt, 0);
      return { key, quote, slabs, totalSqFt };
    });
  }, [isSalesOrderDen, selected, sortedSelectedSlabs, quoteByCode]);
  const moveSlabToDestination = (
    slab: { id: number; qbrSlabId: string },
    destination: string,
  ) => {
    const isHoldIn = destination === "2.0.2";
    const [, locationId, slot] = isHoldIn ? [2, undefined, undefined] : destination.split(".").map(Number);
    advanceSlab.mutate(
      {
        id: slab.id,
        data: {
          performedBy: code,
          targetStage: isHoldIn ? 14 : 15,
          ...(isHoldIn ? {} : { whLocationId: locationId, whSlot: slot }),
          notes: isHoldIn
            ? `Returned slab ${slab.qbrSlabId} to ${wh2.code} Hold-In Den 2.0.2.`
            : `Assigned slab ${slab.qbrSlabId} to ${wh2.code} Storefront Den ${destination}.`,
        },
      },
      {
        onSuccess: (updated) => {
          invalidate();
          setSlabTargets((current) => {
            const next = { ...current };
            delete next[slab.id];
            return next;
          });
          toast({
            title: "Slab moved",
            description: `${slab.qbrSlabId} moved to Den ${updated.denCode}.`,
          });
        },
        onError: (e) => toast({ title: "Slab move refused", description: errMsg(e), variant: "destructive" }),
      },
    );
  };
  const bundleById = useMemo(
    () => new Map((bundles.data ?? []).map((bundle) => [bundle.id, bundle])),
    [bundles.data],
  );
  const selectedBundleGroups = useMemo(() => {
    if (!selected?.slabs.length) return [];
    const groups = new Map<number, DenSlotSummary["slabs"]>();
    for (const slab of selected.slabs) {
      const list = groups.get(slab.bundleId) ?? [];
      list.push(slab);
      groups.set(slab.bundleId, list);
    }
    return Array.from(groups.entries())
      .map(([bundleId, slabs]) => {
        const bundle = bundleById.get(bundleId) ?? null;
        const sortedSlabs = slabs.slice().sort((a, b) => a.slabSeq - b.slabSeq || a.id - b.id);
        const totalSqFt = sortedSlabs.reduce((sum, s) => sum + s.sqFt, 0);
        const supplierSlabById = new Map(
          (bundle?.packingListAssignments ?? []).map((item) => [item.slabId, item.supplierSlabNumber ?? String(item.rowNumber)]),
        );
        return { bundleId, bundle, slabs: sortedSlabs, totalSqFt, supplierSlabById };
      })
      .sort((a, b) => {
        const left = a.bundle?.qbrBundleId ?? a.slabs[0]?.qbrSlabId ?? "";
        const right = b.bundle?.qbrBundleId ?? b.slabs[0]?.qbrSlabId ?? "";
        return left.localeCompare(right);
      });
  }, [selected, bundleById]);
  const den102Bundles = useMemo(
    () =>
      (bundles.data ?? [])
        .filter(
          (bundle) =>
            bundle.denCode === "1.0.2" &&
            bundle.movementStage === 7 &&
            (supplier === "all" || supplierCodes.has(bundle.birthstoneCode)),
        )
        .sort((a, b) => a.containerId - b.containerId || a.bundleSeq - b.bundleSeq),
    [bundles.data, supplier, supplierCodes],
  );
  const open = (denCode: string) => {
    void refetch();
    setSel(
      rollupMap.get(denCode) ??
        map.get(denCode) ?? {
          denCode,
          whId: Number(denCode[0]),
          label: "Empty Den",
          isVirtual: false,
          slabCount: 0,
          slabs: [],
          orderCount: 0,
          orders: [],
        },
    );
  };
  const advanceOrder = (order: DenSlotSummary["orders"][number]) => {
    const firstMaterial = order.materials[0];
    const targetDen = nextDenForStage(order.stage);
    if (!firstMaterial || !targetDen || (order.stage === 5 && !invoiceReviewed[order.id])) return;
    const transitionData = {
      performedBy: code,
      ...(order.stage === 5 ? { invoiceReviewConfirmed: true } : {}),
    };
    const callbacks = {
      onSuccess: (updated: { denCode: string }) => {
        invalidate();
        setInvoiceReviewed((current) => ({ ...current, [order.id]: false }));
        setSel((current) => current ? { ...current, denCode: updated.denCode } : current);
        toast({
          title: order.stage === 5 ? "Invoice approved; material orders received" : "Order advanced",
          description: `${order.orderCode} and ${order.materials.length} ${order.materials.length === 1 ? "material order" : "material orders"} moved to ${updated.denCode}.`,
        });
      },
      onError: (e: unknown) => toast({ title: "Order advance refused", description: errMsg(e), variant: "destructive" }),
    };
    if (order.physicalContainerRowId != null) {
      advancePhysicalContainer.mutate({ id: order.physicalContainerRowId, data: transitionData }, callbacks);
      return;
    }
    if (firstMaterial.id > 0) {
      advanceContainer.mutate({ id: firstMaterial.id, data: transitionData }, callbacks);
    }
  };
  const moveBundleToDestination = (
    bundle: { id: number; qbrBundleId: string },
    destination: string,
  ) => {
    let payload: {
      performedBy: string;
      targetStage: number;
      whLocationId?: number;
      whSlot?: number;
      notes: string;
    };
    if (destination === "1.0.2") {
      payload = {
        performedBy: code,
        targetStage: 7,
        notes: `Moved bundle and nested slabs to Den 1.0.2.`,
      };
    } else if (destination.startsWith("1.0.4.")) {
      payload = {
        performedBy: code,
        targetStage: 9,
        notes: `Moved bundle and nested slabs to ${destination}.`,
      };
    } else if (destination.startsWith("1.0.5.")) {
      payload = {
        performedBy: code,
        targetStage: 10,
        notes: `Moved bundle and nested slabs to ${destination}.`,
      };
    } else if (destination.startsWith("1.0.6.")) {
      payload = {
        performedBy: code,
        targetStage: 11,
        notes: `Moved bundle and nested slabs to ${destination}.`,
      };
    } else if (destination === "2.0.0") {
      payload = {
        performedBy: code,
        targetStage: 12,
        notes: `Moved bundle and nested slabs to ${wh2.code} intake Den 2.0.0.`,
      };
    } else {
      const [, locationId, slot] = destination.split(".").map(Number);
      payload = {
        performedBy: code,
        targetStage: 8,
        whLocationId: locationId,
        whSlot: slot,
        notes: `Moved bundle and nested slabs to ${wh1.code} Den ${destination}.`,
      };
    }
    advanceBundle.mutate(
      { id: bundle.id, data: payload },
      {
        onSuccess: (updated) => {
          invalidate();
          setBundleTargets((current) => {
            const next = { ...current };
            delete next[bundle.id];
            return next;
          });
          toast({
            title: "Bundle and nested slabs moved",
            description: `${bundle.qbrBundleId} moved to ${updated.denCode}.`,
          });
        },
        onError: (e) => toast({ title: "Bundle move refused", description: errMsg(e), variant: "destructive" }),
      },
    );
  };

  const renderBundleMoveControls = (bundle: {
    id: number;
    qbrBundleId: string;
    denCode: string;
    movementStage: number;
  }) => {
    if (bundle.movementStage < 7 || bundle.movementStage >= 15) return null;
    if (bundle.movementStage === 12) {
      return (
        <div className="mt-2">
          <Button
            data-testid={`button-accept-bundle-${bundle.id}`}
            size="sm"
            className="w-full h-8"
            disabled={advanceBundle.isPending}
            onClick={() => {
              advanceBundle.mutate(
                {
                  id: bundle.id,
                  data: {
                    performedBy: code,
                    targetStage: 13,
                    notes: `Bundle approved at ${wh2.code}-IN (2.0.0) and moved with nested slabs to 2.0.1 (${wh2.code}-DELTA).`,
                  },
                },
                {
                  onSuccess: (updated) => {
                    invalidate();
                    toast({
                      title: `Bundle accepted for ${wh2.code} intake`,
                      description: `${bundle.qbrBundleId} and nested slabs moved to ${updated.denCode}.`,
                    });
                  },
                  onError: (e) => toast({ title: "Bundle acceptance refused", description: errMsg(e), variant: "destructive" }),
                },
              );
            }}
          >
            <ArrowRight className="h-3.5 w-3.5" />
            Accept bundle &amp; move to 2.0.1
          </Button>
        </div>
      );
    }
    if (bundle.movementStage === 13) {
      return (
        <div className="mt-2">
          <Button
            data-testid={`button-confirm-bundle-claude-${bundle.id}`}
            size="sm"
            className="w-full h-8"
            onClick={() => setConfirmBundle({ id: bundle.id, qbrBundleId: bundle.qbrBundleId })}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Confirm bundle details with Claude
          </Button>
        </div>
      );
    }
    if (bundle.movementStage > 13) return null;
    const specialDestinations = [
      { value: "1.0.2", label: `1.0.2 (${wh1.code} Hold-In)` },
      { value: `1.0.4.${bundle.qbrBundleId}`, label: `1.0.4.${bundle.qbrBundleId} (${wh1.code} Hold-Out)` },
      { value: `1.0.5.${bundle.qbrBundleId}`, label: `1.0.5.${bundle.qbrBundleId} (${wh1.code} Out)` },
      { value: `1.0.6.${bundle.qbrBundleId}`, label: `1.0.6.${bundle.qbrBundleId} (En Route to ${wh2.code})` },
      { value: "2.0.0", label: `2.0.0 (${wh2.code}-IN)` },
    ].filter((opt) => opt.value !== bundle.denCode);
    const houDens = wh1StorageDens.filter(
      (denCode) => denCode !== bundle.denCode && !isPhysicalDenOccupied(denCode),
    );
    const selectedTarget = bundleTargets[bundle.id] ?? "";
    return (
      <div className="mt-2 grid grid-cols-[1fr_auto] gap-2">
        <Select
          value={selectedTarget}
          onValueChange={(value) => setBundleTargets((current) => ({ ...current, [bundle.id]: value }))}
        >
          <SelectTrigger
            aria-label={`Destination Den for ${bundle.qbrBundleId}`}
            data-testid={`select-bundle-den-${bundle.id}`}
            className="h-8 rounded-sm bg-white text-xs min-w-0"
          >
            <SelectValue placeholder="Choose destination Den" />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            <SelectGroup>
              <SelectLabel>Hold, Transfer &amp; {wh2.code} Intake</SelectLabel>
              {specialDestinations.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
              ))}
            </SelectGroup>
            <SelectGroup>
              <SelectLabel>{wh1.code} Storage Dens (1.1.0 – 1.{wh1.zoneCount}.{wh1.baysPerZone - 1})</SelectLabel>
              {houDens.map((denCode) => (
                <SelectItem key={denCode} value={denCode}>{denCode}</SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Button
          data-testid={`button-move-bundle-${bundle.id}`}
          size="sm"
          className="h-8 whitespace-nowrap"
          disabled={advanceBundle.isPending || !selectedTarget}
          onClick={() => {
            if (!selectedTarget) return;
            moveBundleToDestination(bundle, selectedTarget);
          }}
        >
          <ArrowRight className="h-3.5 w-3.5" />
          Move bundle
        </Button>
      </div>
    );
  };

  const getPipelineSubtitle = (displayCode: string, facCode: string, whId: number): string | undefined =>
    getPipelineSubtitleForDen(displayCode, facCode, whId, wh1.code, wh2.code);

  const resolveLookupCode = (displayCode: string, whId: number, isPrimaryOfType: boolean) => {
    if (rollupMap.has(displayCode) || map.has(displayCode)) return displayCode;
    if (isPrimaryOfType && (whId === 1 || whId === 2)) {
      const numericAlias = displayCode.replace(/^[12][A-Z]\./, `${whId}.`);
      if (rollupMap.has(numericAlias) || map.has(numericAlias)) return numericAlias;
    }
    return displayCode;
  };

  const Cell = ({
    code,
    subtitle,
    whId,
    siteKey,
    isPrimaryOfType,
    physicalCodes,
  }: {
    code: string;
    subtitle?: string;
    whId: number;
    siteKey: string;
    isPrimaryOfType: boolean;
    physicalCodes?: string[];
  }) => {
    const isLocationContainer = code === `${siteKey}.0.3` && (whId === 1 || whId === 2);
    if (isLocationContainer) {
      const lookupCodes = (physicalCodes ?? []).map((c) => resolveLookupCode(c, whId, isPrimaryOfType));
      const stats = countPhysicalBayOccupancy(lookupCodes, map);
      return (
        <LocationContainerCell
          code={code}
          subtitle={subtitle}
          isExpanded={Boolean(expandedLocation[siteKey])}
          stats={stats}
          onToggle={() => setExpandedLocation((cur) => ({ ...cur, [siteKey]: !cur[siteKey] }))}
        />
      );
    }

    const lookupCode = resolveLookupCode(code, whId, isPrimaryOfType);
    const slot = rollupMap.get(lookupCode) ?? map.get(lookupCode);
    const suffix = code.replace(/^[^.]+\./, "");
    const { n, unit } = computeDenCellBadge({
      whId,
      suffix,
      isPrimaryOfType,
      lookupCode,
      den102Count: den102Bundles.length,
      slot,
    });

    return (
      <button
        data-testid={"den-cell-" + code}
        title={subtitle ? `${code} — ${subtitle}` : code}
        onClick={() => open(lookupCode)}
        className={cn(
          "rounded-lg border px-2 py-2 text-center transition-all hover:-translate-y-0.5 hover:shadow-sm min-w-0",
          n ? "bg-orange-50 border-orange-200" : "bg-secondary/60 border-border",
        )}
      >
        <div className="font-mono text-[12px] text-foreground/85 truncate">{code}</div>
        {subtitle && <div className="text-[10px] text-muted-foreground truncate mt-0.5">{subtitle}</div>}
        <span
          className={cn(
            "inline-flex items-center gap-1 mt-1.5 text-[10.5px] font-medium px-2 py-0.5 rounded-full",
            n ? "bg-blue-500 text-white" : "bg-gray-200/80 text-foreground/70",
          )}
        >
          <Package className="w-3 h-3" />
          {n} {unit}
        </span>
      </button>
    );
  };
  return (
    <Panel title="Interactive Warehouse Grid" icon={Grid3x3}>
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-3 mb-4">
        <div>
          <h3 className="text-lg font-bold">Warehouse Grid</h3>
          <p className="text-sm text-muted-foreground">
            Every warehouse (Site 1) and showroom (Site 2) uses the same seven steps. Click .0.3 to expand physical bays.
          </p>
        </div>
        <div className="flex items-center gap-2"><Button data-testid="button-refresh-grid" variant="ghost" size="sm" onClick={() => refetch()}><RotateCw className={cn("w-4 h-4", isFetching && "animate-spin")} />Refresh</Button><span className="text-[11px] font-semibold bg-secondary border border-border px-2.5 py-1 rounded-full">Auto-refresh: 20s</span></div>
      </div>
      <div
        className="mb-4 rounded-xl border border-border bg-muted/20 p-3 sm:p-4"
        data-testid="site-lifecycle-guide"
      >
        <div className="mb-3">
          <h4 className="text-sm font-semibold">One lifecycle at every warehouse and showroom</h4>
          <p className="mt-1 text-xs text-muted-foreground">
            Stone comes in, gets checked, waits, gets a home, gets claimed, leaves, and moves on—at every site, every time.
          </p>
        </div>
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
          {[
            ["In", "Stone arrives and gets accepted."],
            ["Delta", "Check what arrived against what was expected."],
            ["Hold-in", "Staged and waiting for a spot."],
            ["Location Available", "Stored in a bay and slot, and available."],
            ["Hold-out", "Set aside for an order or quote."],
            ["Out", "Cleared to leave or be sold."],
            ["Onward", "On its way to the next site, or in payment."],
          ].map(([label, description], index) => (
            <li key={label} className="min-w-0 rounded-lg border border-border/70 bg-background px-2.5 py-2">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[10px] text-muted-foreground">{String(index + 1).padStart(2, "0")}</span>
                <span className="text-xs font-semibold">{label}</span>
              </div>
              <p className="mt-1 text-[10px] leading-4 text-muted-foreground">{description}</p>
            </li>
          ))}
        </ol>
      </div>
      <WarehouseGridBody
        isError={isError}
        error={error}
        isLoading={isLoading}
        onRetry={() => refetch()}
        dynamicFacilities={dynamicFacilities}
        expandedLocation={expandedLocation}
        occupiedOnly={occupiedOnly}
        isPhysicalDenOccupied={isPhysicalDenOccupied}
        resolveLookupCode={resolveLookupCode}
        onToggleOccupiedOnly={(siteKey) => setOccupiedOnly((cur) => ({ ...cur, [siteKey]: !cur[siteKey] }))}
        onCollapse={(siteKey) => setExpandedLocation((cur) => ({ ...cur, [siteKey]: false }))}
        getPipelineSubtitle={getPipelineSubtitle}
        renderCell={(cellProps) => <Cell {...cellProps} />}
      />
      <Sheet open={!!sel} onOpenChange={(o) => !o && setSel(null)}>
        <SheetContent className={cn("w-full", resolveDenDrawerWidth(selected, selectedBundleGroups.length))}>
          <SheetHeader>
            <SheetTitle className="font-mono text-2xl">{selected?.denCode}</SheetTitle>
            <p className="text-sm text-muted-foreground">
              {formatDenDrawerSubtitle({
                selected,
                wh1Code: wh1.code,
                den102Count: den102Bundles.length,
                isUnpackedSlabDen,
                bundleGroupCount: selectedBundleGroups.length,
              })}
            </p>
          </SheetHeader>
          <div className="mt-4 space-y-2 overflow-y-auto max-h-[calc(100vh-8rem)] pr-1">
            <WarehouseDenDrawerBody
              selected={selected}
              bundles={bundles}
              den102Bundles={den102Bundles}
              memosByBundleId={memosByBundleId}
              memosBySlabId={memosBySlabId}
              wh1={wh1}
              wh2={wh2}
              invoiceReviewed={invoiceReviewed}
              setInvoiceReviewed={setInvoiceReviewed}
              setPackingListOrder={setPackingListOrder}
              advanceContainerPending={advancePhysicalContainer.isPending || advanceContainer.isPending}
              onAdvanceOrder={advanceOrder}
              isSalesOrderDen={isSalesOrderDen}
              isUnpackedSlabDen={isUnpackedSlabDen}
              salesOrderGroups={salesOrderGroups}
              sortedSelectedSlabs={sortedSelectedSlabs}
              slabTargets={slabTargets}
              setSlabTargets={setSlabTargets}
              wh2StorefrontDens={wh2StorefrontDens}
              isPhysicalDenOccupied={isPhysicalDenOccupied}
              advanceSlabPending={advanceSlab.isPending}
              onMoveSlab={moveSlabToDestination}
              renderBundleMoveControls={renderBundleMoveControls}
              bundleGroupsNode={selectedBundleGroups.map(({ bundleId, bundle, slabs: bundleSlabs, totalSqFt, supplierSlabById }) => (
                <DenBundleGroupCard
                  key={`bundle-${bundleId}`}
                  bundleId={bundleId}
                  bundle={bundle}
                  bundleSlabs={bundleSlabs}
                  totalSqFt={totalSqFt}
                  supplierSlabById={supplierSlabById}
                  memos={memosByBundleId.get(bundleId) ?? []}
                  renderBundleMoveControls={renderBundleMoveControls}
                />
              ))}
            />
          </div>
        </SheetContent>
      </Sheet>
      <SupplierPackingListIngestDialog
        open={Boolean(packingListOrder)}
        onOpenChange={(open) => {
          if (!open) setPackingListOrder(null);
        }}
        existingSuppliers={supplierList}
        advanceToDen102={true}
        onCommitted={(result) => {
          if (result.movedToDen) {
            setSel((current) => (current ? { ...current, denCode: result.movedToDen! } : current));
          }
        }}
      />
      <TcfBundleConfirmDialog
        bundle={confirmBundle}
        open={Boolean(confirmBundle)}
        onOpenChange={(open) => {
          if (!open) setConfirmBundle(null);
        }}
        onUnpacked={(result) => {
          setSel((current) => (current ? { ...current, denCode: result.movedToDen } : current));
        }}
      />
    </Panel>
  );
}

function QbrDash() {
  const { data, isLoading } = useGetDashboardSummary();
  const [q, setQ] = useState("");
  const p = { search: q };
  const look = useListSlabs(p, { query: { enabled: q.length >= 2, queryKey: getListSlabsQueryKey(p) } });
  const max = Math.max(1, ...(data?.stageCounts ?? []).map((s) => s.count));
  const unpackedResults = (look.data ?? []).filter((s) => s.movementStage >= 8);
  const pendingOrderMatch = (look.data ?? []).some((s) => s.movementStage < 8);
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      <Panel title="21-Stage Distribution" sub="1-3-7 Double Play Movement Memo lifecycle" icon={BarChart3}>
        {isLoading || !data ? <TableSkeleton rows={8} /> : <div className="space-y-1.5">{data.stageCounts.map((s) => (
          <div key={s.stage} className="grid grid-cols-[28px_1fr_32px] items-center gap-2 text-xs"><span className="font-mono text-muted-foreground">{String(s.stage).padStart(2, "0")}</span>
            <div className="relative h-5 bg-secondary rounded-md overflow-hidden"><div className="absolute inset-y-0 left-0 bg-blue-200 rounded-md" style={{ width: (s.count / max) * 100 + "%" }} /><span className="absolute inset-0 px-2 leading-5 truncate">{s.label}</span></div>
            <span className="font-semibold tnum text-right">{s.count}</span></div>))}</div>}
      </Panel>
      <Panel title="QBR Palindrome Lookup" sub="Search any QBR slab, bundle or container reference" icon={Search}>
        <Input data-testid="input-qbr-lookup" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type at least 2 characters" className="font-mono rounded-lg mb-3" />
        {q.length < 2 ? <p className="text-sm text-muted-foreground">Results appear as you type.</p> : look.isLoading ? <TableSkeleton rows={3} /> : !unpackedResults.length ? <Empty title={pendingOrderMatch ? "Material is still nested in an order" : "No match"} hint={pendingOrderMatch ? "Supplier orders remain grouped through Den 1.0.2 until they are unpacked into a physical warehouse Den." : "No unpacked slab carries that QBR fragment."} /> : (
          <div className="border border-border rounded-lg overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className={th}>QBR</th><th className={th}>Birthstone</th><th className={th}>Den</th></tr></thead>
            <tbody>{unpackedResults.slice(0, 25).map((s) => <tr key={s.id} className={rowCls}><td className={td}><Qbr value={s.qbrSlabId} href={"/slabs/" + s.id} /></td><td className={td}><Birth code={s.birthstoneCode} /></td><td className={td}><Den code={s.denCode} /></td></tr>)}</tbody></table></div>
        )}
      </Panel>
    </div>
  );
}
