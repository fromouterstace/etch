import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Calculator, Loader2, Settings2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { usd } from "@/lib/fmt";
import { cn } from "@/lib/utils";

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

interface CostMetrics {
  sqFt: number;
  sqM: number;
  fobCost: number;
  proformaCost: number;
  purchasePriceVariance: number;
  customsDutyCost: number;
  freightLogisticsCost: number;
  landedCost: number;
  equipmentWearCost: number;
  employmentCost: number;
  grossCost: number;
  cogsBasis: number;
  fobPerSqft: number;
  ppvPerSqft?: number;
  landedCostPerSqft: number;
  grossCostPerSqft: number;
}

interface OrderCostBasisReport {
  orderCode: string;
  containerNumber: string;
  vendorInvoiceNumber: string;
  rates: {
    equipmentWearCostPerSqft: number;
    employmentCostPerSqft: number;
    combinedOverheadPerSqft: number;
  };
  dutyDeduplicated: boolean;
  order: CostMetrics & {
    materialOrderCount: number;
    bundleCount: number;
    slabCount: number;
  };
  materialOrders: Array<
    CostMetrics & {
      materialOrderCode: string;
      productDescription: string;
      bundleCount: number;
      slabCount: number;
    }
  >;
  bundles: Array<
    CostMetrics & {
      bundleId: number;
      bundleQbrId: string;
      materialOrderCode: string;
      crateCode: string | null;
      blockCode: string | null;
      denCode: string;
      slabCount: number;
    }
  >;
  slabs: Array<
    CostMetrics & {
      slabId: number;
      qbrSlabId: string;
      bundleId: number;
      materialOrderCode: string;
      denCode: string;
    }
  >;
}

type HierarchyTab = "materialOrders" | "bundles" | "slabs";

function fmtSignedUsd(val: number): string {
  const abs = usd(Math.abs(val));
  if (val > 0) return `+${abs}`;
  if (val < 0) return `−${abs}`;
  return abs;
}

function fmtSignedPerSqft(val: number): string {
  const abs = Math.abs(val);
  const digits = abs > 0 && abs < 0.01 ? 4 : 2;
  const formatted = `$${abs.toFixed(digits)}/ft²`;
  if (val > 0) return `+${formatted}`;
  if (val < 0) return `−${formatted}`;
  return formatted;
}

function resolvePpvPerSqft(m: Pick<CostMetrics, "purchasePriceVariance" | "sqFt" | "ppvPerSqft">): number {
  if (typeof m.ppvPerSqft === "number" && Number.isFinite(m.ppvPerSqft)) return m.ppvPerSqft;
  return m.sqFt > 0 ? m.purchasePriceVariance / m.sqFt : 0;
}

function PpvTableCell({ metrics, tdCls }: { metrics: CostMetrics; tdCls: string }) {
  const perSqft = resolvePpvPerSqft(metrics);
  return (
    <td
      className={cn(
        tdCls,
        "text-right",
        metrics.purchasePriceVariance > 0
          ? "text-amber-700"
          : metrics.purchasePriceVariance < 0
            ? "text-emerald-700"
            : "text-muted-foreground",
      )}
    >
      <div>{fmtSignedUsd(metrics.purchasePriceVariance)}</div>
      <div className="text-[9px] opacity-80">{fmtSignedPerSqft(perSqft)}</div>
    </td>
  );
}

function CostKpiTile({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "default" | "accent" | "warn";
}) {
  return (
    <div
      className={cn(
        "rounded-md border px-2.5 py-2 space-y-0.5",
        tone === "accent"
          ? "border-primary/40 bg-primary/5"
          : tone === "warn"
            ? "border-amber-300/70 bg-amber-50/50"
            : "border-border/70 bg-background",
      )}
    >
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="font-mono text-xs font-bold text-foreground">{value}</div>
      {sub && <div className="font-mono text-[10px] text-muted-foreground truncate">{sub}</div>}
    </div>
  );
}

function CostHierarchyTable({
  tab,
  report,
}: {
  tab: HierarchyTab;
  report: OrderCostBasisReport;
}) {
  const thCls = "px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-wide text-muted-foreground whitespace-nowrap";
  const tdCls = "px-2 py-1.5 text-[11px] font-mono whitespace-nowrap";

  if (tab === "materialOrders") {
    return (
      <div className="overflow-x-auto rounded-md border border-border/60 bg-background">
        <table className="w-full text-xs">
          <thead className="border-b border-border/60 bg-muted/40">
            <tr>
              <th className={thCls}>Material Order</th>
              <th className={thCls + " text-right"}>Sq Ft</th>
              <th className={thCls + " text-right"}>FOB</th>
              <th className={thCls + " text-right"}>PPV</th>
              <th className={thCls + " text-right"}>Duty + Freight</th>
              <th className={thCls + " text-right"}>Landed</th>
              <th className={thCls + " text-right"}>Equip + Emp</th>
              <th className={thCls + " text-right"}>Gross / COGS</th>
              <th className={thCls + " text-right"}>$/ft²</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/50">
            {report.materialOrders.map((mo) => (
              <tr key={mo.materialOrderCode} className="hover:bg-muted/30">
                <td className="px-2 py-1.5">
                  <div className="font-mono text-[11px] font-semibold">{mo.materialOrderCode}</div>
                  <div className="text-[10px] text-muted-foreground truncate max-w-[180px]">{mo.productDescription}</div>
                </td>
                <td className={tdCls + " text-right"}>{mo.sqFt.toFixed(2)}</td>
                <td className={tdCls + " text-right"}>{usd(mo.fobCost)}</td>
                <PpvTableCell metrics={mo} tdCls={tdCls} />
                <td className={tdCls + " text-right"}>{usd(mo.customsDutyCost + mo.freightLogisticsCost)}</td>
                <td className={tdCls + " text-right font-semibold"}>{usd(mo.landedCost)}</td>
                <td className={tdCls + " text-right"}>{usd(mo.equipmentWearCost + mo.employmentCost)}</td>
                <td className={tdCls + " text-right font-bold text-primary"}>{usd(mo.grossCost)}</td>
                <td className={tdCls + " text-right"}>{usd(mo.grossCostPerSqft)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (tab === "bundles") {
    return (
      <div className="overflow-x-auto rounded-md border border-border/60 bg-background">
        <table className="w-full text-xs">
          <thead className="border-b border-border/60 bg-muted/40">
            <tr>
              <th className={thCls}>Bundle</th>
              <th className={thCls + " text-right"}>Slabs · Sq Ft</th>
              <th className={thCls + " text-right"}>FOB</th>
              <th className={thCls + " text-right"}>PPV</th>
              <th className={thCls + " text-right"}>Duty + Freight</th>
              <th className={thCls + " text-right"}>Landed</th>
              <th className={thCls + " text-right"}>Equip + Emp</th>
              <th className={thCls + " text-right"}>Gross / COGS</th>
              <th className={thCls + " text-right"}>$/ft²</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/50">
            {report.bundles.map((b) => (
              <tr key={b.bundleId} className="hover:bg-muted/30">
                <td className="px-2 py-1.5">
                  <div className="font-mono text-[11px] font-semibold">{b.bundleQbrId}</div>
                  <div className="font-mono text-[10px] text-muted-foreground">
                    {b.crateCode ? `crate ${b.crateCode}` : `bundle ${b.bundleId}`}
                    {b.blockCode ? ` · block ${b.blockCode}` : ""}
                  </div>
                </td>
                <td className={tdCls + " text-right"}>{b.slabCount} · {b.sqFt.toFixed(1)}</td>
                <td className={tdCls + " text-right"}>{usd(b.fobCost)}</td>
                <PpvTableCell metrics={b} tdCls={tdCls} />
                <td className={tdCls + " text-right"}>{usd(b.customsDutyCost + b.freightLogisticsCost)}</td>
                <td className={tdCls + " text-right font-semibold"}>{usd(b.landedCost)}</td>
                <td className={tdCls + " text-right"}>{usd(b.equipmentWearCost + b.employmentCost)}</td>
                <td className={tdCls + " text-right font-bold text-primary"}>{usd(b.grossCost)}</td>
                <td className={tdCls + " text-right"}>{usd(b.grossCostPerSqft)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto max-h-64 overflow-y-auto rounded-md border border-border/60 bg-background">
      <table className="w-full text-xs">
        <thead className="sticky top-0 border-b border-border/60 bg-muted/95 backdrop-blur">
          <tr>
            <th className={thCls}>Slab ID</th>
            <th className={thCls}>Den</th>
            <th className={thCls + " text-right"}>Sq Ft</th>
            <th className={thCls + " text-right"}>FOB</th>
            <th className={thCls + " text-right"}>PPV</th>
            <th className={thCls + " text-right"}>Duty + Freight</th>
            <th className={thCls + " text-right"}>Landed</th>
            <th className={thCls + " text-right"}>Equip + Emp</th>
            <th className={thCls + " text-right"}>Gross / COGS</th>
            <th className={thCls + " text-right"}>$/ft²</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/50">
          {report.slabs.map((s) => (
            <tr key={s.slabId} className="hover:bg-muted/30">
              <td className={tdCls + " font-semibold"}>{s.qbrSlabId}</td>
              <td className={tdCls + " text-muted-foreground"}>{s.denCode}</td>
              <td className={tdCls + " text-right"}>{s.sqFt.toFixed(2)}</td>
              <td className={tdCls + " text-right"}>{usd(s.fobCost)}</td>
              <PpvTableCell metrics={s} tdCls={tdCls} />
              <td className={tdCls + " text-right"}>{usd(s.customsDutyCost + s.freightLogisticsCost)}</td>
              <td className={tdCls + " text-right font-semibold"}>{usd(s.landedCost)}</td>
              <td className={tdCls + " text-right"}>{usd(s.equipmentWearCost + s.employmentCost)}</td>
              <td className={tdCls + " text-right font-bold text-primary"}>{usd(s.grossCost)}</td>
              <td className={tdCls + " text-right"}>{usd(s.grossCostPerSqft)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function OrderCostBasisCard({ invoiceId }: { invoiceId: number }) {
  const [tab, setTab] = useState<HierarchyTab>("materialOrders");
  const { data: report, isLoading, isError } = useQuery<OrderCostBasisReport>({
    queryKey: ["order-cost-basis", invoiceId],
    queryFn: async () => {
      const res = await fetch(apiUrl(`/api/finance/invoices/${invoiceId}/cost-basis`), {
        credentials: "include",
      });
      if (!res.ok) throw new Error(`Failed to load cost basis (HTTP ${res.status})`);
      return (await res.json()) as OrderCostBasisReport;
    },
    enabled: invoiceId > 0,
  });

  return (
    <section
      className="rounded-lg border border-border bg-card p-3.5 space-y-3"
      data-testid={`order-cost-basis-${invoiceId}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <Calculator className="h-4 w-4 text-primary" />
          Order Cost Basis, Landed Cost &amp; COGS
        </div>
        <div className="flex items-center gap-2">
          {report && (
            <Badge variant="outline" className="text-[10px] font-mono">
              Equip ${report.rates.equipmentWearCostPerSqft.toFixed(2)} + Emp ${report.rates.employmentCostPerSqft.toFixed(2)} / ft²
            </Badge>
          )}
          <Link
            href="/settings"
            className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-primary"
          >
            <Settings2 className="h-3 w-3" />
            Edit rates
          </Link>
        </div>
      </div>

      {isLoading ? (
        <div className="text-xs text-muted-foreground flex items-center gap-1.5 py-2">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Calculating order, material-order, bundle, and slab cost basis…
        </div>
      ) : isError || !report ? (
        <p className="text-xs text-muted-foreground">Could not calculate cost basis for this order.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <CostKpiTile
              label="Commercial FOB"
              value={usd(report.order.fobCost)}
              sub={`Proforma ${usd(report.order.proformaCost)} · ${usd(report.order.fobPerSqft)}/ft²`}
            />
            <CostKpiTile
              label="Purchase Price Variance"
              value={fmtSignedUsd(report.order.purchasePriceVariance)}
              sub={`Invoice FOB − Proforma · ${fmtSignedPerSqft(resolvePpvPerSqft(report.order))}`}
              tone={Math.abs(report.order.purchasePriceVariance) > 5 ? "warn" : "default"}
            />
            <CostKpiTile
              label="Customs + Freight"
              value={usd(report.order.customsDutyCost + report.order.freightLogisticsCost)}
              sub={`Duty ${usd(report.order.customsDutyCost)} · Freight ${usd(report.order.freightLogisticsCost)}`}
            />
            <CostKpiTile
              label="Landed Cost"
              value={usd(report.order.landedCost)}
              sub={`${usd(report.order.landedCostPerSqft)} / ft² · ${report.order.sqFt.toFixed(2)} ft²`}
            />
            <CostKpiTile
              label="Equip Wear + Employment"
              value={usd(report.order.equipmentWearCost + report.order.employmentCost)}
              sub={`Equip ${usd(report.order.equipmentWearCost)} · Emp ${usd(report.order.employmentCost)}`}
            />
            <CostKpiTile
              label="Gross Cost / COGS Basis"
              value={usd(report.order.grossCost)}
              sub={`${usd(report.order.grossCostPerSqft)} / ft² (${report.order.slabCount} slabs)`}
              tone="accent"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {(
              [
                ["materialOrders", `Material Orders (${report.materialOrders.length})`],
                ["bundles", `Bundles (${report.bundles.length})`],
                ["slabs", `Slabs (${report.slabs.length})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                data-testid={`tab-cost-basis-${key}`}
                className={cn(
                  "px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors",
                  tab === key
                    ? "bg-foreground text-background border-foreground"
                    : "bg-background text-muted-foreground border-border hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <CostHierarchyTable tab={tab} report={report} />
        </>
      )}
    </section>
  );
}
