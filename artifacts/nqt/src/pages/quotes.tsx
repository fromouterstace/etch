import { useState, useMemo } from "react";
import { Link, useLocation } from "wouter";
import { Plus, Lock, Check } from "lucide-react";
import { useListQuotes, useListSlabs, getListSlabsQueryKey, useCreateQuote } from "@workspace/api-client-react";
import { PageHeader, Empty, ErrorState, TableSkeleton, Qbr, Den, th, td, rowCls } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useToast } from "@/hooks/use-toast";
import { useOperator } from "@/lib/operator";
import { useInvalidateAll } from "@/lib/invalidate";
import { usd, day, errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";


export default function Quotes() {
  const [stage, setStage] = useState<number | undefined>(undefined);
  const { data, isLoading, isError, error, refetch } = useListQuotes(stage === undefined ? undefined : { stage });
  const { data: allQ = [] } = useListQuotes();
  const stages = useMemo(() => { const m = new Map<number, string>(); allQ.forEach((q) => m.set(q.stage, q.stageLabel)); return Array.from(m.entries()).sort((a, b) => a[0] - b[0]); }, [allQ]);
  const [open, setOpen] = useState(false);
  return (
    <div>
      <PageHeader kicker="Sales · Square invoices" title="Quotes & Invoices">
        <Button data-testid="button-open-builder" className="rounded-sm bg-accent text-accent-foreground border-0" onClick={() => setOpen(true)}><Plus className="w-4 h-4" />Quote Builder</Button>
      </PageHeader>
      <div className="flex flex-wrap gap-1.5 mb-4">
        <button data-testid="filter-stage-all" onClick={() => setStage(undefined)} className={cn("px-3 py-1.5 text-xs rounded-sm border", stage === undefined ? "bg-foreground text-background border-foreground" : "bg-card border-foreground/20 hover:border-foreground/50")}>All <span className="font-mono opacity-60">{allQ.length}</span></button>
        {stages.map(([n, l]) => <button key={n} data-testid={"filter-stage-" + n} onClick={() => setStage(n)} className={cn("px-3 py-1.5 text-xs rounded-sm border", stage === n ? "bg-foreground text-background border-foreground" : "bg-card border-foreground/20 hover:border-foreground/50")}><span className="font-mono mr-1 opacity-60">{n}</span>{l}</button>)}
      </div>
      {isError ? <ErrorState onRetry={() => refetch()} msg={errMsg(error)} /> : isLoading ? <TableSkeleton /> : !data?.length ? <Empty title="No quotes in this stage" hint="Open the Quote Builder and pick slabs from the retail showroom to draft one."><Button className="rounded-sm" onClick={() => setOpen(true)}>Open builder</Button></Empty> : (
        <div className="bg-card border border-card-border rounded-sm overflow-x-auto"><table className="w-full text-sm">
          <thead><tr><th className={th}>Quote</th><th className={th}>Invoice</th><th className={th}>Client</th><th className={th}>Rep</th><th className={th}>Stage</th><th className={th + " text-right"}>Slabs</th><th className={th + " text-right"}>Discount</th><th className={th + " text-right"}>Total</th><th className={th}>Created</th></tr></thead>
          <tbody>{data.map((q) => (
            <tr key={q.id} className={rowCls} data-testid={"row-quote-" + q.id}>
              <td className={td}><Link href={"/quotes/" + q.id} className="font-mono text-[12px] font-medium text-primary hover:underline">{q.quoteCode}</Link></td>
              <td className={td + " font-mono text-[11px] text-muted-foreground"}>{q.invoiceCode ?? "—"}</td>
              <td className={td}>{q.clientName}</td>
              <td className={td + " font-mono text-[11px]"}>{q.salesRepUserId}</td>
              <td className={td}><span className="text-xs px-1.5 py-0.5 rounded-sm bg-primary/10 text-primary"><span className="font-mono mr-1">{q.stage}</span>{q.stageLabel}</span></td>
              <td className={td + " text-right font-mono"}>{q.slabCount}</td>
              <td className={td + " text-right font-mono text-muted-foreground"}>{q.discountTotal ? "-" + usd(q.discountTotal) : "—"}</td>
              <td className={td + " text-right font-mono font-semibold"}>{usd(q.totalAmount)}</td>
              <td className={td + " text-xs"}>{day(q.createdAt)}</td>
            </tr>))}</tbody>
        </table></div>
      )}
      <Builder open={open} setOpen={setOpen} />
    </div>
  );
}

function Builder({ open, setOpen }: { open: boolean; setOpen: (b: boolean) => void }) {
  const { code } = useOperator();
  const { toast } = useToast();
  const inv = useInvalidateAll();
  const [, nav] = useLocation();
  const p = { availableForQuote: true };
  const { data: slabs = [], isLoading } = useListSlabs(p, { query: { enabled: open, queryKey: getListSlabsQueryKey(p) } });
  const create = useCreateQuote();
  const [sel, setSel] = useState<number[]>([]);
  const [client, setClient] = useState({ name: "", email: "", phone: "", discDesc: "", disc: "" });
  const picked = slabs.filter((s) => sel.includes(s.id));
  const sub = picked.reduce((a, s) => a + (s.salesQuotePrice ?? 0), 0);
  const toggle = (id: number) => setSel((x) => (x.includes(id) ? x.filter((i) => i !== id) : [...x, id]));
  const submit = () => create.mutate({ data: { clientName: client.name, clientEmail: client.email || undefined, clientPhone: client.phone || undefined, salesRepUserId: code, slabIds: sel, discountDescription: client.discDesc || undefined, discountAmount: client.disc ? Number(client.disc) : undefined } }, {
    onSuccess: (q) => { inv(); setOpen(false); setSel([]); toast({ title: "Draft opened · slabs locked", description: q.quote.quoteCode }); nav("/quotes/" + q.quote.id); },
    onError: (e) => toast({ title: "Could not create quote", description: errMsg(e), variant: "destructive" }),
  });
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent className="w-full sm:max-w-2xl p-0 flex flex-col bg-background">
        <SheetHeader className="p-5 border-b border-foreground/15"><SheetTitle className="font-display text-2xl">Quote Builder</SheetTitle><p className="text-xs text-muted-foreground font-mono">Available pool · Den 2.(1-10).(0-9) · rep {code}</p></SheetHeader>
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2"><Label className="text-[10px] font-mono uppercase">Client name</Label><Input data-testid="input-client-name" className="rounded-sm" value={client.name} onChange={(e) => setClient({ ...client, name: e.target.value })} /></div>
            <div><Label className="text-[10px] font-mono uppercase">Email</Label><Input data-testid="input-client-email" className="rounded-sm" value={client.email} onChange={(e) => setClient({ ...client, email: e.target.value })} /></div>
            <div><Label className="text-[10px] font-mono uppercase">Phone</Label><Input data-testid="input-client-phone" className="rounded-sm" value={client.phone} onChange={(e) => setClient({ ...client, phone: e.target.value })} /></div>
            <div><Label className="text-[10px] font-mono uppercase">Discount note</Label><Input data-testid="input-discount-desc" className="rounded-sm" value={client.discDesc} onChange={(e) => setClient({ ...client, discDesc: e.target.value })} /></div>
            <div><Label className="text-[10px] font-mono uppercase">Discount $</Label><Input data-testid="input-discount" type="number" min={0} className="rounded-sm font-mono" value={client.disc} onChange={(e) => setClient({ ...client, disc: e.target.value })} /></div>
          </div>
          <div>
            <div className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground mb-2">Showroom slabs · {slabs.length} available</div>
            {isLoading ? <TableSkeleton rows={5} /> : slabs.length === 0 ? <Empty title="Showroom is empty" hint="Advance slabs into Showroom Den slots with a quote price to make them available." /> : (
              <div className="grid sm:grid-cols-2 gap-2">{slabs.map((s) => { const on = sel.includes(s.id); return (
                <button key={s.id} data-testid={"pick-slab-" + s.id} onClick={() => toggle(s.id)} className={cn("text-left p-3 border rounded-sm transition-all", on ? "border-primary bg-primary/[0.07] ring-1 ring-primary" : "border-card-border bg-card hover:border-foreground/40")}>
                  <div className="flex items-start justify-between gap-2"><Qbr value={s.qbrSlabId} /><span className={cn("w-4 h-4 border rounded-sm grid place-items-center shrink-0", on ? "bg-primary border-primary text-primary-foreground" : "border-foreground/30")}>{on && <Check className="w-3 h-3" />}</span></div>
                  <div className="text-xs mt-1">{s.speciesName} · {s.finishName}</div>
                  <div className="flex justify-between items-center mt-2"><Den code={s.denCode} /><span className="font-mono text-xs">{s.sqFt.toFixed(1)} sf · {usd(s.salesQuotePrice)}</span></div>
                </button>); })}</div>
            )}
          </div>
        </div>
        <div className="border-t border-foreground/15 p-5 flex items-center gap-4 bg-card">
          <div className="flex-1"><div className="font-mono text-[10px] text-muted-foreground">{sel.length} SLABS · SUBTOTAL</div><div className="font-display text-2xl tabular-nums">{usd(sub - (Number(client.disc) || 0))}</div></div>
          <Button data-testid="button-create-quote" className="rounded-sm" disabled={!sel.length || !client.name || create.isPending} onClick={submit}><Lock className="w-4 h-4" />{create.isPending ? "Locking" : "Open draft & lock"}</Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
