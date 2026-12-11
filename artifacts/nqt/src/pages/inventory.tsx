import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Search, ChevronRight, Container as Ship, Package, Square, Layers, MapPin } from "lucide-react";
import {
  useListContainers, useListBundles, useListSlabs, useListBirthstones, useCreateContainer, useCreateBundle,
  useAdvanceContainerStage, useAdvanceBundleStage, type ContainerInput, type BundleInput,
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

export default function Inventory() {
  const { code } = useOperator();
  const { toast } = useToast();
  const inv = useInvalidateAll();
  const [, nav] = useLocation();
  const [search, setSearch] = useState("");
  const [wh, setWh] = useState("all");
  const whId = wh === "all" ? undefined : Number(wh);
  const containers = useListContainers();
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
  const advC = useAdvanceContainerStage();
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
  const remainingIn102ByContainer = useMemo(() => {
    const counts = new Map<number, number>();
    for (const b of allBundles) {
      if (b.movementStage === 7 && b.denCode === "1.0.2") {
        counts.set(b.containerId, (counts.get(b.containerId) ?? 0) + 1);
      }
    }
    return counts;
  }, [allBundles]);
  const normalizeContainerNumber = (raw: string) =>
    raw.replace(/-\d+$/, "").replace(/[\s-]/g, "");
  const materialOrders = (containers.data ?? []).filter(
    (c) =>
      (whId === undefined || c.whId === whId) &&
      (!q ||
        [normalizeContainerNumber(c.containerNumber), c.containerNumber, c.qbrContainerId, c.birthstoneCode, c.vendorInvoiceNumber]
          .join(" ")
          .toLowerCase()
          .includes(q)),
  );
  const physicalContainers = useMemo(() => {
    const groups = new Map<
      string,
      {
        id: number;
        containerNumber: string;
        vendorInvoiceNumber: string;
        birthstoneCodes: string[];
        materialOrderCodes: string[];
        denCode: string;
        movementStage: number;
        stageLabel: string;
        etaDate: string | null;
        bundleCount: number;
        slabCount: number;
        remainingIn102: number;
      }
    >();
    for (const c of materialOrders) {
      const physical = normalizeContainerNumber(c.containerNumber);
      const key = `${physical}::${c.vendorInvoiceNumber}`;
      const in102 = remainingIn102ByContainer.get(c.id) ?? 0;
      const existing = groups.get(key);
      if (existing) {
        if (c.birthstoneCode && !existing.birthstoneCodes.includes(c.birthstoneCode)) {
          existing.birthstoneCodes.push(c.birthstoneCode);
        }
        if (c.qbrContainerId && !existing.materialOrderCodes.includes(c.qbrContainerId)) {
          existing.materialOrderCodes.push(c.qbrContainerId);
        }
        existing.bundleCount += c.bundleCount;
        existing.slabCount += c.slabCount;
        existing.remainingIn102 += in102;
        if (!existing.etaDate && c.etaDate) existing.etaDate = c.etaDate;
      } else {
        groups.set(key, {
          id: c.id,
          containerNumber: physical,
          vendorInvoiceNumber: c.vendorInvoiceNumber,
          birthstoneCodes: c.birthstoneCode ? [c.birthstoneCode] : [],
          materialOrderCodes: c.qbrContainerId ? [c.qbrContainerId] : [],
          denCode: c.denCode,
          movementStage: c.movementStage,
          stageLabel: c.stageLabel,
          etaDate: c.etaDate ?? null,
          bundleCount: c.bundleCount,
          slabCount: c.slabCount,
          remainingIn102: in102,
        });
      }
    }
    return Array.from(groups.values());
  }, [materialOrders, remainingIn102ByContainer]);
  const bList = allBundles.filter((b) => b.movementStage >= 8 && (!q || [b.qbrBundleId, b.qbrLeftRef, b.birthstoneCode, b.supplierBundleCode ?? ""].join(" ").toLowerCase().includes(q)));

  return (
    <div>
      <div className="flex flex-wrap justify-end gap-2 mb-4">
        <Button data-testid="button-new-bundle" variant="outline" className="rounded-sm bg-card" onClick={() => setBOpen(true)}><Package className="w-4 h-4" />New bundle</Button>
        <Button data-testid="button-new-container" className="rounded-sm" onClick={() => setCOpen(true)}><Plus className="w-4 h-4" />New container order</Button>
      </div>
      <div className="flex flex-col md:flex-row gap-3 mb-4">
        <div className="relative flex-1"><Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" /><Input data-testid="input-search-inventory" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="QBR, Birthstone, container number, Den" className="pl-9 rounded-sm bg-card font-mono text-sm" /></div>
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
          {slabs.isError ? <ErrorState onRetry={() => slabs.refetch()} msg={errMsg(slabs.error)} /> : slabs.isLoading ? <TableSkeleton rows={10} /> : !slabList.length ? <Empty title="No unpacked slabs in this view" hint="Supplier-order slabs appear here after unpacking into a physical HOU Den." /> : (
            <div className="bg-card border border-card-border rounded-sm overflow-x-auto"><table className="w-full text-sm">
              <thead><tr><th className={th}>QBR Slab (right)</th><th className={th}>Birthstone</th><th className={th}>Species · Finish</th><th className={th}>Den</th><th className={th}>Stage</th><th className={th + " text-right"}>Sq ft</th><th className={th + " text-right"}>Quote $</th><th className={th}>Lock</th></tr></thead>
              <tbody>{slabList.map((s) => (
                <tr key={s.id} onClick={() => nav("/slabs/" + s.id)} className={rowCls + " cursor-pointer"} data-testid={"row-slab-" + s.id}>
                  <td className={td}><Qbr value={s.qbrSlabId} /><div className="font-mono text-[10px] text-muted-foreground">R {s.qbrRightRef}</div></td>
                  <td className={td}><Birth code={s.birthstoneCode} /></td>
                  <td className={td}>{s.speciesName}<span className="text-muted-foreground"> · {s.finishName}</span></td>
                  <td className={td}>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Den code={s.denCode} />
                      {resolveLocationTag(s.denCode, s.whId) && (
                        <span className="inline-flex items-center gap-0.5 rounded-sm bg-secondary border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                          <MapPin className="w-2.5 h-2.5" />
                          {resolveLocationTag(s.denCode, s.whId)}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className={td + " max-w-[220px]"}><Stage n={s.movementStage} label={s.stageLabel} /></td>
                  <td className={td + " text-right font-mono"}>{s.sqFt.toFixed(1)}</td>
                  <td className={td + " text-right font-mono"}>{usd(s.salesQuotePrice)}</td>
                  <td className={td}>{s.activeQuoteCode ? <span className="font-mono text-[10.5px] px-1.5 py-0.5 bg-accent/15 text-accent rounded-sm">{s.activeQuoteCode}</span> : <span className="text-muted-foreground text-xs">open</span>}</td>
                </tr>))}</tbody>
            </table></div>
          )}
        </TabsContent>

        <TabsContent value="bundles">
          {bundles.isError ? <ErrorState onRetry={() => bundles.refetch()} msg={errMsg(bundles.error)} /> : bundles.isLoading ? <TableSkeleton /> : !bList.length ? <Empty title="No bundles" hint="Bundles group slabs cut from the same block."><Button className="rounded-sm" onClick={() => setBOpen(true)}>Create bundle</Button></Empty> : (
            <div className="bg-card border border-card-border rounded-sm overflow-x-auto"><table className="w-full text-sm">
              <thead><tr><th className={th}>QBR Bundle</th><th className={th}>Left ref</th><th className={th}>Birthstone</th><th className={th}>Supplier bundle / block</th><th className={th}>Den</th><th className={th}>Stage</th><th className={th + " text-right"}>Slabs</th><th className={th}></th></tr></thead>
              <tbody>{bList.map((b) => (
                <tr key={b.id} className={rowCls} data-testid={"row-bundle-" + b.id}>
                  <td className={td}><Qbr value={b.qbrBundleId} /></td>
                  <td className={td + " font-mono text-[11px]"}>{b.qbrLeftRef}</td>
                  <td className={td}><Birth code={b.birthstoneCode} /></td>
                  <td className={td + " font-mono text-[11px] text-muted-foreground"}>{b.supplierBundleCode ?? "—"} / {b.supplierBlockCode ?? "—"}</td>
                  <td className={td}>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Den code={b.denCode} />
                      {resolveLocationTag(b.denCode, b.whId) && (
                        <span className="inline-flex items-center gap-0.5 rounded-sm bg-secondary border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                          <MapPin className="w-2.5 h-2.5" />
                          {resolveLocationTag(b.denCode, b.whId)}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className={td}><Stage n={b.movementStage} label={b.stageLabel} /></td>
                  <td className={td + " text-right font-mono"}>{b.slabCount}</td>
                  <td className={td + " text-right"}><AdvBtn id={"bundle-" + b.id} pending={advB.isPending} onClick={() => advB.mutate({ id: b.id, data: { performedBy: code } }, { onSuccess: () => ok("Bundle advanced", b.qbrBundleId), onError: fail })} /></td>
                </tr>))}</tbody>
            </table></div>
          )}
        </TabsContent>

        <TabsContent value="materials">
          {containers.isError ? <ErrorState onRetry={() => containers.refetch()} msg={errMsg(containers.error)} /> : containers.isLoading ? <TableSkeleton /> : !materialOrders.length ? <Empty title="No material orders" hint="Upload a supplier invoice or open a container order to create material orders." /> : (
            <div className="bg-card border border-card-border rounded-sm overflow-x-auto"><table className="w-full text-sm">
              <thead><tr><th className={th}>Material Order</th><th className={th}>Container</th><th className={th}>Vendor inv.</th><th className={th}>Birthstone</th><th className={th}>Den</th><th className={th}>Stage</th><th className={th}>ETA</th><th className={th + " text-right"}>Bdl / Slab</th><th className={th}></th></tr></thead>
              <tbody>{materialOrders.map((c) => {
                const in102 = remainingIn102ByContainer.get(c.id) ?? 0;
                const allBundlesUnpacked = c.movementStage === 7 && in102 === 0;
                return (
                <tr key={c.id} className={rowCls} data-testid={"row-material-order-" + c.id}>
                  <td className={td}><Qbr value={c.qbrContainerId} /></td>
                  <td className={td + " font-mono text-xs"}>{normalizeContainerNumber(c.containerNumber)}</td>
                  <td className={td + " font-mono text-[11px] text-muted-foreground"}>{c.vendorInvoiceNumber}</td>
                  <td className={td}><Birth code={c.birthstoneCode} /></td>
                  <td className={td}><Den code={c.denCode} /></td>
                  <td className={td}>{allBundlesUnpacked ? <span className="text-xs font-medium text-emerald-700">Unpacked into Dens</span> : <Stage n={c.movementStage} label={c.stageLabel} />}</td>
                  <td className={td + " text-xs"}>{day(c.etaDate)}</td>
                  <td className={td + " text-right font-mono"}>{c.bundleCount} / {c.slabCount}</td>
                  <td className={td + " text-right"}>
                    {allBundlesUnpacked ? (
                      <span className="text-xs text-muted-foreground">Complete</span>
                    ) : c.movementStage >= 5 && c.movementStage <= 7 ? (
                      <Button data-testid={`button-review-arrival-${c.id}`} variant="outline" size="sm" className="rounded-sm" onClick={() => nav("/warehouse")}>
                        {c.movementStage === 5 ? "Review at 1.0.0" : c.movementStage === 6 ? "Advance at Warehouse" : "Move bundles at Warehouse"}
                      </Button>
                    ) : (
                      <AdvBtn id={"container-" + c.id} pending={advC.isPending} onClick={() => advC.mutate({ id: c.id, data: { performedBy: code } }, { onSuccess: () => ok("Container advanced", c.containerNumber), onError: fail })} />
                    )}
                  </td>
                </tr>);
              })}</tbody>
            </table></div>
          )}
        </TabsContent>

        <TabsContent value="containers">
          {containers.isError ? <ErrorState onRetry={() => containers.refetch()} msg={errMsg(containers.error)} /> : containers.isLoading ? <TableSkeleton /> : !physicalContainers.length ? <Empty title="No containers on the water" hint="Open a container order to start the 1-3-7 chain."><Button className="rounded-sm" onClick={() => setCOpen(true)}>New container order</Button></Empty> : (
            <div className="bg-card border border-card-border rounded-sm overflow-x-auto"><table className="w-full text-sm">
              <thead><tr><th className={th}>Container</th><th className={th}>Vendor inv.</th><th className={th}>Material Orders</th><th className={th}>Birthstones</th><th className={th}>Status</th><th className={th}>ETA</th><th className={th + " text-right"}>Bdl / Slab</th><th className={th}></th></tr></thead>
              <tbody>{physicalContainers.map((c) => {
                const allBundlesUnpacked = c.movementStage === 7 && c.remainingIn102 === 0;
                return (
                <tr key={c.id} className={rowCls} data-testid={"row-container-" + c.id}>
                  <td className={td + " font-mono font-semibold whitespace-nowrap"}>{c.containerNumber}</td>
                  <td className={td + " font-mono text-[11px] text-muted-foreground whitespace-nowrap"}>{c.vendorInvoiceNumber}</td>
                  <td className={td + " font-mono text-xs"}>{c.materialOrderCodes.length}</td>
                  <td className={td}><div className="flex flex-wrap gap-1">{c.birthstoneCodes.map((bs) => <Birth key={bs} code={bs} />)}</div></td>
                  <td className={td}>{allBundlesUnpacked ? <span className="text-xs font-medium text-emerald-700">Unpacked into Dens</span> : <Stage n={c.movementStage} label={c.stageLabel} />}</td>
                  <td className={td + " text-xs whitespace-nowrap"}>{day(c.etaDate)}</td>
                  <td className={td + " text-right font-mono whitespace-nowrap"}>{c.bundleCount} / {c.slabCount}</td>
                  <td className={td + " text-right"}>
                    {allBundlesUnpacked ? (
                      <span className="text-xs text-muted-foreground">Complete</span>
                    ) : c.movementStage >= 5 && c.movementStage <= 7 ? (
                      <Button data-testid={`button-review-container-${c.id}`} variant="outline" size="sm" className="rounded-sm" onClick={() => nav("/warehouse")}>
                        {c.movementStage === 5 ? "Review at 1.0.0" : c.movementStage === 6 ? "Advance at Warehouse" : "Move bundles at Warehouse"}
                      </Button>
                    ) : (
                      <AdvBtn id={"physical-container-" + c.id} pending={advC.isPending} onClick={() => advC.mutate({ id: c.id, data: { performedBy: code } }, { onSuccess: () => ok("Container advanced", c.containerNumber), onError: fail })} />
                    )}
                  </td>
                </tr>);
              })}</tbody>
            </table></div>
          )}
        </TabsContent>
      </Tabs>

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
            <Button data-testid="button-submit-container" className="rounded-sm" disabled={createC.isPending || !cf.birthstoneId || !cf.containerNumber || !cf.vendorInvoiceNumber}
              onClick={() => createC.mutate({ data: { ...cf, etaDate: cf.etaDate || undefined, performedBy: code } }, { onSuccess: (c) => { setCOpen(false); ok("Container order opened", c.containerNumber); }, onError: fail })}>{createC.isPending ? "Opening" : "Open order"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={bOpen} onOpenChange={setBOpen}>
        <DialogContent className="rounded-sm max-w-md">
          <DialogHeader><DialogTitle className="font-display text-2xl">New bundle</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label className="text-[10px] font-mono uppercase">Container</Label>
              <Select value={bf.containerId ? String(bf.containerId) : ""} onValueChange={(v) => setBf({ ...bf, containerId: Number(v) })}>
                <SelectTrigger data-testid="select-container" className="rounded-sm"><SelectValue placeholder="Choose container" /></SelectTrigger>
                <SelectContent>{(containers.data ?? []).map((c) => <SelectItem key={c.id} value={String(c.id)}><span className="font-mono text-xs">{c.containerNumber}</span> <span className="text-muted-foreground text-xs">{c.birthstoneCode}</span></SelectItem>)}</SelectContent>
              </Select></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label className="text-[10px] font-mono uppercase">Supplier bundle</Label><Input data-testid="input-supplier-bundle" className="font-mono rounded-sm" value={bf.supplierBundleCode} onChange={(e) => setBf({ ...bf, supplierBundleCode: e.target.value })} /></div>
              <div><Label className="text-[10px] font-mono uppercase">Supplier block</Label><Input data-testid="input-supplier-block" className="font-mono rounded-sm" value={bf.supplierBlockCode} onChange={(e) => setBf({ ...bf, supplierBlockCode: e.target.value })} /></div>
            </div>
            <div><Label className="text-[10px] font-mono uppercase">Slab count (1-20)</Label><Input data-testid="input-slab-count" type="number" min={1} max={20} className="font-mono rounded-sm" value={bf.slabCount} onChange={(e) => setBf({ ...bf, slabCount: Number(e.target.value) })} /></div>
          </div>
          <DialogFooter><Button variant="outline" className="rounded-sm" onClick={() => setBOpen(false)}>Cancel</Button>
            <Button data-testid="button-submit-bundle" className="rounded-sm" disabled={createB.isPending || !bf.containerId}
              onClick={() => createB.mutate({ data: { ...bf, supplierBundleCode: bf.supplierBundleCode || undefined, supplierBlockCode: bf.supplierBlockCode || undefined, performedBy: code } }, { onSuccess: (b) => { setBOpen(false); ok("Bundle created", b.qbrBundleId); }, onError: fail })}>{createB.isPending ? "Creating" : "Create bundle"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
