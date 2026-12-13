import { useState } from "react";
import { Eye, LockKeyhole, RotateCcw, ShieldCheck, Trash2, UserRoundX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";

type AccountForAdmin = {
  id: string;
  email: string | null;
  accountStatus: string;
  emailVerifiedByAdmin: boolean;
  recoverUntil: string | null;
  mergedIntoUserId: string | null;
  linkedAccounts: Array<{ organizationId: number; organizationName: string }>;
};

type MergePreview = {
  source: { id: string; email: string | null };
  target: { id: string; email: string | null };
  memberships: Array<{ organizationId: number; organizationName: string }>;
  conflicts: Array<{ organizationId: number; organizationName: string }>;
  canMerge: boolean;
  confirmationPhrase: string;
  recoveryDays: number;
};

type RunAdminAction = (action: string, body: Record<string, unknown>, success: string) => Promise<boolean>;

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

async function postAdminAction<T>(path: string, reason: string, body: Record<string, unknown> = {}) {
  const response = await fetch(apiUrl(path), {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, reason: reason.trim() }),
  });
  const result = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(result.error || `Admin action failed (HTTP ${response.status})`);
  return result;
}

function confirmAccountEmail(user: AccountForAdmin, promptText: string) {
  const expected = user.email ?? user.id;
  return window.prompt(`Type ${expected} ${promptText}`) === expected ? expected : null;
}

function ImpersonationButtons({
  user,
  reason,
  busy,
  onBusy,
}: {
  user: AccountForAdmin;
  reason: string;
  busy: boolean;
  onBusy: (value: boolean) => void;
}) {
  const { toast } = useToast();
  const startView = async (organizationId: number | null) => {
    onBusy(true);
    try {
      await postAdminAction("/api/super-admin/impersonation/start", reason, {
        targetUserId: user.id,
        targetOrganizationId: organizationId,
      });
      window.location.assign(apiUrl("/"));
    } catch (error) {
      toast({ title: "Could not start account view", description: error instanceof Error ? error.message : "Try again.", variant: "destructive" });
      onBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap gap-2">
      {user.linkedAccounts.map((account) => (
        <Button key={account.organizationId} size="sm" variant="outline" disabled={busy || reason.trim().length < 5}
          onClick={() => void startView(account.organizationId)}>
          <Eye className="mr-1 h-3.5 w-3.5" />View as user · {account.organizationName}
        </Button>
      ))}
      {user.linkedAccounts.length === 0 && (
        <Button size="sm" variant="outline" disabled={busy || reason.trim().length < 5}
          onClick={() => void startView(null)}>
          <Eye className="mr-1 h-3.5 w-3.5" />View account
        </Button>
      )}
    </div>
  );
}

function AccountAccessButtons({
  user,
  reason,
  busy,
  masterAdmin,
  runAction,
}: {
  user: AccountForAdmin;
  reason: string;
  busy: boolean;
  masterAdmin: boolean;
  runAction: RunAdminAction;
}) {
  const enabled = !busy && reason.trim().length >= 5;
  const active = user.accountStatus === "active";
  const restricted = user.accountStatus === "suspended" || user.accountStatus === "banned";
  return (
    <div className="flex flex-wrap gap-2">
      {restricted && <Button size="sm" variant="outline" disabled={!enabled}
        onClick={() => void runAction("unlock", {}, "Account unlocked; the user must sign in again")}>
        <LockKeyhole className="mr-1 h-3.5 w-3.5" />Unlock
      </Button>}
      {active && <Button size="sm" variant="outline" disabled={!enabled}
        onClick={() => void runAction("status", { status: "suspended" }, "Account suspended and sessions revoked")}>
        <UserRoundX className="mr-1 h-3.5 w-3.5" />Suspend
      </Button>}
      {masterAdmin && active && <Button size="sm" variant="outline" disabled={!enabled}
        onClick={() => void runAction("status", { status: "banned" }, "Account banned and sessions revoked")}>
        <ShieldCheck className="mr-1 h-3.5 w-3.5" />Ban
      </Button>}
      <Button size="sm" variant="outline" disabled={!enabled}
        onClick={() => void runAction("reauthenticate", {}, "Active sessions revoked; sign-in is required")}>
        Require sign-in
      </Button>
      <Button size="sm" variant="outline" disabled={!enabled}
        onClick={() => void runAction("email-verification", { verified: !user.emailVerifiedByAdmin }, user.emailVerifiedByAdmin ? "Admin verification override removed" : "Email marked verified in etch")}>
        {user.emailVerifiedByAdmin ? "Remove verification" : "Mark email verified"}
      </Button>
    </div>
  );
}

function AccountRecoveryActions({
  user,
  reason,
  busy,
  runAction,
}: {
  user: AccountForAdmin;
  reason: string;
  busy: boolean;
  runAction: RunAdminAction;
}) {
  const active = user.accountStatus === "active";
  const recoveryState = user.accountStatus === "deleted" || user.accountStatus === "merged";
  const recoverable = user.recoverUntil ? new Date(user.recoverUntil) > new Date() : false;
  const enabled = !busy && reason.trim().length >= 5;
  if (!active && !recoveryState) return null;
  return (
    <div className="space-y-2">
      {active && <Button size="sm" variant="destructive" disabled={!enabled}
        onClick={() => {
          const confirmed = confirmAccountEmail(user, "to soft-delete this account for 30 days.");
          if (confirmed) void runAction("delete", { confirmEmail: confirmed }, "Account soft-deleted; it can be restored for 30 days");
        }}>
        <Trash2 className="mr-1 h-3.5 w-3.5" />Soft-delete
      </Button>}
      {recoveryState && (
        <>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={!enabled || !recoverable}
              onClick={() => void runAction("restore", {}, "Account restored")}>
              <RotateCcw className="mr-1 h-3.5 w-3.5" />Restore account
            </Button>
            {!recoverable && user.recoverUntil && (
              <Button size="sm" variant="destructive" disabled={!enabled}
                onClick={() => {
                  const confirmed = confirmAccountEmail(user, "to permanently purge this account.");
                  if (confirmed) void runAction("purge", { confirmEmail: confirmed }, "Account permanently removed");
                }}>
                <Trash2 className="mr-1 h-3.5 w-3.5" />Purge after recovery
              </Button>
            )}
          </div>
          {user.mergedIntoUserId && <p className="text-xs text-muted-foreground">Merged into account {user.mergedIntoUserId}</p>}
          {user.recoverUntil && <p className="text-xs text-muted-foreground">Recovery deadline: {new Date(user.recoverUntil).toLocaleString()}</p>}
        </>
      )}
    </div>
  );
}

function AccountMergeActions({
  user,
  reason,
  busy,
  runAction,
}: {
  user: AccountForAdmin;
  reason: string;
  busy: boolean;
  runAction: RunAdminAction;
}) {
  const [targetId, setTargetId] = useState("");
  const [preview, setPreview] = useState<MergePreview | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const { toast } = useToast();
  const path = `/api/super-admin/accounts/${encodeURIComponent(user.id)}`;

  const showPreview = async () => {
    try {
      const result = await postAdminAction<MergePreview>(`${path}/merge-preview`, reason, { targetUserId: targetId.trim() });
      setPreview(result);
      setConfirmation("");
    } catch (error) {
      toast({ title: "Could not preview merge", description: error instanceof Error ? error.message : "Try again.", variant: "destructive" });
    }
  };

  const merge = async () => {
    if (!preview || confirmation !== preview.confirmationPhrase) return;
    const merged = await runAction("merge", {
      targetUserId: preview.target.id,
      confirmationPhrase: confirmation,
    }, "Accounts merged with a 30-day recovery window");
    if (!merged) return;
    setPreview(null);
    setTargetId("");
    setConfirmation("");
  };

  if (user.accountStatus !== "active") return null;
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <p className="text-xs font-semibold">Merge accounts · recoverable for 30 days</p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input value={targetId} onChange={(event) => setTargetId(event.target.value)}
          placeholder="Destination account user ID" aria-label={`Merge destination for ${user.email ?? user.id}`} />
        <Button size="sm" variant="outline" disabled={busy || targetId.trim().length < 1 || reason.trim().length < 5}
          onClick={() => void showPreview()}>Preview merge</Button>
      </div>
      {preview && (
        <div className="space-y-2 text-xs">
          <p>{preview.source.email ?? preview.source.id} → {preview.target.email ?? preview.target.id}. {preview.memberships.length} memberships will move.</p>
          {preview.conflicts.length > 0 && <p className="text-destructive">Shared organizations: {preview.conflicts.map((entry) => entry.organizationName).join(", ")}. Resolve these before merging.</p>}
          {preview.canMerge && (
            <>
              <p>Type <code>{preview.confirmationPhrase}</code> to confirm.</p>
              <Input value={confirmation} onChange={(event) => setConfirmation(event.target.value)}
                placeholder={preview.confirmationPhrase} aria-label="Merge confirmation phrase" />
              <Button size="sm" variant="destructive" disabled={busy || confirmation !== preview.confirmationPhrase}
                onClick={() => void merge()}>Merge accounts</Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function AdminAccountActions({
  user,
  role,
  reason,
  onRefresh,
}: {
  user: AccountForAdmin;
  role: "master_admin" | "support" | "read_only" | null;
  reason: string;
  onRefresh: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  const masterAdmin = role === "master_admin";
  const supportAccess = masterAdmin || role === "support";
  const path = `/api/super-admin/accounts/${encodeURIComponent(user.id)}`;

  const runAction: RunAdminAction = async (action, body, success) => {
    setBusy(true);
    try {
      await postAdminAction(`${path}/${action}`, reason, body);
      toast({ title: success });
      onRefresh();
      return true;
    } catch (error) {
      toast({ title: "Action failed", description: error instanceof Error ? error.message : "Try again.", variant: "destructive" });
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (!supportAccess) return null;
  return (
    <div className="mt-3 space-y-3 border-t border-border pt-3">
      <ImpersonationButtons user={user} reason={reason} busy={busy} onBusy={setBusy} />
      <AccountAccessButtons user={user} reason={reason} busy={busy} masterAdmin={masterAdmin} runAction={runAction} />
      {masterAdmin && <AccountRecoveryActions user={user} reason={reason} busy={busy} runAction={runAction} />}
      {masterAdmin && <AccountMergeActions user={user} reason={reason} busy={busy} runAction={runAction} />}
    </div>
  );
}
