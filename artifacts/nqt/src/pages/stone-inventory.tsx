import { useMemo, useState } from "react";
import { Mountain, Building2, RotateCw, Filter, Layers, Grid3x3, Ship, Package, Square, Globe } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useListSlabs, useListBundles, useListContainers, useListBirthstones } from "@workspace/api-client-react";
import { PageHeader, Tile, Pill } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { denCountFor } from "@/lib/dens";
import Inventory from "@/pages/inventory";

const SITES = [
  { wh: 0, name: "Site OTW", pill: "OTW", cls: "bg-blue-500 text-white" },
  { wh: 1, name: "Site HOU", pill: "HOU", cls: "bg-emerald-100 text-emerald-700" },
  { wh: 2, name: "Site TCF", pill: "TCF", cls: "bg-[#111827] text-white" },
];

export default function StoneInventory() {
  const qc = useQueryClient();
  const [supplier, setSupplier] = useState("all");
  const [details, setDetails] = useState(true);
  const slabsQ = useListSlabs();
  const bundlesQ = useListBundles();
  const containersQ = useListContainers();
  const { data: stones = [] } = useListBirthstones();
  const suppliers = useMemo(() => Array.from(new Set(stones.map((s) => s.supplierName))).sort(), [stones]);
  const codesForSupplier = useMemo(() => new Set(stones.filter((s) => supplier === "all" || s.supplierName === supplier).map((s) => s.birthstoneCode)), [stones, supplier]);
  const keep = (code: string) => supplier === "all" || codesForSupplier.has(code);
  const slabs = (slabsQ.data ?? []).filter((s) => keep(s.birthstoneCode));
  const bundles = (bundlesQ.data ?? []).filter((b) => keep(b.birthstoneCode));
  const materialOrders = (containersQ.data ?? []).filter((c) => keep(c.birthstoneCode));
  const physicalOrders = useMemo(() => {
    const groups = new Map<string, { whId: number }>();
    for (const c of materialOrders) {
      const normalized = c.containerNumber.replace(/-\d+$/, "").replace(/[\s-]/g, "");
      const key = `${normalized}::${c.vendorInvoiceNumber}`;
      if (!groups.has(key)) {
        groups.set(key, { whId: c.whId });
      }
    }
    return Array.from(groups.values());
  }, [materialOrders]);
  const loading = slabsQ.isLoading || bundlesQ.isLoading || containersQ.isLoading;
  const totalDens = [0, 1, 2, 3].reduce((a, w) => a + denCountFor(w), 0);
  const materials = materialOrders.length;
  const site = (wh: number) => {
    const s = slabs.filter((x) => x.whId === wh);
    const ft = s.reduce((a, x) => a + (x.slabSqft ?? x.sqFt), 0);
    const m = s.reduce((a, x) => a + (x.slabSqm ?? (x.slabSqft ?? x.sqFt) * 0.092903), 0);
    return { dens: denCountFor(wh), bundles: bundles.filter((b) => b.whId === wh).length, slabs: s.length, ft, m };
  };
  const sites = SITES.map((s) => ({ ...s, ...site(s.wh) }));
  const kpis = [
    { label: "Total Sites", value: 3, sub: "Active warehouse sites", icon: Building2 },
    { label: "Total Dens", value: totalDens, sub: "OTW + HOU + TCF + post-sale", icon: Grid3x3 },
    { label: "Orders/Containers", value: physicalOrders.length, sub: sites.map((s) => physicalOrders.filter((o) => o.whId === s.wh).length).join(" + ") + " = " + physicalOrders.length, icon: Ship },
    { label: "Material Orders", value: materials, sub: "distinct Birthstones", icon: Layers },
    { label: "Bundles", value: bundles.length, sub: sites.map((s) => s.bundles).join(" + ") + " = " + bundles.length, icon: Package },
    { label: "Total Slabs", value: slabs.length, sub: sites.map((s) => s.slabs).join(" + ") + " = " + slabs.length, icon: Square },
  ];
  return (
    <div>
      <PageHeader icon={Mountain} title="Natural Stone Inventory" kicker="Canonical HOU/TCF inventory data surface">
        <Select value={supplier} onValueChange={setSupplier}>
          <SelectTrigger data-testid="select-supplier" className="w-[180px] bg-card rounded-lg"><div className="flex items-center gap-2"><Filter className="w-3.5 h-3.5" /><SelectValue /></div></SelectTrigger>
          <SelectContent><SelectItem value="all">All Suppliers</SelectItem>{suppliers.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
        </Select>
        <Button data-testid="button-refresh" variant="outline" className="bg-card rounded-lg" onClick={() => qc.invalidateQueries()}><RotateCw className="w-4 h-4" />Refresh</Button>
      </PageHeader>
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 mb-6">
        {kpis.map((k) => loading ? <Skeleton key={k.label} className="h-[104px] rounded-xl" /> : <Tile key={k.label} testId={"kpi-" + k.label.toLowerCase().replace(/[^a-z]/g, "")} label={k.label} value={k.value} sub={k.sub} icon={k.icon} />)}
      </div>
      <div className="grid md:grid-cols-2 gap-4 mb-8">
        {sites.map((s) => (
          <div key={s.wh} data-testid={"card-site-" + s.pill} className="bg-card border border-border rounded-xl p-5 rise">
            <div className="flex items-center justify-between mb-3"><h3 className="text-lg font-bold flex items-center gap-2"><Building2 className="w-5 h-5" />{s.name}</h3><Pill className={s.cls}>{s.pill}</Pill></div>
            {[["Dens", s.dens.toString(), null], ["Bundles", s.bundles.toString(), "0 + " + s.bundles], ["Slabs", s.slabs.toString(), "0 + " + s.slabs], ["Area", s.ft.toFixed(4) + " ft²", s.m.toFixed(2) + " m²"]].map(([k, v, sub]) => (
              <div key={k} className="flex justify-between items-center py-2.5 border-b border-border/60 last:border-0 text-sm">
                <span className="text-muted-foreground">{k}</span><span className="text-right"><span className="font-semibold tnum">{v}</span>{sub && <span className="block text-[11px] text-muted-foreground tnum">{sub}</span>}</span>
              </div>))}
          </div>))}
      </div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xl font-bold flex items-center gap-2"><Globe className="w-5 h-5 text-accent" />Global Inventory Details</h2>
        <Button data-testid="button-toggle-details" variant="outline" size="sm" className="bg-card rounded-lg" onClick={() => setDetails(!details)}>{details ? "Close Details" : "Show Details"}</Button>
      </div>
      {details && (
        <div className="bg-card border border-border rounded-xl p-5">
          <div className="grid md:grid-cols-3 gap-3 mb-5">
            <Tile tone="sky" label="Total Materials" value={materials} />
            <Tile tone="mint" label="Total Bundles" value={bundles.length} />
            <Tile tone="gray" label="Total Slabs" value={slabs.length} />
          </div>
          <Inventory />
        </div>
      )}
    </div>
  );
}
