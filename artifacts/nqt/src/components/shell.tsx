import { type ReactNode, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import {
  ArrowRight,
  Boxes,
  Users,
  Mountain,
  Warehouse,
  Globe,
  FileText,
  Receipt,
  CreditCard,
  BarChart3,
  Menu,
  X,
  Settings,
  Container,
  LogOut,
  ShieldCheck,
  Sparkles,
  BookOpen,
  ChevronDown,
} from "lucide-react";
import { useAuth } from "@workspace/replit-auth-web";
import { useOperator } from "@/lib/operator";
import { salesProfileSlug } from "@/lib/operator-selection";
import { cn } from "@/lib/utils";
import { VanessaAssistant } from "@/components/vanessa-assistant";
import foundationalStandardsUrl from "@assets/etch_Foundational_Standards_1796954323805.pdf?url";

const NAV = [
  { href: "/suppliers", label: "Suppliers", icon: Boxes, match: ["/suppliers", "/birthstones"] },
  { href: "/clients", label: "Clients", icon: Users, match: ["/clients"] },
  { href: "/inventory", label: "Natural Stone Inventory", icon: Mountain, match: ["/inventory", "/slabs"] },
  { href: "/warehouse", label: "Warehouse", icon: Warehouse, match: ["/warehouse", "/dens"] },
  { href: "/procurement", label: "Procurement", icon: Container, match: ["/procurement"] },
  { href: "/onsite-inventory", label: "On-Site Inventory", icon: Globe, match: ["/onsite-inventory"] },
  { href: "/sales-quote-builder", label: "Sales Quote Builder", icon: FileText, match: ["/sales-quote-builder", "/quotes"] },
  { href: "/sales-invoicing", label: "Sales Invoicing", icon: Receipt, match: ["/sales-invoicing"] },
  { href: "/payments", label: "Payments & Finance", icon: CreditCard, match: ["/payments"] },
  { href: "/reporting", label: "Reporting", icon: BarChart3, match: ["/reporting"] },
  { href: "/onboarding", label: "Vanessa", icon: Sparkles, match: ["/onboarding"] },
  { href: "/settings", label: "Settings", icon: Settings, match: ["/settings"] },
];

const initials = (n: string) => n.split(/\s+/).map((w) => w[0]).join("").slice(0, 3).toUpperCase();
const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

function SidebarBrandHeader({
  orgName,
  orgLogoUrl,
  organizationId,
  organizations,
  switchingOrg,
  onSwitchOrganization,
  close,
}: {
  orgName: string;
  orgLogoUrl: string | null;
  organizationId: number | undefined;
  organizations: Array<{ id: number; name: string; role: string }>;
  switchingOrg: boolean;
  onSwitchOrganization: (id: number) => Promise<void>;
  close: () => void;
}) {
  return (
    <div className="flex items-center gap-3 px-4 py-4 border-b border-border">
      <Link
        href="/"
        onClick={close}
        className="w-11 h-11 rounded-lg bg-[#141414] text-white grid place-items-center font-extrabold text-[15px] tracking-[-0.04em] overflow-hidden shrink-0"
        style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif" }}
      >
        {orgLogoUrl ? (
          <img src={orgLogoUrl} alt={orgName} className="w-full h-full object-contain bg-white p-1" />
        ) : (
          <span>
            <span className="text-[#DF3E2E]">e</span>tch
          </span>
        )}
      </Link>
      <div className="min-w-0 flex-1">
        {organizations.length > 1 ? (
          <select
            aria-label="Switch organization"
            data-testid="select-active-organization"
            value={organizationId ?? ""}
            disabled={switchingOrg}
            onChange={(e) => {
              const nextId = Number(e.target.value);
              if (Number.isInteger(nextId) && nextId > 0) {
                void onSwitchOrganization(nextId);
              }
            }}
            className="w-full font-bold text-[14px] leading-tight bg-transparent border border-border rounded-md px-2 py-1 truncate focus:outline-none focus:ring-1 focus:ring-primary"
          >
            {organizations.map((org) => (
              <option key={org.id} value={org.id}>
                {org.name} ({org.role})
              </option>
            ))}
          </select>
        ) : (
          <div className="font-bold text-[15px] leading-tight truncate" data-testid="text-org-name">
            {orgName}
          </div>
        )}
        <div className="text-xs text-muted-foreground mt-0.5">etch · Lifecycle Manager</div>
      </div>
    </div>
  );
}

function SidebarOperatorFooter({
  user,
  membershipRole,
  selectionReady,
  close,
}: {
  user: { initials?: string | null; fullName?: string | null; userCode?: string | null } | undefined;
  membershipRole: string | undefined;
  selectionReady: boolean;
  close: () => void;
}) {
  const { logout } = useAuth();
  return (
    <div className="border-t border-border px-4 py-3 space-y-2">
      <div className="flex items-center gap-2.5">
        <span className="w-9 h-9 rounded-full bg-accent text-white grid place-items-center text-xs font-semibold shrink-0">
          {user?.initials ?? "--"}
        </span>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium truncate" data-testid="text-operator-name">
            {user?.fullName ?? (selectionReady ? "Signed-in member" : "Loading")}
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground truncate font-mono">
            <ShieldCheck className="w-3 h-3 text-emerald-600 shrink-0" />
            <span className="truncate">{membershipRole ?? user?.userCode ?? ""}</span>
          </div>
        </div>
        <Link
          href="/governance"
          onClick={close}
          data-testid="link-governance"
          className="p-1.5 rounded-md hover:bg-secondary text-muted-foreground hover:text-foreground"
          title="Governance & Seats"
        >
          <Settings className="w-4 h-4" />
        </Link>
        <button
          type="button"
          onClick={logout}
          data-testid="link-sign-out"
          className="p-1.5 rounded-md hover:bg-secondary text-muted-foreground hover:text-foreground"
          title="Sign out"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

function SidebarBody({ close }: { close: () => void }) {
  const [loc] = useLocation();
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const {
    organization,
    organizations,
    membership,
    switchingOrg,
    switchOrganization,
    isPlatformAdmin,
    user,
    selectionReady,
    salesUsers,
    salesRepCode,
    setSalesRepCode,
    salesProfileReady,
  } = useOperator();
  const orgName = organization?.name ?? "etch";
  const orgLogoUrl = organization?.logoUrl ?? null;
  const showroomHref = organization?.slug ? `/showroom/${organization.slug}` : "/onsite-inventory";

  return (
    <div className="flex flex-col h-full">
      <SidebarBrandHeader
        orgName={orgName}
        orgLogoUrl={orgLogoUrl}
        organizationId={organization?.id}
        organizations={organizations}
        switchingOrg={switchingOrg}
        onSwitchOrganization={switchOrganization}
        close={close}
      />

      <nav className="px-3 py-4 space-y-1">
        {NAV.map((n) => {
          const href = n.href === "/onsite-inventory" ? showroomHref : n.href;
          const active =
            n.match.some((m) => loc.startsWith(m)) ||
            (n.href === "/onsite-inventory" && loc.startsWith("/showroom/"));
          return (
            <Link
              key={n.href}
              href={href}
              onClick={close}
              data-testid={"link-nav-" + n.href.slice(1)}
              className={cn(
                "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors",
                active
                  ? "bg-secondary font-medium text-foreground"
                  : "text-foreground/75 hover:bg-secondary/70 hover:text-foreground",
              )}
            >
              <n.icon className="w-4 h-4 shrink-0" strokeWidth={1.75} />
              {n.label}
            </Link>
          );
        })}
        {isPlatformAdmin && (
          <Link
            href="/super-admin"
            onClick={close}
            data-testid="link-nav-super-admin"
            className={cn(
              "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors",
              loc.startsWith("/super-admin")
                ? "bg-secondary font-medium text-foreground"
                : "text-foreground/75 hover:bg-secondary/70 hover:text-foreground",
            )}
          >
            <ShieldCheck className="w-4 h-4 shrink-0 text-primary" strokeWidth={1.75} />
            Master Admin
          </Link>
        )}
        <div className="pt-2">
          <button
            type="button"
            onClick={() => setResourcesOpen((value) => !value)}
            aria-expanded={resourcesOpen}
            data-testid="button-resources"
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-foreground/75 transition-colors hover:bg-secondary/70 hover:text-foreground"
          >
            <BookOpen className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span className="flex-1 text-left">Resources</span>
            <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", resourcesOpen && "rotate-180")} />
          </button>
          {resourcesOpen && (
            <div className="ml-7 mt-1 space-y-1 border-l border-border pl-3">
              <a href={foundationalStandardsUrl} target="_blank" rel="noreferrer" onClick={close} data-testid="link-foundational-standards" className="block rounded-md px-2 py-2 text-xs text-foreground/70 hover:bg-secondary/70 hover:text-foreground">Foundational Standards</a>
              <Link href="/own-your-data" onClick={close} data-testid="link-own-your-data" className="block rounded-md px-2 py-2 text-xs text-foreground/70 hover:bg-secondary/70 hover:text-foreground">Own Your Data</Link>
              <Link href="/faq" onClick={close} data-testid="link-resources-faq" className="block rounded-md px-2 py-2 text-xs text-foreground/70 hover:bg-secondary/70 hover:text-foreground">Help & FAQ</Link>
            </div>
          )}
        </div>
      </nav>

      <div className="px-6 pt-2 pb-2 text-[11px] font-semibold tracking-wider text-muted-foreground">
        SALES PROFILES
      </div>
      <div className="flex-1 overflow-y-auto px-3 space-y-0.5">
        {salesUsers.map((u) => (
          <Link
            href={`/sales/${salesProfileSlug(u.fullName)}`}
            key={u.userCode}
            data-testid={"link-sales-profile-" + u.userCode}
            onClick={() => {
              setSalesRepCode(u.userCode);
              close();
            }}
            className={cn(
              "w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left transition-colors",
              u.userCode === salesRepCode ? "bg-sky-50 ring-1 ring-sky-100" : "hover:bg-secondary/70",
              !salesProfileReady && "pointer-events-none opacity-50",
            )}
          >
            <span className="w-8 h-8 rounded-full bg-sky-100 text-sky-700 grid place-items-center text-[10.5px] font-semibold shrink-0">
              {u.initials || initials(u.fullName)}
            </span>
            <span className="min-w-0">
              <span className="block text-[13px] truncate">{u.fullName}</span>
              <span className="block text-[11px] text-muted-foreground truncate">{u.role}</span>
            </span>
          </Link>
        ))}
        {salesProfileReady && salesUsers.length === 0 && (
          <div className="px-3 py-2 text-xs text-muted-foreground">
            No Sales Representative, Leader, or Director profiles are configured.
          </div>
        )}
      </div>

      <SidebarOperatorFooter
        user={user}
        membershipRole={membership?.role}
        selectionReady={selectionReady}
        close={close}
      />
    </div>
  );
}

type OnboardingStatusPayload = {
  organizationId: number;
  organizationName: string;
  organizationSlug: string;
  totalSteps: number;
  completedCount: number;
  missingSteps: Array<{ key: string; label: string; href: string }>;
  isComplete: boolean;
  planTier?: string;
  trialEndsAt?: string | null;
  trialDaysRemaining?: number | null;
  hasActiveSubscription?: boolean;
};

function TrialCountdownBanner({ trialDaysRemaining }: { trialDaysRemaining: number }) {
  return (
    <div
      data-testid="banner-trial-days-remaining"
      className={cn(
        "rounded-lg border px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs",
        trialDaysRemaining <= 5
          ? "border-red-300 bg-red-50/90 text-red-950"
          : "border-border bg-card text-foreground",
      )}
    >
      <span className="font-medium">
        {trialDaysRemaining === 0
          ? "Your free trial has ended — workspace is in read-only mode."
          : `${trialDaysRemaining} ${trialDaysRemaining === 1 ? "day" : "days"} remaining in your free trial`}
      </span>
      <Link
        href="/settings"
        data-testid="link-manage-trial-plan"
        className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
      >
        Manage plan
        <ArrowRight className="h-3 w-3" />
      </Link>
    </div>
  );
}

function OnboardingFinishBanner() {
  const { organization } = useOperator();
  const orgId = organization?.id ?? null;
  const storageKey = orgId ? `etch:dismiss-onboarding-banner:${orgId}` : null;
  const [dismissed, setDismissed] = useState<boolean>(() => {
    if (!storageKey || typeof window === "undefined") return false;
    return window.sessionStorage.getItem(storageKey) === "1";
  });

  const { data } = useQuery<OnboardingStatusPayload>({
    queryKey: ["onboarding-status", orgId],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/onboarding/status"), { credentials: "include" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as OnboardingStatusPayload;
    },
    enabled: Boolean(orgId),
    staleTime: 30_000,
  });

  if (!data) {
    return null;
  }

  const showOnboardingBanner = !data.isComplete && data.missingSteps.length > 0 && !dismissed;
  const showTrialBanner =
    data.planTier === "trial" && !data.hasActiveSubscription && data.trialDaysRemaining != null;

  if (!showOnboardingBanner && !showTrialBanner) {
    return null;
  }

  return (
    <div className="mb-5 space-y-2">
      {showOnboardingBanner && (
        <div
          data-testid="banner-finish-onboarding"
          className="rounded-xl border border-amber-300/80 bg-amber-50/90 dark:bg-amber-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center gap-1.5 font-semibold text-amber-950 dark:text-amber-200">
              <Sparkles className="h-4 w-4 text-amber-700 shrink-0" />
              Finish onboarding {data.organizationName}
            </span>
            <span className="text-amber-900/80 dark:text-amber-300/80">
              ({data.completedCount}/{data.totalSteps} complete · skipped steps):
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {data.missingSteps.map((step) => (
                <Link
                  key={step.key}
                  href={step.href}
                  data-testid={`link-onboarding-step-${step.key}`}
                  className="inline-flex items-center gap-1 rounded-full bg-white dark:bg-amber-950 border border-amber-300 px-2.5 py-1 text-[11px] font-medium text-amber-950 dark:text-amber-100 hover:bg-amber-100 transition-colors"
                >
                  {step.label}
                  <ArrowRight className="h-3 w-3" />
                </Link>
              ))}
            </div>
          </div>
          <button
            type="button"
            aria-label="Dismiss onboarding banner"
            data-testid="button-dismiss-onboarding-banner"
            onClick={() => {
              if (storageKey && typeof window !== "undefined") {
                window.sessionStorage.setItem(storageKey, "1");
              }
              setDismissed(true);
            }}
            className="text-amber-800/70 hover:text-amber-950 p-1 rounded"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {showTrialBanner && <TrialCountdownBanner trialDaysRemaining={data.trialDaysRemaining ?? 0} />}
    </div>
  );
}

function PlatformAnnouncementBanner() {
  const { data } = useQuery<{
    announcements: Array<{ id: number; title: string; message: string; severity: "info" | "warning" | "critical" }>;
  }>({
    queryKey: ["platform-active-announcements"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/announcements/active"), { credentials: "include" });
      if (!res.ok) return { announcements: [] };
      return (await res.json()) as {
        announcements: Array<{ id: number; title: string; message: string; severity: "info" | "warning" | "critical" }>;
      };
    },
    staleTime: 60_000,
  });

  if (!data?.announcements.length) return null;

  return (
    <div className="mb-4 space-y-2" data-testid="platform-announcements-banner">
      {data.announcements.map((item) => {
        const cls =
          item.severity === "critical"
            ? "border-red-300 bg-red-50 text-red-950"
            : item.severity === "warning"
              ? "border-amber-300 bg-amber-50 text-amber-950"
              : "border-sky-300 bg-sky-50 text-sky-950";
        return (
          <div key={item.id} role="status" className={`rounded-lg border px-4 py-2.5 text-xs ${cls}`}>
            <strong className="mr-2">{item.title}</strong>
            <span>{item.message}</span>
          </div>
        );
      })}
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const [open, setOpen] = useState(false);
  const [endingImpersonation, setEndingImpersonation] = useState(false);
  const { organization, supportImpersonation } = useOperator();
  const orgName = organization?.name ?? "etch";

  const stopImpersonation = async () => {
    setEndingImpersonation(true);
    try {
      const response = await fetch(apiUrl("/api/super-admin/impersonation/stop"), {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: "Support review ended by admin" }),
      });
      if (!response.ok) {
        const result = await response.json() as { error?: string };
        throw new Error(result.error || "Could not end the read-only account view.");
      }
      window.location.reload();
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Could not end the read-only account view.");
      setEndingImpersonation(false);
    }
  };

  return (
    <div className="min-h-[100dvh] flex bg-background">
      <aside className="hidden lg:block w-[232px] shrink-0 bg-sidebar border-r border-border sticky top-0 h-[100dvh]">
        <SidebarBody close={() => {}} />
      </aside>
      <div className="flex-1 min-w-0 flex flex-col">
        {supportImpersonation && (
          <div
            role="alert"
            className="sticky top-0 z-50 flex flex-wrap items-center justify-between gap-3 border-b border-red-300 bg-red-50 px-4 py-3 text-sm text-red-950"
            data-testid="support-impersonation-banner"
          >
            <div>
              <strong>Read-only account view</strong>
              <span className="ml-2">
                Viewing {supportImpersonation.targetEmail ?? supportImpersonation.targetUserId}
                {supportImpersonation.actorEmail && ` · Started by ${supportImpersonation.actorEmail}`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void stopImpersonation()}
              disabled={endingImpersonation}
              className="rounded-md border border-red-400 px-3 py-1.5 font-semibold hover:bg-red-100 disabled:opacity-60"
              data-testid="button-end-support-impersonation"
            >
              {endingImpersonation ? "Ending view..." : "End account view"}
            </button>
          </div>
        )}
        <header className={cn(
          "lg:hidden bg-card border-b border-border flex items-center justify-between px-4 py-3 sticky z-40",
          supportImpersonation ? "top-[52px]" : "top-0",
        )}>
          <div className="flex items-center gap-2">
            <Link
              href="/"
              className="w-8 h-8 rounded-md bg-[#141414] text-white grid place-items-center font-bold text-[11px] tracking-[-0.04em]"
            >
              <span>
                <span className="text-[#DF3E2E]">e</span>tch
              </span>
            </Link>
            <span className="font-bold text-sm">{orgName}</span>
          </div>
          <button data-testid="button-menu" onClick={() => setOpen(!open)} className="p-1">
            {open ? <X /> : <Menu />}
          </button>
        </header>
        {open && (
          <div className="lg:hidden fixed inset-0 z-50 flex">
            <div className="w-[260px] bg-card h-full shadow-xl">
              <SidebarBody close={() => setOpen(false)} />
            </div>
            <div className="flex-1 bg-black/20" onClick={() => setOpen(false)} />
          </div>
        )}
        <main className="flex-1 px-4 md:px-7 py-6 max-w-[1400px] w-full mx-auto">
          <PlatformAnnouncementBanner />
          {location !== "/super-admin" && <OnboardingFinishBanner />}
          {children}
        </main>
      </div>
      <VanessaAssistant />
    </div>
  );
}
