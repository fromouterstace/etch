import { useEffect, useState } from "react";
import { CheckCircle2, AlertTriangle, Loader2, Sparkles, FileText, ArrowRight } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOperator } from "@/lib/operator";
import { useInvalidateAll } from "@/lib/invalidate";
import { useToast } from "@/hooks/use-toast";
import { errMsg, usd } from "@/lib/fmt";

type SlabCheckRow = {
  slabId: number;
  slabSeq: number;
  qbrSlabId: string;
  supplierSlabNumber: string | null;
  supplierBundleCode: string | null;
  supplierBlockCode: string | null;
  productDescription: string;
  sqFt: number;
  costPerSqFt: number;
  slabCost: number;
  salesQuotePrice: number;
  matched: boolean;
};

type BundleVerifyReport = {
  bundleId: number;
  qbrBundleId: string;
  supplierBundleCode: string | null;
  supplierBlockCode: string | null;
  materialOrderCode: string;
  birthstoneCode: string;
  speciesName: string;
  finishName: string;
  costPerSqFt: number;
  totalBundleCost: number;
  supplierPackingListRef: string | null;
  supplierInvoiceRef: string | null;
  packingListDocumentUrl: string | null;
  invoiceDocumentUrl: string | null;
  vendorInvoiceNumber: string;
  containerNumber: string;
  packingListMatches: boolean;
  invoiceMatches: boolean;
  allSlabsAccountedFor: boolean;
  verified: boolean;
  claudeSummary: string;
  discrepancies: string[];
  slabs: SlabCheckRow[];
  verificationToken: string | null;
};

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

async function verifyBundleDetailsRequest(targetId: number): Promise<BundleVerifyReport> {
  const res = await fetch(apiUrl(`/api/bundles/${targetId}/verify-details`), {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  const json = (await res.json()) as BundleVerifyReport & { error?: string };
  if (!res.ok) {
    throw new Error(json.error || `Verification failed (HTTP ${res.status})`);
  }
  return json;
}

async function confirmBundleUnpackRequest(input: {
  bundleId: number;
  performedBy: string;
  verificationToken: string;
  slabPrices: Array<{ slabId: number; salesQuotePrice: number }>;
}): Promise<{ movedToDen: string; unpackedSlabCount?: number }> {
  const res = await fetch(apiUrl(`/api/bundles/${input.bundleId}/confirm-unpack`), {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      performedBy: input.performedBy,
      verificationToken: input.verificationToken,
      slabPrices: input.slabPrices,
    }),
  });
  const json = (await res.json()) as {
    movedToDen?: string;
    unpackedSlabCount?: number;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(json.error || `Unpack failed (HTTP ${res.status})`);
  }
  return { movedToDen: json.movedToDen ?? "2.0.2", unpackedSlabCount: json.unpackedSlabCount };
}

function VerifyStatusHeader({
  loading,
  error,
  bundleId,
  onRetry,
}: {
  loading: boolean;
  error: string | null;
  bundleId: number | undefined;
  onRetry: (id: number) => void;
}) {
  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-10 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
        <p className="text-xs">
          Claude is verifying bundle and slab details against the supplier packing list and linked supplier invoice…
        </p>
      </div>
    );
  }
  if (!error) return null;
  return (
    <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive space-y-2">
      <div className="font-medium flex items-center gap-1.5">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        Verification error
      </div>
      <p>{error}</p>
      {bundleId != null && (
        <Button size="sm" variant="outline" onClick={() => onRetry(bundleId)}>
          Retry with Claude
        </Button>
      )}
    </div>
  );
}

function VerifySummaryCards({ report }: { report: BundleVerifyReport }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
      <div className="rounded-lg border border-border bg-secondary/40 p-2.5 text-xs">
        <div className="flex items-center gap-1.5 font-medium">
          {report.packingListMatches ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-destructive" />
          )}
          Supplier Packing List
        </div>
        <div className="mt-1 font-mono text-[11px] text-muted-foreground">
          {report.packingListDocumentUrl && report.supplierPackingListRef ? (
            <a
              href={apiUrl(report.packingListDocumentUrl)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              <FileText className="h-3 w-3" />
              {report.supplierPackingListRef}
            </a>
          ) : (
            report.supplierPackingListRef ?? "Not linked"
          )}
        </div>
      </div>

      <div className="rounded-lg border border-border bg-secondary/40 p-2.5 text-xs">
        <div className="flex items-center gap-1.5 font-medium">
          {report.invoiceMatches ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-destructive" />
          )}
          Supplier Invoice
        </div>
        <div className="mt-1 font-mono text-[11px] text-muted-foreground">
          {report.invoiceDocumentUrl && report.supplierInvoiceRef ? (
            <a
              href={apiUrl(report.invoiceDocumentUrl)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              <FileText className="h-3 w-3" />
              {report.supplierInvoiceRef}
            </a>
          ) : (
            report.supplierInvoiceRef ?? report.vendorInvoiceNumber
          )}
        </div>
      </div>

      <div className="rounded-lg border border-border bg-secondary/40 p-2.5 text-xs">
        <div className="flex items-center gap-1.5 font-medium">
          {report.allSlabsAccountedFor ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-destructive" />
          )}
          Slabs Verified
        </div>
        <div className="mt-1 font-mono text-[11px] text-muted-foreground">
          {report.slabs.filter((s) => s.matched).length} / {report.slabs.length} slabs · Landed {usd(report.totalBundleCost)} ({usd(report.costPerSqFt)}/ft²)
        </div>
      </div>
    </div>
  );
}

export function TcfBundleConfirmDialog({
  bundle,
  open,
  onOpenChange,
  onUnpacked,
}: {
  bundle: { id: number; qbrBundleId: string } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUnpacked?: (result: { movedToDen: string; unpackedSlabCount: number }) => void;
}) {
  const { code } = useOperator();
  const invalidate = useInvalidateAll();
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<BundleVerifyReport | null>(null);
  const [prices, setPrices] = useState<Record<number, string>>({});

  const runVerify = async (targetId: number) => {
    setLoading(true);
    setError(null);
    setReport(null);
    try {
      const json = await verifyBundleDetailsRequest(targetId);
      setReport(json);
      const initialPrices: Record<number, string> = {};
      for (const slab of json.slabs) {
        initialPrices[slab.slabId] = String(slab.salesQuotePrice);
      }
      setPrices(initialPrices);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && bundle) {
      void runVerify(bundle.id);
    } else if (!open) {
      setReport(null);
      setError(null);
      setPrices({});
    }
  }, [open, bundle?.id]);

  const confirmAndUnpack = async () => {
    if (!report || !report.verificationToken) return;
    setSubmitting(true);
    try {
      const slabPrices = report.slabs.map((slab) => ({
        slabId: slab.slabId,
        salesQuotePrice: Number(prices[slab.slabId] ?? slab.salesQuotePrice),
      }));
      const json = await confirmBundleUnpackRequest({
        bundleId: report.bundleId,
        performedBy: code,
        verificationToken: report.verificationToken,
        slabPrices,
      });
      invalidate();
      const count = json.unpackedSlabCount ?? report.slabs.length;
      toast({
        title: "Bundle verified & slabs unpacked to 2.0.2",
        description: `${report.qbrBundleId} (${count} slabs) moved to Den ${json.movedToDen}.`,
      });
      onUnpacked?.({ movedToDen: json.movedToDen, unpackedSlabCount: count });
      onOpenChange(false);
    } catch (e) {
      toast({
        title: "Could not unpack bundle",
        description: errMsg(e),
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[88vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-mono text-base">
            <Sparkles className="h-4 w-4 text-primary" />
            Confirm Bundle Details with Claude — {bundle?.qbrBundleId}
          </DialogTitle>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto space-y-4 pr-1 text-sm">
          <VerifyStatusHeader
            loading={loading}
            error={error}
            bundleId={bundle?.id}
            onRetry={(id) => void runVerify(id)}
          />

          {!loading && report && (
            <>
              <VerifySummaryCards report={report} />

              <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3 text-xs leading-relaxed text-blue-950">
                <div className="font-semibold mb-1 flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-blue-700" />
                  Claude Audit Summary
                </div>
                <p>{report.claudeSummary}</p>
              </div>

              {report.discrepancies.length > 0 && (
                <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive space-y-1">
                  <div className="font-semibold">Discrepancies found</div>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {report.discrepancies.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="rounded-lg border border-border overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-secondary/60 text-muted-foreground">
                    <tr>
                      <th className="px-2.5 py-2 text-left font-medium">#</th>
                      <th className="px-2.5 py-2 text-left font-medium">QBR Slab ID</th>
                      <th className="px-2.5 py-2 text-left font-medium">Crate / Block</th>
                      <th className="px-2.5 py-2 text-right font-medium">Sq Ft</th>
                      <th className="px-2.5 py-2 text-right font-medium">Landed Cost</th>
                      <th className="px-2.5 py-2 text-right font-medium">Quote Price ($)</th>
                      <th className="px-2.5 py-2 text-center font-medium">Match</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {report.slabs.map((slab) => (
                      <tr key={slab.slabId}>
                        <td className="px-2.5 py-1.5 font-mono text-muted-foreground">
                          #{slab.supplierSlabNumber ?? slab.slabSeq}
                        </td>
                        <td className="px-2.5 py-1.5 font-mono font-medium">{slab.qbrSlabId}</td>
                        <td className="px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground">
                          {slab.supplierBundleCode ?? "—"}
                          {slab.supplierBlockCode ? ` / ${slab.supplierBlockCode}` : ""}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-mono">{slab.sqFt.toFixed(4)}</td>
                        <td className="px-2.5 py-1.5 text-right font-mono">
                          <div>{usd(slab.slabCost)}</div>
                          <div className="text-[10px] text-muted-foreground">{usd(slab.costPerSqFt)}/ft²</div>
                        </td>
                        <td className="px-2.5 py-1.5 text-right">
                          <Input
                            type="number"
                            min={0}
                            step="0.01"
                            aria-label={`Sales quote price for ${slab.qbrSlabId}`}
                            className="h-7 w-24 ml-auto text-right font-mono text-xs"
                            value={prices[slab.slabId] ?? String(slab.salesQuotePrice)}
                            onChange={(e) =>
                              setPrices((cur) => ({ ...cur, [slab.slabId]: e.target.value }))
                            }
                          />
                        </td>
                        <td className="px-2.5 py-1.5 text-center">
                          {slab.matched ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-600 inline" />
                          ) : (
                            <AlertTriangle className="h-4 w-4 text-destructive inline" />
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            Close
          </Button>
          <Button
            data-testid="button-confirm-unpack-202"
            disabled={loading || submitting || !report?.verified || !report?.verificationToken}
            onClick={() => void confirmAndUnpack()}
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ArrowRight className="h-4 w-4" />
            )}
            Confirm &amp; Unpack Slabs to 2.0.2
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
