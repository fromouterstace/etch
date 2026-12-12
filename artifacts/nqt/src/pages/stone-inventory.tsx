import { useMemo, useState } from "react";
import { Mountain, Building2, RotateCw, Filter, Layers, Grid3x3, Ship, Package, Square, Globe } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useGetInventoryRollups, useListBirthstones, type InventoryRollups } from "@workspace/api-client-react";
import { PageHeader, Tile, Pill, ErrorState } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { denCountFor } from "@/lib/dens";
import Inventory from "@/pages/inventory";

const SITES = [
  { wh: 0, name: "Site OTW", pill: "OTW", cls: "bg-blue-500 text-white" },
  { wh: 1, name: "Site 1 Warehouse", pill: "WH1", cls: "bg-emerald-100 text-emerald-700" },
  { wh: 2, name: "Site 2 Showroom", pill: "SHW", cls: "bg-[#111827] text-white" },
];

type StoneRollups = InventoryRollups | undefined;

function buildSiteMetrics(rollups: StoneRollups) {
  return SITES.map((s) => {
    const warehouse = rollups?.byWarehouse.find((row) => row.whId === s.wh);
    const ft = warehouse?.squareFeet ?? 0;
    return {
      ...s,
      dens: denCountFor(s.wh),
      bundles: warehouse?.bundleCount ?? 0,
      slabs: warehouse?.slabCount ?? 0,
      ft,
      m: ft * 0.092903,
    };
  });
}

function buildStoneKpis(
  rollups: StoneRollups,
  sites: ReturnType<typeof buildSiteMetrics>,
  totalDens: number,
  materials: number,
) {
  const totalOrders = rollups?.totalOrders ?? 0;
  const totalBundles = rollups?.totalBundles ?? 0;
  const totalSlabs = rollups?.totalSlabs ?? 0;
  return [
    { label: "Total Sites", value: 3, sub: "Active warehouse sites", icon: Building2 },
    { label: "Total Dens", value: totalDens, sub: "OTW + Site 1 + Site 2 + post-sale", icon: Grid3x3 },
    {
      label: "Orders/Containers",
      value: totalOrders,
      sub: sites.map((s) => rollups?.byWarehouse.find((row) => row.whId === s.wh)?.physicalOrderCount ?? 0).join(" + ") + " = " + totalOrders,
      icon: Ship,
    },
    { label: "Material Orders", value: materials, sub: "distinct Birthstones", icon: Layers },
    { label: "Bundles", value: totalBundles, sub: sites.map((s) => s.bundles).join(" + ") + " = " + totalBundles, icon: Package },
    { label: "Total Slabs", value: totalSlabs, sub: sites.map((s) => s.slabs).join(" + ") + " = " + totalSlabs, icon: Square },
  ];
}

export default function StoneInventory() {
  const qc = useQueryClient();
  const [supplier, setSupplier] = useState("all");
  const [details, setDetails] = useState(true);
  const { data: stones = [] } = useListBirthstones();
  const suppliers = useMemo(() => Array.from(new Set(stones.map((s) => s.supplierName))).sort(), [stones]);
  const supplierCodes = useMemo(
    () => Array.from(new Set(stones
      .filter((stone) => supplier === "all" || stone.supplierName === supplier)
      .map((stone) => stone.supplierId))),
    [stones, supplier],
  );
  const rollupsQ = useGetInventoryRollups(
    supplier === "all" ? undefined : { supplierCode: supplierCodes.join(",") },
    { query: { staleTime: 15_000 } },
  );
  const rollups = rollupsQ.data;
  const loading = rollupsQ.isLoading;
  const totalDens = [0, 1, 2, 3].reduce((a, w) => a + denCountFor(w), 0);
  const materials = rollups?.totalMaterialOrders ?? 0;
  const sites = buildSiteMetrics(rollups);
  const kpis = buildStoneKpis(rollups, sites, totalDens, materials);
  return (
    <div>
      <PageHeader icon={Mountain} title="Natural Stone Inventory" kicker="Canonical multi-site inventory data surface">
        <Select value={supplier} onValueChange={setSupplier}>
          <SelectTrigger data-testid="select-supplier" className="w-[180px] bg-card rounded-lg"><div className="flex items-center gap-2"><Filter className="w-3.5 h-3.5" /><SelectValue /></div></SelectTrigger>
          <SelectContent><SelectItem value="all">All Suppliers</SelectItem>{suppliers.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
        </Select>
        <Button data-testid="button-refresh" variant="outline" className="bg-card rounded-lg" onClick={() => qc.invalidateQueries()}><RotateCw className="w-4 h-4" />Refresh</Button>
      </PageHeader>
      {rollupsQ.isError && <ErrorState onRetry={() => rollupsQ.refetch()} msg="Could not load canonical inventory totals." />}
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
            <Tile tone="mint" label="Total Bundles" value={rollups?.totalBundles ?? 0} />
            <Tile tone="gray" label="Total Slabs" value={rollups?.totalSlabs ?? 0} />
          </div>
          <Inventory />
        </div>
      )}
    </div>
  );
}
