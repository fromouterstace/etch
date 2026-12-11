import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Save, Percent, CreditCard, Calculator, Loader2 } from "lucide-react";
import { PageHeader, ErrorState, TableSkeleton } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOperator } from "@/lib/operator";
import { useToast } from "@/hooks/use-toast";
import { usd, errMsg } from "@/lib/fmt";

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

type AppSettingsPayload = {
  salesTaxRatePercent: number;
  paymentProcessingFeePercent: number;
  updatedBy: string | null;
  updatedAt: string;
};

export default function SettingsPage() {
  const { code } = useOperator();
  const { toast } = useToast();
  const qc = useQueryClient();

  const { data, isLoading, isError, error, refetch } = useQuery<AppSettingsPayload>({
    queryKey: ["app-settings"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/settings"), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load settings (HTTP ${res.status})`);
      return (await res.json()) as AppSettingsPayload;
    },
  });

  const [taxRate, setTaxRate] = useState("8.25");
  const [feeRate, setFeeRate] = useState("3");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) {
      setTaxRate(String(data.salesTaxRatePercent));
      setFeeRate(String(data.paymentProcessingFeePercent));
    }
  }, [data]);

  const parsedTax = Math.max(0, Math.min(100, Number(taxRate) || 0));
  const parsedFee = Math.max(0, Math.min(100, Number(feeRate) || 0));

  const sampleSubtotal = 3000;
  const sampleTax = Math.round(sampleSubtotal * (parsedTax / 100) * 100) / 100;
  const sampleFee = Math.round((sampleSubtotal + sampleTax) * (parsedFee / 100) * 100) / 100;
  const sampleTotal = Math.round((sampleSubtotal + sampleTax + sampleFee) * 100) / 100;

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch(apiUrl("/api/settings"), {
        method: "PATCH",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          salesTaxRatePercent: parsedTax,
          paymentProcessingFeePercent: parsedFee,
          updatedBy: code,
        }),
      });
      const json = (await res.json()) as AppSettingsPayload & { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed to save settings (HTTP ${res.status})`);
      qc.setQueryData(["app-settings"], json);
      toast({
        title: "Quote settings saved",
        description: `Sales tax set to ${json.salesTaxRatePercent}% and payment processing fee set to ${json.paymentProcessingFeePercent}%.`,
      });
    } catch (e) {
      toast({ title: "Could not save settings", description: errMsg(e), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader
        kicker="Configuration · Sales Quote Pricing"
        title="Settings"
      />

      {isError ? (
        <ErrorState onRetry={() => refetch()} msg={errMsg(error)} />
      ) : isLoading ? (
        <TableSkeleton rows={3} />
      ) : (
        <>
          <div className="rounded-lg border border-card-border bg-card p-6 space-y-5">
            <div>
              <h2 className="text-base font-semibold">Sales Tax &amp; Payment Processing Fee</h2>
              <p className="text-xs text-muted-foreground mt-1">
                Applied automatically to every finalized Sales Quote in the Sales Quote Builder and itemized on emailed quotes.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="input-sales-tax" className="text-xs font-medium flex items-center gap-1.5">
                  <Percent className="h-3.5 w-3.5 text-muted-foreground" />
                  Sales Tax Rate (%)
                </Label>
                <Input
                  id="input-sales-tax"
                  data-testid="input-sales-tax-rate"
                  type="number"
                  min={0}
                  max={100}
                  step="0.01"
                  value={taxRate}
                  onChange={(e) => setTaxRate(e.target.value)}
                  className="font-mono rounded-sm"
                />
                <p className="text-[11px] text-muted-foreground">
                  Applied to the post-discount taxable subtotal (e.g. 8.25 for Texas).
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="input-processing-fee" className="text-xs font-medium flex items-center gap-1.5">
                  <CreditCard className="h-3.5 w-3.5 text-muted-foreground" />
                  Payment Processing Fee (%)
                </Label>
                <Input
                  id="input-processing-fee"
                  data-testid="input-processing-fee-rate"
                  type="number"
                  min={0}
                  max={100}
                  step="0.01"
                  value={feeRate}
                  onChange={(e) => setFeeRate(e.target.value)}
                  className="font-mono rounded-sm"
                />
                <p className="text-[11px] text-muted-foreground">
                  Applied to subtotal + sales tax (set to 0 to waive).
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-border">
              <div className="text-[11px] text-muted-foreground font-mono">
                {data?.updatedBy ? `Last updated by ${data.updatedBy}` : "Using default rates"}
              </div>
              <Button
                data-testid="button-save-settings"
                disabled={saving}
                onClick={() => void save()}
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                {saving ? "Saving…" : "Save Settings"}
              </Button>
            </div>
          </div>

          <div className="rounded-lg border border-border bg-secondary/30 p-5 space-y-2.5 text-xs">
            <div className="font-semibold flex items-center gap-1.5 text-foreground">
              <Calculator className="h-3.5 w-3.5 text-primary" />
              Example Quote Calculation ($3,000.00 Taxable Subtotal)
            </div>
            <div className="space-y-1 max-w-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Taxable Subtotal</span>
                <span className="font-mono">{usd(sampleSubtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Sales Tax ({parsedTax}%)</span>
                <span className="font-mono">{usd(sampleTax)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Payment Processing Fee ({parsedFee}%)</span>
                <span className="font-mono">{usd(sampleFee)}</span>
              </div>
              <div className="flex justify-between font-semibold text-sm pt-1.5 border-t border-border">
                <span>Example Final Total</span>
                <span className="font-mono">{usd(sampleTotal)}</span>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
