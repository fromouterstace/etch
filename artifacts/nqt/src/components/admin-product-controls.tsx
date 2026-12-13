import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { DollarSign, Flag, Gauge, Megaphone, ShieldAlert, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { errMsg, usd } from "@/lib/fmt";

type AdminRole = "master_admin" | "support" | "read_only" | null;
type FlagScope = "global" | "organization" | "user";
type AnnouncementSeverity = "info" | "warning" | "critical";

interface FeatureFlagItem {
  id: number;
  flagKey: string;
  scopeType: FlagScope;
  scopeKey: string;
  organizationId: number | null;
  userId: string | null;
  enabled: boolean;
  killSwitch: boolean;
  rolloutPercent: number;
  description: string | null;
  updatedBy: string;
  updatedAt: string;
}

interface QuotaOverrideItem {
  id: number;
  organizationId: number;
  organizationName: string;
  organizationSlug: string;
  maxSeats: number | null;
  maxActiveSlabs: number | null;
  maxMonthlyAiIngests: number | null;
  requestsPerMinute: number | null;
  expiresAt: string | null;
  updatedBy: string;
  updatedAt: string;
}

interface AnnouncementItem {
  id: number;
  title: string;
  message: string;
  severity: AnnouncementSeverity;
  active: boolean;
  startsAt: string;
  endsAt: string | null;
  createdBy: string;
  updatedAt: string;
}

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;
const withReason = (path: string, reason: string) =>
  `${path}${path.includes("?") ? "&" : "?"}reason=${encodeURIComponent(reason.trim())}`;

async function sendOpsRequest<T>(
  path: string,
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  reason: string,
  body: Record<string, unknown> = {},
): Promise<T> {
  const res = await fetch(apiUrl(path), {
    method,
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, reason: reason.trim() }),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (HTTP ${res.status})`);
  return data;
}

function FeatureFlagsSection({
  flags,
  hasReason,
  canWrite,
  reason,
  onChanged,
}: {
  flags: FeatureFlagItem[];
  hasReason: boolean;
  canWrite: boolean;
  reason: string;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [flagKey, setFlagKey] = useState("");
  const [scopeType, setScopeType] = useState<FlagScope>("global");
  const [orgId, setOrgId] = useState("");
  const [userId, setUserId] = useState("");
  const [rolloutPercent, setRolloutPercent] = useState("100");
  const [enabled, setEnabled] = useState(true);
  const [killSwitch, setKillSwitch] = useState(false);
  const [busy, setBusy] = useState(false);

  const saveFlag = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await sendOpsRequest("/api/super-admin/operations/feature-flags", "PUT", reason, {
        flagKey: flagKey.trim(),
        scopeType,
        organizationId: scopeType === "organization" ? Number(orgId) : undefined,
        userId: scopeType === "user" ? userId.trim() : undefined,
        enabled,
        killSwitch,
        rolloutPercent: Number(rolloutPercent),
      });
      toast({ title: "Feature flag saved" });
      setFlagKey("");
      onChanged();
    } catch (err) {
      toast({ title: "Could not save feature flag", description: errMsg(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const toggleKillSwitch = async (flag: FeatureFlagItem) => {
    setBusy(true);
    try {
      await sendOpsRequest("/api/super-admin/operations/feature-flags", "PUT", reason, {
        flagKey: flag.flagKey,
        scopeType: flag.scopeType,
        organizationId: flag.organizationId ?? undefined,
        userId: flag.userId ?? undefined,
        enabled: flag.enabled,
        killSwitch: !flag.killSwitch,
        rolloutPercent: flag.rolloutPercent,
      });
      toast({ title: !flag.killSwitch ? "Kill switch activated" : "Kill switch cleared" });
      onChanged();
    } catch (err) {
      toast({ title: "Could not update flag", description: errMsg(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const deleteFlag = async (id: number) => {
    setBusy(true);
    try {
      await sendOpsRequest(`/api/super-admin/operations/feature-flags/${id}`, "DELETE", reason);
      toast({ title: "Feature flag removed" });
      onChanged();
    } catch (err) {
      toast({ title: "Could not remove flag", description: errMsg(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-4 space-y-4">
      <div className="flex items-center gap-2">
        <Flag className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-semibold">Feature Flags, Gradual Rollouts & Kill Switches</h3>
      </div>

      {canWrite && (
        <form onSubmit={(e) => void saveFlag(e)} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6 items-end">
          <Input placeholder="flag_key (e.g. ai_beta)" value={flagKey} onChange={(e) => setFlagKey(e.target.value)} required />
          <select
            aria-label="Flag scope"
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            value={scopeType}
            onChange={(e) => setScopeType(e.target.value as FlagScope)}
          >
            <option value="global">Global</option>
            <option value="organization">Organization</option>
            <option value="user">User</option>
          </select>
          {scopeType === "organization" && (
            <Input type="number" min={1} placeholder="Org ID" value={orgId} onChange={(e) => setOrgId(e.target.value)} required />
          )}
          {scopeType === "user" && (
            <Input placeholder="User ID" value={userId} onChange={(e) => setUserId(e.target.value)} required />
          )}
          <Input
            type="number"
            min={0}
            max={100}
            placeholder="Rollout %"
            value={rolloutPercent}
            onChange={(e) => setRolloutPercent(e.target.value)}
            aria-label="Rollout percentage"
          />
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            Enabled
            <input type="checkbox" checked={killSwitch} onChange={(e) => setKillSwitch(e.target.checked)} className="ml-2" />
            Kill switch
          </label>
          <Button size="sm" type="submit" disabled={busy}>Save flag</Button>
        </form>
      )}

      {!hasReason ? (
        <p className="text-xs text-muted-foreground">Apply a reason above to load feature flags and enable editing.</p>
      ) : flags.length === 0 ? (
        <p className="text-xs text-muted-foreground">No feature flags configured yet.</p>
      ) : (
        <div className="divide-y divide-border text-xs">
          {flags.map((flag) => (
            <div key={flag.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  <span>{flag.flagKey}</span>
                  <span className="rounded bg-secondary px-1.5 py-0.5 text-[11px]">{flag.scopeKey}</span>
                  <span className="text-muted-foreground">{flag.rolloutPercent}% rollout</span>
                  {flag.killSwitch && (
                    <span className="inline-flex items-center gap-1 rounded bg-destructive/15 px-1.5 py-0.5 text-[11px] text-destructive">
                      <ShieldAlert className="h-3 w-3" />Kill switch active
                    </span>
                  )}
                  {!flag.killSwitch && (
                    <span className={flag.enabled ? "text-emerald-600" : "text-muted-foreground"}>
                      {flag.enabled ? "Enabled" : "Disabled"}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground">Updated by {flag.updatedBy}</p>
              </div>
              {canWrite && (
                <div className="flex items-center gap-2">
                  <Button size="sm" variant={flag.killSwitch ? "outline" : "destructive"} disabled={busy} onClick={() => void toggleKillSwitch(flag)}>
                    {flag.killSwitch ? "Clear kill switch" : "Kill switch"}
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void deleteFlag(flag.id)} aria-label={`Delete ${flag.flagKey}`}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function QuotaOverridesSection({
  overrides,
  hasReason,
  canWrite,
  reason,
  onChanged,
}: {
  overrides: QuotaOverrideItem[];
  hasReason: boolean;
  canWrite: boolean;
  reason: string;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [orgId, setOrgId] = useState("");
  const [maxSeats, setMaxSeats] = useState("");
  const [maxSlabs, setMaxSlabs] = useState("");
  const [maxAi, setMaxAi] = useState("");
  const [rpm, setRpm] = useState("");
  const [busy, setBusy] = useState(false);

  const saveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await sendOpsRequest(`/api/super-admin/operations/quota-overrides/${Number(orgId)}`, "PUT", reason, {
        maxSeats: maxSeats === "" ? null : Number(maxSeats),
        maxActiveSlabs: maxSlabs === "" ? null : Number(maxSlabs),
        maxMonthlyAiIngests: maxAi === "" ? null : Number(maxAi),
        requestsPerMinute: rpm === "" ? null : Number(rpm),
      });
      toast({ title: "Quota and rate-limit override saved" });
      setOrgId("");
      setMaxSeats("");
      setMaxSlabs("");
      setMaxAi("");
      setRpm("");
      onChanged();
    } catch (err) {
      toast({ title: "Could not save override", description: errMsg(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const removeOverride = async (organizationId: number) => {
    setBusy(true);
    try {
      await sendOpsRequest(`/api/super-admin/operations/quota-overrides/${organizationId}`, "DELETE", reason);
      toast({ title: "Override removed" });
      onChanged();
    } catch (err) {
      toast({ title: "Could not remove override", description: errMsg(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-4 space-y-4">
      <div className="flex items-center gap-2">
        <Gauge className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-semibold">Quota & Rate-Limit Overrides</h3>
      </div>

      {canWrite && (
        <form onSubmit={(e) => void saveOverride(e)} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
          <Input type="number" min={1} placeholder="Org ID" value={orgId} onChange={(e) => setOrgId(e.target.value)} required />
          <Input type="number" min={0} placeholder="Max seats" value={maxSeats} onChange={(e) => setMaxSeats(e.target.value)} />
          <Input type="number" min={0} placeholder="Max slabs" value={maxSlabs} onChange={(e) => setMaxSlabs(e.target.value)} />
          <Input type="number" min={0} placeholder="Max AI/mo" value={maxAi} onChange={(e) => setMaxAi(e.target.value)} />
          <Input type="number" min={1} placeholder="Req / min" value={rpm} onChange={(e) => setRpm(e.target.value)} />
          <Button size="sm" type="submit" disabled={busy}>Save override</Button>
        </form>
      )}

      {!hasReason ? (
        <p className="text-xs text-muted-foreground">Apply a reason above to load quota and rate-limit overrides.</p>
      ) : overrides.length === 0 ? (
        <p className="text-xs text-muted-foreground">No active quota or rate-limit overrides.</p>
      ) : (
        <div className="divide-y divide-border text-xs">
          {overrides.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div>
                <span className="font-medium">{item.organizationName}</span>{" "}
                <span className="text-muted-foreground">(#{item.organizationId})</span>
                <div className="text-muted-foreground">
                  Seats: {item.maxSeats ?? "plan default"} · Slabs: {item.maxActiveSlabs ?? "plan default"} · AI/mo: {item.maxMonthlyAiIngests ?? "plan default"} · Rate: {item.requestsPerMinute ? `${item.requestsPerMinute}/min` : "unlimited"}
                </div>
              </div>
              {canWrite && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void removeOverride(item.organizationId)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function AnnouncementsSection({
  announcements,
  hasReason,
  canWrite,
  reason,
  onChanged,
}: {
  announcements: AnnouncementItem[];
  hasReason: boolean;
  canWrite: boolean;
  reason: string;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [severity, setSeverity] = useState<AnnouncementSeverity>("info");
  const [busy, setBusy] = useState(false);

  const createAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await sendOpsRequest("/api/super-admin/operations/announcements", "POST", reason, {
        title: title.trim(),
        message: message.trim(),
        severity,
        active: true,
      });
      toast({ title: "Maintenance announcement published" });
      setTitle("");
      setMessage("");
      onChanged();
    } catch (err) {
      toast({ title: "Could not publish announcement", description: errMsg(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (item: AnnouncementItem) => {
    setBusy(true);
    try {
      await sendOpsRequest(`/api/super-admin/operations/announcements/${item.id}`, "PATCH", reason, {
        active: !item.active,
      });
      toast({ title: !item.active ? "Announcement activated" : "Announcement paused" });
      onChanged();
    } catch (err) {
      toast({ title: "Could not update announcement", description: errMsg(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const deleteAnnouncement = async (id: number) => {
    setBusy(true);
    try {
      await sendOpsRequest(`/api/super-admin/operations/announcements/${id}`, "DELETE", reason);
      toast({ title: "Announcement deleted" });
      onChanged();
    } catch (err) {
      toast({ title: "Could not delete announcement", description: errMsg(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-4 space-y-4">
      <div className="flex items-center gap-2">
        <Megaphone className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-semibold">Maintenance Notices & Announcements</h3>
      </div>

      {canWrite && (
        <form onSubmit={(e) => void createAnnouncement(e)} className="grid gap-2 sm:grid-cols-[1fr_2fr_auto_auto]">
          <Input placeholder="Notice title" value={title} onChange={(e) => setTitle(e.target.value)} required />
          <Input placeholder="Maintenance message shown to users" value={message} onChange={(e) => setMessage(e.target.value)} required />
          <select
            aria-label="Announcement severity"
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            value={severity}
            onChange={(e) => setSeverity(e.target.value as AnnouncementSeverity)}
          >
            <option value="info">Info</option>
            <option value="warning">Warning</option>
            <option value="critical">Critical</option>
          </select>
          <Button size="sm" type="submit" disabled={busy}>Publish</Button>
        </form>
      )}

      {!hasReason ? (
        <p className="text-xs text-muted-foreground">Apply a reason above to load and publish maintenance announcements.</p>
      ) : announcements.length === 0 ? (
        <p className="text-xs text-muted-foreground">No announcements configured.</p>
      ) : (
        <div className="divide-y divide-border text-xs">
          {announcements.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 font-medium">
                  <span>{item.title}</span>
                  <span className="rounded bg-secondary px-1.5 py-0.5 text-[11px] uppercase">{item.severity}</span>
                  <span className={item.active ? "text-emerald-600" : "text-muted-foreground"}>
                    {item.active ? "Active" : "Paused"}
                  </span>
                </div>
                <p className="text-muted-foreground">{item.message}</p>
              </div>
              {canWrite && (
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void toggleActive(item)}>
                    {item.active ? "Pause" : "Activate"}
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void deleteAnnouncement(item.id)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

interface PricingPlanItem {
  id: string;
  name: string;
  description: string | null;
  prices: Array<{
    id: string;
    unitAmount: number | null;
    currency: string;
    interval: string | null;
    active: boolean;
  }>;
}

function PlanPricingSection({
  plans,
  liveStripeConnected,
  hasReason,
  canWrite,
  reason,
  onChanged,
}: {
  plans: PricingPlanItem[];
  liveStripeConnected: boolean;
  hasReason: boolean;
  canWrite: boolean;
  reason: string;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [intervals, setIntervals] = useState<Record<string, "month" | "year">>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const updatePrice = async (plan: PricingPlanItem) => {
    const rawUsd = Number(amounts[plan.id] ?? "");
    const interval = intervals[plan.id] ?? "month";
    if (!Number.isFinite(rawUsd) || rawUsd < 0) {
      toast({ title: "Enter a valid USD amount", variant: "destructive" });
      return;
    }
    setBusyId(plan.id);
    try {
      await sendOpsRequest("/api/super-admin/operations/pricing/update", "POST", reason, {
        productId: plan.id,
        unitAmountCents: Math.round(rawUsd * 100),
        currency: "usd",
        interval,
      });
      toast({
        title: `Updated ${plan.name} price in Stripe`,
        description: `New checkouts will charge ${usd(rawUsd)}/${interval}. Existing subscribers stay on their current price.`,
      });
      setAmounts((prev) => ({ ...prev, [plan.id]: "" }));
      onChanged();
    } catch (err) {
      toast({ title: "Could not update Stripe price", description: errMsg(err), variant: "destructive" });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <DollarSign className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-semibold">Plan Pricing (Stripe)</h3>
        </div>
        {hasReason && (
          <span className="text-[11px] text-muted-foreground">
            {liveStripeConnected ? "Connected to live Stripe API" : "Showing synced Stripe catalog"}
          </span>
        )}
      </div>

      {!hasReason ? (
        <p className="text-xs text-muted-foreground">Apply a reason above to load Stripe plan pricing and update rates.</p>
      ) : plans.length === 0 ? (
        <p className="text-xs text-muted-foreground">No active Stripe products found yet.</p>
      ) : (
        <div className="divide-y divide-border text-xs">
          {plans.map((plan) => (
            <div key={plan.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="space-y-0.5">
                <div className="font-medium">{plan.name} <span className="font-mono text-[11px] text-muted-foreground">({plan.id})</span></div>
                {plan.description && <p className="text-muted-foreground">{plan.description}</p>}
                <div className="flex flex-wrap gap-2 pt-0.5">
                  {plan.prices.length === 0 ? (
                    <span className="text-muted-foreground">No active prices</span>
                  ) : (
                    plan.prices.map((pr) => (
                      <span key={pr.id} className="rounded bg-secondary px-2 py-0.5 font-medium">
                        {pr.unitAmount != null ? usd(pr.unitAmount / 100) : "Custom"}/{pr.interval ?? "once"}
                      </span>
                    ))
                  )}
                </div>
              </div>
              {canWrite && (
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder="New USD"
                    className="h-8 w-28 text-xs"
                    value={amounts[plan.id] ?? ""}
                    onChange={(e) => setAmounts((prev) => ({ ...prev, [plan.id]: e.target.value }))}
                    aria-label={`New USD price for ${plan.name}`}
                  />
                  <select
                    aria-label={`Billing interval for ${plan.name}`}
                    className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                    value={intervals[plan.id] ?? "month"}
                    onChange={(e) => setIntervals((prev) => ({ ...prev, [plan.id]: e.target.value as "month" | "year" }))}
                  >
                    <option value="month">/ month</option>
                    <option value="year">/ year</option>
                  </select>
                  <Button size="sm" disabled={busyId === plan.id || !(amounts[plan.id] ?? "").trim()} onClick={() => void updatePrice(plan)}>
                    {busyId === plan.id ? "Updating..." : "Update price"}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export function AdminProductControls({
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
  const canWrite = role === "master_admin" && hasReason;

  const flags = useQuery<{ flags: FeatureFlagItem[] }>({
    queryKey: ["super-admin-ops-flags", reason],
    queryFn: async () => {
      const res = await fetch(apiUrl(withReason("/api/super-admin/operations/feature-flags", reason)), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load feature flags (HTTP ${res.status})`);
      return (await res.json()) as { flags: FeatureFlagItem[] };
    },
    enabled: hasReason,
  });

  const overrides = useQuery<{ overrides: QuotaOverrideItem[] }>({
    queryKey: ["super-admin-ops-overrides", reason],
    queryFn: async () => {
      const res = await fetch(apiUrl(withReason("/api/super-admin/operations/quota-overrides", reason)), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load quota overrides (HTTP ${res.status})`);
      return (await res.json()) as { overrides: QuotaOverrideItem[] };
    },
    enabled: hasReason,
  });

  const announcements = useQuery<{ announcements: AnnouncementItem[] }>({
    queryKey: ["super-admin-ops-announcements", reason],
    queryFn: async () => {
      const res = await fetch(apiUrl(withReason("/api/super-admin/operations/announcements", reason)), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load announcements (HTTP ${res.status})`);
      return (await res.json()) as { announcements: AnnouncementItem[] };
    },
    enabled: hasReason,
  });

  const pricing = useQuery<{ plans: PricingPlanItem[]; liveStripeConnected: boolean }>({
    queryKey: ["super-admin-ops-pricing", reason],
    queryFn: async () => {
      const res = await fetch(apiUrl(withReason("/api/super-admin/operations/pricing", reason)), { credentials: "include" });
      if (!res.ok) throw new Error(`Failed to load Stripe pricing (HTTP ${res.status})`);
      return (await res.json()) as { plans: PricingPlanItem[]; liveStripeConnected: boolean };
    },
    enabled: hasReason,
  });

  return (
    <div className="space-y-4">
      <PlanPricingSection
        plans={pricing.data?.plans ?? []}
        liveStripeConnected={Boolean(pricing.data?.liveStripeConnected)}
        hasReason={hasReason}
        canWrite={canWrite}
        reason={reason}
        onChanged={() => {
          void pricing.refetch();
          onAuditChanged();
        }}
      />
      <FeatureFlagsSection
        flags={flags.data?.flags ?? []}
        hasReason={hasReason}
        canWrite={canWrite}
        reason={reason}
        onChanged={() => {
          void flags.refetch();
          onAuditChanged();
        }}
      />
      <QuotaOverridesSection
        overrides={overrides.data?.overrides ?? []}
        hasReason={hasReason}
        canWrite={canWrite}
        reason={reason}
        onChanged={() => {
          void overrides.refetch();
          onAuditChanged();
        }}
      />
      <AnnouncementsSection
        announcements={announcements.data?.announcements ?? []}
        hasReason={hasReason}
        canWrite={canWrite}
        reason={reason}
        onChanged={() => {
          void announcements.refetch();
          onAuditChanged();
        }}
      />
    </div>
  );
}
