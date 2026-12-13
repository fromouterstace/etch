import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CreditCard, ExternalLink, Receipt, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { errMsg, usd } from "@/lib/fmt";

type PlanTier = "trial" | "starter" | "pro" | "enterprise";
type AdminRole = "master_admin" | "support" | "read_only" | null;

type AdminBillingInvoice = {
  id: string;
  number: string | null;
  status: string;
  paid: boolean;
  amountDue: number;
  amountPaid: number;
  amountRemaining: number;
  amountRefunded: number;
  currency: string;
  createdAt: string | null;
  attemptCount: number;
  failedPayment: boolean;
  nextPaymentAttemptAt: string | null;
  lastPaymentError: string | null;
  canRefund: boolean;
  stripeDashboardUrl: string;
  hostedInvoiceUrl: string | null;
  invoicePdfUrl: string | null;
};

type BillingResponse = {
  organization: {
    id: number;
    name: string;
    planTier: PlanTier;
    planLabel: string;
    trialEndsAt: string | null;
    stripeCustomerId: string | null;
    stripeSubscriptionId: string | null;
  };
  billing: {
    stripeDataAvailable: boolean;
    hasActiveSubscription: boolean;
    stripeCustomerEmail: string | null;
    customerDelinquent: boolean;
    customerDashboardUrl: string | null;
    subscription: {
      id: string;
      status: string;
      currentPeriodEndAt: string | null;
      cancelAtPeriodEnd: boolean;
      stripeDashboardUrl: string;
    } | null;
    invoices: AdminBillingInvoice[];
  } | null;
};

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

function withReason(path: string, reason: string): string {
  const joiner = path.includes("?") ? "&" : "?";
  return `${path}${joiner}reason=${encodeURIComponent(reason.trim())}`;
}

async function sendBillingAction<T>(path: string, reason: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(apiUrl(path), {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, reason: reason.trim() }),
  });
  const result = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(result.error || `Billing action failed (HTTP ${response.status})`);
  return result;
}

function formatMoney(amountInCents: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: currency.toUpperCase() }).format(amountInCents / 100);
  } catch {
    return usd(amountInCents / 100);
  }
}

function BillingInvoiceRow({
  invoice,
  canManage,
  onRefund,
}: {
  invoice: AdminBillingInvoice;
  canManage: boolean;
  onRefund: (invoice: AdminBillingInvoice) => void;
}) {
  return (
    <div className="grid gap-2 border-t border-border py-3 text-xs sm:grid-cols-[1fr_auto]">
      <div>
        <div className="flex flex-wrap items-center gap-2 font-medium">
          <span>{invoice.number || invoice.id}</span>
          <span className={invoice.failedPayment ? "text-destructive" : "text-muted-foreground"}>
            {invoice.failedPayment ? "Payment failed" : invoice.status}
          </span>
          <span>{formatMoney(invoice.amountPaid || invoice.amountDue, invoice.currency)}</span>
        </div>
        <div className="mt-1 text-muted-foreground">
          {invoice.createdAt ? new Date(invoice.createdAt).toLocaleDateString() : "Date unavailable"}
          {invoice.attemptCount > 0 && ` · ${invoice.attemptCount} payment attempt${invoice.attemptCount === 1 ? "" : "s"}`}
          {invoice.nextPaymentAttemptAt && ` · Retry ${new Date(invoice.nextPaymentAttemptAt).toLocaleString()}`}
        </div>
        {invoice.lastPaymentError && (
          <p className="mt-1 text-destructive">{invoice.lastPaymentError}</p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <a href={invoice.stripeDashboardUrl} target="_blank" rel="noreferrer" className="text-primary underline-offset-4 hover:underline">
          Stripe <ExternalLink className="inline h-3 w-3" />
        </a>
        {invoice.hostedInvoiceUrl && <a href={invoice.hostedInvoiceUrl} target="_blank" rel="noreferrer" className="text-primary underline-offset-4 hover:underline">Invoice</a>}
        {invoice.invoicePdfUrl && <a href={invoice.invoicePdfUrl} target="_blank" rel="noreferrer" className="text-primary underline-offset-4 hover:underline">PDF</a>}
        {canManage && invoice.canRefund && (
          <Button size="sm" variant="destructive" onClick={() => onRefund(invoice)}>Refund full amount</Button>
        )}
      </div>
    </div>
  );
}

function BillingOverview({ snapshot }: { snapshot: BillingResponse }) {
  const stripe = snapshot.billing;
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h4 className="text-sm font-semibold">Plan and subscription</h4>
        <p className="mt-1 text-xs text-muted-foreground">
          {snapshot.organization.planLabel}
          {snapshot.organization.trialEndsAt && ` · Trial ends ${new Date(snapshot.organization.trialEndsAt).toLocaleDateString()}`}
        </p>
        {stripe?.subscription && (
          <p className="mt-1 text-xs text-muted-foreground">
            Stripe status: <strong>{stripe.subscription.status}</strong>
            {stripe.subscription.currentPeriodEndAt && ` · Period ends ${new Date(stripe.subscription.currentPeriodEndAt).toLocaleDateString()}`}
            {stripe.subscription.cancelAtPeriodEnd && " · Cancels at period end"}
          </p>
        )}
        {stripe?.customerDelinquent && <p className="mt-1 text-xs text-destructive">Stripe marks this customer as delinquent.</p>}
        {stripe?.stripeCustomerEmail && <p className="mt-1 text-xs text-muted-foreground">{stripe.stripeCustomerEmail}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {stripe?.customerDashboardUrl && <a className="text-xs text-primary underline-offset-4 hover:underline" href={stripe.customerDashboardUrl} target="_blank" rel="noreferrer">Stripe customer <ExternalLink className="inline h-3 w-3" /></a>}
        {stripe?.subscription && <a className="text-xs text-primary underline-offset-4 hover:underline" href={stripe.subscription.stripeDashboardUrl} target="_blank" rel="noreferrer">Stripe subscription <ExternalLink className="inline h-3 w-3" /></a>}
      </div>
    </div>
  );
}

function PlanTrialControls({
  organization,
  organizationId,
  selectedPlan,
  setSelectedPlan,
  trialDays,
  setTrialDays,
  enabled,
  runAction,
}: {
  organization: BillingResponse["organization"];
  organizationId: number;
  selectedPlan: PlanTier;
  setSelectedPlan: (plan: PlanTier) => void;
  trialDays: string;
  setTrialDays: (days: string) => void;
  enabled: boolean;
  runAction: (path: string, body: Record<string, unknown>, success: string) => Promise<boolean>;
}) {
  const validTrialDays = /^\d+$/.test(trialDays) && Number(trialDays) >= 1 && Number(trialDays) <= 365;
  return (
    <div className="space-y-3 rounded-md border border-border bg-background p-3">
      <p className="text-xs font-semibold">Admin access controls</p>
      <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <select className="h-9 rounded-md border border-input bg-background px-3 text-sm" value={selectedPlan} onChange={(event) => setSelectedPlan(event.target.value as PlanTier)} aria-label="Organization access plan">
          <option value="trial">Trial</option>
          <option value="starter">Starter</option>
          <option value="pro">Pro</option>
          <option value="enterprise">Enterprise</option>
        </select>
        <Button size="sm" disabled={!enabled || selectedPlan === organization.planTier}
          onClick={() => void runAction(`/api/super-admin/organizations/${organizationId}/plan`, { planTier: selectedPlan }, "Organization access plan updated")}>
          Change access plan
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground">This changes etch access limits only. It does not change Stripe prices or subscription terms.</p>
      {organization.planTier === "trial" && (
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <Input type="number" min={1} max={365} step={1} value={trialDays} onChange={(event) => setTrialDays(event.target.value)} aria-label="Trial extension days" />
          <Button size="sm" variant="outline" disabled={!enabled || !validTrialDays}
            onClick={() => void runAction(`/api/super-admin/organizations/${organizationId}/trial-extension`, { days: Number(trialDays) }, "Trial extended")}>
            Extend trial
          </Button>
        </div>
      )}
    </div>
  );
}

function BillingInvoiceList({
  stripe,
  canManage,
  enabled,
  onRefund,
}: {
  stripe: BillingResponse["billing"];
  canManage: boolean;
  enabled: boolean;
  onRefund: (invoice: AdminBillingInvoice) => void;
}) {
  return (
    <div>
      <h4 className="mb-1 flex items-center gap-2 text-sm font-semibold"><Receipt className="h-4 w-4" />Recent Stripe invoices and payment attempts</h4>
      {!stripe?.stripeDataAvailable && <p className="text-xs text-muted-foreground">Stripe invoice data is not available in this environment.</p>}
      {stripe?.stripeDataAvailable && stripe.invoices.length === 0 && <p className="text-xs text-muted-foreground">No invoices found for this Stripe customer.</p>}
      {stripe?.invoices.map((invoice) => (
        <BillingInvoiceRow key={invoice.id} invoice={invoice} canManage={canManage && enabled} onRefund={onRefund} />
      ))}
    </div>
  );
}

function BillingDetailsPanel({
  snapshot,
  loading,
  error,
  fetching,
  canManage,
  enabled,
  organizationId,
  selectedPlan,
  setSelectedPlan,
  trialDays,
  setTrialDays,
  runAction,
  onRefund,
  onRefresh,
}: {
  snapshot: BillingResponse | undefined;
  loading: boolean;
  error: unknown;
  fetching: boolean;
  canManage: boolean;
  enabled: boolean;
  organizationId: number;
  selectedPlan: PlanTier;
  setSelectedPlan: (plan: PlanTier) => void;
  trialDays: string;
  setTrialDays: (days: string) => void;
  runAction: (path: string, body: Record<string, unknown>, success: string) => Promise<boolean>;
  onRefund: (invoice: AdminBillingInvoice) => void;
  onRefresh: () => void;
}) {
  return (
    <div className="mt-3 space-y-4 rounded-lg border border-border bg-secondary/10 p-3">
      {loading && <p className="text-xs text-muted-foreground">Loading Stripe billing details…</p>}
      {error !== null && error !== undefined && <p className="text-xs text-destructive">{errMsg(error)}</p>}
      {snapshot && (
        <>
          <BillingOverview snapshot={snapshot} />
          {canManage && (
            <PlanTrialControls
              organization={snapshot.organization}
              organizationId={organizationId}
              selectedPlan={selectedPlan}
              setSelectedPlan={setSelectedPlan}
              trialDays={trialDays}
              setTrialDays={setTrialDays}
              enabled={enabled}
              runAction={runAction}
            />
          )}
          <BillingInvoiceList stripe={snapshot.billing} canManage={canManage} enabled={enabled} onRefund={onRefund} />
        </>
      )}
      <div className="flex justify-end">
        <Button size="sm" variant="ghost" disabled={fetching} onClick={onRefresh}>
          <RotateCw className={`mr-1 h-3.5 w-3.5 ${fetching ? "animate-spin" : ""}`} />Refresh billing
        </Button>
      </div>
    </div>
  );
}

function RefundConfirmationDialog({
  refundTarget,
  setRefundTarget,
  confirmation,
  setConfirmation,
  busy,
  enabled,
  onSubmit,
}: {
  refundTarget: AdminBillingInvoice | null;
  setRefundTarget: (invoice: AdminBillingInvoice | null) => void;
  confirmation: string;
  setConfirmation: (value: string) => void;
  busy: boolean;
  enabled: boolean;
  onSubmit: () => void;
}) {
  const handleOpenChange = (value: boolean) => {
    if (value || busy) return;
    setRefundTarget(null);
    setConfirmation("");
  };
  return (
    <Dialog open={Boolean(refundTarget)} onOpenChange={handleOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><AlertTriangle className="h-5 w-5 text-destructive" />Confirm full refund</DialogTitle>
          <DialogDescription>
            This sends a full refund for invoice <strong>{refundTarget?.number || refundTarget?.id}</strong> to Stripe.
            The payment is not reversible. The required admin reason will be saved in the audit log.
          </DialogDescription>
        </DialogHeader>
        {refundTarget && <p className="text-sm font-semibold">{formatMoney(refundTarget.amountPaid, refundTarget.currency)}</p>}
        <label className="space-y-1 text-sm">
          <span>Type REFUND to confirm</span>
          <Input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" />
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={() => handleOpenChange(false)}>Cancel</Button>
          <Button variant="destructive" disabled={!enabled || confirmation !== "REFUND"} onClick={onSubmit}>
            {busy ? "Submitting…" : "Issue full refund"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function AdminBillingControls({
  organizationId,
  role,
  reason,
  onRefresh,
}: {
  organizationId: number;
  role: AdminRole;
  reason: string;
  onRefresh: () => Promise<unknown> | void;
}) {
  const [open, setOpen] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<PlanTier>("trial");
  const [trialDays, setTrialDays] = useState("7");
  const [busy, setBusy] = useState(false);
  const [refundTarget, setRefundTarget] = useState<AdminBillingInvoice | null>(null);
  const [refundConfirmation, setRefundConfirmation] = useState("");
  const { toast } = useToast();
  const canManage = role === "master_admin";
  const enabled = reason.trim().length >= 5 && !busy;
  const billing = useQuery<BillingResponse>({
    queryKey: ["super-admin-billing", organizationId, reason],
    queryFn: async () => {
      const path = withReason(`/api/super-admin/organization-billing?orgId=${organizationId}`, reason);
      const response = await fetch(apiUrl(path), { credentials: "include" });
      const data = await response.json() as BillingResponse & { error?: string };
      if (!response.ok) throw new Error(data.error || `Billing lookup failed (HTTP ${response.status})`);
      return data;
    },
    enabled: open && enabled,
  });

  useEffect(() => {
    if (billing.data?.organization.planTier) setSelectedPlan(billing.data.organization.planTier);
  }, [billing.data?.organization.planTier]);

  const runAction = async (path: string, body: Record<string, unknown>, success: string) => {
    setBusy(true);
    try {
      await sendBillingAction(path, reason, body);
      toast({ title: success });
      await Promise.all([billing.refetch(), onRefresh()]);
      return true;
    } catch (error) {
      toast({ title: "Billing action failed", description: errMsg(error), variant: "destructive" });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const submitRefund = async () => {
    if (!refundTarget || refundConfirmation !== "REFUND") return;
    const success = await runAction(
      `/api/super-admin/organizations/${organizationId}/refunds`,
      { invoiceId: refundTarget.id, confirmation: refundConfirmation },
      "Full refund submitted to Stripe",
    );
    if (!success) return;
    setRefundTarget(null);
    setRefundConfirmation("");
  };

  return (
    <div className="mt-3">
      <Button size="sm" variant="outline" disabled={!enabled} onClick={() => setOpen((value) => !value)}>
        <CreditCard className="mr-1 h-3.5 w-3.5" />
        {open ? "Hide billing" : "Billing details"}
      </Button>
      {open && (
        <BillingDetailsPanel
          snapshot={billing.data}
          loading={billing.isLoading}
          error={billing.isError ? billing.error : null}
          fetching={billing.isFetching}
          canManage={canManage}
          enabled={enabled}
          organizationId={organizationId}
          selectedPlan={selectedPlan}
          setSelectedPlan={setSelectedPlan}
          trialDays={trialDays}
          setTrialDays={setTrialDays}
          runAction={runAction}
          onRefund={setRefundTarget}
          onRefresh={() => void billing.refetch()}
        />
      )}
      <RefundConfirmationDialog
        refundTarget={refundTarget}
        setRefundTarget={setRefundTarget}
        confirmation={refundConfirmation}
        setConfirmation={setRefundConfirmation}
        busy={busy}
        enabled={enabled}
        onSubmit={() => void submitRefund()}
      />
    </div>
  );
}
