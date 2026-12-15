import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import {
  attachDraftExitCleanup,
  createDraftExitController,
  type DraftExitController,
} from "@/lib/quote-draft-exit";
import {
  Plus,
  Search,
  UserPlus,
  Check,
  Lock,
  Mail,
  X,
  ArrowRight,
  ArrowLeft,
  Undo2,
  Loader2,
  Sparkles,
  User,
} from "lucide-react";
import {
  useListQuotes,
  useListSlabs,
  getListSlabsQueryKey,
  type SalesQuote,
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

type BuilderLineItem = {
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

type BuilderDetail = {
  quote: {
    id: number;
    quoteCode: string;
    invoiceCode: string | null;
    clientName: string;
    clientEmail: string | null;
    clientPhone: string | null;
    clientId?: number | null;
    shipToContactId?: number | null;
    shipToName?: string | null;
    shipToCompany?: string | null;
    shipToEmail?: string | null;
    shipToPhone?: string | null;
    shipToAddress?: string | null;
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
  lineItems: BuilderLineItem[];
};

type QuoteListRow = SalesQuote;

function isQuoteClosed(q: QuoteListRow): boolean {
  return q.stage === 0 || q.stage >= 4 || Boolean(q.paidAt || q.cancelledAt);
}

function SalesQuoteRowsTable({
  rows,
  currentRepCode,
  onResumeDraft,
}: {
  rows: QuoteListRow[];
  currentRepCode: string;
  onResumeDraft: (id: number) => void;
}) {
  return (
    <div className="bg-card border border-card-border rounded-sm overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className={th}>Sales Quote ID</th><th className={th}>Sales Invoice ID</th><th className={th}>Contact</th>
            <th className={th}>Rep</th><th className={th}>Status &amp; Stage</th><th className={th + " text-right"}>Slabs</th>
            <th className={th + " text-right"}>Discount</th><th className={th + " text-right"}>Total</th>
            <th className={th}>Created</th><th className={th}>Action</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((q) => {
            const isClosed = isQuoteClosed(q);
            const closedReason = q.paidAt || q.stage >= 4 ? "Closed · Won" : q.cancelledAt || q.stage === 0 ? "Closed · Lost" : "Closed";
            return (
              <tr key={q.id} className={rowCls} data-testid={"row-quote-" + q.id}>
                <td className={td}>
                  <Link href={"/quotes/" + q.id} className="font-mono text-[12px] font-medium text-primary hover:underline">{q.quoteCode}</Link>
                </td>
                <td className={td + " font-mono text-[11px] text-muted-foreground"}>{q.invoiceCode ?? "—"}</td>
                <td className={td}>
                  <div>{q.clientName}</div>
                  {q.clientEmail && <div className="text-[11px] text-muted-foreground">{q.clientEmail}</div>}
                </td>
                <td className={td + " font-mono text-[11px]"}>{q.employeeInitials}</td>
                <td className={td}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      data-testid={`badge-quote-open-closed-${q.id}`}
                      className={
                        isClosed
                          ? "font-mono text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded-sm bg-rose-50 text-rose-700 border border-rose-200"
                          : "font-mono text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded-sm bg-emerald-50 text-emerald-800 border border-emerald-200"
                      }
                    >
                      {isClosed ? closedReason : "Open"}
                    </span>
                    <span className="text-xs px-1.5 py-0.5 rounded-sm bg-primary/10 text-primary">
                      <span className="font-mono mr-1">{q.stage}</span>{q.stageLabel}
                    </span>
                  </div>
                </td>
                <td className={td + " text-right font-mono"}>{q.slabCount}</td>
                <td className={td + " text-right font-mono text-muted-foreground"}>{q.discountTotal ? "-" + usd(q.discountTotal) : "—"}</td>
                <td className={td + " text-right font-mono font-semibold"}>{usd(q.totalAmount)}</td>
                <td className={td + " text-xs"}>{day(q.createdAt)}</td>
                <td className={td}>
                  {q.stage === -1 && q.salesRepUserId === currentRepCode ? (
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onResumeDraft(q.id)}>Resume Draft</Button>
                  ) : q.stage === -1 ? (
                    <span className="text-[11px] font-mono text-muted-foreground">Read-only</span>
                  ) : (
                    <Link href={"/quotes/" + q.id} className="text-xs font-medium text-primary hover:underline">View</Link>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function SalesQuotesTable({
  isError,
  error,
  isLoading,
  visibleQuotes,
  scope,
  currentRepCode,
  onRetry,
  onStartDraft,
  onResumeDraft,
}: {
  isError: boolean;
  error: unknown;
  isLoading: boolean;
  visibleQuotes: QuoteListRow[];
  scope: "mine" | "all";
  currentRepCode: string;
  onRetry: () => void;
  onStartDraft: () => void;
  onResumeDraft: (id: number) => void;
}) {
  if (isError) return <ErrorState onRetry={onRetry} msg={errMsg(error)} />;
  if (isLoading) return <TableSkeleton />;
  if (!visibleQuotes.length) {
    return (
      <Empty
        title={scope === "mine" ? "No quotes on your personal dashboard yet" : "No quotes in this stage"}
        hint="Click New Sales Quote to start a live draft, hold slabs in Den 2.0.2, and email the finalized quote via Gmail."
      >
        <Button className="rounded-sm" onClick={onStartDraft}>Start New Sales Quote</Button>
      </Empty>
    );
  }
  const openQuotes = visibleQuotes.filter((q) => !isQuoteClosed(q));
  const closedQuotes = visibleQuotes.filter((q) => isQuoteClosed(q));

  return (
    <div className="space-y-6">
      <section className="space-y-2.5" data-testid="section-builder-open-quotes">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">Open Sales Quotes</h2>
            <span className="font-mono text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
              {openQuotes.length}
            </span>
          </div>
          <span className="text-xs text-muted-foreground">Active drafts, sent quotes, and open orders</span>
        </div>
        {openQuotes.length === 0 ? (
          <div className="rounded-sm border border-dashed border-card-border bg-card/50 px-4 py-5 text-center text-xs text-muted-foreground">
            No open sales quotes.
          </div>
        ) : (
          <SalesQuoteRowsTable rows={openQuotes} currentRepCode={currentRepCode} onResumeDraft={onResumeDraft} />
        )}
      </section>

      <section className="space-y-2.5" data-testid="section-builder-closed-quotes">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">Closed Sales Quotes</h2>
            <span className="font-mono text-[11px] px-2 py-0.5 rounded-full bg-secondary text-muted-foreground border border-border">
              {closedQuotes.length}
            </span>
          </div>
          <span className="text-xs text-muted-foreground">Won, lost/cancelled, and closed quotes</span>
        </div>
        {closedQuotes.length === 0 ? (
          <div className="rounded-sm border border-dashed border-card-border bg-card/50 px-4 py-5 text-center text-xs text-muted-foreground">
            No closed sales quotes yet.
          </div>
        ) : (
          <SalesQuoteRowsTable rows={closedQuotes} currentRepCode={currentRepCode} onResumeDraft={onResumeDraft} />
        )}
      </section>
    </div>
  );
}

export default function SalesQuoteBuilder() {
  const { salesRepCode, salesRepUser } = useOperator();
  const { toast } = useToast();
  const inv = useInvalidateAll();

  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [stage, setStage] = useState<number | undefined>(undefined);
  const { data: allQuotes = [], isLoading, isError, error, refetch } = useListQuotes();

  const [builderOpen, setBuilderOpen] = useState(false);
  const [startingDraft, setStartingDraft] = useState(false);
  const [activeDraft, setActiveDraft] = useState<BuilderDetail | null>(null);

  const scopedQuotes = useMemo(
    () => (scope === "mine" ? allQuotes.filter((q) => q.salesRepUserId === salesRepCode) : allQuotes),
    [allQuotes, scope, salesRepCode],
  );

  const visibleQuotes = useMemo(
    () => (stage === undefined ? scopedQuotes : scopedQuotes.filter((q) => q.stage === stage)),
    [scopedQuotes, stage],
  );

  const stages = useMemo(() => {
    const m = new Map<number, string>();
    scopedQuotes.forEach((q) => m.set(q.stage, q.stageLabel));
    return Array.from(m.entries()).sort((a, b) => a[0] - b[0]);
  }, [scopedQuotes]);

  const myQuotes = useMemo(() => allQuotes.filter((q) => q.salesRepUserId === salesRepCode), [allQuotes, salesRepCode]);
  const myReservedSlabs = useMemo(() => myQuotes.reduce((sum, q) => sum + q.slabCount, 0), [myQuotes]);
  const myVolume = useMemo(() => myQuotes.reduce((sum, q) => sum + q.totalAmount, 0), [myQuotes]);
  const myOpenDrafts = useMemo(() => myQuotes.filter((q) => q.stage === -1), [myQuotes]);

  const startNewDraft = async () => {
    setStartingDraft(true);
    try {
      const res = await fetch(apiUrl("/api/quotes/draft"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ salesRepUserId: salesRepCode }),
      });
      const json = (await res.json()) as BuilderDetail & { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to start draft (HTTP ${res.status})`);
      inv();
      setActiveDraft(json);
      setBuilderOpen(true);
    } catch (e) {
      toast({ title: "Could not start draft quote", description: errMsg(e), variant: "destructive" });
    } finally {
      setStartingDraft(false);
    }
  };

  const resumeDraft = async (quoteId: number) => {
    try {
      const res = await fetch(apiUrl(`/api/quotes/${quoteId}`), { credentials: "include" });
      const json = (await res.json()) as BuilderDetail & { error?: string };
      if (!res.ok) throw new Error(json.error || `Could not load draft (HTTP ${res.status})`);
      setActiveDraft(json);
      setBuilderOpen(true);
    } catch (e) {
      toast({ title: "Could not open draft", description: errMsg(e), variant: "destructive" });
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        kicker={`Sales Rep Personal Dashboard · ${salesRepUser?.fullName ?? (salesRepCode ? salesRepCode : "Profile required")}`}
        title="Sales Quote Builder"
      >
        <Button
          data-testid="button-open-builder"
          className="rounded-sm bg-accent text-accent-foreground border-0"
          disabled={startingDraft || !salesRepCode}
          onClick={() => void startNewDraft()}
        >
          {startingDraft ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
          {startingDraft ? "Starting Draft…" : salesRepCode ? "New Sales Quote" : "Select Your Profile"}
        </Button>
      </PageHeader>

      {!salesRepCode && (
        <div
          data-testid="notice-sales-profile-required"
          className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        >
          Select your sales profile in the sidebar to see your individual quote totals and create quotes.
          Your profile choice is saved separately for each signed-in account.
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-card-border bg-card p-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
            My Stored Quotes
          </div>
          <div className="mt-1 font-mono text-2xl font-bold" data-testid="kpi-my-quotes">
            {myQuotes.length}
          </div>
        </div>
        <div className="rounded-lg border border-card-border bg-card p-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
            My Reserved Slabs
          </div>
          <div className="mt-1 font-mono text-2xl font-bold">{myReservedSlabs}</div>
        </div>
        <div className="rounded-lg border border-card-border bg-card p-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
            My Quoted Volume
          </div>
          <div className="mt-1 font-mono text-2xl font-bold">{usd(myVolume)}</div>
        </div>
        <div className="rounded-lg border border-card-border bg-card p-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
            Open Drafts (2.0.2 Hold)
          </div>
          <div className="mt-1 flex items-center justify-between">
            <span className="font-mono text-2xl font-bold">{myOpenDrafts.length}</span>
            {myOpenDrafts[0] && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={() => void resumeDraft(myOpenDrafts[0]!.id)}
              >
                Resume
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-md border border-border bg-card p-0.5">
          <button
            type="button"
            data-testid="tab-my-dashboard"
            onClick={() => {
              setScope("mine");
              setStage(undefined);
            }}
            className={cn(
              "px-3 py-1.5 text-xs font-medium rounded-sm transition-colors",
              scope === "mine" ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
            )}
          >
            My Personal Dashboard ({myQuotes.length})
          </button>
          <button
            type="button"
            data-testid="tab-all-quotes"
            onClick={() => {
              setScope("all");
              setStage(undefined);
            }}
            className={cn(
              "px-3 py-1.5 text-xs font-medium rounded-sm transition-colors",
              scope === "all" ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
            )}
          >
            All Team Quotes ({allQuotes.length})
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            data-testid="filter-stage-all"
            onClick={() => setStage(undefined)}
            className={cn(
              "px-3 py-1.5 text-xs rounded-sm border",
              stage === undefined
                ? "bg-foreground text-background border-foreground"
                : "bg-card border-foreground/20 hover:border-foreground/50",
            )}
          >
            All <span className="font-mono opacity-60">{scopedQuotes.length}</span>
          </button>
          {stages.map(([n, l]) => (
            <button
              key={n}
              data-testid={"filter-stage-" + n}
              onClick={() => setStage(n)}
              className={cn(
                "px-3 py-1.5 text-xs rounded-sm border",
                stage === n
                  ? "bg-foreground text-background border-foreground"
                  : "bg-card border-foreground/20 hover:border-foreground/50",
              )}
            >
              <span className="font-mono mr-1 opacity-60">{n}</span>
              {l}
            </button>
          ))}
        </div>
      </div>

      <SalesQuotesTable
        isError={isError}
        error={error}
        isLoading={isLoading}
        visibleQuotes={visibleQuotes}
        scope={scope}
        currentRepCode={salesRepCode}
        onRetry={() => refetch()}
        onStartDraft={() => void startNewDraft()}
        onResumeDraft={(id) => void resumeDraft(id)}
      />

      {activeDraft && (
        <LiveQuoteBuilderSheet
          open={builderOpen}
          draft={activeDraft}
          onDraftChange={setActiveDraft}
          onClose={() => {
            setBuilderOpen(false);
            setActiveDraft(null);
            inv();
          }}
        />
      )}
    </div>
  );
}

type ShipToContactRecord = {
  id: number;
  clientId: number | null;
  name: string;
  company: string;
  email: string;
  phone: string;
  address: string | null;
};

function BuilderStep2ShipTo({
  draft,
  hasShipTo,
  shipToSearch,
  setShipToSearch,
  showCreateShipTo,
  setShowCreateShipTo,
  newShipTo,
  setNewShipTo,
  busy,
  filteredShipTo,
  onSelectShipTo,
  onCreateShipTo,
  onNextStep,
}: {
  draft: BuilderDetail;
  hasShipTo: boolean;
  shipToSearch: string;
  setShipToSearch: (v: string) => void;
  showCreateShipTo: boolean;
  setShowCreateShipTo: React.Dispatch<React.SetStateAction<boolean>>;
  newShipTo: { name: string; company: string; email: string; phone: string; address: string };
  setNewShipTo: (v: { name: string; company: string; email: string; phone: string; address: string }) => void;
  busy: string | null;
  filteredShipTo: ShipToContactRecord[];
  onSelectShipTo: (id: number) => void;
  onCreateShipTo: () => void;
  onNextStep: () => void;
}) {
  const canSaveNew = Boolean(
    newShipTo.name.trim() && newShipTo.company.trim() && newShipTo.email.trim() && newShipTo.phone.trim(),
  );
  return (
    <div className="space-y-4">
      {hasShipTo && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 flex items-center justify-between gap-2 text-xs">
          <div>
            <div className="font-semibold text-emerald-950 flex items-center gap-1.5">
              <User className="h-3.5 w-3.5" />Ship To: {draft.quote.shipToName} · {draft.quote.shipToCompany}
            </div>
            <div className="text-emerald-800 mt-0.5">
              {draft.quote.shipToEmail} · {draft.quote.shipToPhone}
              {draft.quote.shipToAddress ? ` · ${draft.quote.shipToAddress}` : ""}
            </div>
          </div>
          <Button size="sm" onClick={onNextStep}>Next: Select Slabs<ArrowRight className="w-3.5 h-3.5" /></Button>
        </div>
      )}

      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <Input data-testid="input-search-ship-to" value={shipToSearch} onChange={(e) => setShipToSearch(e.target.value)} placeholder="Search Ship To contacts by name, company, email, or phone…" className="pl-9 rounded-sm" />
        </div>
        <Button data-testid="button-toggle-create-ship-to" variant="outline" size="sm" onClick={() => setShowCreateShipTo((v) => !v)}>
          <UserPlus className="w-4 h-4" />New Ship To
        </Button>
      </div>

      {showCreateShipTo && (
        <div className="rounded-lg border border-border bg-secondary/40 p-4 space-y-3">
          <div className="text-xs font-semibold">Create &amp; Select Ship To Contact</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-[10px] font-mono uppercase">Name *</Label>
              <Input data-testid="input-ship-to-name" value={newShipTo.name} onChange={(e) => setNewShipTo({ ...newShipTo, name: e.target.value })} placeholder="e.g. Jordan Reyes" className="rounded-sm bg-white" />
            </div>
            <div>
              <Label className="text-[10px] font-mono uppercase">Company *</Label>
              <Input data-testid="input-ship-to-company" value={newShipTo.company} onChange={(e) => setNewShipTo({ ...newShipTo, company: e.target.value })} placeholder="e.g. Lone Star Fabrication" className="rounded-sm bg-white" />
            </div>
            <div>
              <Label className="text-[10px] font-mono uppercase">Email *</Label>
              <Input data-testid="input-ship-to-email" type="email" value={newShipTo.email} onChange={(e) => setNewShipTo({ ...newShipTo, email: e.target.value })} placeholder="receiving@company.com" className="rounded-sm bg-white" />
            </div>
            <div>
              <Label className="text-[10px] font-mono uppercase">Phone *</Label>
              <Input data-testid="input-ship-to-phone" value={newShipTo.phone} onChange={(e) => setNewShipTo({ ...newShipTo, phone: e.target.value })} placeholder="(214) 555-0148" className="rounded-sm bg-white" />
            </div>
            <div className="sm:col-span-2">
              <Label className="text-[10px] font-mono uppercase">Address (optional)</Label>
              <Input data-testid="input-ship-to-address" value={newShipTo.address} onChange={(e) => setNewShipTo({ ...newShipTo, address: e.target.value })} placeholder="Street, City, State, ZIP" className="rounded-sm bg-white" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setShowCreateShipTo(false)}>Cancel</Button>
            <Button data-testid="button-save-ship-to" size="sm" disabled={!canSaveNew || busy === "ship-to"} onClick={onCreateShipTo}>Save &amp; Select Ship To</Button>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Saved Ship To Contacts ({filteredShipTo.length})</div>
        {filteredShipTo.length === 0 ? (
          <Empty title="No Ship To contacts yet" hint="Click New Ship To above to add a Ship To contact (name, company, email, phone required; address optional)." />
        ) : (
          <div className="grid sm:grid-cols-2 gap-2">
            {filteredShipTo.map((st) => {
              const selected = draft.quote.shipToContactId === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  data-testid={`select-ship-to-${st.id}`}
                  disabled={busy === "ship-to"}
                  onClick={() => onSelectShipTo(st.id)}
                  className={cn("text-left rounded-lg border p-3 transition-colors", selected ? "border-primary bg-primary/[0.06] ring-1 ring-primary" : "border-card-border bg-card hover:border-foreground/40")}
                >
                  <div className="font-medium text-sm">{st.name}</div>
                  <div className="text-xs font-medium text-foreground/80 truncate">{st.company}</div>
                  <div className="text-xs text-muted-foreground truncate mt-0.5">{st.email}</div>
                  <div className="text-[11px] font-mono text-muted-foreground mt-0.5">{st.phone}</div>
                  {st.address && <div className="text-[11px] text-muted-foreground truncate mt-0.5">{st.address}</div>}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function BuilderStep1Contact({
  draft,
  hasContact,
  contactSearch,
  setContactSearch,
  showCreateContact,
  setShowCreateContact,
  newContact,
  setNewContact,
  busy,
  filteredClients,
  onBindContact,
  onNextStep,
}: {
  draft: BuilderDetail;
  hasContact: boolean;
  contactSearch: string;
  setContactSearch: (v: string) => void;
  showCreateContact: boolean;
  setShowCreateContact: React.Dispatch<React.SetStateAction<boolean>>;
  newContact: { name: string; email: string; phone: string };
  setNewContact: (v: { name: string; email: string; phone: string }) => void;
  busy: string | null;
  filteredClients: ClientRecord[];
  onBindContact: (c: { name: string; email?: string | null; phone?: string | null }) => void;
  onNextStep: () => void;
}) {
  return (
    <div className="space-y-4">
      {hasContact && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 flex items-center justify-between gap-2 text-xs">
          <div>
            <div className="font-semibold text-emerald-950 flex items-center gap-1.5">
              <User className="h-3.5 w-3.5" />Selected Client: {draft.quote.clientName}
            </div>
            <div className="text-emerald-800 mt-0.5">{draft.quote.clientEmail ?? "No email"} · {draft.quote.clientPhone ?? "No phone"}</div>
          </div>
          <Button size="sm" onClick={onNextStep}>Next: Ship To<ArrowRight className="w-3.5 h-3.5" /></Button>
        </div>
      )}

      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <Input data-testid="input-search-contacts" value={contactSearch} onChange={(e) => setContactSearch(e.target.value)} placeholder="Search clients by name, email, or phone…" className="pl-9 rounded-sm" />
        </div>
        <Button data-testid="button-toggle-create-contact" variant="outline" size="sm" onClick={() => setShowCreateContact((v) => !v)}>
          <UserPlus className="w-4 h-4" />New Client
        </Button>
      </div>

      {showCreateContact && (
        <div className="rounded-lg border border-border bg-secondary/40 p-4 space-y-3">
          <div className="text-xs font-semibold">Create &amp; Select New Client</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <Label className="text-[10px] font-mono uppercase">Client Name *</Label>
              <Input data-testid="input-client-name" value={newContact.name} onChange={(e) => setNewContact({ ...newContact, name: e.target.value })} placeholder="e.g. Highland Park Custom Homes" className="rounded-sm bg-white" />
            </div>
            <div>
              <Label className="text-[10px] font-mono uppercase">Email (for Gmail quote)</Label>
              <Input data-testid="input-client-email" type="email" value={newContact.email} onChange={(e) => setNewContact({ ...newContact, email: e.target.value })} placeholder="client@example.com" className="rounded-sm bg-white" />
            </div>
            <div>
              <Label className="text-[10px] font-mono uppercase">Phone</Label>
              <Input data-testid="input-client-phone" value={newContact.phone} onChange={(e) => setNewContact({ ...newContact, phone: e.target.value })} placeholder="(214) 555-0192" className="rounded-sm bg-white" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setShowCreateContact(false)}>Cancel</Button>
            <Button data-testid="button-save-contact" size="sm" disabled={!newContact.name.trim() || busy === "contact"} onClick={() => onBindContact(newContact)}>Save &amp; Select Client</Button>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Existing Clients ({filteredClients.length})</div>
        {filteredClients.length === 0 ? (
          <Empty title="No matching clients" hint="Click New Client above to create and attach a client." />
        ) : (
          <div className="grid sm:grid-cols-2 gap-2">
            {filteredClients.map((c) => {
              const selected = draft.quote.clientName === c.name;
              return (
                <button
                  key={c.id}
                  type="button"
                  data-testid={`select-contact-${c.id}`}
                  disabled={busy === "contact"}
                  onClick={() => onBindContact(c)}
                  className={cn("text-left rounded-lg border p-3 transition-colors", selected ? "border-primary bg-primary/[0.06] ring-1 ring-primary" : "border-card-border bg-card hover:border-foreground/40")}
                >
                  <div className="font-medium text-sm">{c.name}</div>
                  <div className="text-xs text-muted-foreground truncate mt-0.5">{c.email ?? "No email"}</div>
                  {c.phone && <div className="text-[11px] font-mono text-muted-foreground mt-0.5">{c.phone}</div>}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function BuilderStep2Slabs({
  draft,
  attachedItems,
  slabSearch,
  setSlabSearch,
  loadingSlabs,
  filteredSlabs,
  busy,
  onReleaseSlab,
  onAttachSlab,
}: {
  draft: BuilderDetail;
  attachedItems: BuilderLineItem[];
  slabSearch: string;
  setSlabSearch: (v: string) => void;
  loadingSlabs: boolean;
  filteredSlabs: Slab[];
  busy: string | null;
  onReleaseSlab: (slabId: number) => void;
  onAttachSlab: (slabId: number) => void;
}) {
  const { data: finPerms } = useFinancePermissions();
  const attachedSlabIds = attachedItems.map((i) => i.slabId).filter((id): id is number => id != null);
  const { data: slabCosts } = useSlabLandedCosts(attachedSlabIds, Boolean(finPerms?.canViewFinance));
  return (
    <div className="space-y-4">
      {attachedItems.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50/70 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-amber-950 flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5" />Temporarily Held in Den 2.0.2 ({attachedItems.length} slab{attachedItems.length === 1 ? "" : "s"})
            </div>
            <span className="font-mono text-xs font-semibold text-amber-950">{usd(draft.quote.subtotal)}</span>
          </div>
          <div className="space-y-1.5">
            {attachedItems.map((item) => (
              <div key={item.id} className="rounded-md bg-white border border-amber-200 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-mono font-medium truncate">{item.qbrSlabId}</div>
                  <div className="text-[11px] text-muted-foreground truncate flex items-center gap-2 flex-wrap">
                    <span>{item.originalDenCode ? `Reserved at Bay ${item.originalDenCode}` : "Reserved on draft"} · {usd(item.amount)}</span>
                    {finPerms?.canViewFinance && item.slabId != null && (
                      <SlabMarginBadge
                        landedCostCents={slabCosts?.items?.[item.slabId]?.landedCostCents}
                        salePriceDollars={item.amount}
                      />
                    )}
                  </div>
                </div>
                {item.slabId != null && (
                  <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive hover:bg-destructive/10 shrink-0" disabled={busy !== null} onClick={() => onReleaseSlab(item.slabId!)}>
                    <Undo2 className="h-3.5 w-3.5" />Release hold
                  </Button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="relative">
        <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
        <Input data-testid="input-search-slabs" value={slabSearch} onChange={(e) => setSlabSearch(e.target.value)} placeholder="Search stone class, species, finish, thickness (3 cm), origin (Brazil), slab ID, or Den…" className="pl-9 rounded-sm" />
      </div>

      <div>
        <div className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground mb-2">
          Available Showroom Inventory (2.1.0 – 2.10.9) · {filteredSlabs.length} available
        </div>
        {loadingSlabs ? (
          <TableSkeleton rows={4} />
        ) : filteredSlabs.length === 0 ? (
          <Empty title="No available showroom slabs match" hint="Slabs must be unpacked and placed in Showroom Dens 2.(1-10).(0-9) to be quoted." />
        ) : (
          <div className="grid sm:grid-cols-2 gap-2">
            {filteredSlabs.map((s) => {
              const origin = (s as typeof s & { countryOfOrigin?: string | null }).countryOfOrigin;
              return (
                <div key={s.id} data-testid={"pick-slab-" + s.id} className="p-3 border border-card-border rounded-lg bg-card flex flex-col justify-between gap-2.5">
                  <div>
                    <div className="flex items-start justify-between gap-2"><Qbr value={s.qbrSlabId} /><Den code={s.denCode} /></div>
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground mt-1">
                      {s.stoneClassName} · {s.finishName}{s.slabCm != null ? ` · ${s.slabCm} cm` : ""}
                    </div>
                    <div className="text-xs font-semibold">{s.speciesName}</div>
                    <div className="text-[11px] font-mono text-muted-foreground mt-0.5">
                      {s.sqFt.toFixed(1)} ft² · {usd(s.salesQuotePrice)}
                    </div>
                    {origin && (
                      <div className="text-[10px] text-amber-800 dark:text-amber-300 mt-0.5">
                        Origin: {origin}
                      </div>
                    )}
                  </div>
                  <Button size="sm" variant="outline" className="w-full h-8 text-xs" disabled={busy !== null} onClick={() => onAttachSlab(s.id)}>
                    {busy === `attach-${s.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Lock className="h-3.5 w-3.5" />}
                    Attach &amp; Hold in 2.0.2
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function BuilderStep3Confirm({
  draft,
  quoteDenLoc,
  attachedItems,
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
  onEditRates,
}: {
  draft: BuilderDetail;
  quoteDenLoc: number;
  attachedItems: BuilderLineItem[];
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
  onEditRates: () => void;
}) {
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-border bg-card p-4 space-y-2 text-xs">
        <div className="flex items-center justify-between"><span className="text-muted-foreground">Sales Quote ID</span><span className="font-mono font-bold text-sm">{draft.quote.quoteCode}</span></div>
        <div className="flex items-center justify-between"><span className="text-muted-foreground">Destination Quote Den</span><span className="font-mono font-semibold text-primary">2.{quoteDenLoc}.{draft.quote.quoteCode}</span></div>
        <div className="flex items-center justify-between"><span className="text-muted-foreground">Client</span><span className="font-medium">{draft.quote.clientName}</span></div>
        {draft.quote.shipToName && (
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Ship To</span>
            <span className="font-medium text-right">
              {draft.quote.shipToName} ({draft.quote.shipToCompany})
              {draft.quote.shipToAddress ? ` · ${draft.quote.shipToAddress}` : ""}
            </span>
          </div>
        )}
        <div className="flex items-center justify-between"><span className="text-muted-foreground">Email (via Gmail)</span><span className="font-mono">{draft.quote.clientEmail ?? "No email on client (quote will save without emailing)"}</span></div>
      </div>

      <div className="rounded-lg border border-border overflow-hidden">
        <div className="bg-secondary/60 px-3 py-2 text-[11px] font-mono uppercase tracking-wider text-muted-foreground">Bundled Slabs ({attachedItems.length})</div>
        <div className="divide-y divide-border/60 text-xs">
          {attachedItems.map((item) => (
            <div key={item.id} className="px-3 py-2 flex items-center justify-between gap-2">
              <div><div className="font-mono font-medium">{item.qbrSlabId}</div><div className="text-muted-foreground text-[11px]">{item.description}</div></div>
              <span className="font-mono font-semibold">{usd(item.amount)}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-lg border border-border bg-secondary/30 p-4">
        <div>
          <Label className="text-[10px] font-mono uppercase">Discount Note (optional)</Label>
          <Input data-testid="input-discount-desc" value={discountDesc} onChange={(e) => setDiscountDesc(e.target.value)} placeholder="e.g. Trade Partner Courtesy Discount" className="rounded-sm bg-white" />
        </div>
        <div>
          <div className="flex items-center justify-between mb-1">
            <Label className="text-[10px] font-mono uppercase">Discount ({discountMode === "percent" ? "%" : "$"})</Label>
            <div className="inline-flex rounded border border-border bg-white p-0.5 text-[10px] font-mono">
              <button type="button" data-testid="button-discount-mode-amount" onClick={() => setDiscountMode("amount")} className={cn("px-2 py-0.5 rounded-sm transition-colors", discountMode === "amount" ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>$</button>
              <button type="button" data-testid="button-discount-mode-percent" onClick={() => setDiscountMode("percent")} className={cn("px-2 py-0.5 rounded-sm transition-colors", discountMode === "percent" ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>%</button>
            </div>
          </div>
          <Input data-testid="input-discount" type="number" min={0} max={discountMode === "percent" ? 100 : undefined} step={discountMode === "percent" ? "0.5" : "1"} value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} placeholder={discountMode === "percent" ? "0%" : "0"} className="rounded-sm font-mono bg-white" />
        </div>
        <div>
          <Label className="text-[10px] font-mono uppercase">Deposit (%)</Label>
          <Input data-testid="input-deposit-percent" type="number" min={0} max={100} step="1" value={depositPercent} onChange={(e) => setDepositPercent(e.target.value)} placeholder="50" className="rounded-sm font-mono bg-white mt-1" />
        </div>
      </div>

      <div className="rounded-lg border border-border bg-card p-4 space-y-1.5 text-sm">
        <div className="flex justify-between text-xs text-muted-foreground"><span>Subtotal</span><span className="font-mono">{usd(draft.quote.subtotal)}</span></div>
        {discountNum > 0 && (
          <div className="flex justify-between text-xs text-destructive">
            <span>Discount{discountPercent != null ? ` (${discountPercent}%)` : ""}</span>
            <span className="font-mono">-{usd(discountNum)}</span>
          </div>
        )}
        <div className="flex justify-between text-xs text-muted-foreground"><span>Sales Tax ({salesTaxRate}%)</span><span className="font-mono">{usd(salesTaxAmount)}</span></div>
        <div className="flex justify-between text-xs text-muted-foreground"><span>Payment Processing Fee ({processingFeeRate}%)</span><span className="font-mono">{usd(processingFeeAmount)}</span></div>
        <div className="flex justify-between font-semibold text-base pt-1.5 border-t border-border"><span>Final Quote Total (Card / Processor)</span><span className="font-mono">{usd(finalTotal)}</span></div>
        <div data-testid="text-cash-price-total" className="flex items-center justify-between rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-950 mt-1">
          <div>
            <div className="font-semibold">Cash Price (No Processing Fee)</div>
            {processingFeeAmount > 0 && <div className="text-[11px] text-emerald-800">Save {usd(processingFeeAmount)} paying Cash</div>}
          </div>
          <span className="font-mono text-sm font-bold">{usd(cashTotal)}</span>
        </div>
        <div data-testid="text-quote-deposit-due" className="flex items-center justify-between rounded-md border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-blue-950 mt-1">
          <div>
            <div className="font-semibold">Deposit Due ({depositPct}%)</div>
            <div className="text-[11px] text-blue-800">Cash deposit {usd(cashDepositAmount)} · Remaining balance {usd(balanceDue)}</div>
          </div>
          <span className="font-mono text-sm font-bold">{usd(depositAmount)}</span>
        </div>
        <div className="pt-1 text-right">
          <button type="button" onClick={onEditRates} className="text-[11px] text-primary hover:underline">Edit tax &amp; processing fee rates in /settings</button>
        </div>
      </div>
    </div>
  );
}

function BuilderSheetFooter({
  step,
  setStep,
  hasContact,
  hasShipTo,
  attachedCount,
  busy,
  onFinalize,
}: {
  step: 1 | 2 | 3 | 4;
  setStep: React.Dispatch<React.SetStateAction<1 | 2 | 3 | 4>>;
  hasContact: boolean;
  hasShipTo: boolean;
  attachedCount: number;
  busy: string | null;
  onFinalize: () => void;
}) {
  const nextLabel = step === 1 ? "Next: Ship To" : step === 2 ? "Next: Search Inventory" : "Next: Confirm Quote";
  const nextDisabled = (step === 1 && !hasContact) || (step === 2 && !hasShipTo) || (step === 3 && attachedCount === 0);
  const prevStep = (s: 1 | 2 | 3 | 4): 1 | 2 | 3 | 4 => (s === 4 ? 3 : s === 3 ? 2 : 1);
  const nextStep = (s: 1 | 2 | 3 | 4): 1 | 2 | 3 | 4 => (s === 1 ? 2 : s === 2 ? 3 : 4);
  return (
    <div className="border-t border-border p-4 flex items-center justify-between gap-3 bg-card">
      <div>
        {step > 1 ? (
          <Button variant="outline" size="sm" onClick={() => setStep(prevStep)}>
            <ArrowLeft className="w-3.5 h-3.5" />Back
          </Button>
        ) : (
          <div className="font-mono text-[11px] text-muted-foreground">{attachedCount} slab(s) held in 2.0.2</div>
        )}
      </div>

      <div className="flex items-center gap-2">
        {step < 4 ? (
          <Button
            data-testid="button-builder-next"
            size="sm"
            disabled={nextDisabled}
            onClick={() => setStep(nextStep)}
          >
            {nextLabel}
            <ArrowRight className="w-3.5 h-3.5" />
          </Button>
        ) : (
          <Button data-testid="button-finalize-quote" disabled={!hasContact || attachedCount === 0 || busy !== null} onClick={onFinalize}>
            {busy === "finalize" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
            {busy === "finalize" ? "Finalizing & Emailing…" : "Confirm & Email via Gmail"}
          </Button>
        )}
      </div>
    </div>
  );
}

function computeDraftQuotePricing(input: {
  subtotal: number;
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
      ? round2(input.subtotal * (discountPercent! / 100))
      : round2(Math.min(input.subtotal, rawDisc));
  const taxableSubtotal = round2(Math.max(0, input.subtotal - discountNum));
  const salesTaxAmount = round2(taxableSubtotal * (input.salesTaxRate / 100));
  const cashTotal = round2(taxableSubtotal + salesTaxAmount);
  const processingFeeAmount = round2(cashTotal * (input.processingFeeRate / 100));
  const finalTotal = round2(cashTotal + processingFeeAmount);
  const parsedDeposit = input.depositPercent.trim() === "" ? 50 : Number(input.depositPercent);
  const depositPct = Number.isFinite(parsedDeposit) ? Math.min(100, Math.max(0, parsedDeposit)) : 50;
  const depositAmount = round2(finalTotal * (depositPct / 100));
  const cashDepositAmount = round2(cashTotal * (depositPct / 100));
  const balanceDue = round2(Math.max(0, finalTotal - depositAmount));
  return { rawDisc, discountPercent, discountNum, salesTaxAmount, cashTotal, processingFeeAmount, finalTotal, depositPct, depositAmount, cashDepositAmount, balanceDue };
}

function BuilderSheetHeader({
  quoteCode,
  quoteDenLoc,
  step,
  setStep,
  hasContact,
  hasShipTo,
  attachedCount,
  busy,
  onCancelDraft,
}: {
  quoteCode: string;
  quoteDenLoc: number;
  step: 1 | 2 | 3 | 4;
  setStep: (s: 1 | 2 | 3 | 4) => void;
  hasContact: boolean;
  hasShipTo: boolean;
  attachedCount: number;
  busy: string | null;
  onCancelDraft: () => void;
}) {
  return (
    <SheetHeader className="p-5 border-b border-border space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div>
          <SheetTitle className="font-mono text-lg flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            {quoteCode}
          </SheetTitle>
          <p className="text-xs text-muted-foreground mt-0.5">
            Live Draft · Attached slabs held in <span className="font-mono font-semibold">2.0.2</span> until finalized to{" "}
            <span className="font-mono font-semibold">2.{quoteDenLoc}.{quoteCode}</span>
          </p>
          <p className="text-[11px] text-muted-foreground mt-1">
            Leaving the builder automatically cancels this unfinished draft and releases held slabs.
          </p>
        </div>
        <Button data-testid="button-cancel-draft" size="sm" variant="outline" className="text-destructive border-destructive/30 hover:bg-destructive/10 shrink-0" disabled={busy !== null} onClick={onCancelDraft}>
          <X className="w-3.5 h-3.5" />Cancel &amp; Release
        </Button>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1">
        {[
          { id: 1 as const, label: "1. Client", done: hasContact },
          { id: 2 as const, label: "2. Ship To", done: hasShipTo },
          { id: 3 as const, label: `3. Slabs (${attachedCount})`, done: attachedCount > 0 },
          { id: 4 as const, label: "4. Confirm & Email", done: false },
        ].map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setStep(s.id)}
            className={cn(
              "px-2.5 py-1.5 rounded-md text-xs font-medium border text-left flex items-center justify-between transition-colors",
              step === s.id ? "bg-foreground text-background border-foreground" : "bg-card text-muted-foreground border-border hover:text-foreground",
            )}
          >
            <span className="truncate">{s.label}</span>
            {s.done && <Check className="h-3.5 w-3.5 text-emerald-500 shrink-0" />}
          </button>
        ))}
      </div>
    </SheetHeader>
  );
}

function getInitialBuilderStep(clientName: string | null | undefined, shipToName: string | null | undefined): 1 | 2 | 3 | 4 {
  if (!clientName || clientName === "Pending Contact") return 1;
  return shipToName ? 3 : 2;
}

function filterShipToContacts(list: ShipToContactRecord[] | undefined, search: string): ShipToContactRecord[] {
  const items = list ?? [];
  const q = search.trim().toLowerCase();
  if (!q) return items;
  return items.filter((s) => `${s.name} ${s.company} ${s.email} ${s.phone} ${s.address ?? ""}`.toLowerCase().includes(q));
}

async function patchQuoteShipToRequest(
  quoteId: number,
  payload: { shipToContactId?: number; name?: string; company?: string; email?: string; phone?: string; address?: string },
): Promise<BuilderDetail> {
  const res = await fetch(apiUrl(`/api/quotes/${quoteId}/ship-to`), {
    method: "PATCH",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const json = (await res.json()) as BuilderDetail & { error?: string };
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

function resolveBuilderRates(appSettings: { salesTaxRatePercent: number; paymentProcessingFeePercent: number } | undefined) {
  return {
    salesTaxRate: appSettings?.salesTaxRatePercent ?? 8.25,
    processingFeeRate: appSettings?.paymentProcessingFeePercent ?? 3.0,
  };
}

function buildShipToQueryUrl(clientId: number | null | undefined): string {
  return apiUrl(clientId ? `/api/ship-to-contacts?clientId=${clientId}` : "/api/ship-to-contacts");
}

function getInitialDepositPercent(val: number | undefined): string {
  return String(val ?? 50);
}

function LiveQuoteBuilderSheet({
  open,
  draft,
  onDraftChange,
  onClose,
}: {
  open: boolean;
  draft: BuilderDetail;
  onDraftChange: (d: BuilderDetail) => void;
  onClose: () => void;
}) {
  const { code } = useOperator();
  const { toast } = useToast();
  const inv = useInvalidateAll();
  const [, nav] = useLocation();
  const performedByRef = useRef(code);
  performedByRef.current = code;
  const makeExitController = (quoteId: number): DraftExitController =>
    createDraftExitController({
      quoteId,
      buildUrl: apiUrl,
      getPerformedBy: () => performedByRef.current,
      fetchImpl: (url, init) => fetch(url, init),
    });
  const exitCleanupRef = useRef<DraftExitController>(makeExitController(draft.quote.id));
  const cancelInFlightRef = useRef(false);
  if (exitCleanupRef.current.quoteId !== draft.quote.id) {
    exitCleanupRef.current = makeExitController(draft.quote.id);
  }

  useEffect(() => attachDraftExitCleanup(window, exitCleanupRef.current), [draft.quote.id]);

  const [step, setStep] = useState<1 | 2 | 3 | 4>(() =>
    getInitialBuilderStep(draft.quote.clientName, draft.quote.shipToName),
  );
  const [contactSearch, setContactSearch] = useState("");
  const [showCreateContact, setShowCreateContact] = useState(false);
  const [newContact, setNewContact] = useState({ name: "", email: "", phone: "" });
  const [shipToSearch, setShipToSearch] = useState("");
  const [showCreateShipTo, setShowCreateShipTo] = useState(false);
  const [newShipTo, setNewShipTo] = useState({ name: "", company: "", email: "", phone: "", address: "" });
  const [slabSearch, setSlabSearch] = useState("");
  const [discountDesc, setDiscountDesc] = useState("");
  const [discountMode, setDiscountMode] = useState<"amount" | "percent">("amount");
  const [discountValue, setDiscountValue] = useState("");
  const [depositPercent, setDepositPercent] = useState(() => getInitialDepositPercent(draft.quote.depositPercent));
  const [busy, setBusy] = useState<string | null>(null);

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
  const quoteDenLoc = (facilitiesPayload?.facilities.find((f) => f.whId === 2)?.zoneCount ?? 10) + 1;

  const { data: clientsPayload, refetch: refetchClients } = useQuery<{ clients: ClientRecord[] }>({
    queryKey: ["builder-clients"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/clients"), { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load clients");
      return (await res.json()) as { clients: ClientRecord[] };
    },
    enabled: open,
  });

  const { data: shipToPayload, refetch: refetchShipTo } = useQuery<{ shipToContacts: ShipToContactRecord[] }>({
    queryKey: ["builder-ship-to", draft.quote.clientId],
    queryFn: async () => {
      const res = await fetch(buildShipToQueryUrl(draft.quote.clientId), { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load Ship To contacts");
      return (await res.json()) as { shipToContacts: ShipToContactRecord[] };
    },
    enabled: open,
  });

  const slabParams = { availableForQuote: true };
  const {
    data: availableSlabs = [],
    isLoading: loadingSlabs,
    refetch: refetchSlabs,
  } = useListSlabs(slabParams, {
    query: { enabled: open, queryKey: getListSlabsQueryKey(slabParams) },
  });

  const clients = clientsPayload?.clients ?? [];
  const filteredClients = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter((c) =>
      [c.name, c.email ?? "", c.phone ?? ""].join(" ").toLowerCase().includes(q),
    );
  }, [clients, contactSearch]);

  const filteredSlabs = useMemo(() => {
    const q = slabSearch.trim().toLowerCase();
    if (!q) return availableSlabs;
    return availableSlabs.filter((s) => {
      const origin = (s as typeof s & { countryOfOrigin?: string | null }).countryOfOrigin ?? "";
      const thickness = s.slabCm != null ? `${s.slabCm} cm ${s.slabCm}cm` : "";
      return [
        s.speciesName,
        s.stoneClassName,
        s.finishName,
        thickness,
        origin,
        s.qbrSlabId,
        s.denCode,
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [availableSlabs, slabSearch]);

  const attachedItems = draft.lineItems.filter((i) => i.lineType === "inventory");
  const hasContact = Boolean(draft.quote.clientName && draft.quote.clientName !== "Pending Contact");
  const hasShipTo = Boolean(draft.quote.shipToName);
  const filteredShipTo = useMemo(
    () => filterShipToContacts(shipToPayload?.shipToContacts, shipToSearch),
    [shipToPayload, shipToSearch],
  );
  const { salesTaxRate, processingFeeRate } = resolveBuilderRates(appSettings);

  const bindShipTo = async (payload: { shipToContactId?: number; name?: string; company?: string; email?: string; phone?: string; address?: string }) => {
    setBusy("ship-to");
    try {
      const json = await patchQuoteShipToRequest(draft.quote.id, payload);
      onDraftChange(json);
      setShowCreateShipTo(false);
      setNewShipTo({ name: "", company: "", email: "", phone: "", address: "" });
      void refetchShipTo();
      toast({ title: "Ship To saved", description: `${json.quote.shipToName} (${json.quote.shipToCompany}) attached.` });
      setStep(3);
    } catch (e) {
      toast({ title: "Could not save Ship To", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };
  const { rawDisc, discountPercent, discountNum, salesTaxAmount, cashTotal, processingFeeAmount, finalTotal, depositPct, depositAmount, cashDepositAmount, balanceDue } =
    computeDraftQuotePricing({
      subtotal: draft.quote.subtotal,
      discountMode,
      discountValue,
      depositPercent,
      salesTaxRate,
      processingFeeRate,
    });

  const bindContact = async (c: { name: string; email?: string | null; phone?: string | null }) => {
    setBusy("contact");
    try {
      const res = await fetch(apiUrl(`/api/quotes/${draft.quote.id}/contact`), {
        method: "PATCH",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          clientName: c.name,
          clientEmail: c.email ?? "",
          clientPhone: c.phone ?? "",
        }),
      });
      const json = (await res.json()) as BuilderDetail & { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to save contact (HTTP ${res.status})`);
      onDraftChange(json);
      void refetchClients();
      setShowCreateContact(false);
      setNewContact({ name: "", email: "", phone: "" });
      setStep(2);
      toast({ title: "Contact linked", description: `${c.name} bound to ${draft.quote.quoteCode}.` });
    } catch (e) {
      toast({ title: "Could not select contact", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  const attachSlab = async (slabId: number) => {
    setBusy(`attach-${slabId}`);
    try {
      const res = await fetch(apiUrl(`/api/quotes/${draft.quote.id}/attach-slab`), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slabId, performedBy: code }),
      });
      const json = (await res.json()) as BuilderDetail & { error?: string };
      if (!res.ok) throw new Error(json.error || `Could not attach slab (HTTP ${res.status})`);
      onDraftChange(json);
      inv();
      void refetchSlabs();
      toast({
        title: "Slab held in Den 2.0.2",
        description: "Removed from showroom availability and /onsite-inventory while draft is open.",
      });
    } catch (e) {
      toast({ title: "Could not attach slab", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  const releaseSlab = async (slabId: number) => {
    setBusy(`release-${slabId}`);
    try {
      const res = await fetch(
        apiUrl(`/api/quotes/${draft.quote.id}/attach-slab/${slabId}?performedBy=${encodeURIComponent(code)}`),
        { method: "DELETE", credentials: "include" },
      );
      const json = (await res.json()) as BuilderDetail & { error?: string };
      if (!res.ok) throw new Error(json.error || `Could not release slab (HTTP ${res.status})`);
      onDraftChange(json);
      inv();
      void refetchSlabs();
      toast({
        title: "Slab returned to showroom",
        description: "Restored to its previous 2.(1-10).(0-9) Den and public /onsite-inventory.",
      });
    } catch (e) {
      toast({ title: "Could not release slab", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  const cancelDraft = async () => {
    if (cancelInFlightRef.current) return;
    cancelInFlightRef.current = true;
    exitCleanupRef.current.suppress();
    setBusy("cancel");
    try {
      const res = await fetch(apiUrl(`/api/quotes/${draft.quote.id}/cancel-draft`), {
        method: "POST",
        credentials: "include",
        keepalive: true,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ performedBy: code }),
      });
      const json = (await res.json()) as {
        releasedSlabs?: Array<{ qbrSlabId: string; restoredDen: string }>;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || `Could not cancel draft (HTTP ${res.status})`);
      const count = json.releasedSlabs?.length ?? 0;
      toast({
        title: "Draft cancelled",
        description:
          count > 0
            ? `${count} held slab(s) returned to their original Showroom Dens.`
            : `Draft ${draft.quote.quoteCode} closed.`,
      });
      onClose();
    } catch (e) {
      exitCleanupRef.current.restore();
      toast({ title: "Could not cancel draft", description: errMsg(e), variant: "destructive" });
    } finally {
      cancelInFlightRef.current = false;
      setBusy(null);
    }
  };

  const finalizeAndEmail = async () => {
    exitCleanupRef.current.suppress();
    setBusy("finalize");
    try {
      const res = await fetch(apiUrl(`/api/quotes/${draft.quote.id}/finalize`), {
        method: "POST",
        credentials: "include",
        keepalive: true,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          performedBy: code,
          discountDescription: discountDesc.trim() || undefined,
          discountMode,
          discountValue: rawDisc > 0 ? rawDisc : undefined,
          depositPercent: depositPct,
          sendEmail: true,
        }),
      });
      const json = (await res.json()) as BuilderDetail & {
        emailResult?: {
          sent: boolean;
          fromEmail: string | null;
          toEmail: string;
          error: string | null;
        };
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || `Could not finalize quote (HTTP ${res.status})`);

      const emailNote = json.emailResult?.sent
        ? `Emailed to ${json.emailResult.toEmail} via Gmail${json.emailResult.fromEmail ? ` (${json.emailResult.fromEmail})` : ""}.`
        : json.emailResult?.error || "Saved to your Personal Dashboard.";

      toast({
        title: `Quote ${json.quote.quoteCode} finalized · Den 2.${quoteDenLoc}.${json.quote.quoteCode}`,
        description: emailNote,
      });
      onClose();
      nav("/quotes/" + json.quote.id);
    } catch (e) {
      exitCleanupRef.current.restore();
      toast({ title: "Could not finalize quote", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next && busy !== "finalize") void cancelDraft(); }}>
      <SheetContent className="w-full sm:max-w-2xl p-0 flex flex-col bg-background">
        <BuilderSheetHeader
          quoteCode={draft.quote.quoteCode}
          quoteDenLoc={quoteDenLoc}
          step={step}
          setStep={setStep}
          hasContact={hasContact}
          hasShipTo={hasShipTo}
          attachedCount={attachedItems.length}
          busy={busy}
          onCancelDraft={() => void cancelDraft()}
        />

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {step === 1 && (
            <BuilderStep1Contact
              draft={draft}
              hasContact={hasContact}
              contactSearch={contactSearch}
              setContactSearch={setContactSearch}
              showCreateContact={showCreateContact}
              setShowCreateContact={setShowCreateContact}
              newContact={newContact}
              setNewContact={setNewContact}
              busy={busy}
              filteredClients={filteredClients}
              onBindContact={(c) => void bindContact(c)}
              onNextStep={() => setStep(2)}
            />
          )}

          {step === 2 && (
            <BuilderStep2ShipTo
              draft={draft}
              hasShipTo={hasShipTo}
              shipToSearch={shipToSearch}
              setShipToSearch={setShipToSearch}
              showCreateShipTo={showCreateShipTo}
              setShowCreateShipTo={setShowCreateShipTo}
              newShipTo={newShipTo}
              setNewShipTo={setNewShipTo}
              busy={busy}
              filteredShipTo={filteredShipTo}
              onSelectShipTo={(id) => void bindShipTo({ shipToContactId: id })}
              onCreateShipTo={() => void bindShipTo(newShipTo)}
              onNextStep={() => setStep(3)}
            />
          )}

          {step === 3 && (
            <BuilderStep2Slabs
              draft={draft}
              attachedItems={attachedItems}
              slabSearch={slabSearch}
              setSlabSearch={setSlabSearch}
              loadingSlabs={loadingSlabs}
              filteredSlabs={filteredSlabs}
              busy={busy}
              onReleaseSlab={(id) => void releaseSlab(id)}
              onAttachSlab={(id) => void attachSlab(id)}
            />
          )}

          {step === 4 && (
            <BuilderStep3Confirm
              draft={draft}
              quoteDenLoc={quoteDenLoc}
              attachedItems={attachedItems}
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
              onEditRates={() => { void cancelDraft().then(() => nav("/settings")); }}
            />
          )}
        </div>

        <BuilderSheetFooter
          step={step}
          setStep={setStep}
          hasContact={hasContact}
          hasShipTo={hasShipTo}
          attachedCount={attachedItems.length}
          busy={busy}
          onFinalize={() => void finalizeAndEmail()}
        />
      </SheetContent>
    </Sheet>
  );
}
