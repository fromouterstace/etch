import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ShieldAlert,
  Users,
  ShoppingCart,
  Building2,
  Download,
  Ban,
  CheckCircle2,
  Trash2,
  RotateCw,
  Layers,
  Globe,
  Sparkles,
} from "lucide-react";
import { PageHeader, Panel, ErrorState, TableSkeleton, th, td, rowCls } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { errMsg, usd } from "@/lib/fmt";
import { cn } from "@/lib/utils";

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

type OrgHealthRow = {
  id: number;
  slug: string;
  name: string;
  status: string;
  planTier: string;
  planLabel: string;
  stripeSubscriptionId: string | null;
  trialEndsAt: string | null;
  trialExpired: boolean;
  trialDaysRemaining: number | null;
  seats: number;
  activeSlabs: number;
  monthlyAiIngests: number;
  dau: number;
  wau: number;
  mau: number;
  abandonedCartsCount: number;
  abandonedCartsValueUsd: number;
  createdAt: string;
};

type SuperAdminOverview = {
  generatedAt: string;
  summary: {
    dau: number;
    wau: number;
    mau: number;
    totalOrganizations: number;
    activeOrganizations: number;
    suspendedOrganizations: number;
    incompleteOrganizations: number;
    totalActiveSlabs: number;
    totalMonthlyAiIngests: number;
    abandonedCartsCount: number;
    abandonedCartsValueUsd: number;
  };
  organizations: OrgHealthRow[];
  incompleteSignups: Array<{
    id: number;
    slug: string;
    name: string;
    createdAt: string;
  }>;
};

type SeoAuditRow = {
  id: number;
  organizationId: number | null;
  targetUrl: string;
  seoScore: number;
  aeoScore: number;
  geoScore: number;
  checks: {
    hasRobotsTxt?: boolean;
    hasSitemapXml?: boolean;
    hasLlmsTxt?: boolean;
    hasJsonLd?: boolean;
    hasOpenGraph?: boolean;
    hasCanonical?: boolean;
  };
  recommendations: Array<{
    category: "SEO" | "AEO" | "GEO";
    priority: "high" | "medium" | "low";
    title: string;
    action: string;
  }>;
  claudeSummary: string | null;
  auditedAt: string;
};

type SeoAuditsPayload = {
  summary: {
    totalAudits: number;
    averageSeoScore: number | null;
    averageAeoScore: number | null;
    averageGeoScore: number | null;
  };
  audits: SeoAuditRow[];
};

export default function SuperAdminPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busyOrgId, setBusyOrgId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<OrgHealthRow | null>(null);
  const [confirmSlug, setConfirmSlug] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [customAuditUrl, setCustomAuditUrl] = useState("");
  const [auditingKey, setAuditingKey] = useState<string | null>(null);

  const seoAudits = useQuery<SeoAuditsPayload>({
    queryKey: ["super-admin-seo-audits"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/super-admin/seo-audits"), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load SEO/AEO/GEO audits (HTTP ${res.status})`);
      return (await res.json()) as SeoAuditsPayload;
    },
  });

  const runAudit = async (opts: { organizationId?: number | null; targetUrl?: string; key: string }) => {
    setAuditingKey(opts.key);
    try {
      const res = await fetch(apiUrl("/api/super-admin/seo-audits/run"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          organizationId: opts.organizationId ?? null,
          targetUrl: opts.targetUrl?.trim() || undefined,
          useClaude: true,
        }),
      });
      const json = (await res.json()) as { error?: string; seoScore?: number; aeoScore?: number; geoScore?: number };
      if (!res.ok) throw new Error(json.error || `Audit failed (HTTP ${res.status})`);
      toast({
        title: "SEO / AEO / GEO audit completed",
        description: `SEO ${json.seoScore}/100 · AEO ${json.aeoScore}/100 · GEO ${json.geoScore}/100`,
      });
      setCustomAuditUrl("");
      await qc.invalidateQueries({ queryKey: ["super-admin-seo-audits"] });
    } catch (e) {
      toast({ title: "Audit failed", description: errMsg(e), variant: "destructive" });
    } finally {
      setAuditingKey(null);
    }
  };

  const overview = useQuery<SuperAdminOverview>({
    queryKey: ["super-admin-overview"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/super-admin/overview"), { credentials: "include" });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Failed to load super-admin overview (HTTP ${res.status})`);
      }
      return (await res.json()) as SuperAdminOverview;
    },
  });

  const toggleStatus = async (org: OrgHealthRow) => {
    const nextStatus = org.status === "suspended" ? "active" : "suspended";
    setBusyOrgId(org.id);
    try {
      const res = await fetch(apiUrl(`/api/super-admin/organizations/${org.id}/status`), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || `Status update failed (HTTP ${res.status})`);
      toast({
        title: nextStatus === "suspended" ? "Organization suspended" : "Organization reactivated",
        description: `${org.name} is now ${nextStatus}.`,
      });
      await qc.invalidateQueries({ queryKey: ["super-admin-overview"] });
    } catch (e) {
      toast({ title: "Status update failed", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusyOrgId(null);
    }
  };

  const exportTenant = (org: OrgHealthRow) => {
    window.open(apiUrl(`/api/super-admin/organizations/${org.id}/export`), "_blank");
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(apiUrl(`/api/super-admin/organizations/${deleteTarget.id}`), {
        method: "DELETE",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmSlug: confirmSlug.trim() }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || `Delete failed (HTTP ${res.status})`);
      toast({
        title: "Tenant deleted",
        description: `${deleteTarget.name} and all associated records were permanently removed.`,
      });
      setDeleteTarget(null);
      setConfirmSlug("");
      await qc.invalidateQueries({ queryKey: ["super-admin-overview"] });
    } catch (e) {
      toast({ title: "Could not delete tenant", description: errMsg(e), variant: "destructive" });
    } finally {
      setDeleting(false);
    }
  };

  const summary = overview.data?.summary;
  const orgs = overview.data?.organizations ?? [];
  const incompleteSignups = overview.data?.incompleteSignups ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Super-Admin Support Console"
        kicker="Platform-wide tenant health, active user engagement (DAU / WAU / MAU), abandoned carts, account suspension, and compliance data export"
      >
        <Button
          variant="outline"
          size="sm"
          onClick={() => overview.refetch()}
          data-testid="button-refresh-super-admin"
        >
          <RotateCw className={cn("w-4 h-4", overview.isFetching && "animate-spin")} />
          Refresh
        </Button>
      </PageHeader>

      {overview.isError ? (
        <ErrorState msg={errMsg(overview.error)} onRetry={() => overview.refetch()} />
      ) : overview.isLoading ? (
        <TableSkeleton rows={6} />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-border bg-card p-4 space-y-1" data-testid="kpi-dau-wau-mau">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Platform DAU / WAU / MAU</span>
                <Users className="w-4 h-4 text-primary" />
              </div>
              <div className="text-2xl font-bold font-mono">
                {summary?.dau ?? 0} <span className="text-muted-foreground font-normal">/</span> {summary?.wau ?? 0}{" "}
                <span className="text-muted-foreground font-normal">/</span> {summary?.mau ?? 0}
              </div>
              <div className="text-xs text-muted-foreground">Distinct active users (1d / 7d / 30d)</div>
            </div>

            <div className="rounded-xl border border-border bg-card p-4 space-y-1" data-testid="kpi-abandoned-carts">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Abandoned Carts (24h+)</span>
                <ShoppingCart className="w-4 h-4 text-amber-600" />
              </div>
              <div className="text-2xl font-bold font-mono">{summary?.abandonedCartsCount ?? 0}</div>
              <div className="text-xs text-muted-foreground">
                {usd(summary?.abandonedCartsValueUsd ?? 0)} stalled in open quotes
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card p-4 space-y-1" data-testid="kpi-tenants">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Organizations</span>
                <Building2 className="w-4 h-4 text-primary" />
              </div>
              <div className="text-2xl font-bold font-mono">{summary?.totalOrganizations ?? 0}</div>
              <div className="text-xs text-muted-foreground">
                {summary?.activeOrganizations ?? 0} active · {summary?.suspendedOrganizations ?? 0} suspended · {summary?.incompleteOrganizations ?? 0} incomplete
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card p-4 space-y-1" data-testid="kpi-usage">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Platform Inventory &amp; AI</span>
                <Layers className="w-4 h-4 text-primary" />
              </div>
              <div className="text-2xl font-bold font-mono">{(summary?.totalActiveSlabs ?? 0).toLocaleString()}</div>
              <div className="text-xs text-muted-foreground">
                active slabs · {(summary?.totalMonthlyAiIngests ?? 0).toLocaleString()} AI ingests this month
              </div>
            </div>
          </div>

          <Panel title="Completed Organizations — Health, Engagement & Support Actions" icon={ShieldAlert}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left">
                    <th className={th}>Organization</th>
                    <th className={th}>Status &amp; Plan</th>
                    <th className={th}>DAU / WAU / MAU</th>
                    <th className={th}>Abandoned Carts</th>
                    <th className={th}>Seats / Slabs / AI</th>
                    <th className={th}>Support Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {orgs.map((org) => (
                    <tr key={org.id} className={rowCls} data-testid={`super-admin-org-${org.slug}`}>
                      <td className={td}>
                        <div className="font-semibold">{org.name}</div>
                        <div className="text-xs font-mono text-muted-foreground">/{org.slug} · ID {org.id}</div>
                      </td>
                      <td className={td}>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              "text-[11px] font-mono uppercase px-2 py-0.5 rounded-full border",
                              org.status === "suspended"
                                ? "bg-destructive/15 text-destructive border-destructive/30"
                                : "bg-emerald-500/10 text-emerald-700 border-emerald-500/30",
                            )}
                          >
                            {org.status}
                          </span>
                          <span className="text-xs text-muted-foreground">{org.planLabel}</span>
                        </div>
                        {org.trialExpired && (
                          <div className="text-[11px] text-destructive mt-0.5 font-medium">Trial expired</div>
                        )}
                      </td>
                      <td className={td}>
                        <span className="font-mono font-semibold">
                          {org.dau} / {org.wau} / {org.mau}
                        </span>
                      </td>
                      <td className={td}>
                        <div className="font-mono font-semibold">{org.abandonedCartsCount}</div>
                        <div className="text-xs text-muted-foreground">{usd(org.abandonedCartsValueUsd)}</div>
                      </td>
                      <td className={td}>
                        <div className="font-mono text-xs">
                          {org.seats} seats · {org.activeSlabs.toLocaleString()} slabs · {org.monthlyAiIngests} AI
                        </div>
                      </td>
                      <td className={td}>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <Button
                            size="sm"
                            variant={org.status === "suspended" ? "default" : "outline"}
                            disabled={busyOrgId === org.id}
                            onClick={() => void toggleStatus(org)}
                            data-testid={`button-toggle-status-${org.slug}`}
                          >
                            {org.status === "suspended" ? (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Reactivate
                              </>
                            ) : (
                              <>
                                <Ban className="w-3.5 h-3.5" />
                                Suspend
                              </>
                            )}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={auditingKey === `org-${org.id}`}
                            onClick={() => void runAudit({ organizationId: org.id, key: `org-${org.id}` })}
                            data-testid={`button-seo-audit-${org.slug}`}
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            {auditingKey === `org-${org.id}` ? "Auditing..." : "SEO/GEO"}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => exportTenant(org)}
                            data-testid={`button-export-${org.slug}`}
                          >
                            <Download className="w-3.5 h-3.5" />
                            Export
                          </Button>
                          {org.slug !== "tcf" && (
                            <Button
                              size="sm"
                              variant="destructive"
                              onClick={() => {
                                setDeleteTarget(org);
                                setConfirmSlug("");
                              }}
                              data-testid={`button-delete-${org.slug}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          {incompleteSignups.length > 0 && (
            <Panel title={`Incomplete Signups (${incompleteSignups.length}) — excluded from organization totals`} icon={Building2}>
              <div className="divide-y divide-border" data-testid="panel-incomplete-signups">
                {incompleteSignups.map((signup) => (
                  <div key={signup.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0" data-testid={`super-admin-incomplete-${signup.slug}`}>
                    <div>
                      <div className="font-semibold">{signup.name}</div>
                      <div className="text-xs font-mono text-muted-foreground">/{signup.slug} · ID {signup.id}</div>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      Onboarding not launched · Started {new Date(signup.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                ))}
              </div>
            </Panel>
          )}

          <Panel title="SEO & AEO / GEO Monitoring (Claude-Powered)" icon={Globe}>
            <div className="space-y-4" data-testid="panel-seo-aeo-geo">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-4 text-xs font-mono">
                  <span>
                    Avg SEO:{" "}
                    <strong>{seoAudits.data?.summary.averageSeoScore ?? "—"}</strong>/100
                  </span>
                  <span>
                    Avg AEO:{" "}
                    <strong>{seoAudits.data?.summary.averageAeoScore ?? "—"}</strong>/100
                  </span>
                  <span>
                    Avg GEO:{" "}
                    <strong>{seoAudits.data?.summary.averageGeoScore ?? "—"}</strong>/100
                  </span>
                </div>
                <div className="flex items-center gap-2 flex-1 max-w-md justify-end">
                  <Input
                    value={customAuditUrl}
                    onChange={(e) => setCustomAuditUrl(e.target.value)}
                    placeholder="https://example.com (blank = platform root)"
                    className="h-8 text-xs"
                    data-testid="input-seo-audit-url"
                  />
                  <Button
                    size="sm"
                    disabled={auditingKey === "custom"}
                    onClick={() => void runAudit({ targetUrl: customAuditUrl, key: "custom" })}
                    data-testid="button-run-seo-audit"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {auditingKey === "custom" ? "Auditing..." : "Run Audit"}
                  </Button>
                </div>
              </div>

              {(seoAudits.data?.audits ?? []).length === 0 ? (
                <div className="text-xs text-muted-foreground rounded-md border border-dashed border-border p-4">
                  No SEO / AEO / GEO audits recorded yet. Click <strong>Run Audit</strong> above or{" "}
                  <strong>SEO/GEO</strong> on any organization row to run a live technical + Claude citation-readiness audit.
                </div>
              ) : (
                <div className="space-y-3">
                  {(seoAudits.data?.audits ?? []).slice(0, 8).map((audit) => (
                    <div
                      key={audit.id}
                      className="rounded-lg border border-border bg-secondary/15 p-4 space-y-2.5"
                      data-testid={`seo-audit-row-${audit.id}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-mono text-xs font-semibold">{audit.targetUrl}</div>
                          <div className="text-[11px] text-muted-foreground">
                            Audited {new Date(audit.auditedAt).toLocaleString()}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 font-mono text-xs">
                          <span className="px-2 py-0.5 rounded border border-border bg-card">
                            SEO <strong>{audit.seoScore}</strong>
                          </span>
                          <span className="px-2 py-0.5 rounded border border-border bg-card">
                            AEO <strong>{audit.aeoScore}</strong>
                          </span>
                          <span className="px-2 py-0.5 rounded border border-border bg-card">
                            GEO <strong>{audit.geoScore}</strong>
                          </span>
                        </div>
                      </div>

                      {audit.claudeSummary && (
                        <p className="text-xs text-foreground/90 bg-card border border-border rounded-md p-2.5">
                          <span className="font-semibold text-primary">Claude Verdict: </span>
                          {audit.claudeSummary}
                        </p>
                      )}

                      <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
                        {[
                          { label: "JSON-LD", ok: audit.checks?.hasJsonLd },
                          { label: "llms.txt", ok: audit.checks?.hasLlmsTxt },
                          { label: "robots.txt", ok: audit.checks?.hasRobotsTxt },
                          { label: "sitemap.xml", ok: audit.checks?.hasSitemapXml },
                          { label: "OpenGraph", ok: audit.checks?.hasOpenGraph },
                          { label: "Canonical", ok: audit.checks?.hasCanonical },
                        ].map((chk) => (
                          <span
                            key={chk.label}
                            className={cn(
                              "px-2 py-0.5 rounded-full border",
                              chk.ok
                                ? "bg-emerald-500/10 text-emerald-700 border-emerald-500/30"
                                : "bg-amber-500/10 text-amber-700 border-amber-500/30",
                            )}
                          >
                            {chk.ok ? "✓" : "✗"} {chk.label}
                          </span>
                        ))}
                      </div>

                      {Array.isArray(audit.recommendations) && audit.recommendations.length > 0 && (
                        <ul className="space-y-1 text-xs">
                          {audit.recommendations.slice(0, 4).map((rec, i) => (
                            <li key={i} className="text-muted-foreground">
                              <span className="font-mono font-semibold text-foreground">
                                [{rec.category}/{rec.priority.toUpperCase()}]
                              </span>{" "}
                              <strong className="text-foreground">{rec.title}:</strong> {rec.action}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Panel>
        </>
      )}

      <Dialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete tenant permanently?</DialogTitle>
            <DialogDescription>
              This permanently removes <strong>{deleteTarget?.name}</strong> and all of its inventory, quotes,
              clients, and usage records. Type <code className="font-mono">{deleteTarget?.slug}</code> to confirm.
            </DialogDescription>
          </DialogHeader>
          <Input
            value={confirmSlug}
            onChange={(e) => setConfirmSlug(e.target.value)}
            placeholder={deleteTarget?.slug ?? ""}
            data-testid="input-confirm-delete-slug"
          />
          <div className="flex justify-end gap-2 mt-2">
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={deleting || confirmSlug.trim() !== deleteTarget?.slug}
              onClick={() => void confirmDelete()}
              data-testid="button-confirm-delete-tenant"
            >
              {deleting ? "Deleting..." : "Delete Permanently"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
