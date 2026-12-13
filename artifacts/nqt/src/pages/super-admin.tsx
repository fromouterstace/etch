import { useState } from "react";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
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
  Search,
  ScrollText,
  UserCog,
} from "lucide-react";
import { PageHeader, Panel, ErrorState, TableSkeleton, th, td, rowCls } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { errMsg, usd } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import { useOperator } from "@/lib/operator";
import { AdminAccountActions } from "@/components/admin-account-actions";
import { AdminBillingControls } from "@/components/admin-billing-controls";
import { AdminProductControls } from "@/components/admin-product-controls";
import { AdminOperationsPanel } from "@/components/admin-operations-panel";
import { AdminStorageCostsPanel } from "@/components/admin-storage-costs";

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
    ownerEmail: string | null;
    ownerName: string | null;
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

type AdminLookupResponse = {
  query: string;
  users: Array<{
    id: string;
    email: string | null;
    firstName: string | null;
    lastName: string | null;
    createdAt: string;
    lastActiveAt: string | null;
    accountStatus: string;
    emailVerifiedByAdmin: boolean;
    recoverUntil: string | null;
    mergedIntoUserId: string | null;
    linkedAccounts: Array<{
      organizationId: number;
      organizationName: string;
      organizationSlug: string;
      membershipRole: string;
      membershipActive: boolean;
      userCode: string | null;
      team: string | null;
      authProvider: string;
      planTier: string;
      signupDate: string;
      usage: { activeSeats: number; activeSlabs: number; monthToDateAiUsage: Record<string, number> };
    }>;
  }>;
  organizations: Array<{
    id: number;
    slug: string;
    name: string;
    domain: string | null;
    websiteUrl: string | null;
    status: string;
    planTier: string;
    stripeSubscriptionId: string | null;
    createdAt: string;
    lastActiveAt: string | null;
    usage: { activeSeats: number; activeSlabs: number; monthToDateAiUsage: Record<string, number> };
    linkedAccounts: Array<{
      userId: string;
      email: string | null;
      firstName: string | null;
      lastName: string | null;
      membershipRole: string;
      membershipActive: boolean;
      userCode: string | null;
      team: string | null;
      authProvider: string;
    }>;
  }>;
};

type AdminAuditEvent = {
  id: number;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string | null;
  reason: string;
  changes: unknown;
  createdAt: string;
};

type PlatformAdminRole = {
  userId: string;
  email: string;
  role: "master_admin" | "support" | "read_only";
  assignedBy: string;
  createdAt: string;
};

function withAdminReason(path: string, reason: string): string {
  const [pathname, query = ""] = path.split("?", 2);
  const params = new URLSearchParams(query);
  params.set("reason", reason.trim());
  return `${pathname}?${params.toString()}`;
}

async function sendSuperAdminRequest<T>(
  path: string,
  method: "POST" | "DELETE",
  body: unknown,
  fallbackError: string,
  reason: string,
): Promise<T> {
  const payload = typeof body === "object" && body !== null ? body as Record<string, unknown> : {};
  const res = await fetch(apiUrl(path), {
    method,
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...payload, reason: reason.trim() }),
  });
  const json = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(json.error || `${fallbackError} (HTTP ${res.status})`);
  return json;
}

function SuperAdminOrgRow({
  org,
  busyOrgId,
  auditingKey,
  onToggleStatus,
  onRunAudit,
  onExport,
  onRequestDelete,
}: {
  org: OrgHealthRow;
  busyOrgId: number | null;
  auditingKey: string | null;
  onToggleStatus: (org: OrgHealthRow) => void;
  onRunAudit: (orgId: number) => void;
  onExport: (org: OrgHealthRow) => void;
  onRequestDelete: (org: OrgHealthRow) => void;
}) {
  return (
    <tr className={rowCls} data-testid={`super-admin-org-${org.slug}`}>
      <td className={td}>
        <div className="font-semibold">{org.name}</div>
        <div className="text-xs font-mono text-muted-foreground">/{org.slug} · ID {org.id}</div>
      </td>
      <td className={td}>
        <div className="flex items-center gap-1.5 flex-wrap">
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
            onClick={() => onToggleStatus(org)}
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
            onClick={() => onRunAudit(org.id)}
            data-testid={`button-seo-audit-${org.slug}`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            {auditingKey === `org-${org.id}` ? "Auditing..." : "SEO/GEO"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => onExport(org)}
            data-testid={`button-export-${org.slug}`}
          >
            <Download className="w-3.5 h-3.5" />
            Export
          </Button>
          {org.slug !== "tcf" && (
            <Button
              size="sm"
              variant="destructive"
              onClick={() => onRequestDelete(org)}
              data-testid={`button-delete-${org.slug}`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}

function SuperAdminSeoPanel({
  seoAudits,
  customAuditUrl,
  setCustomAuditUrl,
  auditingKey,
  onRunCustomAudit,
}: {
  seoAudits: SeoAuditsPayload | undefined;
  customAuditUrl: string;
  setCustomAuditUrl: (v: string) => void;
  auditingKey: string | null;
  onRunCustomAudit: () => void;
}) {
  const audits = seoAudits?.audits ?? [];
  return (
    <Panel title="SEO & AEO / GEO Monitoring (Claude-Powered)" icon={Globe}>
      <div className="space-y-4" data-testid="panel-seo-aeo-geo">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4 text-xs font-mono">
            <span>Avg SEO: <strong>{seoAudits?.summary.averageSeoScore ?? "—"}</strong>/100</span>
            <span>Avg AEO: <strong>{seoAudits?.summary.averageAeoScore ?? "—"}</strong>/100</span>
            <span>Avg GEO: <strong>{seoAudits?.summary.averageGeoScore ?? "—"}</strong>/100</span>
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
              onClick={onRunCustomAudit}
              data-testid="button-run-seo-audit"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {auditingKey === "custom" ? "Auditing..." : "Run Audit"}
            </Button>
          </div>
        </div>

        {audits.length === 0 ? (
          <div className="text-xs text-muted-foreground rounded-md border border-dashed border-border p-4">
            No SEO / AEO / GEO audits recorded yet. Click <strong>Run Audit</strong> above or{" "}
            <strong>SEO/GEO</strong> on any organization row to run a live technical + Claude citation-readiness audit.
          </div>
        ) : (
          <div className="space-y-3">
            {audits.slice(0, 8).map((audit) => (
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
                    <span className="px-2 py-0.5 rounded border border-border bg-card">SEO <strong>{audit.seoScore}</strong></span>
                    <span className="px-2 py-0.5 rounded border border-border bg-card">AEO <strong>{audit.aeoScore}</strong></span>
                    <span className="px-2 py-0.5 rounded border border-border bg-card">GEO <strong>{audit.geoScore}</strong></span>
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
  );
}

function SuperAdminDeleteTenantDialog({
  deleteTarget,
  confirmSlug,
  setConfirmSlug,
  deleting,
  onClose,
  onConfirm,
}: {
  deleteTarget: OrgHealthRow | null;
  confirmSlug: string;
  setConfirmSlug: (v: string) => void;
  deleting: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && onClose()}>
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
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button
            variant="destructive"
            disabled={deleting || confirmSlug.trim() !== deleteTarget?.slug}
            onClick={onConfirm}
            data-testid="button-confirm-delete-tenant"
          >
            {deleting ? "Deleting..." : "Delete Permanently"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SuperAdminKpiGrid({ summary }: { summary: SuperAdminOverview["summary"] | undefined }) {
  const s = summary ?? {
    dau: 0,
    wau: 0,
    mau: 0,
    totalOrganizations: 0,
    activeOrganizations: 0,
    suspendedOrganizations: 0,
    incompleteOrganizations: 0,
    totalActiveSlabs: 0,
    totalMonthlyAiIngests: 0,
    abandonedCartsCount: 0,
    abandonedCartsValueUsd: 0,
  };
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <div className="rounded-xl border border-border bg-card p-4 space-y-1" data-testid="kpi-dau-wau-mau">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>Platform DAU / WAU / MAU</span>
          <Users className="w-4 h-4 text-primary" />
        </div>
        <div className="text-2xl font-bold font-mono">
          {s.dau} <span className="text-muted-foreground font-normal">/</span> {s.wau}{" "}
          <span className="text-muted-foreground font-normal">/</span> {s.mau}
        </div>
        <div className="text-xs text-muted-foreground">Distinct active users (1d / 7d / 30d)</div>
      </div>

      <div className="rounded-xl border border-border bg-card p-4 space-y-1" data-testid="kpi-abandoned-carts">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>Abandoned Carts (24h+)</span>
          <ShoppingCart className="w-4 h-4 text-amber-600" />
        </div>
        <div className="text-2xl font-bold font-mono">{s.abandonedCartsCount}</div>
        <div className="text-xs text-muted-foreground">
          {usd(s.abandonedCartsValueUsd)} stalled in open quotes
        </div>
      </div>

      <div className="rounded-xl border border-border bg-card p-4 space-y-1" data-testid="kpi-tenants">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>Organizations</span>
          <Building2 className="w-4 h-4 text-primary" />
        </div>
        <div className="text-2xl font-bold font-mono">{s.totalOrganizations}</div>
        <div className="text-xs text-muted-foreground">
          {s.activeOrganizations} active · {s.suspendedOrganizations} suspended · {s.incompleteOrganizations} incomplete
        </div>
      </div>

      <div className="rounded-xl border border-border bg-card p-4 space-y-1" data-testid="kpi-usage">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>Platform Inventory &amp; AI</span>
          <Layers className="w-4 h-4 text-primary" />
        </div>
        <div className="text-2xl font-bold font-mono">{s.totalActiveSlabs.toLocaleString()}</div>
        <div className="text-xs text-muted-foreground">
          active slabs · {s.totalMonthlyAiIngests.toLocaleString()} AI ingests this month
        </div>
      </div>
    </div>
  );
}

const QUICK_ADMIN_REASONS = [
  "Routine operations review",
  "Customer support lookup",
  "Billing and account review",
] as const;

function AdminReasonPanel(props: {
  reason: string;
  reasonInput: string;
  onInput: (value: string) => void;
  onApply: (event: React.FormEvent<HTMLFormElement>) => void;
  onQuickApply: (value: string) => void;
}) {
  return (
    <Panel title="Required reason" icon={ShieldAlert}>
      <form className="flex flex-col gap-2 sm:flex-row" onSubmit={props.onApply}>
        <Input
          value={props.reasonInput}
          onChange={(event) => props.onInput(event.target.value)}
          maxLength={500}
          placeholder="Why are you using the platform admin console?"
          aria-label="Reason for using the admin console"
          data-testid="input-admin-reason"
        />
        <Button type="submit" disabled={props.reasonInput.trim().length < 5}>Apply reason</Button>
      </form>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-muted-foreground">Quick unlock:</span>
        {QUICK_ADMIN_REASONS.map((preset) => (
          <Button
            key={preset}
            type="button"
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            onClick={() => props.onQuickApply(preset)}
          >
            {preset}
          </Button>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Enter at least five characters. The reason is recorded with each search, view, and change.
        {props.reason && <span className="ml-1 font-medium text-foreground">Current reason: “{props.reason}”</span>}
      </p>
    </Panel>
  );
}

function AdminLookupPanel(props: {
  hasReason: boolean;
  canSearch: boolean;
  role: "master_admin" | "support" | "read_only" | null;
  reason: string;
  input: string;
  lookup: UseQueryResult<AdminLookupResponse, Error>;
  onInput: (value: string) => void;
  onSearch: (event: React.FormEvent<HTMLFormElement>) => void;
}) {
  const { hasReason, canSearch, input, lookup } = props;
  if (!canSearch) {
    return <Panel title="User and organization lookup" icon={Search}><p className="text-sm text-muted-foreground">A platform-admin role is required to search user and organization records.</p></Panel>;
  }
  const results = lookup.data;
  return (
    <Panel title="User and organization lookup" icon={Search}>
      <form className="flex flex-col gap-2 sm:flex-row" onSubmit={props.onSearch}>
        <Input value={input} onChange={(event) => props.onInput(event.target.value)} placeholder="Email, user ID, organization ID, or domain" aria-label="Search users and organizations" />
        <Button type="submit" disabled={!hasReason || input.trim().length < 2}><Search className="mr-2 h-4 w-4" />Search</Button>
      </form>
      {!hasReason && <p className="mt-3 text-sm text-muted-foreground">Enter a reason above before searching.</p>}
      {hasReason && lookup.isError && <div className="mt-3"><ErrorState msg={errMsg(lookup.error)} onRetry={() => lookup.refetch()} /></div>}
      {hasReason && lookup.isLoading && <div className="mt-3"><TableSkeleton rows={2} /></div>}
      {results && (
        <div className="mt-4 grid gap-5 lg:grid-cols-2">
          <section>
            <h3 className="mb-2 text-sm font-semibold">Users ({results.users.length})</h3>
            {results.users.map((user) => (
              <div key={user.id} className="mb-2 rounded-lg border border-border p-3 text-sm">
                <div className="font-medium">{[user.firstName, user.lastName].filter(Boolean).join(" ") || user.email || "Unnamed user"}</div>
                <div className="text-sm text-muted-foreground">{user.email || "No email"}</div>
                <div className="break-all font-mono text-xs text-muted-foreground">{user.id}</div>
                <div className="mt-1 text-xs">
                  Status: <span className={user.accountStatus === "active" ? "text-emerald-700" : "font-semibold text-destructive"}>{user.accountStatus}</span>
                  {user.emailVerifiedByAdmin && <span className="ml-2 text-emerald-700">Email verified in etch</span>}
                  {user.mergedIntoUserId && <span className="ml-2 text-muted-foreground">Merged into {user.mergedIntoUserId}</span>}
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  Signed up {new Date(user.createdAt).toLocaleDateString()} · Last active {user.lastActiveAt ? new Date(user.lastActiveAt).toLocaleString() : "not recorded"}
                </div>
                <div className="mt-2 text-xs">
                  {user.linkedAccounts.map((account) => (
                    <div key={`${user.id}-${account.organizationId}`}>
                      {account.organizationName} · {account.membershipRole} · {account.planTier} · {account.authProvider} · {account.usage.activeSeats} seats · {account.usage.activeSlabs} slabs · {Object.values(account.usage.monthToDateAiUsage).reduce((a, b) => a + b, 0)} usage units this month
                    </div>
                  ))}
                </div>
                <AdminAccountActions
                  user={user}
                  role={props.role}
                  reason={props.reason}
                  onRefresh={() => void lookup.refetch()}
                />
              </div>
            ))}
            {results.users.length === 0 && <p className="text-sm text-muted-foreground">No users matched.</p>}
          </section>
          <section>
            <h3 className="mb-2 text-sm font-semibold">Organizations ({results.organizations.length})</h3>
            {results.organizations.map((org) => (
              <div key={org.id} className="mb-2 rounded-lg border border-border p-3 text-sm">
                <div className="font-medium">{org.name} · {org.planTier} · {org.status}</div>
                <div className="font-mono text-xs text-muted-foreground">ID {org.id} · /{org.slug} · {org.domain || "domain not set"}</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  Signed up {new Date(org.createdAt).toLocaleDateString()} · Last active {org.lastActiveAt ? new Date(org.lastActiveAt).toLocaleString() : "not recorded"}
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {org.usage.activeSeats} seats · {org.usage.activeSlabs} active slabs · {Object.values(org.usage.monthToDateAiUsage).reduce((a, b) => a + b, 0)} usage units this month
                </div>
                <div className="mt-2 text-xs">{org.linkedAccounts.map((account) => (
                  <div key={account.userId}>{account.email || account.userId} · {account.membershipRole} · {account.authProvider}</div>
                ))}</div>
                <AdminBillingControls
                  organizationId={org.id}
                  role={props.role}
                  reason={props.reason}
                  onRefresh={props.lookup.refetch}
                />
              </div>
            ))}
            {results.organizations.length === 0 && <p className="text-sm text-muted-foreground">No organizations matched.</p>}
          </section>
        </div>
      )}
    </Panel>
  );
}

function PlatformRolesPanel(props: {
  isMasterAdmin: boolean;
  hasReason: boolean;
  masterAdminEmail?: string;
  roles: PlatformAdminRole[];
  error?: Error | null;
  busy: boolean;
  email: string;
  role: PlatformAdminRole["role"];
  onEmail: (value: string) => void;
  onRole: (value: PlatformAdminRole["role"]) => void;
  onAssign: (event: React.FormEvent<HTMLFormElement>) => void;
  onRemove: (role: PlatformAdminRole) => void;
  onRetry: () => void;
}) {
  if (!props.isMasterAdmin) return null;
  return (
    <Panel title="Platform roles" icon={UserCog}>
      <p className="mb-3 text-sm text-muted-foreground">
        Master owner: <strong>{props.masterAdminEmail ?? "etch.rocks.admin@gmail.com"}</strong>. Only this account can assign or remove platform roles.
      </p>
      <form className="grid gap-2 sm:grid-cols-[1fr_180px_auto]" onSubmit={props.onAssign}>
        <Input type="email" required value={props.email} onChange={(event) => props.onEmail(event.target.value)} placeholder="Existing account email" aria-label="Platform admin email" />
        <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={props.role} onChange={(event) => props.onRole(event.target.value as PlatformAdminRole["role"])} aria-label="Platform role">
          <option value="support">Support</option>
          <option value="read_only">Read only</option>
          <option value="master_admin">Master admin</option>
        </select>
        <Button type="submit" disabled={!props.hasReason || props.busy || !props.email.trim()}>{props.busy ? "Saving…" : "Assign role"}</Button>
      </form>
      {props.error && <div className="mt-3"><ErrorState msg={errMsg(props.error)} onRetry={props.onRetry} /></div>}
      <div className="mt-3 divide-y divide-border">
        {props.roles.map((role) => (
          <div key={role.userId} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div>
              <div className="text-sm font-medium">{role.email}</div>
              <div className="text-xs text-muted-foreground">{role.role.replace("_", " ")} · assigned by {role.assignedBy}</div>
            </div>
            <Button variant="outline" size="sm" disabled={props.busy || !props.hasReason} onClick={() => props.onRemove(role)}>
              <Trash2 className="mr-2 h-4 w-4" />Remove
            </Button>
          </div>
        ))}
        {props.roles.length === 0 && <p className="py-2 text-sm text-muted-foreground">No additional roles assigned.</p>}
      </div>
    </Panel>
  );
}

function PlatformAuditPanel(props: {
  hasReason: boolean;
  events: AdminAuditEvent[];
  isLoading: boolean;
  error?: Error | null;
  onRetry: () => void;
}) {
  if (!props.hasReason) return <Panel title="Platform audit log" icon={ScrollText}><p className="text-sm text-muted-foreground">Enter a reason above to view audit events.</p></Panel>;
  if (props.error) return <Panel title="Platform audit log" icon={ScrollText}><ErrorState msg={errMsg(props.error)} onRetry={props.onRetry} /></Panel>;
  if (props.isLoading) return <Panel title="Platform audit log" icon={ScrollText}><TableSkeleton rows={3} /></Panel>;
  return (
    <Panel title="Platform audit log" icon={ScrollText}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b border-border text-left">
            <th className={th}>When</th><th className={th}>Actor</th><th className={th}>Action</th><th className={th}>Target</th><th className={th}>Why</th><th className={th}>Changes</th>
          </tr></thead>
          <tbody>
            {props.events.map((event) => (
              <tr key={event.id} className={rowCls}>
                <td className={td}>{new Date(event.createdAt).toLocaleString()}</td>
                <td className={td}>{event.actorEmail}<span className="block text-xs text-muted-foreground">{event.actorRole.replace("_", " ")}</span></td>
                <td className={td}><code>{event.action}</code></td>
                <td className={td}>{event.targetType}{event.targetId ? ` · ${event.targetId}` : ""}</td>
                <td className={td}>{event.reason}</td>
                <td className={td}><details><summary className="cursor-pointer text-xs text-primary">View</summary><pre className="mt-1 max-w-sm overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify(event.changes, null, 2)}</pre></details></td>
              </tr>
            ))}
            {props.events.length === 0 && <tr><td className={td} colSpan={6}>No admin activity recorded yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function SuperAdminOverviewPanel(props: {
  hasReason: boolean;
  overview: UseQueryResult<SuperAdminOverview, Error>;
  busyOrgId: number | null;
  auditingKey: string | null;
  seoAudits?: SeoAuditsPayload;
  customAuditUrl: string;
  onCustomAuditUrl: (value: string) => void;
  onToggleStatus: (org: OrgHealthRow) => void;
  onRunAudit: (opts: { organizationId?: number | null; targetUrl?: string; key: string }) => void;
  onExport: (org: OrgHealthRow) => void;
  onRequestDelete: (org: OrgHealthRow) => void;
}) {
  if (!props.hasReason) {
    return (
      <div className="space-y-4">
        <Panel title="Completed Organizations — Health, Engagement & Support Actions" icon={Building2}>
          <p className="text-xs text-muted-foreground">Apply a reason above to load organization health, engagement (DAU/WAU/MAU), billing controls, and tenant export/delete actions.</p>
        </Panel>
        <Panel title="SEO / AEO / GEO Monitoring" icon={Globe}>
          <p className="text-xs text-muted-foreground">Apply a reason above to view and run site visibility audits.</p>
        </Panel>
      </div>
    );
  }
  if (props.overview.isError) return <ErrorState msg={errMsg(props.overview.error)} onRetry={() => props.overview.refetch()} />;
  if (!props.overview.data) return <TableSkeleton rows={6} />;
  const { summary, organizations, incompleteSignups } = props.overview.data;
  return (
    <>
      <SuperAdminKpiGrid summary={summary} />
      <Panel title="Completed Organizations — Health, Engagement & Support Actions" icon={ShieldAlert}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-border text-left">
              <th className={th}>Organization</th><th className={th}>Status &amp; Plan</th><th className={th}>DAU / WAU / MAU</th><th className={th}>Abandoned Carts</th><th className={th}>Seats / Slabs / AI</th><th className={th}>Support Actions</th>
            </tr></thead>
            <tbody>{organizations.map((org) => (
              <SuperAdminOrgRow
                key={org.id}
                org={org}
                busyOrgId={props.busyOrgId}
                auditingKey={props.auditingKey}
                onToggleStatus={props.onToggleStatus}
                onRunAudit={(organizationId) => props.onRunAudit({ organizationId, key: `org-${organizationId}` })}
                onExport={props.onExport}
                onRequestDelete={props.onRequestDelete}
              />
            ))}</tbody>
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
                  <div className="text-xs text-muted-foreground mt-0.5">
                    {signup.ownerName ?? "Unnamed founder"}
                    {signup.ownerEmail ? ` · ${signup.ownerEmail}` : " · No email on file"}
                  </div>
                </div>
                <div className="text-xs text-muted-foreground">Onboarding not launched · Started {new Date(signup.createdAt).toLocaleDateString()}</div>
              </div>
            ))}
          </div>
        </Panel>
      )}
      <SuperAdminSeoPanel
        seoAudits={props.seoAudits}
        customAuditUrl={props.customAuditUrl}
        setCustomAuditUrl={props.onCustomAuditUrl}
        auditingKey={props.auditingKey}
        onRunCustomAudit={() => props.onRunAudit({ targetUrl: props.customAuditUrl, key: "custom" })}
      />
    </>
  );
}

export default function SuperAdminPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { isMasterAdmin, platformAdminRole } = useOperator();
  const [busyOrgId, setBusyOrgId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<OrgHealthRow | null>(null);
  const [confirmSlug, setConfirmSlug] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [customAuditUrl, setCustomAuditUrl] = useState("");
  const [auditingKey, setAuditingKey] = useState<string | null>(null);
  const [adminReason, setAdminReason] = useState("");
  const [reasonInput, setReasonInput] = useState("");
  const [lookupInput, setLookupInput] = useState("");
  const [lookupTerm, setLookupTerm] = useState("");
  const [newAdminEmail, setNewAdminEmail] = useState("");
  const [newAdminRole, setNewAdminRole] = useState<PlatformAdminRole["role"]>("support");
  const [roleBusy, setRoleBusy] = useState(false);
  const hasAdminReason = adminReason.trim().length >= 5;

  const seoAudits = useQuery<SeoAuditsPayload>({
    queryKey: ["super-admin-seo-audits", adminReason],
    queryFn: async () => {
      const res = await fetch(apiUrl(withAdminReason("/api/super-admin/seo-audits", adminReason)), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load SEO/AEO/GEO audits (HTTP ${res.status})`);
      return (await res.json()) as SeoAuditsPayload;
    },
    enabled: hasAdminReason,
  });

  const auditEvents = useQuery<{ events: AdminAuditEvent[] }>({
    queryKey: ["super-admin-audit-events", adminReason],
    queryFn: async () => {
      const res = await fetch(apiUrl(withAdminReason("/api/super-admin/audit-events?limit=50", adminReason)), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load audit events (HTTP ${res.status})`);
      return (await res.json()) as { events: AdminAuditEvent[] };
    },
    enabled: hasAdminReason,
  });

  const adminRoles = useQuery<{ masterAdminEmail: string; roles: PlatformAdminRole[] }>({
    queryKey: ["super-admin-admin-roles", adminReason],
    queryFn: async () => {
      const res = await fetch(apiUrl(withAdminReason("/api/super-admin/admin-roles", adminReason)), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load admin roles (HTTP ${res.status})`);
      return (await res.json()) as { masterAdminEmail: string; roles: PlatformAdminRole[] };
    },
    enabled: hasAdminReason && isMasterAdmin,
  });

  const lookup = useQuery<AdminLookupResponse>({
    queryKey: ["super-admin-lookup", lookupTerm, adminReason],
    queryFn: async () => {
      const path = withAdminReason(`/api/super-admin/lookup?q=${encodeURIComponent(lookupTerm)}`, adminReason);
      const res = await fetch(apiUrl(path), { credentials: "include" });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Lookup failed (HTTP ${res.status})`);
      }
      return (await res.json()) as AdminLookupResponse;
    },
    enabled: hasAdminReason && lookupTerm.length >= 2,
  });

  const runAudit = async (opts: { organizationId?: number | null; targetUrl?: string; key: string }) => {
    setAuditingKey(opts.key);
    try {
      const json = await sendSuperAdminRequest<{ seoScore?: number; aeoScore?: number; geoScore?: number }>(
        "/api/super-admin/seo-audits/run",
        "POST",
        { organizationId: opts.organizationId ?? null, targetUrl: opts.targetUrl?.trim() || undefined, useClaude: true },
        "Audit failed",
        adminReason,
      );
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
    queryKey: ["super-admin-overview", adminReason],
    queryFn: async () => {
      const res = await fetch(apiUrl(withAdminReason("/api/super-admin/overview", adminReason)), { credentials: "include" });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Failed to load super-admin overview (HTTP ${res.status})`);
      }
      return (await res.json()) as SuperAdminOverview;
    },
    enabled: hasAdminReason,
  });

  const toggleStatus = async (org: OrgHealthRow) => {
    const nextStatus = org.status === "suspended" ? "active" : "suspended";
    setBusyOrgId(org.id);
    try {
      await sendSuperAdminRequest(`/api/super-admin/organizations/${org.id}/status`, "POST", { status: nextStatus }, "Status update failed", adminReason);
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
    window.open(apiUrl(withAdminReason(`/api/super-admin/organizations/${org.id}/export`, adminReason)), "_blank");
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await sendSuperAdminRequest(`/api/super-admin/organizations/${deleteTarget.id}`, "DELETE", { confirmSlug: confirmSlug.trim() }, "Delete failed", adminReason);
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

  const assignPlatformRole = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setRoleBusy(true);
    try {
      await sendSuperAdminRequest(
        "/api/super-admin/admin-roles",
        "POST",
        { email: newAdminEmail.trim(), role: newAdminRole },
        "Could not assign platform role",
        adminReason,
      );
      setNewAdminEmail("");
      toast({ title: "Platform role assigned", description: `${newAdminEmail.trim()} now has the ${newAdminRole.replace("_", " ")} role.` });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["super-admin-admin-roles"] }),
        qc.invalidateQueries({ queryKey: ["super-admin-audit-events"] }),
      ]);
    } catch (e) {
      toast({ title: "Could not assign platform role", description: errMsg(e), variant: "destructive" });
    } finally {
      setRoleBusy(false);
    }
  };

  const removePlatformRole = async (role: PlatformAdminRole) => {
    if (!window.confirm(`Remove platform access from ${role.email}?`)) return;
    setRoleBusy(true);
    try {
      await sendSuperAdminRequest(
        `/api/super-admin/admin-roles/${encodeURIComponent(role.userId)}`,
        "DELETE",
        {},
        "Could not remove platform role",
        adminReason,
      );
      toast({ title: "Platform role removed", description: `${role.email} can no longer access the admin console.` });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["super-admin-admin-roles"] }),
        qc.invalidateQueries({ queryKey: ["super-admin-audit-events"] }),
      ]);
    } catch (e) {
      toast({ title: "Could not remove platform role", description: errMsg(e), variant: "destructive" });
    } finally {
      setRoleBusy(false);
    }
  };

  const applyAdminReason = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (reasonInput.trim().length >= 5) setAdminReason(reasonInput.trim());
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Etch Platform Admin Console"
        kicker="Role-controlled user and organization support, platform metrics, and audited administration"
      >
        <Button
          variant="outline"
          size="sm"
          onClick={() => overview.refetch()}
          disabled={!hasAdminReason}
          data-testid="button-refresh-super-admin"
        >
          <RotateCw className={cn("w-4 h-4", overview.isFetching && "animate-spin")} />
          Refresh
        </Button>
      </PageHeader>

      <AdminReasonPanel
        reason={adminReason}
        reasonInput={reasonInput}
        onInput={setReasonInput}
        onApply={applyAdminReason}
        onQuickApply={(preset) => {
          setReasonInput(preset);
          setAdminReason(preset);
        }}
      />

      <AdminLookupPanel
        hasReason={hasAdminReason}
        canSearch={platformAdminRole !== null}
        role={platformAdminRole}
        reason={adminReason}
        input={lookupInput}
        lookup={lookup}
        onInput={setLookupInput}
        onSearch={(event) => {
          event.preventDefault();
          setLookupTerm(lookupInput.trim());
        }}
      />

      <PlatformRolesPanel
        isMasterAdmin={isMasterAdmin}
        hasReason={hasAdminReason}
        masterAdminEmail={adminRoles.data?.masterAdminEmail}
        roles={adminRoles.data?.roles ?? []}
        error={adminRoles.error}
        busy={roleBusy}
        email={newAdminEmail}
        role={newAdminRole}
        onEmail={setNewAdminEmail}
        onRole={setNewAdminRole}
        onAssign={(event) => void assignPlatformRole(event)}
        onRemove={(role) => void removePlatformRole(role)}
        onRetry={() => adminRoles.refetch()}
      />

      <PlatformAuditPanel
        hasReason={hasAdminReason}
        events={auditEvents.data?.events ?? []}
        isLoading={auditEvents.isLoading}
        error={auditEvents.error}
        onRetry={() => auditEvents.refetch()}
      />

      <AdminProductControls
        hasReason={hasAdminReason}
        reason={adminReason}
        role={platformAdminRole}
        onAuditChanged={() => void qc.invalidateQueries({ queryKey: ["super-admin-audit-events"] })}
      />

      <AdminOperationsPanel
        hasReason={hasAdminReason}
        reason={adminReason}
        role={platformAdminRole}
        onAuditChanged={() => void qc.invalidateQueries({ queryKey: ["super-admin-audit-events"] })}
      />

      <AdminStorageCostsPanel hasReason={hasAdminReason} reason={adminReason} />

      <SuperAdminOverviewPanel
        hasReason={hasAdminReason}
        overview={overview}
        busyOrgId={busyOrgId}
        auditingKey={auditingKey}
        seoAudits={seoAudits.data}
        customAuditUrl={customAuditUrl}
        onCustomAuditUrl={setCustomAuditUrl}
        onToggleStatus={(org) => void toggleStatus(org)}
        onRunAudit={(opts) => void runAudit(opts)}
        onExport={exportTenant}
        onRequestDelete={(org) => {
          setDeleteTarget(org);
          setConfirmSlug("");
        }}
      />

      <SuperAdminDeleteTenantDialog
        deleteTarget={deleteTarget}
        confirmSlug={confirmSlug}
        setConfirmSlug={setConfirmSlug}
        deleting={deleting}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}
