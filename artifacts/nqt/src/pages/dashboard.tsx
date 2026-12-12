import { Link } from "wouter";
import { ArrowUpRight, ArrowRight, Undo2 } from "lucide-react";
import { useGetDashboardSummary, type DashboardSummary } from "@workspace/api-client-react";
import { PageHeader, Panel, Den, ErrorState, TableSkeleton, Empty, th, td, rowCls } from "@/components/bits";
import { Skeleton } from "@/components/ui/skeleton";
import { PHASES, usd0, when, errMsg } from "@/lib/fmt";

function buildDashboardMetrics(data: DashboardSummary | undefined) {
  if (!data) return [];
  return [
    { k: "Total slabs", v: data.totalSlabs.toLocaleString(), sub: "under custody" },
    { k: "Available · Showroom", v: data.availableShowroomSlabs.toLocaleString(), sub: "2.(1-10).(0-9)" },
    { k: "Locked in quotes", v: data.lockedInQuotesSlabs.toLocaleString(), sub: "reservation hold" },
    { k: "Active quotes", v: data.activeQuotesCount.toLocaleString(), sub: "open pipeline" },
    { k: "Pipeline value", v: usd0(data.pipelineQuoteValue), sub: "quoted, unpaid", accent: true },
    { k: "Paid revenue", v: usd0(data.paidRevenue), sub: "Square settled" },
  ];
}

function DashboardMetricsStrip({
  isLoading,
  metrics,
}: {
  isLoading: boolean;
  metrics: ReturnType<typeof buildDashboardMetrics>;
}) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 border border-foreground/15 bg-card rounded-sm mb-6 rise">
      {isLoading
        ? Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="p-4 border-r border-foreground/10">
              <Skeleton className="h-3 w-20 mb-3" />
              <Skeleton className="h-7 w-24" />
            </div>
          ))
        : metrics.map((m, i) => (
            <div key={m.k} data-testid={"metric-" + i} className="p-4 border-b xl:border-b-0 border-r border-foreground/10 last:border-r-0 group">
              <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">{m.k}</div>
              <div className={"font-display text-[28px] leading-none mt-2 font-semibold tabular-nums " + (m.accent ? "text-accent" : "")}>{m.v}</div>
              <div className="font-mono text-[10px] text-muted-foreground mt-1.5">{m.sub}</div>
            </div>
          ))}
    </div>
  );
}

export default function Dashboard({ embedded }: { embedded?: boolean }) {
  const { data, isLoading, isError, error, refetch } = useGetDashboardSummary();
  if (isError) return <><PageHeader kicker="Command Center" title="Operations Ledger" /><ErrorState onRetry={() => refetch()} msg={errMsg(error)} /></>;
  const maxStage = Math.max(1, ...(data?.stageCounts ?? []).map((s) => s.count));
  const total = Math.max(1, data?.totalSlabs ?? 1);
  const metrics = buildDashboardMetrics(data);
  return (
    <div>
      {!embedded && (<PageHeader kicker="Command Center · Live" title="Operations Ledger">
        <Link href="/quotes" data-testid="link-new-quote" className="inline-flex items-center gap-1.5 bg-accent text-accent-foreground text-sm font-medium px-3.5 py-2 rounded-sm hover:-translate-y-px transition-transform">Build quote <ArrowUpRight className="w-4 h-4" /></Link>
      </PageHeader>)}

      <DashboardMetricsStrip isLoading={isLoading} metrics={metrics} />

      <div className="grid lg:grid-cols-[1.1fr_1fr] gap-6 mb-6">
        <Panel title="Den phases · 0 → 3" meta={data ? data.pendingDeletionsCount + " pending deletions" : undefined}>
          {isLoading || !data ? <TableSkeleton rows={4} /> : (
            <div>
              <div className="flex h-3 rounded-sm overflow-hidden mb-5 border border-foreground/10">
                {PHASES.map((p) => { const c = data.phaseCounts.find((x) => x.whId === p.id)?.count ?? 0; return <div key={p.id} title={p.name} style={{ width: (c / total) * 100 + "%", background: "hsl(" + p.hue + ")" }} className="transition-all" />; })}
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {PHASES.map((p) => { const pc = data.phaseCounts.find((x) => x.whId === p.id); return (
                  <Link key={p.id} href="/dens" data-testid={"link-phase-" + p.id} className="group border border-foreground/12 p-3 rounded-sm hover:border-foreground/40 transition-colors relative overflow-hidden">
                    <div className="absolute left-0 top-0 bottom-0 w-1" style={{ background: "hsl(" + p.hue + ")" }} />
                    <div className="font-mono text-[10px] text-muted-foreground">PHASE {p.id}</div>
                    <div className="font-display text-3xl font-semibold tabular-nums mt-1">{pc?.count ?? 0}</div>
                    <div className="text-xs mt-0.5 flex items-center justify-between">{pc?.label ?? p.name}<ArrowRight className="w-3 h-3 opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all" /></div>
                  </Link>); })}
              </div>
              <div className="grid grid-cols-3 gap-3 mt-4 text-xs font-mono text-muted-foreground">
                <div>IN TRANSIT <span className="text-foreground">{data.inTransitSlabs}</span></div>
                <div>SITE 1 WAREHOUSE <span className="text-foreground">{data.houstonSlabs}</span></div>
                <div>SOLD <span className="text-foreground">{data.soldSlabs}</span></div>
              </div>
            </div>
          )}
        </Panel>

        <Panel title="21-stage lifecycle distribution" meta="1·3·7 Double Play">
          {isLoading || !data ? <TableSkeleton rows={6} /> : (
            <div className="space-y-[3px]">
              {data.stageCounts.map((s) => (
                <div key={s.stage} className="grid grid-cols-[28px_1fr_36px] items-center gap-2 group" data-testid={"stage-count-" + s.stage}>
                  <span className="font-mono text-[10px] text-muted-foreground">{String(s.stage).padStart(2, "0")}</span>
                  <div className="relative h-[15px] bg-foreground/[0.04] rounded-[2px] overflow-hidden">
                    <div className="absolute inset-y-0 left-0 bg-primary/80 group-hover:bg-accent transition-colors origin-left" style={{ width: Math.max(s.count ? 2 : 0, (s.count / maxStage) * 100) + "%" }} />
                    <span className="absolute inset-0 px-1.5 text-[10.5px] leading-[15px] truncate mix-blend-multiply">{s.label}</span>
                  </div>
                  <span className="font-mono text-[11px] text-right tabular-nums">{s.count}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      <Panel title="Recent Movement Memos" meta={<Link href="/governance" className="hover:text-accent" data-testid="link-all-memos">Full audit log →</Link>}>
        {isLoading || !data ? <TableSkeleton /> : data.recentMovements.length === 0 ? <Empty title="No movement yet" hint="Memos appear here the moment a container, bundle or slab advances a stage." /> : (
          <div className="overflow-x-auto -mx-4"><table className="w-full text-sm">
            <thead><tr><th className={th}>When</th><th className={th}>Entity</th><th className={th}>Event</th><th className={th}>Den path</th><th className={th}>Stage</th><th className={th}>By</th></tr></thead>
            <tbody>{data.recentMovements.map((m) => (
              <tr key={m.id} className={rowCls} data-testid={"row-memo-" + m.id}>
                <td className={td + " font-mono text-[11px] text-muted-foreground"}>{when(m.createdAt)}</td>
                <td className={td}>{m.entityType === "slab" ? <Link href={"/slabs/" + m.entityId} className="font-mono text-[11.5px] text-primary hover:underline">{m.entityRef}</Link> : <span className="font-mono text-[11.5px]">{m.entityRef}</span>}<span className="ml-2 text-[10px] uppercase text-muted-foreground">{m.entityType}</span></td>
                <td className={td}>{m.isRollback && <Undo2 className="inline w-3 h-3 text-destructive mr-1" />}{m.eventLabel}</td>
                <td className={td}><Den code={m.fromDen} /> <ArrowRight className="inline w-3 h-3 mx-1 text-muted-foreground" /> <Den code={m.toDen} /></td>
                <td className={td + " font-mono text-[11px]"}>{m.fromStage} → {m.toStage}</td>
                <td className={td + " font-mono text-[11px]"}>{m.performedBy}</td>
              </tr>))}</tbody>
          </table></div>
        )}
      </Panel>
    </div>
  );
}
