import { useState } from "react";
import { Link } from "wouter";
import { useGetDenMap, type GetDenMapWarehouseId } from "@workspace/api-client-react";
import { PageHeader, Empty, ErrorState, TableSkeleton, Qbr } from "@/components/bits";
import { PHASES, errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";

export default function Dens() {
  const [wh, setWh] = useState<GetDenMapWarehouseId | undefined>(undefined);
  const { data, isLoading, isError, error, refetch } = useGetDenMap(wh === undefined ? undefined : { warehouseId: wh });
  const [sel, setSel] = useState<string | null>(null);
  const slots = data?.slots ?? [];
  const selected = slots.find((s) => s.denCode === sel);
  const tcfGrid = wh === 2;
  return (
    <div>
      <PageHeader kicker="Physical + virtual" title="Den Map">
        <div className="flex border border-foreground/20 rounded-sm overflow-hidden bg-card">
          <button data-testid="filter-wh-all" onClick={() => setWh(undefined)} className={cn("px-3 py-1.5 text-xs font-mono", wh === undefined ? "bg-foreground text-background" : "hover:bg-foreground/5")}>ALL</button>
          {PHASES.map((p) => (
            <button key={p.id} data-testid={"filter-wh-" + p.id} onClick={() => setWh(p.id as GetDenMapWarehouseId)} className={cn("px-3 py-1.5 text-xs font-mono border-l border-foreground/15", wh === p.id ? "bg-foreground text-background" : "hover:bg-foreground/5")}>{p.long}</button>
          ))}
        </div>
      </PageHeader>
      {data && <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">{data.warehouses.map((w) => { const p = PHASES[w.whId]; return (
        <div key={w.whId} className="bg-card border border-card-border p-3 rounded-sm flex items-center gap-3"><div className="w-2 self-stretch rounded-sm" style={{ background: "hsl(" + (p?.hue ?? "0 0% 50%") + ")" }} /><div><div className="font-mono text-[10px] text-muted-foreground">WH {w.whId}</div><div className="text-sm font-medium">{w.name}</div><div className="text-[10px] text-muted-foreground">{w.orderCount} orders · {w.slabCount} received slabs</div></div><div className="ml-auto font-display text-2xl tabular-nums">{w.orderCount > 0 ? w.orderCount : w.slabCount}</div></div>); })}</div>}
      {isError ? <ErrorState onRetry={() => refetch()} msg={errMsg(error)} /> : isLoading ? <TableSkeleton rows={8} /> : slots.length === 0 ? <Empty title="Every Den is empty" hint="No slabs occupy this warehouse. Advance stock into a Den slot to see it here." /> : (
        <div className="grid lg:grid-cols-[1fr_360px] gap-6">
          <div className={cn("grid gap-2", tcfGrid ? "grid-cols-5 md:grid-cols-10" : "grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6")}>
            {slots.map((s, i) => { const p = PHASES[s.whId] ?? PHASES[0]; return (
              <button key={s.denCode} data-testid={"den-slot-" + s.denCode} onClick={() => setSel(s.denCode)} style={{ animationDelay: Math.min(i, 30) * 15 + "ms" }}
                className={cn("rise text-left p-2.5 rounded-sm border bg-card transition-all hover:-translate-y-0.5 relative", sel === s.denCode ? "border-foreground ring-1 ring-foreground" : "border-card-border hover:border-foreground/40", s.isVirtual && "border-dashed")}>
                <div className="flex items-center justify-between"><span className="font-mono text-[11px] font-medium" style={{ color: "hsl(" + p.hue + ")" }}>{s.denCode}</span>{s.isVirtual && <span className="font-mono text-[8.5px] text-muted-foreground">VIRT</span>}</div>
                <div className="text-[10.5px] text-muted-foreground truncate mt-0.5">{s.label}</div>
                <div className="flex gap-[2px] mt-2 flex-wrap">{Array.from({ length: Math.min(s.orderCount || s.slabCount, 20) }).map((_, j) => <span key={j} className="w-1.5 h-3 rounded-[1px]" style={{ background: "hsl(" + p.hue + " / .75)" }} />)}{(s.orderCount || s.slabCount) > 20 && <span className="text-[9px] font-mono">+{(s.orderCount || s.slabCount) - 20}</span>}</div>
                <div className="font-display text-lg tabular-nums mt-1">{s.orderCount > 0 ? `${s.orderCount} ${s.orderCount === 1 ? "order" : "orders"}` : s.slabCount}</div>
              </button>); })}
          </div>
          <aside className="bg-card border border-card-border rounded-sm lg:sticky lg:top-6 self-start">
            {!selected ? <div className="p-6 text-sm text-muted-foreground"><div className="font-display text-lg text-foreground mb-1">Select a Den</div>Pick any coordinate to list the slabs physically or virtually slotted there.</div> : (
              <div>
                <div className="p-4 border-b border-card-border"><div className="font-mono text-[10px] text-muted-foreground uppercase tracking-widest">Den coordinate</div><div className="font-mono text-2xl font-bold">{selected.denCode}</div><div className="text-xs text-muted-foreground">{selected.label} · {selected.isVirtual ? "virtual" : "physical"} · {selected.orderCount > 0 ? `${selected.orderCount} ${selected.orderCount === 1 ? "order" : "orders"}` : `${selected.slabCount} slabs`}</div></div>
                <div className="max-h-[60vh] overflow-y-auto divide-y divide-foreground/[0.07]">
                  {selected.orders.map((order) => (
                    <div key={`order-${order.id}`} className="p-3 space-y-2">
                      <div className="font-mono font-semibold">{order.orderCode}</div>
                      <div className="text-xs text-muted-foreground">{order.supplierName} · Invoice {order.vendorInvoiceNumber}</div>
                      <div className="text-xs text-muted-foreground">{order.totalCrates} crates · {order.totalSlabs} slabs ordered</div>
                      {order.materials.map((material) => (
                        <div key={material.id} className="rounded border border-card-border px-2 py-1.5 text-xs">
                          <div className="font-mono">{material.materialOrderCode}</div>
                          <div className="text-muted-foreground">{material.speciesName} · {material.finishName} · {material.crateCount} crates · {material.slabCount} slabs</div>
                        </div>
                      ))}
                    </div>
                  ))}
                  {selected.slabs.map((sl) => (
                  <div key={sl.id}><Link href={"/slabs/" + sl.id} data-testid={"link-den-slab-" + sl.id} className="block px-4 py-2.5 hover:bg-primary/5 transition-colors">
                    <Qbr value={sl.qbrSlabId} /><div className="text-xs text-muted-foreground flex justify-between mt-0.5"><span>{sl.speciesName} · {sl.finishName}</span><span className="font-mono">{sl.sqFt.toFixed(1)} sf</span></div>
                  </Link></div>))}
                </div>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
