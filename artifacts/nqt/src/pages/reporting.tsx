import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  BarChart3,
  Download,
  Printer,
  TrendingUp,
  TrendingDown,
  DollarSign,
  Layers,
  Clock,
  Activity,
  Users,
  Boxes,
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
  Ship,
  Search,
  RefreshCw,
} from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import { PageHeader, Tile, ErrorState, TableSkeleton } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { errMsg } from "@/lib/fmt";

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

type ReportRange = "7d" | "30d" | "60d" | "90d" | "ytd" | "12m" | "all" | "custom";
type ExportSection =
  | "executive"
  | "sales-reps"
  | "clients"
  | "inventory"
  | "aging"
  | "suppliers"
  | "operations";

interface BusinessReportResponse {
  generatedAt: string;
  organizationName: string;
  window: {
    range: string;
    label: string;
    from: string | null;
    to: string;
    bucketMode: "day" | "week" | "month";
  };
  filterOptions: {
    facilities: Array<{ whId: number; code: string; name: string }>;
    suppliers: Array<{ code: string; name: string }>;
  };
  executive: {
    collectedRevenue: number;
    collectedRevenueDeltaPct: number | null;
    grossSales: number;
    discountsGranted: number;
    discountRatePct: number;
    netCollectedRevenue: number;
    openPipelineValue: number;
    openPipelineDeltaPct: number | null;
    totalQuotes: number;
    quotesDeltaPct: number | null;
    paidDealsCount: number;
    openQuotesCount: number;
    cancelledQuotesCount: number;
    conversionRatePct: number;
    conversionDeltaPts: number | null;
    winRateVsDecidedPct: number;
    avgDealSize: number;
    avgDaysToClose: number;
    inventoryRetailValue: number;
    soldRetailValue: number;
    onHandSqFt: number;
    soldSqFt: number;
    onHandSlabsCount: number;
    soldSlabsCount: number;
    availableShowroomSlabs: number;
    lockedSlabsCount: number;
    landedSpendPeriod: number;
    totalLandedSpendAll: number;
    movementsCount: number;
    movementsDeltaPct: number | null;
    qaRatePct: number;
    rollbackRatePct: number;
    activeOtwContainers: number;
  };
  sales: {
    revenueTrend: Array<{
      bucket: string;
      collectedRevenue: number;
      pipelineCreated: number;
      discounts: number;
      quotesCreated: number;
      paidDeals: number;
    }>;
    quoteFunnel: Array<{
      key: string;
      label: string;
      count: number;
      value: number;
      sharePct: number;
    }>;
    salesReps: Array<{
      rank: number;
      repCode: string;
      repName: string;
      initials: string;
      totalQuotes: number;
      paidDeals: number;
      openQuotes: number;
      cancelledQuotes: number;
      collectedRevenue: number;
      quotedRevenue: number;
      openPipeline: number;
      discountsGiven: number;
      winRatePct: number;
      avgDealSize: number;
      avgDaysToClose: number;
      revenueGoal: number | null;
      remainingRevenueGoal: number | null;
      pipelineCoverage: number | null;
      avgOpenQuoteAgeDays: number | null;
      avgOpenInvoiceAgeDays: number | null;
    }>;
    teamSummary: {
      totalActiveReps: number;
      teamWinRatePct: number;
      teamAvgDealSize: number;
      teamAvgOpenQuoteSize: number;
      teamAvgOpenQuoteAgeDays: number | null;
      teamAvgOpenInvoiceAgeDays: number | null;
      teamRevenueGoal: number | null;
      teamRevenueActual: number;
      teamRemainingRevenueGoal: number | null;
      teamRevenueGoalProgressPct: number | null;
      teamOpenPipeline: number;
      teamPipelineCoverage: number | null;
      teamPipelineGap: number | null;
    };
    topClients: Array<{
      clientName: string;
      tags: string[];
      quoteCount: number;
      paidDeals: number;
      collectedRevenue: number;
      openPipeline: number;
      avgDealSize: number;
      lastActivityAt: string;
    }>;
    clientSegments: Array<{
      segment: string;
      clients: number;
      revenue: number;
      pipeline: number;
    }>;
  };
  inventory: {
    facilityBreakdown: Array<{
      whId: number;
      code: string;
      name: string;
      slabCount: number;
      sqFt: number;
      estimatedValue: number;
      sharePct: number;
    }>;
    stoneClassMix: Array<{
      stoneClass: string;
      onHandSlabs: number;
      soldSlabs: number;
      onHandSqFt: number;
      onHandValue: number;
      sellThroughPct: number;
    }>;
    topSpecies: Array<{
      species: string;
      stoneClass: string;
      finish: string;
      onHandSlabs: number;
      soldSlabs: number;
      onHandSqFt: number;
      soldSqFt: number;
      onHandValue: number;
      avgPricePerSqFt: number;
      sellThroughPct: number;
    }>;
    agingBuckets: Array<{
      key: string;
      label: string;
      slabCount: number;
      sqFt: number;
      estimatedValue: number;
    }>;
    slowMovingSlabs: Array<{
      id: number;
      qbrSlabId: string;
      species: string;
      stoneClass: string;
      facilityCode: string;
      denCode: string;
      sqFt: number;
      estimatedValue: number;
      daysOnHand: number;
      lockedInQuote: boolean;
    }>;
  };
  suppliers: {
    scorecard: Array<{
      supplierCode: string;
      supplierName: string;
      country: string | null;
      invoiceCount: number;
      containerCount: number;
      otwContainerCount: number;
      landedSpend: number;
      totalSlabs: number;
      onHandSlabs: number;
      soldSlabs: number;
      totalSqFt: number;
      estimatedRetailValue: number;
      sellThroughPct: number;
      retailMultiple: number | null;
    }>;
  };
  operations: {
    movementTrend: Array<{
      bucket: string;
      advances: number;
      rollbacks: number;
      total: number;
    }>;
    stageDistribution: Array<{
      stage: number;
      denPattern: string;
      label: string;
      whId: number;
      facilityCode: string;
      count: number;
    }>;
    operatorVelocity: Array<{
      operatorCode: string;
      operatorName: string;
      movements: number;
      rollbacks: number;
      qaConfirmedRatePct: number;
      rollbackRatePct: number;
    }>;
    totalMovements: number;
    rollbackCount: number;
    qaRatePct: number;
    rollbackRatePct: number;
    activeOtwContainers: number;
  };
}

const RANGE_OPTIONS: Array<{ value: ReportRange; label: string }> = [
  { value: "7d", label: "Last 7 Days" },
  { value: "30d", label: "Last 30 Days" },
  { value: "60d", label: "Last 60 Days" },
  { value: "90d", label: "Last 90 Days" },
  { value: "ytd", label: "Year to Date" },
  { value: "12m", label: "Last 12 Months" },
  { value: "all", label: "All Time" },
  { value: "custom", label: "Custom Range" },
];

const TAB_DEFAULT_EXPORT: Record<string, ExportSection> = {
  executive: "executive",
  sales: "sales-reps",
  inventory: "inventory",
  suppliers: "suppliers",
  operations: "operations",
};

const CHART_PALETTE = ["#DF3E2E", "#0EA5E9", "#10B981", "#F59E0B", "#6366F1", "#8B5CF6"];

function money(n: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: n >= 1000 ? 0 : 2,
  }).format(n || 0);
}

function num(n: number, digits = 0): string {
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: digits,
  }).format(n || 0);
}

function DeltaPill({ value, suffix = "%" }: { value: number | null; suffix?: string }) {
  if (value === null) return null;
  const positive = value >= 0;
  return (
    <span
      className={
        "inline-flex items-center gap-0.5 text-[11px] font-semibold px-1.5 py-0.5 rounded-full " +
        (positive ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700")
      }
    >
      {positive ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
      {positive ? "+" : ""}
      {value.toFixed(1)}
      {suffix}
    </span>
  );
}

function EmptyChart({ text }: { text: string }) {
  return (
    <div className="h-[240px] grid place-items-center text-xs text-muted-foreground border border-dashed border-border rounded-lg">
      {text}
    </div>
  );
}

function buildReportingQueryString(input: {
  range: ReportRange;
  customFrom: string;
  customTo: string;
  facilityWhId: string;
  supplierCode: string;
}): string {
  const params = new URLSearchParams();
  params.set("range", input.range);
  if (input.range === "custom") {
    if (input.customFrom) params.set("from", input.customFrom);
    if (input.customTo) params.set("to", input.customTo);
  }
  if (input.facilityWhId !== "all") params.set("facilityWhId", input.facilityWhId);
  if (input.supplierCode !== "all") params.set("supplierCode", input.supplierCode);
  return params.toString();
}

function ReportingFilterBar({
  range,
  setRange,
  customFrom,
  setCustomFrom,
  customTo,
  setCustomTo,
  facilityWhId,
  setFacilityWhId,
  supplierCode,
  setSupplierCode,
  facilities,
  suppliers,
}: {
  range: ReportRange;
  setRange: (r: ReportRange) => void;
  customFrom: string;
  setCustomFrom: (v: string) => void;
  customTo: string;
  setCustomTo: (v: string) => void;
  facilityWhId: string;
  setFacilityWhId: (v: string) => void;
  supplierCode: string;
  setSupplierCode: (v: string) => void;
  facilities: Array<{ whId: number; name: string }>;
  suppliers: Array<{ code: string; name: string }>;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 pt-1 print:hidden">
      <div className="flex items-center gap-2">
        <span className="text-xs font-medium text-muted-foreground">Period</span>
        <Select value={range} onValueChange={(v) => setRange(v as ReportRange)}>
          <SelectTrigger className="w-[155px] rounded-lg h-9" data-testid="select-reporting-range">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {RANGE_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {range === "custom" && (
        <div className="flex items-center gap-2">
          <Input
            type="date"
            value={customFrom}
            onChange={(e) => setCustomFrom(e.target.value)}
            className="h-9 w-[145px] rounded-lg"
            data-testid="input-reporting-from"
          />
          <span className="text-xs text-muted-foreground">to</span>
          <Input
            type="date"
            value={customTo}
            onChange={(e) => setCustomTo(e.target.value)}
            className="h-9 w-[145px] rounded-lg"
            data-testid="input-reporting-to"
          />
        </div>
      )}

      <div className="flex items-center gap-2">
        <span className="text-xs font-medium text-muted-foreground">Facility</span>
        <Select value={facilityWhId} onValueChange={setFacilityWhId}>
          <SelectTrigger className="w-[195px] rounded-lg h-9" data-testid="select-reporting-facility">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Facilities</SelectItem>
            {facilities.map((f) => (
              <SelectItem key={f.whId} value={String(f.whId)}>
                {f.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex items-center gap-2">
        <span className="text-xs font-medium text-muted-foreground">Supplier</span>
        <Select value={supplierCode} onValueChange={setSupplierCode}>
          <SelectTrigger className="w-[195px] rounded-lg h-9" data-testid="select-reporting-supplier">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Suppliers</SelectItem>
            {suppliers.map((s) => (
              <SelectItem key={s.code} value={s.code}>
                {s.name} ({s.code})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {(facilityWhId !== "all" || supplierCode !== "all") && (
        <Button
          variant="ghost"
          size="sm"
          className="text-xs h-9"
          onClick={() => {
            setFacilityWhId("all");
            setSupplierCode("all");
          }}
        >
          Reset filters
        </Button>
      )}
    </div>
  );
}

function rankBadgeClass(rank: number): string {
  if (rank === 1) return "bg-amber-100 text-amber-800 border-amber-300";
  if (rank === 2) return "bg-slate-100 text-slate-700 border-slate-300";
  if (rank === 3) return "bg-orange-100 text-orange-800 border-orange-300";
  return "bg-secondary text-muted-foreground border-border";
}

function formatTeamCoverageText(summary: BusinessReportResponse["sales"]["teamSummary"]): string {
  if (summary.teamRemainingRevenueGoal === 0) return "Quota Met";
  if (summary.teamPipelineCoverage === null) return "—";
  return `${summary.teamPipelineCoverage.toFixed(2).replace(/\.00$/, ".0")}x`;
}

function formatTeamPipeNote(summary: BusinessReportResponse["sales"]["teamSummary"]): string {
  if (summary.teamPipelineGap !== null && summary.teamPipelineGap > 0) {
    return `+${money(summary.teamPipelineGap)} needed for 3.0x`;
  }
  if (summary.teamRemainingRevenueGoal !== null) {
    return `${money(summary.teamOpenPipeline)} open pipe`;
  }
  return "Set rep revenue goal";
}

function formatTeamDealSummary(summary: BusinessReportResponse["sales"]["teamSummary"]): { value: number; note: string } {
  if (summary.teamAvgDealSize > 0) return { value: summary.teamAvgDealSize, note: "Mean closed deal size" };
  if (summary.teamAvgOpenQuoteSize > 0) return { value: summary.teamAvgOpenQuoteSize, note: "Mean open quote size" };
  return { value: 0, note: "No deals yet" };
}

function TeamSalesSummaryCards({
  summary,
}: {
  summary: BusinessReportResponse["sales"]["teamSummary"];
}) {
  const goalPct = summary.teamRevenueGoalProgressPct ?? 0;
  const coverageText = formatTeamCoverageText(summary);
  const coverageHealthy =
    summary.teamRemainingRevenueGoal === 0 || (summary.teamPipelineCoverage ?? 0) >= 3;
  const deal = formatTeamDealSummary(summary);
  const quoteAge = summary.teamAvgOpenQuoteAgeDays !== null ? `${summary.teamAvgOpenQuoteAgeDays.toFixed(1)}d` : "—";
  const invoiceAge = summary.teamAvgOpenInvoiceAgeDays !== null ? `${summary.teamAvgOpenInvoiceAgeDays.toFixed(1)}d` : "—";

  return (
    <section className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3" data-testid="section-team-sales-kpis">
      <div className="bg-card border border-border rounded-xl p-4">
        <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Team Win Rate</div>
        <div className="mt-1.5 text-2xl font-bold tnum">{summary.teamWinRatePct.toFixed(1)}%</div>
        <div className="mt-1 text-[11px] text-muted-foreground">Won share of decided deals</div>
      </div>

      <div className="bg-card border border-border rounded-xl p-4">
        <div className="flex items-center justify-between gap-1">
          <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Team Revenue Goal</span>
          {summary.teamRevenueGoalProgressPct !== null && (
            <span className="text-[11px] font-mono font-semibold text-primary">{goalPct.toFixed(0)}%</span>
          )}
        </div>
        <div className="mt-1.5 text-xl font-bold tnum">
          {summary.teamRevenueGoal !== null ? money(summary.teamRevenueActual) : "Not set"}
        </div>
        <div className="mt-1 text-[11px] text-muted-foreground">
          {summary.teamRevenueGoal !== null
            ? `of ${money(summary.teamRevenueGoal)} team target`
            : "Set rep KPI goals to track"}
        </div>
        {summary.teamRevenueGoal !== null && (
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
            <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${Math.min(100, goalPct)}%` }} />
          </div>
        )}
      </div>

      <div className="bg-card border border-border rounded-xl p-4">
        <div className="flex items-center justify-between gap-1">
          <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Team Pipe Coverage</span>
          {summary.teamRemainingRevenueGoal !== null && (
            <span
              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                coverageHealthy ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800"
              }`}
            >
              {coverageHealthy ? "Healthy" : "Build Pipe"}
            </span>
          )}
        </div>
        <div className="mt-1.5 text-2xl font-bold tnum">{coverageText}</div>
        <div className="mt-1 text-[11px] text-muted-foreground">{formatTeamPipeNote(summary)}</div>
      </div>

      <div className="bg-card border border-border rounded-xl p-4">
        <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Team Avg Deal Size</div>
        <div className="mt-1.5 text-2xl font-bold tnum">{money(deal.value)}</div>
        <div className="mt-1 text-[11px] text-muted-foreground">{deal.note}</div>
      </div>

      <div className="bg-card border border-border rounded-xl p-4">
        <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Team Avg Quote Age</div>
        <div className="mt-1.5 text-2xl font-bold tnum">{quoteAge}</div>
        <div className="mt-1 text-[11px] text-muted-foreground">Across active open quotes</div>
      </div>

      <div className="bg-card border border-border rounded-xl p-4">
        <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Team Avg Invoice Age</div>
        <div className="mt-1.5 text-2xl font-bold tnum">{invoiceAge}</div>
        <div className="mt-1 text-[11px] text-muted-foreground">Across active unpaid invoices</div>
      </div>
    </section>
  );
}

function ReportingSalesTab({
  data,
  downloadCsv,
}: {
  data: BusinessReportResponse;
  downloadCsv: (section: ExportSection) => void;
}) {
  return (
    <TabsContent value="sales" className="space-y-5">
      <TeamSalesSummaryCards summary={data.sales.teamSummary} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="bg-card border border-border rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold">Rep Revenue vs. Open Pipeline</h3>
              <p className="text-xs text-muted-foreground">Top sales representatives by booked and pending value</p>
            </div>
            <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => downloadCsv("sales-reps")}>
              <Download className="w-3.5 h-3.5" />
              Reps CSV
            </Button>
          </div>
          {data.sales.salesReps.length === 0 ? (
            <EmptyChart text="No sales rep activity in this window." />
          ) : (
            <div className="h-[250px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.sales.salesReps.slice(0, 8)}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="initials" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `$${num(v)}`} />
                  <Tooltip formatter={(value: number) => money(value)} />
                  <Legend />
                  <Bar dataKey="collectedRevenue" name="Collected Revenue" fill="#10B981" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="openPipeline" name="Open Pipeline" fill="#0EA5E9" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="bg-card border border-border rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold">Revenue by Client Segment</h3>
              <p className="text-xs text-muted-foreground">Performance across architect, fabricator, designer, and builder tags</p>
            </div>
            <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => downloadCsv("clients")}>
              <Download className="w-3.5 h-3.5" />
              Clients CSV
            </Button>
          </div>
          {data.sales.clientSegments.length === 0 ? (
            <EmptyChart text="No client segment data in this window." />
          ) : (
            <div className="h-[250px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.sales.clientSegments} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis type="number" tick={{ fontSize: 11 }} tickFormatter={(v) => `$${num(v)}`} />
                  <YAxis dataKey="segment" type="category" width={92} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(value: number) => money(value)} />
                  <Legend />
                  <Bar dataKey="revenue" name="Collected" fill="#DF3E2E" radius={[0, 4, 4, 0]} />
                  <Bar dataKey="pipeline" name="Open Pipeline" fill="#F59E0B" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      </div>

      <section className="bg-card border border-border rounded-xl p-5">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Users className="w-4 h-4 text-primary" />
            Sales Representative Leaderboard
          </h3>
          <span className="text-xs text-muted-foreground">{data.sales.salesReps.length} active reps</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-xs text-muted-foreground">
                <th className="text-left py-2 pr-3 font-medium">Rank</th>
                <th className="text-left py-2 font-medium">Representative</th>
                <th className="text-right py-2 font-medium">Quotes</th>
                <th className="text-right py-2 font-medium">Paid</th>
                <th className="text-right py-2 font-medium">Open</th>
                <th className="text-right py-2 font-medium">Win Rate</th>
                <th className="text-right py-2 font-medium">Collected</th>
                <th className="text-right py-2 font-medium">Pipeline</th>
                <th className="text-right py-2 font-medium">Goal</th>
                <th className="text-right py-2 font-medium">Pipe Cov.</th>
                <th className="text-right py-2 font-medium">Avg Deal</th>
                <th className="text-right py-2 font-medium">Quote Age</th>
                <th className="text-right py-2 font-medium">Inv. Age</th>
              </tr>
            </thead>
            <tbody>
              {data.sales.salesReps.length === 0 ? (
                <tr>
                  <td colSpan={13} className="py-6 text-center text-xs text-muted-foreground">
                    No active sales representatives configured.
                  </td>
                </tr>
              ) : (
                data.sales.salesReps.map((rep) => (
                  <tr key={rep.repCode} className="border-b border-border/60 last:border-0">
                    <td className="py-2.5 pr-3">
                      <span className={`inline-flex items-center justify-center rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold ${rankBadgeClass(rep.rank)}`}>
                        #{rep.rank}
                      </span>
                    </td>
                    <td className="py-2.5">
                      <div className="font-medium">{rep.repName}</div>
                      <div className="text-[11px] font-mono text-muted-foreground">{rep.repCode}</div>
                    </td>
                    <td className="py-2.5 text-right tnum">{rep.totalQuotes}</td>
                    <td className="py-2.5 text-right tnum text-emerald-700 font-medium">{rep.paidDeals}</td>
                    <td className="py-2.5 text-right tnum">{rep.openQuotes}</td>
                    <td className="py-2.5 text-right tnum">{rep.winRatePct.toFixed(1)}%</td>
                    <td className="py-2.5 text-right tnum font-semibold">{money(rep.collectedRevenue)}</td>
                    <td className="py-2.5 text-right tnum text-muted-foreground">{money(rep.openPipeline)}</td>
                    <td className="py-2.5 text-right tnum text-muted-foreground">
                      {rep.revenueGoal !== null ? money(rep.revenueGoal) : "—"}
                    </td>
                    <td className="py-2.5 text-right tnum font-mono">
                      {rep.remainingRevenueGoal === 0
                        ? "Met"
                        : rep.pipelineCoverage !== null
                          ? `${rep.pipelineCoverage.toFixed(2).replace(/\.00$/, ".0")}x`
                          : "—"}
                    </td>
                    <td className="py-2.5 text-right tnum">{money(rep.avgDealSize)}</td>
                    <td className="py-2.5 text-right tnum">
                      {rep.avgOpenQuoteAgeDays !== null ? `${rep.avgOpenQuoteAgeDays.toFixed(1)}d` : "—"}
                    </td>
                    <td className="py-2.5 text-right tnum">
                      {rep.avgOpenInvoiceAgeDays !== null ? `${rep.avgOpenInvoiceAgeDays.toFixed(1)}d` : "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="bg-card border border-border rounded-xl p-5">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold">Top Clients by Revenue &amp; Pipeline</h3>
          <span className="text-xs text-muted-foreground">Top {data.sales.topClients.length} accounts</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-xs text-muted-foreground">
                <th className="text-left py-2 font-medium">Client</th>
                <th className="text-left py-2 font-medium">Segments</th>
                <th className="text-right py-2 font-medium">Quotes</th>
                <th className="text-right py-2 font-medium">Paid Deals</th>
                <th className="text-right py-2 font-medium">Collected Revenue</th>
                <th className="text-right py-2 font-medium">Open Pipeline</th>
                <th className="text-right py-2 font-medium">Avg Deal</th>
              </tr>
            </thead>
            <tbody>
              {data.sales.topClients.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-xs text-muted-foreground">
                    No client quotes recorded in this period.
                  </td>
                </tr>
              ) : (
                data.sales.topClients.map((client) => (
                  <tr key={client.clientName} className="border-b border-border/60 last:border-0">
                    <td className="py-2.5 font-medium">{client.clientName}</td>
                    <td className="py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {client.tags.length === 0 ? (
                          <span className="text-xs text-muted-foreground">—</span>
                        ) : (
                          client.tags.map((t) => (
                            <Badge key={t} variant="secondary" className="text-[10.5px] capitalize">
                              {t}
                            </Badge>
                          ))
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 text-right tnum">{client.quoteCount}</td>
                    <td className="py-2.5 text-right tnum">{client.paidDeals}</td>
                    <td className="py-2.5 text-right tnum font-semibold">{money(client.collectedRevenue)}</td>
                    <td className="py-2.5 text-right tnum text-muted-foreground">{money(client.openPipeline)}</td>
                    <td className="py-2.5 text-right tnum">{money(client.avgDealSize)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </TabsContent>
  );
}

function ReportingInventoryTab({
  data,
  speciesSearch,
  setSpeciesSearch,
  filteredSpecies,
  downloadCsv,
}: {
  data: BusinessReportResponse;
  speciesSearch: string;
  setSpeciesSearch: (v: string) => void;
  filteredSpecies: BusinessReportResponse["inventory"]["topSpecies"];
  downloadCsv: (section: ExportSection) => void;
}) {
  return (
    <TabsContent value="inventory" className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Tile tone="mint" label="On-Hand Slabs" value={num(data.executive.onHandSlabsCount)} />
        <Tile tone="teal" label="On-Hand Sq Ft" value={num(data.executive.onHandSqFt, 1)} />
        <Tile tone="green" label="Retail Available" value={num(data.executive.availableShowroomSlabs)} />
        <Tile tone="lavender" label="Locked in Quotes" value={num(data.executive.lockedSlabsCount)} />
        <Tile
          tone="amber"
          label="90+ Day Aging"
          value={num(data.inventory.agingBuckets.find((b) => b.key === "90+")?.slabCount ?? 0)}
          sub={money(data.inventory.agingBuckets.find((b) => b.key === "90+")?.estimatedValue ?? 0)}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="bg-card border border-border rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold">Inventory Aging Distribution</h3>
              <p className="text-xs text-muted-foreground">Unsold slabs grouped by days on hand</p>
            </div>
            <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => downloadCsv("aging")}>
              <Download className="w-3.5 h-3.5" />
              Aging CSV
            </Button>
          </div>
          <div className="h-[250px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.inventory.agingBuckets}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis yAxisId="left" tick={{ fontSize: 11 }} />
                <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11 }} tickFormatter={(v) => `$${num(v)}`} />
                <Tooltip
                  formatter={(value: number, name: string) =>
                    name === "Est. Value" ? money(value) : num(value)
                  }
                />
                <Legend />
                <Bar yAxisId="left" dataKey="slabCount" name="Slabs" fill="#0EA5E9" radius={[4, 4, 0, 0]} />
                <Bar yAxisId="right" dataKey="estimatedValue" name="Est. Value" fill="#F59E0B" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="bg-card border border-border rounded-xl p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold">Stone Class Valuation &amp; Sell-Through</h3>
            <p className="text-xs text-muted-foreground">On-hand retail value by stone class</p>
          </div>
          {data.inventory.stoneClassMix.length === 0 ? (
            <EmptyChart text="No stone class inventory matches the current filters." />
          ) : (
            <div className="h-[250px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.inventory.stoneClassMix}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="stoneClass" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `$${num(v)}`} />
                  <Tooltip formatter={(value: number) => money(value)} />
                  <Bar dataKey="onHandValue" name="On-Hand Value" fill="#10B981" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      </div>

      <section className="bg-card border border-border rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h3 className="text-sm font-semibold">Inventory Valuation by Species &amp; Finish</h3>
            <p className="text-xs text-muted-foreground">Ranked by estimated on-hand retail value</p>
          </div>
          <div className="relative w-[220px]">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
            <Input
              value={speciesSearch}
              onChange={(e) => setSpeciesSearch(e.target.value)}
              placeholder="Filter species or class..."
              className="pl-8 h-8 text-xs rounded-lg"
            />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-xs text-muted-foreground">
                <th className="text-left py-2 font-medium">Species</th>
                <th className="text-left py-2 font-medium">Class / Finish</th>
                <th className="text-right py-2 font-medium">On-Hand</th>
                <th className="text-right py-2 font-medium">Sold</th>
                <th className="text-right py-2 font-medium">On-Hand Sq Ft</th>
                <th className="text-right py-2 font-medium">Avg $/SqFt</th>
                <th className="text-right py-2 font-medium">On-Hand Value</th>
                <th className="text-right py-2 font-medium">Sell-Through</th>
              </tr>
            </thead>
            <tbody>
              {filteredSpecies.map((sp) => (
                <tr key={`${sp.species}-${sp.finish}`} className="border-b border-border/60 last:border-0">
                  <td className="py-2.5 font-medium">{sp.species}</td>
                  <td className="py-2.5 text-xs text-muted-foreground">{sp.stoneClass} · {sp.finish}</td>
                  <td className="py-2.5 text-right tnum">{num(sp.onHandSlabs)}</td>
                  <td className="py-2.5 text-right tnum text-emerald-700">{num(sp.soldSlabs)}</td>
                  <td className="py-2.5 text-right tnum">{num(sp.onHandSqFt, 1)}</td>
                  <td className="py-2.5 text-right tnum">{money(sp.avgPricePerSqFt)}</td>
                  <td className="py-2.5 text-right tnum font-semibold">{money(sp.onHandValue)}</td>
                  <td className="py-2.5 text-right tnum">{sp.sellThroughPct.toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="bg-card border border-border rounded-xl p-5">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-500" />
            Oldest On-Hand Slabs (Aging Watchlist)
          </h3>
          <span className="text-xs text-muted-foreground">Top 25 longest-held unsold slabs</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-xs text-muted-foreground">
                <th className="text-left py-2 font-medium">Slab ID</th>
                <th className="text-left py-2 font-medium">Species</th>
                <th className="text-left py-2 font-medium">Facility / Den</th>
                <th className="text-right py-2 font-medium">Sq Ft</th>
                <th className="text-right py-2 font-medium">Est. Value</th>
                <th className="text-right py-2 font-medium">Days On Hand</th>
                <th className="text-right py-2 font-medium">Quote Status</th>
              </tr>
            </thead>
            <tbody>
              {data.inventory.slowMovingSlabs.map((slab) => (
                <tr key={slab.id} className="border-b border-border/60 last:border-0">
                  <td className="py-2 font-mono text-xs">
                    <Link href={`/slabs/${slab.id}`} className="text-primary hover:underline font-medium">
                      {slab.qbrSlabId}
                    </Link>
                  </td>
                  <td className="py-2">
                    <div className="font-medium text-xs">{slab.species}</div>
                    <div className="text-[11px] text-muted-foreground">{slab.stoneClass}</div>
                  </td>
                  <td className="py-2 font-mono text-xs">{slab.facilityCode} · {slab.denCode}</td>
                  <td className="py-2 text-right tnum text-xs">{num(slab.sqFt, 1)}</td>
                  <td className="py-2 text-right tnum text-xs font-semibold">{money(slab.estimatedValue)}</td>
                  <td className="py-2 text-right tnum">
                    <Badge variant={slab.daysOnHand >= 90 ? "destructive" : slab.daysOnHand >= 60 ? "secondary" : "outline"} className="text-[11px]">
                      {slab.daysOnHand}d
                    </Badge>
                  </td>
                  <td className="py-2 text-right text-xs">
                    {slab.lockedInQuote ? (
                      <Badge variant="secondary" className="text-[10.5px]">Locked</Badge>
                    ) : (
                      <span className="text-muted-foreground">Available</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </TabsContent>
  );
}

export default function ReportingPage() {
  const [range, setRange] = useState<ReportRange>("90d");
  const [customFrom, setCustomFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [customTo, setCustomTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [facilityWhId, setFacilityWhId] = useState<string>("all");
  const [supplierCode, setSupplierCode] = useState<string>("all");
  const [activeTab, setActiveTab] = useState<string>("executive");
  const [speciesSearch, setSpeciesSearch] = useState("");
  const [supplierSearch, setSupplierSearch] = useState("");

  const queryString = useMemo(
    () => buildReportingQueryString({ range, customFrom, customTo, facilityWhId, supplierCode }),
    [range, customFrom, customTo, facilityWhId, supplierCode],
  );

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery<BusinessReportResponse>({
    queryKey: ["business-reporting", queryString],
    queryFn: async () => {
      const res = await fetch(apiUrl(`/api/reporting/overview?${queryString}`), {
        credentials: "include",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Failed to load report (${res.status})`);
      }
      return res.json();
    },
  });

  const downloadCsv = (section: ExportSection) => {
    const url = apiUrl(`/api/reporting/export?section=${section}&${queryString}`);
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const filteredSpecies = useMemo(() => {
    if (!data) return [];
    const q = speciesSearch.trim().toLowerCase();
    if (!q) return data.inventory.topSpecies;
    return data.inventory.topSpecies.filter(
      (s) =>
        s.species.toLowerCase().includes(q) ||
        s.stoneClass.toLowerCase().includes(q) ||
        s.finish.toLowerCase().includes(q),
    );
  }, [data, speciesSearch]);

  const filteredSuppliers = useMemo(() => {
    if (!data) return [];
    const q = supplierSearch.trim().toLowerCase();
    if (!q) return data.suppliers.scorecard;
    return data.suppliers.scorecard.filter(
      (s) =>
        s.supplierName.toLowerCase().includes(q) ||
        s.supplierCode.toLowerCase().includes(q) ||
        (s.country ?? "").toLowerCase().includes(q),
    );
  }, [data, supplierSearch]);

  if (isError) {
    return <ErrorState onRetry={() => refetch()} msg={errMsg(error)} />;
  }

  return (
    <div className="space-y-6 pb-8">
      <section className="bg-card border border-border rounded-xl p-5 rise">
        <PageHeader
          icon={BarChart3}
          title="Business Reporting"
          kicker={
            data
              ? `${data.organizationName} · ${data.window.label} · Live multi-tenant operational analytics`
              : "Executive revenue, inventory valuation, supplier performance, and warehouse velocity"
          }
        >
          <Button
            variant="outline"
            size="sm"
            className="rounded-lg"
            onClick={() => refetch()}
            disabled={isFetching}
            data-testid="button-reporting-refresh"
          >
            <RefreshCw className={`w-4 h-4 ${isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="rounded-lg"
            onClick={() => downloadCsv(TAB_DEFAULT_EXPORT[activeTab] ?? "executive")}
            data-testid="button-reporting-export-csv"
          >
            <Download className="w-4 h-4" />
            Export CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="rounded-lg print:hidden"
            onClick={() => window.print()}
            data-testid="button-reporting-print"
          >
            <Printer className="w-4 h-4" />
            Print
          </Button>
        </PageHeader>

        <ReportingFilterBar
          range={range}
          setRange={setRange}
          customFrom={customFrom}
          setCustomFrom={setCustomFrom}
          customTo={customTo}
          setCustomTo={setCustomTo}
          facilityWhId={facilityWhId}
          setFacilityWhId={setFacilityWhId}
          supplierCode={supplierCode}
          setSupplierCode={setSupplierCode}
          facilities={data?.filterOptions.facilities ?? []}
          suppliers={data?.filterOptions.suppliers ?? []}
        />
      </section>

      {isLoading || !data ? (
        <section className="bg-card border border-border rounded-xl p-5">
          <TableSkeleton rows={6} />
        </section>
      ) : (
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-5">
          <TabsList className="bg-card border border-border p-1 rounded-xl flex flex-wrap h-auto gap-1 print:hidden">
            <TabsTrigger value="executive" className="rounded-lg" data-testid="tab-reporting-executive">
              Executive Overview
            </TabsTrigger>
            <TabsTrigger value="sales" className="rounded-lg" data-testid="tab-reporting-sales">
              Sales &amp; Reps
            </TabsTrigger>
            <TabsTrigger value="inventory" className="rounded-lg" data-testid="tab-reporting-inventory">
              Inventory &amp; Aging
            </TabsTrigger>
            <TabsTrigger value="suppliers" className="rounded-lg" data-testid="tab-reporting-suppliers">
              Suppliers &amp; Landed Value
            </TabsTrigger>
            <TabsTrigger value="operations" className="rounded-lg" data-testid="tab-reporting-operations">
              Operations &amp; Velocity
            </TabsTrigger>
          </TabsList>

          {/* TAB 1: EXECUTIVE OVERVIEW */}
          <TabsContent value="executive" className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
              <Tile
                tone="green"
                icon={DollarSign}
                label="Collected Revenue"
                value={money(data.executive.collectedRevenue)}
                testId="kpi-collected-revenue"
              >
                <div className="mt-1.5 flex items-center justify-between gap-1 text-[11px] text-muted-foreground">
                  <span>{data.executive.paidDealsCount} paid deals</span>
                  <DeltaPill value={data.executive.collectedRevenueDeltaPct} />
                </div>
              </Tile>

              <Tile
                tone="lavender"
                icon={TrendingUp}
                label="Open Pipeline"
                value={money(data.executive.openPipelineValue)}
                testId="kpi-open-pipeline"
              >
                <div className="mt-1.5 flex items-center justify-between gap-1 text-[11px] text-muted-foreground">
                  <span>{data.executive.openQuotesCount} active quotes</span>
                  <DeltaPill value={data.executive.openPipelineDeltaPct} />
                </div>
              </Tile>

              <Tile
                tone="rose"
                icon={CheckCircle2}
                label="Quote Conversion"
                value={`${data.executive.conversionRatePct.toFixed(1)}%`}
                testId="kpi-conversion-rate"
              >
                <div className="mt-1.5 flex items-center justify-between gap-1 text-[11px] text-muted-foreground">
                  <span>{data.executive.winRateVsDecidedPct.toFixed(0)}% win vs lost</span>
                  <DeltaPill value={data.executive.conversionDeltaPts} suffix=" pts" />
                </div>
              </Tile>

              <Tile
                tone="mint"
                icon={Layers}
                label="Inventory Retail Value"
                value={money(data.executive.inventoryRetailValue)}
                testId="kpi-inventory-value"
              >
                <div className="mt-1.5 text-[11px] text-muted-foreground">
                  {num(data.executive.onHandSlabsCount)} slabs · {num(data.executive.onHandSqFt)} sq ft
                </div>
              </Tile>

              <Tile
                tone="amber"
                icon={Clock}
                label="Avg Deal & Cycle"
                value={money(data.executive.avgDealSize)}
                testId="kpi-avg-deal"
              >
                <div className="mt-1.5 text-[11px] text-muted-foreground">
                  Avg {data.executive.avgDaysToClose.toFixed(1)} days to close
                </div>
              </Tile>

              <Tile
                tone="teal"
                icon={Activity}
                label="Movement Velocity"
                value={num(data.executive.movementsCount)}
                testId="kpi-movement-velocity"
              >
                <div className="mt-1.5 flex items-center justify-between gap-1 text-[11px] text-muted-foreground">
                  <span>{data.executive.qaRatePct.toFixed(0)}% QA</span>
                  <DeltaPill value={data.executive.movementsDeltaPct} />
                </div>
              </Tile>
            </div>

            {/* Revenue & Pipeline Trend + Quote Funnel */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <section className="lg:col-span-2 bg-card border border-border rounded-xl p-5">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h3 className="text-sm font-semibold">Revenue vs. Pipeline Trend</h3>
                    <p className="text-xs text-muted-foreground">
                      Collected revenue compared with new pipeline created ({data.window.bucketMode} buckets)
                    </p>
                  </div>
                  <Badge variant="outline" className="text-[11px]">
                    Net: {money(data.executive.netCollectedRevenue)}
                  </Badge>
                </div>
                {data.sales.revenueTrend.length === 0 ? (
                  <EmptyChart text="No quote or payment activity in this reporting window." />
                ) : (
                  <div className="h-[270px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={data.sales.revenueTrend}>
                        <defs>
                          <linearGradient id="revFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#10B981" stopOpacity={0.35} />
                            <stop offset="95%" stopColor="#10B981" stopOpacity={0.02} />
                          </linearGradient>
                          <linearGradient id="pipeFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#0EA5E9" stopOpacity={0.25} />
                            <stop offset="95%" stopColor="#0EA5E9" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                        <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `$${num(v)}`} />
                        <Tooltip formatter={(value: number) => money(value)} />
                        <Legend />
                        <Area
                          type="monotone"
                          dataKey="pipelineCreated"
                          name="Pipeline Created"
                          stroke="#0EA5E9"
                          fill="url(#pipeFill)"
                          strokeWidth={2}
                        />
                        <Area
                          type="monotone"
                          dataKey="collectedRevenue"
                          name="Collected Revenue"
                          stroke="#10B981"
                          fill="url(#revFill)"
                          strokeWidth={2}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </section>

              <section className="bg-card border border-border rounded-xl p-5">
                <div className="mb-4">
                  <h3 className="text-sm font-semibold">Quote Conversion Funnel</h3>
                  <p className="text-xs text-muted-foreground">
                    {num(data.executive.totalQuotes)} quotes created in {data.window.label}
                  </p>
                </div>
                <div className="space-y-3">
                  {data.sales.quoteFunnel.map((stage, i) => (
                    <div key={stage.key} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-foreground">{stage.label}</span>
                        <span className="tnum text-muted-foreground">
                          <strong className="text-foreground">{stage.count}</strong> ({stage.sharePct}%) · {money(stage.value)}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-secondary overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{
                            width: `${Math.min(100, stage.sharePct)}%`,
                            backgroundColor: CHART_PALETTE[i % CHART_PALETTE.length],
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-5 pt-4 border-t border-border grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <div className="text-muted-foreground">Discounts Granted</div>
                    <div className="font-semibold text-sm tnum mt-0.5">
                      {money(data.executive.discountsGranted)} ({data.executive.discountRatePct}%)
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">Landed Spend (Period)</div>
                    <div className="font-semibold text-sm tnum mt-0.5">
                      {money(data.executive.landedSpendPeriod)}
                    </div>
                  </div>
                </div>
              </section>
            </div>

            {/* Facility Valuation Distribution */}
            <section className="bg-card border border-border rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-sm font-semibold">Inventory Valuation by Facility</h3>
                  <p className="text-xs text-muted-foreground">
                    Live slab count, square footage, and retail value across OTW, Warehouse, Retail Storefront, and Sold
                  </p>
                </div>
                <Badge variant="secondary" className="text-xs">
                  {num(data.executive.availableShowroomSlabs)} available in retail · {num(data.executive.lockedSlabsCount)} locked
                </Badge>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-center">
                <div className="h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={data.inventory.facilityBreakdown.filter((f) => f.slabCount > 0)}
                        dataKey="slabCount"
                        nameKey="code"
                        cx="50%"
                        cy="50%"
                        innerRadius={52}
                        outerRadius={82}
                        paddingAngle={2}
                      >
                        {data.inventory.facilityBreakdown
                          .filter((f) => f.slabCount > 0)
                          .map((entry, idx) => (
                            <Cell key={entry.whId} fill={CHART_PALETTE[idx % CHART_PALETTE.length]} />
                          ))}
                      </Pie>
                      <Tooltip formatter={(v: number) => `${num(v)} slabs`} />
                      <Legend />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="lg:col-span-2 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-xs text-muted-foreground">
                        <th className="text-left py-2 font-medium">Facility</th>
                        <th className="text-right py-2 font-medium">Slabs</th>
                        <th className="text-right py-2 font-medium">Share</th>
                        <th className="text-right py-2 font-medium">Total Sq Ft</th>
                        <th className="text-right py-2 font-medium">Est. Retail Value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.inventory.facilityBreakdown.map((fac) => (
                        <tr key={fac.whId} className="border-b border-border/60 last:border-0">
                          <td className="py-2.5 font-medium">{fac.name}</td>
                          <td className="py-2.5 text-right tnum">{num(fac.slabCount)}</td>
                          <td className="py-2.5 text-right tnum text-muted-foreground">{fac.sharePct}%</td>
                          <td className="py-2.5 text-right tnum">{num(fac.sqFt, 1)}</td>
                          <td className="py-2.5 text-right tnum font-semibold">{money(fac.estimatedValue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          </TabsContent>

          <ReportingSalesTab data={data} downloadCsv={downloadCsv} />
          <ReportingInventoryTab
            data={data}
            speciesSearch={speciesSearch}
            setSpeciesSearch={setSpeciesSearch}
            filteredSpecies={filteredSpecies}
            downloadCsv={downloadCsv}
          />

          {/* TAB 4: SUPPLIERS & LANDED VALUE */}
          <TabsContent value="suppliers" className="space-y-5">
            <section className="bg-card border border-border rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-sm font-semibold">Landed Invoice Spend vs. Estimated Retail Value</h3>
                  <p className="text-xs text-muted-foreground">
                    Top suppliers comparing invoiced landed spend against retail slab valuation
                  </p>
                </div>
                <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => downloadCsv("suppliers")}>
                  <Download className="w-3.5 h-3.5" />
                  Suppliers CSV
                </Button>
              </div>
              {data.suppliers.scorecard.length === 0 ? (
                <EmptyChart text="No supplier records found." />
              ) : (
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.suppliers.scorecard.slice(0, 10)}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                      <XAxis dataKey="supplierCode" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `$${num(v)}`} />
                      <Tooltip formatter={(value: number) => money(value)} />
                      <Legend />
                      <Bar dataKey="landedSpend" name="Landed Spend" fill="#6366F1" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="estimatedRetailValue" name="Est. Retail Value" fill="#10B981" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </section>

            <section className="bg-card border border-border rounded-xl p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <Boxes className="w-4 h-4 text-primary" />
                  Supplier Performance Scorecard
                </h3>
                <div className="relative w-[220px]">
                  <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
                  <Input
                    value={supplierSearch}
                    onChange={(e) => setSupplierSearch(e.target.value)}
                    placeholder="Filter suppliers..."
                    className="pl-8 h-8 text-xs rounded-lg"
                  />
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs text-muted-foreground">
                      <th className="text-left py-2 font-medium">Supplier</th>
                      <th className="text-right py-2 font-medium">Invoices</th>
                      <th className="text-right py-2 font-medium">Containers (OTW)</th>
                      <th className="text-right py-2 font-medium">Slabs (Sold)</th>
                      <th className="text-right py-2 font-medium">Total Sq Ft</th>
                      <th className="text-right py-2 font-medium">Landed Spend</th>
                      <th className="text-right py-2 font-medium">Est. Retail Value</th>
                      <th className="text-right py-2 font-medium">Multiple</th>
                      <th className="text-right py-2 font-medium">Sell-Through</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSuppliers.map((sup) => (
                      <tr key={sup.supplierCode} className="border-b border-border/60 last:border-0">
                        <td className="py-2.5">
                          <Link
                            href={`/suppliers/${encodeURIComponent(sup.supplierName)}`}
                            className="font-medium text-primary hover:underline"
                          >
                            {sup.supplierName}
                          </Link>
                          <div className="text-[11px] text-muted-foreground">
                            {sup.supplierCode}
                            {sup.country ? ` · ${sup.country}` : ""}
                          </div>
                        </td>
                        <td className="py-2.5 text-right tnum">{sup.invoiceCount}</td>
                        <td className="py-2.5 text-right tnum">
                          {sup.containerCount}{" "}
                          <span className="text-xs text-muted-foreground">({sup.otwContainerCount})</span>
                        </td>
                        <td className="py-2.5 text-right tnum">
                          {num(sup.totalSlabs)}{" "}
                          <span className="text-xs text-emerald-700">({num(sup.soldSlabs)})</span>
                        </td>
                        <td className="py-2.5 text-right tnum">{num(sup.totalSqFt, 1)}</td>
                        <td className="py-2.5 text-right tnum">{money(sup.landedSpend)}</td>
                        <td className="py-2.5 text-right tnum font-semibold">{money(sup.estimatedRetailValue)}</td>
                        <td className="py-2.5 text-right tnum">
                          {sup.retailMultiple != null ? `${sup.retailMultiple.toFixed(2)}x` : "—"}
                        </td>
                        <td className="py-2.5 text-right tnum">{sup.sellThroughPct.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </TabsContent>

          {/* TAB 5: OPERATIONS & VELOCITY */}
          <TabsContent value="operations" className="space-y-5">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Tile tone="teal" icon={Activity} label="Movement Memos" value={num(data.operations.totalMovements)} />
              <Tile tone="green" icon={CheckCircle2} label="QA Confirmed Rate" value={`${data.operations.qaRatePct.toFixed(1)}%`} />
              <Tile tone="rose" icon={RotateCcw} label="Rollback Rate" value={`${data.operations.rollbackRatePct.toFixed(1)}%`} sub={`${data.operations.rollbackCount} rollbacks`} />
              <Tile tone="lavender" icon={Ship} label="Active OTW Containers" value={num(data.operations.activeOtwContainers)} />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <section className="bg-card border border-border rounded-xl p-5">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h3 className="text-sm font-semibold">Movement Throughput Over Time</h3>
                    <p className="text-xs text-muted-foreground">1-3-7 Double Play Movement Memos (advances vs rollbacks)</p>
                  </div>
                  <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => downloadCsv("operations")}>
                    <Download className="w-3.5 h-3.5" />
                    Ops CSV
                  </Button>
                </div>
                {data.operations.movementTrend.length === 0 ? (
                  <EmptyChart text="No Movement Memos recorded in this window." />
                ) : (
                  <div className="h-[250px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.operations.movementTrend}>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                        <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Legend />
                        <Bar dataKey="advances" name="Advances" stackId="a" fill="#10B981" radius={[0, 0, 0, 0]} />
                        <Bar dataKey="rollbacks" name="Rollbacks" stackId="a" fill="#DF3E2E" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </section>

              <section className="bg-card border border-border rounded-xl p-5">
                <div className="mb-4">
                  <h3 className="text-sm font-semibold">Lifecycle Stage Distribution</h3>
                  <p className="text-xs text-muted-foreground">Current slab concentration across Den lifecycle stages</p>
                </div>
                {data.operations.stageDistribution.length === 0 ? (
                  <EmptyChart text="No active slabs found." />
                ) : (
                  <div className="h-[250px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.operations.stageDistribution}>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                        <XAxis dataKey="denPattern" tick={{ fontSize: 10 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip
                          labelFormatter={(label, payload) => {
                            const item = payload?.[0]?.payload as { label?: string; facilityCode?: string } | undefined;
                            return item ? `${label} · ${item.facilityCode} — ${item.label}` : String(label);
                          }}
                        />
                        <Bar dataKey="count" name="Slabs" fill="#0EA5E9" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </section>
            </div>

            <section className="bg-card border border-border rounded-xl p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold">Operator Activity &amp; QA Scorecard</h3>
                <span className="text-xs text-muted-foreground">
                  {data.operations.operatorVelocity.length} operators in {data.window.label}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs text-muted-foreground">
                      <th className="text-left py-2 font-medium">Operator</th>
                      <th className="text-right py-2 font-medium">Total Movements</th>
                      <th className="text-right py-2 font-medium">Rollbacks</th>
                      <th className="text-right py-2 font-medium">QA Confirmed Rate</th>
                      <th className="text-right py-2 font-medium">Rollback Rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.operations.operatorVelocity.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-xs text-muted-foreground">
                          No operator Movement Memos in this period.
                        </td>
                      </tr>
                    ) : (
                      data.operations.operatorVelocity.map((op) => (
                        <tr key={op.operatorCode} className="border-b border-border/60 last:border-0">
                          <td className="py-2.5">
                            <div className="font-medium">{op.operatorName}</div>
                            <div className="text-[11px] font-mono text-muted-foreground">{op.operatorCode}</div>
                          </td>
                          <td className="py-2.5 text-right tnum font-semibold">{num(op.movements)}</td>
                          <td className="py-2.5 text-right tnum">{num(op.rollbacks)}</td>
                          <td className="py-2.5 text-right tnum text-emerald-700">{op.qaConfirmedRatePct.toFixed(1)}%</td>
                          <td className="py-2.5 text-right tnum">{op.rollbackRatePct.toFixed(1)}%</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
