import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, AlertOctagon, Cpu, Database, RefreshCw, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { errMsg, usd } from "@/lib/fmt";

type AdminRole = "master_admin" | "support" | "read_only" | null;
type MetricsRange = "7d" | "30d" | "90d";

interface OperationalMetrics {
  rangeDays: number;
  windowStart: string;
  windowEnd: string;
  signups: { organizations: number; users: number };
  activeUsers: { dau: number; wau: number; mau: number; activeInRange: number };
  revenue: { stripeDataAvailable: boolean; collectedCents: number; paidInvoiceCount: number; currency: string };
  churn: { stripeDataAvailable: boolean; canceledSubscriptionsInRange: number; activeSubscriptions: number; suspendedOrganizations: number };
  errors: {
    total5xxInRange: number;
    byRoute: Array<{ route: string; count: number }>;
    recent: Array<{ id: number; requestId: string; method: string; route: string; statusCode: number; createdAt: string }>;
  };
}

interface JobsResponse {
  jobs: Array<{
    jobKey: string;
    label: string;
    description: string;
    safeRetry: boolean;
    latestStatus: string;
    latestStartedAt: string | null;
    latestFinishedAt: string | null;
    latestErrorSummary: string | null;
  }>;
  runs: Array<{
    id: number;
    jobKey: string;
    status: "running" | "succeeded" | "failed";
    safeRetry: boolean;
    canRetry: boolean;
    attempts: number;
    startedAt: string;
    finishedAt: string | null;
    initiatedBy: string | null;
    retryOfId: number | null;
    errorSummary: string | null;
  }>;
}

interface HealthResponse {
  checkedAt: string;
  app: { status: "ok"; startedAt: string; uptimeSeconds: number; nodeVersion: string; environment: string };
  database: { status: "ok" | "error"; latencyMs: number };
  lastDeploy: { status: "known" | "unknown"; timestamp: string | null; source: string | null };
  lastMigration: { status: "known" | "unknown"; timestamp: string | null; source: string | null };
}

interface DatabaseRoleResponse {
  role: string;
  isSuperuser: boolean;
  bypassesRls: boolean;
  checkedAt: string;
}

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;
const withReason = (path: string, reason: string) =>
  `${path}${path.includes("?") ? "&" : "?"}reason=${encodeURIComponent(reason.trim())}`;

function formatUptime(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m ${seconds % 60}s`;
}

function formatTimestampStatus(entry: { status: "known" | "unknown"; timestamp: string | null; source: string | null }) {
  if (entry.status !== "known" || !entry.timestamp) return "Unknown (not provided by platform)";
  return `${new Date(entry.timestamp).toLocaleString()} (${entry.source})`;
}

function OperationalMetricsCard({
  hasReason,
  metrics,
  range,
  onRangeChange,
}: {
  hasReason: boolean;
  metrics: OperationalMetrics | undefined;
  range: MetricsRange;
  onRangeChange: (next: MetricsRange) => void;
}) {
  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-semibold">Operational Metrics</h3>
        </div>
        <div className="flex items-center gap-1">
          {(["7d", "30d", "90d"] as const).map((option) => (
            <Button
              key={option}
              size="sm"
              variant={range === option ? "default" : "outline"}
              onClick={() => onRangeChange(option)}
            >
              {option}
            </Button>
          ))}
        </div>
      </div>

      {!hasReason && (
        <p className="text-xs text-muted-foreground">Apply a reason above to load signups, active users, revenue, churn, and 5xx error metrics.</p>
      )}
      {hasReason && metrics && (
        <>
          <p className="text-[11px] text-muted-foreground">
            Window: {new Date(metrics.windowStart).toLocaleDateString()} – {new Date(metrics.windowEnd).toLocaleDateString()}
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 text-xs">
            <div className="rounded-md border border-border p-3">
              <div className="text-muted-foreground">Signups ({range})</div>
              <div className="mt-1 text-lg font-bold">{metrics.signups.organizations} orgs</div>
              <div className="text-muted-foreground">{metrics.signups.users} users</div>
            </div>
            <div className="rounded-md border border-border p-3">
              <div className="text-muted-foreground">Active Users</div>
              <div className="mt-1 text-lg font-bold">{metrics.activeUsers.activeInRange} in {range}</div>
              <div className="text-muted-foreground">DAU {metrics.activeUsers.dau} · WAU {metrics.activeUsers.wau} · MAU {metrics.activeUsers.mau}</div>
            </div>
            <div className="rounded-md border border-border p-3">
              <div className="text-muted-foreground">Collected Revenue ({range})</div>
              <div className="mt-1 text-lg font-bold">
                {metrics.revenue.stripeDataAvailable ? usd(metrics.revenue.collectedCents / 100) : "Unavailable"}
              </div>
              <div className="text-muted-foreground">
                {metrics.revenue.stripeDataAvailable ? `${metrics.revenue.paidInvoiceCount} paid invoices` : "Stripe sync not present"}
              </div>
            </div>
            <div className="rounded-md border border-border p-3">
              <div className="text-muted-foreground">Churn ({range})</div>
              <div className="mt-1 text-lg font-bold">
                {metrics.churn.stripeDataAvailable ? `${metrics.churn.canceledSubscriptionsInRange} canceled` : "Unavailable"}
              </div>
              <div className="text-muted-foreground">{metrics.churn.suspendedOrganizations} suspended orgs</div>
            </div>
            <div className="rounded-md border border-border p-3">
              <div className="text-muted-foreground flex items-center gap-1">
                <AlertOctagon className="h-3.5 w-3.5 text-destructive" />App 5xx Errors ({range})
              </div>
              <div className="mt-1 text-lg font-bold">{metrics.errors.total5xxInRange}</div>
              <div className="text-muted-foreground">{metrics.errors.byRoute.length} affected routes</div>
            </div>
          </div>

          {metrics.errors.recent.length > 0 && (
            <div className="space-y-1 text-xs">
              <div className="font-medium">Recent 5xx errors</div>
              <div className="divide-y divide-border rounded-md border border-border px-3">
                {metrics.errors.recent.slice(0, 5).map((err) => (
                  <div key={err.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                    <span>{err.method} {err.route} · HTTP {err.statusCode}</span>
                    <span className="text-muted-foreground">{new Date(err.createdAt).toLocaleString()}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

function BackgroundJobsCard({
  hasReason,
  jobsData,
  canRetry,
  reason,
  onRetried,
}: {
  hasReason: boolean;
  jobsData: JobsResponse | undefined;
  canRetry: boolean;
  reason: string;
  onRetried: () => void;
}) {
  const { toast } = useToast();
  const [retryingId, setRetryingId] = useState<number | null>(null);

  const retryRun = async (runId: number) => {
    setRetryingId(runId);
    try {
      const res = await fetch(apiUrl(`/api/super-admin/operations/jobs/${runId}/retry`), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || `Retry failed (HTTP ${res.status})`);
      toast({ title: "Background job retried" });
      onRetried();
    } catch (err) {
      toast({ title: "Could not retry job", description: errMsg(err), variant: "destructive" });
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <Card className="p-4 space-y-4">
      <div className="flex items-center gap-2">
        <Cpu className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-semibold">Background Jobs & Queues</h3>
      </div>

      {!hasReason && (
        <p className="text-xs text-muted-foreground">Apply a reason above to load background job status and retry failed safe-retry runs.</p>
      )}
      {hasReason && jobsData && (
        <>
          <div className="grid gap-2 sm:grid-cols-2 text-xs">
            {jobsData.jobs.map((job) => (
              <div key={job.jobKey} className="rounded-md border border-border p-3 space-y-1">
                <div className="flex items-center justify-between gap-2 font-medium">
                  <span>{job.label}</span>
                  <span className="rounded bg-secondary px-1.5 py-0.5 text-[11px]">{job.latestStatus}</span>
                </div>
                <p className="text-muted-foreground">{job.description}</p>
                <p className="text-[11px] text-muted-foreground">
                  {job.safeRetry ? "Safe retry enabled" : "Not retryable from console"}
                </p>
              </div>
            ))}
          </div>

          <div className="space-y-1 text-xs">
            <div className="font-medium">Recent runs</div>
            {jobsData.runs.length === 0 ? (
              <p className="text-muted-foreground">No recorded job runs yet.</p>
            ) : (
              <div className="divide-y divide-border rounded-md border border-border px-3">
                {jobsData.runs.slice(0, 12).map((run) => (
                  <div key={run.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 font-medium">
                        <span>{run.jobKey}</span>
                        <span className={run.status === "failed" ? "text-destructive" : "text-muted-foreground"}>
                          {run.status} (attempt {run.attempts})
                        </span>
                        <span className="text-muted-foreground">{new Date(run.startedAt).toLocaleString()}</span>
                      </div>
                      {run.errorSummary && <p className="text-destructive">{run.errorSummary}</p>}
                    </div>
                    {canRetry && run.canRetry && (
                      <Button size="sm" variant="outline" disabled={retryingId === run.id} onClick={() => void retryRun(run.id)}>
                        <RefreshCw className="mr-1 h-3 w-3" />Retry job
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </Card>
  );
}

function DatabaseRuntimeRoleCard({
  databaseRole,
  error,
}: {
  databaseRole: DatabaseRoleResponse | undefined;
  error: string | undefined;
}) {
  if (error) {
    return (
      <div className="rounded-md border border-border p-3 space-y-1">
        <div className="text-muted-foreground">API Runtime Database Role</div>
        <div className="font-medium text-destructive">{error}</div>
      </div>
    );
  }

  if (!databaseRole) {
    return (
      <div className="rounded-md border border-border p-3 space-y-1">
        <div className="text-muted-foreground">API Runtime Database Role</div>
        <div className="text-muted-foreground">Checking runtime role…</div>
      </div>
    );
  }

  const canBypassRls = databaseRole.bypassesRls || databaseRole.isSuperuser;
  return (
    <div className="rounded-md border border-border p-3 space-y-1">
      <div className="text-muted-foreground">API Runtime Database Role</div>
      <div className="font-mono font-medium">{databaseRole.role}</div>
      <div className={databaseRole.bypassesRls ? "font-semibold text-destructive" : "font-semibold text-emerald-600"}>
        BYPASSRLS: {databaseRole.bypassesRls ? "enabled" : "disabled"}
      </div>
      <div className={databaseRole.isSuperuser ? "font-semibold text-destructive" : "text-muted-foreground"}>
        Superuser: {databaseRole.isSuperuser ? "yes" : "no"}
      </div>
      {canBypassRls && <div className="font-medium text-destructive">RLS cannot isolate this role.</div>}
      <div className="text-muted-foreground">Checked {new Date(databaseRole.checkedAt).toLocaleString()}</div>
    </div>
  );
}

function SystemHealthCard({
  hasReason,
  health,
  databaseRole,
  databaseRoleError,
  isMasterAdmin,
}: {
  hasReason: boolean;
  health: HealthResponse | undefined;
  databaseRole: DatabaseRoleResponse | undefined;
  databaseRoleError: string | undefined;
  isMasterAdmin: boolean;
}) {
  return (
    <Card className="p-4 space-y-3">
      <div className="flex items-center gap-2">
        <Server className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-semibold">System Health & Deploy / Migration History</h3>
      </div>

      {!hasReason && (
        <p className="text-xs text-muted-foreground">Apply a reason above to check live app uptime, database latency, and deploy/migration history.</p>
      )}
      {hasReason && health && (
        <div className={`grid gap-3 sm:grid-cols-2 ${isMasterAdmin ? "lg:grid-cols-5" : "lg:grid-cols-4"} text-xs`}>
          <div className="rounded-md border border-border p-3 space-y-1">
            <div className="text-muted-foreground">Application</div>
            <div className="font-semibold text-emerald-600 uppercase">{health.app.status}</div>
            <div className="text-muted-foreground">Uptime: {formatUptime(health.app.uptimeSeconds)}</div>
            <div className="text-muted-foreground">{health.app.nodeVersion} · {health.app.environment}</div>
          </div>
          <div className="rounded-md border border-border p-3 space-y-1">
            <div className="text-muted-foreground flex items-center gap-1"><Database className="h-3.5 w-3.5" />Database</div>
            <div className={health.database.status === "ok" ? "font-semibold text-emerald-600 uppercase" : "font-semibold text-destructive uppercase"}>
              {health.database.status}
            </div>
            <div className="text-muted-foreground">Ping latency: {health.database.latencyMs} ms</div>
          </div>
          <div className="rounded-md border border-border p-3 space-y-1">
            <div className="text-muted-foreground">Last Known Deploy</div>
            <div className="font-medium">{formatTimestampStatus(health.lastDeploy)}</div>
          </div>
          <div className="rounded-md border border-border p-3 space-y-1">
            <div className="text-muted-foreground">Last Known Schema Migration</div>
            <div className="font-medium">{formatTimestampStatus(health.lastMigration)}</div>
          </div>
          {isMasterAdmin && (
            <DatabaseRuntimeRoleCard databaseRole={databaseRole} error={databaseRoleError} />
          )}
        </div>
      )}
    </Card>
  );
}

export function AdminOperationsPanel({
  hasReason,
  reason,
  role,
  onAuditChanged,
}: {
  hasReason: boolean;
  reason: string;
  role: AdminRole;
  onAuditChanged: () => void;
}) {
  const [range, setRange] = useState<MetricsRange>("30d");

  const metrics = useQuery<OperationalMetrics>({
    queryKey: ["super-admin-ops-metrics", range, reason],
    queryFn: async () => {
      const res = await fetch(apiUrl(withReason(`/api/super-admin/operations/metrics?range=${range}`, reason)), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load operational metrics (HTTP ${res.status})`);
      return (await res.json()) as OperationalMetrics;
    },
    enabled: hasReason,
  });

  const jobs = useQuery<JobsResponse>({
    queryKey: ["super-admin-ops-jobs", reason],
    queryFn: async () => {
      const res = await fetch(apiUrl(withReason("/api/super-admin/operations/jobs", reason)), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load background jobs (HTTP ${res.status})`);
      return (await res.json()) as JobsResponse;
    },
    enabled: hasReason,
  });

  const health = useQuery<HealthResponse>({
    queryKey: ["super-admin-ops-health", reason],
    queryFn: async () => {
      const res = await fetch(apiUrl(withReason("/api/super-admin/operations/health", reason)), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load system health (HTTP ${res.status})`);
      return (await res.json()) as HealthResponse;
    },
    enabled: hasReason,
  });

  const databaseRole = useQuery<DatabaseRoleResponse>({
    queryKey: ["super-admin-ops-database-role", reason],
    queryFn: async () => {
      const res = await fetch(apiUrl(withReason("/api/super-admin/operations/database-role", reason)), { credentials: "include" });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Failed to inspect runtime database role (HTTP ${res.status})`);
      }
      return (await res.json()) as DatabaseRoleResponse;
    },
    enabled: hasReason && role === "master_admin",
  });

  return (
    <div className="space-y-4">
      <OperationalMetricsCard hasReason={hasReason} metrics={metrics.data} range={range} onRangeChange={setRange} />
      <BackgroundJobsCard
        hasReason={hasReason}
        jobsData={jobs.data}
        canRetry={role === "master_admin"}
        reason={reason}
        onRetried={() => {
          void jobs.refetch();
          onAuditChanged();
        }}
      />
      <SystemHealthCard
        hasReason={hasReason}
        health={health.data}
        databaseRole={databaseRole.data}
        databaseRoleError={databaseRole.error ? errMsg(databaseRole.error) : undefined}
        isMasterAdmin={role === "master_admin"}
      />
    </div>
  );
}
