import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Grid3x3, LayoutDashboard, BarChart3, RotateCw, Filter, Package, Search, ArrowRight, FileText, Sparkles, ChevronDown, ChevronRight } from "lucide-react";
import { useGetDenMap, getGetDenMapQueryKey, useListBirthstones, useGetDashboardSummary, useListSlabs, getListSlabsQueryKey, useListBundles, useListQuotes, useAdvanceContainerStage, useAdvanceBundleStage, useAdvanceSlabStage, type DenSlotSummary } from "@workspace/api-client-react";
import { PageHeader, Panel, Qbr, Den, Stage, Birth, ErrorState, TableSkeleton, Empty, th, td, rowCls } from "@/components/bits";
import { SupplierPackingListIngestDialog } from "@/components/supplier-packing-list-ingest-dialog";
import { TcfBundleConfirmDialog } from "@/components/tcf-bundle-confirm-dialog";
import { ShipmentDocumentPacket } from "@/components/shipment-document-packet";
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
  const wh1 = useMemo(() => {
    const custom = (facilitiesRes?.facilities ?? []).find((f) => f.whId === 1);
    return {
      code: custom?.code ?? "WH1",
      name: custom?.name ?? "Warehouse",
      zoneCount: custom?.zoneCount ?? 10,
      baysPerZone: custom?.baysPerZone ?? 10,
    };
  }, [facilitiesRes]);
  const wh2 = useMemo(() => {
    const custom = (facilitiesRes?.facilities ?? []).find((f) => f.whId === 2);
    return {
      code: custom?.code ?? "SHW",
      name: custom?.name ?? "Retail Storefront",
      zoneCount: custom?.zoneCount ?? 10,
      baysPerZone: custom?.baysPerZone ?? 10,
    };
  }, [facilitiesRes]);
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
  const dynamicFacilities = useMemo(() => {
    const customList = facilitiesRes?.facilities ?? [];
    const customWh1 = customList.filter((f) => f.whId === 1);
    const customWh2 = customList.filter((f) => f.whId === 2);

    type RenderedFacility = {
      id: number;
      siteKey: string;
      isPrimaryOfType: boolean;
      code: string;
      name: string;
      zoneCount: number;
      baysPerZone: number;
      zones: Array<{ name: string; codes: string[] }>;
    };

    const buildFacilityCard = (
      whId: 1 | 2,
      fac: { siteKey?: string; code: string; name: string; zoneCount: number; baysPerZone: number },
      idx: number,
    ): RenderedFacility => {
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
    };

    const otw = FACILITIES[0]!;
    const sold = FACILITIES[3]!;
    const wh1Cards: RenderedFacility[] =
      customWh1.length > 0
        ? customWh1.map((f, idx) => buildFacilityCard(1, f, idx))
        : [buildFacilityCard(1, { siteKey: "1", code: wh1.code, name: wh1.name, zoneCount: wh1.zoneCount, baysPerZone: wh1.baysPerZone }, 0)];
    const wh2Cards: RenderedFacility[] =
      customWh2.length > 0
        ? customWh2.map((f, idx) => buildFacilityCard(2, f, idx))
        : [buildFacilityCard(2, { siteKey: "2", code: wh2.code, name: wh2.name, zoneCount: wh2.zoneCount, baysPerZone: wh2.baysPerZone }, 0)];

    return [
      { ...otw, siteKey: "0", isPrimaryOfType: true, zoneCount: 0, baysPerZone: 7 },
      ...wh1Cards,
      ...wh2Cards,
      { ...sold, siteKey: "3", isPrimaryOfType: true, zoneCount: 0, baysPerZone: 2 },
    ];
  }, [facilitiesRes, wh1, wh2]);
  const bundles = useListBundles();
  const { data: allQuotes = [] } = useListQuotes();
  const advanceContainer = useAdvanceContainerStage();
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
  const isSalesOrderDen = Boolean(
    selected &&
      (selected.denCode === "2.0.4" ||
        selected.denCode.startsWith("2.0.4.") ||
        selected.denCode === "2.0.5" ||
        selected.denCode.startsWith("2.0.5.") ||
        selected.denCode === "2.0.6" ||
        selected.denCode.startsWith("2.11.") ||
        selected.denCode.startsWith("2.12.") ||
        selected.denCode === "2.13" ||
        selected.denCode.startsWith("3.")),
  );
  const isUnpackedSlabDen = Boolean(
    selected &&
      (selected.denCode === "2.0.2" ||
        (() => {
          const m = /^2\.(\d+)\.(\d+)$/.exec(selected.denCode);
          if (!m) return false;
          const z = Number(m[1]);
          const b = Number(m[2]);
          return z >= 1 && z <= wh2.zoneCount && b >= 0 && b < wh2.baysPerZone;
        })()),
  );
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
  const open = (code: string) =>
    setSel(
      rollupMap.get(code) ??
        map.get(code) ?? {
          denCode: code,
          whId: Number(code[0]),
          label: "Empty Den",
          isVirtual: false,
          slabCount: 0,
          slabs: [],
          orderCount: 0,
          orders: [],
        },
    );
  const nextDenForStage = (stage: number) => {
    if (stage === -2) return "0.0.1";
    if (stage >= -1 && stage <= 3) return `0.0.${stage + 3}`;
    if (stage === 4) return "1.0.0";
    if (stage === 5) return "1.0.1";
    if (stage === 6) return "1.0.2";
    return null;
  };
  const advanceOrder = (order: DenSlotSummary["orders"][number]) => {
    const firstMaterial = order.materials[0];
    const targetDen = nextDenForStage(order.stage);
    if (!firstMaterial || !targetDen || (order.stage === 5 && !invoiceReviewed[order.id])) return;
    advanceContainer.mutate(
      {
        id: firstMaterial.id,
        data: {
          performedBy: code,
          ...(order.stage === 5 ? { invoiceReviewConfirmed: true } : {}),
        },
      },
      {
        onSuccess: (updated) => {
          invalidate();
          setInvoiceReviewed((current) => ({ ...current, [order.id]: false }));
          setSel((current) => current ? { ...current, denCode: updated.denCode } : current);
          toast({
            title: order.stage === 5 ? "Invoice approved; material orders received" : "Order advanced",
            description: `${order.orderCode} and ${order.materials.length} material orders moved to ${updated.denCode}.`,
          });
        },
        onError: (e) => toast({ title: "Order advance refused", description: errMsg(e), variant: "destructive" }),
      },
    );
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

  const getPipelineSubtitle = (displayCode: string, facCode: string, whId: number): string | undefined => {
    const suffix = displayCode.replace(/^[^.]+\./, "");
    if (whId === 0) {
      const otwMap: Record<string, string> = {
        "0.0": "Open; Ordered",
        "0.1": "Approved Orders",
        "0.2": "En Route Port",
        "0.3": "At Port",
        "0.4": "Customs",
        "0.5": "Released",
        "0.6": `En Route ${wh1.code}`,
      };
      return otwMap[suffix];
    }
    if (whId === 1) {
      const wh1Map: Record<string, string> = {
        "0.0": `${facCode}-IN`,
        "0.1": `${facCode}-DELTA`,
        "0.2": `${facCode}-HOLD-IN`,
        "0.3": `${facCode}-LOCATION`,
        "0.4": `${facCode}-HOLD-OUT`,
        "0.5": `${facCode}-OUT`,
        "0.6": `En Route ${wh2.code}`,
      };
      return wh1Map[suffix];
    }
    if (whId === 2) {
      const wh2Map: Record<string, string> = {
        "0.0": `${facCode}-IN`,
        "0.1": `${facCode}-DELTA`,
        "0.2": `${facCode}-HOLD-IN`,
        "0.3": `${facCode}-LOCATION`,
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
  };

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
      const isExpanded = Boolean(expandedLocation[siteKey]);
      return (
        <button
          data-testid={"den-cell-" + code}
          title={`${code} — Click to ${isExpanded ? "collapse" : "expand"} physical Dens`}
          onClick={() => setExpandedLocation((cur) => ({ ...cur, [siteKey]: !cur[siteKey] }))}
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

    const lookupCode = resolveLookupCode(code, whId, isPrimaryOfType);
    const slot = rollupMap.get(lookupCode) ?? map.get(lookupCode);
    const suffix = code.replace(/^[^.]+\./, "");
    const isDen102 = whId === 1 && suffix === "0.2" && (isPrimaryOfType || lookupCode === "1.0.2");
    const isOutboundBundleDen = whId === 1 && (suffix === "0.4" || suffix === "0.5" || suffix === "0.6");
    const isQuoteDen = whId === 2 && suffix === "0.4";
    const isInvoiceDen = whId === 2 && (suffix === "0.5" || suffix === "0.6");

    let n = 0;
    let unit = whId === 1 ? "bundles" : "slabs";
    if (isDen102) {
      n = den102Bundles.length;
      unit = n === 1 ? "bundle" : "bundles";
    } else if (isOutboundBundleDen) {
      const bundleIds = new Set((slot?.slabs ?? []).map((s) => s.bundleId));
      n = bundleIds.size;
      unit = n === 1 ? "bundle" : "bundles";
    } else if (isQuoteDen) {
      const quoteKeys = new Set(
        (slot?.slabs ?? []).map((s) => s.activeQuoteCode ?? s.denCode),
      );
      n = quoteKeys.size;
      unit = n === 1 ? "quote" : "quotes";
    } else if (isInvoiceDen) {
      const invoiceKeys = new Set(
        (slot?.slabs ?? []).map((s) => s.activeQuoteCode ?? s.denCode),
      );
      n = invoiceKeys.size;
      unit = n === 1 ? "invoice" : "invoices";
    } else if ((slot?.orderCount ?? 0) > 0) {
      n = slot!.orderCount;
      unit = n === 1 ? "order" : "orders";
    } else if (whId === 1 && (slot?.slabs.length ?? 0) > 0) {
      const bundleIds = new Set((slot?.slabs ?? []).map((s) => s.bundleId));
      n = bundleIds.size;
      unit = n === 1 ? "bundle" : "bundles";
    } else {
      n = slot?.slabCount ?? 0;
      unit = n === 1 ? "slab" : "slabs";
    }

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
            Symmetric 7-step Zone 0 lifecycle pipeline across all warehouses (1 / 1A, 1B…) and retail storefronts (2 / 2A, 2B…) — click .0.3 to expand physical bays
          </p>
        </div>
        <div className="flex items-center gap-2"><Button data-testid="button-refresh-grid" variant="ghost" size="sm" onClick={() => refetch()}><RotateCw className={cn("w-4 h-4", isFetching && "animate-spin")} />Refresh</Button><span className="text-[11px] font-semibold bg-secondary border border-border px-2.5 py-1 rounded-full">Auto-refresh: 20s</span></div>
      </div>
      {isError ? <ErrorState onRetry={() => refetch()} msg={errMsg(error)} /> : isLoading ? <TableSkeleton rows={8} /> : (
        <div className="space-y-4">
          {dynamicFacilities.map((f) => {
            const zone0 = f.zones[0];
            const physicalZones = f.zones.slice(1);
            const allPhysicalCodes = physicalZones.flatMap((z) => z.codes);
            const isPhysicalFacility = f.id === 1 || f.id === 2;
            const isExpanded = isPhysicalFacility ? Boolean(expandedLocation[f.siteKey]) : false;
            const onlyOccupied = isPhysicalFacility ? Boolean(occupiedOnly[f.siteKey]) : false;
            const isBayOccupied = (displayCode: string) =>
              isPhysicalDenOccupied(resolveLookupCode(displayCode, f.id, f.isPrimaryOfType));
            return (
              <div key={`${f.id}-${f.siteKey}`} className="border border-border rounded-xl p-4" data-testid={"facility-" + f.siteKey}>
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
                      <Cell
                        key={c}
                        code={c}
                        subtitle={getPipelineSubtitle(c, f.code, f.id)}
                        whId={f.id}
                        siteKey={f.siteKey}
                        isPrimaryOfType={f.isPrimaryOfType}
                        physicalCodes={allPhysicalCodes}
                      />
                    ))}
                  </div>
                )}
                {isPhysicalFacility && isExpanded && (
                  <div
                    data-testid={`expanded-location-${f.siteKey}`}
                    className="mt-4 pt-3 border-t border-border/80 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-medium text-foreground">
                        {f.id === 1 ? `${f.code} Physical Storage Bays (Bundles)` : `${f.code} Physical Showroom Bays (Slabs)`} (
                        {f.siteKey}.1.0 – {f.siteKey}.{f.zoneCount}.{f.baysPerZone - 1})
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant={onlyOccupied ? "default" : "outline"}
                          className="h-7 text-xs"
                          onClick={() =>
                            setOccupiedOnly((cur) => ({ ...cur, [f.siteKey]: !cur[f.siteKey] }))
                          }
                        >
                          {onlyOccupied ? "Showing occupied only" : "Show occupied only"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 text-xs"
                          onClick={() =>
                            setExpandedLocation((cur) => ({ ...cur, [f.siteKey]: false }))
                          }
                        >
                          Collapse bays
                        </Button>
                      </div>
                    </div>
                    {physicalZones.map((z) => {
                      const visibleCodes = onlyOccupied
                        ? z.codes.filter((c) => isBayOccupied(c))
                        : z.codes;
                      if (onlyOccupied && visibleCodes.length === 0) return null;
                      return (
                        <div key={z.name}>
                          <div className="text-xs text-muted-foreground mb-1.5">{z.name}</div>
                          <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-8 xl:grid-cols-10 gap-2">
                            {visibleCodes.map((c) => (
                              <Cell
                                key={c}
                                code={c}
                                whId={f.id}
                                siteKey={f.siteKey}
                                isPrimaryOfType={f.isPrimaryOfType}
                              />
                            ))}
                          </div>
                        </div>
                      );
                    })}
                    {onlyOccupied &&
                      physicalZones.every((z) => z.codes.every((c) => !isBayOccupied(c))) && (
                        <div className="text-xs text-muted-foreground border border-dashed border-border rounded-lg p-3">
                          No physical bays are currently occupied in {f.code}.
                        </div>
                      )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <Sheet open={!!sel} onOpenChange={(o) => !o && setSel(null)}>
        <SheetContent className="w-full sm:max-w-md">
          <SheetHeader>
            <SheetTitle className="font-mono text-2xl">{selected?.denCode}</SheetTitle>
            <p className="text-sm text-muted-foreground">
              {selected?.denCode === "1.0.2"
                ? `${wh1.code}-HOLD-IN: Bundles & nested slabs awaiting ${wh1.code} Den assignment · physical · ${den102Bundles.length} ${den102Bundles.length === 1 ? "bundle" : "bundles"}`
                : `${selected?.label} · ${selected?.isVirtual ? "virtual" : "physical"} · ${
                    selected?.orderCount
                      ? `${selected.orderCount} ${selected.orderCount === 1 ? "order" : "orders"}`
                      : !isUnpackedSlabDen && selectedBundleGroups.length > 0
                        ? `${selectedBundleGroups.length} ${selectedBundleGroups.length === 1 ? "bundle" : "bundles"} · ${selected?.slabCount ?? 0} ${selected?.slabCount === 1 ? "slab" : "slabs"}`
                        : `${selected?.slabCount ?? 0} ${selected?.slabCount === 1 ? "slab" : "slabs"}`
                  }`}
            </p>
          </SheetHeader>
          <div className="mt-4 space-y-2 overflow-y-auto max-h-[80vh]">
            {selected?.denCode === "1.0.2" ? (
              bundles.isLoading ? (
                <p className="text-sm text-muted-foreground">Loading bundles…</p>
              ) : bundles.isError ? (
                <button type="button" className="text-sm text-destructive underline" onClick={() => bundles.refetch()}>
                  Could not load bundles. Retry.
                </button>
              ) : den102Bundles.length === 0 ? (
                <Empty title="Den is empty" hint={`No bundles are currently awaiting ${wh1.code} Den assignment in 1.0.2.`} />
              ) : (
                <>
                  <p className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs leading-relaxed text-amber-900">
                    Move bundles individually: each button sends that bundle and its nested slabs to the selected {wh1.code} Den. Other bundles stay in 1.0.2.
                  </p>
                  <div className="space-y-2">
                    {den102Bundles.map((bundle) => (
                      <div key={bundle.id} className="rounded-md border border-amber-200 bg-amber-50/70 p-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <span className="font-mono font-semibold text-sm">{bundle.qbrBundleId}</span>
                            {bundle.supplierBundleCode && (
                              <div className="font-mono text-[11px] text-muted-foreground">
                                Crate {bundle.supplierBundleCode}
                                {bundle.supplierBlockCode ? ` · Block ${bundle.supplierBlockCode}` : ""}
                              </div>
                            )}
                          </div>
                          <span className="text-muted-foreground">{bundle.slabCount} nested slabs</span>
                        </div>
                        {(bundle.packingListAssignments?.length ?? 0) > 0 && (
                          <div className="mt-2 rounded border border-amber-200/80 bg-white/80 px-2 py-1.5 font-mono text-[10.5px]">
                            <div className="mb-1 font-sans text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                              Assigned Packing-List Slabs
                            </div>
                            <div className="max-h-32 space-y-0.5 overflow-y-auto">
                              {bundle.packingListAssignments!.map((item) => (
                                <div key={`${item.rowNumber}-${item.slabId}`} className="flex items-center justify-between gap-2">
                                  <span className="text-muted-foreground">#{item.supplierSlabNumber ?? item.rowNumber}</span>
                                  <span className="truncate">{item.slabQbrId}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                        {renderBundleMoveControls(bundle)}
                      </div>
                    ))}
                  </div>
                </>
              )
            ) : (
              <>
                {selected?.orders.map((order) => (
                  <div key={`order-${order.id}`} className="border border-blue-200 bg-blue-50/60 rounded-lg p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono font-semibold text-sm">{order.orderCode}</div>
                        <div className="text-xs text-muted-foreground">{order.supplierName} · Invoice {order.vendorInvoiceNumber}</div>
                        {order.invoiceDocumentUrl ? (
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
                        ) : order.stage === 5 ? (
                          <div className="mt-1 text-xs text-amber-700">No invoice document is attached; verify the supplier copy before approving.</div>
                        ) : null}
                        <div className="text-xs text-muted-foreground">Container {order.containerNumber} · {order.totalCrates} crates · {order.totalSlabs} slabs ordered</div>
                      </div>
                      <Stage n={order.stage} label={order.stageLabel} />
                    </div>
                    {nextDenForStage(order.stage) && order.materials.length > 0 && (
                      <div className="rounded-md border border-blue-200 bg-white p-2.5">
                        {order.stage === 5 && (
                          <div className="mb-2 rounded-md bg-amber-50 p-2 text-xs leading-relaxed text-amber-900">
                            Arrival review at 1.0.0. Check the supplier invoice against the material orders before unpacking.
                          </div>
                        )}
                        {order.stage === 5 && (
                          <label htmlFor={`invoice-reviewed-${order.id}`} className="mb-2 flex items-start gap-2 text-xs leading-relaxed text-foreground">
                            <Checkbox
                              id={`invoice-reviewed-${order.id}`}
                              checked={invoiceReviewed[order.id] ?? false}
                              onCheckedChange={(checked) =>
                                setInvoiceReviewed((current) => ({ ...current, [order.id]: checked === true }))
                              }
                            />
                            <span>I reviewed the supplier invoice and confirmed it matches these material orders.</span>
                          </label>
                        )}
                        {order.stage === 6 && order.id > 0 && !order.packingListMapped ? (
                          <Button
                            data-testid={`button-ingest-packing-list-${order.id}`}
                            size="sm"
                            className="w-full"
                            onClick={() => setPackingListOrder(order)}
                          >
                            <Sparkles className="w-4 h-4" />
                            Ingest Supplier Packing List with Claude
                          </Button>
                        ) : (
                          <Button
                            data-testid={`button-advance-order-${order.id}`}
                            size="sm"
                            className="w-full"
                            disabled={advanceContainer.isPending || (order.stage === 5 && !invoiceReviewed[order.id])}
                            onClick={() => advanceOrder(order)}
                          >
                            <ArrowRight className="w-4 h-4" />
                            {order.stage === 5
                              ? "Approve invoice & unpack to 1.0.1"
                              : order.stage === 6
                                ? "Advance mapped bundles to 1.0.2"
                              : `Advance entire order to ${nextDenForStage(order.stage)}`}
                          </Button>
                        )}
                        <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                          {order.stage === 5
                            ? "Approval moves the supplier order and four material orders to Den 1.0.1; each material's bundles and slabs stay nested."
                            : order.stage === 6 && order.id > 0 && !order.packingListMapped
                              ? "Ingest the supplier packing list with Claude to assign bundle_id and slab_id to each item, then report the unpacked bundles and nested slabs in Den 1.0.2."
                              : order.stage === 6
                                ? "Packing-list bundle_id and slab_id assignments are saved. Advance to report the unpacked bundles and nested slabs in Den 1.0.2."
                                : `Moves the parent order, all ${order.materials.length} material orders, and their nested crates and slabs one stage. ${Math.max(0, 5 - order.stage)} ${5 - order.stage === 1 ? "step" : "steps"} to 1.0.0.`}
                        </p>
                      </div>
                    )}
                    <div className="space-y-1">
                      {order.materials.map((material) => (
                        <div key={material.id} className="rounded-md bg-white border border-blue-100 px-2.5 py-2 text-xs">
                          <div className="font-mono font-medium">{material.materialOrderCode}</div>
                          <div className="text-muted-foreground">{material.speciesName} · {material.finishName} · {material.crateCount} crates · {material.slabCount} slabs ordered</div>
                        </div>
                      ))}
                    </div>
                    {order.containerNumber && (
                      <ShipmentDocumentPacket
                        mode="order"
                        containerNumber={order.containerNumber}
                        supplierCode={order.supplierCode}
                        highlightDenStage={selected?.denCode ?? null}
                        compact
                      />
                    )}
                  </div>
                ))}
                {!selected?.orders.length && !selected?.slabs.length ? <Empty title="Den is empty" hint="No orders, bundles, or slabs are assigned to this coordinate." /> : null}
                {isSalesOrderDen ? (
                  salesOrderGroups.map(({ key, quote, slabs: orderSlabs, totalSqFt }) => {
                    const isInvoice = Boolean(
                      quote?.invoiceCode ||
                        selected?.denCode === "2.0.5" ||
                        selected?.denCode.startsWith("2.0.5.") ||
                        selected?.denCode === "2.0.6" ||
                        selected?.denCode.startsWith("2.12."),
                    );
                    const primaryId = quote?.invoiceCode ?? quote?.quoteCode ?? key;
                    const secondaryQuoteId = quote?.invoiceCode ? quote.quoteCode : null;
                    return (
                      <div
                        key={key}
                        data-testid={`den-sales-order-card-${primaryId}`}
                        className="rounded-lg border border-amber-200 bg-amber-50/50 p-3 space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[10px] font-mono uppercase tracking-wider text-amber-800 font-semibold">
                              {isInvoice ? "Sales Invoice" : "Sales Quote"}
                            </div>
                            {quote ? (
                              <Link
                                href={`/quotes/${quote.id}`}
                                className="font-mono text-sm font-bold text-primary hover:underline block truncate"
                              >
                                {primaryId}
                              </Link>
                            ) : (
                              <div className="font-mono text-sm font-bold truncate">{primaryId}</div>
                            )}
                            {secondaryQuoteId && (
                              <div className="font-mono text-[11px] text-muted-foreground">
                                Quote {secondaryQuoteId}
                              </div>
                            )}
                            {quote && (
                              <div className="text-xs text-muted-foreground mt-0.5">
                                {quote.clientName} · Rep {quote.employeeInitials}
                              </div>
                            )}
                          </div>
                          <div className="text-right text-xs font-mono shrink-0">
                            {quote && <div className="font-bold text-sm">{usd(quote.totalAmount)}</div>}
                            <div className="text-muted-foreground">
                              {orderSlabs.length} {orderSlabs.length === 1 ? "nested slab" : "nested slabs"}
                            </div>
                            <div className="text-muted-foreground">{totalSqFt.toFixed(1)} ft²</div>
                          </div>
                        </div>

                        <div className="space-y-2 pl-2 border-l-2 border-amber-300">
                          {orderSlabs.map((s) => {
                            const canMoveSlab = s.movementStage >= 14 && s.movementStage <= 18;
                            const selectedTarget = slabTargets[s.id] ?? "";
                            const showroomOptions = wh2StorefrontDens.filter(
                              (d) => d !== selected?.denCode && !isPhysicalDenOccupied(d),
                            );
                            return (
                              <div
                                key={s.id}
                                data-testid={`den-nested-slab-${s.id}`}
                                className="rounded-md bg-white border border-border p-2.5 space-y-2"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div>
                                    <Qbr value={s.qbrSlabId} href={"/slabs/" + s.id} />
                                    <div className="text-xs text-muted-foreground mt-0.5">
                                      {s.speciesName} · {s.finishName}
                                    </div>
                                  </div>
                                  <div className="text-right text-xs font-mono">
                                    <div className="font-semibold">{usd(s.salesQuotePrice)}</div>
                                    <div className="text-muted-foreground">{s.sqFt.toFixed(1)} ft²</div>
                                  </div>
                                </div>
                                {canMoveSlab && (
                                  <div className="grid grid-cols-[1fr_auto] gap-2">
                                    <Select
                                      value={selectedTarget}
                                      onValueChange={(value) =>
                                        setSlabTargets((cur) => ({ ...cur, [s.id]: value }))
                                      }
                                    >
                                      <SelectTrigger
                                        aria-label={`Destination ${wh2.code} Den for ${s.qbrSlabId}`}
                                        data-testid={`select-slab-den-${s.id}`}
                                        className="h-8 rounded-sm bg-white text-xs min-w-0"
                                      >
                                        <SelectValue placeholder={`Choose ${wh2.code} Den`} />
                                      </SelectTrigger>
                                      <SelectContent className="max-h-72">
                                        <SelectGroup>
                                          <SelectLabel>{wh2.code} Hold-In</SelectLabel>
                                          <SelectItem value="2.0.2">2.0.2 ({wh2.code} Hold-In)</SelectItem>
                                        </SelectGroup>
                                        <SelectGroup>
                                          <SelectLabel>{wh2.code} Storefront Dens (2.1.0 – 2.{wh2.zoneCount}.{wh2.baysPerZone - 1})</SelectLabel>
                                          {showroomOptions.map((denCode) => (
                                            <SelectItem key={denCode} value={denCode}>
                                              {denCode}
                                            </SelectItem>
                                          ))}
                                        </SelectGroup>
                                      </SelectContent>
                                    </Select>
                                    <Button
                                      data-testid={`button-move-slab-${s.id}`}
                                      size="sm"
                                      className="h-8 whitespace-nowrap"
                                      disabled={advanceSlab.isPending || !selectedTarget}
                                      onClick={() => {
                                        if (!selectedTarget) return;
                                        moveSlabToDestination(s, selectedTarget);
                                      }}
                                    >
                                      <ArrowRight className="h-3.5 w-3.5" />
                                      Move slab
                                    </Button>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })
                ) : isUnpackedSlabDen ? (
                  (() => {
                    const renderSlabCard = (s: (typeof sortedSelectedSlabs)[number]) => {
                      const isDraftLocked = selected?.denCode === "2.0.2" && s.activeQuoteId != null;
                      const canMoveSlab = !isDraftLocked && s.movementStage >= 14 && s.movementStage <= 18;
                      const selectedTarget = slabTargets[s.id] ?? "";
                      const showroomOptions = wh2StorefrontDens.filter(
                        (d) => d !== selected?.denCode && !isPhysicalDenOccupied(d),
                      );
                      return (
                        <div key={s.id} data-testid={`den-slab-card-${s.id}`} className="border border-border rounded-lg bg-card p-3 space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <Qbr value={s.qbrSlabId} href={"/slabs/" + s.id} />
                              <div className="text-xs text-muted-foreground mt-0.5">
                                {s.speciesName} · {s.finishName}
                              </div>
                            </div>
                            <div className="text-right text-xs font-mono">
                              <div className="font-semibold">{usd(s.salesQuotePrice)}</div>
                              <div className="text-muted-foreground">{s.sqFt.toFixed(1)} ft²</div>
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <Stage n={s.movementStage} label={s.stageLabel} />
                            {s.activeQuoteCode && (
                              <span className="font-mono text-[10.5px] px-1.5 py-0.5 bg-amber-100 text-amber-900 rounded-sm">
                                Draft {s.activeQuoteCode}
                              </span>
                            )}
                          </div>
                          {isDraftLocked && (
                            <div className="rounded bg-amber-50 border border-amber-200 px-2 py-1.5 text-[11px] text-amber-900">
                              Held by an open Quote Builder draft — unavailable for showroom slotting until the draft is closed or finalized.
                            </div>
                          )}
                          {canMoveSlab && (
                            <div className="grid grid-cols-[1fr_auto] gap-2 pt-1">
                              <Select
                                value={selectedTarget}
                                onValueChange={(value) => setSlabTargets((cur) => ({ ...cur, [s.id]: value }))}
                              >
                                <SelectTrigger
                                  aria-label={`Destination ${wh2.code} Den for ${s.qbrSlabId}`}
                                  data-testid={`select-slab-den-${s.id}`}
                                  className="h-8 rounded-sm bg-white text-xs min-w-0"
                                >
                                  <SelectValue placeholder={`Choose ${wh2.code} Den`} />
                                </SelectTrigger>
                                <SelectContent className="max-h-72">
                                  {selected?.denCode !== "2.0.2" && (
                                    <SelectGroup>
                                      <SelectLabel>{wh2.code} Hold-In</SelectLabel>
                                      <SelectItem value="2.0.2">2.0.2 ({wh2.code} Hold-In)</SelectItem>
                                    </SelectGroup>
                                  )}
                                  <SelectGroup>
                                    <SelectLabel>{wh2.code} Storefront Dens (2.1.0 – 2.{wh2.zoneCount}.{wh2.baysPerZone - 1})</SelectLabel>
                                    {showroomOptions.map((denCode) => (
                                      <SelectItem key={denCode} value={denCode}>{denCode}</SelectItem>
                                    ))}
                                  </SelectGroup>
                                </SelectContent>
                              </Select>
                              <Button
                                data-testid={`button-move-slab-${s.id}`}
                                size="sm"
                                className="h-8 whitespace-nowrap"
                                disabled={advanceSlab.isPending || !selectedTarget}
                                onClick={() => {
                                  if (!selectedTarget) return;
                                  moveSlabToDestination(s, selectedTarget);
                                }}
                              >
                                <ArrowRight className="h-3.5 w-3.5" />
                                Move slab
                              </Button>
                            </div>
                          )}
                        </div>
                      );
                    };

                    if (selected?.denCode === "2.0.2") {
                      const { draftLocked, awaitingBay } = partitionHoldInSlabs(sortedSelectedSlabs);
                      return (
                        <div className="space-y-4">
                          {awaitingBay.length > 0 && (
                            <div className="space-y-2">
                              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                                Priced &amp; Awaiting Showroom Bay ({awaitingBay.length})
                              </div>
                              {awaitingBay.map(renderSlabCard)}
                            </div>
                          )}
                          {draftLocked.length > 0 && (
                            <div className="space-y-2">
                              <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">
                                Locked in Open Sales Draft ({draftLocked.length})
                              </div>
                              {draftLocked.map(renderSlabCard)}
                            </div>
                          )}
                        </div>
                      );
                    }

                    return sortedSelectedSlabs.map(renderSlabCard);
                  })()
                ) : selectedBundleGroups.map(({ bundleId, bundle, slabs: bundleSlabs, totalSqFt, supplierSlabById }) => {
                  const first = bundleSlabs[0];
                  const fallbackBundleId = first?.qbrSlabId.replace(/\.[^.]+$/, "") ?? `Bundle #${bundleId}`;
                  return (
                    <div key={`bundle-${bundleId}`} data-testid={`den-bundle-${bundleId}`} className="border border-border rounded-lg bg-card p-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-mono font-semibold text-sm">{bundle?.qbrBundleId ?? fallbackBundleId}</div>
                          {first && (
                            <div className="text-xs text-muted-foreground">
                              {first.speciesName} · {first.finishName}
                            </div>
                          )}
                          {bundle?.supplierBundleCode && (
                            <div className="font-mono text-[11px] text-muted-foreground">
                              Crate {bundle.supplierBundleCode}
                              {bundle.supplierBlockCode ? ` · Block ${bundle.supplierBlockCode}` : ""}
                            </div>
                          )}
                        </div>
                        <div className="text-right text-xs">
                          <div className="font-medium">{bundleSlabs.length} nested {bundleSlabs.length === 1 ? "slab" : "slabs"}</div>
                          <div className="tnum text-muted-foreground">{totalSqFt.toFixed(1)} ft²</div>
                        </div>
                      </div>
                      {first && <Stage n={first.movementStage} label={first.stageLabel} />}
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
                              <span className="tnum text-muted-foreground shrink-0">{s.sqFt.toFixed(1)} ft²</span>
                            </Link>
                          );
                        })}
                      </div>
                      {bundle && renderBundleMoveControls(bundle)}
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>
      <SupplierPackingListIngestDialog
        open={Boolean(packingListOrder)}
        onOpenChange={(open) => {
          if (!open) setPackingListOrder(null);
        }}
        existingSuppliers={[]}
        lockedInvoice={
          packingListOrder
            ? {
                supplierInvoiceId: packingListOrder.id,
                supplierCode: packingListOrder.supplierCode,
                supplierName: packingListOrder.supplierName,
                vendorInvoiceNumber: packingListOrder.vendorInvoiceNumber,
                containerNumber: packingListOrder.containerNumber,
                orderCode: packingListOrder.orderCode,
              }
            : null
        }
        advanceToDen102
        onCommitted={(saved) => {
          if (saved.movedToDen) {
            setSel((current) => (current ? { ...current, denCode: saved.movedToDen! } : current));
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
