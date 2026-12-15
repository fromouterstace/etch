import { useMemo, useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { BarChart3, Download, FileText, TrendingUp, CreditCard, ClipboardList, Clock, Percent, Receipt, Calculator, Wallet, RefreshCcw, Target, Settings2, Plus, Trash2 } from "lucide-react";
import { useListQuotes, type SalesQuote } from "@workspace/api-client-react";
import { PageHeader, Tile, ErrorState, TableSkeleton } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { format, startOfMonth, endOfMonth, subMonths, subDays, startOfYear, endOfYear, differenceInDays } from "date-fns";
import { errMsg } from "@/lib/fmt";
import { useOperator } from "@/lib/operator";
import { TrueCostTab } from "@/components/finance/true-cost-tab";
import { VarianceMatchingTab } from "@/components/finance/variance-matching-tab";
import { BooksTab } from "@/components/finance/books-tab";
import { useFinancePermissions } from "@/components/finance/slab-margin-badge";

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

type Period = "this_month" | "last_90_days" | "custom" | "last_month" | "this_year" | "all";
type FinanceTab = "money_in" | "true_cost" | "variance" | "books";

const PERIODS: Record<Period, string> = {
  this_month: "This Month",
  last_90_days: "Last 90 Days",
  custom: "Custom Range",
  last_month: "Last Month",
  this_year: "This Year",
  all: "All Time",
};

const range = (p: Period, customFrom?: string, customTo?: string): [Date, Date] => {
  const n = new Date();
  if (p === "this_month") return [startOfMonth(n), endOfMonth(n)];
  if (p === "last_90_days") return [subDays(n, 90), n];
  if (p === "custom") {
    const a = customFrom ? new Date(`${customFrom}T00:00:00`) : startOfMonth(n);
    const b = customTo ? new Date(`${customTo}T23:59:59`) : n;
    return [a, b];
  }
  if (p === "last_month") {
    const l = subMonths(n, 1);
    return [startOfMonth(l), endOfMonth(l)];
  }
  if (p === "this_year") return [startOfYear(n), endOfYear(n)];
  return [new Date(2000, 0, 1), new Date(2100, 0, 1)];
};

const money = (n: number) => "$" + n.toFixed(2);
type Goal = { id: string; name: string; type: "Count" | "Revenue"; target: number };
type Goals = { count: number; revenue: number; custom: Goal[] };
const DEFAULT_GOALS: Goals = { count: 10, revenue: 25000, custom: [] };
const loadGoals = (orgId: number | null): Goals => {
  if (!orgId) return DEFAULT_GOALS;
  try {
    return JSON.parse(localStorage.getItem(`nqt-goals:${orgId}`) ?? "") as Goals;
  } catch {
    return DEFAULT_GOALS;
  }
};

function totals(list: SalesQuote[]) {
  const gross = list.reduce((a, q) => a + q.subtotal, 0);
  const disc = list.reduce((a, q) => a + q.discountTotal, 0);
  const tax = (gross - disc) * 0.0825;
  const fees = list.length ? (gross - disc + tax) * 0.029 + 0.3 * list.length : 0;
  return { disc, gross, tax, fees, net: gross - disc - fees };
}
const isCancelled = (q: SalesQuote) => /cancel/i.test(q.stageLabel);

function initialTabFromUrl(): FinanceTab {
  if (typeof window === "undefined") return "money_in";
  const tab = new URLSearchParams(window.location.search).get("tab");
  if (tab === "true-cost" || tab === "true_cost") return "true_cost";
  if (tab === "variance") return "variance";
  if (tab === "books") return "books";
  return "money_in";
}

function computeMoneyInMetrics(scoped: SalesQuote[]) {
  const invoices = scoped.filter((q) => q.invoiceCode || q.paidAt);
  const paid = scoped.filter((q) => q.paidAt);
  const cancelled = scoped.filter(isCancelled);
  const inflight = invoices.filter((q) => !q.paidAt && !isCancelled(q));
  const success = invoices.length ? (paid.length / invoices.length) * 100 : 0;
  const avgPay = paid.length ? paid.reduce((a, q) => a + q.totalAmount, 0) / paid.length : 0;
  const age = inflight.length
    ? inflight.reduce((a, q) => a + differenceInDays(new Date(), new Date(q.createdAt)), 0) / inflight.length
    : 0;
  const mtd = totals(scoped.filter((q) => !isCancelled(q)));
  const act = totals(paid);
  return { invoices, paid, cancelled, inflight, success, avgPay, age, mtd, act };
}

function TotalsRow({ label, tone }: { label: string; tone: ReturnType<typeof totals> }) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
      <Tile tone="red" icon={Percent} label="Discounts" value={money(tone.disc)} />
      <Tile tone="green" icon={Receipt} label="Gross Revenue" value={money(tone.gross)} />
      <Tile tone="gray" icon={Calculator} label="Tax" value={money(tone.tax)} sub="8.25%" />
      <Tile tone="orange" icon={Wallet} label="Processing Fees" value={money(tone.fees)} sub={"2.9% + $0.30 · " + label} />
      <Tile tone="teal" icon={RefreshCcw} label="Net Revenue" value={money(tone.net)} />
    </div>
  );
}

function GoalBar({
  name,
  type,
  cur,
  target,
  display,
  span,
  onDel,
}: {
  name: string;
  type: string;
  cur: number;
  target: number;
  display: string;
  span: string;
  onDel?: () => void;
}) {
  const pct = target ? (cur / target) * 100 : 0;
  return (
    <div className="py-3" data-testid={"goal-" + name.toLowerCase().replace(/\s+/g, "-")}>
      <div className="flex items-center justify-between text-sm mb-2 gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-foreground/80">{name}</span>
          <span className="text-[10.5px] font-semibold bg-secondary border border-border px-2 py-0.5 rounded-md">{type}</span>
          <span className="text-xs text-muted-foreground">{span}</span>
        </div>
        <div className="flex items-center gap-2 text-xs tnum">
          <span className="text-muted-foreground">{display}</span>
          <span className="text-green-600 font-semibold">({pct.toFixed(0)}%)</span>
          {onDel && <button data-testid="button-delete-goal" onClick={onDel} className="text-muted-foreground hover:text-red-600"><Trash2 className="w-3.5 h-3.5" /></button>}
        </div>
      </div>
      <div className="h-2 rounded-full bg-rose-100 overflow-hidden"><div className="h-full bg-rose-300 rounded-full transition-all duration-700" style={{ width: Math.min(100, pct) + "%" }} /></div>
    </div>
  );
}

function FinanceTabPanels({
  canViewFinance,
  financeQueryParams,
  canApproveOverride,
}: {
  canViewFinance: boolean;
  financeQueryParams: string;
  canApproveOverride: boolean;
}) {
  if (!canViewFinance) return null;
  return (
    <>
      <TabsContent value="true_cost" className="mt-5">
        <TrueCostTab queryParams={financeQueryParams} />
      </TabsContent>
      <TabsContent value="variance" className="mt-5">
        <VarianceMatchingTab queryParams={financeQueryParams} canApproveOverride={canApproveOverride} />
      </TabsContent>
      <TabsContent value="books" className="mt-5">
        <BooksTab queryParams={financeQueryParams} />
      </TabsContent>
    </>
  );
}

function GoalPerformanceSection({
  gPeriod,
  setGPeriod,
  gScoped,
  gCount,
  gRev,
  span,
  goals,
  setGoals,
  onOpenSet,
  onOpenAdd,
}: {
  gPeriod: Period;
  setGPeriod: (p: Period) => void;
  gScoped: SalesQuote[];
  gCount: number;
  gRev: number;
  span: string;
  goals: Goals;
  setGoals: (g: Goals) => void;
  onOpenSet: () => void;
  onOpenAdd: () => void;
}) {
  return (
    <section className="bg-card border border-border rounded-xl p-5 rise">
      <PageHeader icon={Target} title="Invoice Performance" kicker="Invoice goals and progress">
        <Select value={gPeriod} onValueChange={(v) => setGPeriod(v as Period)}>
          <SelectTrigger data-testid="select-goal-period" className="w-[150px] rounded-lg"><SelectValue /></SelectTrigger>
          <SelectContent>{(Object.keys(PERIODS) as Period[]).map((p) => <SelectItem key={p} value={p}>{PERIODS[p]}</SelectItem>)}</SelectContent>
        </Select>
        <Button data-testid="button-set-goals" variant="outline" className="rounded-lg" onClick={onOpenSet}><Settings2 className="w-4 h-4" />Set Goals</Button>
        <Button data-testid="button-add-goal" variant="outline" className="rounded-lg" onClick={onOpenAdd}><Plus className="w-4 h-4" />Add Goal</Button>
      </PageHeader>
      <GoalBar name="Invoice Count Goal" type="Count" cur={gCount} target={goals.count} display={gCount + " / " + goals.count} span={span} />
      <GoalBar name="Invoice Revenue Goal" type="Revenue" cur={gRev} target={goals.revenue} display={money(gRev) + " / " + money(goals.revenue)} span={span} />
      <div className="border-t border-border mt-2 pt-3">
        <div className="text-sm text-muted-foreground mb-1">Custom Goals</div>
        {goals.custom.length === 0 ? (
          <p className="text-xs text-muted-foreground py-2">No custom goals yet. Add a team bonus or rep target.</p>
        ) : goals.custom.map((g) => {
          const cur = g.type === "Count" ? gCount : gRev;
          return <GoalBar key={g.id} name={g.name} type={g.type} cur={cur} target={g.target} display={g.type === "Count" ? cur + " / " + g.target : money(cur) + " / " + money(g.target)} span={span} onDel={() => setGoals({ ...goals, custom: goals.custom.filter((x) => x.id !== g.id) })} />;
        })}
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4">
        <Tile tone="mint" label="Completed" value={gScoped.filter((q) => q.paidAt).length} />
        <Tile tone="amber" label="In Flight" value={gScoped.filter((q) => q.invoiceCode && !q.paidAt).length} />
        <Tile tone="orange" label="Outstanding" value={money(gScoped.filter((q) => q.invoiceCode && !q.paidAt).reduce((a, q) => a + q.totalAmount, 0))} />
        <Tile tone="lavender" label="Avg Invoice" value={money(gScoped.length ? gRev / gScoped.length : 0)} />
      </div>
    </section>
  );
}

function FinanceTabTriggers({ canViewFinance }: { canViewFinance: boolean }) {
  return (
    <TabsList className="grid w-full max-w-2xl grid-cols-2 sm:grid-cols-4">
      <TabsTrigger value="money_in">Money In</TabsTrigger>
      {canViewFinance && <TabsTrigger value="true_cost">Landed Cost</TabsTrigger>}
      {canViewFinance && <TabsTrigger value="variance">Variance &amp; Matching</TabsTrigger>}
      {canViewFinance && <TabsTrigger value="books">Books</TabsTrigger>}
    </TabsList>
  );
}

function GoalDialogs({
  setOpen,
  setSetOpen,
  draft,
  setDraft,
  addOpen,
  setAddOpen,
  ng,
  setNg,
  goals,
  setGoals,
}: {
  setOpen: boolean;
  setSetOpen: (v: boolean) => void;
  draft: { count: string; revenue: string };
  setDraft: (d: { count: string; revenue: string }) => void;
  addOpen: boolean;
  setAddOpen: (v: boolean) => void;
  ng: { name: string; type: "Count" | "Revenue"; target: string };
  setNg: (v: { name: string; type: "Count" | "Revenue"; target: string }) => void;
  goals: Goals;
  setGoals: (g: Goals) => void;
}) {
  return (
    <>
      <Dialog open={setOpen} onOpenChange={setSetOpen}><DialogContent className="rounded-xl max-w-sm">
        <DialogHeader><DialogTitle>Set Goals</DialogTitle></DialogHeader>
        <div className="space-y-3"><div><Label>Invoice count goal</Label><Input data-testid="input-goal-count" type="number" min={1} value={draft.count} onChange={(e) => setDraft({ ...draft, count: e.target.value })} /></div>
          <div><Label>Invoice revenue goal ($)</Label><Input data-testid="input-goal-revenue" type="number" min={1} value={draft.revenue} onChange={(e) => setDraft({ ...draft, revenue: e.target.value })} /></div></div>
        <DialogFooter><Button variant="outline" onClick={() => setSetOpen(false)}>Cancel</Button><Button data-testid="button-save-goals" onClick={() => { setGoals({ ...goals, count: Number(draft.count) || 1, revenue: Number(draft.revenue) || 1 }); setSetOpen(false); }}>Save</Button></DialogFooter>
      </DialogContent></Dialog>
      <Dialog open={addOpen} onOpenChange={setAddOpen}><DialogContent className="rounded-xl max-w-sm">
        <DialogHeader><DialogTitle>Add Goal</DialogTitle></DialogHeader>
        <div className="space-y-3"><div><Label>Name</Label><Input data-testid="input-goal-name" value={ng.name} onChange={(e) => setNg({ ...ng, name: e.target.value })} placeholder="Team Bonus" /></div>
          <div><Label>Type</Label><Select value={ng.type} onValueChange={(v) => setNg({ ...ng, type: v as "Count" | "Revenue" })}><SelectTrigger data-testid="select-goal-type"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="Revenue">Revenue</SelectItem><SelectItem value="Count">Count</SelectItem></SelectContent></Select></div>
          <div><Label>Target</Label><Input data-testid="input-goal-target" type="number" min={1} value={ng.target} onChange={(e) => setNg({ ...ng, target: e.target.value })} /></div></div>
        <DialogFooter><Button variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button><Button data-testid="button-save-goal" disabled={!ng.name || !Number(ng.target)} onClick={() => { setGoals({ ...goals, custom: [...goals.custom, { id: String(Date.now()), name: ng.name, type: ng.type, target: Number(ng.target) }] }); setNg({ name: "", type: "Revenue", target: "" }); setAddOpen(false); }}>Add</Button></DialogFooter>
      </DialogContent></Dialog>
    </>
  );
}

export default function Payments() {
  const { organization } = useOperator();
  const orgId = organization?.id ?? null;
  const { data: perms } = useFinancePermissions();
  const canViewFinance = perms?.canViewFinance ?? false;
  const canApproveOverride = perms?.canApproveManagerOverride ?? false;

  const { data = [], isLoading, isError, error, refetch } = useListQuotes();
  const { data: supplierList = [] } = useQuery<Array<{ supplierCode: string; name: string }>>({
    queryKey: ["suppliers-filter-list"],
    queryFn: async () => {
      const r = await fetch(apiUrl("/api/suppliers"), { credentials: "include" });
      if (!r.ok) return [];
      const json = (await r.json()) as Array<{ supplierCode?: string; name?: string }>;
      return Array.isArray(json)
        ? json.filter((s) => s.supplierCode).map((s) => ({ supplierCode: s.supplierCode!, name: s.name ?? s.supplierCode! }))
        : [];
    },
  });

  const [activeTab, setActiveTab] = useState<FinanceTab>(initialTabFromUrl);
  const [periodTouched, setPeriodTouched] = useState(false);
  const [period, setPeriod] = useState<Period>(() =>
    initialTabFromUrl() === "money_in" ? "this_month" : "all",
  );
  const handleTabChange = (next: FinanceTab) => {
    setActiveTab(next);
    if (!periodTouched && next !== "money_in" && period === "this_month") {
      setPeriod("all");
    }
  };
  const handlePeriodChange = (next: Period) => {
    setPeriodTouched(true);
    setPeriod(next);
  };
  const [customFrom, setCustomFrom] = useState(() => format(startOfMonth(new Date()), "yyyy-MM-dd"));
  const [customTo, setCustomTo] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [supplier, setSupplier] = useState<string>("all");
  const [gPeriod, setGPeriod] = useState<Period>("this_month");
  const [goals, setGoals] = useState<Goals>(() => loadGoals(orgId));
  useEffect(() => { setGoals(loadGoals(orgId)); }, [orgId]);
  useEffect(() => { if (orgId) localStorage.setItem(`nqt-goals:${orgId}`, JSON.stringify(goals)); }, [orgId, goals]);
  const [setOpen, setSetOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [draft, setDraft] = useState({ count: "", revenue: "" });
  const [ng, setNg] = useState<{ name: string; type: "Count" | "Revenue"; target: string }>({ name: "", type: "Revenue", target: "" });

  const inPeriod = (p: Period) => {
    const [a, b] = range(p, customFrom, customTo);
    return data.filter((q) => {
      const d = new Date(q.createdAt);
      return d >= a && d <= b;
    });
  };
  const scoped = useMemo(() => inPeriod(period), [data, period, customFrom, customTo]);
  const { invoices, paid, cancelled, inflight, success, avgPay, age, mtd, act } = useMemo(
    () => computeMoneyInMetrics(scoped),
    [scoped],
  );
  const gScoped = inPeriod(gPeriod).filter((q) => !isCancelled(q));
  const gCount = gScoped.filter((q) => q.invoiceCode || q.paidAt).length;
  const gRev = gScoped.reduce((a, q) => a + q.totalAmount, 0);
  const [ga, gb] = range(gPeriod, customFrom, customTo);
  const span = gPeriod === "all" ? "All time" : format(ga, "MMM d, yyyy") + " - " + format(gb, "MMM d, yyyy");

  const financeQueryParams = useMemo(() => {
    const params = new URLSearchParams();
    if (period !== "all") {
      const [a, b] = range(period, customFrom, customTo);
      params.set("from", format(a, "yyyy-MM-dd"));
      params.set("to", format(b, "yyyy-MM-dd"));
    }
    if (supplier !== "all") params.set("supplier", supplier);
    return params.toString();
  }, [period, customFrom, customTo, supplier]);

  const exportCsv = () => {
    if (activeTab !== "money_in" && canViewFinance) {
      const tabKey = activeTab === "true_cost" ? "true-cost" : activeTab;
      window.location.href = apiUrl(`/api/finance/export?tab=${tabKey}&${financeQueryParams}`);
      return;
    }
    const rows = [
      ["quote", "invoice", "client", "rep", "stage", "subtotal", "discount", "total", "paid_at", "created_at"],
      ...scoped.map((q) => [q.quoteCode, q.invoiceCode ?? "", q.clientName, q.salesRepUserId, q.stageLabel, q.subtotal, q.discountTotal, q.totalAmount, q.paidAt ?? "", q.createdAt]),
    ];
    const blob = new Blob([rows.map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(",")).join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "tcf-invoices-" + period + ".csv";
    a.click();
  };

  if (isError) return <ErrorState onRetry={() => refetch()} msg={errMsg(error)} />;

  return (
    <div className="space-y-6">
      <section className="bg-card border border-border rounded-xl p-5 rise">
        <PageHeader icon={BarChart3} title="Payments & Finance" kicker="Receivables, payables, landed cost, COGS, and QuickBooks sync">
          <Select value={period} onValueChange={(v) => handlePeriodChange(v as Period)}>
            <SelectTrigger data-testid="select-period" className="w-[150px] rounded-lg"><SelectValue /></SelectTrigger>
            <SelectContent>
              {(Object.keys(PERIODS) as Period[]).map((p) => <SelectItem key={p} value={p}>{PERIODS[p]}</SelectItem>)}
            </SelectContent>
          </Select>
          {period === "custom" && (
            <div className="flex items-center gap-1.5">
              <Input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="w-[140px] h-9 text-xs" />
              <span className="text-xs text-muted-foreground">to</span>
              <Input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="w-[140px] h-9 text-xs" />
            </div>
          )}
          <Select value={supplier} onValueChange={setSupplier}>
            <SelectTrigger data-testid="select-supplier" className="w-[165px] rounded-lg">
              <SelectValue placeholder="All Suppliers" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Suppliers</SelectItem>
              {supplierList.map((s) => (
                <SelectItem key={s.supplierCode} value={s.supplierCode}>{s.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button data-testid="button-export" variant="outline" className="rounded-lg" onClick={exportCsv}>
            <Download className="w-4 h-4" />Export
          </Button>
        </PageHeader>

        <Tabs value={activeTab} onValueChange={(v) => handleTabChange(v as FinanceTab)} className="mt-4">
          <FinanceTabTriggers canViewFinance={canViewFinance} />

          <TabsContent value="money_in" className="space-y-6 mt-5">
            {isLoading ? <TableSkeleton rows={4} /> : (
              <>
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                  <Tile tone="mint" icon={FileText} label="Total Invoices" value={invoices.length} testId="kpi-total-invoices" />
                  <Tile tone="rose" icon={TrendingUp} label="Success Rate" value={success.toFixed(0) + "%"} />
                  <Tile tone="lavender" icon={CreditCard} label="Avg Payment" value={money(avgPay)} />
                  <Tile tone="white" icon={ClipboardList} label="Payment Counts">
                    <div className="flex gap-1.5 mt-2.5">
                      {[[paid.length, "bg-green-600 text-white"], [inflight.length, "bg-gray-200 text-gray-700"], [cancelled.length, "bg-red-500 text-white"]].map(([n, c], i) => (
                        <span key={i} className={"text-[11px] font-bold w-7 h-5 grid place-items-center rounded-full " + c}>{n}</span>
                      ))}
                    </div>
                  </Tile>
                  <Tile tone="amber" icon={Clock} label="Avg Invoice Age" value={age.toFixed(1) + " days"} />
                </div>
                <div className="border-t border-border mt-5 pt-4">
                  <div className="text-sm font-semibold mb-3 flex items-center gap-1.5">
                    <TrendingUp className="w-4 h-4" />MTD Totals <span className="text-xs font-normal text-muted-foreground">(All invoices in {PERIODS[period]})</span>
                  </div>
                  <TotalsRow label="all" tone={mtd} />
                </div>
                <div className="mt-5">
                  <div className="text-sm font-semibold mb-3 flex items-center gap-1.5">
                    <TrendingUp className="w-4 h-4" />MTD Actuals <span className="text-xs font-normal text-muted-foreground">(Collected from paid invoices in {PERIODS[period]})</span>
                  </div>
                  <TotalsRow label="paid" tone={act} />
                </div>
              </>
            )}

            <GoalPerformanceSection
              gPeriod={gPeriod}
              setGPeriod={setGPeriod}
              gScoped={gScoped}
              gCount={gCount}
              gRev={gRev}
              span={span}
              goals={goals}
              setGoals={setGoals}
              onOpenSet={() => { setDraft({ count: String(goals.count), revenue: String(goals.revenue) }); setSetOpen(true); }}
              onOpenAdd={() => setAddOpen(true)}
            />
          </TabsContent>

          <FinanceTabPanels
            canViewFinance={canViewFinance}
            financeQueryParams={financeQueryParams}
            canApproveOverride={canApproveOverride}
          />
        </Tabs>
      </section>

      <GoalDialogs
        setOpen={setOpen}
        setSetOpen={setSetOpen}
        draft={draft}
        setDraft={setDraft}
        addOpen={addOpen}
        setAddOpen={setAddOpen}
        ng={ng}
        setNg={setNg}
        goals={goals}
        setGoals={setGoals}
      />
    </div>
  );
}
