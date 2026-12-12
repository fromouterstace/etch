import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useRoute, useLocation } from "wouter";
import {
  ArrowLeft,
  ExternalLink,
  FolderOpen,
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
  Plus,
  Trash2,
} from "lucide-react";
import {
  useGetSupplierPerformance,
  getGetSupplierPerformanceQueryKey,
  useListSuppliers,
  useAddSupplierPoc,
  useRemoveSupplierPoc,
  type SupplierPocInput,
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
import { ShipmentDocumentPacket, type ShipmentDocumentRecord } from "@/components/shipment-document-packet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { useInvalidateAll } from "@/lib/invalidate";
import { usd, errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";

type Tab = "birthstones" | "containers" | "orderDetails" | "slabs";
const blankPoc: SupplierPocInput = { name: "", title: "", email: "", phone: "" };
const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

function extractOrderNumber(supplierInvoiceRef?: string | null, fallbackContainer?: string | null): string {
  if (supplierInvoiceRef) {
    const idx = supplierInvoiceRef.indexOf("_");
    if (idx > 0 && idx < supplierInvoiceRef.length - 1) {
      return supplierInvoiceRef.slice(idx + 1);
    }
    return supplierInvoiceRef;
  }
  return fallbackContainer?.replace(/[\s-]/g, "") || "Order";
}

export default function SupplierDetail() {
  const [, params] = useRoute("/suppliers/:supplierName");
  const [, navigate] = useLocation();
  const supplierParam = params?.supplierName ? decodeURIComponent(params.supplierName) : "";

  const [tab, setTab] = useState<Tab>("birthstones");
  const [selectedOrderNumber, setSelectedOrderNumber] = useState<string | null>(null);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [pocFormOpen, setPocFormOpen] = useState(false);
  const [pocForm, setPocForm] = useState<SupplierPocInput>(blankPoc);
  const [removeTarget, setRemoveTarget] = useState<{ id: number; name: string } | null>(null);

  const { data: allSuppliers = [] } = useListSuppliers();
  const addPoc = useAddSupplierPoc();
  const removePoc = useRemoveSupplierPoc();
  const invalidate = useInvalidateAll();
  const { toast } = useToast();
  const { data, isLoading, isError, error, refetch } = useGetSupplierPerformance(supplierParam, {
    query: {
      enabled: Boolean(supplierParam),
      queryKey: getGetSupplierPerformanceQueryKey(supplierParam),
    },
  });
  const supplierIdForDocs = data?.supplier?.id ?? null;
  const { data: supplierDocsData } = useQuery<{ documents: ShipmentDocumentRecord[] }>({
    queryKey: ["shipment-documents", `supplierId=${supplierIdForDocs}`],
    queryFn: async () => {
      const res = await fetch(apiUrl(`/api/shipment-documents?supplierId=${supplierIdForDocs}`), {
        credentials: "include",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as { documents: ShipmentDocumentRecord[] };
    },
    enabled: Boolean(supplierIdForDocs),
  });
  const setPocField = (field: keyof SupplierPocInput, value: string) =>
    setPocForm((form) => ({ ...form, [field]: value }));
  const submitPoc = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!pocForm.name.trim()) return;
    addPoc.mutate(
      {
        supplierName: supplierParam,
        data: {
          name: pocForm.name.trim(),
          title: pocForm.title?.trim() || undefined,
          email: pocForm.email?.trim() || undefined,
          phone: pocForm.phone?.trim() || undefined,
        },
      },
      {
        onSuccess: (created) => {
          invalidate();
          setPocForm(blankPoc);
          setPocFormOpen(false);
          toast({ title: "Point of contact added", description: created.name });
        },
        onError: (mutationError) =>
          toast({
            title: "Could not add point of contact",
            description: errMsg(mutationError),
            variant: "destructive",
          }),
      },
    );
  };
  const confirmRemovePoc = () => {
    if (!removeTarget) return;
    removePoc.mutate(
      { supplierName: supplierParam, pocId: removeTarget.id },
      {
        onSuccess: () => {
          invalidate();
          toast({ title: "Point of contact removed", description: removeTarget.name });
          setRemoveTarget(null);
        },
        onError: (mutationError) =>
          toast({
            title: "Could not remove point of contact",
            description: errMsg(mutationError),
            variant: "destructive",
          }),
      },
    );
  };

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

  const { supplier, metrics, birthstones, containers, invoices, pocs, slabs } = data;
  const totalSqM = (metrics.totalSqFt * 0.092903).toFixed(2);
  const tcfSlabs = slabs.filter((s) => s.whId === 2).length;
  const tcfIntakeSlabs = Math.max(
    0,
    tcfSlabs - metrics.availableShowroomSlabs - metrics.lockedInQuotesSlabs,
  );
  const packingLists = invoices.flatMap((inv) =>
    inv.packingList
      ? [
          {
            ...inv.packingList,
            vendorInvoiceNumber: inv.vendorInvoiceNumber,
            containerNumber: inv.containerNumber.replace(/[\s-]/g, ""),
            supplierInvoiceRef: inv.supplierInvoiceRef,
            invoiceDocumentUrl: inv.documentUrl,
          },
        ]
      : [],
  );
  const supplierShipmentDocs = supplierDocsData?.documents ?? [];
  const orderGroups = Array.from(
    invoices
      .reduce((acc, inv) => {
        const normalizedContainer = inv.containerNumber.replace(/[\s-]/g, "").toUpperCase();
        const orderNumber = extractOrderNumber(inv.supplierInvoiceRef, normalizedContainer);
        const existing = acc.get(orderNumber);
        if (existing) {
          existing.invoices.push(inv);
        } else {
          acc.set(orderNumber, {
            orderNumber,
            containerNumber: normalizedContainer,
            vendorInvoiceNumber: inv.vendorInvoiceNumber,
            invoiceDate: inv.invoiceDate ?? null,
            etaDate: inv.etaDate ?? null,
            totalAmount: inv.totalAmount ?? null,
            invoices: [inv],
          });
        }
        return acc;
      }, new Map<string, {
        orderNumber: string;
        containerNumber: string;
        vendorInvoiceNumber: string;
        invoiceDate: string | null;
        etaDate: string | null;
        totalAmount: number | null;
        invoices: typeof invoices;
      }>())
      .values(),
  ).map((grp) => {
    const matchingDocs = supplierShipmentDocs.filter(
      (d) =>
        (d.containerNumber ?? "").replace(/[\s-]/g, "").toUpperCase() === grp.containerNumber,
    );
    const distinctDocTypes = new Set(matchingDocs.map((d) => d.docType)).size;
    const hasPackingList = grp.invoices.some((i) => Boolean(i.packingList));
    return {
      ...grp,
      shipmentDocs: matchingDocs,
      distinctDocTypes,
      hasPackingList,
    };
  });
  const activeOrder = orderGroups.find((g) => g.orderNumber === selectedOrderNumber) ?? null;

  const invoiceContainerByVendorInv = new Map(
    invoices.map((inv) => [inv.vendorInvoiceNumber, inv.containerNumber.replace(/[\s-]/g, "")]),
  );
  const groupedContainers = Array.from(
    containers
      .reduce((acc, c) => {
        const physicalContainer =
          invoiceContainerByVendorInv.get(c.vendorInvoiceNumber) ??
          c.containerNumber.replace(/-\d+$/, "").replace(/[\s-]/g, "");
        const key = `${physicalContainer}::${c.vendorInvoiceNumber}`;
        const existing = acc.get(key);
        if (existing) {
          if (c.birthstoneCode && !existing.birthstoneCodes.includes(c.birthstoneCode)) {
            existing.birthstoneCodes.push(c.birthstoneCode);
          }
          existing.bundleCount += c.bundleCount;
          existing.slabCount += c.slabCount;
          if (!existing.etaDate && c.etaDate) existing.etaDate = c.etaDate;
        } else {
          acc.set(key, {
            id: c.id,
            containerNumber: physicalContainer,
            vendorInvoiceNumber: c.vendorInvoiceNumber,
            birthstoneCodes: c.birthstoneCode ? [c.birthstoneCode] : [],
            denCode: c.denCode,
            movementStage: c.movementStage,
            stageLabel: c.stageLabel,
            bundleCount: c.bundleCount,
            slabCount: c.slabCount,
            etaDate: c.etaDate ?? null,
          });
        }
        return acc;
      }, new Map<string, {
        id: number;
        containerNumber: string;
        vendorInvoiceNumber: string;
        birthstoneCodes: string[];
        denCode: string;
        movementStage: number;
        stageLabel: string;
        bundleCount: number;
        slabCount: number;
        etaDate: string | null;
      }>())
      .values(),
  );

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
      label: "Site TCF (TCF Facility)",
      badge: "TCF",
      badgeCls: "bg-foreground text-background",
      count: tcfSlabs,
      sub: `${tcfIntakeSlabs > 0 ? `${tcfIntakeSlabs} intake · ` : ""}${metrics.availableShowroomSlabs} available · ${metrics.lockedInQuotesSlabs} quoted`,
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

      <section className="bg-card border border-card-border rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">Points of contact</h2>
            <p className="text-xs text-muted-foreground mt-1">
              Supplier contacts who can help with orders, shipping, or invoices.
            </p>
          </div>
          <Button
            type="button"
            data-testid="button-add-supplier-poc"
            onClick={() => setPocFormOpen((open) => !open)}
            className="rounded-lg"
            variant={pocFormOpen ? "outline" : "default"}
          >
            <Plus className="w-4 h-4" />
            {pocFormOpen ? "Close form" : "Add POC"}
          </Button>
        </div>

        {pocFormOpen && (
          <form
            onSubmit={submitPoc}
            className="rounded-lg border border-border bg-secondary/30 p-4 space-y-3"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="supplier-poc-name">Name *</Label>
                <Input
                  id="supplier-poc-name"
                  data-testid="input-supplier-poc-name"
                  required
                  value={pocForm.name}
                  onChange={(event) => setPocField("name", event.target.value)}
                  placeholder="Contact name"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="supplier-poc-title">Role or title</Label>
                <Input
                  id="supplier-poc-title"
                  value={pocForm.title ?? ""}
                  onChange={(event) => setPocField("title", event.target.value)}
                  placeholder="Export coordinator"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="supplier-poc-email">Email</Label>
                <Input
                  id="supplier-poc-email"
                  type="email"
                  value={pocForm.email ?? ""}
                  onChange={(event) => setPocField("email", event.target.value)}
                  placeholder="name@example.com"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="supplier-poc-phone">Phone</Label>
                <Input
                  id="supplier-poc-phone"
                  type="tel"
                  value={pocForm.phone ?? ""}
                  onChange={(event) => setPocField("phone", event.target.value)}
                  placeholder="+1 555 010 1234"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setPocForm(blankPoc);
                  setPocFormOpen(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={addPoc.isPending || !pocForm.name.trim()}>
                {addPoc.isPending ? "Adding…" : "Add contact"}
              </Button>
            </div>
          </form>
        )}

        {pocs.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
            No points of contact have been added for this supplier yet.
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {pocs.map((poc) => (
              <article
                key={poc.id}
                data-testid={`supplier-poc-${poc.id}`}
                className="rounded-lg border border-border p-4 flex items-start justify-between gap-3"
              >
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <User className="w-4 h-4 text-muted-foreground" />
                    <span className="font-medium">{poc.name}</span>
                    {poc.isPrimary && (
                      <span className="rounded-full bg-blue-50 text-blue-700 px-2 py-0.5 text-[10px] font-medium">
                        Primary
                      </span>
                    )}
                  </div>
                  {poc.title && <p className="text-xs text-muted-foreground pl-6">{poc.title}</p>}
                  <div className="pl-6 space-y-1 text-xs">
                    {poc.email && (
                      <a className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground" href={`mailto:${poc.email}`}>
                        <Mail className="w-3.5 h-3.5" />{poc.email}
                      </a>
                    )}
                    {poc.phone && (
                      <a className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground" href={`tel:${poc.phone}`}>
                        <Phone className="w-3.5 h-3.5" />{poc.phone}
                      </a>
                    )}
                    {!poc.email && !poc.phone && <span className="text-muted-foreground">No email or phone listed</span>}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${poc.name}`}
                  title={`Remove ${poc.name}`}
                  data-testid={`button-remove-supplier-poc-${poc.id}`}
                  onClick={() => setRemoveTarget({ id: poc.id, name: poc.name })}
                  className="text-muted-foreground hover:text-destructive shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </article>
            ))}
          </div>
        )}
      </section>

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
            {groupedContainers.length}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            {metrics.totalBundles} bundles · {metrics.invoiceCount} {metrics.invoiceCount === 1 ? "invoice" : "invoices"} · {packingLists.length} packing {packingLists.length === 1 ? "list" : "lists"}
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
              ["containers", `Containers (${groupedContainers.length})`],
              ["orderDetails", `Order Details (${orderGroups.length})`],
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
          groupedContainers.length === 0 ? (
            <Empty title="No containers recorded yet" hint="Upload a supplier invoice to create a container order at Den 0.0.1." />
          ) : (
            <div className="bg-card border border-card-border rounded-xl overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className={th}>Container</th>
                    <th className={th}>Vendor Invoice</th>
                    <th className={th}>Birthstones</th>
                    <th className={th}>Den</th>
                    <th className={th}>Stage</th>
                    <th className={th + " text-right"}>Bundles / Slabs</th>
                    <th className={th}>ETA</th>
                  </tr>
                </thead>
                <tbody>
                  {groupedContainers.map((c) => (
                    <tr key={c.id} className={rowCls}>
                      <td className={td + " font-mono font-semibold whitespace-nowrap"}>{c.containerNumber}</td>
                      <td className={td + " font-mono text-xs whitespace-nowrap"}>{c.vendorInvoiceNumber}</td>
                      <td className={td}>
                        <div className="flex flex-wrap gap-1">
                          {c.birthstoneCodes.map((code) => (
                            <Birth key={code} code={code} />
                          ))}
                        </div>
                      </td>
                      <td className={td}><Den code={c.denCode} /></td>
                      <td className={td}>
                        <Stage n={c.movementStage} label={c.stageLabel} />
                      </td>
                      <td className={td + " text-right font-mono whitespace-nowrap"}>{c.bundleCount} / {c.slabCount}</td>
                      <td className={td + " font-mono text-xs text-muted-foreground whitespace-nowrap"}>{c.etaDate ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {tab === "orderDetails" && (
          orderGroups.length === 0 ? (
            <Empty
              title="No orders recorded yet"
              hint="Click Add Supplier Invoice to parse an invoice with Claude and start an Order Details packet."
            />
          ) : (
            <div className="bg-card border border-card-border rounded-xl overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className={th}>Order Number</th>
                    <th className={th}>Container</th>
                    <th className={th}>Vendor Invoice #</th>
                    <th className={th}>Documentation</th>
                    <th className={th}>Invoice Date</th>
                    <th className={th + " text-right"}>FOB Total</th>
                    <th className={th + " text-right"}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {orderGroups.map((ord) => (
                    <tr
                      key={ord.orderNumber}
                      onClick={() => setSelectedOrderNumber(ord.orderNumber)}
                      data-testid={`row-order-details-${ord.orderNumber}`}
                      className={rowCls + " cursor-pointer"}
                    >
                      <td className={td + " font-mono font-semibold text-primary whitespace-nowrap"}>
                        {ord.orderNumber}
                      </td>
                      <td className={td + " font-mono text-xs whitespace-nowrap"}>
                        {ord.containerNumber}
                      </td>
                      <td className={td + " font-mono text-xs whitespace-nowrap"}>
                        {ord.vendorInvoiceNumber}
                      </td>
                      <td className={td}>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="secondary" className="text-[10px]">
                            Invoice ({ord.invoices.length})
                          </Badge>
                          <Badge
                            variant={ord.hasPackingList ? "secondary" : "outline"}
                            className="text-[10px]"
                          >
                            {ord.hasPackingList ? "Packing List ✓" : "Packing List pending"}
                          </Badge>
                          <Badge variant="outline" className="text-[10px] font-mono">
                            {ord.distinctDocTypes}/7 Shipping Docs
                          </Badge>
                        </div>
                      </td>
                      <td className={td + " font-mono text-xs whitespace-nowrap"}>
                        {ord.invoiceDate ?? "—"}
                      </td>
                      <td className={td + " text-right font-mono whitespace-nowrap"}>
                        {ord.totalAmount != null ? usd(ord.totalAmount) : "—"}
                      </td>
                      <td className={td + " text-right whitespace-nowrap"}>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs gap-1.5"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedOrderNumber(ord.orderNumber);
                          }}
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          View Documents
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        <Dialog
          open={Boolean(activeOrder)}
          onOpenChange={(open) => {
            if (!open) setSelectedOrderNumber(null);
          }}
        >
          <DialogContent className="sm:max-w-3xl max-h-[88vh] flex flex-col">
            {activeOrder && (
              <>
                <DialogHeader>
                  <DialogTitle className="flex flex-wrap items-center gap-2 font-mono">
                    <span>Order {activeOrder.orderNumber}</span>
                    <Badge variant="outline" className="text-xs font-mono">
                      {activeOrder.containerNumber}
                    </Badge>
                  </DialogTitle>
                  <DialogDescription>
                    Unified order documentation packet for {supplier.name} · Vendor Invoice{" "}
                    {activeOrder.vendorInvoiceNumber}
                    {activeOrder.invoiceDate ? ` · ${activeOrder.invoiceDate}` : ""}
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-4 overflow-y-auto pr-1 py-1">
                  {/* 1. Supplier Invoice */}
                  <div className="rounded-lg border border-border bg-card p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold">
                        <FileText className="h-4 w-4 text-primary" />
                        Supplier Invoice
                      </div>
                      <Badge variant="secondary" className="text-[10px] font-mono">
                        Den 0.0.1 / 1.0.0
                      </Badge>
                    </div>
                    <div className="divide-y divide-border/60">
                      {activeOrder.invoices.map((invRow) => (
                        <div
                          key={invRow.id}
                          className="py-2 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <div className="space-y-0.5">
                            <div className="font-mono font-semibold">
                              {invRow.supplierInvoiceRef ?? invRow.vendorInvoiceNumber}
                            </div>
                            <div className="text-[11px] text-muted-foreground flex flex-wrap gap-2">
                              <span>Vendor Inv: {invRow.vendorInvoiceNumber}</span>
                              {invRow.invoiceDate && <span>Date: {invRow.invoiceDate}</span>}
                              {invRow.etaDate && <span>ETA: {invRow.etaDate}</span>}
                              {invRow.totalAmount != null && (
                                <span className="font-mono font-medium text-foreground">
                                  FOB: {usd(invRow.totalAmount)}
                                </span>
                              )}
                              <span>By: {invRow.ingestedBy}</span>
                            </div>
                          </div>
                          {invRow.documentUrl ? (
                            <a
                              href={invRow.documentUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              data-testid={`link-invoice-document-${invRow.id}`}
                              className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium hover:bg-muted"
                            >
                              View Invoice PDF
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">No PDF attached</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* 2. Supplier Packing List */}
                  <div className="rounded-lg border border-border bg-card p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold">
                        <Package className="h-4 w-4 text-primary" />
                        Supplier Packing List
                      </div>
                      <Badge variant="secondary" className="text-[10px] font-mono">
                        Den 1.0.1
                      </Badge>
                    </div>
                    {activeOrder.invoices.some((i) => Boolean(i.packingList)) ? (
                      <div className="divide-y divide-border/60">
                        {activeOrder.invoices.map((invRow) =>
                          invRow.packingList ? (
                            <div
                              key={invRow.packingList.id}
                              className="py-2 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-xs"
                            >
                              <div className="space-y-0.5">
                                <div className="font-mono font-semibold">
                                  {invRow.packingList.supplierPackingListRef ??
                                    invRow.packingList.documentFileName}
                                </div>
                                <div className="text-[11px] text-muted-foreground flex flex-wrap gap-2">
                                  <span>
                                    {invRow.packingList.totalBundleCount} crates ·{" "}
                                    {invRow.packingList.totalSlabCount} slabs
                                  </span>
                                  {invRow.packingList.mappedSlabCount > 0 && (
                                    <span>
                                      Mapped: {invRow.packingList.mappedBundleCount} bundles /{" "}
                                      {invRow.packingList.mappedSlabCount} slabs
                                    </span>
                                  )}
                                  <span>By: {invRow.packingList.ingestedBy}</span>
                                </div>
                              </div>
                              <a
                                href={invRow.packingList.documentUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                data-testid={`link-packing-list-document-${invRow.packingList.id}`}
                                className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium hover:bg-muted"
                              >
                                View Packing List PDF
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            </div>
                          ) : null,
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        No packing list ingested for this order yet. Ingest with Claude at Warehouse Den 1.0.1.
                      </p>
                    )}
                  </div>

                  {/* 3. Subsequent Shipment, Customs & Freight Documentation */}
                  <ShipmentDocumentPacket
                    mode="order"
                    containerNumber={activeOrder.containerNumber}
                    supplierId={supplier.id}
                    supplierCode={supplier.supplierCode}
                  />
                </div>
              </>
            )}
          </DialogContent>
        </Dialog>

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

      <AlertDialog open={!!removeTarget} onOpenChange={(open) => !open && setRemoveTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this point of contact?</AlertDialogTitle>
            <AlertDialogDescription>
              {removeTarget?.name} will no longer appear on this supplier page. Supplier history will remain intact.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removePoc.isPending}>Keep contact</AlertDialogCancel>
            <AlertDialogAction
              disabled={removePoc.isPending}
              onClick={(event) => {
                event.preventDefault();
                confirmRemovePoc();
              }}
            >
              {removePoc.isPending ? "Removing…" : "Remove contact"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
