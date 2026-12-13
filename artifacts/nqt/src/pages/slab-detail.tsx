import { useState } from "react";
import { Link, useParams } from "wouter";
import { ArrowLeft, ChevronRight, Undo2, ShieldAlert, CheckCircle2 } from "lucide-react";
import { useGetSlab, getGetSlabQueryKey, useAdvanceSlabStage, useRollbackSlabStage, type SlabDetail as SlabDetailType } from "@workspace/api-client-react";
import { Den, Qbr, Stage, Birth, Panel, ErrorState, TableSkeleton, Empty } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useOperator } from "@/lib/operator";
import { useInvalidateAll } from "@/lib/invalidate";
import { usd, when, errMsg, phaseOf } from "@/lib/fmt";

type SlabCostBasisBreakdown = {
  orderCode: string;
  fobCost: number;
  allocatedFreight: number;
  allocatedDuty: number;
  landedCost: number;
  landedCostPerSqft: number;
  equipmentWearCost: number;
  employmentCost: number;
  grossCost: number;
  grossCostPerSqft: number;
  rates: {
    equipmentWearCostPerSqft: number;
    employmentCostPerSqft: number;
    combinedOverheadPerSqft: number;
  };
};

type SlabDetailPayload = SlabDetailType & { costBasisBreakdown?: SlabCostBasisBreakdown | null };
type SlabRecord = SlabDetailPayload["slab"];

function buildSlabSummarySpecs(
  s: SlabRecord,
  cost: SlabCostBasisBreakdown | null | undefined,
): Array<[string, string]> {
  return [
    ["Dimensions", (s.slabWidth ?? s.lengthIn) + " x " + (s.slabHeight ?? s.widthIn) + " in"],
    ["Area", (s.slabSqft ?? s.sqFt).toFixed(2) + " sf"],
    ["Landed cost basis", cost ? `${usd(cost.landedCost)} (${usd(cost.landedCostPerSqft)}/sf)` : usd(s.slabCostBasis)],
    ["Gross / COGS basis", cost ? `${usd(cost.grossCost)} (${usd(cost.grossCostPerSqft)}/sf)` : "—"],
    ["Quote price", usd(s.salesQuotePrice)],
    ["Origin Den", s.originalDenCode ?? "—"],
    ["Active quote", s.activeQuoteCode ?? "none"],
  ];
}

function buildSlabPackingListSpecs(
  s: SlabRecord,
  cost: SlabCostBasisBreakdown | null | undefined,
): Array<[string, string]> {
  const fmt = (value: number | null | undefined, digits: number, suffix: string) =>
    value != null ? `${value.toFixed(digits)} ${suffix}` : "—";
  return [
    ["slab_no", s.slabNo ?? "—"],
    ["bundle_code", s.bundleCode ?? "—"],
    ["block_code", s.blockCode ?? "—"],
    ["slab_quantity", s.slabQuantity != null ? String(s.slabQuantity) : "—"],
    ["slab_width", fmt(s.slabWidth, 2, "in")],
    ["slab_height", fmt(s.slabHeight, 2, "in")],
    ["slab_cm", fmt(s.slabCm, 1, "cm")],
    ["slab_sqft", fmt(s.slabSqft, 2, "sf")],
    ["slab_sqm", fmt(s.slabSqm, 4, "m²")],
    ["slab_net_kg", fmt(s.slabNetKg, 2, "kg")],
    ["slab_gross_kg", fmt(s.slabGrossKg, 2, "kg")],
    ["supplier_fob_cost", usd(cost?.fobCost ?? s.slabCostBasis)],
    ["allocated_freight", cost ? usd(cost.allocatedFreight) : "—"],
    ["allocated_duty", cost ? usd(cost.allocatedDuty) : "—"],
    ["landed_cost_basis", cost ? usd(cost.landedCost) : "—"],
    ["equipment_depreciation", cost ? usd(cost.equipmentWearCost) : "—"],
    ["cost_of_labor", cost ? usd(cost.employmentCost) : "—"],
    ["gross_cogs_basis", cost ? usd(cost.grossCost) : "—"],
    ["slab_set_retail_price", usd(s.slabSetRetailPrice)],
  ];
}

function SlabHeroCard({
  s,
  cost,
  next,
  canRollback,
  awaitingOrderUnpack,
  onOpenAdvance,
  onOpenRollback,
}: {
  s: SlabRecord;
  cost: SlabCostBasisBreakdown | null | undefined;
  next: SlabDetailPayload["nextStage"];
  canRollback: boolean;
  awaitingOrderUnpack: boolean;
  onOpenAdvance: () => void;
  onOpenRollback: () => void;
}) {
  const ph = phaseOf(s.whId);
  const advanceLabel = awaitingOrderUnpack ? "Nested in material order" : next ? "Advance +1" : "Final stage";
  return (
    <section className="relative bg-card border border-card-border rounded-sm overflow-hidden rise mb-6">
      <div className="absolute inset-y-0 left-0 w-1.5" style={{ background: "hsl(" + ph.hue + ")" }} />
      <div className="grid lg:grid-cols-[1.3fr_1fr]">
        <div className="p-6 pl-8">
          <div className="font-mono text-[10px] uppercase tracking-[0.25em] text-accent">Chain of custody · slab #{s.slabSeq}</div>
          <div className="mt-2 text-2xl md:text-3xl break-all" data-testid="text-qbr-slab"><Qbr value={s.qbrSlabId} /></div>
          <div className="font-display text-xl mt-1">{s.speciesName} <span className="text-muted-foreground">{s.finishName}</span></div>
          <div className="flex flex-wrap gap-2 mt-3 items-center"><Birth code={s.birthstoneCode} /><span className="text-xs text-muted-foreground">{s.stoneClassName} · {s.supplierName}</span></div>
          <dl className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-3 mt-5 text-sm">
            {buildSlabSummarySpecs(s, cost).map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className="font-mono text-[9.5px] uppercase tracking-widest text-muted-foreground">{k}</dt>
                <dd className="font-mono text-[12.5px] mt-0.5 break-all">
                  {k === "Active quote" && s.activeQuoteId ? <Link className="text-accent hover:underline" href={"/quotes/" + s.activeQuoteId}>{v}</Link> : v}
                </dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="bg-sidebar text-sidebar-foreground p-6 flex flex-col">
          <div className="font-mono text-[10px] uppercase tracking-widest opacity-60">Current Den</div>
          <div className="font-mono text-5xl font-bold mt-1 tracking-tight" data-testid="text-den">{s.denCode}</div>
          <div className="text-xs opacity-70 mt-1">
            Phase {s.whId} · {ph.name}
            {s.whLocationId != null ? " · location " + s.whLocationId + " slot " + s.whSlot : ""}
          </div>
          <div className="mt-4 pt-4 border-t border-sidebar-border">
            <div className="font-mono text-[10px] uppercase tracking-widest opacity-60 mb-1.5">Stage</div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-2xl font-bold text-sidebar-primary">{String(s.movementStage).padStart(2, "0")}</span>
              <span className="text-sm">{s.stageLabel}</span>
            </div>
            {next && (
              <div className="text-xs opacity-60 mt-1 flex items-center gap-1">
                Next <ChevronRight className="w-3 h-3" /> {next.stage} · {next.warehouseEvent} <span className="font-mono">({next.denPattern})</span>
              </div>
            )}
          </div>
          <div className="mt-auto pt-5 flex gap-2 flex-wrap">
            <Button data-testid="button-advance-slab" disabled={!next || awaitingOrderUnpack} onClick={onOpenAdvance} className="rounded-sm bg-sidebar-primary text-sidebar-primary-foreground border-0 hover:opacity-90">
              {advanceLabel}
              <ChevronRight className="w-4 h-4" />
            </Button>
            {awaitingOrderUnpack && (
              <Link href="/warehouse" className="text-xs text-sidebar-primary underline-offset-4 hover:underline">
                {s.movementStage === 5 ? "Review the supplier order at Den 1.0.0" : "View the grouped order in Warehouse"}
              </Link>
            )}
            <Button data-testid="button-rollback-slab" disabled={!canRollback} onClick={onOpenRollback} variant="outline" className="rounded-sm bg-transparent text-sidebar-foreground border-sidebar-border hover:bg-sidebar-accent">
              <Undo2 className="w-4 h-4" />
              Rollback -1
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

function SlabMovementHistoryPanel({ movementMemos }: { movementMemos: SlabDetailPayload["movementMemos"] }) {
  return (
    <Panel title="Movement Memo history" meta={movementMemos.length + " memos"}>
      {movementMemos.length === 0 ? (
        <Empty title="No memos recorded" hint="This slab has not moved since registration." />
      ) : (
        <ol className="relative border-l border-foreground/15 ml-2 space-y-4">
          {movementMemos.map((m) => (
            <li key={m.id} className="pl-5 relative" data-testid={"memo-" + m.id}>
              <span className={"absolute -left-[5px] top-1.5 w-2.5 h-2.5 rotate-45 " + (m.isRollback ? "bg-destructive" : "bg-primary")} />
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-mono text-[10.5px] text-muted-foreground">v{m.version} · {when(m.createdAt)}</span>
                <span className="font-medium text-sm">{m.isRollback && <Undo2 className="inline w-3.5 h-3.5 text-destructive mr-1" />}{m.eventLabel}</span>
                {m.qaConfirmed && <CheckCircle2 className="w-3.5 h-3.5 text-primary" />}
              </div>
              <div className="flex flex-wrap items-center gap-2 mt-1 text-xs">
                <Den code={m.fromDen} /><ChevronRight className="w-3 h-3 text-muted-foreground" /><Den code={m.toDen} /><Stage n={m.toStage} />
                <span className="font-mono text-muted-foreground">by {m.performedBy}{m.managerApprovedBy ? " · approved " + m.managerApprovedBy : ""}</span>
              </div>
              {m.notes && <p className="text-xs text-muted-foreground mt-1 italic">{m.notes}</p>}
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

function SlabAdvanceDialog({
  open,
  onOpenChange,
  next,
  needsDen,
  needsPrice,
  loc,
  setLoc,
  slot,
  setSlot,
  price,
  setPrice,
  notes,
  setNotes,
  code,
  isPending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  next: SlabDetailPayload["nextStage"];
  needsDen: boolean;
  needsPrice: boolean;
  loc: string;
  setLoc: (v: string) => void;
  slot: string;
  setSlot: (v: string) => void;
  price: string;
  setPrice: (v: string) => void;
  notes: string;
  setNotes: (v: string) => void;
  code: string;
  isPending: boolean;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-sm max-w-md">
        <DialogHeader><DialogTitle className="font-display text-2xl">Advance to stage {next?.stage}</DialogTitle></DialogHeader>
        {next && <div className="text-sm bg-secondary p-3 rounded-sm"><div>{next.warehouseEvent}</div><div className="font-mono text-xs text-muted-foreground mt-0.5">Den pattern {next.denPattern}{next.salesQuoteEvent ? " · quote: " + next.salesQuoteEvent : ""}</div></div>}
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div><Label className="text-[10px] font-mono uppercase">Location 1-10 {needsDen && <span className="text-accent">required</span>}</Label><Input data-testid="input-location" type="number" min={1} max={10} value={loc} onChange={(e) => setLoc(e.target.value)} className="font-mono rounded-sm" /></div>
            <div><Label className="text-[10px] font-mono uppercase">Slot 0-9 {needsDen && <span className="text-accent">required</span>}</Label><Input data-testid="input-slot" type="number" min={0} max={9} value={slot} onChange={(e) => setSlot(e.target.value)} className="font-mono rounded-sm" /></div>
          </div>
          {(loc || slot) && <div className="font-mono text-xs">Target Den <Den code={"2." + (loc || "?") + "." + (slot || "?")} /></div>}
          <div><Label className="text-[10px] font-mono uppercase">Sales quote price {needsPrice && <span className="text-accent">required</span>}</Label><Input data-testid="input-price" type="number" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} className="font-mono rounded-sm" placeholder="optional" /></div>
          <div><Label className="text-[10px] font-mono uppercase">Notes</Label><Textarea data-testid="input-notes" value={notes} onChange={(e) => setNotes(e.target.value)} className="rounded-sm" /></div>
          <div className="font-mono text-[11px] text-muted-foreground">Signed as {code}</div>
        </div>
        <DialogFooter><Button variant="outline" className="rounded-sm" onClick={() => onOpenChange(false)}>Cancel</Button><Button data-testid="button-confirm-advance" className="rounded-sm" disabled={isPending} onClick={onConfirm}>{isPending ? "Recording" : "Record memo"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function SlabDetail() {
  const params = useParams<{ id: string }>();
  const id = Number(params.id);
  const { data, isLoading, isError, error, refetch } = useGetSlab(id, { query: { enabled: !!id, queryKey: getGetSlabQueryKey(id) } });
  const { code, users } = useOperator();
  const { toast } = useToast();
  const inv = useInvalidateAll();
  const adv = useAdvanceSlabStage();
  const rb = useRollbackSlabStage();
  const [aOpen, setAOpen] = useState(false);
  const [rOpen, setROpen] = useState(false);
  const [notes, setNotes] = useState("");
  const [loc, setLoc] = useState("");
  const [slot, setSlot] = useState("");
  const [price, setPrice] = useState("");
  const [mgr, setMgr] = useState("");
  const [reason, setReason] = useState("");

  if (isError) return <ErrorState onRetry={() => refetch()} msg={errMsg(error)} />;
  if (isLoading || !data) return <div className="space-y-4"><div className="h-28 bg-foreground/5 animate-pulse rounded-sm" /><TableSkeleton rows={8} /></div>;
  const detailData = data as SlabDetailPayload;
  const { slab: s, costBasisBreakdown: cost, movementMemos, nextStage: next, canRollback } = detailData;
  const awaitingOrderUnpack = s.movementStage >= 5 && s.movementStage < 8;
  const needsDen = Boolean(next && next.denPattern.startsWith("2.("));
  const needsPrice = Boolean(next && /quote|price|sale/i.test(next.warehouseEvent + " " + (next.salesQuoteEvent ?? "")));
  const managers = users.filter((u) => /LEAD|DIR|ADM|OWN|MGR/.test(u.userCode));

  const doAdvance = () => adv.mutate({ id, data: { performedBy: code, notes: notes || undefined, whLocationId: loc ? Number(loc) : undefined, whSlot: slot !== "" ? Number(slot) : undefined, salesQuotePrice: price ? Number(price) : undefined } }, {
    onSuccess: () => { inv(); setAOpen(false); setNotes(""); toast({ title: "Stage advanced", description: s.qbrSlabId }); },
    onError: (e) => toast({ title: "Advance refused", description: errMsg(e), variant: "destructive" }),
  });
  const doRollback = () => rb.mutate({ id, data: { performedBy: code, managerApprovedBy: mgr, reason } }, {
    onSuccess: () => { inv(); setROpen(false); setReason(""); toast({ title: "Rolled back one stage", description: "Approved by " + mgr }); },
    onError: (e) => toast({ title: "Rollback refused", description: errMsg(e), variant: "destructive" }),
  });

  return (
    <div>
      <Link href="/inventory" data-testid="link-back-inventory" className="inline-flex items-center gap-1.5 text-xs font-mono text-muted-foreground hover:text-foreground mb-4"><ArrowLeft className="w-3.5 h-3.5" />INVENTORY</Link>
      <SlabHeroCard
        s={s}
        cost={cost}
        next={next}
        canRollback={canRollback}
        awaitingOrderUnpack={awaitingOrderUnpack}
        onOpenAdvance={() => setAOpen(true)}
        onOpenRollback={() => setROpen(true)}
      />

      <Panel title="Supplier Packing List Line Item & Cost Basis" meta={s.bundleCode ? `Bundle ${s.bundleCode} · Slab ${s.slabNo ?? "—"}` : "Pending packing list"} className="mb-6">
        <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-5 gap-y-3.5 text-sm" data-testid="slab-packing-list-specs">
          {buildSlabPackingListSpecs(s, cost).map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="font-mono text-[10px] tracking-wide text-muted-foreground">{label}</dt>
              <dd className="font-mono text-[13px] font-medium mt-0.5 break-all" data-testid={`spec-${label}`}>{value}</dd>
            </div>
          ))}
        </dl>
      </Panel>

      <SlabMovementHistoryPanel movementMemos={movementMemos} />

      <SlabAdvanceDialog
        open={aOpen}
        onOpenChange={setAOpen}
        next={next}
        needsDen={needsDen}
        needsPrice={needsPrice}
        loc={loc}
        setLoc={setLoc}
        slot={slot}
        setSlot={setSlot}
        price={price}
        setPrice={setPrice}
        notes={notes}
        setNotes={setNotes}
        code={code}
        isPending={adv.isPending}
        onConfirm={doAdvance}
      />

      <Dialog open={rOpen} onOpenChange={setROpen}>
        <DialogContent className="rounded-sm max-w-md">
          <DialogHeader><DialogTitle className="font-display text-2xl flex items-center gap-2"><ShieldAlert className="w-5 h-5 text-destructive" />Manager rollback</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">Rolls {s.qbrSlabId} back exactly one stage. A rollback memo is written and requires a manager signature.</p>
          <div className="space-y-3">
            <div><Label className="text-[10px] font-mono uppercase">Approving manager</Label>
              <Select value={mgr} onValueChange={setMgr}><SelectTrigger data-testid="select-manager" className="rounded-sm font-mono text-xs"><SelectValue placeholder="Choose manager" /></SelectTrigger>
                <SelectContent>{(managers.length ? managers : users).map((u) => <SelectItem key={u.userCode} value={u.userCode} className="font-mono text-xs">{u.userCode}</SelectItem>)}</SelectContent></Select></div>
            <div><Label className="text-[10px] font-mono uppercase">Reason (min 3 chars)</Label><Textarea data-testid="input-reason" value={reason} onChange={(e) => setReason(e.target.value)} className="rounded-sm" /></div>
          </div>
          <DialogFooter><Button variant="outline" className="rounded-sm" onClick={() => setROpen(false)}>Cancel</Button><Button data-testid="button-confirm-rollback" variant="destructive" className="rounded-sm" disabled={rb.isPending || !mgr || reason.length < 3} onClick={doRollback}>Approve rollback</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
