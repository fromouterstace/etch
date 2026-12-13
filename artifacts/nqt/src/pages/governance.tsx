import { useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { KeyRound, Trash2, Undo2, ChevronRight, Check, UserPlus, Mail, ShieldCheck, Users, Pencil, RotateCcw, CircleOff } from "lucide-react";
import { useListMovementMemos, useListLifecycleStages, useListGovernanceRoles, useListSystemUsers, useListDeletionRequests, useRequestSoftDelete, useApproveDeletionKey, useCreateSystemUser, useUpdateSystemUser, useDeactivateSystemUser, useReactivateSystemUser, usePermanentlyDeleteSystemUser, getListSystemUsersQueryKey, type DeletionRequest, type GovernanceRole, type LifecycleStageRef, type MovementMemo, type SoftDeleteInputEntityType, type SystemUser, type SystemUserInput, type SystemUserUpdate } from "@workspace/api-client-react";
import { PageHeader, Panel, Empty, ErrorState, TableSkeleton, Den, th, td, rowCls } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useOperator } from "@/lib/operator";
import { useInvalidateAll } from "@/lib/invalidate";
import { when, errMsg, phaseOf } from "@/lib/fmt";
import { cn } from "@/lib/utils";

type DeletionRequestRow = DeletionRequest;

function getDeletionStatusMeta(d: DeletionRequestRow, keyRole: string, code: string) {
  const myKeyAlreadyApplied =
    (keyRole === "finance_admin" && Boolean(d.financeAdminApprovedBy)) ||
    (keyRole === "owner" && Boolean(d.ownerApprovedBy));
  const statusClass =
    d.status === "completed" ? "bg-destructive/10 text-destructive" : d.status === "rejected" ? "bg-secondary" : "bg-accent/15 text-accent";
  const buttonLabel = keyRole === "none" ? "Operator holds no key" : myKeyAlreadyApplied ? "Your key is already applied" : "Turn key as " + code;
  return { myKeyAlreadyApplied, statusClass, buttonLabel };
}

function DeletionRequestCard({
  d,
  user,
  code,
  apprPending,
  onApprove,
}: {
  d: DeletionRequestRow;
  user: ReturnType<typeof useOperator>["user"];
  code: string;
  apprPending: boolean;
  onApprove: (id: number) => void;
}) {
  const keyRole = user?.canApproveDeletionKey ?? "none";
  const { myKeyAlreadyApplied, statusClass, buttonLabel } = getDeletionStatusMeta(d, keyRole, code);

  return (
    <div className={cn("bg-card border rounded-sm p-4", d.status === "pending_keys" ? "border-accent/50" : "border-card-border opacity-80")} data-testid={"card-deletion-" + d.id}>
      <div className="flex justify-between items-start">
        <div>
          <div className="font-mono text-[10px] uppercase text-muted-foreground">{d.entityType.replaceAll("_", " ")} #{d.entityId}</div>
          <div className="font-mono font-semibold">
            {d.entityType === "paid_sale_void" ? <Link href={"/quotes/" + d.entityId} className="text-primary hover:underline">{d.entityRef}</Link> : d.entityRef}
          </div>
        </div>
        <span className={cn("text-[10px] font-mono uppercase px-1.5 py-0.5 rounded-sm", statusClass)}>{d.status.replace("_", " ")}</span>
      </div>
      <p className="text-sm mt-2">{d.reason}</p>
      {d.entityType === "paid_sale_void" && <p className="text-xs text-muted-foreground mt-2">The quote and linked slabs stay active until both keys are approved. Approval archives them and records the void; it does not issue a payment refund.</p>}
      <div className="text-[11px] font-mono text-muted-foreground mt-1">by {d.requestedBy} · {when(d.createdAt)}</div>
      <div className="grid grid-cols-2 gap-2 mt-3">
        {[["Finance / SysAdmin", d.financeAdminApprovedBy], ["Owner", d.ownerApprovedBy]].map(([k, v]) => (
          <div key={k} className={cn("border rounded-sm p-2", v ? "border-primary/40 bg-primary/5" : "border-dashed border-foreground/20")}>
            <div className="flex items-center gap-1 text-[10px] font-mono uppercase text-muted-foreground">{v ? <Check className="w-3 h-3 text-primary" /> : <KeyRound className="w-3 h-3" />}{k}</div>
            <div className="font-mono text-[11px] mt-0.5">{v ?? "awaiting"}</div>
          </div>
        ))}
      </div>
      {d.status === "pending_keys" && (
        <Button data-testid={"button-approve-" + d.id} size="sm" className="rounded-sm w-full mt-3" disabled={apprPending || keyRole === "none" || myKeyAlreadyApplied} onClick={() => onApprove(d.id)}>
          <KeyRound className="w-3.5 h-3.5" />{buttonLabel}
        </Button>
      )}
    </div>
  );
}

function getSeatPermissionNotice(code: string, isSalesManager: boolean): string {
  if (!code) return "Select an active operator profile to manage seats.";
  if (isSalesManager) return "Sales Leaders and Directors can edit and change status only for Sales seats.";
  return "Editing and status changes are available to Warehouse Leads, Operations Managers, Finance Admins, Owners, Sales Leaders, and Sales Directors.";
}

function SystemUserCardActions({
  u,
  code,
  isCurrentOperator,
  profileEditable,
  canManageAllRoles,
  isSalesManager,
  deactivatePending,
  reactivatePending,
  deleteHint,
  onEdit,
  onDeactivate,
  onReactivate,
  onPermanentDelete,
}: {
  u: SystemUser;
  code: string;
  isCurrentOperator: boolean;
  profileEditable: boolean;
  canManageAllRoles: boolean;
  isSalesManager: boolean;
  deactivatePending: boolean;
  reactivatePending: boolean;
  deleteHint: string | null;
  onEdit: (u: SystemUser) => void;
  onDeactivate: (u: SystemUser) => void;
  onReactivate: (u: SystemUser) => void;
  onPermanentDelete: (u: SystemUser) => void;
}) {
  return (
    <div className="mt-4 pt-3 border-t border-border/70 space-y-2">
      {profileEditable ? (
        <>
          <div className="flex gap-2">
            <Button data-testid={"button-edit-user-" + u.id} variant="outline" size="sm" className="rounded-sm flex-1" onClick={() => onEdit(u)}><Pencil className="w-3.5 h-3.5" />Edit profile</Button>
            {u.isActive ? (
              <Button data-testid={"button-deactivate-user-" + u.id} variant="outline" size="sm" className="rounded-sm text-destructive border-destructive/30 hover:bg-destructive/5" disabled={isCurrentOperator || deactivatePending} title={isCurrentOperator ? "Select a different operator profile before deactivation." : undefined} onClick={() => onDeactivate(u)}><CircleOff className="w-3.5 h-3.5" /><span className="sr-only sm:not-sr-only">Deactivate</span></Button>
            ) : (
              <Button data-testid={"button-reactivate-user-" + u.id} variant="outline" size="sm" className="rounded-sm" disabled={reactivatePending} onClick={() => onReactivate(u)}><RotateCcw className="w-3.5 h-3.5" />Reactivate</Button>
            )}
          </div>
          {isCurrentOperator && u.isActive && <p className="text-[11px] text-muted-foreground" data-testid={"text-self-deactivation-guard-" + u.id}>Your selected operator seat cannot be deactivated.</p>}
        </>
      ) : (
        <p className="text-[11px] text-muted-foreground" data-testid={"text-seat-management-permission-" + u.id}>{getSeatPermissionNotice(code, isSalesManager)}</p>
      )}
      {canManageAllRoles && !u.isActive && !isCurrentOperator && (
        <Button data-testid={"button-permanently-delete-user-" + u.id} variant="outline" size="sm" className="w-full rounded-sm text-destructive border-destructive/30 hover:bg-destructive/5" onClick={() => onPermanentDelete(u)}>
          <Trash2 className="w-3.5 h-3.5" />Permanently delete
        </Button>
      )}
      {deleteHint && <p className="text-[11px] text-muted-foreground" data-testid={"text-delete-permission-" + u.id}>{deleteHint}</p>}
    </div>
  );
}

function SystemUserPhone({ id, phoneNumber }: { id: number; phoneNumber?: string | null }) {
  if (!phoneNumber) return null;
  return (
    <div className="text-[11px] text-muted-foreground truncate" data-testid={"text-user-phone-" + id}>
      {phoneNumber}
    </div>
  );
}

function SystemUserCard({
  u,
  code,
  profileEditable,
  canManageAllRoles,
  isSalesManager,
  deactivatePending,
  reactivatePending,
  onEdit,
  onDeactivate,
  onReactivate,
  onPermanentDelete,
}: {
  u: SystemUser;
  code: string;
  profileEditable: boolean;
  canManageAllRoles: boolean;
  isSalesManager: boolean;
  deactivatePending: boolean;
  reactivatePending: boolean;
  onEdit: (u: SystemUser) => void;
  onDeactivate: (u: SystemUser) => void;
  onReactivate: (u: SystemUser) => void;
  onPermanentDelete: (u: SystemUser) => void;
}) {
  const isCurrentOperator = u.userCode === code;
  const displayName = u.fullName || [u.firstName, u.middleName, u.lastName].filter(Boolean).join(" ") || "Name not provided";
  const deleteHint = canManageAllRoles
    ? (u.isActive ? "Permanent deletion requires an inactive, unreferenced seat." : null)
    : "Permanent deletion is restricted to Finance Admins and Owners and requires an inactive, unreferenced seat.";

  return (
    <Panel
      title={u.team || "Team not set"}
      meta={
        <div className="flex flex-col items-end gap-1">
          {u.canApproveDeletionKey !== "none" && <span className="inline-flex items-center gap-1 text-accent"><KeyRound className="w-3 h-3" />{u.canApproveDeletionKey.replaceAll("_", " ")}</span>}
          <span data-testid={"status-user-" + u.id} className={cn("inline-flex items-center gap-1 text-[10px] font-mono uppercase px-1.5 py-0.5 rounded-sm", u.isActive ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")}>{u.isActive ? "Active" : "Inactive"}</span>
        </div>
      }
      className={cn(isCurrentOperator && "ring-1 ring-primary", !u.isActive && "opacity-75")}
    >
      <div className="flex items-center gap-3">
        <div className={cn("w-10 h-10 grid place-items-center font-mono text-sm rounded-sm shrink-0", u.isActive ? "bg-foreground text-background" : "bg-muted text-muted-foreground")} aria-hidden="true">{u.initials || "—"}</div>
        <div className="min-w-0">
          <div className="font-medium truncate" data-testid={"text-user-name-" + u.id}>{displayName}</div>
          <div className="font-mono text-[11px] text-primary" data-testid={"text-usercode-" + u.id}>{u.userCode}</div>
          <div className="text-xs text-muted-foreground">{u.role || "Role not set"}</div>
          {u.email && <div className="text-[11px] text-muted-foreground truncate mt-1" data-testid={"text-user-email-" + u.id}>{u.email}</div>}
          <SystemUserPhone id={u.id} phoneNumber={u.phoneNumber} />
        </div>
      </div>
      <SystemUserCardActions
        u={u}
        code={code}
        isCurrentOperator={isCurrentOperator}
        profileEditable={profileEditable}
        canManageAllRoles={canManageAllRoles}
        isSalesManager={isSalesManager}
        deactivatePending={deactivatePending}
        reactivatePending={reactivatePending}
        deleteHint={deleteHint}
        onEdit={onEdit}
        onDeactivate={onDeactivate}
        onReactivate={onReactivate}
        onPermanentDelete={onPermanentDelete}
      />
    </Panel>
  );
}

type SeatRoleChoice = { key: string; team: string; role: string; label: string };

const FALLBACK_SEAT_ROLES: SeatRoleChoice[] = [
  { key: "EXEC/OWN", team: "EXEC", role: "OWN", label: "Owner" },
  { key: "FIN/ADM", team: "FIN", role: "ADM", label: "Admin" },
  { key: "FIN/ACC", team: "FIN", role: "ACC", label: "Finance" },
  { key: "OPS/PRO", team: "OPS", role: "PRO", label: "Procurement" },
  { key: "WH/WHM", team: "WH", role: "WHM", label: "Warehouse Manager" },
  { key: "WH/WHA", team: "WH", role: "WHA", label: "Warehouse Associate" },
  { key: "SALES/SLM", team: "SALES", role: "SLM", label: "Sales Manager" },
  { key: "SALES/SLS", team: "SALES", role: "SLS", label: "Sales Rep" },
  { key: "OPS/VWR", team: "OPS", role: "VWR", label: "Viewer" },
  { key: "OPS/EXT", team: "OPS", role: "EXT", label: "External" },
];

function toSeatRoleChoices(roles: GovernanceRole[] | undefined): SeatRoleChoice[] {
  if (!roles?.length) return FALLBACK_SEAT_ROLES;
  return roles.map((r) => ({
    key: `${r.team}/${r.roleCode}`,
    team: r.team,
    role: r.roleCode,
    label: r.name,
  }));
}

function canSubmitPermanentDelete(
  user: SystemUser | null,
  code: string,
  canManageAllRoles: boolean,
  confirmationCode: string,
): boolean {
  if (!user || !code || !canManageAllRoles || user.isActive) return false;
  return user.userCode !== code && confirmationCode === user.userCode;
}

const SALES_MANAGER_ROLES = new Set(["LEAD", "DIR", "SLM"]);
const WAREHOUSE_MANAGER_ROLES = new Set(["LEAD", "WHM"]);

function buildEditRoleChoices(
  allRoles: SeatRoleChoice[],
  editingUser: SystemUser | null,
  canManageAllRoles: boolean,
): SeatRoleChoice[] {
  const baseRoles = canManageAllRoles
    ? allRoles
    : allRoles.filter((choice) => choice.team === editingUser?.team && choice.team === "SALES");
  if (!editingUser) return baseRoles;
  const currentKey = `${editingUser.team}/${editingUser.role}`;
  if (baseRoles.some((choice) => choice.key === currentKey)) return baseRoles;
  return [{ key: currentKey, team: editingUser.team, role: editingUser.role, label: `${editingUser.role} (current)` }, ...baseRoles];
}

function getSeatPermissions(user: ReturnType<typeof useOperator>["user"], code: string) {
  const canManageAllRoles =
    user?.canApproveDeletionKey === "finance_admin" || user?.canApproveDeletionKey === "owner";
  const isSalesManager = Boolean(user && user.team === "SALES" && SALES_MANAGER_ROLES.has(user.role));
  const isSiteLead = Boolean(
    user && ((user.team === "WH" && WAREHOUSE_MANAGER_ROLES.has(user.role)) || (user.team === "OPS" && user.role === "MGR")),
  );
  const canManageAllSeats = Boolean(user && (canManageAllRoles || isSiteLead));
  const canAddSeats = Boolean(code && (canManageAllRoles || isSalesManager));
  return { canManageAllRoles, isSalesManager, canManageAllSeats, canAddSeats };
}

function GovernanceMemosTab({
  memos,
}: {
  memos: { data?: MovementMemo[]; isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown };
}) {
  if (memos.isError) return <ErrorState onRetry={() => memos.refetch()} msg={errMsg(memos.error)} />;
  if (memos.isLoading) return <TableSkeleton rows={10} />;
  if (!memos.data?.length) return <Empty title="Audit log is clean" hint="Every stage change writes an immutable Movement Memo here." />;
  return (
    <div className="bg-card border border-card-border rounded-sm overflow-x-auto"><table className="w-full text-sm">
      <thead><tr><th className={th}>#</th><th className={th}>When</th><th className={th}>Entity</th><th className={th}>Event</th><th className={th}>Den</th><th className={th}>Stage</th><th className={th}>By</th><th className={th}>Approved</th><th className={th}>QA</th></tr></thead>
      <tbody>{memos.data.map((m) => (
        <tr key={m.id} className={cn(rowCls, m.isRollback && "bg-destructive/[0.04]")} data-testid={"row-audit-" + m.id}>
          <td className={td + " font-mono text-[10.5px] text-muted-foreground"}>{m.id}.v{m.version}</td>
          <td className={td + " font-mono text-[11px]"}>{when(m.createdAt)}</td>
          <td className={td}>{m.entityType === "slab" ? <Link href={"/slabs/" + m.entityId} className="font-mono text-[11.5px] text-primary hover:underline">{m.entityRef}</Link> : <span className="font-mono text-[11.5px]">{m.entityRef}</span>}</td>
          <td className={td}>{m.isRollback && <Undo2 className="inline w-3 h-3 text-destructive mr-1" />}{m.eventLabel}</td>
          <td className={td}><Den code={m.fromDen} /><ChevronRight className="inline w-3 h-3 mx-0.5" /><Den code={m.toDen} /></td>
          <td className={td + " font-mono text-[11px]"}>{m.fromStage}→{m.toStage}</td>
          <td className={td + " font-mono text-[11px]"}>{m.performedBy}</td>
          <td className={td + " font-mono text-[11px] text-muted-foreground"}>{m.managerApprovedBy ?? "—"}</td>
          <td className={td}>{m.qaConfirmed ? <Check className="w-3.5 h-3.5 text-primary" /> : <span className="text-muted-foreground">—</span>}</td>
        </tr>))}</tbody>
    </table></div>
  );
}

function GovernanceStagesTab({
  stages,
}: {
  stages: { data?: LifecycleStageRef[]; isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown };
}) {
  if (stages.isError) return <ErrorState onRetry={() => stages.refetch()} msg={errMsg(stages.error)} />;
  if (stages.isLoading) return <TableSkeleton rows={12} />;
  return (
    <div className="bg-card border border-card-border rounded-sm overflow-x-auto"><table className="w-full text-sm">
      <thead><tr><th className={th}>Stage</th><th className={th}>Phase</th><th className={th}>Den pattern</th><th className={th}>Warehouse event</th><th className={th}>Quote stage</th><th className={th}>Sales quote event</th></tr></thead>
      <tbody>{(stages.data ?? []).map((s) => { const p = phaseOf(s.phase); return (
        <tr key={s.stage} className={rowCls} data-testid={"row-stage-" + s.stage}>
          <td className={td}><span className="font-mono text-[11px] w-7 h-6 inline-grid place-items-center rounded-sm text-background" style={{ background: "hsl(" + p.hue + ")" }}>{String(s.stage).padStart(2, "0")}</span></td>
          <td className={td + " text-xs"}><span className="font-mono mr-1">{s.phase}</span>{s.phaseName}</td>
          <td className={td + " font-mono text-[11.5px]"}>{s.denPattern}</td>
          <td className={td + " whitespace-normal"}>{s.warehouseEvent}</td>
          <td className={td + " font-mono text-[11px]"}>{s.salesQuoteStage ?? "—"}</td>
          <td className={td + " whitespace-normal text-muted-foreground"}>{s.salesQuoteEvent ?? "—"}</td>
        </tr>); })}</tbody>
    </table></div>
  );
}

function GovernanceUsersTab({
  users,
  code,
  canAddSeats,
  canManageAllRoles,
  isSalesManager,
  canManageProfile,
  deactivatePending,
  reactivatePending,
  onAddSeat,
  onEdit,
  onDeactivate,
  onReactivate,
  onPermanentDelete,
}: {
  users: { data?: SystemUser[]; isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  code: string;
  canAddSeats: boolean;
  canManageAllRoles: boolean;
  isSalesManager: boolean;
  canManageProfile: (u: SystemUser) => boolean;
  deactivatePending: boolean;
  reactivatePending: boolean;
  onAddSeat: () => void;
  onEdit: (u: SystemUser) => void;
  onDeactivate: (u: SystemUser) => void;
  onReactivate: (u: SystemUser) => void;
  onPermanentDelete: (u: SystemUser) => void;
}) {
  return (
    <section className="border border-card-border bg-card rounded-sm mb-4 overflow-hidden" data-testid="section-system-users">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 sm:px-5 border-b border-border bg-secondary/35">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 grid place-items-center bg-primary/10 text-primary rounded-sm shrink-0"><Users className="w-4 h-4" /></div>
          <div>
            <h2 className="font-semibold text-sm">System users</h2>
            <p className="text-xs text-muted-foreground mt-0.5">Internal profiles for inventory and sales work.</p>
          </div>
        </div>
        {canAddSeats && <Button data-testid="button-add-seat" className="rounded-sm w-full sm:w-auto" onClick={onAddSeat}><UserPlus className="w-4 h-4" />Add seat</Button>}
      </div>
      {!canAddSeats && (
        <div className="px-5 py-2.5 text-xs text-muted-foreground border-b border-border/70" data-testid="text-seat-permission">
          {code ? "Seat creation is available to Sales Leaders, Sales Directors, Finance Admins, and Owners." : "Select an operator profile to manage seats."}
        </div>
      )}
      <div className="p-4 sm:p-5">
        {users.isError ? <ErrorState onRetry={() => users.refetch()} msg={errMsg(users.error)} /> : users.isLoading ? <TableSkeleton /> : !users.data?.length ? (
          <Empty title="No system profiles yet" hint="Internal profiles added here are recorded for operations. Adding a seat does not send an invitation or enable sign-in." />
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {users.data.map((u) => (
              <SystemUserCard
                key={u.id}
                u={u}
                code={code}
                profileEditable={canManageProfile(u)}
                canManageAllRoles={canManageAllRoles}
                isSalesManager={isSalesManager}
                deactivatePending={deactivatePending}
                reactivatePending={reactivatePending}
                onEdit={onEdit}
                onDeactivate={onDeactivate}
                onReactivate={onReactivate}
                onPermanentDelete={onPermanentDelete}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function GovernancePermanentDeleteDialog({
  user,
  confirmationCode,
  setConfirmationCode,
  isPending,
  onClose,
  onConfirm,
}: {
  user: SystemUser | null;
  confirmationCode: string;
  setConfirmationCode: (v: string) => void;
  isPending: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={Boolean(user)} onOpenChange={(next) => { if (!next && !isPending) onClose(); }}>
      <DialogContent className="rounded-sm max-w-md" data-testid="dialog-confirm-permanent-seat-delete">
        <DialogHeader><DialogTitle className="font-display text-2xl">Permanently delete this seat?</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <p className="text-sm text-foreground">This permanently removes <span className="font-semibold">{user?.fullName || user?.userCode}</span>, including its stored name and email. This cannot be undone.</p>
          <div className="border border-destructive/30 bg-destructive/[0.05] p-3 rounded-sm">
            <p className="text-xs text-muted-foreground">Deletion is limited to inactive seats with no quote, sales-goal, audit, approval, or settings references. Profiles with history must remain deactivated so their records stay attributable.</p>
          </div>
          <div>
            <Label htmlFor="confirm-seat-delete" className="text-[10px] font-mono uppercase">Type {user?.userCode} to confirm</Label>
            <Input id="confirm-seat-delete" data-testid="input-confirm-seat-delete" autoComplete="off" className="rounded-sm mt-1 font-mono" value={confirmationCode} onChange={(event) => setConfirmationCode(event.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button data-testid="button-cancel-permanent-seat-delete" variant="outline" className="rounded-sm" disabled={isPending} onClick={onClose}>Cancel</Button>
          <Button data-testid="button-confirm-permanent-seat-delete" variant="destructive" className="rounded-sm" disabled={!user || isPending || confirmationCode !== user.userCode} onClick={onConfirm}>{isPending ? "Deleting permanently…" : "Delete permanently"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function GovernanceSeatLifecycleDialogs({
  code,
  editingUser,
  editForm,
  setEditForm,
  editRoles,
  editFormValid,
  canManageAllRoles,
  updatePending,
  onResetEdit,
  onSaveProfile,
  deactivatingUser,
  setDeactivatingUser,
  deactivatePending,
  onConfirmDeactivate,
  permanentlyDeletingUser,
  deleteConfirmationCode,
  setDeleteConfirmationCode,
  permanentDeletePending,
  onClosePermanentDelete,
  onConfirmPermanentDelete,
}: {
  code: string;
  editingUser: SystemUser | null;
  editForm: { firstName: string; middleName: string; lastName: string; email: string; roleKey: string };
  setEditForm: (f: { firstName: string; middleName: string; lastName: string; email: string; roleKey: string }) => void;
  editRoles: SeatRoleChoice[];
  editFormValid: boolean;
  canManageAllRoles: boolean;
  updatePending: boolean;
  onResetEdit: () => void;
  onSaveProfile: () => void;
  deactivatingUser: SystemUser | null;
  setDeactivatingUser: (u: SystemUser | null) => void;
  deactivatePending: boolean;
  onConfirmDeactivate: () => void;
  permanentlyDeletingUser: SystemUser | null;
  deleteConfirmationCode: string;
  setDeleteConfirmationCode: (v: string) => void;
  permanentDeletePending: boolean;
  onClosePermanentDelete: () => void;
  onConfirmPermanentDelete: () => void;
}) {
  return (
    <>
      <Dialog open={Boolean(editingUser)} onOpenChange={(next) => { if (!next && !updatePending) onResetEdit(); }}>
        <DialogContent className="rounded-sm max-w-lg max-h-[90dvh] overflow-y-auto" data-testid="dialog-edit-profile">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 grid place-items-center bg-primary/10 text-primary rounded-sm"><Pencil className="w-5 h-5" /></div>
              <div><DialogTitle className="font-display text-2xl">Edit profile seat</DialogTitle><p className="text-xs text-muted-foreground mt-1">Reference {editingUser?.userCode} remains stable across quote and audit history.</p></div>
            </div>
          </DialogHeader>
          {editingUser && <form onSubmit={(event) => { event.preventDefault(); onSaveProfile(); }} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="edit-seat-first-name" className="text-[10px] font-mono uppercase">First name <span className="text-destructive">*</span></Label>
                <Input id="edit-seat-first-name" data-testid="input-edit-seat-first-name" autoComplete="given-name" required maxLength={80} className="rounded-sm mt-1" value={editForm.firstName} onChange={(e) => setEditForm({ ...editForm, firstName: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="edit-seat-middle-name" className="text-[10px] font-mono uppercase">Middle name <span className="text-muted-foreground normal-case">(optional)</span></Label>
                <Input id="edit-seat-middle-name" data-testid="input-edit-seat-middle-name" autoComplete="additional-name" maxLength={80} className="rounded-sm mt-1" value={editForm.middleName} onChange={(e) => setEditForm({ ...editForm, middleName: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="edit-seat-last-name" className="text-[10px] font-mono uppercase">Last name <span className="text-destructive">*</span></Label>
                <Input id="edit-seat-last-name" data-testid="input-edit-seat-last-name" autoComplete="family-name" required maxLength={80} className="rounded-sm mt-1" value={editForm.lastName} onChange={(e) => setEditForm({ ...editForm, lastName: e.target.value })} />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="edit-seat-email" className="text-[10px] font-mono uppercase">Email <span className="text-muted-foreground normal-case">(optional for existing profiles)</span></Label>
                <div className="relative mt-1"><Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" /><Input id="edit-seat-email" data-testid="input-edit-seat-email" type="email" autoComplete="email" maxLength={254} className="rounded-sm pl-9" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} aria-describedby="edit-seat-email-note" /></div>
                <p id="edit-seat-email-note" className="text-[11px] text-muted-foreground mt-1">Profile detail only. No invitation or sign-in changes.</p>
              </div>
            </div>
            <div>
              <Label htmlFor="edit-seat-role" className="text-[10px] font-mono uppercase">Assigned role <span className="text-destructive">*</span></Label>
              <Select value={editForm.roleKey} onValueChange={(value) => setEditForm({ ...editForm, roleKey: value })}>
                <SelectTrigger id="edit-seat-role" data-testid="select-edit-seat-role" className="rounded-sm mt-1"><SelectValue placeholder="Choose a team and role" /></SelectTrigger>
                <SelectContent>{editRoles.map((choice) => <SelectItem key={choice.key} value={choice.key}>{choice.team}/{choice.role} — {choice.label}</SelectItem>)}</SelectContent>
              </Select>
              {!canManageAllRoles && <p className="text-[11px] text-muted-foreground mt-1">Sales Leaders and Directors can assign Sales roles only.</p>}
            </div>
            <div className="flex items-start gap-2.5 border border-primary/20 bg-primary/[0.04] p-3 rounded-sm">
              <ShieldCheck className="w-4 h-4 text-primary mt-0.5 shrink-0" />
              <p className="text-xs text-muted-foreground">Changes update this internal profile only. Its stable user code stays fixed across quote and audit history. Owners and Admins can reassign a seat to any role from tcf.user_roles.</p>
            </div>
            <DialogFooter className="gap-2 sm:gap-2">
              <Button type="button" data-testid="button-cancel-edit-profile" variant="outline" className="rounded-sm" disabled={updatePending} onClick={onResetEdit}>Cancel</Button>
              <Button type="submit" data-testid="button-save-edit-profile" className="rounded-sm" disabled={!editFormValid || updatePending}>{updatePending ? "Saving changes…" : "Save profile"}</Button>
            </DialogFooter>
          </form>}
        </DialogContent>
      </Dialog>
      <Dialog open={Boolean(deactivatingUser)} onOpenChange={(next) => { if (!next && !deactivatePending) setDeactivatingUser(null); }}>
        <DialogContent className="rounded-sm max-w-md" data-testid="dialog-confirm-deactivation">
          <DialogHeader><DialogTitle className="font-display text-2xl">Deactivate this profile?</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-foreground"><span className="font-semibold">{deactivatingUser?.fullName || deactivatingUser?.userCode}</span> will no longer appear in operator or sales-profile selectors.</p>
            <div className="border border-accent/30 bg-accent/[0.06] p-3 rounded-sm">
              <p className="text-xs text-muted-foreground">This is reversible deactivation, not permanent deletion. Quote and audit history remains unchanged. An authorized operator can reactivate the profile later.</p>
            </div>
            <p className="text-xs text-muted-foreground">Confirm deactivation as <span className="font-mono text-foreground">{code}</span>.</p>
          </div>
          <DialogFooter>
            <Button data-testid="button-cancel-deactivation" variant="outline" className="rounded-sm" disabled={deactivatePending} onClick={() => setDeactivatingUser(null)}>Keep active</Button>
            <Button data-testid="button-confirm-deactivation" variant="destructive" className="rounded-sm" disabled={!deactivatingUser || deactivatePending || deactivatingUser.userCode === code} onClick={onConfirmDeactivate}>{deactivatePending ? "Deactivating…" : "Confirm deactivation"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <GovernancePermanentDeleteDialog
        user={permanentlyDeletingUser}
        confirmationCode={deleteConfirmationCode}
        setConfirmationCode={setDeleteConfirmationCode}
        isPending={permanentDeletePending}
        onClose={onClosePermanentDelete}
        onConfirm={onConfirmPermanentDelete}
      />
    </>
  );
}

function GovernanceKeysTab({
  dels,
  user,
  code,
  apprPending,
  onApprove,
}: {
  dels: { data?: DeletionRequest[]; isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  user: ReturnType<typeof useOperator>["user"];
  code: string;
  apprPending: boolean;
  onApprove: (id: number) => void;
}) {
  return (
    <>
      <div className="text-xs text-muted-foreground mb-3 font-mono">
        Operating as {code} · key authority: <span className="text-foreground">{user?.canApproveDeletionKey ?? "none"}</span>
      </div>
      {dels.isError ? <ErrorState onRetry={() => dels.refetch()} msg={errMsg(dels.error)} /> : dels.isLoading ? <TableSkeleton /> : !dels.data?.length ? (
        <Empty title="No deletion requests" hint="Records are never physically erased. Standard soft-deletes need Finance/Admin and Owner keys; paid-sale voids remain active until both keys are approved." />
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
          {dels.data.map((d) => (
            <DeletionRequestCard key={d.id} d={d} user={user} code={code} apprPending={apprPending} onApprove={onApprove} />
          ))}
        </div>
      )}
    </>
  );
}

function GovernanceAddSeatDialog({
  open,
  seatForm,
  setSeatForm,
  availableSeatRoles,
  seatFormValid,
  isPending,
  onOpenChange,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  seatForm: { firstName: string; middleName: string; lastName: string; email: string; roleKey: string };
  setSeatForm: (f: { firstName: string; middleName: string; lastName: string; email: string; roleKey: string }) => void;
  availableSeatRoles: SeatRoleChoice[];
  seatFormValid: boolean;
  isPending: boolean;
  onOpenChange: (next: boolean) => void;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-sm max-w-lg max-h-[90dvh] overflow-y-auto" data-testid="dialog-add-seat">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 grid place-items-center bg-primary/10 text-primary rounded-sm"><UserPlus className="w-5 h-5" /></div>
            <div><DialogTitle className="font-display text-2xl">Add a profile seat</DialogTitle><p className="text-xs text-muted-foreground mt-1">Create an internal system-user profile.</p></div>
          </div>
        </DialogHeader>
        <form onSubmit={(event) => { event.preventDefault(); onSubmit(); }} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-1">
              <Label htmlFor="seat-first-name" className="text-[10px] font-mono uppercase">First name <span className="text-destructive">*</span></Label>
              <Input id="seat-first-name" data-testid="input-seat-first-name" autoComplete="given-name" required maxLength={80} className="rounded-sm mt-1" value={seatForm.firstName} onChange={(e) => setSeatForm({ ...seatForm, firstName: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="seat-middle-name" className="text-[10px] font-mono uppercase">Middle name <span className="text-muted-foreground normal-case">(optional)</span></Label>
              <Input id="seat-middle-name" data-testid="input-seat-middle-name" autoComplete="additional-name" maxLength={80} className="rounded-sm mt-1" value={seatForm.middleName} onChange={(e) => setSeatForm({ ...seatForm, middleName: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="seat-last-name" className="text-[10px] font-mono uppercase">Last name <span className="text-destructive">*</span></Label>
              <Input id="seat-last-name" data-testid="input-seat-last-name" autoComplete="family-name" required maxLength={80} className="rounded-sm mt-1" value={seatForm.lastName} onChange={(e) => setSeatForm({ ...seatForm, lastName: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="seat-email" className="text-[10px] font-mono uppercase">Email <span className="text-destructive">*</span></Label>
              <div className="relative mt-1"><Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" /><Input id="seat-email" data-testid="input-seat-email" type="email" autoComplete="email" required maxLength={254} className="rounded-sm pl-9" value={seatForm.email} onChange={(e) => setSeatForm({ ...seatForm, email: e.target.value })} aria-describedby="seat-email-note" /></div>
              <p id="seat-email-note" className="text-[11px] text-muted-foreground mt-1">Recorded on the profile. No invitation will be sent.</p>
            </div>
          </div>
          <div>
            <Label htmlFor="seat-role" className="text-[10px] font-mono uppercase">Assigned role <span className="text-destructive">*</span></Label>
            <Select value={seatForm.roleKey} onValueChange={(value) => setSeatForm({ ...seatForm, roleKey: value })}>
              <SelectTrigger id="seat-role" data-testid="select-seat-role" className="rounded-sm mt-1"><SelectValue placeholder="Choose a team and role" /></SelectTrigger>
              <SelectContent>{availableSeatRoles.map((choice) => <SelectItem key={choice.key} value={choice.key}>{choice.team}/{choice.role} — {choice.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="flex items-start gap-2.5 border border-primary/20 bg-primary/[0.04] p-3 rounded-sm" data-testid="notice-seat-access">
            <ShieldCheck className="w-4 h-4 text-primary mt-0.5 shrink-0" />
            <p className="text-xs text-muted-foreground">This creates a profile record only. The person cannot sign in from this action, and no invitation is sent.</p>
          </div>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" data-testid="button-cancel-seat" variant="outline" className="rounded-sm" disabled={isPending} onClick={onCancel}>Cancel</Button>
            <Button type="submit" data-testid="button-submit-seat" className="rounded-sm" disabled={!seatFormValid || isPending}>{isPending ? "Adding profile…" : "Add profile seat"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function GovernanceSoftDeleteDialog({
  open,
  setOpen,
  df,
  setDf,
  code,
  isPending,
  onSubmit,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
  df: { entityType: SoftDeleteInputEntityType; entityId: string; reason: string };
  setDf: (v: { entityType: SoftDeleteInputEntityType; entityId: string; reason: string }) => void;
  code: string;
  isPending: boolean;
  onSubmit: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="rounded-sm max-w-md">
        <DialogHeader><DialogTitle className="font-display text-2xl">Request -1 soft-delete</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div><Label className="text-[10px] font-mono uppercase">Entity type</Label><Select value={df.entityType} onValueChange={(v) => setDf({ ...df, entityType: v as SoftDeleteInputEntityType })}><SelectTrigger data-testid="select-entity-type" className="rounded-sm"><SelectValue /></SelectTrigger><SelectContent>{["container", "bundle", "slab", "quote"].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent></Select></div>
            <div><Label className="text-[10px] font-mono uppercase">Entity ID</Label><Input data-testid="input-entity-id" type="number" className="rounded-sm font-mono" value={df.entityId} onChange={(e) => setDf({ ...df, entityId: e.target.value })} /></div>
          </div>
          <div><Label className="text-[10px] font-mono uppercase">Reason</Label><Input data-testid="input-delete-reason" className="rounded-sm" value={df.reason} onChange={(e) => setDf({ ...df, reason: e.target.value })} /></div>
          <p className="text-xs text-muted-foreground">Requested by <span className="font-mono">{code}</span>. Completes only after both keys are turned.</p>
        </div>
        <DialogFooter><Button variant="outline" className="rounded-sm" onClick={() => setOpen(false)}>Cancel</Button><Button data-testid="button-submit-delete" variant="destructive" className="rounded-sm" disabled={isPending || !df.entityId || df.reason.length < 3} onClick={onSubmit}>Submit request</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function Governance() {
  const memos = useListMovementMemos({ limit: 200 });
  const stages = useListLifecycleStages();
  const governanceRoles = useListGovernanceRoles();
  const users = useListSystemUsers();
  const dels = useListDeletionRequests();
  const req = useRequestSoftDelete();
  const appr = useApproveDeletionKey();
  const createUser = useCreateSystemUser();
  const updateUser = useUpdateSystemUser();
  const deactivateUser = useDeactivateSystemUser();
  const reactivateUser = useReactivateSystemUser();
  const permanentlyDeleteUser = usePermanentlyDeleteSystemUser();
  const queryClient = useQueryClient();
  const { code, user } = useOperator();
  const { toast } = useToast();
  const inv = useInvalidateAll();
  const [open, setOpen] = useState(false);
  const [seatOpen, setSeatOpen] = useState(false);
  const [seatForm, setSeatForm] = useState({ firstName: "", middleName: "", lastName: "", email: "", roleKey: "" });
  const [editingUser, setEditingUser] = useState<SystemUser | null>(null);
  const [editForm, setEditForm] = useState({ firstName: "", middleName: "", lastName: "", email: "", roleKey: "" });
  const [deactivatingUser, setDeactivatingUser] = useState<SystemUser | null>(null);
  const [permanentlyDeletingUser, setPermanentlyDeletingUser] = useState<SystemUser | null>(null);
  const [deleteConfirmationCode, setDeleteConfirmationCode] = useState("");
  const [df, setDf] = useState<{ entityType: SoftDeleteInputEntityType; entityId: string; reason: string }>({ entityType: "slab", entityId: "", reason: "" });
  const pending = (dels.data ?? []).filter((d) => d.status === "pending_keys").length;
  const { canManageAllRoles, isSalesManager, canManageAllSeats, canAddSeats } = getSeatPermissions(user, code);
  const allSeatRoles = toSeatRoleChoices(governanceRoles.data);
  const availableSeatRoles = canManageAllRoles ? allSeatRoles : allSeatRoles.filter((choice) => choice.team === "SALES");
  const selectedSeatRole = availableSeatRoles.find((choice) => choice.key === seatForm.roleKey);
  const emailIsValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(seatForm.email.trim());
  const seatFormValid = Boolean(seatForm.firstName.trim() && seatForm.lastName.trim() && emailIsValid && selectedSeatRole && code);
  const resetSeatForm = () => setSeatForm({ firstName: "", middleName: "", lastName: "", email: "", roleKey: "" });
  const canManageProfile = (profile: SystemUser) => Boolean(
    code && (canManageAllSeats || (isSalesManager && profile.team === "SALES")),
  );
  const editRoles = buildEditRoleChoices(allSeatRoles, editingUser, canManageAllRoles);
  const selectedEditRole = editRoles.find((choice) => choice.key === editForm.roleKey);
  const editEmailIsValid = !editForm.email.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(editForm.email.trim());
  const editFormValid = Boolean(editingUser && code && editForm.firstName.trim() && editForm.lastName.trim() && editEmailIsValid && selectedEditRole);
  const resetEditForm = () => {
    setEditingUser(null);
    setEditForm({ firstName: "", middleName: "", lastName: "", email: "", roleKey: "" });
  };
  const openEditor = (profile: SystemUser) => {
    const currentRoleKey = profile.team + "/" + profile.role;
    setEditingUser(profile);
    setEditForm({
      firstName: profile.firstName ?? "",
      middleName: profile.middleName ?? "",
      lastName: profile.lastName ?? "",
      email: profile.email ?? "",
      roleKey: currentRoleKey,
    });
  };
  const saveProfile = () => {
    if (!editingUser || !editFormValid || !selectedEditRole) return;
    const data: SystemUserUpdate = {
      firstName: editForm.firstName.trim(),
      middleName: editForm.middleName.trim() || null,
      lastName: editForm.lastName.trim(),
      email: editForm.email.trim() ? editForm.email.trim().toLowerCase() : null,
      team: selectedEditRole.team as SystemUserUpdate["team"],
      role: selectedEditRole.role as SystemUserUpdate["role"],
      updatedBy: code,
    };
    updateUser.mutate({ id: editingUser.id, data }, {
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: getListSystemUsersQueryKey() });
        resetEditForm();
        toast({ title: "Profile updated", description: "The user code and historical quote and audit references were not changed." });
      },
      onError: (e) => toast({ title: "Could not update profile", description: errMsg(e), variant: "destructive" }),
    });
  };
  const deactivateProfile = () => {
    if (!deactivatingUser || !code || deactivatingUser.userCode === code) return;
    deactivateUser.mutate({ id: deactivatingUser.id, data: { changedBy: code } }, {
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: getListSystemUsersQueryKey() });
        setDeactivatingUser(null);
        toast({ title: "Profile deactivated", description: "It is removed from profile selectors. Quote and audit history remains available, and the profile can be reactivated." });
      },
      onError: (e) => toast({ title: "Could not deactivate profile", description: errMsg(e), variant: "destructive" }),
    });
  };
  const reactivateProfile = (profile: SystemUser) => {
    if (!code) return;
    reactivateUser.mutate({ id: profile.id, data: { changedBy: code } }, {
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: getListSystemUsersQueryKey() });
        toast({ title: "Profile reactivated", description: "It is available in operator and sales-profile selectors again." });
      },
      onError: (e) => toast({ title: "Could not reactivate profile", description: errMsg(e), variant: "destructive" }),
    });
  };
  const permanentlyDeleteProfile = () => {
    if (!canSubmitPermanentDelete(permanentlyDeletingUser, code, canManageAllRoles, deleteConfirmationCode) || !permanentlyDeletingUser) return;
    permanentlyDeleteUser.mutate({
      id: permanentlyDeletingUser.id,
      data: { deletedBy: code, confirmUserCode: deleteConfirmationCode },
    }, {
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: getListSystemUsersQueryKey() });
        setPermanentlyDeletingUser(null);
        setDeleteConfirmationCode("");
        toast({ title: "Profile permanently deleted", description: "The unused profile record and its personal details were removed." });
      },
      onError: (e) => toast({ title: "Could not permanently delete profile", description: errMsg(e), variant: "destructive" }),
    });
  };
  const submitSeat = () => {
    if (!seatFormValid || !selectedSeatRole) return;
    const data: SystemUserInput = {
      firstName: seatForm.firstName.trim(),
      ...(seatForm.middleName.trim() ? { middleName: seatForm.middleName.trim() } : {}),
      lastName: seatForm.lastName.trim(),
      email: seatForm.email.trim().toLowerCase(),
      team: selectedSeatRole.team as SystemUserInput["team"],
      role: selectedSeatRole.role as SystemUserInput["role"],
      createdBy: code,
    };
    createUser.mutate({ data }, {
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: getListSystemUsersQueryKey() });
        setSeatOpen(false);
        resetSeatForm();
        toast({ title: "Profile seat added", description: "The internal profile is now listed. No sign-in invitation was sent." });
      },
      onError: (e) => toast({ title: "Could not add profile seat", description: errMsg(e), variant: "destructive" }),
    });
  };

  const approve = (id: number) => appr.mutate({ id, data: { approverUserCode: code } }, {
    onSuccess: (d) => { inv(); toast({ title: "Key applied", description: d.entityRef + " · " + d.status.replace("_", " ") }); },
    onError: (e) => toast({ title: "Key refused", description: errMsg(e), variant: "destructive" }),
  });
  const submit = () => req.mutate({ data: { entityType: df.entityType, entityId: Number(df.entityId), requestedBy: code, reason: df.reason } }, {
    onSuccess: () => { inv(); setOpen(false); setDf({ ...df, entityId: "", reason: "" }); toast({ title: "-1 soft-delete requested", description: "Awaiting Finance/SysAdmin and Owner keys" }); },
    onError: (e) => toast({ title: "Request refused", description: errMsg(e), variant: "destructive" }),
  });

  return (
    <div>
      <PageHeader kicker="Audit · standards · safeguards" title="Governance">
        <Button data-testid="button-request-delete" variant="outline" className="rounded-sm bg-card border-destructive/40 text-destructive" onClick={() => setOpen(true)}><Trash2 className="w-4 h-4" />Request -1 soft-delete</Button>
      </PageHeader>
      <Tabs defaultValue="keys">
        <TabsList className="rounded-sm bg-foreground/[0.06] mb-4 flex-wrap h-auto">
          <TabsTrigger value="keys" data-testid="tab-keys" className="rounded-sm">2-Key queue {pending > 0 && <span className="ml-1.5 font-mono text-[10px] bg-accent text-accent-foreground px-1 rounded-sm">{pending}</span>}</TabsTrigger>
          <TabsTrigger value="memos" data-testid="tab-memos" className="rounded-sm">Movement Memos</TabsTrigger>
          <TabsTrigger value="stages" data-testid="tab-stages" className="rounded-sm">1-3-7 lifecycle</TabsTrigger>
          <TabsTrigger value="users" data-testid="tab-users" className="rounded-sm">System users</TabsTrigger>
        </TabsList>

        <TabsContent value="keys">
          <GovernanceKeysTab dels={dels} user={user} code={code} apprPending={appr.isPending} onApprove={approve} />
        </TabsContent>

        <TabsContent value="memos">
          <GovernanceMemosTab memos={memos} />
        </TabsContent>

        <TabsContent value="stages">
          <GovernanceStagesTab stages={stages} />
        </TabsContent>

        <TabsContent value="users">
          <GovernanceUsersTab
            users={users}
            code={code}
            canAddSeats={canAddSeats}
            canManageAllRoles={canManageAllRoles}
            isSalesManager={isSalesManager}
            canManageProfile={canManageProfile}
            deactivatePending={deactivateUser.isPending}
            reactivatePending={reactivateUser.isPending}
            onAddSeat={() => setSeatOpen(true)}
            onEdit={openEditor}
            onDeactivate={setDeactivatingUser}
            onReactivate={reactivateProfile}
            onPermanentDelete={(target) => { setPermanentlyDeletingUser(target); setDeleteConfirmationCode(""); }}
          />
        </TabsContent>
      </Tabs>

      <GovernanceSoftDeleteDialog
        open={open}
        setOpen={setOpen}
        df={df}
        setDf={setDf}
        code={code}
        isPending={req.isPending}
        onSubmit={submit}
      />
      <GovernanceAddSeatDialog
        open={seatOpen}
        seatForm={seatForm}
        setSeatForm={setSeatForm}
        availableSeatRoles={availableSeatRoles}
        seatFormValid={seatFormValid}
        isPending={createUser.isPending}
        onOpenChange={(next) => { setSeatOpen(next); if (!next && !createUser.isPending) resetSeatForm(); }}
        onCancel={() => { setSeatOpen(false); resetSeatForm(); }}
        onSubmit={submitSeat}
      />
      <GovernanceSeatLifecycleDialogs
        code={code}
        editingUser={editingUser}
        editForm={editForm}
        setEditForm={setEditForm}
        editRoles={editRoles}
        editFormValid={editFormValid}
        canManageAllRoles={canManageAllRoles}
        updatePending={updateUser.isPending}
        onResetEdit={resetEditForm}
        onSaveProfile={saveProfile}
        deactivatingUser={deactivatingUser}
        setDeactivatingUser={setDeactivatingUser}
        deactivatePending={deactivateUser.isPending}
        onConfirmDeactivate={deactivateProfile}
        permanentlyDeletingUser={permanentlyDeletingUser}
        deleteConfirmationCode={deleteConfirmationCode}
        setDeleteConfirmationCode={setDeleteConfirmationCode}
        permanentDeletePending={permanentlyDeleteUser.isPending}
        onClosePermanentDelete={() => { setPermanentlyDeletingUser(null); setDeleteConfirmationCode(""); }}
        onConfirmPermanentDelete={permanentlyDeleteProfile}
      />
    </div>
  );
}
