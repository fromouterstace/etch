import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Search, ChevronRight, Container as Ship, Package, Square, Layers, MapPin } from "lucide-react";
import {
  useListContainers, useListPhysicalContainers, useListBundles, useListSlabs, useListBirthstones, useCreateContainer, useCreateBundle,
  useAdvancePhysicalContainerStage, useAdvanceBundleStage, type Birthstone, type Bundle, type BundleInput, type Container, type ContainerInput, type PhysicalContainer, type Slab,
} from "@workspace/api-client-react";
import { Empty, ErrorState, TableSkeleton, Den, Qbr, Stage, Birth, th, td, rowCls } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useOperator } from "@/lib/operator";
import { useInvalidateAll } from "@/lib/invalidate";
import { PHASES, day, usd, errMsg } from "@/lib/fmt";
import { useLocation } from "wouter";

function WhFilter({ v, set }: { v: string; set: (s: string) => void }) {
  return (
    <Select value={v} onValueChange={set}>
      <SelectTrigger data-testid="select-warehouse" className="w-[170px] rounded-sm bg-card font-mono text-xs"><SelectValue /></SelectTrigger>
      <SelectContent><SelectItem value="all">All warehouses</SelectItem>{PHASES.map((p) => <SelectItem key={p.id} value={String(p.id)}>{p.long}</SelectItem>)}</SelectContent>
    </Select>
  );
}

function AdvBtn({ onClick, pending, id }: { onClick: () => void; pending: boolean; id: string }) {
  return <button data-testid={"button-advance-" + id} disabled={pending} onClick={(e) => { e.stopPropagation(); onClick(); }} className="inline-flex items-center gap-1 text-[11px] font-mono px-2 py-1 border border-primary/40 text-primary rounded-sm hover:bg-primary hover:text-primary-foreground transition-colors disabled:opacity-40">+1 <ChevronRight className="w-3 h-3" /></button>;
}

type ContainerRow = Container;
type BundleRow = Bundle;
type SlabRow = Slab;
type PhysicalContainerRow = PhysicalContainer & {
  remainingIn102: number;
};
type InventoryMaterialOrderRow = PhysicalContainer["materialOrders"][number] & {
  physicalContainer: PhysicalContainerRow;
};

function getWarehouseStageLabel(movementStage: number): string {
  if (movementStage === 5) return "Review at 1.0.0";
  if (movementStage === 6) return "Advance at Warehouse";
  return "Move bundles at Warehouse";
}

function InventorySlabsTab({
  slabs,
  slabList,
  resolveLocationTag,
  onNavigate,
}: {
  slabs: ReturnType<typeof useListSlabs>;
  slabList: SlabRow[];
  resolveLocationTag: (denCode: string, whId: number) => string | null;
  onNavigate: (path: string) => void;
}) {
  if (slabs.isError) return <ErrorState onRetry={() => slabs.refetch()} msg={errMsg(slabs.error)} />;
  if (slabs.isLoading) return <TableSkeleton rows={10} />;
  if (!slabList.length) return <Empty title="No unpacked slabs in this view" hint="Supplier-order slabs appear here after unpacking into a physical Site 1 Warehouse Den." />;
  return (
    <div className="bg-card border border-card-border rounded-sm overflow-x-auto"><table className="w-full text-sm">
      <thead><tr><th className={th}>QBR Slab (right)</th><th className={th}>Birthstone</th><th className={th}>Species · Finish</th><th className={th}>Den</th><th className={th}>Stage</th><th className={th + " text-right"}>Sq ft</th><th className={th + " text-right"}>Quote $</th><th className={th}>Lock</th></tr></thead>
      <tbody>{slabList.map((s) => {
        const tag = resolveLocationTag(s.denCode, s.whId);
        return (
          <tr key={s.id} onClick={() => onNavigate("/slabs/" + s.id)} className={rowCls + " cursor-pointer"} data-testid={"row-slab-" + s.id}>
            <td className={td}><Qbr value={s.qbrSlabId} /><div className="font-mono text-[10px] text-muted-foreground">R {s.qbrRightRef}</div></td>
            <td className={td}><Birth code={s.birthstoneCode} /></td>
            <td className={td}>{s.speciesName}<span className="text-muted-foreground"> · {s.finishName}</span></td>
            <td className={td}>
              <div className="flex flex-wrap items-center gap-1.5">
                <Den code={s.denCode} />
                {tag && <span className="inline-flex items-center gap-0.5 rounded-sm bg-secondary border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"><MapPin className="w-2.5 h-2.5" />{tag}</span>}
              </div>
            </td>
            <td className={td + " max-w-[220px]"}><Stage n={s.movementStage} label={s.stageLabel} /></td>
            <td className={td + " text-right font-mono"}>{s.sqFt.toFixed(1)}</td>
            <td className={td + " text-right font-mono"}>{usd(s.salesQuotePrice)}</td>
            <td className={td}>{s.activeQuoteCode ? <span className="font-mono text-[10.5px] px-1.5 py-0.5 bg-accent/15 text-accent rounded-sm">{s.activeQuoteCode}</span> : <span className="text-muted-foreground text-xs">open</span>}</td>
          </tr>
        );
      })}</tbody>
    </table></div>
  );
}

function InventoryBundlesTab({
  bundles,
  bList,
  resolveLocationTag,
  advPending,
  onCreateOpen,
  onAdvanceBundle,
}: {
  bundles: ReturnType<typeof useListBundles>;
  bList: BundleRow[];
  resolveLocationTag: (denCode: string, whId: number) => string | null;
  advPending: boolean;
  onCreateOpen: () => void;
  onAdvanceBundle: (b: BundleRow) => void;
}) {
  if (bundles.isError) return <ErrorState onRetry={() => bundles.refetch()} msg={errMsg(bundles.error)} />;
  if (bundles.isLoading) return <TableSkeleton />;
  if (!bList.length) return <Empty title="No bundles" hint="Bundles group slabs cut from the same block."><Button className="rounded-sm" onClick={onCreateOpen}>Create bundle</Button></Empty>;
  return (
    <div className="bg-card border border-card-border rounded-sm overflow-x-auto"><table className="w-full text-sm">
      <thead><tr><th className={th}>QBR Bundle</th><th className={th}>Left ref</th><th className={th}>Birthstone</th><th className={th}>Supplier bundle / block</th><th className={th}>Den</th><th className={th}>Stage</th><th className={th + " text-right"}>Slabs</th><th className={th}></th></tr></thead>
      <tbody>{bList.map((b) => {
        const tag = resolveLocationTag(b.denCode, b.whId);
        return (
          <tr key={b.id} className={rowCls} data-testid={"row-bundle-" + b.id}>
            <td className={td}><Qbr value={b.qbrBundleId} /></td>
            <td className={td + " font-mono text-[11px]"}>{b.qbrLeftRef}</td>
            <td className={td}><Birth code={b.birthstoneCode} /></td>
            <td className={td + " font-mono text-[11px] text-muted-foreground"}>{b.supplierBundleCode ?? "—"} / {b.supplierBlockCode ?? "—"}</td>
            <td className={td}>
              <div className="flex flex-wrap items-center gap-1.5">
                <Den code={b.denCode} />
                {tag && <span className="inline-flex items-center gap-0.5 rounded-sm bg-secondary border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"><MapPin className="w-2.5 h-2.5" />{tag}</span>}
              </div>
            </td>
            <td className={td}><Stage n={b.movementStage} label={b.stageLabel} /></td>
            <td className={td + " text-right font-mono"}>{b.slabCount}</td>
            <td className={td + " text-right"}><AdvBtn id={"bundle-" + b.id} pending={advPending} onClick={() => onAdvanceBundle(b)} /></td>
          </tr>
        );
      })}</tbody>
    </table></div>
  );
}

function InventoryMaterialOrdersTab({
  inventory,
  materialOrders,
  advPending,
  onWarehouseNav,
  onAdvanceContainer,
}: {
  inventory: ReturnType<typeof useListPhysicalContainers>;
  materialOrders: InventoryMaterialOrderRow[];
  advPending: boolean;
  onWarehouseNav: () => void;
  onAdvanceContainer: (id: number, containerId: string) => void;
}) {
  if (inventory.isError) return <ErrorState onRetry={() => inventory.refetch()} msg={errMsg(inventory.error)} />;
  if (inventory.isLoading) return <TableSkeleton />;
  if (!materialOrders.length) return <Empty title="No material orders" hint="Upload a supplier invoice or open a container order to create material orders." />;
  return (
    <div className="bg-card border border-card-border rounded-sm overflow-x-auto"><table className="w-full text-sm">
      <thead><tr><th className={th}>Material Order</th><th className={th}>Container</th><th className={th}>Supplier</th><th className={th}>Material</th><th className={th}>Den</th><th className={th}>Stage</th><th className={th}>ETA</th><th className={th + " text-right"}>Bdl / Slab</th><th className={th}></th></tr></thead>
      <tbody>{materialOrders.map((row) => {
        const { physicalContainer, ...material } = row;
        const allBundlesUnpacked = physicalContainer.movementStage === 7
          && physicalContainer.remainingIn102 === 0;
        return (
          <tr key={material.rowId} className={rowCls} data-testid={"row-material-order-" + material.rowId}>
            <td className={td}><Qbr value={material.materialOrderId} /></td>
            <td className={td + " font-mono text-xs"}>{physicalContainer.containerId}</td>
            <td className={td + " text-xs"}>{material.supplierName}<span className="font-mono text-muted-foreground"> · {material.stoneSupplierId}</span></td>
            <td className={td + " text-xs"}>{material.materialName}<span className="font-mono text-muted-foreground"> · {material.materialCode}</span></td>
            <td className={td}><Den code={physicalContainer.denCode} /></td>
            <td className={td}>{allBundlesUnpacked ? <span className="text-xs font-medium text-emerald-700">Unpacked into Dens</span> : <Stage n={physicalContainer.movementStage} label={physicalContainer.stageLabel} />}</td>
            <td className={td + " text-xs"}>{day(physicalContainer.etaDate)}</td>
            <td className={td + " text-right font-mono"}>{material.bundleCount} / {material.slabCount}</td>
            <td className={td + " text-right"}>
              {allBundlesUnpacked ? (
                <span className="text-xs text-muted-foreground">Complete</span>
              ) : physicalContainer.movementStage >= 5 && physicalContainer.movementStage <= 7 ? (
                <Button data-testid={`button-review-arrival-${material.rowId}`} variant="outline" size="sm" className="rounded-sm" onClick={onWarehouseNav}>
                  {getWarehouseStageLabel(physicalContainer.movementStage)}
                </Button>
              ) : (
                <AdvBtn
                  id={"material-order-" + material.rowId}
                  pending={advPending}
                  onClick={() => onAdvanceContainer(physicalContainer.rowId, physicalContainer.containerId)}
                />
              )}
            </td>
          </tr>
        );
      })}</tbody>
    </table></div>
  );
}

function InventoryPhysicalContainersTab({
  inventory,
  physicalContainers,
  advPending,
  onCreateOpen,
  onWarehouseNav,
  onAdvanceContainer,
}: {
  inventory: ReturnType<typeof useListPhysicalContainers>;
  physicalContainers: PhysicalContainerRow[];
  advPending: boolean;
  onCreateOpen: () => void;
  onWarehouseNav: () => void;
  onAdvanceContainer: (id: number, containerId: string) => void;
}) {
  if (inventory.isError) return <ErrorState onRetry={() => inventory.refetch()} msg={errMsg(inventory.error)} />;
  if (inventory.isLoading) return <TableSkeleton />;
  if (!physicalContainers.length) return <Empty title="No containers on the water" hint="Open a container order to start the 1-3-7 chain."><Button className="rounded-sm" onClick={onCreateOpen}>New container order</Button></Empty>;
  return (
    <div className="bg-card border border-card-border rounded-sm overflow-x-auto"><table className="w-full text-sm">
      <thead><tr><th className={th}>Physical Container</th><th className={th}>Vendor inv.</th><th className={th}>Material Orders</th><th className={th}>Materials</th><th className={th}>Status</th><th className={th}>ETA</th><th className={th + " text-right"}>Bdl / Slab</th><th className={th}></th></tr></thead>
      <tbody>{physicalContainers.map((c) => {
        const allBundlesUnpacked = c.movementStage === 7 && c.remainingIn102 === 0;
        return (
          <tr key={c.rowId} className={rowCls} data-testid={"row-container-" + c.rowId}>
            <td className={td + " font-mono font-semibold whitespace-nowrap"}>{c.containerId}</td>
            <td className={td + " font-mono text-[11px] text-muted-foreground whitespace-nowrap"}>{c.vendorInvoiceNumber}</td>
            <td className={td + " font-mono text-xs"}>{c.materialOrders.length}</td>
            <td className={td + " text-xs"}>{c.materialOrders.map((material) => material.materialName).join(", ") || "—"}</td>
            <td className={td}>{allBundlesUnpacked ? <span className="text-xs font-medium text-emerald-700">Unpacked into Dens</span> : <Stage n={c.movementStage} label={c.stageLabel} />}</td>
            <td className={td + " text-xs whitespace-nowrap"}>{day(c.etaDate)}</td>
            <td className={td + " text-right font-mono whitespace-nowrap"}>{c.bundleCount} / {c.slabCount}</td>
            <td className={td + " text-right"}>
              {allBundlesUnpacked ? (
                <span className="text-xs text-muted-foreground">Complete</span>
              ) : c.movementStage >= 5 && c.movementStage <= 7 ? (
                <Button data-testid={`button-review-container-${c.rowId}`} variant="outline" size="sm" className="rounded-sm" onClick={onWarehouseNav}>
                  {getWarehouseStageLabel(c.movementStage)}
                </Button>
              ) : (
                <AdvBtn id={"physical-container-" + c.rowId} pending={advPending} onClick={() => onAdvanceContainer(c.rowId, c.containerId)} />
              )}
            </td>
          </tr>
        );
      })}</tbody>
    </table></div>
  );
}

function InventoryCreateDialogs({
  cOpen,
  setCOpen,
  cf,
  setCf,
  stones,
  code,
  createCPending,
  onCreateContainer,
  bOpen,
  setBOpen,
  bf,
  setBf,
  containersList,
  createBPending,
  onCreateBundle,
}: {
  cOpen: boolean;
  setCOpen: (v: boolean) => void;
  cf: ContainerInput;
  setCf: (v: ContainerInput) => void;
  stones: Birthstone[];
  code: string;
  createCPending: boolean;
  onCreateContainer: () => void;
  bOpen: boolean;
  setBOpen: (v: boolean) => void;
  bf: BundleInput;
  setBf: (v: BundleInput) => void;
  containersList: ContainerRow[];
  createBPending: boolean;
  onCreateBundle: () => void;
}) {
  return (
    <>
      <Dialog open={cOpen} onOpenChange={setCOpen}>
        <DialogContent className="rounded-sm max-w-lg">
          <DialogHeader><DialogTitle className="font-display text-2xl">New container order</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div><Label className="text-[10px] font-mono uppercase">Container #</Label><Input data-testid="input-container-number" className="font-mono rounded-sm" value={cf.containerNumber} onChange={(e) => setCf({ ...cf, containerNumber: e.target.value.toUpperCase() })} placeholder="MSKU4471029" /></div>
            <div><Label className="text-[10px] font-mono uppercase">Vendor invoice</Label><Input data-testid="input-vendor-invoice" className="font-mono rounded-sm" value={cf.vendorInvoiceNumber} onChange={(e) => setCf({ ...cf, vendorInvoiceNumber: e.target.value })} /></div>
            <div className="col-span-2"><Label className="text-[10px] font-mono uppercase">Birthstone</Label>
              <Select value={cf.birthstoneId ? String(cf.birthstoneId) : ""} onValueChange={(v) => setCf({ ...cf, birthstoneId: Number(v) })}>
                <SelectTrigger data-testid="select-birthstone" className="rounded-sm"><SelectValue placeholder="Choose material" /></SelectTrigger>
                <SelectContent>{stones.map((b) => <SelectItem key={b.id} value={String(b.id)}><span className="font-mono text-xs mr-2">{b.birthstoneCode}</span>{b.stoneSpeciesName}</SelectItem>)}</SelectContent>
              </Select></div>
            <div><Label className="text-[10px] font-mono uppercase">Bundles (1-12)</Label><Input data-testid="input-bundle-count" type="number" min={1} max={12} className="font-mono rounded-sm" value={cf.bundleCount} onChange={(e) => setCf({ ...cf, bundleCount: Number(e.target.value) })} /></div>
            <div><Label className="text-[10px] font-mono uppercase">Slabs / bundle (1-20)</Label><Input data-testid="input-slabs-per-bundle" type="number" min={1} max={20} className="font-mono rounded-sm" value={cf.slabsPerBundle} onChange={(e) => setCf({ ...cf, slabsPerBundle: Number(e.target.value) })} /></div>
            <div className="col-span-2"><Label className="text-[10px] font-mono uppercase">ETA</Label><Input data-testid="input-eta" type="date" className="rounded-sm" value={cf.etaDate} onChange={(e) => setCf({ ...cf, etaDate: e.target.value })} /></div>
            <div className="col-span-2 font-mono text-[11px] text-muted-foreground">Seeds {cf.bundleCount * cf.slabsPerBundle} slabs in Den 0 · logged by {code}</div>
          </div>
          <DialogFooter><Button variant="outline" className="rounded-sm" onClick={() => setCOpen(false)}>Cancel</Button>
            <Button data-testid="button-submit-container" className="rounded-sm" disabled={createCPending || !cf.birthstoneId || !cf.containerNumber || !cf.vendorInvoiceNumber} onClick={onCreateContainer}>{createCPending ? "Opening" : "Open order"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={bOpen} onOpenChange={setBOpen}>
        <DialogContent className="rounded-sm max-w-md">
          <DialogHeader><DialogTitle className="font-display text-2xl">New bundle</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label className="text-[10px] font-mono uppercase">Container</Label>
              <Select value={bf.containerId ? String(bf.containerId) : ""} onValueChange={(v) => setBf({ ...bf, containerId: Number(v) })}>
                <SelectTrigger data-testid="select-container" className="rounded-sm"><SelectValue placeholder="Choose container" /></SelectTrigger>
                <SelectContent>{containersList.map((c) => <SelectItem key={c.id} value={String(c.id)}><span className="font-mono text-xs">{c.containerNumber}</span> <span className="text-muted-foreground text-xs">{c.birthstoneCode}</span></SelectItem>)}</SelectContent>
              </Select></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label className="text-[10px] font-mono uppercase">Supplier bundle</Label><Input data-testid="input-supplier-bundle" className="font-mono rounded-sm" value={bf.supplierBundleCode} onChange={(e) => setBf({ ...bf, supplierBundleCode: e.target.value })} /></div>
              <div><Label className="text-[10px] font-mono uppercase">Supplier block</Label><Input data-testid="input-supplier-block" className="font-mono rounded-sm" value={bf.supplierBlockCode} onChange={(e) => setBf({ ...bf, supplierBlockCode: e.target.value })} /></div>
            </div>
            <div><Label className="text-[10px] font-mono uppercase">Slab count (1-20)</Label><Input data-testid="input-slab-count" type="number" min={1} max={20} className="font-mono rounded-sm" value={bf.slabCount} onChange={(e) => setBf({ ...bf, slabCount: Number(e.target.value) })} /></div>
          </div>
          <DialogFooter><Button variant="outline" className="rounded-sm" onClick={() => setBOpen(false)}>Cancel</Button>
            <Button data-testid="button-submit-bundle" className="rounded-sm" disabled={createBPending || !bf.containerId} onClick={onCreateBundle}>{createBPending ? "Creating" : "Create bundle"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export default function Inventory() {
  const { code } = useOperator();
  const { toast } = useToast();
  const inv = useInvalidateAll();
  const [, nav] = useLocation();
  const [search, setSearch] = useState("");
  const [wh, setWh] = useState("all");
  const whId = wh === "all" ? undefined : Number(wh);
  const legacyContainers = useListContainers();
  const canonicalInventory = useListPhysicalContainers();
  const bundles = useListBundles(whId === undefined ? undefined : { warehouseId: whId });
  const slabs = useListSlabs({ search: search || undefined, warehouseId: whId });
  const { data: stones = [] } = useListBirthstones();
  const { data: facilitiesData } = useQuery<{
    facilities: Array<{ id: number; whId: number; siteKey: string; code: string; name: string }>;
  }>({
    queryKey: ["org-facilities"],
    queryFn: async () => {
      const res = await fetch(`${import.meta.env.BASE_URL.replace(/\/$/, "")}/api/settings/facilities`, { credentials: "include" });
      if (!res.ok) return { facilities: [] };
      return (await res.json()) as {
        facilities: Array<{ id: number; whId: number; siteKey: string; code: string; name: string }>;
      };
    },
  });
  const resolveLocationTag = (denCode: string, rowWhId: number): string | null => {
    const list = facilitiesData?.facilities ?? [];
    if (list.length === 0) return null;
    const prefix = denCode.split(".")[0]?.toUpperCase() ?? "";
    const exact = list.find((f) => f.siteKey.toUpperCase() === prefix);
    if (exact) return `Site ${exact.siteKey} · ${exact.code}`;
    const fallback = list.find((f) => f.whId === rowWhId);
    return fallback ? `Site ${fallback.siteKey} · ${fallback.code}` : null;
  };
  const advC = useAdvancePhysicalContainerStage();
  const advB = useAdvanceBundleStage();
  const createC = useCreateContainer();
  const createB = useCreateBundle();
  const [cOpen, setCOpen] = useState(false);
  const [bOpen, setBOpen] = useState(false);
  const [cf, setCf] = useState<ContainerInput>({ containerNumber: "", vendorInvoiceNumber: "", birthstoneId: 0, bundleCount: 2, slabsPerBundle: 6, etaDate: "" });
  const [bf, setBf] = useState<BundleInput>({ containerId: 0, slabCount: 6, supplierBundleCode: "", supplierBlockCode: "" });
  const ok = (t: string, d?: string) => { inv(); toast({ title: t, description: d }); };
  const fail = (e: unknown) => toast({ title: "Action refused", description: errMsg(e), variant: "destructive" });
  const q = search.toLowerCase();
  const slabList = (slabs.data ?? []).filter((s) => s.movementStage >= 8);
  const allBundles = bundles.data ?? [];
  const remainingIn102ByMaterialOrder = useMemo(() => {
    const counts = new Map<number, number>();
    for (const b of allBundles) {
      if (b.movementStage === 7 && b.denCode === "1.0.2" && b.materialOrderRowId != null) {
        counts.set(b.materialOrderRowId, (counts.get(b.materialOrderRowId) ?? 0) + 1);
      }
    }
    return counts;
  }, [allBundles]);
  const { materialOrders, physicalContainers } = useMemo(() => {
    const rows = (canonicalInventory.data ?? [])
      .filter((container) => container.status === 1 && (whId === undefined || container.whId === whId))
      .map((container): PhysicalContainerRow => ({
        ...container,
        remainingIn102: container.materialOrders.reduce(
          (total, material) => total + (remainingIn102ByMaterialOrder.get(material.rowId) ?? 0),
          0,
        ),
      }));
    const matchesSearch = (value: string) => !q || value.toLowerCase().includes(q);
    return {
      physicalContainers: rows.filter((container) => matchesSearch([
        container.containerId,
        container.vendorInvoiceNumber,
        ...container.materialOrders.flatMap((material) => [
          material.materialOrderId,
          material.materialOrderCode,
          material.materialCode,
          material.materialName,
          material.supplierName,
          material.stoneSupplierId,
        ]),
      ].join(" "))),
      materialOrders: rows.flatMap((physicalContainer) =>
        physicalContainer.materialOrders
          .map((material) => ({ ...material, physicalContainer }))
          .filter((material) => matchesSearch([
            material.materialOrderId,
            material.materialOrderCode,
            material.materialCode,
            material.materialName,
            material.materialDescription,
            material.supplierName,
            material.stoneSupplierId,
            material.physicalContainer.containerId,
            material.physicalContainer.vendorInvoiceNumber,
          ].join(" "))),
      ),
    };
  }, [canonicalInventory.data, whId, q, remainingIn102ByMaterialOrder]);
  const bList = allBundles.filter((b) => b.movementStage >= 8 && (!q || [b.qbrBundleId, b.qbrLeftRef, b.birthstoneCode, b.supplierBundleCode ?? ""].join(" ").toLowerCase().includes(q)));

  return (
    <div>
      <div className="flex flex-wrap justify-end gap-2 mb-4">
        <Button data-testid="button-new-bundle" variant="outline" className="rounded-sm bg-card" onClick={() => setBOpen(true)}><Package className="w-4 h-4" />New bundle</Button>
        <Button data-testid="button-new-container" className="rounded-sm" onClick={() => setCOpen(true)}><Plus className="w-4 h-4" />New container order</Button>
      </div>
      <div className="flex flex-col md:flex-row gap-3 mb-4">
        <div className="relative flex-1"><Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" /><Input data-testid="input-search-inventory" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Material Code, Material Order, container, Den" className="pl-9 rounded-sm bg-card font-mono text-sm" /></div>
        <WhFilter v={wh} set={setWh} />
      </div>
      <Tabs defaultValue="slabs">
        <TabsList className="rounded-sm bg-foreground/[0.06] mb-3">
          <TabsTrigger value="slabs" data-testid="tab-slabs" className="rounded-sm gap-1.5"><Square className="w-3.5 h-3.5" />Slabs <span className="font-mono text-[10px] opacity-60">{slabList.length || ""}</span></TabsTrigger>
          <TabsTrigger value="bundles" data-testid="tab-bundles" className="rounded-sm gap-1.5"><Package className="w-3.5 h-3.5" />Bundles <span className="font-mono text-[10px] opacity-60">{bList.length || ""}</span></TabsTrigger>
          <TabsTrigger value="materials" data-testid="tab-material-orders" className="rounded-sm gap-1.5"><Layers className="w-3.5 h-3.5" />Material Orders <span className="font-mono text-[10px] opacity-60">{materialOrders.length || ""}</span></TabsTrigger>
          <TabsTrigger value="containers" data-testid="tab-containers" className="rounded-sm gap-1.5"><Ship className="w-3.5 h-3.5" />Containers <span className="font-mono text-[10px] opacity-60">{physicalContainers.length || ""}</span></TabsTrigger>
        </TabsList>

        <TabsContent value="slabs">
          <InventorySlabsTab slabs={slabs} slabList={slabList} resolveLocationTag={resolveLocationTag} onNavigate={nav} />
        </TabsContent>

        <TabsContent value="bundles">
          <InventoryBundlesTab
            bundles={bundles}
            bList={bList}
            resolveLocationTag={resolveLocationTag}
            advPending={advB.isPending}
            onCreateOpen={() => setBOpen(true)}
            onAdvanceBundle={(b) => advB.mutate({ id: b.id, data: { performedBy: code } }, { onSuccess: () => ok("Bundle advanced", b.qbrBundleId), onError: fail })}
          />
        </TabsContent>

        <TabsContent value="materials">
          <InventoryMaterialOrdersTab
            inventory={canonicalInventory}
            materialOrders={materialOrders}
            advPending={advC.isPending}
            onWarehouseNav={() => nav("/warehouse")}
            onAdvanceContainer={(id, num) => advC.mutate({ id, data: { performedBy: code } }, { onSuccess: () => ok("Physical container advanced", num), onError: fail })}
          />
        </TabsContent>

        <TabsContent value="containers">
          <InventoryPhysicalContainersTab
            inventory={canonicalInventory}
            physicalContainers={physicalContainers}
            advPending={advC.isPending}
            onCreateOpen={() => setCOpen(true)}
            onWarehouseNav={() => nav("/warehouse")}
            onAdvanceContainer={(id, num) => advC.mutate({ id, data: { performedBy: code } }, { onSuccess: () => ok("Physical container advanced", num), onError: fail })}
          />
        </TabsContent>
      </Tabs>

      <InventoryCreateDialogs
        cOpen={cOpen}
        setCOpen={setCOpen}
        cf={cf}
        setCf={setCf}
        stones={stones}
        code={code}
        createCPending={createC.isPending}
        onCreateContainer={() => createC.mutate({ data: { ...cf, etaDate: cf.etaDate || undefined, performedBy: code } }, { onSuccess: (c) => { setCOpen(false); ok("Container order opened", c.containerNumber); }, onError: fail })}
        bOpen={bOpen}
        setBOpen={setBOpen}
        bf={bf}
        setBf={setBf}
        containersList={legacyContainers.data ?? []}
        createBPending={createB.isPending}
        onCreateBundle={() => createB.mutate({ data: { ...bf, supplierBundleCode: bf.supplierBundleCode || undefined, supplierBlockCode: bf.supplierBlockCode || undefined, performedBy: code } }, { onSuccess: (b) => { setBOpen(false); ok("Bundle created", b.qbrBundleId); }, onError: fail })}
      />
    </div>
  );
}
