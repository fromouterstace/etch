import { useState } from "react";
import { Link, useParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Plus, Printer, ChevronRight, ShieldAlert, ExternalLink, Copy, Check, Link2, RefreshCw, Settings2, Mail, Clock, Loader2 } from "lucide-react";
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

function computeQuoteAgeDays(createdAt: string | Date | null | undefined): number {
  if (!createdAt) return 0;
  const createdMs = new Date(createdAt).getTime();
  if (!Number.isFinite(createdMs)) return 0;
  return Math.max(0, Math.floor((Date.now() - createdMs) / 86_400_000));
}

function formatQuoteDateTime(createdAt: string | Date | null | undefined): string {
  if (!createdAt) return "—";
  const d = new Date(createdAt);
  if (!Number.isFinite(d.getTime())) return "—";
  return d.toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function partitionQuoteLines(lineItems: QuoteDetailData["lineItems"]) {
  const slabLines = lineItems.filter((l) => l.lineType === "inventory");
  const metaLines = lineItems.filter((l) => l.lineType !== "inventory");
  const taxLines = metaLines.filter((l) => l.description.toLowerCase().includes("sales tax"));
  const feeLines = metaLines.filter((l) => l.description.toLowerCase().includes("processing fee"));
  const discountLines = metaLines.filter((l) => l.amount < 0);
  const otherMetaLines = metaLines.filter(
    (l) => !taxLines.includes(l) && !feeLines.includes(l) && !discountLines.includes(l),
  );
  return { slabLines, discountLines, taxLines, feeLines, otherMetaLines };
}

function isLineItemDiscount(desc: string): boolean {
  return /line[\s-]?item|slab|per[\s-]?slab/i.test(desc);
}

function QuoteDepositSummaryRow({ q }: { q: QuoteDetailData["quote"] }) {
  const pct = q.depositPercent ?? 50;
  const deposit = q.depositAmount ?? Math.round(q.totalAmount * (pct / 100) * 100) / 100;
  const remaining = Math.max(0, q.totalAmount - deposit);
  return (
    <div
      className="flex items-center justify-between rounded-sm bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 px-3 py-2 text-xs text-blue-950 dark:text-blue-200"
      data-testid="row-summary-deposit"
    >
      <div>
        <div className="font-semibold">Deposit Due ({pct}%)</div>
        <div className="text-[11px] text-blue-800 dark:text-blue-300">
          Remaining balance {usd(remaining)}
        </div>
      </div>
      <span className="font-mono text-sm font-bold">{usd(deposit)}</span>
    </div>
  );
}

function QuoteLineItemsPanel({
  quote: q,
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
  quote: QuoteDetailData["quote"];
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
  const { slabLines, discountLines, taxLines, feeLines, otherMetaLines } = partitionQuoteLines(lineItems);
  const ageDays = computeQuoteAgeDays(q.createdAt);
  const taxTotal = taxLines.reduce((s, l) => s + l.amount, 0);
  const feeTotal = feeLines.reduce((s, l) => s + l.amount, 0);
  const cashTotal = Math.round((q.totalAmount - feeTotal) * 100) / 100;
  const taxLabel = taxLines.length === 1 ? taxLines[0]!.description : "Sales Tax";
  const feeLabel = feeLines.length === 1 ? feeLines[0]!.description : "Payment Processing Fee";

  return (
    <Panel
      title="Quote Breakdown & Slabs Purchased"
      meta={`${slabLines.length} ${slabLines.length === 1 ? "slab" : "slabs"}`}
    >
      {slabLines.length === 0 ? (
        <Empty title="No slabs attached" hint="Add a showroom slab to this quote." />
      ) : (
        <div className="overflow-x-auto -mx-4">
          <table className="w-full text-sm" data-testid="table-quote-slabs">
            <thead>
              <tr>
                <th className={th}>#</th>
                <th className={th}>Slab Being Purchased</th>
                <th className={th}>Slab / Den</th>
                <th className={th + " text-right"}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {slabLines.map((l, idx) => (
                <tr key={l.id} className={rowCls} data-testid={"row-line-" + l.id}>
                  <td className={td + " font-mono text-[11px]"}>{String(idx + 1).padStart(2, "0")}</td>
                  <td className={td + " whitespace-normal font-medium"}>{l.description}</td>
                  <td className={td}>
                    {l.slabId ? (
                      <div className="flex items-center gap-2">
                        <Qbr value={l.qbrSlabId} href={"/slabs/" + l.slabId} />
                        <Den code={l.denCode} />
                      </div>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className={td + " text-right font-mono font-medium"}>{usd(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Structured Financial Breakdown in exact order:
          Date & Time -> Subtotal -> Discount (Overall / Line-Item) -> Tax -> Total if Paying Cash -> Payment Processing Fee -> Total */}
      <div
        className="mt-5 pt-4 border-t border-foreground/15 space-y-2.5 text-sm"
        data-testid="quote-financial-summary"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-dashed border-foreground/15 text-xs text-muted-foreground font-mono">
          <span className="inline-flex items-center gap-1.5" data-testid="text-quote-created-datetime">
            <Clock className="w-3.5 h-3.5" />
            {formatQuoteDateTime(q.createdAt)}
          </span>
          <span
            data-testid="text-quote-age-summary"
            className="rounded-sm bg-secondary border border-border px-2 py-0.5 font-semibold text-foreground"
          >
            Quote Age: {ageDays} {ageDays === 1 ? "day" : "days"}
          </span>
        </div>

        <div className="flex items-center justify-between" data-testid="row-summary-subtotal">
          <span className="text-muted-foreground">Subtotal ({slabLines.length} {slabLines.length === 1 ? "slab" : "slabs"})</span>
          <span className="font-mono font-medium">{usd(q.subtotal)}</span>
        </div>

        {discountLines.length > 0 ? (
          discountLines.map((d) => (
            <div
              key={d.id}
              data-testid={"row-line-" + d.id}
              className="flex items-center justify-between text-accent"
            >
              <span className="flex items-center gap-2">
                <span>{d.description}</span>
                <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded-sm bg-accent/10 border border-accent/25">
                  {isLineItemDiscount(d.description) ? "Line-item discount" : "Overall discount"}
                </span>
              </span>
              <span className="font-mono font-medium">{usd(d.amount)}</span>
            </div>
          ))
        ) : q.discountTotal > 0 ? (
          <div className="flex items-center justify-between text-accent">
            <span className="flex items-center gap-2">
              <span>Discount</span>
              <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded-sm bg-accent/10 border border-accent/25">
                Overall discount
              </span>
            </span>
            <span className="font-mono font-medium">-{usd(q.discountTotal)}</span>
          </div>
        ) : (
          <div className="flex items-center justify-between text-muted-foreground">
            <span>Discount</span>
            <span className="font-mono">$0.00</span>
          </div>
        )}

        {otherMetaLines.map((m) => (
          <div key={m.id} data-testid={"row-line-" + m.id} className="flex items-center justify-between">
            <span className="text-muted-foreground">{m.description}</span>
            <span className="font-mono">{usd(m.amount)}</span>
          </div>
        ))}

        <div className="flex items-center justify-between" data-testid="row-summary-tax">
          <span className="text-muted-foreground">{taxLabel}</span>
          <span className="font-mono">{usd(taxTotal)}</span>
        </div>

        <div
          className="flex items-center justify-between rounded-sm bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 px-3 py-2 font-semibold text-emerald-900 dark:text-emerald-200"
          data-testid="row-summary-cash-total"
        >
          <span>Total if Paying Cash (No Processing Fee)</span>
          <span className="font-mono text-base">{usd(cashTotal)}</span>
        </div>

        <div className="flex items-center justify-between text-muted-foreground pt-0.5" data-testid="row-summary-processing-fee">
          <span>{feeLabel}</span>
          <span className="font-mono">{usd(feeTotal)}</span>
        </div>

        <div
          className="flex items-center justify-between pt-2.5 border-t border-foreground/20 text-base font-bold"
          data-testid="row-summary-final-total"
        >
          <span>Total</span>
          <span className="font-mono text-lg">{usd(q.totalAmount)}</span>
        </div>

        <QuoteDepositSummaryRow q={q} />
      </div>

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

function resolveQuoteOpenClosedBadge(q: QuoteDetailData["quote"]): { isClosed: boolean; label: string } {
  const isClosed = q.status !== 1 || q.stage === 0 || q.stage >= 4 || Boolean(q.paidAt || q.cancelledAt);
  if (!isClosed) return { isClosed: false, label: "OPEN" };
  if (q.paidAt || q.stage >= 4) return { isClosed: true, label: "CLOSED · PAID" };
  if (q.cancelledAt || (q.stage === 0 && q.status === 1)) return { isClosed: true, label: "CLOSED · LOST" };
  return { isClosed: true, label: "CLOSED · DRAFT" };
}

function QuoteHeaderIdentity({
  quote: q,
  ageDays,
  resendingEmail,
  onResendEmail,
}: {
  quote: QuoteDetailData["quote"];
  ageDays: number;
  resendingEmail: boolean;
  onResendEmail: () => void;
}) {
  const ageLabel = ageDays === 0 ? "Created today (0 days)" : `Age: ${ageDays} ${ageDays === 1 ? "day" : "days"}`;
  const resendLabel = resendingEmail
    ? "Sending…"
    : q.clientEmail
      ? `Resend Email to ${q.clientEmail}`
      : "No Client Email on File";
  const { isClosed, label: openClosedLabel } = resolveQuoteOpenClosedBadge(q);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span
          data-testid="badge-quote-open-closed"
          className={cn(
            "inline-flex items-center rounded-sm border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider",
            isClosed
              ? "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800"
              : "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800",
          )}
        >
          {openClosedLabel}
        </span>
        <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-accent">
          Stage {q.stage} · {q.stageLabel}
        </span>
        <span
          data-testid="badge-quote-age"
          className="inline-flex items-center gap-1 rounded-sm bg-secondary border border-border px-2 py-0.5 font-mono text-[10px] font-semibold text-foreground"
        >
          <Clock className="w-3 h-3 text-muted-foreground" />
          {ageLabel}
        </span>
      </div>
      <h1 className="font-mono text-3xl font-bold mt-1" data-testid="text-quote-code">{q.quoteCode}</h1>
      <div className="font-display text-xl mt-1">{q.clientName}</div>
      <div className="text-xs text-muted-foreground mt-1 font-mono">
        {[q.clientEmail, q.clientPhone].filter(Boolean).join(" · ") || "no contact on file"} · rep {q.salesRepUserId} ({q.employeeInitials})
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mt-3 font-mono text-[11px] text-muted-foreground">
        <span>CREATED {formatQuoteDateTime(q.createdAt)}</span>
        <span>INVOICE {q.invoiceCode ?? "—"}</span>
        <span>TXN {q.transactionId ?? "—"}</span>
        <span>PAID {when(q.paidAt)}</span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="rounded-sm h-8 text-xs"
          data-testid="button-resend-quote-email"
          disabled={!q.clientEmail || resendingEmail}
          onClick={onResendEmail}
        >
          {resendingEmail ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}
          {resendLabel}
        </Button>
      </div>
    </div>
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
  const [resendingEmail, setResendingEmail] = useState(false);

  if (isError) return <ErrorState onRetry={() => refetch()} msg={errMsg(error)} />;
  if (isLoading || !data) return <TableSkeleton rows={10} />;
  const { quote: q, lineItems, packingListMemos } = data;
  const ageDays = computeQuoteAgeDays(q.createdAt);
  const paidSaleVoid = (deletionRequests.data ?? []).find((request) => request.entityType === "paid_sale_void" && request.entityId === q.id && request.status !== "rejected");
  const activeProvider = providerData?.config;
  const { isOpen, done, taxItem, feeItem, taxableSubtotal, cashPrice, hostedCheckoutReady } =
    deriveQuoteLineMeta(q, lineItems, activeProvider);

  const resendClientEmail = async () => {
    if (!q.clientEmail) return;
    setResendingEmail(true);
    try {
      const res = await fetch(apiUrl(`/api/quotes/${q.id}/resend-email`), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const json = (await res.json()) as {
        emailResult?: { sent: boolean; toEmail: string; error: string | null };
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || `Failed to send email (HTTP ${res.status})`);
      if (json.emailResult?.sent) {
        toast({
          title: "Quote email sent",
          description: `Resent ${q.quoteCode} to ${json.emailResult.toEmail}.`,
        });
      } else {
        toast({
          title: "Email not delivered",
          description: json.emailResult?.error || "Check your email provider settings in /settings.",
          variant: "destructive",
        });
      }
    } catch (e) {
      toast({ title: "Could not resend email", description: errMsg(e), variant: "destructive" });
    } finally {
      setResendingEmail(false);
    }
  };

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
        <QuoteHeaderIdentity
          quote={q}
          ageDays={ageDays}
          resendingEmail={resendingEmail}
          onResendEmail={() => void resendClientEmail()}
        />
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
          quote={q}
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
