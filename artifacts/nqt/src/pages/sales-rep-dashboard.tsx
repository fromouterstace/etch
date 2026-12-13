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
  Trophy,
} from "lucide-react";
import {
  getGetSalesRepDashboardQueryKey,
  useGetSalesRepDashboard,
  useSetSalesRepGoal,
  type GetSalesRepDashboardRange,
  type SalesGoalKpiTarget,
  type SalesRepQuote,
} from "@workspace/api-client-react";
import { PipelineCoverageCard, SalesGoalsPanel } from "@/components/sales-goals-panel";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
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

const DASHBOARD_RANGE_OPTIONS: Array<{ value: GetSalesRepDashboardRange; label: string }> = [
  { value: "mtd", label: "Month to Date" },
  { value: "30d", label: "Last 30 Days" },
  { value: "60d", label: "Last 60 Days" },
  { value: "90d", label: "Last 90 Days" },
  { value: "ytd", label: "Year to Date" },
  { value: "all", label: "All Time" },
  { value: "custom", label: "Custom Range" },
];

function defaultCustomFrom(): string {
  const d = new Date();
  d.setDate(d.getDate() - 29);
  return d.toISOString().slice(0, 10);
}

function defaultCustomTo(): string {
  return new Date().toISOString().slice(0, 10);
}

function isClosedItemInWindow(
  q: SalesRepQuote,
  from: string | null | undefined,
  to: string | null | undefined,
): boolean {
  if (!from && !to) return true;
  const raw = q.paidAt || q.cancelledAt || q.invoicedAt || q.quotedAt || q.createdAt;
  const day = raw ? raw.slice(0, 10) : "";
  if (!day) return true;
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
}

function SalesRepHeader({
  rep,
  month,
  windowLabel,
  range,
  customFrom,
  customTo,
  onRangeChange,
  onCustomFromChange,
  onCustomToChange,
}: {
  rep: { fullName: string; role: string; userCode: string };
  month: string;
  windowLabel: string;
  range: GetSalesRepDashboardRange;
  customFrom: string;
  customTo: string;
  onRangeChange: (v: GetSalesRepDashboardRange) => void;
  onCustomFromChange: (v: string) => void;
  onCustomToChange: (v: string) => void;
}) {
  return (
    <header className="relative overflow-hidden rounded-2xl border border-[#d5ddd4] bg-[#e9eee7] px-5 py-6 sm:px-8 sm:py-8">
      <div className="pointer-events-none absolute -right-20 -top-32 h-80 w-80 rounded-full border border-[#c7d4c9] opacity-70" />
      <div className="pointer-events-none absolute -right-5 -top-16 h-64 w-64 rounded-full border border-[#c7d4c9] opacity-60" />
      <div className="relative flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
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
            <span aria-hidden="true">·</span>
            <span data-testid="text-rep-window" className="font-medium text-[#2f5245]">{windowLabel}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-xl border border-[#cbd7cc] bg-[#f6f7f2]/90 px-3 py-1.5">
            <CalendarDays className="h-3.5 w-3.5 text-[#597064]" aria-hidden="true" />
            <span className="text-[11px] font-medium text-[#597064]">Period</span>
            <Select value={range} onValueChange={(v) => onRangeChange(v as GetSalesRepDashboardRange)}>
              <SelectTrigger
                data-testid="select-sales-dashboard-range"
                className="h-8 w-[150px] border-[#d3dcd2] bg-white text-xs font-medium text-[#233c33]"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DASHBOARD_RANGE_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {range === "custom" && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[#cbd7cc] bg-[#f6f7f2]/90 px-3 py-1.5">
              <Input
                type="date"
                data-testid="input-sales-range-from"
                aria-label="Custom window start date"
                value={customFrom}
                onChange={(e) => onCustomFromChange(e.target.value)}
                className="h-8 w-[138px] border-[#d3dcd2] bg-white font-mono text-xs"
              />
              <span className="text-xs text-[#67776e]">to</span>
              <Input
                type="date"
                data-testid="input-sales-range-to"
                aria-label="Custom window end date"
                value={customTo}
                onChange={(e) => onCustomToChange(e.target.value)}
                className="h-8 w-[138px] border-[#d3dcd2] bg-white font-mono text-xs"
              />
            </div>
          )}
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

function SalesRepMetricsGrid({
  metrics,
  periodLabel,
}: {
  metrics: {
    openQuoteCount: number;
    openQuoteValue: number;
    quotedRevenue: number;
    invoicedRevenue: number;
    closedRevenue: number;
    wonCount: number;
    lostCount: number;
    winPercentage: number;
    quotesCount: number;
    invoicesCount: number;
    averageDealSize: number;
    avgOpenQuoteSize: number;
    avgOpenQuoteAgeDays: number | null;
    avgOpenInvoiceAgeDays: number | null;
    pipelineCoverage: number | null;
    remainingRevenueGoal: number | null;
  };
  periodLabel: string;
}) {
  const coverageDisplay =
    metrics.remainingRevenueGoal === 0
      ? "Quota Met"
      : metrics.pipelineCoverage !== null
        ? `${metrics.pipelineCoverage.toFixed(2).replace(/\.00$/, ".0")}x`
        : "—";
  const coverageNote =
    metrics.remainingRevenueGoal !== null
      ? `vs. ${money(metrics.remainingRevenueGoal)} remaining goal`
      : "Set a revenue KPI goal to track";
  const avgDealDisplay = metrics.wonCount > 0 ? money(metrics.averageDealSize) : money(metrics.avgOpenQuoteSize);
  const avgDealNote =
    metrics.wonCount > 0
      ? `Across ${metrics.wonCount} won ${metrics.wonCount === 1 ? "deal" : "deals"}`
      : metrics.openQuoteCount > 0
        ? `Avg open quote (${metrics.openQuoteCount} active)`
        : "No deals yet";

  return (
    <section aria-label={`${periodLabel} performance metrics`} className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <Metric label="Open quote value" value={money(metrics.openQuoteValue)} note={`${metrics.openQuoteCount} active quotes`} icon={Clock3} accent testId="metric-open-quote-value" />
      <Metric label="Quoted revenue" value={money(metrics.quotedRevenue)} note={`${metrics.quotesCount} quotes · ${periodLabel}`} icon={FileText} testId="metric-quoted-revenue" />
      <Metric label="Invoiced revenue" value={money(metrics.invoicedRevenue)} note={`${metrics.invoicesCount} invoices · ${periodLabel}`} icon={CircleDollarSign} testId="metric-invoiced-revenue" />
      <Metric label="Closed revenue" value={money(metrics.closedRevenue)} note={`${metrics.wonCount} won · ${metrics.lostCount} lost`} icon={BadgeCheck} testId="metric-closed-revenue" />
      <Metric label="Open quotes" value={String(metrics.openQuoteCount)} note={`${money(metrics.openQuoteValue)} in pipeline`} icon={FileText} testId="metric-open-quote-count" />
      <Metric label="Won" value={String(metrics.wonCount)} note={`Closed sales · ${periodLabel}`} icon={ArrowUpRight} testId="metric-won-count" />
      <Metric label="Lost" value={String(metrics.lostCount)} note={`Closed opportunities · ${periodLabel}`} icon={ArrowDownRight} testId="metric-lost-count" />
      <Metric label="Win percentage" value={`${Number(metrics.winPercentage).toFixed(1)}%`} note={`Won share · ${periodLabel}`} icon={Trophy} testId="metric-win-percentage" />
      <Metric label="Pipeline coverage" value={coverageDisplay} note={coverageNote} icon={CircleDollarSign} testId="metric-pipeline-coverage" />
      <Metric label="Average deal size" value={avgDealDisplay} note={avgDealNote} icon={BadgeCheck} testId="metric-average-deal-size" />
      <Metric
        label="Avg quote age"
        value={metrics.avgOpenQuoteAgeDays !== null ? `${metrics.avgOpenQuoteAgeDays.toFixed(1)}d` : "—"}
        note={metrics.avgOpenQuoteAgeDays !== null ? "Active open quotes" : "No open quotes"}
        icon={Clock3}
        testId="metric-avg-quote-age"
      />
      <Metric
        label="Avg invoice age"
        value={metrics.avgOpenInvoiceAgeDays !== null ? `${metrics.avgOpenInvoiceAgeDays.toFixed(1)}d` : "—"}
        note={metrics.avgOpenInvoiceAgeDays !== null ? "Active unpaid invoices" : "No open invoices"}
        icon={Clock3}
        testId="metric-avg-invoice-age"
      />
    </section>
  );
}

function canManageSalesGoal(user: ReturnType<typeof useOperator>["user"]): boolean {
  if (!user) return false;
  if (user.canApproveDeletionKey === "owner" || user.canApproveDeletionKey === "finance_admin") {
    return true;
  }
  return (
    user.team?.trim().toUpperCase() === "SALES" &&
    ["SLM", "LEAD", "DIR", "SALES MANAGER", "SALES LEADER", "SALES DIRECTOR"].includes(
      user.role.trim().toUpperCase(),
    )
  );
}

export default function SalesRepDashboard({ params }: Props) {
  const username = params.username;
  const [range, setRange] = useState<GetSalesRepDashboardRange>("mtd");
  const [customFrom, setCustomFrom] = useState(defaultCustomFrom);
  const [customTo, setCustomTo] = useState(defaultCustomTo);
  const queryParams = useMemo(
    () => (range === "custom" ? { range, from: customFrom, to: customTo } : { range }),
    [range, customFrom, customTo],
  );
  const { data, isLoading, isError, error, refetch } = useGetSalesRepDashboard(username, queryParams);
  const { user, code, salesRepCode, setSalesRepCode } = useOperator();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const goalMutation = useSetSalesRepGoal();
  const canManageGoal = canManageSalesGoal(user);

  useEffect(() => {
    if (data && data.rep.userCode !== salesRepCode) setSalesRepCode(data.rep.userCode);
  }, [data, salesRepCode, setSalesRepCode]);

  const quotes = data?.quotes ?? [];
  const { openQuotes, openInvoices, partialPaidInvoices, closedItems } = useMemo(
    () => partitionSalesDashboardSections(quotes),
    [quotes],
  );
  const windowedClosedItems = useMemo(
    () => closedItems.filter((q) => isClosedItemInWindow(q, data?.window?.from, data?.window?.to)),
    [closedItems, data?.window?.from, data?.window?.to],
  );

  const saveGoals = (kpiTargets: SalesGoalKpiTarget[], onSaved: () => void) => {
    if (!data || !code) return;
    const closedRevenueTarget =
      kpiTargets.find((item) => item.kpi === "closed_revenue")?.target ?? 0;
    goalMutation.mutate(
      { username, data: { month: data.month, amount: closedRevenueTarget, kpiTargets, setBy: code } },
      {
        onSuccess: () => {
          onSaved();
          void queryClient.invalidateQueries({ queryKey: getGetSalesRepDashboardQueryKey(username, queryParams) });
          void queryClient.invalidateQueries({ queryKey: getGetSalesRepDashboardQueryKey(username) });
          toast({
            title: "Monthly KPI goals saved",
            description: `${data.rep.fullName}'s ${monthName(data.month)} KPI targets (${kpiTargets.length}) are updated.`,
          });
        },
        onError: (saveError) => {
          toast({ title: "Could not save monthly goals", description: errMsg(saveError), variant: "destructive" });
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

  const { rep, month, window: activeWindow, goal, metrics } = data;
  const periodLabel = activeWindow?.label ?? "Month to Date";

  return (
    <main className="mx-auto w-full max-w-[1440px] space-y-6 pb-8 text-[#253a33]">
      <SalesRepHeader
        rep={rep}
        month={month}
        windowLabel={periodLabel}
        range={range}
        customFrom={customFrom}
        customTo={customTo}
        onRangeChange={setRange}
        onCustomFromChange={setCustomFrom}
        onCustomToChange={setCustomTo}
      />

      <SalesRepMetricsGrid metrics={metrics} periodLabel={periodLabel} />

      <PipelineCoverageCard
        goal={goal}
        metrics={metrics}
        windowLabel={periodLabel}
      />

      <SalesGoalsPanel
        monthLabel={monthName(month)}
        windowLabel={periodLabel}
        goal={goal}
        metrics={metrics}
        canManageGoal={canManageGoal}
        isPending={goalMutation.isPending}
        onSaveGoals={saveGoals}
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
        kicker={`Completed & Archived · ${periodLabel}`}
        title="Closed Quotes & Invoices"
        subtitle={`Paid-in-full sales, lost opportunities, and closed drafts for ${rep.fullName} (${periodLabel}).`}
        count={windowedClosedItems.length}
        emptyTitle="No closed quotes or invoices in this period"
        emptyHint="Try expanding the date window above (30, 60, 90 days, or All Time) to view earlier closed records."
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
            {windowedClosedItems.map((quote) => (
              <QuoteRow key={quote.id} quote={quote} />
            ))}
          </tbody>
        </table>
      </DashboardSectionCard>
    </main>
  );
}
