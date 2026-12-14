import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Banknote, CreditCard, ExternalLink, History, Loader2, Plus, Trash2 } from "lucide-react";
import {
  getGetSalesInvoiceQueryKey,
  getListSalesQuoteEditHistoryQueryKey,
  useCreateQuotePaymentLink,
  useEditSalesQuote,
  useGetSalesInvoice,
  useListSalesInvoices,
  useListSalesQuoteEditHistory,
  useRecordInvoicePayment,
  type SalesQuoteDetail,
  type SalesInvoice,
  type PaymentTransaction,
  type Slab,
  type QuoteTransitionInputAction,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useInvalidateAll } from "@/lib/invalidate";
import { errMsg, usd, when } from "@/lib/fmt";

type Quote = SalesQuoteDetail["quote"];
type QuoteLine = SalesQuoteDetail["lineItems"][number];
type PaymentProvider = {
  provider: string;
  displayName: string;
  enabled: boolean;
  hasCredentials: boolean;
  mode?: "sandbox" | "live";
};
type EditLine = {
  key: string;
  lineType: "inventory" | "sales_metadata";
  slabId: number | null;
  description: string;
  amount: string;
};

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

export function QuoteActionsDialogs({
  quote,
  lineItems,
  availableSlabs,
  invoiceId,
  provider,
  operatorCode,
  editOpen,
  setEditOpen,
  paymentsOpen,
  setPaymentsOpen,
  onRefresh,
  onRequestTransition,
  onResendEmail,
}: {
  quote: Quote;
  lineItems: QuoteLine[];
  availableSlabs: Slab[];
  invoiceId?: number;
  provider?: PaymentProvider;
  operatorCode: string;
  editOpen: boolean;
  setEditOpen: (open: boolean) => void;
  paymentsOpen: boolean;
  setPaymentsOpen: (open: boolean) => void;
  onRefresh: () => void;
  onRequestTransition: (action: QuoteTransitionInputAction, label: string) => void;
  onResendEmail: () => void;
}) {
  const { data: invoicesData } = useListSalesInvoices();
  const matchingInvoiceId = invoiceId ?? invoicesData?.invoices.find((item) => item.sourceQuoteId === quote.id)?.id;
  const invoiceQuery = useGetSalesInvoice(matchingInvoiceId ?? 0, {
    query: {
      enabled: Boolean(matchingInvoiceId),
      queryKey: getGetSalesInvoiceQueryKey(matchingInvoiceId ?? 0),
    },
  });
  const invoiceDetail = invoiceQuery.data;
  const activeInvoice = invoiceDetail?.invoice;
  const paymentRows = invoiceDetail?.payments ?? [];
  const financialLocked = Boolean(
    quote.paymentUrl ||
    activeInvoice?.paymentUrl ||
    paymentRows.some((payment) => ["pending", "paid", "refunded"].includes(payment.status)),
  );
  const canEdit = quote.status === 1 && [-1, 1, 2].includes(quote.stage) && !financialLocked;

  return (
    <>
      <QuoteEditDialog
        open={editOpen}
        setOpen={setEditOpen}
        quote={quote}
        lineItems={lineItems}
        availableSlabs={availableSlabs}
        canEdit={canEdit}
        onRefresh={onRefresh}
        onRequestTransition={onRequestTransition}
        onResendEmail={onResendEmail}
      />
      <QuotePaymentsDialog
        open={paymentsOpen}
        setOpen={setPaymentsOpen}
        quote={quote}
        invoiceId={matchingInvoiceId}
        quoteId={quote.id}
        provider={provider}
        operatorCode={operatorCode}
        onRefresh={onRefresh}
      />
    </>
  );
}

function QuoteEditDialog({
  open,
  setOpen,
  quote,
  lineItems,
  availableSlabs,
  canEdit,
  onRefresh,
  onRequestTransition,
  onResendEmail,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  quote: Quote;
  lineItems: QuoteLine[];
  availableSlabs: Slab[];
  canEdit: boolean;
  onRefresh: () => void;
  onRequestTransition: (action: QuoteTransitionInputAction, label: string) => void;
  onResendEmail: () => void;
}) {
  const mutation = useEditSalesQuote();
  const history = useListSalesQuoteEditHistory(quote.id, {
    query: {
      enabled: open,
      queryKey: getListSalesQuoteEditHistoryQueryKey(quote.id),
    },
  });
  const { toast } = useToast();
  const [clientName, setClientName] = useState("");
  const [clientEmail, setClientEmail] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [shipToName, setShipToName] = useState("");
  const [shipToCompany, setShipToCompany] = useState("");
  const [shipToEmail, setShipToEmail] = useState("");
  const [shipToPhone, setShipToPhone] = useState("");
  const [shipToAddress, setShipToAddress] = useState("");
  const [reason, setReason] = useState("");
  const [addSlabId, setAddSlabId] = useState("");
  const [lines, setLines] = useState<EditLine[]>([]);

  useEffect(() => {
    if (!open) return;
    setClientName(quote.clientName);
    setClientEmail(quote.clientEmail ?? "");
    setClientPhone(quote.clientPhone ?? "");
    setShipToName(quote.shipToName ?? "");
    setShipToCompany(quote.shipToCompany ?? "");
    setShipToEmail(quote.shipToEmail ?? "");
    setShipToPhone(quote.shipToPhone ?? "");
    setShipToAddress(quote.shipToAddress ?? "");
    setReason("");
    setAddSlabId("");
    setLines(lineItems.map((line) => ({
      key: `existing-${line.id}`,
      lineType: line.lineType,
      slabId: line.slabId ?? null,
      description: line.description,
      amount: String(line.amount),
    })));
  }, [open, quote.id, lineItems]);

  const addSlab = (rawId: string) => {
    const slabId = Number(rawId);
    const slab = availableSlabs.find((item) => item.id === slabId);
    if (!slab || lines.some((line) => line.slabId === slabId)) return;
    setLines((current) => [...current, {
      key: `new-${Date.now()}-${slabId}`,
      lineType: "inventory",
      slabId,
      description: `${slab.speciesName} ${slab.stoneClassName} (${slab.qbrSlabId}) — ${slab.sqFt} sq ft`,
      amount: String(slab.salesQuotePrice ?? 0),
    }]);
    setAddSlabId("");
  };

  const save = async (transition?: { action: QuoteTransitionInputAction; label: string }) => {
    if (reason.trim().length < 5) {
      toast({ title: "Add an edit reason", description: "Enter at least five characters for the audit record.", variant: "destructive" });
      return;
    }
    try {
      await mutation.mutateAsync({
        id: quote.id,
        data: {
          reason: reason.trim(),
          clientName: clientName.trim(),
          clientEmail: clientEmail.trim() || null,
          clientPhone: clientPhone.trim() || null,
          shipToName: shipToName.trim() || null,
          shipToCompany: shipToCompany.trim() || null,
          shipToEmail: shipToEmail.trim() || null,
          shipToPhone: shipToPhone.trim() || null,
          shipToAddress: shipToAddress.trim() || null,
          items: lines.map((line) => ({
            lineType: line.lineType,
            slabId: line.slabId,
            description: line.description.trim(),
            amount: Number(line.amount),
          })),
        },
      });
      toast({ title: "Changes saved", description: "The edit and reason were added to the audit history." });
      onRefresh();
      setOpen(false);
      if (transition) onRequestTransition(transition.action, transition.label);
    } catch (error) {
      toast({ title: "Could not save changes", description: errMsg(error), variant: "destructive" });
    }
  };

  const selectedSlabIds = new Set(lines.map((line) => line.slabId).filter((id): id is number => id !== null));
  const editable = canEdit && !mutation.isPending;
  const total = lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>Edit {quote.invoiceCode ? "Quote and Invoice" : "Quote"}</DialogTitle>
          <DialogDescription>
            Update the client, Ship To, slabs, and amounts. Every save requires a reason and writes an audit record.
          </DialogDescription>
        </DialogHeader>
        {!canEdit && (
          <div className="rounded-sm border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            Financial edits are locked after a checkout link or payment has been recorded.
          </div>
        )}
        <div className="grid gap-5">
          <section className="grid gap-3 md:grid-cols-3">
            <div>
              <Label>Client name</Label>
              <Input value={clientName} onChange={(event) => setClientName(event.target.value)} disabled={!editable} />
            </div>
            <div>
              <Label>Client email</Label>
              <Input type="email" value={clientEmail} onChange={(event) => setClientEmail(event.target.value)} disabled={!editable} />
            </div>
            <div>
              <Label>Client phone</Label>
              <Input value={clientPhone} onChange={(event) => setClientPhone(event.target.value)} disabled={!editable} />
            </div>
          </section>
          <section className="grid gap-3 md:grid-cols-3">
            <div>
              <Label>Ship To name</Label>
              <Input value={shipToName} onChange={(event) => setShipToName(event.target.value)} disabled={!editable} />
            </div>
            <div>
              <Label>Company</Label>
              <Input value={shipToCompany} onChange={(event) => setShipToCompany(event.target.value)} disabled={!editable} />
            </div>
            <div>
              <Label>Ship To email</Label>
              <Input type="email" value={shipToEmail} onChange={(event) => setShipToEmail(event.target.value)} disabled={!editable} />
            </div>
            <div>
              <Label>Ship To phone</Label>
              <Input value={shipToPhone} onChange={(event) => setShipToPhone(event.target.value)} disabled={!editable} />
            </div>
            <div className="md:col-span-2">
              <Label>Address (optional)</Label>
              <Input value={shipToAddress} onChange={(event) => setShipToAddress(event.target.value)} disabled={!editable} />
            </div>
          </section>
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold">Slabs and charges</h3>
              <span className="font-mono text-sm font-semibold">{usd(total)}</span>
            </div>
            {lines.map((line, index) => (
              <div key={line.key} className="grid grid-cols-[minmax(0,1fr)_140px_38px] gap-2 items-end rounded-sm border p-2">
                <div className="min-w-0">
                  <Label className="text-xs">{line.lineType === "inventory" ? `Slab ${index + 1}` : "Charge / discount"}</Label>
                  <Input
                    value={line.description}
                    onChange={(event) => setLines((current) => current.map((item) => item.key === line.key ? { ...item, description: event.target.value } : item))}
                    disabled={!editable}
                  />
                </div>
                <div>
                  <Label className="text-xs">Amount</Label>
                  <Input
                    type="number"
                    min={line.lineType === "inventory" ? "0.01" : undefined}
                    step="0.01"
                    value={line.amount}
                    onChange={(event) => setLines((current) => current.map((item) => item.key === line.key ? { ...item, amount: event.target.value } : item))}
                    disabled={!editable}
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${line.description}`}
                  disabled={!editable || (line.lineType === "inventory" && lines.filter((item) => item.lineType === "inventory").length <= 1)}
                  onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <div className="flex gap-2">
              <Select value={addSlabId} onValueChange={addSlab} disabled={!editable}>
                <SelectTrigger className="flex-1"><SelectValue placeholder="Add available showroom slab" /></SelectTrigger>
                <SelectContent>
                  {availableSlabs.filter((slab) => !selectedSlabIds.has(slab.id)).map((slab) => (
                    <SelectItem key={slab.id} value={String(slab.id)}>
                      {slab.qbrSlabId} · {slab.denCode} · {usd(slab.salesQuotePrice ?? 0)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button type="button" variant="outline" disabled={!editable} onClick={() => setLines((current) => [...current, {
                key: `meta-${Date.now()}`,
                lineType: "sales_metadata",
                slabId: null,
                description: "Sales adjustment",
                amount: "0",
              }])}>
                <Plus className="h-4 w-4" /> Add charge
              </Button>
            </div>
          </section>
          <div>
            <Label>Edit reason (required)</Label>
            <Textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} disabled={!canEdit} placeholder="Why are these quote or invoice details changing?" />
          </div>
          {history.data?.events?.length ? (
            <details className="rounded-sm border px-3 py-2">
              <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium"><History className="h-4 w-4" />Edit history ({history.data.events.length})</summary>
              <ul className="mt-3 space-y-2">
                {history.data.events.map((event) => (
                  <li key={event.id} className="border-t pt-2 text-xs">
                    <div className="flex justify-between gap-3"><span>{event.reason}</span><span className="shrink-0 text-muted-foreground">{event.actorUserCode} · {when(event.createdAt)}</span></div>
                    <details className="mt-1 text-muted-foreground">
                      <summary className="cursor-pointer">View recorded changes</summary>
                      <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap">{JSON.stringify({ before: event.beforeState, after: event.afterState }, null, 2)}</pre>
                    </details>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
        <DialogFooter className="flex-wrap">
          {quote.stage >= 1 && quote.clientEmail && (
            <Button type="button" variant="outline" disabled={mutation.isPending} onClick={onResendEmail}>Resend quote/invoice email</Button>
          )}
          {quote.stage === -1 && (
            <Button type="button" variant="outline" disabled={!editable || reason.trim().length < 5} onClick={() => void save({ action: "send_quote", label: "Send Quote" })}>
              Save &amp; Send Quote
            </Button>
          )}
          {quote.stage === 1 && (
            <Button type="button" variant="outline" disabled={!editable || reason.trim().length < 5} onClick={() => void save({ action: "finalize_invoice", label: "Finalize Invoice" })}>
              Save &amp; Finalize Invoice
            </Button>
          )}
          <Button type="button" disabled={!editable || reason.trim().length < 5} onClick={() => void save()}>
            {mutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Save changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function QuotePaymentsDialog({
  open,
  setOpen,
  quote,
  invoiceId,
  quoteId,
  provider,
  operatorCode,
  onRefresh,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  quote: Quote;
  invoiceId?: number;
  quoteId: number;
  provider?: PaymentProvider;
  operatorCode: string;
  onRefresh: () => void;
}) {
  const invoiceQuery = useGetSalesInvoice(invoiceId ?? 0, {
    query: {
      enabled: open && Boolean(invoiceId),
      queryKey: getGetSalesInvoiceQueryKey(invoiceId ?? 0),
    },
  });
  const invoice = invoiceQuery.data?.invoice;
  const payments = invoiceQuery.data?.payments ?? [];
  const content = !invoiceId
    ? <div className="rounded-sm border bg-secondary/40 p-4 text-sm">Finalize this quote as an invoice before recording payments.</div>
    : invoiceQuery.isLoading
      ? <div className="py-8 text-center text-sm text-muted-foreground">Loading invoice ledger…</div>
      : invoice
        ? <InvoicePaymentContent
            quote={quote}
            quoteId={quoteId}
            invoiceId={invoiceId}
            invoice={invoice}
            payments={payments}
            provider={provider}
            operatorCode={operatorCode}
            onRefresh={onRefresh}
          />
        : <div className="rounded-sm border border-destructive/30 p-4 text-sm text-destructive">Invoice details could not be loaded. Close and retry before recording money.</div>;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Payments · {invoice?.invoiceCode ?? quote.quoteCode}</DialogTitle>
          <DialogDescription>
            Record cash here, use the configured hosted card checkout, and record refunds after processing them with the provider.
          </DialogDescription>
        </DialogHeader>
        {content}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => { setOpen(false); onRefresh(); }}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function InvoicePaymentContent({
  quote,
  quoteId,
  invoiceId,
  invoice,
  payments,
  provider,
  operatorCode,
  onRefresh,
}: {
  quote: Quote;
  quoteId: number;
  invoiceId: number;
  invoice: SalesInvoice;
  payments: PaymentTransaction[];
  provider?: PaymentProvider;
  operatorCode: string;
  onRefresh: () => void;
}) {
  const paidPayments = payments.filter((payment) => payment.status === "paid");
  const paidTotal = paidPayments.reduce((sum, payment) => sum + payment.amount, 0);
  const refundedTotal = payments.filter((payment) => payment.status === "refunded").reduce((sum, payment) => sum + payment.amount, 0);
  const netPaid = Math.max(0, paidTotal - refundedTotal);
  const balance = Math.max(0, invoice.totalAmount - netPaid);
  const refundable = Math.max(0, paidTotal - refundedTotal);
  const checkoutPending = Boolean(invoice.paymentUrl || quote.paymentUrl) ||
    payments.some((payment) => payment.status === "pending" && payment.paymentMethod === "card");
  const hostedCheckoutReady = Boolean(provider?.enabled && provider?.hasCredentials && provider.provider !== "manual_cash");
  const disputeUrl = provider?.provider === "stripe_connect"
    ? `https://dashboard.stripe.com/${provider.mode === "sandbox" ? "test/" : ""}disputes`
    : provider?.provider === "square"
      ? "https://squareup.com/dashboard/sales/transactions"
      : null;
  return (
    <div className="space-y-5">
      <PaymentSummary total={invoice.totalAmount} paid={netPaid} balance={balance} />
      <CashPaymentSection invoiceId={invoiceId} balance={balance} checkoutPending={checkoutPending} operatorCode={operatorCode} open onRefresh={onRefresh} />
      <CardCheckoutSection
        quoteId={quoteId}
        url={invoice.paymentUrl ?? quote.paymentUrl ?? null}
        hostedCheckoutReady={hostedCheckoutReady}
        balance={balance}
        checkoutPending={checkoutPending}
        onRefresh={onRefresh}
      />
      <RefundDisputeSection
        invoiceId={invoiceId}
        refundable={refundable}
        paidPayments={paidPayments}
        provider={provider}
        disputeUrl={disputeUrl}
        operatorCode={operatorCode}
        onRefresh={onRefresh}
      />
      <PaymentHistory payments={payments} />
    </div>
  );
}

type PaymentRow = {
  id: number;
  paymentMethod: string;
  provider: string;
  status: string;
  amount: number;
  createdAt: string;
};

function PaymentSummary({ total, paid, balance }: { total: number; paid: number; balance: number }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="rounded-sm border p-3"><div className="text-xs text-muted-foreground">Invoice total</div><div className="font-mono text-lg">{usd(total)}</div></div>
      <div className="rounded-sm border p-3"><div className="text-xs text-muted-foreground">Collected, net</div><div className="font-mono text-lg">{usd(paid)}</div></div>
      <div className="rounded-sm border p-3"><div className="text-xs text-muted-foreground">Remaining balance</div><div className="font-mono text-lg">{usd(balance)}</div></div>
    </div>
  );
}

function CashPaymentSection({
  invoiceId,
  balance,
  checkoutPending,
  operatorCode,
  open,
  onRefresh,
}: {
  invoiceId: number;
  balance: number;
  checkoutPending: boolean;
  operatorCode: string;
  open: boolean;
  onRefresh: () => void;
}) {
  const [amount, setAmount] = useState("");
  const payment = useRecordInvoicePayment();
  const queryClient = useQueryClient();
  const invalidate = useInvalidateAll();
  const { toast } = useToast();
  useEffect(() => setAmount(balance > 0 ? balance.toFixed(2) : ""), [balance, open]);
  const submit = async () => {
    if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) return;
    try {
      await payment.mutateAsync({
        invoiceId,
        data: {
          amount: Number(amount),
          provider: "manual_cash",
          paymentMethod: "cash",
          status: "paid",
          recordedBy: operatorCode,
        },
      });
      toast({ title: "Cash payment recorded" });
      await queryClient.invalidateQueries({ queryKey: getGetSalesInvoiceQueryKey(invoiceId) });
      await invalidate();
      onRefresh();
    } catch (error) {
      toast({ title: "Could not record cash payment", description: errMsg(error), variant: "destructive" });
    }
  };
  return (
    <section className="space-y-3 rounded-sm border p-4">
      <h3 className="flex items-center gap-2 font-semibold"><Banknote className="h-4 w-4" />Accept cash</h3>
      {checkoutPending ? <p className="text-sm text-amber-800">Resolve the active hosted checkout before recording cash.</p> : balance <= 0 ? <p className="text-sm text-muted-foreground">No balance remains to collect.</p> : (
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-40"><Label>Amount</Label><Input type="number" min="0.01" max={balance} step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></div>
          <Button type="button" disabled={payment.isPending || Number(amount) > balance || Number(amount) <= 0} onClick={() => void submit()}>
            {payment.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Record cash payment
          </Button>
        </div>
      )}
    </section>
  );
}

function CardCheckoutSection({
  quoteId,
  url,
  hostedCheckoutReady,
  balance,
  checkoutPending,
  onRefresh,
}: {
  quoteId: number;
  url: string | null;
  hostedCheckoutReady: boolean;
  balance: number;
  checkoutPending: boolean;
  onRefresh: () => void;
}) {
  const [generatedLink, setGeneratedLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const createLink = useCreateQuotePaymentLink();
  const { toast } = useToast();
  const checkoutUrl = generatedLink ?? url;
  const generateCheckout = () => createLink.mutate({ id: quoteId }, {
    onSuccess: (result) => {
      setGeneratedLink(result.paymentUrl ?? null);
      if (result.paymentUrl) {
        toast({ title: "Hosted checkout ready", description: result.message });
        onRefresh();
      } else {
        toast({ title: "Checkout link unavailable", description: result.message, variant: "destructive" });
      }
    },
    onError: (error) => toast({ title: "Could not create checkout", description: errMsg(error), variant: "destructive" }),
  });
  const copyLink = async () => {
    if (!checkoutUrl) return;
    try {
      await navigator.clipboard.writeText(checkoutUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toast({ title: "Could not copy checkout link", variant: "destructive" });
    }
  };
  return (
    <section className="space-y-3 rounded-sm border p-4">
      <h3 className="flex items-center gap-2 font-semibold"><CreditCard className="h-4 w-4" />Card checkout</h3>
      {balance <= 0 ? (
        <p className="text-sm text-muted-foreground">No balance remains for card checkout.</p>
      ) : checkoutUrl ? (
        <div className="flex flex-wrap items-center gap-2">
          <a href={checkoutUrl} target="_blank" rel="noreferrer" className="text-sm text-primary underline underline-offset-2 break-all">{checkoutUrl}</a>
          <Button type="button" variant="outline" size="sm" onClick={() => void copyLink()}>{copied ? "Copied" : "Copy link"}</Button>
          <a href={checkoutUrl} target="_blank" rel="noreferrer"><Button type="button" size="sm"><ExternalLink className="mr-1 h-4 w-4" />Open checkout</Button></a>
        </div>
      ) : checkoutPending ? (
        <p className="text-sm text-amber-800">A card checkout is already pending. Resolve it before creating another link.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" disabled={!hostedCheckoutReady || createLink.isPending || balance <= 0} onClick={generateCheckout}>
            {createLink.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Create hosted checkout
          </Button>
          {!hostedCheckoutReady && <a className="text-sm text-primary underline" href={apiUrl("/settings")}>Configure payment provider</a>}
        </div>
      )}
      <p className="text-xs text-muted-foreground">The customer enters card details on the connected provider’s hosted checkout page. A confirmed payment updates this ledger through the provider callback.</p>
    </section>
  );
}

function RefundDisputeSection({
  invoiceId,
  refundable,
  paidPayments,
  provider,
  disputeUrl,
  operatorCode,
  onRefresh,
}: {
  invoiceId: number;
  refundable: number;
  paidPayments: PaymentRow[];
  provider?: PaymentProvider;
  disputeUrl: string | null;
  operatorCode: string;
  onRefresh: () => void;
}) {
  const providers = [...new Set(paidPayments.map((payment) => payment.provider))];
  const [refundProvider, setRefundProvider] = useState("");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const recordPayment = useRecordInvoicePayment();
  const queryClient = useQueryClient();
  const invalidate = useInvalidateAll();
  const { toast } = useToast();
  useEffect(() => {
    setRefundProvider((current) => providers.includes(current) ? current : providers[0] ?? "");
  }, [paidPayments.map((payment) => payment.provider).join("|")]);
  const submit = async () => {
    if (!refundProvider || !reference.trim() || !Number.isFinite(Number(amount)) || Number(amount) <= 0) return;
    try {
      await recordPayment.mutateAsync({
        invoiceId,
        data: {
          amount: Number(amount),
          provider: refundProvider,
          paymentMethod: "refund",
          status: "refunded",
          externalReference: reference.trim(),
          recordedBy: operatorCode,
        },
      });
      toast({ title: "Refund recorded", description: "The provider refund reference was added to the invoice ledger." });
      setAmount("");
      setReference("");
      await queryClient.invalidateQueries({ queryKey: getGetSalesInvoiceQueryKey(invoiceId) });
      await invalidate();
      onRefresh();
    } catch (error) {
      toast({ title: "Could not record refund", description: errMsg(error), variant: "destructive" });
    }
  };
  return (
    <section className="space-y-3 rounded-sm border p-4">
      <h3 className="font-semibold">Refunds and disputes</h3>
      {refundable > 0 ? (
        <div className="grid gap-2 md:grid-cols-[150px_130px_minmax(0,1fr)_auto] md:items-end">
          <div>
            <Label>Payment provider</Label>
            <Select value={refundProvider} onValueChange={setRefundProvider}>
              <SelectTrigger><SelectValue placeholder="Provider" /></SelectTrigger>
              <SelectContent>{providers.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div><Label>Refund amount</Label><Input type="number" min="0.01" max={refundable} step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></div>
          <div><Label>Provider refund reference</Label><Input value={reference} onChange={(event) => setReference(event.target.value)} placeholder="Required for audit and duplicate prevention" /></div>
          <Button type="button" variant="outline" disabled={recordPayment.isPending || Number(amount) > refundable || Number(amount) <= 0 || !reference.trim()} onClick={() => void submit()}>
            Record external refund
          </Button>
        </div>
      ) : <p className="text-sm text-muted-foreground">No collected amount is available to refund.</p>}
      {disputeUrl ? (
        <a href={disputeUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-primary underline underline-offset-2">
          Open {provider?.displayName ?? "payment provider"} dispute dashboard <ExternalLink className="h-3.5 w-3.5" />
        </a>
      ) : <p className="text-xs text-muted-foreground">No dispute dashboard link is available for the configured provider.</p>}
      <p className="text-xs text-muted-foreground">Process the refund or dispute with the provider first. Recording a refund here does not submit money to the provider.</p>
    </section>
  );
}

function PaymentHistory({ payments }: { payments: PaymentRow[] }) {
  return (
    <section className="space-y-2">
      <h3 className="font-semibold">Payment history</h3>
      {payments.length === 0 ? <p className="text-sm text-muted-foreground">No payments recorded.</p> : (
        <ul className="divide-y rounded-sm border">
          {payments.map((payment) => (
            <li key={payment.id} className="flex flex-wrap justify-between gap-2 px-3 py-2 text-sm">
              <span>{payment.paymentMethod} · {payment.provider} · {payment.status}</span>
              <span className="font-mono">{usd(payment.amount)} · {when(payment.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
