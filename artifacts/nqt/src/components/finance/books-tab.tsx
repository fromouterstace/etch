import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { BookOpen, RefreshCw, ExternalLink, AlertCircle, CheckCircle2 } from "lucide-react";
import { TableSkeleton, ErrorState } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { errMsg } from "@/lib/fmt";

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;
const fmtCents = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface AgingSummary {
  dueCents: number;
  overdueCents: number;
  paidCents: number;
  bucket0To30Cents: number;
  bucket31To60Cents: number;
  bucket61To90Cents: number;
  bucket90PlusCents: number;
}

interface BooksData {
  payables: {
    summary: AgingSummary;
    items: Array<{
      id: number;
      invoiceNumber: string;
      supplierName: string;
      dueDate: string;
      totalCents: number;
      balanceCents: number;
      isPaid: boolean;
      payableStatus: string;
    }>;
  };
  receivables: {
    summary: AgingSummary;
    items: Array<{
      id: number;
      invoiceCode: string;
      clientName: string;
      dueDate: string;
      totalCents: number;
      balanceCents: number;
      isPaid: boolean;
      status: string;
    }>;
  };
  quickbooks: {
    configured: boolean;
    connected: boolean;
    realmId: string | null;
    environment: string;
    lastSyncAt: string | null;
    lastError: string | null;
    pendingCount: number;
    errorCount: number;
    syncedCount: number;
    events: Array<{
      id: number;
      entityType: string;
      entityRef: string;
      amountCents: number;
      status: string;
      errorMessage: string | null;
    }>;
  };
}

function AgingCard({ title, subtitle, summary }: { title: string; subtitle: string; summary: AgingSummary }) {
  return (
    <div className="bg-card border border-border rounded-xl p-5 space-y-4">
      <div>
        <h3 className="text-base font-semibold">{title}</h3>
        <p className="text-xs text-muted-foreground">{subtitle}</p>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg border border-border p-2.5">
          <div className="text-[11px] text-muted-foreground">Due</div>
          <div className="text-sm font-semibold tnum">{fmtCents(summary.dueCents)}</div>
        </div>
        <div className="rounded-lg border border-amber-200 bg-amber-50/40 p-2.5">
          <div className="text-[11px] text-amber-800">Overdue</div>
          <div className="text-sm font-semibold text-amber-900 tnum">{fmtCents(summary.overdueCents)}</div>
        </div>
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-2.5">
          <div className="text-[11px] text-emerald-800">Paid</div>
          <div className="text-sm font-semibold text-emerald-900 tnum">{fmtCents(summary.paidCents)}</div>
        </div>
      </div>
      <div className="grid grid-cols-4 gap-2 text-xs border-t border-border pt-3">
        <div>
          <span className="text-muted-foreground block">0–30d</span>
          <span className="font-mono font-medium">{fmtCents(summary.bucket0To30Cents)}</span>
        </div>
        <div>
          <span className="text-muted-foreground block">31–60d</span>
          <span className="font-mono font-medium">{fmtCents(summary.bucket31To60Cents)}</span>
        </div>
        <div>
          <span className="text-muted-foreground block">61–90d</span>
          <span className="font-mono font-medium">{fmtCents(summary.bucket61To90Cents)}</span>
        </div>
        <div>
          <span className="text-muted-foreground block">90+d</span>
          <span className="font-mono font-medium">{fmtCents(summary.bucket90PlusCents)}</span>
        </div>
      </div>
    </div>
  );
}

export function BooksTab({ queryParams }: { queryParams: string }) {
  const qc = useQueryClient();
  const { data, isLoading, isError, error, refetch } = useQuery<BooksData>({
    queryKey: ["finance-books", queryParams],
    queryFn: async () => {
      const r = await fetch(apiUrl(`/api/finance/books?${queryParams}`), { credentials: "include" });
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    },
  });

  const runSync = useMutation({
    mutationFn: async (eventId?: number) => {
      const r = await fetch(apiUrl("/api/finance/books/sync"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(eventId ? { eventId } : {}),
      });
      if (!r.ok) throw new Error(await r.text());
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["finance-books"] });
    },
  });

  if (isLoading) return <TableSkeleton rows={5} />;
  if (isError) return <ErrorState onRetry={() => void refetch()} msg={errMsg(error)} />;
  if (!data) return null;

  const hasLedgerData = data.payables.items.length > 0 || data.receivables.items.length > 0;

  return (
    <div className="space-y-6">
      <section className="bg-card border border-border rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4" />
            <h2 className="text-base font-semibold">QuickBooks Sync</h2>
            {data.quickbooks.connected ? (
              <Badge className="bg-emerald-600 text-white">Connected</Badge>
            ) : (
              <Badge variant="outline">Not Connected</Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Syncs customer invoices &amp; payments, supplier bills, COGS journal entries, and processing fees.
          </p>
          {data.quickbooks.connected && (
            <p className="text-xs text-muted-foreground">
              Realm {data.quickbooks.realmId} · Last sync:{" "}
              {data.quickbooks.lastSyncAt ? new Date(data.quickbooks.lastSyncAt).toLocaleString() : "Never"} · Waiting:{" "}
              {data.quickbooks.pendingCount} · Errors: {data.quickbooks.errorCount}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {data.quickbooks.connected ? (
            <Button size="sm" onClick={() => runSync.mutate(undefined)} disabled={runSync.isPending}>
              <RefreshCw className={`w-4 h-4 mr-1.5 ${runSync.isPending ? "animate-spin" : ""}`} />
              Sync Now
            </Button>
          ) : (
            <>
              {data.quickbooks.configured && (
                <Button size="sm" asChild>
                  <a href={apiUrl("/api/oauth/quickbooks/start?returnTo=/payments")}>
                    Connect QuickBooks
                    <ExternalLink className="w-3.5 h-3.5 ml-1.5" />
                  </a>
                </Button>
              )}
              <Button size="sm" variant="outline" asChild>
                <Link href="/settings">Open Settings</Link>
              </Button>
            </>
          )}
        </div>
      </section>

      {!hasLedgerData ? (
        <section className="bg-card border border-border rounded-xl p-8 text-center">
          <p className="text-sm text-muted-foreground">
            Payables and Receivables aging will appear here once supplier invoices or finalized customer invoices exist in this period.
          </p>
        </section>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <AgingCard
            title="Payables (Money Out)"
            subtitle="Supplier invoices: due, overdue, paid, and aging buckets"
            summary={data.payables.summary}
          />
          <AgingCard
            title="Receivables (Money In)"
            subtitle="Customer invoices: due, overdue, paid, and aging buckets"
            summary={data.receivables.summary}
          />
        </div>
      )}

      {data.quickbooks.events.length > 0 && (
        <section className="bg-card border border-border rounded-xl p-5 space-y-3 overflow-x-auto">
          <h3 className="text-sm font-semibold">Sync Queue</h3>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="py-1.5 pr-3">Type</th>
                <th className="py-1.5 pr-3">Reference</th>
                <th className="py-1.5 pr-3 text-right">Amount</th>
                <th className="py-1.5 pr-3">Status</th>
                <th className="py-1.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {data.quickbooks.events.map((ev) => (
                <tr key={ev.id} className="border-b border-border/50">
                  <td className="py-2 pr-3 capitalize">{ev.entityType.replace(/_/g, " ")}</td>
                  <td className="py-2 pr-3 font-mono">{ev.entityRef}</td>
                  <td className="py-2 pr-3 text-right tnum">{fmtCents(ev.amountCents)}</td>
                  <td className="py-2 pr-3">
                    {ev.status === "synced" ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Synced
                      </span>
                    ) : ev.status === "error" ? (
                      <span className="inline-flex items-center gap-1 text-red-600" title={ev.errorMessage ?? ""}>
                        <AlertCircle className="w-3.5 h-3.5" /> Error
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Waiting</span>
                    )}
                  </td>
                  <td className="py-2 text-right">
                    {ev.status === "error" && data.quickbooks.connected && (
                      <Button size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => runSync.mutate(ev.id)}>
                        Retry
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
