import { useState } from "react";
import { Link, useRoute, useLocation } from "wouter";
import {
  ArrowLeft,
  Globe,
  User,
  Mail,
  Phone,
  FileUp,
  Layers,
  TrendingUp,
  DollarSign,
  Package,
  BarChart3,
  FileText,
} from "lucide-react";
import {
  useGetSupplierPerformance,
  getGetSupplierPerformanceQueryKey,
  useListSuppliers,
} from "@workspace/api-client-react";
import {
  Den,
  Qbr,
  Stage,
  Birth,
  Empty,
  ErrorState,
  TableSkeleton,
  th,
  td,
  rowCls,
} from "@/components/bits";
import { SupplierInvoiceIngestDialog } from "@/components/supplier-invoice-ingest-dialog";
import { Button } from "@/components/ui/button";
import { usd, errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";

type Tab = "birthstones" | "containers" | "invoices" | "slabs";

export default function SupplierDetail() {
  const [, params] = useRoute("/suppliers/:supplierName");
  const [, navigate] = useLocation();
  const supplierParam = params?.supplierName ? decodeURIComponent(params.supplierName) : "";

  const [tab, setTab] = useState<Tab>("birthstones");
  const [invoiceOpen, setInvoiceOpen] = useState(false);

  const { data: allSuppliers = [] } = useListSuppliers();
  const { data, isLoading, isError, error, refetch } = useGetSupplierPerformance(supplierParam, {
    query: {
      enabled: Boolean(supplierParam),
      queryKey: getGetSupplierPerformanceQueryKey(supplierParam),
    },
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Link href="/suppliers" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Suppliers
        </Link>
        <TableSkeleton />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="space-y-4">
        <Link href="/suppliers" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Suppliers
        </Link>
        <ErrorState onRetry={() => refetch()} msg={errMsg(error)} />
      </div>
    );
  }

  const { supplier, metrics, birthstones, containers, invoices, slabs } = data;
  const totalSqM = (metrics.totalSqFt * 0.092903).toFixed(2);

  const phaseCards = [
    {
      label: "Site OTW (Transit)",
      badge: "OTW",
      badgeCls: "bg-blue-500 text-white",
      count: metrics.inTransitSlabs,
    },
    {
      label: "Site HOU (Houston)",
      badge: "HOU",
      badgeCls: "bg-emerald-200 text-emerald-900",
      count: metrics.houstonSlabs,
    },
    {
      label: "Site TCF (Showroom + Quotes)",
      badge: "TCF",
      badgeCls: "bg-foreground text-background",
      count: metrics.availableShowroomSlabs + metrics.lockedInQuotesSlabs,
      sub: `${metrics.availableShowroomSlabs} available · ${metrics.lockedInQuotesSlabs} quoted`,
    },
    {
      label: "Sold / Delivered",
      badge: "SOLD",
      badgeCls: "bg-rose-100 text-rose-800",
      count: metrics.soldSlabs,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Top breadcrumb + Supplier Header */}
      <div>
        <Link
          href="/suppliers"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground mb-3"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          All Suppliers
        </Link>

        <div className="bg-card border border-card-border rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-foreground text-background font-mono text-sm font-bold">
                {supplier.supplierCode}
              </span>
              <h1 className="text-2xl font-bold text-foreground tracking-tight">
                {supplier.name}
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
              {supplier.country && (
                <span className="inline-flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5" />
                  {supplier.country}
                </span>
              )}
              {supplier.contactName && (
                <span className="inline-flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5" />
                  {supplier.contactName}
                </span>
              )}
              {supplier.contactEmail && (
                <span className="inline-flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5" />
                  {supplier.contactEmail}
                </span>
              )}
              {supplier.contactPhone && (
                <span className="inline-flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5" />
                  {supplier.contactPhone}
                </span>
              )}
            </div>
            {supplier.notes && (
              <p className="text-xs text-muted-foreground pt-1">{supplier.notes}</p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              onClick={() => setInvoiceOpen(true)}
              className="rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
            >
              <FileUp className="w-4 h-4" />
              Add Supplier Invoice
            </Button>
          </div>
        </div>
      </div>

      {/* Pastel Performance KPI Tiles (matching Payments / CRM aesthetic) */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="rounded-xl p-4 bg-emerald-50/80 border border-emerald-100">
          <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
            <Layers className="w-3.5 h-3.5" />
            Total Slabs
          </div>
          <div className="text-xl font-bold font-mono text-emerald-900 mt-1.5">
            {metrics.totalSlabs}
          </div>
          <div className="text-[11px] text-emerald-700/80 mt-0.5 font-mono">
            {metrics.totalSqFt.toFixed(1)} ft² ({totalSqM} m²)
          </div>
        </div>

        <div className="rounded-xl p-4 bg-rose-50/80 border border-rose-100">
          <div className="flex items-center gap-1.5 text-xs font-medium text-rose-700">
            <TrendingUp className="w-3.5 h-3.5" />
            Sell-Through
          </div>
          <div className="text-xl font-bold font-mono text-rose-900 mt-1.5">
            {metrics.sellThroughRate}%
          </div>
          <div className="text-[11px] text-rose-700/80 mt-0.5">
            {metrics.soldSlabs} sold · {metrics.lockedInQuotesSlabs} quoted
          </div>
        </div>

        <div className="rounded-xl p-4 bg-violet-50/80 border border-violet-100">
          <div className="flex items-center gap-1.5 text-xs font-medium text-violet-700">
            <DollarSign className="w-3.5 h-3.5" />
            Realized Revenue
          </div>
          <div className="text-xl font-bold font-mono text-violet-900 mt-1.5">
            {usd(metrics.realizedRevenue)}
          </div>
          <div className="text-[11px] text-violet-700/80 mt-0.5">Paid & closed sales</div>
        </div>

        <div className="rounded-xl p-4 bg-amber-50/80 border border-amber-100">
          <div className="flex items-center gap-1.5 text-xs font-medium text-amber-800">
            <BarChart3 className="w-3.5 h-3.5" />
            Quoted Pipeline
          </div>
          <div className="text-xl font-bold font-mono text-amber-900 mt-1.5">
            {usd(metrics.quotedPipelineValue)}
          </div>
          <div className="text-[11px] text-amber-800/80 mt-0.5">Active quotes & invoices</div>
        </div>

        <div className="rounded-xl p-4 bg-cyan-50/80 border border-cyan-100">
          <div className="flex items-center gap-1.5 text-xs font-medium text-cyan-800">
            <Package className="w-3.5 h-3.5" />
            Inventory Value
          </div>
          <div className="text-xl font-bold font-mono text-cyan-950 mt-1.5">
            {usd(metrics.inventoryValue)}
          </div>
          <div className="text-[11px] text-cyan-800/80 mt-0.5">
            Avg {usd(metrics.avgPricePerSqFt)}/ft²
          </div>
        </div>

        <div className="rounded-xl p-4 bg-card border border-card-border">
          <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <FileText className="w-3.5 h-3.5" />
            Orders & Invoices
          </div>
          <div className="text-xl font-bold font-mono text-foreground mt-1.5">
            {metrics.totalContainers}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            {metrics.totalBundles} bundles · {metrics.invoiceCount} invoices
          </div>
        </div>
      </div>

      {/* Site Distribution Breakdown */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {phaseCards.map((p) => (
          <div
            key={p.badge}
            className="bg-card border border-card-border rounded-xl p-4 flex items-center justify-between"
          >
            <div>
              <div className="text-xs text-muted-foreground">{p.label}</div>
              <div className="text-xl font-bold font-mono mt-1">{p.count} slabs</div>
              {p.sub && <div className="text-[11px] text-muted-foreground mt-0.5">{p.sub}</div>}
            </div>
            <span className={cn("px-2.5 py-0.5 rounded-full text-xs font-semibold", p.badgeCls)}>
              {p.badge}
            </span>
          </div>
        ))}
      </div>

      {/* Tabbed Detail Ledger */}
      <div className="space-y-4">
        <div className="bg-secondary/60 p-1 rounded-xl inline-flex flex-wrap gap-1 border border-border">
          {(
            [
              ["birthstones", `Birthstones (${birthstones.length})`],
              ["containers", `Containers (${containers.length})`],
              ["invoices", `Invoices (${invoices.length})`],
              ["slabs", `Slabs (${slabs.length})`],
            ] as [Tab, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={cn(
                "px-4 py-1.5 rounded-lg text-xs font-medium transition-colors",
                tab === key
                  ? "bg-card text-foreground shadow-sm border border-border/60"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "birthstones" && (
          birthstones.length === 0 ? (
            <Empty title="No Birthstones for this supplier yet" hint="Ingest an invoice or register a Birthstone to track materials." />
          ) : (
            <div className="bg-card border border-card-border rounded-xl overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className={th}>Birthstone Code</th>
                    <th className={th}>Class</th>
                    <th className={th}>Species</th>
                    <th className={th}>Finish</th>
                    <th className={th + " text-right"}>Default $/ft²</th>
                    <th className={th + " text-right"}>Slabs</th>
                  </tr>
                </thead>
                <tbody>
                  {birthstones.map((b) => (
                    <tr key={b.id} className={rowCls}>
                      <td className={td}><Birth code={b.birthstoneCode} /></td>
                      <td className={td}>{b.stoneClassName}</td>
                      <td className={td + " font-medium"}>{b.stoneSpeciesName}</td>
                      <td className={td}>{b.stoneFinishName}</td>
                      <td className={td + " text-right font-mono"}>{usd(b.defaultPricePerSqFt)}</td>
                      <td className={td + " text-right font-mono"}>{b.slabCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {tab === "containers" && (
          containers.length === 0 ? (
            <Empty title="No material orders recorded yet" hint="Upload a supplier invoice to create one grouped supplier order at Den 0.0.1." />
          ) : (
            <div className="bg-card border border-card-border rounded-xl overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className={th}>Container</th>
                    <th className={th}>Vendor Invoice</th>
                    <th className={th}>Birthstone</th>
                    <th className={th}>Den</th>
                    <th className={th}>Stage</th>
                    <th className={th + " text-right"}>Bundles / Slabs</th>
                    <th className={th}>ETA</th>
                  </tr>
                </thead>
                <tbody>
                  {containers.map((c) => (
                    <tr key={c.id} className={rowCls}>
                      <td className={td + " font-mono font-semibold"}>{c.containerNumber}</td>
                      <td className={td + " font-mono text-xs"}>{c.vendorInvoiceNumber}</td>
                      <td className={td}><Birth code={c.birthstoneCode} /></td>
                      <td className={td}><Den code={c.denCode} /></td>
                      <td className={td}>
                        <Stage n={c.movementStage} label={c.stageLabel} />
                      </td>
                      <td className={td + " text-right font-mono"}>{c.bundleCount} / {c.slabCount}</td>
                      <td className={td + " font-mono text-xs text-muted-foreground"}>{c.etaDate ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {tab === "invoices" && (
          invoices.length === 0 ? (
            <Empty title="No invoices recorded yet" hint="Click Add Supplier Invoice to parse an invoice with Claude." />
          ) : (
            <div className="bg-card border border-card-border rounded-xl overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className={th}>Vendor Invoice #</th>
                    <th className={th}>Container</th>
                    <th className={th}>Invoice Date</th>
                    <th className={th}>ETA</th>
                    <th className={th + " text-right"}>Total</th>
                    <th className={th}>Ingested By</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((invRow) => (
                    <tr key={invRow.id} className={rowCls}>
                      <td className={td + " font-mono font-semibold"}>{invRow.vendorInvoiceNumber}</td>
                      <td className={td + " font-mono text-xs"}>{invRow.containerNumber}</td>
                      <td className={td + " font-mono text-xs"}>{invRow.invoiceDate ?? "—"}</td>
                      <td className={td + " font-mono text-xs"}>{invRow.etaDate ?? "—"}</td>
                      <td className={td + " text-right font-mono"}>
                        {invRow.totalAmount != null ? usd(invRow.totalAmount) : "—"}
                      </td>
                      <td className={td + " font-mono text-xs text-muted-foreground"}>{invRow.ingestedBy}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {tab === "slabs" && (
          slabs.length === 0 ? (
            <Empty title="No slabs for this supplier" hint="Slabs will appear here once containers are created." />
          ) : (
            <div className="bg-card border border-card-border rounded-xl overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className={th}>QBR Slab ID</th>
                    <th className={th}>Material</th>
                    <th className={th}>Den</th>
                    <th className={th}>Stage</th>
                    <th className={th + " text-right"}>Sq Ft</th>
                    <th className={th + " text-right"}>Quote Price</th>
                  </tr>
                </thead>
                <tbody>
                  {slabs.map((s) => (
                    <tr
                      key={s.id}
                      onClick={() => navigate(`/slabs/${s.id}`)}
                      className={rowCls + " cursor-pointer"}
                    >
                      <td className={td}><Qbr value={s.qbrSlabId} /></td>
                      <td className={td}>
                        <div className="font-medium">{s.speciesName}</div>
                        <div className="text-xs text-muted-foreground">
                          {s.stoneClassName} · {s.finishName}
                        </div>
                      </td>
                      <td className={td}><Den code={s.denCode} /></td>
                      <td className={td}>
                        <Stage n={s.movementStage} label={s.stageLabel} />
                      </td>
                      <td className={td + " text-right font-mono"}>{s.sqFt.toFixed(2)}</td>
                      <td className={td + " text-right font-mono"}>
                        {s.salesQuotePrice != null ? usd(s.salesQuotePrice) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>

      <SupplierInvoiceIngestDialog
        open={invoiceOpen}
        onOpenChange={setInvoiceOpen}
        existingSuppliers={allSuppliers}
      />
    </div>
  );
}
