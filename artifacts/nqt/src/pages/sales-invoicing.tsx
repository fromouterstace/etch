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
    clientName: string;
    clientEmail: string | null;
    clientPhone: string | null;
    employeeInitials: string;
    salesRepUserId: string;
    stage: number;
    stageLabel: string;
    subtotal: number;
    discountTotal: number;
    totalAmount: number;
    slabCount: number;
    createdAt: string;
  };
  lineItems: InvoiceLineItem[];
};

export default function SalesInvoicing() {
  const { code, salesRepCode, salesRepUser } = useOperator();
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
  const openQuotes = useMemo(() => allQuotes.filter((q) => q.stage === 1), [allQuotes]);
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
        kicker={`Sales Invoicing · Den 2.${invoiceDenLoc}.<NMMDDYYYYABC> · ${salesRepUser?.fullName ?? (salesRepCode ? salesRepCode : "Profile required")}`}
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

      {isQuotesError || isInvoicesError ? (
        <ErrorState
          onRetry={() => {
            void refetchQuotes();
            void refetchInvoices();
          }}
          msg={errMsg(invoicesError ?? quotesError)}
        />
      ) : isQuotesLoading || isInvoicesLoading ? (
        <TableSkeleton />
      ) : !visibleInvoices.length ? (
        <Empty
          title="No sales invoices yet"
          hint="Click Create a Sales Invoice to select a client, pick an open Sales Quote, optionally add slabs, and email the final invoice."
        >
          <Button className="rounded-sm" onClick={() => setOpen(true)}>
            Create a Sales Invoice
          </Button>
        </Empty>
      ) : (
        <div className="bg-card border border-card-border rounded-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Sales Invoice ID</th>
                <th className={th}>Source Quote</th>
                <th className={th}>Client</th>
                <th className={th}>Rep</th>
                <th className={th}>Stage</th>
                <th className={th + " text-right"}>Slabs</th>
                <th className={th + " text-right"}>Total</th>
                <th className={th}>Created</th>
              </tr>
            </thead>
            <tbody>
              {visibleInvoices.map((invRow) => (
                <tr key={invRow.id} className={rowCls} data-testid={`row-invoice-${invRow.id}`}>
                  <td className={td}>
                    <Link
                      href={`/quotes/${invRow.sourceQuoteId}`}
                      className="font-mono text-[12px] font-semibold text-primary hover:underline"
                    >
                      {invRow.invoiceCode ?? "—"}
                    </Link>
                  </td>
                  <td className={td + " font-mono text-[11px] text-muted-foreground"}>
                    {invRow.quoteCode}
                  </td>
                  <td className={td}>
                    <div>{invRow.clientName}</div>
                    {invRow.clientEmail && (
                      <div className="text-[11px] text-muted-foreground">{invRow.clientEmail}</div>
                    )}
                  </td>
                  <td className={td + " font-mono text-[11px]"}>{invRow.employeeInitials}</td>
                  <td className={td}>
                    <span className="text-xs px-1.5 py-0.5 rounded-sm bg-primary/10 text-primary">
                      <span className="font-mono mr-1">{invRow.stage}</span>
                      {invRow.stageLabel}
                    </span>
                  </td>
                  <td className={td + " text-right font-mono"}>{invRow.slabCount}</td>
                  <td className={td + " text-right font-mono font-semibold"}>{usd(invRow.totalAmount)}</td>
                  <td className={td + " text-xs"}>{day(invRow.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <CreateSalesInvoiceSheet open={open} onOpenChange={setOpen} openQuotes={openQuotes} />
    </div>
  );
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

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [clientSearch, setClientSearch] = useState("");
  const [showCreateClient, setShowCreateClient] = useState(false);
  const [newClient, setNewClient] = useState({ name: "", email: "", phone: "" });
  const [selectedClient, setSelectedClient] = useState<ClientRecord | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<InvoiceQuoteDetail | null>(null);
  const [slabSearch, setSlabSearch] = useState("");
  const [discountDesc, setDiscountDesc] = useState("");
  const [discountMode, setDiscountMode] = useState<"amount" | "percent">("amount");
  const [discountValue, setDiscountValue] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const reset = () => {
    setStep(1);
    setClientSearch("");
    setShowCreateClient(false);
    setNewClient({ name: "", email: "", phone: "" });
    setSelectedClient(null);
    setSelectedDetail(null);
    setSlabSearch("");
    setDiscountDesc("");
    setDiscountMode("amount");
    setDiscountValue("");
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
    query: { enabled: open && step === 3, queryKey: getListSlabsQueryKey(slabParams) },
  });

  const clients = clientsPayload?.clients ?? [];
  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter((c) =>
      [c.name, c.email ?? "", c.phone ?? ""].join(" ").toLowerCase().includes(q),
    );
  }, [clients, clientSearch]);

  const clientOpenQuotes = useMemo(() => {
    if (!selectedClient) return [];
    const targetName = selectedClient.name.trim().toLowerCase();
    const targetEmail = (selectedClient.email ?? "").trim().toLowerCase();
    return openQuotes.filter(
      (q) =>
        q.clientName.trim().toLowerCase() === targetName ||
        (targetEmail && (q.clientEmail ?? "").trim().toLowerCase() === targetEmail),
    );
  }, [openQuotes, selectedClient]);

  const filteredSlabs = useMemo(() => {
    const q = slabSearch.trim().toLowerCase();
    if (!q) return availableSlabs;
    return availableSlabs.filter((s) =>
      [s.speciesName, s.stoneClassName, s.finishName, s.qbrSlabId, s.denCode]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [availableSlabs, slabSearch]);

  const attachedItems = useMemo(
    () => (selectedDetail?.lineItems ?? []).filter((i) => i.lineType === "inventory"),
    [selectedDetail],
  );
  const inventorySubtotal = useMemo(
    () => Math.round(attachedItems.reduce((sum, i) => sum + i.amount, 0) * 100) / 100,
    [attachedItems],
  );

  const round2 = (n: number) => Math.round(n * 100) / 100;
  const rawDisc = Math.max(0, Number(discountValue) || 0);
  const discountPercent = discountMode === "percent" ? Math.min(100, rawDisc) : null;
  const discountNum =
    discountMode === "percent"
      ? round2(inventorySubtotal * (discountPercent! / 100))
      : round2(Math.min(inventorySubtotal, rawDisc));
  const taxableSubtotal = round2(Math.max(0, inventorySubtotal - discountNum));
  const salesTaxRate = appSettings?.salesTaxRatePercent ?? 8.25;
  const processingFeeRate = appSettings?.paymentProcessingFeePercent ?? 3.0;
  const salesTaxAmount = round2(taxableSubtotal * (salesTaxRate / 100));
  const cashTotal = round2(taxableSubtotal + salesTaxAmount);
  const processingFeeAmount = round2(cashTotal * (processingFeeRate / 100));
  const finalTotal = round2(cashTotal + processingFeeAmount);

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
      setDiscountMode("amount");
      setDiscountValue(json.quote.discountTotal > 0 ? String(json.quote.discountTotal) : "");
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
      toast({ title: "Slab removed", description: "Returned to its TCF Showroom Den." });
    } catch (e) {
      toast({ title: "Could not remove slab", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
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
        <SheetHeader className="p-5 border-b border-border space-y-2">
          <SheetTitle className="flex items-center gap-2 text-lg">
            <Receipt className="h-4 w-4 text-primary" />
            Create a Sales Invoice
          </SheetTitle>
          <p className="text-xs text-muted-foreground">
            Select client → pick open Sales Quote → optionally add slabs → finalize &amp; move all slabs to{" "}
            <span className="font-mono font-semibold">2.{invoiceDenLoc}.&lt;NMMDDYYYYABC&gt;</span>
          </p>

          <div className="grid grid-cols-4 gap-1.5 pt-1">
            {[
              { id: 1 as const, label: "1. Client", done: Boolean(selectedClient) },
              { id: 2 as const, label: "2. Quote", done: Boolean(selectedDetail) },
              { id: 3 as const, label: `3. Slabs (${attachedItems.length})`, done: attachedItems.length > 0 && step > 3 },
              { id: 4 as const, label: "4. Finalize", done: false },
            ].map((s) => (
              <button
                key={s.id}
                type="button"
                disabled={(s.id >= 2 && !selectedClient) || (s.id >= 3 && !selectedDetail)}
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

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {step === 1 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    data-testid="input-invoice-search-client"
                    value={clientSearch}
                    onChange={(e) => setClientSearch(e.target.value)}
                    placeholder="Search client by name, email, or phone…"
                    className="pl-9 rounded-sm"
                  />
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowCreateClient((v) => !v)}
                >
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
                      <Input
                        value={newClient.name}
                        onChange={(e) => setNewClient({ ...newClient, name: e.target.value })}
                        placeholder="e.g. River Oaks Kitchen Studio"
                        className="rounded-sm bg-white"
                      />
                    </div>
                    <div>
                      <Label className="text-[10px] font-mono uppercase">Email</Label>
                      <Input
                        type="email"
                        value={newClient.email}
                        onChange={(e) => setNewClient({ ...newClient, email: e.target.value })}
                        placeholder="client@example.com"
                        className="rounded-sm bg-white"
                      />
                    </div>
                    <div>
                      <Label className="text-[10px] font-mono uppercase">Phone</Label>
                      <Input
                        value={newClient.phone}
                        onChange={(e) => setNewClient({ ...newClient, phone: e.target.value })}
                        placeholder="(214) 555-0192"
                        className="rounded-sm bg-white"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button variant="ghost" size="sm" onClick={() => setShowCreateClient(false)}>
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      disabled={!newClient.name.trim() || busy === "create-client"}
                      onClick={() => void createClientAndSelect()}
                    >
                      Save &amp; Select Client
                    </Button>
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
                      onClick={() => {
                        setSelectedClient(c);
                        setSelectedDetail(null);
                        setStep(2);
                      }}
                      className={cn(
                        "text-left rounded-lg border p-3 transition-colors",
                        selectedClient?.id === c.id
                          ? "border-primary bg-primary/[0.06] ring-1 ring-primary"
                          : "border-card-border bg-card hover:border-foreground/40",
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
                      <div className="text-xs text-muted-foreground truncate mt-0.5">
                        {c.email ?? "No email"}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {step === 2 && selectedClient && (
            <div className="space-y-3">
              <div className="text-xs text-muted-foreground">
                Open Sales Quotes for <strong className="text-foreground">{selectedClient.name}</strong>
              </div>
              {clientOpenQuotes.length === 0 ? (
                <Empty
                  title="No open sales quotes for this client"
                  hint="Create and finalize a Sales Quote in the Sales Quote Builder first, then return here to convert it into a Sales Invoice."
                >
                  <Button
                    size="sm"
                    onClick={() => {
                      onOpenChange(false);
                      nav("/sales-quote-builder");
                    }}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Go to Sales Quote Builder
                  </Button>
                </Empty>
              ) : (
                <div className="space-y-2">
                  {clientOpenQuotes.map((q) => (
                    <button
                      key={q.id}
                      type="button"
                      data-testid={`select-open-quote-${q.id}`}
                      disabled={busy !== null}
                      onClick={() => void selectQuote(q.id)}
                      className="w-full text-left rounded-lg border border-card-border bg-card hover:border-primary p-4 flex items-center justify-between gap-3 transition-colors"
                    >
                      <div>
                        <div className="font-mono text-sm font-bold text-primary">{q.quoteCode}</div>
                        <div className="text-xs text-muted-foreground mt-0.5">
                          {q.slabCount} slab{q.slabCount === 1 ? "" : "s"} · Created {day(q.createdAt)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono text-sm font-semibold">{usd(q.totalAmount)}</div>
                        <div className="text-[11px] text-primary mt-0.5 flex items-center justify-end gap-1">
                          Select Quote <ArrowRight className="w-3 h-3" />
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {step === 3 && selectedDetail && (
            <div className="space-y-4">
              <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-blue-950">
                    Attached to {selectedDetail.quote.quoteCode} ({attachedItems.length} slab
                    {attachedItems.length === 1 ? "" : "s"})
                  </div>
                  <span className="font-mono text-xs font-semibold text-blue-950">
                    {usd(inventorySubtotal)}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {attachedItems.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-md bg-white border border-blue-200 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-medium truncate">{item.qbrSlabId}</div>
                        <div className="text-[11px] text-muted-foreground truncate">
                          {item.description} · {usd(item.amount)}
                        </div>
                      </div>
                      {item.slabId != null && attachedItems.length > 1 && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 text-xs text-destructive hover:bg-destructive/10 shrink-0"
                          disabled={busy !== null}
                          onClick={() => void removeSlabFromQuote(item.slabId!)}
                        >
                          <Undo2 className="h-3.5 w-3.5" />
                          Remove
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
                  <Input
                    value={slabSearch}
                    onChange={(e) => setSlabSearch(e.target.value)}
                    placeholder="Search available showroom slabs in 2.1.0 – 2.10.9…"
                    className="pl-9 rounded-sm"
                  />
                </div>
                {loadingSlabs ? (
                  <TableSkeleton rows={3} />
                ) : filteredSlabs.length === 0 ? (
                  <Empty
                    title="No additional showroom slabs available"
                    hint="You can proceed directly to Step 4 to finalize and email this Sales Invoice."
                  />
                ) : (
                  <div className="grid sm:grid-cols-2 gap-2">
                    {filteredSlabs.map((s) => (
                      <div
                        key={s.id}
                        className="p-3 border border-card-border rounded-lg bg-card flex flex-col justify-between gap-2"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <Qbr value={s.qbrSlabId} />
                            <Den code={s.denCode} />
                          </div>
                          <div className="text-xs mt-1 font-medium">
                            {s.speciesName} · {s.finishName}
                          </div>
                          <div className="text-[11px] font-mono text-muted-foreground mt-0.5">
                            {s.sqFt.toFixed(1)} ft² · {usd(s.salesQuotePrice)}
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          className="w-full h-8 text-xs"
                          disabled={busy !== null}
                          onClick={() => void addSlabToQuote(s.id)}
                        >
                          {busy === `add-${s.id}` ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Plus className="h-3.5 w-3.5" />
                          )}
                          Add Slab to Order
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 4 && selectedDetail && (
            <div className="space-y-4">
              <div className="rounded-lg border border-border bg-card p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Source Sales Quote</span>
                  <span className="font-mono font-bold">{selectedDetail.quote.quoteCode}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Destination Invoice Den</span>
                  <span className="font-mono font-semibold text-primary">
                    2.{invoiceDenLoc}.&lt;NMMDDYYYYABC&gt;
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Client</span>
                  <span className="font-medium">{selectedDetail.quote.clientName}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Email (via Gmail)</span>
                  <span className="font-mono">
                    {selectedDetail.quote.clientEmail ?? "No email on client"}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-border bg-secondary/30 p-4">
                <div>
                  <Label className="text-[10px] font-mono uppercase">Discount Note (optional)</Label>
                  <Input
                    value={discountDesc}
                    onChange={(e) => setDiscountDesc(e.target.value)}
                    placeholder="e.g. Trade Partner Courtesy Discount"
                    className="rounded-sm bg-white"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <Label className="text-[10px] font-mono uppercase">
                      Discount ({discountMode === "percent" ? "%" : "$"})
                    </Label>
                    <div className="inline-flex rounded border border-border bg-white p-0.5 text-[10px] font-mono">
                      <button
                        type="button"
                        onClick={() => setDiscountMode("amount")}
                        className={cn(
                          "px-2 py-0.5 rounded-sm",
                          discountMode === "amount"
                            ? "bg-foreground text-background"
                            : "text-muted-foreground",
                        )}
                      >
                        $
                      </button>
                      <button
                        type="button"
                        onClick={() => setDiscountMode("percent")}
                        className={cn(
                          "px-2 py-0.5 rounded-sm",
                          discountMode === "percent"
                            ? "bg-foreground text-background"
                            : "text-muted-foreground",
                        )}
                      >
                        %
                      </button>
                    </div>
                  </div>
                  <Input
                    type="number"
                    min={0}
                    max={discountMode === "percent" ? 100 : undefined}
                    step={discountMode === "percent" ? "0.5" : "1"}
                    value={discountValue}
                    onChange={(e) => setDiscountValue(e.target.value)}
                    placeholder={discountMode === "percent" ? "0%" : "0"}
                    className="rounded-sm font-mono bg-white"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-border bg-card p-4 space-y-1.5 text-sm">
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Subtotal ({attachedItems.length} slabs)</span>
                  <span className="font-mono">{usd(inventorySubtotal)}</span>
                </div>
                {discountNum > 0 && (
                  <div className="flex justify-between text-xs text-destructive">
                    <span>Discount{discountPercent != null ? ` (${discountPercent}%)` : ""}</span>
                    <span className="font-mono">-{usd(discountNum)}</span>
                  </div>
                )}
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Sales Tax ({salesTaxRate}%)</span>
                  <span className="font-mono">{usd(salesTaxAmount)}</span>
                </div>
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Payment Processing Fee ({processingFeeRate}%)</span>
                  <span className="font-mono">{usd(processingFeeAmount)}</span>
                </div>
                <div className="flex justify-between font-semibold text-base pt-1.5 border-t border-border">
                  <span>Final Invoice Total (Card / Processor)</span>
                  <span className="font-mono">{usd(finalTotal)}</span>
                </div>
                <div className="flex items-center justify-between rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-950 mt-1">
                  <div>
                    <div className="font-semibold">Cash Price (No Processing Fee)</div>
                    {processingFeeAmount > 0 && (
                      <div className="text-[11px] text-emerald-800">
                        Save {usd(processingFeeAmount)} paying Cash
                      </div>
                    )}
                  </div>
                  <span className="font-mono text-sm font-bold">{usd(cashTotal)}</span>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="border-t border-border p-4 flex items-center justify-between gap-3 bg-card">
          <div>
            {step > 1 && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setStep((s) => (s === 4 ? 3 : s === 3 ? 2 : 1))}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </Button>
            )}
          </div>
          <div>
            {step === 3 && (
              <Button
                data-testid="button-invoice-next-finalize"
                size="sm"
                disabled={!selectedDetail || attachedItems.length === 0}
                onClick={() => setStep(4)}
              >
                Next: Review &amp; Finalize
                <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            )}
            {step === 4 && (
              <Button
                data-testid="button-finalize-sales-invoice"
                disabled={!selectedDetail || attachedItems.length === 0 || busy !== null}
                onClick={() => void finalizeInvoice()}
              >
                {busy === "finalize" ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Mail className="w-4 h-4" />
                )}
                {busy === "finalize"
                  ? "Finalizing & Emailing…"
                  : "Finalize Invoice & Email via Gmail"}
              </Button>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
