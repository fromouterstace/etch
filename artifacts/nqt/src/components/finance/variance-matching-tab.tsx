import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ShieldAlert, Scale } from "lucide-react";
import { Tile, TableSkeleton, ErrorState } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { errMsg } from "@/lib/fmt";

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;
const fmtCents = (c: number) => `${c < 0 ? "-" : ""}$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface VarianceRow {
  id: number;
  date: string;
  supplierName: string;
  purchaseOrder: string;
  invoiceNumber: string;
  item: string;
  expectedCents: number;
  actualCents: number;
  differenceCents: number;
  status: "open" | "explained" | "approved";
  resolutionNote: string | null;
}

interface ThreeWayRow {
  supplierInvoiceId: number;
  invoiceNumber: string;
  invoiceDate: string;
  supplierName: string;
  matchStatus: "matched" | "quantity_mismatch" | "price_mismatch" | "missing_receipt" | "missing_invoice";
  payableStatus: "pending" | "ready_to_pay" | "paid";
  overrideApprovedBy: string | null;
  overrideReason: string | null;
  poExpectedCents: number;
  invoicedCents: number;
  expectedSlabs: number;
  receivedSlabs: number;
  expectedSqft: number;
  receivedSqft: number;
}

interface VarianceMatchData {
  kpis: {
    totalVarianceCents: number;
    totalVariancePct: number;
    linesWithVariance: number;
    largestVarianceCents: number;
    varianceBySupplier: Array<{ supplierName: string; varianceCents: number; count: number }>;
  };
  variances: VarianceRow[];
  threeWayMatches: ThreeWayRow[];
}

const MATCH_LABELS: Record<ThreeWayRow["matchStatus"], { label: string; cls: string }> = {
  matched: { label: "Matched", cls: "bg-emerald-100 text-emerald-800 border-emerald-200" },
  quantity_mismatch: { label: "Quantity Mismatch", cls: "bg-amber-100 text-amber-800 border-amber-200" },
  price_mismatch: { label: "Price Mismatch", cls: "bg-red-100 text-red-800 border-red-200" },
  missing_receipt: { label: "Missing Receipt", cls: "bg-slate-100 text-slate-800 border-slate-200" },
  missing_invoice: { label: "Missing Invoice", cls: "bg-slate-100 text-slate-800 border-slate-200" },
};

export function VarianceMatchingTab({
  queryParams,
  canApproveOverride,
}: {
  queryParams: string;
  canApproveOverride: boolean;
}) {
  const qc = useQueryClient();
  const [resolveTarget, setResolveTarget] = useState<{ id: number; status: "explained" | "approved" } | null>(null);
  const [resolveNote, setResolveNote] = useState("");
  const [overrideTarget, setOverrideTarget] = useState<ThreeWayRow | null>(null);
  const [overrideReason, setOverrideReason] = useState("");

  const { data, isLoading, isError, error, refetch } = useQuery<VarianceMatchData>({
    queryKey: ["finance-variances", queryParams],
    queryFn: async () => {
      const r = await fetch(apiUrl(`/api/finance/variances?${queryParams}`), { credentials: "include" });
      if (!r.ok) throw new Error(await r.text());
      return r.json();
    },
  });

  const updateVariance = useMutation({
    mutationFn: async ({ id, status, note }: { id: number; status: "explained" | "approved"; note: string }) => {
      const r = await fetch(apiUrl(`/api/finance/variances/${id}/status`), {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, note }),
      });
      if (!r.ok) throw new Error(await r.text());
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["finance-variances"] });
      setResolveTarget(null);
      setResolveNote("");
    },
  });

  const markReady = useMutation({
    mutationFn: async ({ supplierInvoiceId, reason }: { supplierInvoiceId: number; reason?: string }) => {
      const r = await fetch(apiUrl(`/api/finance/three-way-match/${supplierInvoiceId}/ready-to-pay`), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reason ? { overrideReason: reason } : {}),
      });
      if (!r.ok) throw new Error(await r.text());
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["finance-variances"] });
      void qc.invalidateQueries({ queryKey: ["finance-books"] });
      setOverrideTarget(null);
      setOverrideReason("");
    },
  });

  if (isLoading) return <TableSkeleton rows={5} />;
  if (isError) return <ErrorState onRetry={() => void refetch()} msg={errMsg(error)} />;
  if (!data || (data.variances.length === 0 && data.threeWayMatches.length === 0)) {
    return (
      <section className="bg-card border border-border rounded-xl p-8 text-center">
        <p className="text-sm text-muted-foreground">
          Price variances and three-way matches will appear here once supplier invoices and receiving packing lists (1.0.0 / 1.0.1) are recorded.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <section className="bg-card border border-border rounded-xl p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold">Price Variance</h2>
          <p className="text-xs text-muted-foreground">
            Every non-zero price or landed-cost gap stays open until Explained or Approved with a note.
          </p>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Tile
            tone="amber"
            icon={Scale}
            label="Total Variance"
            value={fmtCents(data.kpis.totalVarianceCents)}
            sub={`${data.kpis.totalVariancePct.toFixed(2)}%`}
          />
          <Tile tone="rose" icon={AlertTriangle} label="Lines with Variance" value={data.kpis.linesWithVariance} />
          <Tile tone="orange" icon={ShieldAlert} label="Largest Variance" value={fmtCents(data.kpis.largestVarianceCents)} />
          <Tile
            tone="lavender"
            icon={CheckCircle2}
            label="Suppliers with Variance"
            value={data.kpis.varianceBySupplier.length}
          />
        </div>

        {data.variances.length === 0 ? (
          <p className="text-xs text-muted-foreground py-3">
            No price variances recorded for this period. Any PO-to-invoice or landed-cost variance will appear here automatically.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Supplier</th>
                  <th className="py-2 pr-3">PO / Invoice</th>
                  <th className="py-2 pr-3">Item</th>
                  <th className="py-2 pr-3 text-right">Expected</th>
                  <th className="py-2 pr-3 text-right">Actual</th>
                  <th className="py-2 pr-3 text-right">Difference</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {data.variances.map((v) => (
                  <tr key={v.id} className="border-b border-border/60">
                    <td className="py-2 pr-3 text-xs tnum">{v.date}</td>
                    <td className="py-2 pr-3">{v.supplierName}</td>
                    <td className="py-2 pr-3 font-mono text-xs">{v.invoiceNumber}</td>
                    <td className="py-2 pr-3 text-xs">{v.item}</td>
                    <td className="py-2 pr-3 text-right tnum">{fmtCents(v.expectedCents)}</td>
                    <td className="py-2 pr-3 text-right tnum">{fmtCents(v.actualCents)}</td>
                    <td className="py-2 pr-3 text-right font-semibold tnum">{fmtCents(v.differenceCents)}</td>
                    <td className="py-2 pr-3">
                      <Badge variant="outline" className="capitalize">
                        {v.status}
                      </Badge>
                    </td>
                    <td className="py-2 text-right space-x-1.5">
                      {v.status === "open" ? (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            onClick={() => setResolveTarget({ id: v.id, status: "explained" })}
                          >
                            Explain
                          </Button>
                          <Button
                            size="sm"
                            className="h-7 text-xs"
                            onClick={() => setResolveTarget({ id: v.id, status: "approved" })}
                          >
                            Approve
                          </Button>
                        </>
                      ) : (
                        <span className="text-xs text-muted-foreground">{v.resolutionNote ?? "Resolved"}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-card border border-border rounded-xl p-5 space-y-3 overflow-x-auto">
        <div>
          <h2 className="text-base font-semibold">Three-Way Match</h2>
          <p className="text-xs text-muted-foreground">
            Purchase order, receiving (1.0.0 / 1.0.1), and supplier invoice must agree before marking Ready to Pay.
          </p>
        </div>

        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th className="py-2 pr-3">Invoice</th>
              <th className="py-2 pr-3">Supplier</th>
              <th className="py-2 pr-3 text-right">Slabs (Exp / Rec)</th>
              <th className="py-2 pr-3 text-right">Sq Ft (Exp / Rec)</th>
              <th className="py-2 pr-3 text-right">PO vs Invoiced</th>
              <th className="py-2 pr-3">Match Status</th>
              <th className="py-2 text-right">Payable</th>
            </tr>
          </thead>
          <tbody>
            {data.threeWayMatches.map((m) => {
              const chip = MATCH_LABELS[m.matchStatus];
              return (
                <tr key={m.supplierInvoiceId} className="border-b border-border/60">
                  <td className="py-2.5 pr-3 font-mono text-xs">{m.invoiceNumber}</td>
                  <td className="py-2.5 pr-3">{m.supplierName}</td>
                  <td className="py-2.5 pr-3 text-right tnum">
                    {m.expectedSlabs} / {m.receivedSlabs}
                  </td>
                  <td className="py-2.5 pr-3 text-right tnum">
                    {m.expectedSqft.toFixed(1)} / {m.receivedSqft.toFixed(1)}
                  </td>
                  <td className="py-2.5 pr-3 text-right tnum">
                    {fmtCents(m.poExpectedCents)} / {fmtCents(m.invoicedCents)}
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs border ${chip.cls}`}>
                      {chip.label}
                    </span>
                  </td>
                  <td className="py-2.5 text-right">
                    {m.payableStatus === "pending" ? (
                      m.matchStatus === "matched" ? (
                        <Button
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() => markReady.mutate({ supplierInvoiceId: m.supplierInvoiceId })}
                        >
                          Mark Ready to Pay
                        </Button>
                      ) : canApproveOverride ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={() => setOverrideTarget(m)}
                        >
                          Manager Override
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">Manager approval required</span>
                      )
                    ) : (
                      <Badge variant="secondary" className="capitalize">
                        {m.payableStatus.replace(/_/g, " ")}
                      </Badge>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <Dialog open={Boolean(resolveTarget)} onOpenChange={(o) => !o && setResolveTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="capitalize">Mark Variance {resolveTarget?.status}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label>Audit note (recorded as Movement Memo)</Label>
            <Input
              value={resolveNote}
              onChange={(e) => setResolveNote(e.target.value)}
              placeholder="Explain why this variance occurred..."
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResolveTarget(null)}>
              Cancel
            </Button>
            <Button
              disabled={!resolveNote.trim() || updateVariance.isPending}
              onClick={() =>
                resolveTarget &&
                updateVariance.mutate({
                  id: resolveTarget.id,
                  status: resolveTarget.status,
                  note: resolveNote.trim(),
                })
              }
            >
              Confirm
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(overrideTarget)} onOpenChange={(o) => !o && setOverrideTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Manager Override — Ready to Pay</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            Invoice {overrideTarget?.invoiceNumber} has status{" "}
            <strong>{overrideTarget ? MATCH_LABELS[overrideTarget.matchStatus].label : ""}</strong>. Enter the reason
            for approving payment; this is permanently logged.
          </p>
          <div className="space-y-2">
            <Label>Override reason</Label>
            <Input
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="e.g. Supplier credit memo received for 1 broken slab"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOverrideTarget(null)}>
              Cancel
            </Button>
            <Button
              disabled={!overrideReason.trim() || markReady.isPending}
              onClick={() =>
                overrideTarget &&
                markReady.mutate({
                  supplierInvoiceId: overrideTarget.supplierInvoiceId,
                  reason: overrideReason.trim(),
                })
              }
            >
              Approve &amp; Mark Ready
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
