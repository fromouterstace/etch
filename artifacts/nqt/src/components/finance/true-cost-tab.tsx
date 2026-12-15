import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, DollarSign, Layers, Percent, Settings2, TrendingUp, Scale } from "lucide-react";
import { Tile, TableSkeleton, ErrorState } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { errMsg } from "@/lib/fmt";

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;
const fmtCents = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface SlabAlloc {
  slabId: number;
  qbrSlabId: string;
  sqft: number;
  weightKg: number;
  isEstimatedWeight: boolean;
  sqftAllocatedCents: number;
  weightAllocatedCents: number;
  totalLandedCents: number;
  landedCostPerSqftCents: number;
}

interface OrderRow {
  supplierInvoiceId: number;
  orderCode: string;
  invoiceNumber: string;
  supplierCode: string;
  supplierName: string;
  costs: {
    supplier_invoice: number;
    duty: number;
    customs: number;
    brokerage: number;
    ocean_freight: number;
    drayage: number;
    trucking: number;
    delivery: number;
  };
  totalLandedCents: number;
  totalSqft: number;
  landedCostPerSqftCents: number;
  hasEstimatedWeights: boolean;
  slabs: SlabAlloc[];
}

interface TrueCostData {
  kpis: {
    landedSpendCents: number;
    avgLandedCostPerSqftCents: number;
    landedUpliftPct: number;
    grossMarginPct: number;
    periodCogsCents: number;
    periodRevenueCents: number;
    periodGrossProfitCents: number;
  };
  orders: OrderRow[];
  splitSettings: Record<string, "sqft" | "weight">;
  densities: Array<{
    stoneClassId: string;
    name: string;
    densityKgPerM3: number;
    isOverridden: boolean;
  }>;
}

const COST_LABELS: Record<string, string> = {
  supplier_invoice: "Supplier invoice",
  duty: "Duty",
  customs: "Customs fees",
  brokerage: "Brokerage",
  ocean_freight: "Ocean freight",
  drayage: "Drayage",
  trucking: "Trucking",
  delivery: "Delivery",
};

export function TrueCostTab({ queryParams }: { queryParams: string }) {
  const qc = useQueryClient();
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftSplits, setDraftSplits] = useState<Record<string, "sqft" | "weight">>({});
  const [densityEdits, setDensityEdits] = useState<Record<string, string>>({});

  const { data, isLoading, isError, error, refetch } = useQuery<TrueCostData>({
    queryKey: ["finance-true-cost", queryParams],
    queryFn: async () => {
      const r = await fetch(apiUrl(`/api/finance/true-cost?${queryParams}`), { credentials: "include" });
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    },
  });

  const saveSplits = useMutation({
    mutationFn: async (settings: Record<string, "sqft" | "weight">) => {
      const r = await fetch(apiUrl("/api/finance/split-settings"), {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings }),
      });
      if (!r.ok) throw new Error(await r.text());
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["finance-true-cost"] });
      setSettingsOpen(false);
    },
  });

  const saveDensity = useMutation({
    mutationFn: async ({ stoneClassId, densityKgPerM3 }: { stoneClassId: string; densityKgPerM3: number }) => {
      const r = await fetch(apiUrl(`/api/finance/stone-densities/${encodeURIComponent(stoneClassId)}`), {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ densityKgPerM3 }),
      });
      if (!r.ok) throw new Error(await r.text());
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["finance-true-cost"] });
    },
  });

  if (isLoading) return <TableSkeleton rows={5} />;
  if (isError) return <ErrorState onRetry={() => void refetch()} msg={errMsg(error)} />;
  if (!data || (data.orders.length === 0 && data.kpis.periodCogsCents === 0)) {
    return (
      <section className="bg-card border border-border rounded-xl p-8 text-center">
        <p className="text-sm text-muted-foreground">
          Landed cost, COGS, and margin by order and slab will appear here once supplier invoices and shipment costs are ingested in Procurement.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <section className="bg-card border border-border rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h2 className="text-base font-semibold">True Cost &amp; COGS</h2>
            <p className="text-xs text-muted-foreground">
              Slab-by-slab landed cost split by square footage and weight, plus Post-Sale (3.0.0) COGS.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setDraftSplits({ ...data.splitSettings });
              setSettingsOpen(true);
            }}
          >
            <Settings2 className="w-4 h-4 mr-1.5" />
            Split &amp; Density Settings
          </Button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Tile tone="mint" icon={DollarSign} label="Landed Spend" value={fmtCents(data.kpis.landedSpendCents)} />
          <Tile tone="lavender" icon={Layers} label="Avg Landed / sq ft" value={fmtCents(data.kpis.avgLandedCostPerSqftCents)} />
          <Tile tone="amber" icon={Percent} label="Landed Uplift" value={`${data.kpis.landedUpliftPct.toFixed(1)}%`} />
          <Tile tone="teal" icon={TrendingUp} label="Gross Margin" value={`${data.kpis.grossMarginPct.toFixed(1)}%`} />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 border-t border-border pt-4">
          <Tile tone="gray" label="Period COGS (3.0.0)" value={fmtCents(data.kpis.periodCogsCents)} />
          <Tile tone="green" label="Revenue vs COGS" value={fmtCents(data.kpis.periodRevenueCents)} />
          <Tile tone="mint" label="Gross Profit" value={fmtCents(data.kpis.periodGrossProfitCents)} />
        </div>
      </section>

      <section className="bg-card border border-border rounded-xl p-5 overflow-x-auto">
        <h3 className="text-sm font-semibold mb-3">Orders &amp; Containers</h3>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th className="py-2 pr-2 w-6" />
              <th className="py-2 pr-3">Order ID</th>
              <th className="py-2 pr-3">Supplier</th>
              <th className="py-2 pr-3 text-right">Supplier Cost</th>
              <th className="py-2 pr-3 text-right">Duty / Customs / Broker</th>
              <th className="py-2 pr-3 text-right">Freight / Delivery</th>
              <th className="py-2 pr-3 text-right">Total Landed</th>
              <th className="py-2 pr-3 text-right">Sq Ft</th>
              <th className="py-2 text-right">Landed / sq ft</th>
            </tr>
          </thead>
          <tbody>
            {data.orders.map((order) => {
              const isOpen = Boolean(expanded[order.supplierInvoiceId]);
              const dutyTotal = order.costs.duty + order.costs.customs + order.costs.brokerage;
              const freightTotal =
                order.costs.ocean_freight + order.costs.drayage + order.costs.trucking + order.costs.delivery;
              return (
                <>
                  <tr
                    key={order.supplierInvoiceId}
                    className="border-b border-border/60 hover:bg-muted/30 cursor-pointer"
                    onClick={() =>
                      setExpanded((prev) => ({ ...prev, [order.supplierInvoiceId]: !prev[order.supplierInvoiceId] }))
                    }
                  >
                    <td className="py-2.5 pr-2">
                      {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-xs font-medium">
                      {order.orderCode}
                      {order.hasEstimatedWeights && (
                        <Badge variant="outline" className="ml-2 text-[10px]">
                          Est. weight
                        </Badge>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">{order.supplierName}</td>
                    <td className="py-2.5 pr-3 text-right tnum">{fmtCents(order.costs.supplier_invoice)}</td>
                    <td className="py-2.5 pr-3 text-right tnum">{fmtCents(dutyTotal)}</td>
                    <td className="py-2.5 pr-3 text-right tnum">{fmtCents(freightTotal)}</td>
                    <td className="py-2.5 pr-3 text-right font-semibold tnum">{fmtCents(order.totalLandedCents)}</td>
                    <td className="py-2.5 pr-3 text-right tnum">{order.totalSqft.toFixed(1)}</td>
                    <td className="py-2.5 text-right tnum">{fmtCents(order.landedCostPerSqftCents)}</td>
                  </tr>
                  {isOpen && (
                    <tr key={`slabs-${order.supplierInvoiceId}`} className="bg-muted/20">
                      <td colSpan={9} className="p-3">
                        {order.slabs.length === 0 ? (
                          <p className="text-xs text-muted-foreground">No received slabs linked to this order yet.</p>
                        ) : (
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="text-muted-foreground border-b border-border/50">
                                <th className="py-1.5 text-left">Slab ID</th>
                                <th className="py-1.5 text-right">Sq Ft</th>
                                <th className="py-1.5 text-right">Weight (kg)</th>
                                <th className="py-1.5 text-right">Sq Ft Share</th>
                                <th className="py-1.5 text-right">Weight Share</th>
                                <th className="py-1.5 text-right">Total Landed</th>
                                <th className="py-1.5 text-right">Per sq ft</th>
                              </tr>
                            </thead>
                            <tbody>
                              {order.slabs.map((s) => (
                                <tr key={s.slabId} className="border-b border-border/30">
                                  <td className="py-1.5 font-mono">{s.qbrSlabId}</td>
                                  <td className="py-1.5 text-right tnum">{s.sqft.toFixed(2)}</td>
                                  <td className="py-1.5 text-right tnum">
                                    {s.weightKg.toFixed(1)}
                                    {s.isEstimatedWeight && (
                                      <span className="ml-1 text-[10px] text-amber-600 font-medium">(est.)</span>
                                    )}
                                  </td>
                                  <td className="py-1.5 text-right tnum">{fmtCents(s.sqftAllocatedCents)}</td>
                                  <td className="py-1.5 text-right tnum">{fmtCents(s.weightAllocatedCents)}</td>
                                  <td className="py-1.5 text-right font-semibold tnum">{fmtCents(s.totalLandedCents)}</td>
                                  <td className="py-1.5 text-right tnum">{fmtCents(s.landedCostPerSqftCents)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </td>
                    </tr>
                  )}
                </>
              );
            })}
          </tbody>
        </table>
      </section>

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Scale className="w-4 h-4" />
              Landed Cost Split &amp; Stone Density Settings
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <p className="text-xs font-semibold text-muted-foreground uppercase">Cost Type Allocation Basis</p>
              {Object.entries(COST_LABELS).map(([key, label]) => (
                <div key={key} className="flex items-center justify-between gap-3">
                  <span className="text-sm">{label}</span>
                  <Select
                    value={draftSplits[key] ?? data.splitSettings[key] ?? "sqft"}
                    onValueChange={(v) => setDraftSplits((prev) => ({ ...prev, [key]: v as "sqft" | "weight" }))}
                  >
                    <SelectTrigger className="w-36 h-8">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="sqft">Square footage</SelectItem>
                      <SelectItem value="weight">Weight (kg)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>

            <div className="border-t border-border pt-3 space-y-2">
              <p className="text-xs font-semibold text-muted-foreground uppercase">
                Stone Class Densities (kg/m³) for Estimated Weight
              </p>
              {data.densities.slice(0, 12).map((d) => (
                <div key={d.stoneClassId} className="flex items-center justify-between gap-2">
                  <span className="text-xs">
                    {d.name} <span className="font-mono text-muted-foreground">({d.stoneClassId})</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Input
                      className="w-24 h-7 text-xs text-right"
                      type="number"
                      value={densityEdits[d.stoneClassId] ?? String(d.densityKgPerM3)}
                      onChange={(e) => setDensityEdits((p) => ({ ...p, [d.stoneClassId]: e.target.value }))}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={() => {
                        const val = Number(densityEdits[d.stoneClassId] ?? d.densityKgPerM3);
                        if (val > 0) saveDensity.mutate({ stoneClassId: d.stoneClassId, densityKgPerM3: val });
                      }}
                    >
                      Save
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSettingsOpen(false)}>
              Close
            </Button>
            <Button onClick={() => saveSplits.mutate(draftSplits)} disabled={saveSplits.isPending}>
              Save Split Rules
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
