import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  ArrowDownRight,
  ArrowUpRight,
  BadgeCheck,
  CalendarDays,
  CircleDollarSign,
  Clock3,
  FileText,
  LoaderCircle,
  Target,
  Trophy,
} from "lucide-react";
import {
  getGetSalesRepDashboardQueryKey,
  useGetSalesRepDashboard,
  useSetSalesRepGoal,
  type SalesRepQuote,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ErrorState } from "@/components/bits";
import { useToast } from "@/hooks/use-toast";
import { useOperator } from "@/lib/operator";
import { errMsg } from "@/lib/fmt";

type Props = { params: { username: string } };

const money = (value: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(value);

const exactMoney = (value: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 }).format(value);

const shortDate = (value?: string | null) =>
  value
    ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(new Date(value))
    : "—";

const monthName = (month: string) => {
  const [year, monthNumber] = month.split("-");
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(
    new Date(Number(year), Number(monthNumber) - 1, 1),
  );
};

const quoteIsClosed = (quote: SalesRepQuote) =>
  quote.status !== 1 || quote.stage === 0 || quote.stage >= 4 || Boolean(quote.paidAt || quote.cancelledAt);

function ageInDays(isoDate?: string | null): number {
  if (!isoDate) return 0;
  const ms = new Date(isoDate).getTime();
  if (!Number.isFinite(ms)) return 0;
  return Math.max(0, Math.floor((Date.now() - ms) / 86_400_000));
}

function formatAgeDays(days: number): string {
  if (days === 0) return "0 days (Today)";
  return `${days} ${days === 1 ? "day" : "days"}`;
}

function partitionSalesDashboardSections(quotes: SalesRepQuote[]) {
  const sorted = [...quotes].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const openQuotes: SalesRepQuote[] = [];
  const openInvoices: SalesRepQuote[] = [];
  const partialPaidInvoices: SalesRepQuote[] = [];
  const closedItems: SalesRepQuote[] = [];

  for (const q of sorted) {
    if (quoteIsClosed(q)) {
      closedItems.push(q);
      continue;
    }
    const isInvoice = q.stage >= 2 || Boolean(q.invoiceCode || q.invoicedAt);
    const hasPayment = (q.paymentCount ?? 0) >= 1 && (q.amountPaid ?? 0) > 0;
    if (isInvoice && hasPayment) {
      partialPaidInvoices.push(q);
    } else if (isInvoice) {
      openInvoices.push(q);
    } else {
      openQuotes.push(q);
    }
  }
  return { openQuotes, openInvoices, partialPaidInvoices, closedItems };
}

function Metric({
  label,
  value,
  note,
  icon: Icon,
  accent = false,
  testId,
}: {
  label: string;
  value: string;
  note: string;
  icon: typeof FileText;
  accent?: boolean;
  testId: string;
}) {
  return (
    <div
      data-testid={testId}
      className={`rounded-xl border px-4 py-4 sm:px-5 ${
        accent ? "border-[#24483f] bg-[#24483f] text-[#f6f3eb]" : "border-[#d9ded6] bg-[#fbfaf6] text-[#20342e]"
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <p className={`text-[11px] font-semibold uppercase tracking-[0.14em] ${accent ? "text-[#c7d6ca]" : "text-[#68776f]"}`}>
          {label}
        </p>
        <Icon className={`h-4 w-4 ${accent ? "text-[#c7d6ca]" : "text-[#819087]"}`} aria-hidden="true" />
      </div>
      <p className="mt-3 font-mono text-[25px] font-medium leading-none tracking-[-0.06em] tabular-nums sm:text-[28px]">
        {value}
      </p>
      <p className={`mt-2 text-xs ${accent ? "text-[#c7d6ca]" : "text-[#78847d]"}`}>{note}</p>
    </div>
  );
}

function getQuoteStatusMeta(quote: SalesRepQuote): { label: string; style: string } {
  if (quote.status !== 1) return { label: "Closed Draft", style: "border-[#dedfd9] bg-[#f0f0eb] text-[#747a72]" };
  if (quote.cancelledAt || quote.stage === 0) return { label: "Lost", style: "border-[#e8c9bf] bg-[#f8eee9] text-[#9a4f3a]" };
  if (quote.paidAt) return { label: "Won", style: "border-[#cad9ca] bg-[#edf3eb] text-[#46664c]" };
  if (quote.invoiceCode) return { label: "Invoiced", style: "border-[#d8d6c3] bg-[#f4f2e8] text-[#746d46]" };
  return { label: "Open", style: "border-[#d5dedb] bg-[#edf3f1] text-[#49685f]" };
}

function getGoalRemainingText(goal: { amount: number } | null | undefined, amountRemaining: number | null): string {
  if (!goal) return "A goal has not been set for this month.";
  if (goal.amount === 0) return "A zero-dollar goal is set for this month.";
  if (amountRemaining === 0) return "Goal reached for this month.";
  return `${money(amountRemaining ?? 0)} remaining to goal`;
}

function QuoteRow({ quote }: { quote: SalesRepQuote }) {
  const closed = quoteIsClosed(quote);
  const { label: statusLabel, style: statusStyle } = getQuoteStatusMeta(quote);
  const activityDate = quote.paidAt || quote.cancelledAt || quote.invoicedAt || quote.quotedAt || quote.createdAt;

  return (
    <tr data-testid={`row-rep-quote-${quote.id}`} className="group border-b border-[#e8e9e1] last:border-0 hover:bg-[#f7f7f1]">
      <td className="px-4 py-3.5 sm:px-5">
        <Link
          href={`/quotes/${quote.id}`}
          data-testid={`link-rep-quote-${quote.id}`}
          className="font-mono text-[13px] font-semibold text-[#345c50] underline-offset-4 hover:underline"
        >
          {quote.quoteCode}
        </Link>
        {quote.invoiceCode && <div className="mt-1 font-mono text-[10px] text-[#818b84]">{quote.invoiceCode}</div>}
      </td>
      <td className="px-4 py-3.5 sm:px-5">
        <div className="max-w-[220px] truncate text-sm font-medium text-[#263a33]">{quote.clientName}</div>
        <div className="mt-1 text-[11px] text-[#828b84]">Stage {quote.stage} · {quote.stageLabel}</div>
      </td>
      <td className="px-4 py-3.5 text-right font-mono text-[13px] tabular-nums text-[#283b34] sm:px-5">
        {exactMoney(quote.totalAmount)}
      </td>
      <td className="hidden px-4 py-3.5 text-sm text-[#6c7971] md:table-cell sm:px-5">{shortDate(activityDate)}</td>
      <td className="px-4 py-3.5 text-right sm:px-5">
        <span
          data-testid={`status-rep-quote-${quote.id}`}
          className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-semibold tracking-wide ${statusStyle}`}
        >
          {statusLabel}
        </span>
        <span className="sr-only">{closed ? "Closed quote" : "Open quote"}</span>
      </td>
    </tr>
  );
}

function SalesRepGoalPanel({
  month,
  goal,
  progress,
  amountRemaining,
  canManageGoal,
  goalAmount,
  setGoalAmount,
  setGoalDirty,
  isPending,
  code,
  onSaveGoal,
}: {
  month: string;
  goal: { amount: number } | null | undefined;
  progress: number;
  amountRemaining: number | null;
  canManageGoal: boolean;
  goalAmount: string;
  setGoalAmount: (v: string) => void;
  setGoalDirty: (v: boolean) => void;
  isPending: boolean;
  code: string;
  onSaveGoal: () => void;
}) {
  const hasPositiveGoal = Boolean(goal && goal.amount > 0);
  return (
    <section data-testid="panel-monthly-goal" className="grid gap-5 rounded-2xl border border-[#d9ded6] bg-[#fbfaf6] p-5 sm:p-6 lg:grid-cols-[1fr_auto] lg:items-center">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.15em] text-[#68786f]">
              <Target className="h-4 w-4 text-[#718a73]" aria-hidden="true" /> Monthly goal
            </p>
            <p className="mt-2 font-mono text-2xl font-medium tracking-[-0.05em] text-[#233c33] tabular-nums" data-testid="value-monthly-goal">
              {goal ? money(goal.amount) : "Goal not set"}
            </p>
          </div>
          <div className="text-right">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#78847d]">Closed revenue</p>
            <p data-testid="value-goal-progress" className="mt-1 font-mono text-xl font-medium tabular-nums text-[#345c50]">
              {hasPositiveGoal ? `${progress.toFixed(1)}%` : "—"}
            </p>
          </div>
        </div>
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-[#e6e9e1]" role="progressbar" aria-label="Monthly closed revenue goal progress" aria-valuenow={hasPositiveGoal ? Math.round(progress) : 0} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-[#63816b] transition-[width] duration-500" style={{ width: `${progress}%` }} />
        </div>
        <p data-testid="text-goal-remaining" className="mt-2 text-xs text-[#79847d]">
          {getGoalRemainingText(goal, amountRemaining)}
        </p>
      </div>

      {canManageGoal && (
        <form
          className="flex flex-col gap-2 border-t border-[#e7e8e0] pt-4 lg:min-w-[310px] lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0"
          onSubmit={(event) => {
            event.preventDefault();
            onSaveGoal();
          }}
        >
          <Label htmlFor="monthly-goal-amount" className="text-xs font-medium text-[#53675d]">Set {monthName(month)} goal</Label>
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-[#7c8980]">$</span>
              <Input
                id="monthly-goal-amount"
                data-testid="input-monthly-goal"
                aria-label="Monthly goal amount in USD"
                type="number"
                min="0"
                step="0.01"
                value={goalAmount}
                onChange={(event) => {
                  setGoalAmount(event.target.value);
                  setGoalDirty(true);
                }}
                placeholder="0.00"
                className="h-10 border-[#d6ddd4] bg-[#fffefa] pl-7 font-mono tabular-nums"
              />
            </div>
            <Button
              data-testid="button-save-monthly-goal"
              type="submit"
              disabled={isPending || !code || goalAmount.trim() === "" || Number(goalAmount) < 0}
              className="h-10 shrink-0 bg-[#31584b] px-4 text-[#f7f6ef] hover:bg-[#26483d]"
            >
              {isPending ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Save goal"}
            </Button>
          </div>
          <p className="text-[10px] text-[#89928a]">For {monthName(month)} · USD</p>
        </form>
      )}
    </section>
  );
}

function SalesRepHeader({ rep, month }: { rep: { fullName: string; role: string; userCode: string }; month: string }) {
  return (
    <header className="relative overflow-hidden rounded-2xl border border-[#d5ddd4] bg-[#e9eee7] px-5 py-6 sm:px-8 sm:py-8">
      <div className="pointer-events-none absolute -right-20 -top-32 h-80 w-80 rounded-full border border-[#c7d4c9] opacity-70" />
      <div className="pointer-events-none absolute -right-5 -top-16 h-64 w-64 rounded-full border border-[#c7d4c9] opacity-60" />
      <div className="relative flex flex-col justify-between gap-5 md:flex-row md:items-end">
        <div>
          <div className="mb-3 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.19em] text-[#60766b]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#66856d]" />
            Sales performance / representative
          </div>
          <h1 data-testid="text-rep-name" className="font-display text-3xl font-semibold tracking-[-0.055em] text-[#203b32] sm:text-[42px]">
            {rep.fullName}
          </h1>
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#67776e]">
            <span>{rep.role}</span><span aria-hidden="true">·</span><span>{rep.userCode}</span><span aria-hidden="true">·</span>
            <span data-testid="text-rep-month">{monthName(month)}</span>
          </p>
        </div>
        <div className="flex items-center gap-2 self-start rounded-full border border-[#cbd7cc] bg-[#f6f7f2]/75 px-3 py-2 text-[11px] font-medium text-[#597064] md:self-auto">
          <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
          Month to date
        </div>
      </div>
    </header>
  );
}

function DashboardSectionCard({
  kicker,
  title,
  subtitle,
  count,
  emptyTitle,
  emptyHint,
  testId,
  children,
}: {
  kicker: string;
  title: string;
  subtitle: string;
  count: number;
  emptyTitle: string;
  emptyHint: string;
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <section
      data-testid={testId}
      className="overflow-hidden rounded-2xl border border-[#d9ded6] bg-[#fbfaf6]"
    >
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#e4e6de] px-4 py-4 sm:px-6">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#7b897f]">{kicker}</p>
          <h2 className="mt-1 font-display text-lg font-semibold tracking-[-0.03em] text-[#263d34]">{title}</h2>
          <p className="mt-0.5 text-xs text-[#7a867e]">{subtitle}</p>
        </div>
        <span className="rounded-full border border-[#d4dcd3] bg-[#f1f4ee] px-3 py-1 font-mono text-xs font-semibold text-[#2d4a3f]">
          {count} {count === 1 ? "item" : "items"}
        </span>
      </div>
      {count === 0 ? (
        <div className="px-5 py-8 text-center">
          <p className="text-sm font-semibold text-[#40564b]">{emptyTitle}</p>
          <p className="mt-1 text-xs text-[#879087]">{emptyHint}</p>
        </div>
      ) : (
        <div className="overflow-x-auto">{children}</div>
      )}
    </section>
  );
}

function AgingPipelineTable({
  items,
  ageField,
  ageLabel,
}: {
  items: SalesRepQuote[];
  ageField: "createdAt" | "invoicedAt";
  ageLabel: string;
}) {
  return (
    <table className="w-full min-w-[650px] text-left">
      <thead>
        <tr className="bg-[#f5f5ef] text-[10px] font-semibold uppercase tracking-[0.12em] text-[#78857c]">
          <th className="px-4 py-3 sm:px-5">Code</th>
          <th className="px-4 py-3 sm:px-5">Client / stage</th>
          <th className="px-4 py-3 sm:px-5">{ageLabel}</th>
          <th className="px-4 py-3 text-right sm:px-5">Total</th>
          <th className="px-4 py-3 text-right sm:px-5">Created</th>
        </tr>
      </thead>
      <tbody>
        {items.map((q) => {
          const baseDate = ageField === "invoicedAt" ? q.invoicedAt ?? q.createdAt : q.createdAt;
          const days = ageInDays(baseDate);
          return (
            <tr key={q.id} data-testid={`row-sales-${q.id}`} className="border-t border-[#e8eae2] text-sm hover:bg-[#f4f5ef]/70">
              <td className="px-4 py-3.5 sm:px-5 font-mono">
                <Link href={`/quotes/${q.id}`} className="font-semibold text-[#253a33] hover:underline">
                  {ageField === "invoicedAt" && q.invoiceCode ? q.invoiceCode : q.quoteCode}
                </Link>
                {ageField === "invoicedAt" && q.invoiceCode && (
                  <div className="text-[11px] text-[#7b897f]">{q.quoteCode}</div>
                )}
              </td>
              <td className="px-4 py-3.5 sm:px-5">
                <div className="font-medium text-[#253a33]">{q.clientName}</div>
                <div className="text-xs text-[#7a867e]">Stage {q.stage} · {q.stageLabel}</div>
              </td>
              <td className="px-4 py-3.5 sm:px-5 font-mono text-xs">
                <span
                  data-testid={`age-sales-${q.id}`}
                  className="inline-flex items-center gap-1 rounded-full border border-[#d6ddd4] bg-[#f2f4ee] px-2.5 py-0.5 font-semibold text-[#2d4a3f]"
                >
                  <Clock3 className="h-3 w-3 text-[#65796e]" />
                  {formatAgeDays(days)}
                </span>
              </td>
              <td className="px-4 py-3.5 text-right font-mono font-semibold sm:px-5">{exactMoney(q.totalAmount)}</td>
              <td className="px-4 py-3.5 text-right font-mono text-xs text-[#7a867e] sm:px-5">
                <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-800 mr-2">
                  Open
                </span>
                {shortDate(baseDate)}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function PartialPaymentInvoicesTable({ items }: { items: SalesRepQuote[] }) {
  return (
    <table className="w-full min-w-[700px] text-left">
      <thead>
        <tr className="bg-[#f5f5ef] text-[10px] font-semibold uppercase tracking-[0.12em] text-[#78857c]">
          <th className="px-4 py-3 sm:px-5">Invoice / Quote</th>
          <th className="px-4 py-3 sm:px-5">Client</th>
          <th className="px-4 py-3 sm:px-5">Age</th>
          <th className="px-4 py-3 sm:px-5">Progress to Paid in Full</th>
          <th className="px-4 py-3 text-right sm:px-5">Paid / Total</th>
        </tr>
      </thead>
      <tbody>
        {items.map((q) => {
          const pct = Math.min(100, Math.max(0, q.percentPaid ?? 0));
          const days = ageInDays(q.invoicedAt ?? q.createdAt);
          return (
            <tr key={q.id} data-testid={`row-partial-invoice-${q.id}`} className="border-t border-[#e8eae2] text-sm hover:bg-[#f4f5ef]/70">
              <td className="px-4 py-3.5 sm:px-5 font-mono">
                <Link href={`/quotes/${q.id}`} className="font-semibold text-[#253a33] hover:underline">
                  {q.invoiceCode ?? q.quoteCode}
                </Link>
                <div className="text-[11px] text-[#7b897f]">{q.quoteCode} · {q.paymentCount ?? 1} payment(s)</div>
              </td>
              <td className="px-4 py-3.5 sm:px-5">
                <div className="font-medium text-[#253a33]">{q.clientName}</div>
                <div className="text-xs text-[#7a867e]">Balance: {exactMoney(q.balanceDue ?? 0)}</div>
              </td>
              <td className="px-4 py-3.5 sm:px-5 font-mono text-xs text-[#5d6e65]">
                {formatAgeDays(days)}
              </td>
              <td className="px-4 py-3.5 sm:px-5 min-w-[200px]">
                <div className="flex items-center justify-between text-xs font-mono mb-1">
                  <span className="font-semibold text-[#245944]" data-testid={`percent-paid-${q.id}`}>
                    {pct.toFixed(1)}% paid
                  </span>
                  <span className="text-[#7a867e]">{(100 - pct).toFixed(1)}% remaining</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#e3e7df]">
                  <div
                    className="h-full rounded-full bg-[#31584b] transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </td>
              <td className="px-4 py-3.5 text-right font-mono sm:px-5">
                <div className="font-semibold text-[#245944]">{exactMoney(q.amountPaid ?? 0)}</div>
                <div className="text-[11px] text-[#7b897f]">of {exactMoney(q.totalAmount)}</div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export default function SalesRepDashboard({ params }: Props) {
  const username = params.username;
  const { data, isLoading, isError, error, refetch } = useGetSalesRepDashboard(username);
  const { user, code, salesRepCode, setSalesRepCode } = useOperator();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [goalAmount, setGoalAmount] = useState("");
  const [goalDirty, setGoalDirty] = useState(false);
  const goalMutation = useSetSalesRepGoal();

  const canManageGoal =
    user?.team?.trim().toUpperCase() === "SALES" &&
    ["LEAD", "DIR", "SALES LEADER", "SALES DIRECTOR"].includes(user.role.trim().toUpperCase());

  useEffect(() => {
    if (data && !goalDirty) setGoalAmount(data.goal ? String(data.goal.amount) : "");
  }, [data, goalDirty]);

  useEffect(() => {
    if (data && data.rep.userCode !== salesRepCode) setSalesRepCode(data.rep.userCode);
  }, [data, salesRepCode, setSalesRepCode]);

  const quotes = data?.quotes ?? [];
  const { openQuotes, openInvoices, partialPaidInvoices, closedItems } = useMemo(
    () => partitionSalesDashboardSections(quotes),
    [quotes],
  );

  const saveGoal = () => {
    if (!data || !code || goalAmount.trim() === "") return;
    const amount = Number(goalAmount);
    if (!Number.isFinite(amount) || amount < 0) {
      toast({ title: "Enter a valid monthly goal", description: "The goal must be a USD amount of zero or more.", variant: "destructive" });
      return;
    }
    goalMutation.mutate(
      { username, data: { month: data.month, amount, setBy: code } },
      {
        onSuccess: () => {
          setGoalDirty(false);
          void queryClient.invalidateQueries({ queryKey: getGetSalesRepDashboardQueryKey(username) });
          toast({ title: "Monthly goal saved", description: `${data.rep.fullName}'s ${monthName(data.month)} goal is updated.` });
        },
        onError: (saveError) => {
          toast({ title: "Could not save monthly goal", description: errMsg(saveError), variant: "destructive" });
        },
      },
    );
  };

  if (isLoading) {
    return (
      <main className="space-y-6" aria-label="Sales representative dashboard" data-testid="sales-rep-dashboard-loading">
        <div className="h-8 w-56 animate-pulse rounded bg-[#e5e8e0]" />
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="h-28 animate-pulse rounded-xl border border-[#e3e5dc] bg-[#f5f5ef]" />
          ))}
        </div>
        <div className="h-64 animate-pulse rounded-xl border border-[#e3e5dc] bg-[#f5f5ef]" />
      </main>
    );
  }

  if (isError || !data) {
    return <ErrorState onRetry={() => void refetch()} msg={errMsg(error)} />;
  }

  const { rep, month, goal, metrics } = data;
  const progress = goal && goal.amount > 0 ? Math.min(100, (metrics.closedRevenue / goal.amount) * 100) : 0;
  const amountRemaining = goal ? Math.max(0, goal.amount - metrics.closedRevenue) : null;

  return (
    <main className="mx-auto w-full max-w-[1440px] space-y-6 pb-8 text-[#253a33]">
      <SalesRepHeader rep={rep} month={month} />

      <section aria-label={`${monthName(month)} performance metrics`} className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Metric label="Open quote value" value={money(metrics.openQuoteValue)} note={`${metrics.openQuoteCount} active quotes`} icon={Clock3} accent testId="metric-open-quote-value" />
        <Metric label="Quoted revenue" value={money(metrics.quotedRevenue)} note="Sales quoted this month" icon={FileText} testId="metric-quoted-revenue" />
        <Metric label="Invoiced revenue" value={money(metrics.invoicedRevenue)} note="Sales invoiced this month" icon={CircleDollarSign} testId="metric-invoiced-revenue" />
        <Metric label="Closed revenue" value={money(metrics.closedRevenue)} note={`${metrics.wonCount} won · ${metrics.lostCount} lost`} icon={BadgeCheck} testId="metric-closed-revenue" />
        <Metric label="Open quotes" value={String(metrics.openQuoteCount)} note={`${money(metrics.openQuoteValue)} in pipeline`} icon={FileText} testId="metric-open-quote-count" />
        <Metric label="Won" value={String(metrics.wonCount)} note="Closed sales" icon={ArrowUpRight} testId="metric-won-count" />
        <Metric label="Lost" value={String(metrics.lostCount)} note="Closed opportunities" icon={ArrowDownRight} testId="metric-lost-count" />
        <Metric label="Win percentage" value={`${Number(metrics.winPercentage).toFixed(1)}%`} note="Won share of closed quotes" icon={Trophy} testId="metric-win-percentage" />
      </section>

      <SalesRepGoalPanel
        month={month}
        goal={goal}
        progress={progress}
        amountRemaining={amountRemaining}
        canManageGoal={canManageGoal}
        goalAmount={goalAmount}
        setGoalAmount={setGoalAmount}
        setGoalDirty={setGoalDirty}
        isPending={goalMutation.isPending}
        code={code}
        onSaveGoal={saveGoal}
      />

      <DashboardSectionCard
        kicker="Active Pipeline · Quotes"
        title="Open Quotes"
        subtitle={`Active quotes awaiting invoicing for ${rep.fullName}, with age since creation.`}
        count={openQuotes.length}
        emptyTitle="No open quotes"
        emptyHint="Active quotes will appear here with their age in days."
        testId="section-open-quotes"
      >
        <AgingPipelineTable items={openQuotes} ageField="createdAt" ageLabel="Quote Age" />
      </DashboardSectionCard>

      <DashboardSectionCard
        kicker="Active Pipeline · Invoices"
        title="Open Invoices"
        subtitle="Issued invoices awaiting their first payment, with invoice age in days."
        count={openInvoices.length}
        emptyTitle="No open unpaid invoices"
        emptyHint="Unpaid invoices awaiting a first payment will appear here with their age."
        testId="section-open-invoices"
      >
        <AgingPipelineTable items={openInvoices} ageField="invoicedAt" ageLabel="Invoice Age" />
      </DashboardSectionCard>

      <DashboardSectionCard
        kicker="Active Pipeline · Partial Payments"
        title="Invoices with Payments Received"
        subtitle="Open invoices with at least one recorded payment and their progress toward Paid in Full."
        count={partialPaidInvoices.length}
        emptyTitle="No partially paid invoices"
        emptyHint="Invoices with at least one payment recorded will track their percentage to paid in full here."
        testId="section-partial-paid-invoices"
      >
        <PartialPaymentInvoicesTable items={partialPaidInvoices} />
      </DashboardSectionCard>

      <DashboardSectionCard
        kicker="Completed & Archived"
        title="Closed Quotes & Invoices"
        subtitle={`Paid-in-full sales, lost opportunities, and closed drafts for ${rep.fullName}.`}
        count={closedItems.length}
        emptyTitle="No closed quotes or invoices yet"
        emptyHint="Completed sales, lost quotes, and closed drafts will appear here."
        testId="section-closed-quotes-invoices"
      >
        <table className="w-full min-w-[650px] text-left">
          <thead>
            <tr className="bg-[#f5f5ef] text-[10px] font-semibold uppercase tracking-[0.12em] text-[#78857c]">
              <th className="px-4 py-3 sm:px-5">Quote / Invoice</th>
              <th className="px-4 py-3 sm:px-5">Client / stage</th>
              <th className="px-4 py-3 text-right sm:px-5">Total</th>
              <th className="hidden px-4 py-3 md:table-cell sm:px-5">Last activity</th>
              <th className="px-4 py-3 text-right sm:px-5">Status</th>
            </tr>
          </thead>
          <tbody>
            {closedItems.map((quote) => (
              <QuoteRow key={quote.id} quote={quote} />
            ))}
          </tbody>
        </table>
      </DashboardSectionCard>
    </main>
  );
}
