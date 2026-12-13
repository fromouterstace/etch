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

function isInMonth(value: Date | string | null, month: string): boolean {
  if (!value) return false;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  return date.toISOString().slice(0, 7) === month;
}

function dollars(value: number): number {
  return Math.round(value * 100) / 100;
}

export function computeSalesDashboardMetrics(quotes: SalesQuoteForMetrics[], month: string) {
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
    (quote) => quote.stage >= 1 && isInMonth(quote.quotedAt ?? quote.createdAt, month),
  );
  const invoiced = quotes.filter(
    (quote) =>
      Boolean(quote.invoiceCode) &&
      quote.stage >= 2 &&
      isInMonth(quote.invoicedAt ?? quote.paidAt ?? quote.createdAt, month),
  );
  const won = quotes.filter(
    (quote) => (quote.stage === 4 || quote.stage === 5) && isInMonth(quote.paidAt, month),
  );
  const lost = quotes.filter(
    (quote) =>
      quote.status === 1 &&
      quote.stage === 0 &&
      isInMonth(quote.cancelledAt ?? quote.createdAt, month),
  );
  const decidedCount = won.length + lost.length;

  const closedRevenue = dollars(won.reduce((sum, quote) => sum + quote.totalAmount, 0));
  const averageDealSize = won.length > 0 ? dollars(closedRevenue / won.length) : 0;

  return {
    openQuoteCount: openQuotes.length,
    openQuoteValue: dollars(
      openQuotes.reduce((sum, quote) => sum + quote.totalAmount, 0),
    ),
    quotedRevenue: dollars(quoted.reduce((sum, quote) => sum + quote.totalAmount, 0)),
    invoicedRevenue: dollars(invoiced.reduce((sum, quote) => sum + quote.totalAmount, 0)),
    closedRevenue,
    wonCount: won.length,
    lostCount: lost.length,
    winPercentage: decidedCount ? Math.round((won.length / decidedCount) * 1000) / 10 : 0,
    quotesCount: quoted.length,
    invoicesCount: invoiced.length,
    averageDealSize,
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
