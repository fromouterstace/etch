import { useMemo, useState } from "react";
import { Link } from "wouter";
import { Grid3x3, LayoutDashboard, BarChart3, RotateCw, Filter, Package, Search } from "lucide-react";
import { useGetDenMap, getGetDenMapQueryKey, useListBirthstones, useGetDashboardSummary, useListSlabs, getListSlabsQueryKey, type DenSlotSummary } from "@workspace/api-client-react";
import { PageHeader, Panel, Qbr, Den, Stage, Birth, ErrorState, TableSkeleton, Empty, th, td, rowCls } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { FACILITIES } from "@/lib/dens";
import { errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";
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
  const [sel, setSel] = useState<DenSlotSummary | null>(null);
  const map = useMemo(() => {
    const m = new Map<string, DenSlotSummary>();
    (data?.slots ?? []).forEach((s) => { const slabs = supplier === "all" ? s.slabs : s.slabs.filter((x) => supplierCodes.has(x.birthstoneCode)); m.set(s.denCode, { ...s, slabs, slabCount: supplier === "all" ? s.slabCount : slabs.length }); });
    return m;
  }, [data, supplier, supplierCodes]);
  const known = new Set(FACILITIES.flatMap((f) => f.zones.flatMap((z) => z.codes)));
  const virtual = Array.from(map.values()).filter((s) => !known.has(s.denCode));
  const open = (code: string) => setSel(map.get(code) ?? { denCode: code, whId: Number(code[0]), label: "Empty Den", isVirtual: false, slabCount: 0, slabs: [], orderCount: 0, orders: [] });
  const Cell = ({ code }: { code: string }) => {
    const slot = map.get(code);
    const orderCount = slot?.orderCount ?? 0;
    const n = orderCount > 0 ? orderCount : slot?.slabCount ?? 0;
    return (
    <button data-testid={"den-cell-" + code} onClick={() => open(code)} className={cn("rounded-lg border px-2 py-2 text-center transition-all hover:-translate-y-0.5 hover:shadow-sm", n ? "bg-orange-50 border-orange-200" : "bg-secondary/60 border-border")}>
      <div className="font-mono text-[12px] text-foreground/80">{code}</div>
      <span className={cn("inline-flex items-center gap-1 mt-1.5 text-[10.5px] font-medium px-2 py-0.5 rounded-full", n ? "bg-blue-500 text-white" : "bg-gray-200/80 text-foreground/70")}><Package className="w-3 h-3" />{n} {orderCount > 0 ? (n === 1 ? "order" : "orders") : "slabs"}</span>
    </button>); };
  return (
    <Panel title="Interactive Warehouse Grid" icon={Grid3x3}>
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-3 mb-4">
        <div><h3 className="text-lg font-bold">Warehouse Grid</h3><p className="text-sm text-muted-foreground">Real-time inventory visualization across all facilities</p></div>
        <div className="flex items-center gap-2"><Button data-testid="button-refresh-grid" variant="ghost" size="sm" onClick={() => refetch()}><RotateCw className={cn("w-4 h-4", isFetching && "animate-spin")} />Refresh</Button><span className="text-[11px] font-semibold bg-secondary border border-border px-2.5 py-1 rounded-full">Auto-refresh: 20s</span></div>
      </div>
      {isError ? <ErrorState onRetry={() => refetch()} msg={errMsg(error)} /> : isLoading ? <TableSkeleton rows={8} /> : (
        <div className="space-y-4">
          {FACILITIES.map((f) => (
            <div key={f.id} className="border border-border rounded-xl p-4" data-testid={"facility-" + f.code}>
              <h4 className="font-bold flex items-center gap-2 mb-3"><Grid3x3 className="w-4 h-4" />{f.name}</h4>
              {f.zones.filter((z, i) => f.id !== 2 || i < 4 || z.codes.some((c) => map.has(c))).map((z) => (
                <div key={z.name} className="mb-3"><div className="text-xs text-muted-foreground mb-1.5">{z.name}</div>
                  <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-7 xl:grid-cols-8 gap-2">{z.codes.map((c) => <Cell key={c} code={c} />)}</div></div>))}
              {f.id === 2 && (
                <div className="mt-2"><div className="text-xs text-muted-foreground mb-1.5">Virtual Quote / Invoice Dens (2.11 · 2.12 · 2.13)</div>
                  {virtual.filter((v) => v.whId === 2).length === 0 ? <div className="text-xs text-muted-foreground border border-dashed border-border rounded-lg p-3">No active quote or invoice Dens</div> :
                    <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-7 xl:grid-cols-8 gap-2">{virtual.filter((v) => v.whId === 2).map((v) => <Cell key={v.denCode} code={v.denCode} />)}</div>}
                </div>)}
              {virtual.filter((v) => v.whId === f.id && f.id !== 2).length > 0 && <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-7 xl:grid-cols-8 gap-2 mt-2">{virtual.filter((v) => v.whId === f.id).map((v) => <Cell key={v.denCode} code={v.denCode} />)}</div>}
            </div>))}
        </div>
      )}
      <Sheet open={!!sel} onOpenChange={(o) => !o && setSel(null)}>
        <SheetContent className="w-full sm:max-w-md">
          <SheetHeader><SheetTitle className="font-mono text-2xl">{sel?.denCode}</SheetTitle><p className="text-sm text-muted-foreground">{sel?.label} · {sel?.isVirtual ? "virtual" : "physical"} · {sel?.orderCount ? `${sel.orderCount} ${sel.orderCount === 1 ? "order" : "orders"}` : `${sel?.slabCount ?? 0} slabs`}</p></SheetHeader>
          <div className="mt-4 space-y-2 overflow-y-auto max-h-[80vh]">
            {sel?.orders.map((order) => (
              <div key={`order-${order.id}`} className="border border-blue-200 bg-blue-50/60 rounded-lg p-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-mono font-semibold text-sm">{order.orderCode}</div>
                    <div className="text-xs text-muted-foreground">{order.supplierName} · Invoice {order.vendorInvoiceNumber}</div>
                    <div className="text-xs text-muted-foreground">Container {order.containerNumber} · {order.totalCrates} crates · {order.totalSlabs} slabs ordered</div>
                  </div>
                  <Stage n={order.stage} label={order.stageLabel} />
                </div>
                <div className="space-y-1">
                  {order.materials.map((material) => (
                    <div key={material.id} className="rounded-md bg-white border border-blue-100 px-2.5 py-2 text-xs">
                      <div className="font-mono font-medium">{material.materialOrderCode}</div>
                      <div className="text-muted-foreground">{material.speciesName} · {material.finishName} · {material.crateCount} crates · {material.slabCount} slabs</div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
            {!sel?.orders.length && !sel?.slabs.length ? <Empty title="Den is empty" hint="No orders or slabs are assigned to this coordinate." /> : null}
            {sel?.slabs.map((s) => (
              <Link key={s.id} href={"/slabs/" + s.id} data-testid={"link-den-slab-" + s.id} className="block border border-border rounded-lg p-3 hover:bg-secondary transition-colors">
                <Qbr value={s.qbrSlabId} /><div className="text-xs text-muted-foreground flex justify-between mt-1"><span>{s.speciesName} · {s.finishName}</span><span className="tnum">{s.sqFt.toFixed(1)} ft²</span></div>
                <div className="mt-1.5"><Stage n={s.movementStage} label={s.stageLabel} /></div>
              </Link>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    </Panel>
  );
}

function QbrDash() {
  const { data, isLoading } = useGetDashboardSummary();
  const [q, setQ] = useState("");
  const p = { search: q };
  const look = useListSlabs(p, { query: { enabled: q.length >= 2, queryKey: getListSlabsQueryKey(p) } });
  const max = Math.max(1, ...(data?.stageCounts ?? []).map((s) => s.count));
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
        {q.length < 2 ? <p className="text-sm text-muted-foreground">Results appear as you type.</p> : look.isLoading ? <TableSkeleton rows={3} /> : !look.data?.length ? <Empty title="No match" hint="No slab carries that QBR fragment." /> : (
          <div className="border border-border rounded-lg overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className={th}>QBR</th><th className={th}>Birthstone</th><th className={th}>Den</th></tr></thead>
            <tbody>{look.data.slice(0, 25).map((s) => <tr key={s.id} className={rowCls}><td className={td}><Qbr value={s.qbrSlabId} href={"/slabs/" + s.id} /></td><td className={td}><Birth code={s.birthstoneCode} /></td><td className={td}><Den code={s.denCode} /></td></tr>)}</tbody></table></div>
        )}
      </Panel>
    </div>
  );
}
