import { useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import {
  Plus,
  Search,
  UserPlus,
  Check,
  Mail,
  ArrowRight,
  ArrowLeft,
  Loader2,
  Receipt,
  Undo2,
  FileText,
} from "lucide-react";
import {
  useListQuotes,
  useListSalesInvoices,
  useListSlabs,
  getListSlabsQueryKey,
  type SalesInvoiceSummary,
  type Slab,
} from "@workspace/api-client-react";
import {
  PageHeader,
  Empty,
  ErrorState,
  TableSkeleton,
  Qbr,
  Den,
  th,
  td,
  rowCls,
} from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useToast } from "@/hooks/use-toast";
import { useOperator } from "@/lib/operator";
import { SlabMarginBadge, useFinancePermissions, useSlabLandedCosts } from "@/components/finance/slab-margin-badge";
import { useInvalidateAll } from "@/lib/invalidate";
import { usd, day, errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

type ClientRecord = {
  id: number;
  nameKey: string;
  name: string;
  email: string | null;
  phone: string | null;
};

type InvoiceLineItem = {
  id: number;
  lineNumber: number;
  lineType: "inventory" | "sales_metadata";
  slabId: number | null;
  qbrSlabId: string | null;
  denCode: string | null;
  originalDenCode: string | null;
  sqFt: number | null;
  description: string;
  amount: number;
};

type InvoiceQuoteDetail = {
  quote: {
    id: number;
    quoteCode: string;
    invoiceCode: string | null;
    clientId: number | null;
    clientName: string;
    clientEmail: string | null;
    clientPhone: string | null;
    shipToContactId: number | null;
    shipToName: string | null;
    shipToCompany: string | null;
    shipToEmail: string | null;
    shipToPhone: string | null;
    shipToAddress: string | null;
    employeeInitials: string;
    salesRepUserId: string;
    stage: number;
    stageLabel: string;
    subtotal: number;
    discountTotal: number;
    depositPercent?: number;
    depositAmount?: number;
    totalAmount: number;
    slabCount: number;
    createdAt: string;
  };
  lineItems: InvoiceLineItem[];
};

function hasCompleteShipTo(quote: InvoiceQuoteDetail["quote"] | null | undefined): boolean {
  return Boolean(
    quote?.shipToName?.trim() &&
      quote.shipToCompany?.trim() &&
      quote.shipToEmail?.trim() &&
      quote.shipToPhone?.trim(),
  );
}

type SalesInvoiceRow = SalesInvoiceSummary[][number];

function isInvoiceClosed(invRow: SalesInvoiceRow): boolean {
  return (
    invRow.stage === 0 ||
    invRow.stage >= 4 ||
    /paid|refunded|void|cancel|closed/i.test(invRow.stageLabel ?? "")
  );
}

function SalesInvoiceRowsTable({ rows }: { rows: SalesInvoiceRow[] }) {
  return (
    <div className="bg-card border border-card-border rounded-sm overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className={th}>Sales Invoice ID</th><th className={th}>Source Quote</th><th className={th}>Client</th>
            <th className={th}>Rep</th><th className={th}>Status &amp; Stage</th><th className={th + " text-right"}>Slabs</th>
            <th className={th + " text-right"}>Total</th><th className={th}>Created</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((invRow) => {
            const isClosed = isInvoiceClosed(invRow);
            const closedLabel = invRow.stage >= 4 || /paid/i.test(invRow.stageLabel ?? "")
              ? "Closed · Paid"
              : "Closed · Lost";
            return (
              <tr key={invRow.id} className={rowCls} data-testid={`row-invoice-${invRow.id}`}>
                <td className={td}>
                  <Link href={`/quotes/${invRow.sourceQuoteId}`} className="font-mono text-[12px] font-semibold text-primary hover:underline">
                    {invRow.invoiceCode ?? "—"}
                  </Link>
                </td>
                <td className={td + " font-mono text-[11px] text-muted-foreground"}>{invRow.quoteCode}</td>
                <td className={td}>
                  <div>{invRow.clientName}</div>
                  {invRow.clientEmail && <div className="text-[11px] text-muted-foreground">{invRow.clientEmail}</div>}
                </td>
                <td className={td + " font-mono text-[11px]"}>{invRow.employeeInitials}</td>
                <td className={td}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      data-testid={`badge-invoice-open-closed-${invRow.id}`}
                      className={
                        isClosed
                          ? "font-mono text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded-sm bg-rose-50 text-rose-700 border border-rose-200"
                          : "font-mono text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded-sm bg-emerald-50 text-emerald-800 border border-emerald-200"
                      }
                    >
                      {isClosed ? closedLabel : "Open"}
                    </span>
                    <span className="text-xs px-1.5 py-0.5 rounded-sm bg-primary/10 text-primary">
                      <span className="font-mono mr-1">{invRow.stage}</span>{invRow.stageLabel}
                    </span>
                  </div>
                </td>
                <td className={td + " text-right font-mono"}>{invRow.slabCount}</td>
                <td className={td + " text-right font-mono font-semibold"}>{usd(invRow.totalAmount)}</td>
                <td className={td + " text-xs"}>{day(invRow.createdAt)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function SalesInvoicesTable({
  isError,
  error,
  isLoading,
  visibleInvoices,
  onRetry,
  onCreate,
}: {
  isError: boolean;
  error: unknown;
  isLoading: boolean;
  visibleInvoices: SalesInvoiceRow[];
  onRetry: () => void;
  onCreate: () => void;
}) {
  if (isError) return <ErrorState onRetry={onRetry} msg={errMsg(error)} />;
  if (isLoading) return <TableSkeleton />;
  if (!visibleInvoices.length) {
    return (
      <Empty
        title="No sales invoices yet"
        hint="Click Create a Sales Invoice to select a client, pick an open Sales Quote, optionally add slabs, and email the final invoice."
      >
        <Button className="rounded-sm" onClick={onCreate}>Create a Sales Invoice</Button>
      </Empty>
    );
  }
  const openInvoices = visibleInvoices.filter((invRow) => !isInvoiceClosed(invRow));
  const closedInvoices = visibleInvoices.filter((invRow) => isInvoiceClosed(invRow));

  return (
    <div className="space-y-6">
      <section className="space-y-2.5" data-testid="section-open-sales-invoices">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">Open Sales Invoices</h2>
            <span className="font-mono text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
              {openInvoices.length}
            </span>
          </div>
          <span className="text-xs text-muted-foreground">Issued invoices awaiting full payment</span>
        </div>
        {openInvoices.length === 0 ? (
          <div className="rounded-sm border border-dashed border-card-border bg-card/50 px-4 py-5 text-center text-xs text-muted-foreground">
            No open sales invoices.
          </div>
        ) : (
          <SalesInvoiceRowsTable rows={openInvoices} />
        )}
      </section>

      <section className="space-y-2.5" data-testid="section-closed-sales-invoices">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">Closed Sales Invoices</h2>
            <span className="font-mono text-[11px] px-2 py-0.5 rounded-full bg-secondary text-muted-foreground border border-border">
              {closedInvoices.length}
            </span>
          </div>
          <span className="text-xs text-muted-foreground">Paid-in-full, cancelled/lost, and archived invoices</span>
        </div>
        {closedInvoices.length === 0 ? (
          <div className="rounded-sm border border-dashed border-card-border bg-card/50 px-4 py-5 text-center text-xs text-muted-foreground">
            No closed sales invoices yet.
          </div>
        ) : (
          <SalesInvoiceRowsTable rows={closedInvoices} />
        )}
      </section>
    </div>
  );
}

function formatSalesRepHeaderLabel(
  salesRepUser: { fullName?: string | null } | null | undefined,
  salesRepCode: string,
): string {
  return salesRepUser?.fullName ?? (salesRepCode || "Profile required");
}

export default function SalesInvoicing() {
  const { salesRepCode, salesRepUser } = useOperator();
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [open, setOpen] = useState(false);

  const {
    data: allQuotes = [],
    isLoading: isQuotesLoading,
    isError: isQuotesError,
    error: quotesError,
    refetch: refetchQuotes,
  } = useListQuotes();
  const {
    data: invoicePayload,
    isLoading: isInvoicesLoading,
    isError: isInvoicesError,
    error: invoicesError,
    refetch: refetchInvoices,
  } = useListSalesInvoices();
  const { data: facilitiesPayload } = useQuery<{
    facilities: Array<{ whId: number; zoneCount: number }>;
  }>({
    queryKey: ["settings-facilities"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/settings/facilities"), { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load facilities");
      return (await res.json()) as { facilities: Array<{ whId: number; zoneCount: number }> };
    },
  });
  const invoiceDenLoc = (facilitiesPayload?.facilities.find((f) => f.whId === 2)?.zoneCount ?? 10) + 2;

  const invoices = invoicePayload?.invoices ?? [];
  const openQuotes = useMemo(
    () => allQuotes.filter((q) => q.stage === 1 && q.salesRepUserId === salesRepCode),
    [allQuotes, salesRepCode],
  );
  const myInvoices = useMemo(
    () => invoices.filter((q) => q.salesRepUserId === salesRepCode),
    [invoices, salesRepCode],
  );
  const visibleInvoices = scope === "mine" ? myInvoices : invoices;

  const invoicedSlabs = useMemo(
    () => visibleInvoices.reduce((sum, q) => sum + q.slabCount, 0),
    [visibleInvoices],
  );
  const invoicedVolume = useMemo(
    () => visibleInvoices.reduce((sum, q) => sum + q.totalAmount, 0),
    [visibleInvoices],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        kicker={`Sales Invoicing · Den 2.${invoiceDenLoc}.<NMMDDYYYYABC> · ${formatSalesRepHeaderLabel(salesRepUser, salesRepCode)}`}
        title="Sales Invoicing"
      >
        <Button
          data-testid="button-create-sales-invoice"
          className="rounded-sm bg-accent text-accent-foreground border-0"
          disabled={!salesRepCode}
          onClick={() => setOpen(true)}
        >
          <Plus className="w-4 h-4" />
          {salesRepCode ? "Create a Sales Invoice" : "Select Your Profile"}
        </Button>
      </PageHeader>

      {!salesRepCode && (
        <div
          data-testid="notice-invoice-profile-required"
          className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        >
          Select your sales profile in the sidebar to see your individual invoice totals and create invoices.
          Your profile choice is saved separately for each signed-in account.
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-card-border bg-card p-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
            Sales Invoices
          </div>
          <div className="mt-1 font-mono text-2xl font-bold" data-testid="kpi-invoice-count">
            {visibleInvoices.length}
          </div>
        </div>
        <div className="rounded-lg border border-card-border bg-card p-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
            Invoiced Slabs
          </div>
          <div className="mt-1 font-mono text-2xl font-bold">{invoicedSlabs}</div>
        </div>
        <div className="rounded-lg border border-card-border bg-card p-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
            Invoiced Volume
          </div>
          <div className="mt-1 font-mono text-2xl font-bold">{usd(invoicedVolume)}</div>
        </div>
        <div className="rounded-lg border border-card-border bg-card p-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
            Open Quotes Ready
          </div>
          <div className="mt-1 font-mono text-2xl font-bold">{openQuotes.length}</div>
        </div>
      </div>

      <div className="inline-flex rounded-md border border-border bg-card p-0.5">
        <button
          type="button"
          onClick={() => setScope("mine")}
          className={cn(
            "px-3 py-1.5 text-xs font-medium rounded-sm transition-colors",
            scope === "mine" ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
          )}
        >
          My Sales Invoices ({myInvoices.length})
        </button>
        <button
          type="button"
          onClick={() => setScope("all")}
          className={cn(
            "px-3 py-1.5 text-xs font-medium rounded-sm transition-colors",
            scope === "all" ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
          )}
        >
          All Team Invoices ({invoices.length})
        </button>
      </div>

      <SalesInvoicesTable
        isError={isQuotesError || isInvoicesError}
        error={invoicesError ?? quotesError}
        isLoading={isQuotesLoading || isInvoicesLoading}
        visibleInvoices={visibleInvoices}
        onRetry={() => { void refetchQuotes(); void refetchInvoices(); }}
        onCreate={() => setOpen(true)}
      />

      <CreateSalesInvoiceSheet open={open} onOpenChange={setOpen} openQuotes={openQuotes} />
    </div>
  );
}

type OpenQuoteItem = {
  id: number;
  quoteCode: string;
  clientName: string;
  clientEmail?: string | null;
  slabCount: number;
  subtotal: number;
  discountTotal: number;
  totalAmount: number;
  createdAt: string;
};

function InvoiceStep1Client({
  clientSearch,
  setClientSearch,
  showCreateClient,
  setShowCreateClient,
  newClient,
  setNewClient,
  busy,
  onCreateClient,
  filteredClients,
  openQuotes,
  selectedClient,
  onSelectClient,
}: {
  clientSearch: string;
  setClientSearch: (v: string) => void;
  showCreateClient: boolean;
  setShowCreateClient: React.Dispatch<React.SetStateAction<boolean>>;
  newClient: { name: string; email: string; phone: string };
  setNewClient: (v: { name: string; email: string; phone: string }) => void;
  busy: string | null;
  onCreateClient: () => void;
  filteredClients: ClientRecord[];
  openQuotes: OpenQuoteItem[];
  selectedClient: ClientRecord | null;
  onSelectClient: (c: ClientRecord) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 min-w-0">
        <div className="relative flex-1 min-w-0">
          <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            data-testid="input-invoice-search-client"
            value={clientSearch}
            onChange={(e) => setClientSearch(e.target.value)}
            placeholder="Search client by name, email, or phone…"
            className="pl-9 rounded-sm w-full"
          />
        </div>
        <Button variant="outline" size="sm" className="shrink-0 whitespace-nowrap" onClick={() => setShowCreateClient((v) => !v)}>
          <UserPlus className="w-4 h-4" />
          New Client
        </Button>
      </div>

      {showCreateClient && (
        <div className="rounded-lg border border-border bg-secondary/40 p-4 space-y-3">
          <div className="text-xs font-semibold">Create New Client</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <Label className="text-[10px] font-mono uppercase">Client Name *</Label>
              <Input value={newClient.name} onChange={(e) => setNewClient({ ...newClient, name: e.target.value })} placeholder="e.g. River Oaks Kitchen Studio" className="rounded-sm bg-white" />
            </div>
            <div>
              <Label className="text-[10px] font-mono uppercase">Email</Label>
              <Input type="email" value={newClient.email} onChange={(e) => setNewClient({ ...newClient, email: e.target.value })} placeholder="client@example.com" className="rounded-sm bg-white" />
            </div>
            <div>
              <Label className="text-[10px] font-mono uppercase">Phone</Label>
              <Input value={newClient.phone} onChange={(e) => setNewClient({ ...newClient, phone: e.target.value })} placeholder="(214) 555-0192" className="rounded-sm bg-white" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setShowCreateClient(false)}>Cancel</Button>
            <Button size="sm" disabled={!newClient.name.trim() || busy === "create-client"} onClick={onCreateClient}>Save &amp; Select Client</Button>
          </div>
        </div>
      )}

      <div className="grid sm:grid-cols-2 gap-2">
        {filteredClients.map((c) => {
          const quoteCount = openQuotes.filter(
            (q) =>
              q.clientName.trim().toLowerCase() === c.name.trim().toLowerCase() ||
              (c.email && (q.clientEmail ?? "").trim().toLowerCase() === c.email.trim().toLowerCase()),
          ).length;
          return (
            <button
              key={c.id}
              type="button"
              data-testid={`select-invoice-client-${c.id}`}
              onClick={() => onSelectClient(c)}
              className={cn(
                "text-left rounded-lg border p-3 transition-colors",
                selectedClient?.id === c.id ? "border-primary bg-primary/[0.06] ring-1 ring-primary" : "border-card-border bg-card hover:border-foreground/40",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-sm">{c.name}</span>
                {quoteCount > 0 && (
                  <span className="rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px] font-mono font-semibold">
                    {quoteCount} open quote{quoteCount === 1 ? "" : "s"}
                  </span>
                )}
              </div>
              <div className="text-xs text-muted-foreground truncate mt-0.5">{c.email ?? "No email"}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function InvoiceStep3ShipTo({ selectedDetail }: { selectedDetail: InvoiceQuoteDetail }) {
  const { quote } = selectedDetail;
  const complete = hasCompleteShipTo(quote);

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-border bg-card p-4 space-y-2">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold">Confirm Ship To</div>
            <div className="text-[11px] text-muted-foreground">
              Verify the destination saved on {quote.quoteCode} before selecting slabs.
            </div>
          </div>
          <span
            data-testid="status-invoice-ship-to"
            className={cn(
              "rounded-full px-2 py-1 text-[10px] font-mono font-semibold uppercase",
              complete
                ? "bg-emerald-100 text-emerald-800"
                : "bg-amber-100 text-amber-900",
            )}
          >
            {complete ? "Ready to confirm" : "Incomplete"}
          </span>
        </div>

        {complete ? (
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-md border border-border bg-secondary/30 p-3 text-sm">
            <div>
              <dt className="text-[10px] font-mono uppercase text-muted-foreground">Contact</dt>
              <dd data-testid="text-invoice-ship-to-name" className="font-medium">
                {quote.shipToName}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-mono uppercase text-muted-foreground">Company</dt>
              <dd data-testid="text-invoice-ship-to-company" className="font-medium">
                {quote.shipToCompany}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-mono uppercase text-muted-foreground">Email</dt>
              <dd data-testid="text-invoice-ship-to-email" className="break-all">
                {quote.shipToEmail}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-mono uppercase text-muted-foreground">Phone</dt>
              <dd data-testid="text-invoice-ship-to-phone">{quote.shipToPhone}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-[10px] font-mono uppercase text-muted-foreground">Address</dt>
              <dd data-testid="text-invoice-ship-to-address">
                {quote.shipToAddress || "No address saved"}
              </dd>
            </div>
          </dl>
        ) : (
          <div
            data-testid="notice-invoice-ship-to-incomplete"
            className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950"
          >
            This quote does not have a complete Ship To contact. Return to the quote step and choose a quote with
            Ship To details, or update this quote in the Sales Quote Builder before invoicing.
          </div>
        )}
      </div>
    </div>
  );
}

function InvoiceStep4Slabs({
  selectedDetail,
  attachedItems,
  inventorySubtotal,
  slabSearch,
  setSlabSearch,
  loadingSlabs,
  filteredSlabs,
  busy,
  onRemoveSlab,
  onAddSlab,
}: {
  selectedDetail: InvoiceQuoteDetail;
  attachedItems: InvoiceQuoteDetail["lineItems"];
  inventorySubtotal: number;
  slabSearch: string;
  setSlabSearch: (v: string) => void;
  loadingSlabs: boolean;
  filteredSlabs: Slab[];
  busy: string | null;
  onRemoveSlab: (slabId: number) => void;
  onAddSlab: (slabId: number) => void;
}) {
  const { data: finPerms } = useFinancePermissions();
  const attachedSlabIds = attachedItems.map((i) => i.slabId).filter((id): id is number => id != null);
  const { data: slabCosts } = useSlabLandedCosts(attachedSlabIds, Boolean(finPerms?.canViewFinance));
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-3 space-y-2">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-blue-950">
            Attached to {selectedDetail.quote.quoteCode} ({attachedItems.length} slab{attachedItems.length === 1 ? "" : "s"})
          </div>
          <span className="font-mono text-xs font-semibold text-blue-950">{usd(inventorySubtotal)}</span>
        </div>
        <div className="space-y-1.5">
          {attachedItems.map((item) => (
            <div key={item.id} className="rounded-md bg-white border border-blue-200 px-3 py-2 flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="font-mono font-medium truncate">{item.qbrSlabId}</div>
                <div className="text-[11px] text-muted-foreground truncate flex items-center gap-2 flex-wrap">
                  <span>{item.description} · {usd(item.amount)}</span>
                  {finPerms?.canViewFinance && item.slabId != null && (
                    <SlabMarginBadge
                      landedCostCents={slabCosts?.items?.[item.slabId]?.landedCostCents}
                      salePriceDollars={item.amount}
                    />
                  )}
                </div>
              </div>
              {item.slabId != null && attachedItems.length > 1 && (
                <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive hover:bg-destructive/10 shrink-0" disabled={busy !== null} onClick={() => onRemoveSlab(item.slabId!)}>
                  <Undo2 className="h-3.5 w-3.5" />Remove
                </Button>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-xs font-semibold">Optional: Add More Available Showroom Slabs</div>
        <div className="relative">
          <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <Input value={slabSearch} onChange={(e) => setSlabSearch(e.target.value)} placeholder="Search available showroom slabs in 2.1.0 – 2.10.9…" className="pl-9 rounded-sm" />
        </div>
        {loadingSlabs ? (
          <TableSkeleton rows={3} />
        ) : filteredSlabs.length === 0 ? (
          <Empty title="No additional showroom slabs available" hint="You can proceed directly to Step 4 to finalize and email this Sales Invoice." />
        ) : (
          <div className="grid sm:grid-cols-2 gap-2">
            {filteredSlabs.map((s) => (
              <div key={s.id} className="p-3 border border-card-border rounded-lg bg-card flex flex-col justify-between gap-2">
                <div>
                  <div className="flex items-start justify-between gap-2"><Qbr value={s.qbrSlabId} /><Den code={s.denCode} /></div>
                  <div className="text-xs mt-1 font-medium">{s.speciesName} · {s.finishName}</div>
                  <div className="text-[11px] font-mono text-muted-foreground mt-0.5">{s.sqFt.toFixed(1)} ft² · {usd(s.salesQuotePrice)}</div>
                </div>
                <Button size="sm" variant="outline" className="w-full h-8 text-xs" disabled={busy !== null} onClick={() => onAddSlab(s.id)}>
                  {busy === `add-${s.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                  Add Slab to Order
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function InvoiceStep5Finalize({
  selectedDetail,
  invoiceDenLoc,
  attachedCount,
  inventorySubtotal,
  discountDesc,
  setDiscountDesc,
  discountMode,
  setDiscountMode,
  discountValue,
  setDiscountValue,
  discountNum,
  discountPercent,
  depositPercent,
  setDepositPercent,
  depositPct,
  depositAmount,
  cashDepositAmount,
  balanceDue,
  salesTaxRate,
  salesTaxAmount,
  processingFeeRate,
  processingFeeAmount,
  finalTotal,
  cashTotal,
}: {
  selectedDetail: InvoiceQuoteDetail;
  invoiceDenLoc: number;
  attachedCount: number;
  inventorySubtotal: number;
  discountDesc: string;
  setDiscountDesc: (v: string) => void;
  discountMode: "amount" | "percent";
  setDiscountMode: (m: "amount" | "percent") => void;
  discountValue: string;
  setDiscountValue: (v: string) => void;
  discountNum: number;
  discountPercent: number | null;
  depositPercent: string;
  setDepositPercent: (v: string) => void;
  depositPct: number;
  depositAmount: number;
  cashDepositAmount: number;
  balanceDue: number;
  salesTaxRate: number;
  salesTaxAmount: number;
  processingFeeRate: number;
  processingFeeAmount: number;
  finalTotal: number;
  cashTotal: number;
}) {
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-border bg-card p-4 space-y-2 text-xs">
        <div className="flex items-center justify-between"><span className="text-muted-foreground">Source Sales Quote</span><span className="font-mono font-bold">{selectedDetail.quote.quoteCode}</span></div>
        <div className="flex items-center justify-between"><span className="text-muted-foreground">Destination Invoice Den</span><span className="font-mono font-semibold text-primary">2.{invoiceDenLoc}.&lt;NMMDDYYYYABC&gt;</span></div>
        <div className="flex items-center justify-between"><span className="text-muted-foreground">Client</span><span className="font-medium">{selectedDetail.quote.clientName}</span></div>
        <div className="flex items-center justify-between"><span className="text-muted-foreground">Email (via Gmail)</span><span className="font-mono">{selectedDetail.quote.clientEmail ?? "No email on client"}</span></div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-lg border border-border bg-secondary/30 p-4">
        <div>
          <Label className="text-[10px] font-mono uppercase">Discount Note (optional)</Label>
          <Input value={discountDesc} onChange={(e) => setDiscountDesc(e.target.value)} placeholder="e.g. Trade Partner Courtesy Discount" className="rounded-sm bg-white" />
        </div>
        <div>
          <div className="flex items-center justify-between mb-1">
            <Label className="text-[10px] font-mono uppercase">Discount ({discountMode === "percent" ? "%" : "$"})</Label>
            <div className="inline-flex rounded border border-border bg-white p-0.5 text-[10px] font-mono">
              <button type="button" onClick={() => setDiscountMode("amount")} className={cn("px-2 py-0.5 rounded-sm", discountMode === "amount" ? "bg-foreground text-background" : "text-muted-foreground")}>$</button>
              <button type="button" onClick={() => setDiscountMode("percent")} className={cn("px-2 py-0.5 rounded-sm", discountMode === "percent" ? "bg-foreground text-background" : "text-muted-foreground")}>%</button>
            </div>
          </div>
          <Input type="number" min={0} max={discountMode === "percent" ? 100 : undefined} step={discountMode === "percent" ? "0.5" : "1"} value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} placeholder={discountMode === "percent" ? "0%" : "0"} className="rounded-sm font-mono bg-white" />
        </div>
        <div>
          <Label className="text-[10px] font-mono uppercase">Deposit (%)</Label>
          <Input data-testid="input-invoice-deposit-percent" type="number" min={0} max={100} step="1" value={depositPercent} onChange={(e) => setDepositPercent(e.target.value)} placeholder="50" className="rounded-sm font-mono bg-white mt-1" />
        </div>
      </div>

      <div className="rounded-lg border border-border bg-card p-4 space-y-1.5 text-sm">
        <div className="flex justify-between text-xs text-muted-foreground"><span>Subtotal ({attachedCount} slabs)</span><span className="font-mono">{usd(inventorySubtotal)}</span></div>
        {discountNum > 0 && (
          <div className="flex justify-between text-xs text-destructive">
            <span>Discount{discountPercent != null ? ` (${discountPercent}%)` : ""}</span>
            <span className="font-mono">-{usd(discountNum)}</span>
          </div>
        )}
        <div className="flex justify-between text-xs text-muted-foreground"><span>Sales Tax ({salesTaxRate}%)</span><span className="font-mono">{usd(salesTaxAmount)}</span></div>
        <div className="flex justify-between text-xs text-muted-foreground"><span>Payment Processing Fee ({processingFeeRate}%)</span><span className="font-mono">{usd(processingFeeAmount)}</span></div>
        <div className="flex justify-between font-semibold text-base pt-1.5 border-t border-border"><span>Final Invoice Total (Card / Processor)</span><span className="font-mono">{usd(finalTotal)}</span></div>
        <div className="flex items-center justify-between rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-950 mt-1">
          <div>
            <div className="font-semibold">Cash Price (No Processing Fee)</div>
            {processingFeeAmount > 0 && <div className="text-[11px] text-emerald-800">Save {usd(processingFeeAmount)} paying Cash</div>}
          </div>
          <span className="font-mono text-sm font-bold">{usd(cashTotal)}</span>
        </div>
        <div data-testid="text-invoice-deposit-due" className="flex items-center justify-between rounded-md border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-blue-950 mt-1">
          <div>
            <div className="font-semibold">Deposit Due ({depositPct}%)</div>
            <div className="text-[11px] text-blue-800">Cash deposit {usd(cashDepositAmount)} · Remaining balance {usd(balanceDue)}</div>
          </div>
          <span className="font-mono text-sm font-bold">{usd(depositAmount)}</span>
        </div>
      </div>
    </div>
  );
}

function InvoiceSheetFooter({
  step,
  setStep,
  selectedDetail,
  attachedCount,
  shipToConfirmed,
  busy,
  onConfirmShipTo,
  onFinalize,
}: {
  step: 1 | 2 | 3 | 4 | 5;
  setStep: React.Dispatch<React.SetStateAction<1 | 2 | 3 | 4 | 5>>;
  selectedDetail: InvoiceQuoteDetail | null;
  attachedCount: number;
  shipToConfirmed: boolean;
  busy: string | null;
  onConfirmShipTo: () => void;
  onFinalize: () => void;
}) {
  const previousStep = ({ 1: 1, 2: 1, 3: 2, 4: 3, 5: 4 } as const)[step];
  const actions: Record<3 | 4 | 5, React.ReactNode> = {
    3: (
      <Button
        data-testid="button-confirm-invoice-ship-to"
        size="sm"
        disabled={!hasCompleteShipTo(selectedDetail?.quote)}
        onClick={onConfirmShipTo}
      >
        Confirm Ship To &amp; Continue<ArrowRight className="w-3.5 h-3.5" />
      </Button>
    ),
    4: (
      <Button
        data-testid="button-invoice-next-finalize"
        size="sm"
        disabled={!selectedDetail || !shipToConfirmed || attachedCount === 0}
        onClick={() => setStep(5)}
      >
        Next: Review &amp; Finalize<ArrowRight className="w-3.5 h-3.5" />
      </Button>
    ),
    5: (
      <Button
        data-testid="button-finalize-sales-invoice"
        disabled={!selectedDetail || attachedCount === 0 || busy !== null}
        onClick={onFinalize}
      >
        {busy === "finalize" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
        {busy === "finalize" ? "Finalizing & Emailing…" : "Finalize Invoice & Email via Gmail"}
      </Button>
    ),
  };
  const primaryAction = step >= 3 ? actions[step as 3 | 4 | 5] : null;

  return (
    <div className="border-t border-border p-4 flex items-center justify-between gap-3 bg-card">
      <div>
        <Button
          data-testid="button-invoice-back"
          variant="outline"
          size="sm"
          disabled={step === 1}
          className={step === 1 ? "invisible" : undefined}
          onClick={() => setStep(previousStep)}
        >
          <ArrowLeft className="w-3.5 h-3.5" />Back
        </Button>
      </div>
      <div>{primaryAction}</div>
    </div>
  );
}

function InvoiceStep2Quote({
  selectedClient,
  clientOpenQuotes,
  busy,
  onSelectQuote,
  onGoToBuilder,
}: {
  selectedClient: ClientRecord;
  clientOpenQuotes: OpenQuoteItem[];
  busy: string | null;
  onSelectQuote: (id: number) => void;
  onGoToBuilder: () => void;
}) {
  return (
    <div className="space-y-3">
      <div className="text-xs text-muted-foreground">
        Open Sales Quotes for <strong className="text-foreground">{selectedClient.name}</strong>
      </div>
      {clientOpenQuotes.length === 0 ? (
        <Empty
          title="No open sales quotes for this client"
          hint="Create and finalize a Sales Quote in the Sales Quote Builder first, then return here to convert it into a Sales Invoice."
        >
          <Button size="sm" onClick={onGoToBuilder}><FileText className="w-3.5 h-3.5" />Go to Sales Quote Builder</Button>
        </Empty>
      ) : (
        <div className="space-y-2">
          {clientOpenQuotes.map((q) => (
            <button
              key={q.id}
              type="button"
              data-testid={`select-open-quote-${q.id}`}
              disabled={busy !== null}
              onClick={() => onSelectQuote(q.id)}
              className="w-full text-left rounded-lg border border-card-border bg-card hover:border-primary p-4 flex items-center justify-between gap-3 transition-colors"
            >
              <div>
                <div className="font-mono text-sm font-bold text-primary">{q.quoteCode}</div>
                <div className="text-xs text-muted-foreground mt-0.5">{q.slabCount} slab{q.slabCount === 1 ? "" : "s"} · Created {day(q.createdAt)}</div>
              </div>
              <div className="text-right">
                <div className="font-mono text-sm font-semibold">{usd(q.totalAmount)}</div>
                <div className="text-[11px] text-primary mt-0.5 flex items-center justify-end gap-1">Select Quote <ArrowRight className="w-3 h-3" /></div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function computeInvoicePricing(input: {
  inventorySubtotal: number;
  discountMode: "amount" | "percent";
  discountValue: string;
  depositPercent: string;
  salesTaxRate: number;
  processingFeeRate: number;
}) {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const rawDisc = Math.max(0, Number(input.discountValue) || 0);
  const discountPercent = input.discountMode === "percent" ? Math.min(100, rawDisc) : null;
  const discountNum =
    input.discountMode === "percent"
      ? round2(input.inventorySubtotal * (discountPercent! / 100))
      : round2(Math.min(input.inventorySubtotal, rawDisc));
  const taxableSubtotal = round2(Math.max(0, input.inventorySubtotal - discountNum));
  const salesTaxAmount = round2(taxableSubtotal * (input.salesTaxRate / 100));
  const cashTotal = round2(taxableSubtotal + salesTaxAmount);
  const processingFeeAmount = round2(cashTotal * (input.processingFeeRate / 100));
  const finalTotal = round2(cashTotal + processingFeeAmount);
  const parsedDeposit = input.depositPercent.trim() === "" ? 50 : Number(input.depositPercent);
  const depositPct = Number.isFinite(parsedDeposit) ? Math.min(100, Math.max(0, parsedDeposit)) : 50;
  const depositAmount = round2(finalTotal * (depositPct / 100));
  const cashDepositAmount = round2(cashTotal * (depositPct / 100));
  const balanceDue = round2(Math.max(0, finalTotal - depositAmount));
  return { rawDisc, discountPercent, discountNum, taxableSubtotal, salesTaxAmount, cashTotal, processingFeeAmount, finalTotal, depositPct, depositAmount, cashDepositAmount, balanceDue };
}

function InvoiceSheetHeader({
  step,
  setStep,
  invoiceDenLoc,
  selectedClient,
  selectedDetail,
  attachedCount,
  shipToConfirmed,
}: {
  step: 1 | 2 | 3 | 4 | 5;
  setStep: (s: 1 | 2 | 3 | 4 | 5) => void;
  invoiceDenLoc: number;
  selectedClient: ClientRecord | null;
  selectedDetail: InvoiceQuoteDetail | null;
  attachedCount: number;
  shipToConfirmed: boolean;
}) {
  const steps = [
    { id: 1 as const, label: "1. Client", done: Boolean(selectedClient) },
    { id: 2 as const, label: "2. Quote", done: Boolean(selectedDetail) },
    { id: 3 as const, label: "3. Ship To", done: shipToConfirmed },
    { id: 4 as const, label: `4. Slabs (${attachedCount})`, done: attachedCount > 0 && step > 4 },
    { id: 5 as const, label: "5. Finalize", done: false },
  ];
  return (
    <SheetHeader className="p-5 border-b border-border space-y-2">
      <SheetTitle className="flex items-center gap-2 text-lg">
        <Receipt className="h-4 w-4 text-primary" />
        Create a Sales Invoice
      </SheetTitle>
      <p className="text-xs text-muted-foreground">
        Select client → pick quote → confirm Ship To → select slabs → finalize and move all slabs to{" "}
        <span className="font-mono font-semibold">2.{invoiceDenLoc}.&lt;NMMDDYYYYABC&gt;</span>
      </p>

      <div className="grid grid-cols-5 gap-1.5 pt-1">
        {steps.map((s) => (
          <button
            key={s.id}
            type="button"
            data-testid={`button-invoice-step-${s.id}`}
            disabled={
              (s.id >= 2 && !selectedClient) ||
              (s.id >= 3 && !selectedDetail) ||
              (s.id >= 4 && !shipToConfirmed)
            }
            onClick={() => setStep(s.id)}
            className={cn(
              "px-2 py-1.5 rounded-md text-[11px] font-medium border text-left flex items-center justify-between transition-colors disabled:opacity-40",
              step === s.id
                ? "bg-foreground text-background border-foreground"
                : "bg-card text-muted-foreground border-border hover:text-foreground",
            )}
          >
            <span className="truncate">{s.label}</span>
            {s.done && <Check className="h-3 w-3 text-emerald-500 shrink-0" />}
          </button>
        ))}
      </div>
    </SheetHeader>
  );
}

function filterClientsBySearch(clients: ClientRecord[], search: string): ClientRecord[] {
  const q = search.trim().toLowerCase();
  if (!q) return clients;
  return clients.filter((c) => [c.name, c.email ?? "", c.phone ?? ""].join(" ").toLowerCase().includes(q));
}

function filterSlabsBySearch<T extends { speciesName: string; stoneClassName: string; finishName: string; qbrSlabId: string; denCode: string }>(
  slabs: T[],
  search: string,
): T[] {
  const q = search.trim().toLowerCase();
  if (!q) return slabs;
  return slabs.filter((s) => [s.speciesName, s.stoneClassName, s.finishName, s.qbrSlabId, s.denCode].join(" ").toLowerCase().includes(q));
}

function getClientOpenQuotes<T extends { clientName: string; clientEmail?: string | null }>(
  openQuotes: T[],
  selectedClient: ClientRecord | null,
): T[] {
  if (!selectedClient) return [];
  const targetName = selectedClient.name.trim().toLowerCase();
  const targetEmail = (selectedClient.email ?? "").trim().toLowerCase();
  return openQuotes.filter((q) => {
    const qName = q.clientName.trim().toLowerCase();
    const qEmail = (q.clientEmail ?? "").trim().toLowerCase();
    return qName === targetName || (targetEmail !== "" && qEmail === targetEmail);
  });
}

function InvoiceSheetStepContent(props: {
  step: 1 | 2 | 3 | 4 | 5;
  clientSearch: string;
  setClientSearch: (v: string) => void;
  showCreateClient: boolean;
  setShowCreateClient: React.Dispatch<React.SetStateAction<boolean>>;
  newClient: { name: string; email: string; phone: string };
  setNewClient: (v: { name: string; email: string; phone: string }) => void;
  busy: string | null;
  onCreateClient: () => void;
  filteredClients: ClientRecord[];
  openQuotes: Array<{ id: number; quoteCode: string; clientName: string; clientEmail?: string | null; slabCount: number; subtotal: number; discountTotal: number; totalAmount: number; createdAt: string }>;
  selectedClient: ClientRecord | null;
  onSelectClient: (c: ClientRecord) => void;
  clientOpenQuotes: Array<{ id: number; quoteCode: string; clientName: string; clientEmail?: string | null; slabCount: number; subtotal: number; discountTotal: number; totalAmount: number; createdAt: string }>;
  onSelectQuote: (id: number) => void;
  onGoToBuilder: () => void;
  selectedDetail: InvoiceQuoteDetail | null;
  attachedItems: InvoiceLineItem[];
  inventorySubtotal: number;
  slabSearch: string;
  setSlabSearch: (v: string) => void;
  loadingSlabs: boolean;
  filteredSlabs: Slab[];
  onRemoveSlab: (id: number) => void;
  onAddSlab: (id: number) => void;
  invoiceDenLoc: number;
  discountDesc: string;
  setDiscountDesc: (v: string) => void;
  discountMode: "amount" | "percent";
  setDiscountMode: (m: "amount" | "percent") => void;
  discountValue: string;
  setDiscountValue: (v: string) => void;
  discountNum: number;
  discountPercent: number | null;
  depositPercent: string;
  setDepositPercent: (v: string) => void;
  depositPct: number;
  depositAmount: number;
  cashDepositAmount: number;
  balanceDue: number;
  salesTaxRate: number;
  salesTaxAmount: number;
  processingFeeRate: number;
  processingFeeAmount: number;
  finalTotal: number;
  cashTotal: number;
}) {
  if (props.step === 1) {
    return (
      <InvoiceStep1Client
        clientSearch={props.clientSearch}
        setClientSearch={props.setClientSearch}
        showCreateClient={props.showCreateClient}
        setShowCreateClient={props.setShowCreateClient}
        newClient={props.newClient}
        setNewClient={props.setNewClient}
        busy={props.busy}
        onCreateClient={props.onCreateClient}
        filteredClients={props.filteredClients}
        openQuotes={props.openQuotes}
        selectedClient={props.selectedClient}
        onSelectClient={props.onSelectClient}
      />
    );
  }
  if (props.step === 2 && props.selectedClient) {
    return (
      <InvoiceStep2Quote
        selectedClient={props.selectedClient}
        clientOpenQuotes={props.clientOpenQuotes}
        busy={props.busy}
        onSelectQuote={props.onSelectQuote}
        onGoToBuilder={props.onGoToBuilder}
      />
    );
  }
  if (props.step === 3 && props.selectedDetail) {
    return <InvoiceStep3ShipTo selectedDetail={props.selectedDetail} />;
  }
  if (props.step === 4 && props.selectedDetail) {
    return (
      <InvoiceStep4Slabs
        selectedDetail={props.selectedDetail}
        attachedItems={props.attachedItems}
        inventorySubtotal={props.inventorySubtotal}
        slabSearch={props.slabSearch}
        setSlabSearch={props.setSlabSearch}
        loadingSlabs={props.loadingSlabs}
        filteredSlabs={props.filteredSlabs}
        busy={props.busy}
        onRemoveSlab={props.onRemoveSlab}
        onAddSlab={props.onAddSlab}
      />
    );
  }
  if (props.step === 5 && props.selectedDetail) {
    return (
      <InvoiceStep5Finalize
        selectedDetail={props.selectedDetail}
        invoiceDenLoc={props.invoiceDenLoc}
        attachedCount={props.attachedItems.length}
        inventorySubtotal={props.inventorySubtotal}
        discountDesc={props.discountDesc}
        setDiscountDesc={props.setDiscountDesc}
        discountMode={props.discountMode}
        setDiscountMode={props.setDiscountMode}
        discountValue={props.discountValue}
        setDiscountValue={props.setDiscountValue}
        discountNum={props.discountNum}
        discountPercent={props.discountPercent}
        depositPercent={props.depositPercent}
        setDepositPercent={props.setDepositPercent}
        depositPct={props.depositPct}
        depositAmount={props.depositAmount}
        cashDepositAmount={props.cashDepositAmount}
        balanceDue={props.balanceDue}
        salesTaxRate={props.salesTaxRate}
        salesTaxAmount={props.salesTaxAmount}
        processingFeeRate={props.processingFeeRate}
        processingFeeAmount={props.processingFeeAmount}
        finalTotal={props.finalTotal}
        cashTotal={props.cashTotal}
      />
    );
  }
  return null;
}

function CreateSalesInvoiceSheet({
  open,
  onOpenChange,
  openQuotes,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  openQuotes: Array<{
    id: number;
    quoteCode: string;
    clientName: string;
    clientEmail?: string | null;
    slabCount: number;
    subtotal: number;
    discountTotal: number;
    totalAmount: number;
    createdAt: string;
  }>;
}) {
  const { code } = useOperator();
  const { toast } = useToast();
  const inv = useInvalidateAll();
  const [, nav] = useLocation();

  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [clientSearch, setClientSearch] = useState("");
  const [showCreateClient, setShowCreateClient] = useState(false);
  const [newClient, setNewClient] = useState({ name: "", email: "", phone: "" });
  const [selectedClient, setSelectedClient] = useState<ClientRecord | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<InvoiceQuoteDetail | null>(null);
  const [shipToConfirmed, setShipToConfirmed] = useState(false);
  const [slabSearch, setSlabSearch] = useState("");
  const [discountDesc, setDiscountDesc] = useState("");
  const [discountMode, setDiscountMode] = useState<"amount" | "percent">("amount");
  const [discountValue, setDiscountValue] = useState("");
  const [depositPercent, setDepositPercent] = useState("50");
  const [busy, setBusy] = useState<string | null>(null);

  const reset = () => {
    setStep(1);
    setClientSearch("");
    setShowCreateClient(false);
    setNewClient({ name: "", email: "", phone: "" });
    setSelectedClient(null);
    setSelectedDetail(null);
    setShipToConfirmed(false);
    setSlabSearch("");
    setDiscountDesc("");
    setDiscountMode("amount");
    setDiscountValue("");
    setDepositPercent("50");
    setBusy(null);
  };

  const { data: clientsPayload, refetch: refetchClients } = useQuery<{ clients: ClientRecord[] }>({
    queryKey: ["invoicing-clients"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/clients"), { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load clients");
      return (await res.json()) as { clients: ClientRecord[] };
    },
    enabled: open,
  });

  const { data: appSettings } = useQuery<{
    salesTaxRatePercent: number;
    paymentProcessingFeePercent: number;
  }>({
    queryKey: ["app-settings"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/settings"), { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load settings");
      return (await res.json()) as {
        salesTaxRatePercent: number;
        paymentProcessingFeePercent: number;
      };
    },
    enabled: open,
  });

  const { data: facilitiesPayload } = useQuery<{
    facilities: Array<{ whId: number; zoneCount: number }>;
  }>({
    queryKey: ["settings-facilities"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/settings/facilities"), { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load facilities");
      return (await res.json()) as { facilities: Array<{ whId: number; zoneCount: number }> };
    },
    enabled: open,
  });
  const invoiceDenLoc = (facilitiesPayload?.facilities.find((f) => f.whId === 2)?.zoneCount ?? 10) + 2;

  const slabParams = { availableForQuote: true };
  const {
    data: availableSlabs = [],
    isLoading: loadingSlabs,
    refetch: refetchSlabs,
  } = useListSlabs(slabParams, {
    query: { enabled: open && step === 4, queryKey: getListSlabsQueryKey(slabParams) },
  });

  const clients = clientsPayload?.clients ?? [];
  const filteredClients = useMemo(() => filterClientsBySearch(clients, clientSearch), [clients, clientSearch]);

  const clientOpenQuotes = useMemo(
    () => getClientOpenQuotes(openQuotes, selectedClient),
    [openQuotes, selectedClient],
  );

  const filteredSlabs = useMemo(
    () => filterSlabsBySearch(availableSlabs, slabSearch),
    [availableSlabs, slabSearch],
  );

  const attachedItems = useMemo(
    () => (selectedDetail?.lineItems ?? []).filter((i) => i.lineType === "inventory"),
    [selectedDetail],
  );
  const inventorySubtotal = useMemo(
    () => Math.round(attachedItems.reduce((sum, i) => sum + i.amount, 0) * 100) / 100,
    [attachedItems],
  );

  const salesTaxRate = appSettings?.salesTaxRatePercent ?? 8.25;
  const processingFeeRate = appSettings?.paymentProcessingFeePercent ?? 3.0;
  const { rawDisc, discountPercent, discountNum, salesTaxAmount, cashTotal, processingFeeAmount, finalTotal, depositPct, depositAmount, cashDepositAmount, balanceDue } =
    computeInvoicePricing({
      inventorySubtotal,
      discountMode,
      discountValue,
      depositPercent,
      salesTaxRate,
      processingFeeRate,
    });

  const createClientAndSelect = async () => {
    setBusy("create-client");
    try {
      const res = await fetch(apiUrl("/api/clients"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: newClient.name.trim(),
          email: newClient.email.trim() || undefined,
          phone: newClient.phone.trim() || undefined,
        }),
      });
      const created = (await res.json()) as ClientRecord & { error?: string };
      if (!res.ok) throw new Error(created.error || `Failed to create client (HTTP ${res.status})`);
      void refetchClients();
      setSelectedClient(created);
      setSelectedDetail(null);
      setShipToConfirmed(false);
      setShowCreateClient(false);
      setNewClient({ name: "", email: "", phone: "" });
      setStep(2);
    } catch (e) {
      toast({ title: "Could not create client", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  const selectQuote = async (quoteId: number) => {
    setBusy(`quote-${quoteId}`);
    try {
      const res = await fetch(apiUrl(`/api/quotes/${quoteId}`), { credentials: "include" });
      const json = (await res.json()) as InvoiceQuoteDetail & { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to load quote (HTTP ${res.status})`);
      setSelectedDetail(json);
      setShipToConfirmed(false);
      setDiscountMode("amount");
      setDiscountValue(json.quote.discountTotal > 0 ? String(json.quote.discountTotal) : "");
      setDepositPercent(String(json.quote.depositPercent ?? 50));
      setStep(3);
    } catch (e) {
      toast({ title: "Could not load quote", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  const addSlabToQuote = async (slabId: number) => {
    if (!selectedDetail) return;
    setBusy(`add-${slabId}`);
    try {
      const res = await fetch(apiUrl(`/api/invoices/${selectedDetail.quote.id}/add-slab`), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slabId, performedBy: code }),
      });
      const json = (await res.json()) as InvoiceQuoteDetail & { error?: string };
      if (!res.ok) throw new Error(json.error || `Could not add slab (HTTP ${res.status})`);
      setSelectedDetail(json);
      inv();
      void refetchSlabs();
      toast({ title: "Slab added to order", description: `Attached to ${json.quote.quoteCode}.` });
    } catch (e) {
      toast({ title: "Could not add slab", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  const removeSlabFromQuote = async (slabId: number) => {
    if (!selectedDetail) return;
    setBusy(`remove-${slabId}`);
    try {
      const res = await fetch(
        apiUrl(
          `/api/invoices/${selectedDetail.quote.id}/remove-slab/${slabId}?performedBy=${encodeURIComponent(code)}`,
        ),
        { method: "DELETE", credentials: "include" },
      );
      const json = (await res.json()) as InvoiceQuoteDetail & { error?: string };
      if (!res.ok) throw new Error(json.error || `Could not remove slab (HTTP ${res.status})`);
      setSelectedDetail(json);
      inv();
      void refetchSlabs();
      toast({ title: "Slab removed", description: "Returned to its Showroom Den." });
    } catch (e) {
      toast({ title: "Could not remove slab", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  const confirmShipTo = () => {
    if (!selectedDetail) return;
    if (!hasCompleteShipTo(selectedDetail.quote)) {
      toast({
        title: "Ship To details are incomplete",
        description: "Return to the quote step and select a quote with a complete Ship To contact.",
        variant: "destructive",
      });
      return;
    }
    setShipToConfirmed(true);
    setStep(4);
  };

  const finalizeInvoice = async () => {
    if (!selectedDetail) return;
    setBusy("finalize");
    try {
      const res = await fetch(apiUrl(`/api/invoices/${selectedDetail.quote.id}/finalize`), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          performedBy: code,
          discountDescription: discountDesc.trim() || undefined,
          discountMode,
          discountValue: rawDisc,
          depositPercent: depositPct,
          sendEmail: true,
        }),
      });
      const json = (await res.json()) as InvoiceQuoteDetail & {
        emailResult?: { sent: boolean; fromEmail: string | null; toEmail: string; error: string | null };
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || `Could not finalize invoice (HTTP ${res.status})`);

      inv();
      const invoiceId = json.quote.invoiceCode ?? "";
      const emailNote = json.emailResult?.sent
        ? `Final invoice emailed to ${json.emailResult.toEmail} via Gmail.`
        : json.emailResult?.error || "Invoice finalized.";

      toast({
        title: `Sales Invoice ${invoiceId} finalized · Den 2.${invoiceDenLoc}.${invoiceId}`,
        description: emailNote,
      });
      onOpenChange(false);
      reset();
      nav(`/quotes/${json.quote.id}`);
    } catch (e) {
      toast({ title: "Could not finalize invoice", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <SheetContent className="w-full sm:max-w-2xl p-0 flex flex-col bg-background">
        <InvoiceSheetHeader
          step={step}
          setStep={setStep}
          invoiceDenLoc={invoiceDenLoc}
          selectedClient={selectedClient}
          selectedDetail={selectedDetail}
          attachedCount={attachedItems.length}
          shipToConfirmed={shipToConfirmed}
        />

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <InvoiceSheetStepContent
            step={step}
            clientSearch={clientSearch}
            setClientSearch={setClientSearch}
            showCreateClient={showCreateClient}
            setShowCreateClient={setShowCreateClient}
            newClient={newClient}
            setNewClient={setNewClient}
            busy={busy}
            onCreateClient={() => void createClientAndSelect()}
            filteredClients={filteredClients}
            openQuotes={openQuotes}
            selectedClient={selectedClient}
            onSelectClient={(c) => {
              setSelectedClient(c);
              setSelectedDetail(null);
              setShipToConfirmed(false);
              setStep(2);
            }}
            clientOpenQuotes={clientOpenQuotes}
            onSelectQuote={(id) => void selectQuote(id)}
            onGoToBuilder={() => { onOpenChange(false); nav("/sales-quote-builder"); }}
            selectedDetail={selectedDetail}
            attachedItems={attachedItems}
            inventorySubtotal={inventorySubtotal}
            slabSearch={slabSearch}
            setSlabSearch={setSlabSearch}
            loadingSlabs={loadingSlabs}
            filteredSlabs={filteredSlabs}
            onRemoveSlab={(id) => void removeSlabFromQuote(id)}
            onAddSlab={(id) => void addSlabToQuote(id)}
            invoiceDenLoc={invoiceDenLoc}
            discountDesc={discountDesc}
            setDiscountDesc={setDiscountDesc}
            discountMode={discountMode}
            setDiscountMode={setDiscountMode}
            discountValue={discountValue}
            setDiscountValue={setDiscountValue}
            discountNum={discountNum}
            discountPercent={discountPercent}
            depositPercent={depositPercent}
            setDepositPercent={setDepositPercent}
            depositPct={depositPct}
            depositAmount={depositAmount}
            cashDepositAmount={cashDepositAmount}
            balanceDue={balanceDue}
            salesTaxRate={salesTaxRate}
            salesTaxAmount={salesTaxAmount}
            processingFeeRate={processingFeeRate}
            processingFeeAmount={processingFeeAmount}
            finalTotal={finalTotal}
            cashTotal={cashTotal}
          />
        </div>

        <InvoiceSheetFooter
          step={step}
          setStep={setStep}
          selectedDetail={selectedDetail}
          attachedCount={attachedItems.length}
          shipToConfirmed={shipToConfirmed}
          busy={busy}
          onConfirmShipTo={confirmShipTo}
          onFinalize={() => void finalizeInvoice()}
        />
      </SheetContent>
    </Sheet>
  );
}
