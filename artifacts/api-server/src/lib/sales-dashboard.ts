export type SalesQuoteForMetrics = {
  stage: number;
  status: number;
  totalAmount: number;
  invoiceCode?: string | null;
  quotedAt: Date | string | null;
  invoicedAt: Date | string | null;
  cancelledAt: Date | string | null;
  paidAt: Date | string | null;
  createdAt: Date | string;
};

export type SalesDashboardRange = "mtd" | "30d" | "60d" | "90d" | "ytd" | "all" | "custom";

export type SalesDashboardWindow = {
  range: SalesDashboardRange;
  label: string;
  from: string | null;
  to: string | null;
  start: Date | null;
  end: Date | null;
};

function isoDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function parseIsoDayStart(value: string | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function parseIsoDayEnd(value: string | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T23:59:59.999Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function resolveSalesDashboardWindow(input: {
  range?: string;
  from?: string;
  to?: string;
  now?: Date;
}): SalesDashboardWindow {
  const now = input.now ?? new Date();
  const endOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));
  const rawRange = (input.range ?? "mtd") as SalesDashboardRange;

  if (rawRange === "all") {
    return { range: "all", label: "All Time", from: null, to: null, start: null, end: null };
  }
  if (rawRange === "custom") {
    const start = parseIsoDayStart(input.from);
    const end = parseIsoDayEnd(input.to) ?? endOfToday;
    if (start) {
      const fromStr = isoDateOnly(start);
      const toStr = isoDateOnly(end);
      return { range: "custom", label: `${fromStr} to ${toStr}`, from: fromStr, to: toStr, start, end };
    }
  }
  if (rawRange === "30d" || rawRange === "60d" || rawRange === "90d") {
    const days = rawRange === "30d" ? 30 : rawRange === "60d" ? 60 : 90;
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1), 0, 0, 0, 0));
    return {
      range: rawRange,
      label: `Last ${days} Days`,
      from: isoDateOnly(start),
      to: isoDateOnly(endOfToday),
      start,
      end: endOfToday,
    };
  }
  if (rawRange === "ytd") {
    const start = new Date(Date.UTC(now.getUTCFullYear(), 0, 1, 0, 0, 0, 0));
    return {
      range: "ytd",
      label: "Year to Date",
      from: isoDateOnly(start),
      to: isoDateOnly(endOfToday),
      start,
      end: endOfToday,
    };
  }
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
  return {
    range: "mtd",
    label: "Month to Date",
    from: isoDateOnly(start),
    to: isoDateOnly(endOfToday),
    start,
    end: endOfToday,
  };
}

function isInPeriod(
  value: Date | string | null,
  period: string | { start: Date | null; end: Date | null },
): boolean {
  if (!value) return false;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  if (typeof period === "string") {
    return date.toISOString().slice(0, 7) === period;
  }
  if (period.start && date < period.start) return false;
  if (period.end && date > period.end) return false;
  return true;
}

function dollars(value: number): number {
  return Math.round(value * 100) / 100;
}

export function computeSalesDashboardMetrics(
  quotes: SalesQuoteForMetrics[],
  period: string | { start: Date | null; end: Date | null },
  closedRevenueGoal?: number | null,
) {
  const openQuotes = quotes.filter(
    (quote) =>
      quote.status === 1 &&
      quote.stage !== 0 &&
      quote.stage >= -1 &&
      quote.stage <= 3 &&
      !quote.cancelledAt &&
      !quote.paidAt,
  );
  const quoted = quotes.filter(
    (quote) => quote.stage >= 1 && isInPeriod(quote.quotedAt ?? quote.createdAt, period),
  );
  const invoiced = quotes.filter(
    (quote) =>
      Boolean(quote.invoiceCode) &&
      quote.stage >= 2 &&
      isInPeriod(quote.invoicedAt ?? quote.paidAt ?? quote.createdAt, period),
  );
  const won = quotes.filter(
    (quote) => (quote.stage === 4 || quote.stage === 5) && isInPeriod(quote.paidAt, period),
  );
  const lost = quotes.filter(
    (quote) =>
      quote.status === 1 &&
      quote.stage === 0 &&
      isInPeriod(quote.cancelledAt ?? quote.createdAt, period),
  );
  const decidedCount = won.length + lost.length;
  const openQuoteValue = dollars(
    openQuotes.reduce((sum, quote) => sum + quote.totalAmount, 0),
  );
  const closedRevenue = dollars(won.reduce((sum, quote) => sum + quote.totalAmount, 0));
  const averageDealSize = won.length > 0 ? dollars(closedRevenue / won.length) : 0;
  const hasRevenueGoal = typeof closedRevenueGoal === "number" && closedRevenueGoal > 0;
  const remainingRevenueGoal = hasRevenueGoal
    ? dollars(Math.max(0, closedRevenueGoal - closedRevenue))
    : null;
  const pipelineCoverage =
    remainingRevenueGoal !== null && remainingRevenueGoal > 0
      ? Math.round((openQuoteValue / remainingRevenueGoal) * 100) / 100
      : null;

  return {
    openQuoteCount: openQuotes.length,
    openQuoteValue,
    quotedRevenue: dollars(quoted.reduce((sum, quote) => sum + quote.totalAmount, 0)),
    invoicedRevenue: dollars(invoiced.reduce((sum, quote) => sum + quote.totalAmount, 0)),
    closedRevenue,
    wonCount: won.length,
    lostCount: lost.length,
    winPercentage: decidedCount ? Math.round((won.length / decidedCount) * 1000) / 10 : 0,
    quotesCount: quoted.length,
    invoicesCount: invoiced.length,
    averageDealSize,
    pipelineCoverage,
    remainingRevenueGoal,
  };
}

export function salesRepSlug(fullName: string): string {
  return fullName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function isSalesRepUser(user: { team: string; role: string }): boolean {
  const role = user.role.trim().toUpperCase();
  const accepted = new Set([
    "SLS",
    "SLM",
    "REP",
    "LEAD",
    "DIR",
    "SALES REP",
    "SALES REPRESENTATIVE",
    "SALES MANAGER",
    "SALES LEADER",
    "SALES DIRECTOR",
  ]);
  return accepted.has(role) && (user.team.trim().toUpperCase() === "SALES" || role.startsWith("SALES "));
}

export function canSetSalesGoals(user: {
  team: string;
  role: string;
  canApproveDeletionKey?: string | null;
}): boolean {
  if (user.canApproveDeletionKey === "owner" || user.canApproveDeletionKey === "finance_admin") {
    return true;
  }
  const role = user.role.trim().toUpperCase();
  return user.team.trim().toUpperCase() === "SALES" &&
    ["SLM", "LEAD", "DIR", "SALES MANAGER", "SALES LEADER", "SALES DIRECTOR"].includes(role);
}
