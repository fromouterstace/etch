import { useState } from "react";
import { Link, useParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Plus, Printer, ChevronRight, ShieldAlert, ExternalLink, Copy, Check, Link2, RefreshCw, Settings2 } from "lucide-react";
import { useGetQuote, getGetQuoteQueryKey, useAddQuoteLineItem, useTransitionQuoteStage, useCreateQuotePaymentLink, useListSlabs, useListDeletionRequests, useRequestSoftDelete, type QuoteTransitionInputAction, type SalesQuoteDetail, type Slab } from "@workspace/api-client-react";
import { Panel, ErrorState, TableSkeleton, Qbr, Den, Empty, th, td, rowCls } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { useOperator } from "@/lib/operator";
import { useInvalidateAll } from "@/lib/invalidate";
import { usd, when, errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

const ACTIONS: { a: QuoteTransitionInputAction; label: string }[] = [
  { a: "close_draft", label: "Close Draft" }, { a: "send_quote", label: "Send Quote" }, { a: "finalize_invoice", label: "Finalize Invoice" },
  { a: "start_payment", label: "Start Payment" }, { a: "mark_paid", label: "Mark Paid" }, { a: "close_sale", label: "Close Sale" },
];

type QuoteDetailData = SalesQuoteDetail;
type PaymentProviderMeta = { provider: string; displayName: string; enabled: boolean; hasCredentials: boolean } | undefined;

function QuoteCheckoutLinkActions({
  paymentUrl,
  copiedLink,
  isGenerating,
  done,
  hostedCheckoutReady,
  onCopy,
  onGenerate,
}: {
  paymentUrl: string | null | undefined;
  copiedLink: boolean;
  isGenerating: boolean;
  done: boolean;
  hostedCheckoutReady: boolean;
  onCopy: (url: string) => void;
  onGenerate: () => void;
}) {
  if (paymentUrl) {
    return (
      <div className="flex items-center gap-2 shrink-0">
        <a
          href={paymentUrl}
          target="_blank"
          rel="noreferrer"
          data-testid="button-open-checkout"
          className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-sm bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          Open Checkout
        </a>
        <Button type="button" size="sm" variant="outline" className="rounded-sm h-8 text-xs" data-testid="button-copy-checkout" onClick={() => onCopy(paymentUrl)}>
          {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
          {copiedLink ? "Copied" : "Copy Link"}
        </Button>
        <Button type="button" size="sm" variant="outline" className="rounded-sm h-8 text-xs" data-testid="button-refresh-checkout" disabled={isGenerating || done} onClick={onGenerate}>
          <RefreshCw className={cn("w-3.5 h-3.5", isGenerating && "animate-spin")} />
          Refresh
        </Button>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 shrink-0">
      <Button type="button" size="sm" className="rounded-sm h-8 text-xs" data-testid="button-generate-checkout" disabled={isGenerating || done} onClick={onGenerate}>
        <Link2 className="w-3.5 h-3.5" />
        {isGenerating ? "Generating…" : "Generate Checkout Link"}
      </Button>
      {!hostedCheckoutReady && (
        <Link
          href="/settings"
          data-testid="link-payment-settings"
          className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-sm border border-foreground/20 bg-background hover:bg-secondary transition-colors"
        >
          <Settings2 className="w-3.5 h-3.5" />
          Payment Settings
        </Link>
      )}
    </div>
  );
}

function QuoteCheckoutLinkBanner({
  quote: q,
  activeProvider,
  hostedCheckoutReady,
  linkNotice,
  copiedLink,
  isGenerating,
  done,
  onCopy,
  onGenerate,
}: {
  quote: QuoteDetailData["quote"];
  activeProvider: PaymentProviderMeta;
  hostedCheckoutReady: boolean;
  linkNotice: string | null;
  copiedLink: boolean;
  isGenerating: boolean;
  done: boolean;
  onCopy: (url: string) => void;
  onGenerate: () => void;
}) {
  const emptyMsg =
    linkNotice ??
    (hostedCheckoutReady
      ? "No checkout link generated yet. Create one to send to the client."
      : `Active payment provider is ${activeProvider?.displayName ?? "Cash / Check / Wire"} (no hosted checkout URL). Connect Square or Stripe in Settings to generate links.`);
  return (
    <div
      data-testid="panel-checkout-link"
      className="md:col-span-2 flex flex-wrap items-center justify-between gap-3 rounded-sm border border-foreground/15 bg-secondary/40 px-4 py-3"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <Link2 className="w-4 h-4 text-primary shrink-0" />
        <div className="min-w-0">
          <div className="text-xs font-semibold flex items-center gap-2 flex-wrap">
            <span>Hosted Checkout Link</span>
            {(q.paymentProviderName || activeProvider?.displayName) && (
              <span className="font-mono text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-card border border-border text-muted-foreground">
                {q.paymentProviderName ?? activeProvider?.displayName}
              </span>
            )}
          </div>
          {q.paymentUrl ? (
            <a
              href={q.paymentUrl}
              target="_blank"
              rel="noreferrer"
              data-testid="link-checkout-url"
              className="block text-xs font-mono text-primary underline underline-offset-2 truncate max-w-xl mt-0.5"
            >
              {q.paymentUrl}
            </a>
          ) : (
            <p className="text-xs text-muted-foreground mt-0.5">{emptyMsg}</p>
          )}
        </div>
      </div>
      <QuoteCheckoutLinkActions
        paymentUrl={q.paymentUrl}
        copiedLink={copiedLink}
        isGenerating={isGenerating}
        done={done}
        hostedCheckoutReady={hostedCheckoutReady}
        onCopy={onCopy}
        onGenerate={onGenerate}
      />
    </div>
  );
}

function QuoteLineItemsPanel({
  lineItems,
  isOpen,
  mode,
  setMode,
  slabId,
  setSlabId,
  desc,
  setDesc,
  amt,
  setAmt,
  avail,
  isPending,
  onAddLine,
}: {
  lineItems: QuoteDetailData["lineItems"];
  isOpen: boolean;
  mode: "inventory" | "sales_metadata";
  setMode: (m: "inventory" | "sales_metadata") => void;
  slabId: string;
  setSlabId: (v: string) => void;
  desc: string;
  setDesc: (v: string) => void;
  amt: string;
  setAmt: (v: string) => void;
  avail: Slab[];
  isPending: boolean;
  onAddLine: () => void;
}) {
  return (
    <Panel title="Line items · odd inventory / even sales" meta={lineItems.length + " lines"}>
      {lineItems.length === 0 ? <Empty title="No line items" hint="Add a slab or a sales metadata line." /> : (
        <div className="overflow-x-auto -mx-4"><table className="w-full text-sm">
          <thead><tr><th className={th}>#</th><th className={th}>Type</th><th className={th}>Description</th><th className={th}>Slab / Den</th><th className={th + " text-right"}>Amount</th></tr></thead>
          <tbody>{lineItems.map((l) => (
            <tr key={l.id} className={cn(rowCls, l.lineNumber % 2 === 0 && "bg-accent/[0.04]")} data-testid={"row-line-" + l.id}>
              <td className={td + " font-mono text-[11px]"}>{String(l.lineNumber).padStart(2, "0")}</td>
              <td className={td}><span className={cn("font-mono text-[9.5px] uppercase px-1.5 py-0.5 rounded-sm", l.lineType === "inventory" ? "bg-primary/10 text-primary" : "bg-accent/15 text-accent")}>{l.lineType === "inventory" ? "odd · slab" : "even · meta"}</span></td>
              <td className={td + " whitespace-normal"}>{l.description}</td>
              <td className={td}>{l.slabId ? <div className="flex items-center gap-2"><Qbr value={l.qbrSlabId} href={"/slabs/" + l.slabId} /><Den code={l.denCode} /></div> : <span className="text-muted-foreground">—</span>}</td>
              <td className={td + " text-right font-mono " + (l.amount < 0 ? "text-accent" : "")}>{usd(l.amount)}</td>
            </tr>))}</tbody>
        </table></div>
      )}
      {isOpen && (
        <div className="mt-4 pt-4 border-t border-dashed border-foreground/20 space-y-3">
          <div className="flex gap-1">{(["inventory", "sales_metadata"] as const).map((m) => <button key={m} data-testid={"toggle-line-" + m} onClick={() => setMode(m)} className={cn("text-xs px-3 py-1 rounded-sm border", mode === m ? "bg-foreground text-background" : "border-foreground/20")}>{m === "inventory" ? "Slab (odd)" : "Sales meta (even)"}</button>)}</div>
          {mode === "inventory" ? (
            <Select value={slabId} onValueChange={setSlabId}><SelectTrigger data-testid="select-line-slab" className="rounded-sm font-mono text-xs"><SelectValue placeholder="Choose available showroom slab" /></SelectTrigger>
              <SelectContent>{avail.map((s) => <SelectItem key={s.id} value={String(s.id)} className="font-mono text-xs">{s.qbrSlabId} · {s.denCode} · {usd(s.salesQuotePrice)}</SelectItem>)}</SelectContent></Select>
          ) : (
            <div className="grid grid-cols-[1fr_120px] gap-2"><div><Label className="text-[10px] font-mono uppercase">Description</Label><Input data-testid="input-line-desc" className="rounded-sm" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Edge profile, fabrication, discount" /></div><div><Label className="text-[10px] font-mono uppercase">Amount</Label><Input data-testid="input-line-amount" type="number" className="rounded-sm font-mono" value={amt} onChange={(e) => setAmt(e.target.value)} /></div></div>
          )}
          <Button data-testid="button-add-line" className="rounded-sm" size="sm" disabled={isPending || (mode === "inventory" ? !slabId : !desc || amt === "")} onClick={onAddLine}><Plus className="w-4 h-4" />Add line</Button>
        </div>
      )}
    </Panel>
  );
}

function QuoteTotalsColumn({
  q,
  taxableSubtotal,
  taxItem,
  feeItem,
  cashPrice,
}: {
  q: QuoteDetailData["quote"];
  taxableSubtotal: number;
  taxItem: QuoteDetailData["lineItems"][number] | undefined;
  feeItem: QuoteDetailData["lineItems"][number] | undefined;
  cashPrice: number | null;
}) {
  const taxAndFee = [
    taxItem && taxItem.amount > 0 ? `TAX ${usd(taxItem.amount)}` : null,
    feeItem && feeItem.amount > 0 ? `FEE ${usd(feeItem.amount)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="md:text-right">
      <div className="font-mono text-[10px] text-muted-foreground" data-testid="text-quote-subtotal-breakdown">
        {q.discountTotal > 0
          ? `SLABS ${usd(q.subtotal)} · DISC -${usd(q.discountTotal)} · TAXABLE ${usd(taxableSubtotal)}`
          : `SUBTOTAL ${usd(q.subtotal)}`}
      </div>
      {taxAndFee && <div className="font-mono text-[10px] text-muted-foreground mt-0.5">{taxAndFee}</div>}
      <div className="font-display text-4xl font-semibold tabular-nums mt-1" data-testid="text-quote-total">{usd(q.totalAmount)}</div>
      {cashPrice !== null && (
        <div className="text-xs font-mono font-semibold text-emerald-700 mt-1" data-testid="text-quote-cash-total">
          CASH PRICE (NO FEE): {usd(cashPrice)}
        </div>
      )}
      <div className="text-xs text-muted-foreground">{q.slabCount} slabs locked</div>
    </div>
  );
}

function QuoteActionBar({
  q,
  paidSaleVoid,
  trPending,
  done,
  voidDisabled,
  onSelectTransition,
  onRequestVoid,
}: {
  q: QuoteDetailData["quote"];
  paidSaleVoid: { status: string } | undefined;
  trPending: boolean;
  done: boolean;
  voidDisabled: boolean;
  onSelectTransition: (item: { a: QuoteTransitionInputAction; label: string }) => void;
  onRequestVoid: () => void;
}) {
  const canShowVoid = q.stage === 4 && q.status === 1;
  return (
    <div className="md:col-span-2 flex flex-wrap gap-2 pt-4 border-t border-foreground/10">
      {ACTIONS.map((x, i) => (
        <button
          key={x.a}
          data-testid={"button-" + x.a}
          disabled={trPending || done}
          onClick={() => onSelectTransition(x)}
          className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 border border-foreground/20 rounded-sm bg-background hover:bg-primary hover:text-primary-foreground hover:border-primary transition-colors disabled:opacity-40 disabled:pointer-events-none"
        >
          <span className="font-mono opacity-50">{i + 1}</span>
          {x.label}
          {i < ACTIONS.length - 1 && <ChevronRight className="w-3 h-3 opacity-40" />}
        </button>
      ))}
      <button
        data-testid="button-cancel_quote"
        disabled={trPending || done}
        onClick={() => onSelectTransition({ a: "cancel_quote", label: "Cancel Quote" })}
        className="ml-auto text-xs px-3 py-1.5 border border-destructive/40 text-destructive rounded-sm hover:bg-destructive hover:text-destructive-foreground transition-colors disabled:opacity-40"
      >
        Cancel Quote
      </button>
      {canShowVoid && !paidSaleVoid && (
        <Button data-testid="button-request-paid-sale-void" variant="destructive" size="sm" className="rounded-sm" disabled={voidDisabled} onClick={onRequestVoid}>
          <ShieldAlert className="w-4 h-4" />Request paid-sale void
        </Button>
      )}
      {canShowVoid && paidSaleVoid && (
        <div data-testid="status-paid-sale-void-request" className="ml-auto text-xs rounded-sm border border-accent/40 bg-accent/10 px-3 py-1.5">
          Void request: {paidSaleVoid.status.replace("_", " ")} · <Link href="/governance" className="underline underline-offset-2">Governance queue</Link>
        </div>
      )}
    </div>
  );
}

function QuoteConfirmDialogs({
  quoteCode,
  code,
  confirm,
  setConfirm,
  onRunTransition,
  confirmVoid,
  setConfirmVoid,
  voidPending,
  onSubmitVoid,
}: {
  quoteCode: string;
  code: string;
  confirm: { a: QuoteTransitionInputAction; label: string } | null;
  setConfirm: (v: { a: QuoteTransitionInputAction; label: string } | null) => void;
  onRunTransition: (action: QuoteTransitionInputAction, label: string) => void;
  confirmVoid: boolean;
  setConfirmVoid: (v: boolean) => void;
  voidPending: boolean;
  onSubmitVoid: () => void;
}) {
  return (
    <>
      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent className="rounded-sm">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display text-2xl">{confirm?.label}?</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.a === "cancel_quote"
                ? "Cancelling releases every locked slab back to the showroom pool."
                : "This moves " + quoteCode + " forward one stage and syncs linked slab memos."}{" "}
              Signed as {code}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-sm">Back</AlertDialogCancel>
            <AlertDialogAction data-testid="button-confirm-transition" className="rounded-sm" onClick={() => { if (confirm) onRunTransition(confirm.a, confirm.label); setConfirm(null); }}>
              Confirm
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={confirmVoid} onOpenChange={setConfirmVoid}>
        <AlertDialogContent className="rounded-sm">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display text-2xl">Request a paid-sale void?</AlertDialogTitle>
            <AlertDialogDescription>
              {quoteCode} is marked Paid In Full. This request will not change the quote or its slabs until Finance/Admin and Owner keys are both approved. Approval archives the quote and linked slabs while retaining the transaction and audit history. It does not reverse the payment or issue a refund.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-sm">Keep sale</AlertDialogCancel>
            <AlertDialogAction
              data-testid="button-confirm-paid-sale-void"
              className="rounded-sm bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={voidPending}
              onClick={(event) => { event.preventDefault(); onSubmitVoid(); }}
            >
              {voidPending ? "Submitting…" : "Submit void request"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function deriveQuoteLineMeta(
  q: QuoteDetailData["quote"],
  lineItems: QuoteDetailData["lineItems"],
  activeProvider: PaymentProviderMeta,
) {
  const isOpen = /open|draft/i.test(q.stageLabel) && !/closed/i.test(q.stageLabel);
  const done = /paid|closed sale|cancel/i.test(q.stageLabel) && !/payment/i.test(q.stageLabel);
  const taxItem = lineItems.find((li) => li.lineType === "sales_metadata" && li.description.toLowerCase().includes("sales tax"));
  const feeItem = lineItems.find((li) => li.lineType === "sales_metadata" && li.description.toLowerCase().includes("processing fee"));
  const taxableSubtotal = Math.max(0, Math.round((q.subtotal - q.discountTotal) * 100) / 100);
  const cashPrice = feeItem && feeItem.amount > 0 ? Math.round((q.totalAmount - feeItem.amount) * 100) / 100 : null;
  const hostedCheckoutReady =
    Boolean(activeProvider) &&
    Boolean(activeProvider?.enabled) &&
    activeProvider?.provider !== "manual_cash" &&
    Boolean(activeProvider?.hasCredentials);
  return { taxItem, feeItem, taxableSubtotal, cashPrice, done, isOpen, hostedCheckoutReady };
}

function QuotePackingListPanel({
  packingListMemos,
}: {
  packingListMemos: QuoteDetailData["packingListMemos"];
}) {
  return (
    <Panel title="Client packing list" meta={<button data-testid="button-print" onClick={() => window.print()} className="inline-flex items-center gap-1 hover:text-foreground"><Printer className="w-3.5 h-3.5" />Print</button>}>
      {packingListMemos.length === 0 ? <Empty title="Nothing to pack yet" hint="Compiled from each slab's Movement Memos once slabs are attached." /> : (
        <ul className="space-y-2">{packingListMemos.map((m) => (
          <li key={m.id} className="border border-foreground/10 rounded-sm p-2.5 text-xs" data-testid={"packing-" + m.id}>
            <div className="flex justify-between"><span className="font-mono font-medium">{m.entityRef}</span><span className="font-mono text-muted-foreground">v{m.version}</span></div>
            <div className="mt-1">{m.eventLabel}</div>
            <div className="flex items-center gap-1.5 mt-1"><Den code={m.fromDen} /><ChevronRight className="w-3 h-3" /><Den code={m.toDen} /><span className="ml-auto font-mono text-muted-foreground">{when(m.createdAt)}</span></div>
          </li>))}</ul>
      )}
    </Panel>
  );
}

function shouldShowCheckoutBanner(q: { stage: number; paymentUrl?: string | null }): boolean {
  return q.stage >= 1 || Boolean(q.paymentUrl);
}

export default function QuoteDetail() {
  const params = useParams<{ id: string }>();
  const id = Number(params.id);
  const { data, isLoading, isError, error, refetch } = useGetQuote(id, { query: { enabled: !!id, queryKey: getGetQuoteQueryKey(id) } });
  const { code } = useOperator();
  const { toast } = useToast();
  const inv = useInvalidateAll();
  const add = useAddQuoteLineItem();
  const tr = useTransitionQuoteStage();
  const createPayLink = useCreateQuotePaymentLink();
  const { data: avail = [] } = useListSlabs({ availableForQuote: true });
  const { data: providerData } = useQuery<{
    config: { provider: string; displayName: string; enabled: boolean; hasCredentials: boolean };
  }>({
    queryKey: ["payment-provider-config"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/settings/payment-provider"), { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load payment provider");
      return res.json();
    },
  });
  const deletionRequests = useListDeletionRequests();
  const requestVoid = useRequestSoftDelete();
  const [mode, setMode] = useState<"inventory" | "sales_metadata">("inventory");
  const [slabId, setSlabId] = useState("");
  const [desc, setDesc] = useState("");
  const [amt, setAmt] = useState("");
  const [confirm, setConfirm] = useState<{ a: QuoteTransitionInputAction; label: string } | null>(null);
  const [confirmVoid, setConfirmVoid] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [linkNotice, setLinkNotice] = useState<string | null>(null);

  if (isError) return <ErrorState onRetry={() => refetch()} msg={errMsg(error)} />;
  if (isLoading || !data) return <TableSkeleton rows={10} />;
  const { quote: q, lineItems, packingListMemos } = data;
  const paidSaleVoid = (deletionRequests.data ?? []).find((request) => request.entityType === "paid_sale_void" && request.entityId === q.id && request.status !== "rejected");
  const activeProvider = providerData?.config;
  const { isOpen, done, taxItem, feeItem, taxableSubtotal, cashPrice, hostedCheckoutReady } =
    deriveQuoteLineMeta(q, lineItems, activeProvider);

  const generateCheckoutLink = () => {
    setLinkNotice(null);
    createPayLink.mutate(
      { id },
      {
        onSuccess: (res) => {
          inv();
          if (res.paymentUrl) {
            toast({ title: "Checkout link ready", description: res.message });
          } else {
            setLinkNotice(res.message);
            toast({ title: "Checkout link not generated", description: res.message });
          }
        },
        onError: (e) => toast({ title: "Could not create checkout link", description: errMsg(e), variant: "destructive" }),
      },
    );
  };

  const copyCheckoutLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
      toast({ title: "Checkout link copied" });
    } catch {
      toast({ title: "Copy failed", description: "Select and copy the link manually.", variant: "destructive" });
    }
  };

  const run = (a: QuoteTransitionInputAction, label: string) => tr.mutate({ id, data: { action: a, performedBy: code } }, {
    onSuccess: (r) => { inv(); toast({ title: label, description: r.quote.quoteCode + " → " + r.quote.stageLabel }); },
    onError: (e) => toast({ title: label + " refused", description: errMsg(e), variant: "destructive" }),
  });
  const addLine = () => add.mutate({ id, data: mode === "inventory" ? { lineType: "inventory", slabId: Number(slabId), performedBy: code } : { lineType: "sales_metadata", description: desc, amount: Number(amt), performedBy: code } }, {
    onSuccess: () => { inv(); setSlabId(""); setDesc(""); setAmt(""); toast({ title: "Line item added" }); },
    onError: (e) => toast({ title: "Could not add line", description: errMsg(e), variant: "destructive" }),
  });
  const submitVoidRequest = () => requestVoid.mutate({
    data: {
      entityType: "paid_sale_void",
      entityId: q.id,
      requestedBy: code,
      reason: `Paid sale void and linked-slab archive requested for ${q.quoteCode}.`,
    },
  }, {
    onSuccess: () => {
      inv();
      setConfirmVoid(false);
      toast({ title: "Paid-sale void requested", description: "The quote and slabs stay active until Finance/Admin and Owner approve." });
    },
    onError: (e) => toast({ title: "Paid-sale void refused", description: errMsg(e), variant: "destructive" }),
  });

  return (
    <div>
      <Link href="/quotes" data-testid="link-back-quotes" className="inline-flex items-center gap-1.5 text-xs font-mono text-muted-foreground hover:text-foreground mb-4"><ArrowLeft className="w-3.5 h-3.5" />QUOTES</Link>
      {q.status === -1 && paidSaleVoid?.status === "completed" && <div data-testid="status-paid-sale-voided" className="mb-4 rounded-sm border border-destructive/30 bg-destructive/5 p-3 text-sm"><strong>Paid sale voided and archived.</strong> The transaction and movement history remain for audit; this workflow does not issue a refund.</div>}
      <section className="bg-card border border-card-border rounded-sm p-6 mb-6 rise grid md:grid-cols-[1fr_auto] gap-6">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.25em] text-accent">Stage {q.stage} · {q.stageLabel}</div>
          <h1 className="font-mono text-3xl font-bold mt-1" data-testid="text-quote-code">{q.quoteCode}</h1>
          <div className="font-display text-xl mt-1">{q.clientName}</div>
          <div className="text-xs text-muted-foreground mt-1 font-mono">{[q.clientEmail, q.clientPhone].filter(Boolean).join(" · ") || "no contact on file"} · rep {q.salesRepUserId} ({q.employeeInitials})</div>
          <div className="flex flex-wrap gap-x-6 gap-y-1 mt-3 font-mono text-[11px] text-muted-foreground"><span>INVOICE {q.invoiceCode ?? "—"}</span><span>SQUARE TXN {q.transactionId ?? "—"}</span><span>PAID {when(q.paidAt)}</span></div>
        </div>
        <QuoteTotalsColumn
          q={q}
          taxableSubtotal={taxableSubtotal}
          taxItem={taxItem}
          feeItem={feeItem}
          cashPrice={cashPrice}
        />
        {shouldShowCheckoutBanner(q) && (
          <QuoteCheckoutLinkBanner
            quote={q}
            activeProvider={activeProvider}
            hostedCheckoutReady={hostedCheckoutReady}
            linkNotice={linkNotice}
            copiedLink={copiedLink}
            isGenerating={createPayLink.isPending}
            done={done}
            onCopy={copyCheckoutLink}
            onGenerate={generateCheckoutLink}
          />
        )}
        <QuoteActionBar
          q={q}
          paidSaleVoid={paidSaleVoid}
          trPending={tr.isPending}
          done={done}
          voidDisabled={deletionRequests.isLoading || requestVoid.isPending}
          onSelectTransition={setConfirm}
          onRequestVoid={() => setConfirmVoid(true)}
        />
      </section>

      <div className="grid xl:grid-cols-[1.4fr_1fr] gap-6">
        <QuoteLineItemsPanel
          lineItems={lineItems}
          isOpen={isOpen}
          mode={mode}
          setMode={setMode}
          slabId={slabId}
          setSlabId={setSlabId}
          desc={desc}
          setDesc={setDesc}
          amt={amt}
          setAmt={setAmt}
          avail={avail}
          isPending={add.isPending}
          onAddLine={addLine}
        />

        <QuotePackingListPanel packingListMemos={packingListMemos} />
      </div>

      <QuoteConfirmDialogs
        quoteCode={q.quoteCode}
        code={code}
        confirm={confirm}
        setConfirm={setConfirm}
        onRunTransition={run}
        confirmVoid={confirmVoid}
        setConfirmVoid={setConfirmVoid}
        voidPending={requestVoid.isPending}
        onSubmitVoid={submitVoidRequest}
      />
    </div>
  );
}
