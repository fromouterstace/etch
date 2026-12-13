import { useState } from "react";
import { Plus, SlidersHorizontal, Sparkles, Target, Trash2, CheckCircle2 } from "lucide-react";
import type {
  SalesGoal,
  SalesGoalKpiKey,
  SalesGoalKpiTarget,
  SalesRepDashboardMetrics,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type KpiUnit = "currency" | "percent" | "count" | "multiple";

type KpiMeta = {
  kpi: SalesGoalKpiKey;
  label: string;
  unit: KpiUnit;
  defaultTarget: number;
  step: string;
  max?: number;
  readActual: (m: SalesRepDashboardMetrics) => number;
};

export const SALES_GOAL_KPI_CATALOG: KpiMeta[] = [
  {
    kpi: "closed_revenue",
    label: "Closed Revenue",
    unit: "currency",
    defaultTarget: 50000,
    step: "100",
    readActual: (m) => m.closedRevenue,
  },
  {
    kpi: "quoted_revenue",
    label: "Quoted Revenue",
    unit: "currency",
    defaultTarget: 75000,
    step: "100",
    readActual: (m) => m.quotedRevenue,
  },
  {
    kpi: "invoiced_revenue",
    label: "Invoiced Revenue",
    unit: "currency",
    defaultTarget: 60000,
    step: "100",
    readActual: (m) => m.invoicedRevenue,
  },
  {
    kpi: "win_percentage",
    label: "Win Percentage",
    unit: "percent",
    defaultTarget: 35,
    step: "0.5",
    max: 100,
    readActual: (m) => m.winPercentage,
  },
  {
    kpi: "quotes_count",
    label: "Number of Quotes",
    unit: "count",
    defaultTarget: 15,
    step: "1",
    readActual: (m) => m.quotesCount,
  },
  {
    kpi: "invoices_count",
    label: "Number of Invoices",
    unit: "count",
    defaultTarget: 8,
    step: "1",
    readActual: (m) => m.invoicesCount,
  },
  {
    kpi: "won_count",
    label: "Deals Won",
    unit: "count",
    defaultTarget: 6,
    step: "1",
    readActual: (m) => m.wonCount,
  },
  {
    kpi: "average_deal_size",
    label: "Average Deal Size",
    unit: "currency",
    defaultTarget: 8500,
    step: "100",
    readActual: (m) => m.averageDealSize,
  },
  {
    kpi: "pipeline_coverage",
    label: "Pipeline Coverage",
    unit: "multiple",
    defaultTarget: 3,
    step: "0.25",
    readActual: (m) => m.pipelineCoverage ?? 0,
  },
];

const KPI_META_MAP = new Map<SalesGoalKpiKey, KpiMeta>(
  SALES_GOAL_KPI_CATALOG.map((item) => [item.kpi, item]),
);

type DraftKpiRow = {
  kpi: SalesGoalKpiKey;
  target: string;
  label: string;
};

const GOAL_PRESETS: Array<{ name: string; items: Array<{ kpi: SalesGoalKpiKey; target: number }> }> = [
  {
    name: "Balanced Rep",
    items: [
      { kpi: "closed_revenue", target: 50000 },
      { kpi: "pipeline_coverage", target: 3 },
      { kpi: "win_percentage", target: 35 },
      { kpi: "quotes_count", target: 15 },
      { kpi: "invoices_count", target: 8 },
    ],
  },
  {
    name: "Pipeline Builder",
    items: [
      { kpi: "quoted_revenue", target: 75000 },
      { kpi: "pipeline_coverage", target: 3 },
      { kpi: "quotes_count", target: 20 },
      { kpi: "invoices_count", target: 10 },
    ],
  },
  {
    name: "Revenue & Efficiency",
    items: [
      { kpi: "closed_revenue", target: 50000 },
      { kpi: "win_percentage", target: 40 },
      { kpi: "average_deal_size", target: 8500 },
    ],
  },
  {
    name: "All 9 KPIs",
    items: SALES_GOAL_KPI_CATALOG.map((item) => ({ kpi: item.kpi, target: item.defaultTarget })),
  },
];

function formatKpiValue(value: number, unit: KpiUnit): string {
  if (unit === "currency") {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: value >= 1000 ? 0 : 2,
    }).format(value);
  }
  if (unit === "percent") return `${Number(value).toFixed(1)}%`;
  if (unit === "multiple") return `${Number(value).toFixed(2).replace(/\.00$/, ".0")}x`;
  return String(Math.round(value));
}

function formatRemaining(actual: number, target: number, unit: KpiUnit): string {
  if (target <= 0) return "Set a target above 0 to track progress.";
  const diff = target - actual;
  if (diff <= 0) return "Target reached for this period.";
  if (unit === "percent") return `${diff.toFixed(1)} pts to reach target`;
  if (unit === "multiple") return `${diff.toFixed(2)}x more coverage needed`;
  return `${formatKpiValue(diff, unit)} remaining to target`;
}

function resolveActiveTargets(goal: SalesGoal | null | undefined): SalesGoalKpiTarget[] {
  if (!goal) return [];
  if (goal.kpiTargets && goal.kpiTargets.length > 0) return goal.kpiTargets;
  if (goal.amount > 0) {
    return [{ kpi: "closed_revenue", target: goal.amount, label: null }];
  }
  return [];
}

function toDraftRows(targets: SalesGoalKpiTarget[]): DraftKpiRow[] {
  return targets.map((t) => ({
    kpi: t.kpi,
    target: String(t.target),
    label: t.label ?? "",
  }));
}

function KpiGoalCard({
  item,
  metrics,
}: {
  item: SalesGoalKpiTarget;
  metrics: SalesRepDashboardMetrics;
}) {
  const meta = KPI_META_MAP.get(item.kpi);
  if (!meta) return null;
  const actual = meta.readActual(metrics);
  const progress = item.target > 0 ? Math.min(100, (actual / item.target) * 100) : 0;
  const reached = item.target > 0 && actual >= item.target;
  const title = item.label?.trim() || meta.label;

  return (
    <div
      data-testid={`card-goal-kpi-${item.kpi}`}
      className="rounded-xl border border-[#dfe3da] bg-[#fffefa] p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6f7e75]">
            {title}
          </p>
          <p className="mt-1.5 font-mono text-lg font-semibold tracking-[-0.03em] text-[#233c33] tabular-nums">
            {formatKpiValue(actual, meta.unit)}{" "}
            <span className="text-xs font-normal text-[#7f8c84]">
              / {formatKpiValue(item.target, meta.unit)}
            </span>
          </p>
        </div>
        <span
          className={
            reached
              ? "inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-800"
              : "inline-flex items-center rounded-full border border-[#dce1d7] bg-[#f4f5ef] px-2 py-0.5 font-mono text-[11px] font-medium text-[#345c50]"
          }
        >
          {reached && <CheckCircle2 className="h-3 w-3" />}
          {item.target > 0 ? `${progress.toFixed(0)}%` : "—"}
        </span>
      </div>
      <div
        className="mt-3 h-2 overflow-hidden rounded-full bg-[#e6e9e1]"
        role="progressbar"
        aria-label={`${title} goal progress`}
        aria-valuenow={Math.round(progress)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={`h-full rounded-full transition-[width] duration-500 ${reached ? "bg-[#2f6f52]" : "bg-[#63816b]"}`}
          style={{ width: `${progress}%` }}
        />
      </div>
      <p className="mt-2 text-[11px] text-[#7a867e]">{formatRemaining(actual, item.target, meta.unit)}</p>
    </div>
  );
}

function GoalEditorPanel({
  monthLabel,
  draftRows,
  isPending,
  onAddKpi,
  onApplyPreset,
  onUpdateRow,
  onRemoveRow,
  onCancel,
  onSave,
}: {
  monthLabel: string;
  draftRows: DraftKpiRow[];
  isPending: boolean;
  onAddKpi: (kpi: SalesGoalKpiKey) => void;
  onApplyPreset: (items: Array<{ kpi: SalesGoalKpiKey; target: number }>) => void;
  onUpdateRow: (kpi: SalesGoalKpiKey, patch: Partial<DraftKpiRow>) => void;
  onRemoveRow: (kpi: SalesGoalKpiKey) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const activeSet = new Set(draftRows.map((r) => r.kpi));
  const addableKpis = SALES_GOAL_KPI_CATALOG.filter((item) => !activeSet.has(item.kpi));

  return (
    <div className="mt-5 space-y-4 border-t border-[#e5e7df] pt-5" data-testid="panel-goal-editor">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#5c6f64] mr-1">
            <Sparkles className="h-3.5 w-3.5 text-[#718a73]" /> Presets:
          </span>
          {GOAL_PRESETS.map((preset) => (
            <button
              key={preset.name}
              type="button"
              onClick={() => onApplyPreset(preset.items)}
              className="rounded-full border border-[#d6ddd4] bg-[#fffefa] px-2.5 py-1 text-[11px] font-medium text-[#345c50] hover:bg-[#eff3ec]"
            >
              {preset.name}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-[#7c8880]">Configure {monthLabel} KPI targets</span>
      </div>

      {draftRows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#d6ddd4] bg-[#fffefa] px-4 py-5 text-center text-xs text-[#79847d]">
          Pick a preset above or click any KPI below to add targets.
        </div>
      ) : (
        <div className="space-y-2.5">
          {draftRows.map((row) => {
            const meta = KPI_META_MAP.get(row.kpi);
            if (!meta) return null;
            const unitTag =
              meta.unit === "currency" ? "$" : meta.unit === "percent" ? "%" : meta.unit === "multiple" ? "x" : "#";
            return (
              <div
                key={row.kpi}
                data-testid={`editor-goal-row-${row.kpi}`}
                className="grid grid-cols-1 gap-2 rounded-xl border border-[#e2e5dd] bg-[#fffefa] p-3 sm:grid-cols-[1.2fr_1fr_1fr_auto] sm:items-center"
              >
                <div>
                  <div className="text-xs font-semibold text-[#233c33]">{meta.label}</div>
                  <div className="text-[10px] font-mono uppercase text-[#7f8c84]">{meta.unit}</div>
                </div>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs text-[#7c8980]">
                    {unitTag}
                  </span>
                  <Input
                    type="number"
                    min="0"
                    max={meta.max}
                    step={meta.step}
                    data-testid={`input-goal-target-${row.kpi}`}
                    aria-label={`${meta.label} target`}
                    value={row.target}
                    onChange={(e) => onUpdateRow(row.kpi, { target: e.target.value })}
                    className="h-9 border-[#d6ddd4] bg-white pl-7 font-mono text-xs tabular-nums"
                  />
                </div>
                <Input
                  type="text"
                  maxLength={60}
                  data-testid={`input-goal-label-${row.kpi}`}
                  aria-label={`${meta.label} custom label`}
                  value={row.label}
                  onChange={(e) => onUpdateRow(row.kpi, { label: e.target.value })}
                  placeholder={`Custom label (optional)`}
                  className="h-9 border-[#d6ddd4] bg-white text-xs"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  data-testid={`button-remove-goal-${row.kpi}`}
                  aria-label={`Remove ${meta.label} goal`}
                  onClick={() => onRemoveRow(row.kpi)}
                  className="h-9 w-9 text-[#7c8980] hover:text-destructive"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            );
          })}
        </div>
      )}

      {addableKpis.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-[#5c6f64] mr-1">Add KPI:</span>
          {addableKpis.map((item) => (
            <button
              key={item.kpi}
              type="button"
              data-testid={`button-add-kpi-${item.kpi}`}
              onClick={() => onAddKpi(item.kpi)}
              className="inline-flex items-center gap-1 rounded-full border border-dashed border-[#c9d3c6] bg-[#fffefa] px-2.5 py-1 text-[11px] font-medium text-[#2d4f43] hover:border-[#63816b] hover:bg-[#eff3ec]"
            >
              <Plus className="h-3 w-3" /> {item.label}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        <Button type="button" variant="outline" size="sm" onClick={onCancel} disabled={isPending}>
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          data-testid="button-save-monthly-goals"
          disabled={isPending}
          onClick={onSave}
          className="bg-[#233c33] text-white hover:bg-[#305044]"
        >
          {isPending ? "Saving…" : "Save KPI Goals"}
        </Button>
      </div>
    </div>
  );
}

export function SalesGoalsPanel({
  monthLabel,
  windowLabel,
  goal,
  metrics,
  canManageGoal,
  isPending,
  onSaveGoals,
}: {
  monthLabel: string;
  windowLabel: string;
  goal: SalesGoal | null | undefined;
  metrics: SalesRepDashboardMetrics;
  canManageGoal: boolean;
  isPending: boolean;
  onSaveGoals: (targets: SalesGoalKpiTarget[], onSaved: () => void) => void;
}) {
  const activeTargets = resolveActiveTargets(goal);
  const [editing, setEditing] = useState(false);
  const [draftRows, setDraftRows] = useState<DraftKpiRow[]>([]);

  const openEditor = () => {
    setDraftRows(
      activeTargets.length > 0
        ? toDraftRows(activeTargets)
        : [
            { kpi: "closed_revenue", target: "50000", label: "" },
            { kpi: "win_percentage", target: "35", label: "" },
            { kpi: "quotes_count", target: "15", label: "" },
            { kpi: "invoices_count", target: "8", label: "" },
          ],
    );
    setEditing(true);
  };

  const handleAddKpi = (kpi: SalesGoalKpiKey) => {
    const meta = KPI_META_MAP.get(kpi);
    if (!meta) return;
    setDraftRows((prev) => [...prev, { kpi, target: String(meta.defaultTarget), label: "" }]);
  };

  const handleApplyPreset = (items: Array<{ kpi: SalesGoalKpiKey; target: number }>) => {
    setDraftRows(items.map((item) => ({ kpi: item.kpi, target: String(item.target), label: "" })));
  };

  const handleUpdateRow = (kpi: SalesGoalKpiKey, patch: Partial<DraftKpiRow>) => {
    setDraftRows((prev) => prev.map((r) => (r.kpi === kpi ? { ...r, ...patch } : r)));
  };

  const handleRemoveRow = (kpi: SalesGoalKpiKey) => {
    setDraftRows((prev) => prev.filter((r) => r.kpi !== kpi));
  };

  const handleSave = () => {
    const parsed: SalesGoalKpiTarget[] = [];
    for (const row of draftRows) {
      const num = Number(row.target);
      if (!Number.isFinite(num) || num < 0) continue;
      parsed.push({
        kpi: row.kpi,
        target: Math.round(num * 100) / 100,
        label: row.label.trim() || null,
      });
    }
    onSaveGoals(parsed, () => setEditing(false));
  };

  return (
    <section
      data-testid="panel-monthly-goal"
      className="rounded-2xl border border-[#d9ded6] bg-[#fbfaf6] p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.15em] text-[#68786f]">
            <Target className="h-4 w-4 text-[#718a73]" aria-hidden="true" /> {monthLabel} Goals &amp; KPI Targets
          </p>
          <p className="mt-1 text-xs text-[#79847d]">
            {activeTargets.length > 0
              ? `Tracking ${activeTargets.length} custom KPI ${activeTargets.length === 1 ? "goal" : "goals"} · actuals shown for ${windowLabel}.`
              : `No KPI goals configured yet. Set targets across revenue, win %, quotes, invoices, and more.`}
          </p>
        </div>
        {canManageGoal && !editing && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="button-customize-goals"
            onClick={openEditor}
            className="border-[#cfd7cc] bg-[#fffefa] text-[#233c33] hover:bg-[#eff3ec]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 mr-1.5" />
            {activeTargets.length > 0 ? "Customize KPI Goals" : "Set KPI Goals"}
          </Button>
        )}
      </div>

      {activeTargets.length > 0 && !editing && (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {activeTargets.map((item) => (
            <KpiGoalCard key={item.kpi} item={item} metrics={metrics} />
          ))}
        </div>
      )}

      {editing && (
        <GoalEditorPanel
          monthLabel={monthLabel}
          draftRows={draftRows}
          isPending={isPending}
          onAddKpi={handleAddKpi}
          onApplyPreset={handleApplyPreset}
          onUpdateRow={handleUpdateRow}
          onRemoveRow={handleRemoveRow}
          onCancel={() => setEditing(false)}
          onSave={handleSave}
        />
      )}
    </section>
  );
}

function getCoverageStatusMeta(
  coverage: number | null,
  remainingQuota: number | null,
  targetMultiple: number,
): { label: string; badgeClass: string; barClass: string; fillPct: number } {
  if (remainingQuota === null) {
    return {
      label: "Set Revenue Goal",
      badgeClass: "border-[#d8dcd3] bg-[#f4f5ef] text-[#6d7a72]",
      barClass: "bg-[#c8d0c4]",
      fillPct: 0,
    };
  }
  if (remainingQuota === 0) {
    return {
      label: "Quota Met",
      badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-800",
      barClass: "bg-[#2f6f52]",
      fillPct: 100,
    };
  }
  const actual = coverage ?? 0;
  const ratio = targetMultiple > 0 ? actual / targetMultiple : 0;
  const fillPct = Math.min(100, Math.round(ratio * 100));
  if (ratio >= 1) {
    return {
      label: "Healthy Coverage",
      badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-800",
      barClass: "bg-[#2f6f52]",
      fillPct,
    };
  }
  if (ratio >= 0.5) {
    return {
      label: "Watch · Build Pipe",
      badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
      barClass: "bg-amber-500",
      fillPct,
    };
  }
  return {
    label: "At Risk · Low Pipe",
    badgeClass: "border-rose-200 bg-rose-50 text-rose-700",
    barClass: "bg-rose-500",
    fillPct,
  };
}

export function PipelineCoverageCard({
  goal,
  metrics,
  windowLabel,
}: {
  goal: SalesGoal | null | undefined;
  metrics: SalesRepDashboardMetrics;
  windowLabel: string;
}) {
  const activeTargets = resolveActiveTargets(goal);
  const targetMultiple =
    activeTargets.find((t) => t.kpi === "pipeline_coverage")?.target ?? 3;
  const remainingQuota = metrics.remainingRevenueGoal;
  const coverage = metrics.pipelineCoverage;
  const requiredPipe = remainingQuota !== null ? remainingQuota * targetMultiple : null;
  const pipeGap =
    requiredPipe !== null ? Math.max(0, requiredPipe - metrics.openQuoteValue) : null;
  const status = getCoverageStatusMeta(coverage, remainingQuota, targetMultiple);

  return (
    <section
      data-testid="panel-pipeline-coverage"
      className="rounded-2xl border border-[#d9ded6] bg-[#fbfaf6] p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.15em] text-[#68786f]">
            Pipeline Coverage · {windowLabel}
          </p>
          <div className="mt-1.5 flex flex-wrap items-baseline gap-2.5">
            <span
              data-testid="value-pipeline-coverage"
              className="font-mono text-3xl font-semibold tracking-[-0.04em] text-[#233c33] tabular-nums"
            >
              {remainingQuota === 0
                ? "Quota Met"
                : coverage !== null
                  ? formatKpiValue(coverage, "multiple")
                  : "—"}
            </span>
            <span className="text-xs text-[#6f7e75]">
              target {formatKpiValue(targetMultiple, "multiple")} open pipe to remaining quota
            </span>
          </div>
        </div>
        <span
          data-testid="badge-pipeline-coverage-status"
          className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold ${status.badgeClass}`}
        >
          {status.label}
        </span>
      </div>

      <div
        className="mt-4 h-2.5 overflow-hidden rounded-full bg-[#e6e9e1]"
        role="progressbar"
        aria-label="Pipeline coverage ratio toward target"
        aria-valuenow={status.fillPct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={`h-full rounded-full transition-[width] duration-500 ${status.barClass}`}
          style={{ width: `${status.fillPct}%` }}
        />
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#e3e6dd] bg-[#fffefa] px-3.5 py-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#78857c]">Open Pipeline</div>
          <div className="mt-1 font-mono text-sm font-semibold text-[#233c33]">
            {formatKpiValue(metrics.openQuoteValue, "currency")}
          </div>
        </div>
        <div className="rounded-xl border border-[#e3e6dd] bg-[#fffefa] px-3.5 py-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#78857c]">Remaining Quota</div>
          <div className="mt-1 font-mono text-sm font-semibold text-[#233c33]">
            {remainingQuota !== null ? formatKpiValue(remainingQuota, "currency") : "Not set"}
          </div>
        </div>
        <div className="rounded-xl border border-[#e3e6dd] bg-[#fffefa] px-3.5 py-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#78857c]">
            Pipe Needed ({formatKpiValue(targetMultiple, "multiple")})
          </div>
          <div className="mt-1 font-mono text-sm font-semibold text-[#233c33]">
            {requiredPipe !== null ? formatKpiValue(requiredPipe, "currency") : "—"}
          </div>
        </div>
        <div className="rounded-xl border border-[#e3e6dd] bg-[#fffefa] px-3.5 py-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#78857c]">Pipeline Gap</div>
          <div className="mt-1 font-mono text-sm font-semibold text-[#233c33]">
            {pipeGap === null
              ? "—"
              : pipeGap === 0
                ? "Fully covered"
                : `+${formatKpiValue(pipeGap, "currency")} needed`}
          </div>
        </div>
      </div>
    </section>
  );
}
