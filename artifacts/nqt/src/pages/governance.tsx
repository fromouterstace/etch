import { useState } from "react";
import { Link } from "wouter";
import { KeyRound, Trash2, Undo2, ChevronRight, Check } from "lucide-react";
import { useListMovementMemos, useListLifecycleStages, useListSystemUsers, useListDeletionRequests, useRequestSoftDelete, useApproveDeletionKey, type SoftDeleteInputEntityType } from "@workspace/api-client-react";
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

export default function Governance() {
  const memos = useListMovementMemos({ limit: 200 });
  const stages = useListLifecycleStages();
  const users = useListSystemUsers();
  const dels = useListDeletionRequests();
  const req = useRequestSoftDelete();
  const appr = useApproveDeletionKey();
  const { code, user } = useOperator();
  const { toast } = useToast();
  const inv = useInvalidateAll();
  const [open, setOpen] = useState(false);
  const [df, setDf] = useState<{ entityType: SoftDeleteInputEntityType; entityId: string; reason: string }>({ entityType: "slab", entityId: "", reason: "" });
  const pending = (dels.data ?? []).filter((d) => d.status === "pending_keys").length;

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
          <div className="text-xs text-muted-foreground mb-3 font-mono">Operating as {code} · key authority: <span className="text-foreground">{user?.canApproveDeletionKey ?? "none"}</span></div>
          {dels.isError ? <ErrorState onRetry={() => dels.refetch()} msg={errMsg(dels.error)} /> : dels.isLoading ? <TableSkeleton /> : !dels.data?.length ? <Empty title="No deletion requests" hint="Records are never physically erased. Standard soft-deletes need Finance/Admin and Owner keys; paid-sale voids remain active until both keys are approved." /> : (
            <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">{dels.data.map((d) => {
              const myKeyAlreadyApplied = user?.canApproveDeletionKey === "finance_admin"
                ? Boolean(d.financeAdminApprovedBy)
                : user?.canApproveDeletionKey === "owner"
                  ? Boolean(d.ownerApprovedBy)
                  : false;
              return (
              <div key={d.id} className={cn("bg-card border rounded-sm p-4", d.status === "pending_keys" ? "border-accent/50" : "border-card-border opacity-80")} data-testid={"card-deletion-" + d.id}>
                <div className="flex justify-between items-start"><div><div className="font-mono text-[10px] uppercase text-muted-foreground">{d.entityType.replaceAll("_", " ")} #{d.entityId}</div><div className="font-mono font-semibold">{d.entityType === "paid_sale_void" ? <Link href={"/quotes/" + d.entityId} className="text-primary hover:underline">{d.entityRef}</Link> : d.entityRef}</div></div>
                  <span className={cn("text-[10px] font-mono uppercase px-1.5 py-0.5 rounded-sm", d.status === "completed" ? "bg-destructive/10 text-destructive" : d.status === "rejected" ? "bg-secondary" : "bg-accent/15 text-accent")}>{d.status.replace("_", " ")}</span></div>
                <p className="text-sm mt-2">{d.reason}</p>
                {d.entityType === "paid_sale_void" && <p className="text-xs text-muted-foreground mt-2">The quote and linked slabs stay active until both keys are approved. Approval archives them and records the void; it does not issue a payment refund.</p>}
                <div className="text-[11px] font-mono text-muted-foreground mt-1">by {d.requestedBy} · {when(d.createdAt)}</div>
                <div className="grid grid-cols-2 gap-2 mt-3">
                  {[["Finance / SysAdmin", d.financeAdminApprovedBy], ["Owner", d.ownerApprovedBy]].map(([k, v]) => (
                    <div key={k} className={cn("border rounded-sm p-2", v ? "border-primary/40 bg-primary/5" : "border-dashed border-foreground/20")}>
                      <div className="flex items-center gap-1 text-[10px] font-mono uppercase text-muted-foreground">{v ? <Check className="w-3 h-3 text-primary" /> : <KeyRound className="w-3 h-3" />}{k}</div>
                      <div className="font-mono text-[11px] mt-0.5">{v ?? "awaiting"}</div>
                    </div>))}
                </div>
                {d.status === "pending_keys" && <Button data-testid={"button-approve-" + d.id} size="sm" className="rounded-sm w-full mt-3" disabled={appr.isPending || !user || user.canApproveDeletionKey === "none" || myKeyAlreadyApplied} onClick={() => approve(d.id)}><KeyRound className="w-3.5 h-3.5" />{!user || user.canApproveDeletionKey === "none" ? "Operator holds no key" : myKeyAlreadyApplied ? "Your key is already applied" : "Turn key as " + code}</Button>}
              </div>
            ); })}</div>
          )}
        </TabsContent>

        <TabsContent value="memos">
          {memos.isError ? <ErrorState onRetry={() => memos.refetch()} msg={errMsg(memos.error)} /> : memos.isLoading ? <TableSkeleton rows={10} /> : !memos.data?.length ? <Empty title="Audit log is clean" hint="Every stage change writes an immutable Movement Memo here." /> : (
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
          )}
        </TabsContent>

        <TabsContent value="stages">
          {stages.isError ? <ErrorState onRetry={() => stages.refetch()} msg={errMsg(stages.error)} /> : stages.isLoading ? <TableSkeleton rows={12} /> : (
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
          )}
        </TabsContent>

        <TabsContent value="users">
          {users.isError ? <ErrorState onRetry={() => users.refetch()} msg={errMsg(users.error)} /> : users.isLoading ? <TableSkeleton /> : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">{(users.data ?? []).map((u) => (
              <Panel key={u.id} title={u.team} meta={u.canApproveDeletionKey !== "none" ? <span className="inline-flex items-center gap-1 text-accent"><KeyRound className="w-3 h-3" />{u.canApproveDeletionKey.replace("_", " ")}</span> : undefined} className={u.userCode === code ? "ring-1 ring-primary" : ""}>
                <div className="flex items-center gap-3"><div className="w-10 h-10 grid place-items-center bg-foreground text-background font-mono text-sm rounded-sm">{u.initials}</div><div className="min-w-0"><div className="font-medium truncate">{u.fullName}</div><div className="font-mono text-[11px] text-primary" data-testid={"text-usercode-" + u.id}>{u.userCode}</div><div className="text-xs text-muted-foreground">{u.role}</div></div></div>
              </Panel>))}</div>
          )}
        </TabsContent>
      </Tabs>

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
          <DialogFooter><Button variant="outline" className="rounded-sm" onClick={() => setOpen(false)}>Cancel</Button><Button data-testid="button-submit-delete" variant="destructive" className="rounded-sm" disabled={req.isPending || !df.entityId || df.reason.length < 3} onClick={submit}>Submit request</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
