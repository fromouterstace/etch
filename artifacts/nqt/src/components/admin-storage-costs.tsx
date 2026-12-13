import { useQuery } from "@tanstack/react-query";
import { Cloud, HardDrive, RefreshCw } from "lucide-react";
import { Panel, ErrorState, TableSkeleton, th, td, rowCls } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { errMsg } from "@/lib/fmt";

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

type TenantStorageCostRow = {
  organizationId: number;
  slug: string;
  name: string;
  planTier: string;
  status: string;
  storageBucket: string;
  activeFiles: number;
  driveSyncedFiles: number;
  storageBytes: number;
  egressBytes: number;
  requests: number;
  processingUnits: number;
  quotaBytes: number | null;
  costCents: {
    storageCents: number;
    egressCents: number;
    requestCents: number;
    processingCents: number;
    totalCents: number;
  };
};

type StorageCostsPayload = {
  month: string;
  googleDrive: {
    connected: boolean;
    accountEmail: string | null;
    displayName: string | null;
    usageBytes: number | null;
    limitBytes: number | null;
    error: string | null;
  };
  totals: {
    activeFiles: number;
    driveSyncedFiles: number;
    storageBytes: number;
    egressBytes: number;
    requests: number;
    processingUnits: number;
    totalCostCents: number;
  };
  tenants: TenantStorageCostRow[];
};

function fmtBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(2)} ${units[idx]}`;
}

function fmtCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

async function fetchStorageCosts(reason: string): Promise<StorageCostsPayload> {
  const qs = new URLSearchParams({ reason });
  const res = await fetch(apiUrl(`/api/super-admin/operations/storage-costs?${qs.toString()}`), {
    credentials: "include",
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Failed to load storage costs (${res.status})`);
  }
  return (await res.json()) as StorageCostsPayload;
}

function StorageCostBody({ data }: { data: StorageCostsPayload }) {
  const driveDetail = data.googleDrive.connected
    ? `${data.googleDrive.accountEmail ?? "Drive"} · ${data.totals.driveSyncedFiles} synced`
    : (data.googleDrive.error ?? "Connect Drive integration");

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-border/70 bg-muted/20 p-3">
          <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-muted-foreground">
            <HardDrive className="h-3.5 w-3.5" /> Total Stored
          </div>
          <div className="mt-1 text-lg font-semibold">{fmtBytes(data.totals.storageBytes)}</div>
          <div className="text-xs text-muted-foreground">{data.totals.activeFiles} active files</div>
        </div>
        <div className="rounded-lg border border-border/70 bg-muted/20 p-3">
          <div className="text-[11px] uppercase tracking-wider text-muted-foreground">Monthly Egress</div>
          <div className="mt-1 text-lg font-semibold">{fmtBytes(data.totals.egressBytes)}</div>
          <div className="text-xs text-muted-foreground">
            {data.totals.requests.toLocaleString()} reqs · {data.totals.processingUnits.toLocaleString()} ops
          </div>
        </div>
        <div className="rounded-lg border border-border/70 bg-muted/20 p-3">
          <div className="text-[11px] uppercase tracking-wider text-muted-foreground">Est. Monthly Cost</div>
          <div className="mt-1 text-lg font-semibold">{fmtCents(data.totals.totalCostCents)}</div>
          <div className="text-xs text-muted-foreground">Across {data.tenants.length} tenant(s)</div>
        </div>
        <div className="rounded-lg border border-border/70 bg-muted/20 p-3">
          <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-muted-foreground">
            <Cloud className="h-3.5 w-3.5" /> Google Drive
          </div>
          <div className="mt-1 text-sm font-semibold">
            {data.googleDrive.connected ? "Connected" : "Unavailable"}
          </div>
          <div className="text-xs text-muted-foreground truncate">{driveDetail}</div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border/60 text-left">
              <th className={th}>Organization</th>
              <th className={th}>Bucket / Layout</th>
              <th className={th}>Files</th>
              <th className={th}>Stored</th>
              <th className={th}>Egress</th>
              <th className={th}>Reqs / Ops</th>
              <th className={th}>Drive Synced</th>
              <th className={`${th} text-right`}>Est. Cost ({data.month})</th>
            </tr>
          </thead>
          <tbody>
            {data.tenants.map((t) => (
              <tr key={t.organizationId} className={rowCls}>
                <td className={td}>
                  <div className="font-medium">{t.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {t.slug} · {t.planTier}
                  </div>
                </td>
                <td className={`${td} font-mono text-xs text-muted-foreground`}>{t.storageBucket}</td>
                <td className={td}>{t.activeFiles}</td>
                <td className={td}>
                  <div>{fmtBytes(t.storageBytes)}</div>
                  <div className="text-[11px] text-muted-foreground">
                    {t.quotaBytes ? `of ${fmtBytes(t.quotaBytes)}` : "unlimited"}
                  </div>
                </td>
                <td className={td}>{fmtBytes(t.egressBytes)}</td>
                <td className={td}>
                  {t.requests.toLocaleString()} / {t.processingUnits.toLocaleString()}
                </td>
                <td className={td}>{t.driveSyncedFiles}</td>
                <td className={`${td} text-right font-mono font-medium`}>
                  {fmtCents(t.costCents.totalCents)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminStorageCostsPanel({
  hasReason,
  reason,
}: {
  hasReason: boolean;
  reason: string;
}) {
  const query = useQuery({
    queryKey: ["super-admin-storage-costs", reason.trim()],
    queryFn: () => fetchStorageCosts(reason.trim()),
    enabled: hasReason,
  });

  const data = query.data;

  return (
    <Panel
      title="Tenant Storage & Google Drive Cost Attribution"
      sub={
        data
          ? `Monthly usage & cost breakdown for ${data.month} (default shared bucket tenants/{id}/... + Google Drive mirror)`
          : "Per-tenant object storage, egress, processing cost attribution, and Google Drive connection status"
      }
      meta={
        <Button
          size="sm"
          variant="outline"
          onClick={() => void query.refetch()}
          disabled={!hasReason || query.isFetching}
        >
          <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${query.isFetching ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      }
    >
      {!hasReason && (
        <p className="text-xs text-muted-foreground">
          Enter an audit reason above to load tenant storage costs and Google Drive status.
        </p>
      )}
      {hasReason && query.isLoading && <TableSkeleton rows={4} />}
      {hasReason && !query.isLoading && query.isError && (
        <ErrorState msg={errMsg(query.error)} onRetry={() => void query.refetch()} />
      )}
      {hasReason && !query.isLoading && !query.isError && data && <StorageCostBody data={data} />}
    </Panel>
  );
}
