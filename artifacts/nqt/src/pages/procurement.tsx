import { useEffect, useMemo, useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetDenMapQueryKey,
  getListProcurementPlansQueryKey,
  useApproveProcurementPlan,
  useCreateProcurementPlan,
  useDeleteProcurementPlan,
  useListBirthstones,
  useListProcurementPlans,
  useListSuppliers,
  useRejectProcurementPlan,
  useUpdateProcurementPlan,
  type ProcurementPlan,
  type ProcurementPlanInput,
  type ProcurementPlanUpdate,
} from "@workspace/api-client-react";
import { AlertCircle, ArrowRight, Check, ChevronDown, Clock3, Container, FilePlus2, Layers3, Pencil, Plus, RefreshCw, RotateCcw, Rows3, Ship, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ShipmentDocumentPacket } from "@/components/shipment-document-packet";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { PageHeader } from "@/components/bits";
import { useToast } from "@/hooks/use-toast";
import { useOperator } from "@/lib/operator";
import { errMsg, usd, day } from "@/lib/fmt";
import { cn } from "@/lib/utils";

type PlanFormValues = {
  supplierCode: string;
  plannedContainerNumber: string;
  etaDate: string;
  notes: string;
  lines: { birthstoneId: number; bundleCount: number; slabsPerBundle: number; sqFtPerSlab: number }[];
};

const blankLine = (): PlanFormValues["lines"][number] => ({ birthstoneId: 0, bundleCount: 1, slabsPerBundle: 6, sqFtPerSlab: 61.67 });
const money = (value: number) => usd(value);
const dateLabel = (value: string | null) => value ? day(value) : "Not set";

function PlanEditor({ open, onOpenChange, plan, suppliers, birthstones, onSave, pending, operatorCode }: {
  open: boolean; onOpenChange: (open: boolean) => void; plan: ProcurementPlan | null;
  suppliers: { supplierCode: string; name: string }[];
  birthstones: { id: number; supplierId: string; birthstoneCode: string; stoneClassName: string; stoneSpeciesName: string; stoneFinishName: string; defaultPricePerSqFt: number }[];
  onSave: (values: PlanFormValues) => void; pending: boolean; operatorCode: string;
}) {
  const form = useForm<PlanFormValues>({
    defaultValues: { supplierCode: "", plannedContainerNumber: "", etaDate: "", notes: "", lines: [blankLine()] },
  });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "lines" });
  const supplierCode = form.watch("supplierCode");
  const watchedLines = form.watch("lines");
  const filteredMaterials = useMemo(() => birthstones.filter((stone) => stone.supplierId === supplierCode), [birthstones, supplierCode]);
  const selectedMaterialIds = useMemo(
    () => new Set((watchedLines ?? []).map((line) => Number(line.birthstoneId)).filter(Boolean)),
    [watchedLines],
  );
  const estimatedTotal = useMemo(() => (watchedLines ?? []).reduce((total, line) => {
    const material = birthstones.find((stone) => stone.id === Number(line.birthstoneId));
    const lineTotal =
      (Number(line.bundleCount) || 0) *
      (Number(line.slabsPerBundle) || 0) *
      (Number(line.sqFtPerSlab) || 0) *
      (material?.defaultPricePerSqFt ?? 0);
    return total + Math.round(lineTotal * 100) / 100;
  }, 0), [watchedLines, birthstones]);

  useEffect(() => {
    if (!open) return;
    form.reset(plan ? {
      supplierCode: plan.supplierCode,
      plannedContainerNumber: plan.plannedContainerNumber ?? "",
      etaDate: plan.etaDate ?? "",
      notes: plan.notes ?? "",
      lines: plan.lines.map((line) => ({ birthstoneId: line.birthstoneId, bundleCount: line.bundleCount, slabsPerBundle: line.slabsPerBundle, sqFtPerSlab: line.sqFtPerSlab })),
    } : { supplierCode: "", plannedContainerNumber: "", etaDate: "", notes: "", lines: [blankLine()] });
  }, [open, plan, form]);

  const submit = form.handleSubmit((values) => {
    if (!values.supplierCode || !values.lines.length || values.lines.some((line) => !line.birthstoneId || line.bundleCount < 1 || line.slabsPerBundle < 1 || line.sqFtPerSlab <= 0)) {
      form.setError("supplierCode", { message: "Choose a supplier and complete every material line." });
      return;
    }
    onSave(values);
  });

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[92dvh] overflow-y-auto rounded-lg sm:max-w-3xl">
      <DialogHeader>
        <div className="text-[10px] font-mono font-semibold uppercase tracking-[.16em] text-muted-foreground">{plan ? `Draft ${plan.planCode}` : "New container plan"}</div>
        <DialogTitle className="font-display text-2xl">{plan ? "Edit material plan" : "Assemble material plan"}</DialogTitle>
      </DialogHeader>
      <Form {...form}>
        <form onSubmit={submit} className="space-y-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField control={form.control} name="supplierCode" render={({ field }) => <FormItem>
              <FormLabel className="text-xs">Supplier</FormLabel>
              <Select value={field.value} onValueChange={(value) => { field.onChange(value); form.setValue("lines", [blankLine()]); }}>
                <FormControl><SelectTrigger data-testid="select-plan-supplier" className="rounded-md"><SelectValue placeholder="Select supplier" /></SelectTrigger></FormControl>
                <SelectContent>{suppliers.map((supplier) => <SelectItem key={supplier.supplierCode} value={supplier.supplierCode}>{supplier.supplierCode} · {supplier.name}</SelectItem>)}</SelectContent>
              </Select>
              <FormMessage />
            </FormItem>} />
            <div><Label htmlFor="planned-container" className="text-xs">Planned container number</Label><Input id="planned-container" data-testid="input-planned-container" className="mt-2 rounded-md font-mono" placeholder="Optional reference" {...form.register("plannedContainerNumber")} /></div>
            <div><Label htmlFor="plan-eta" className="text-xs">Estimated arrival</Label><Input id="plan-eta" data-testid="input-plan-eta" type="date" className="mt-2 rounded-md" {...form.register("etaDate")} /></div>
            <div className="sm:row-span-2"><Label htmlFor="plan-notes" className="text-xs">Internal notes</Label><Textarea id="plan-notes" data-testid="input-plan-notes" rows={4} maxLength={2000} className="mt-2 resize-y rounded-md" placeholder="Context for the team; not sent to suppliers." {...form.register("notes")} /></div>
          </div>
          <section className="overflow-hidden rounded-md border border-border">
            <header className="flex items-center justify-between bg-secondary/70 px-3 py-2.5">
              <div><h3 className="text-sm font-semibold">Material lines</h3><p className="text-[11px] text-muted-foreground">Bundle and slab estimates for this container plan.</p></div>
              <Button type="button" data-testid="button-add-plan-line" size="sm" variant="outline" className="h-8 rounded-md" onClick={() => append(blankLine())}><Plus className="mr-1 h-3.5 w-3.5" />Add line</Button>
            </header>
            <div className="divide-y divide-border">
              {fields.map((item, index) => {
                const chosen = birthstones.find((stone) => stone.id === form.watch(`lines.${index}.birthstoneId`));
                const bdl = Number(form.watch(`lines.${index}.bundleCount`) || 0);
                const per = Number(form.watch(`lines.${index}.slabsPerBundle`) || 0);
                const area = Number(form.watch(`lines.${index}.sqFtPerSlab`) || 0);
                const estimate = bdl * per * area * (chosen?.defaultPricePerSqFt ?? 0);
                return <div key={item.id} className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-[minmax(180px,1.7fr)_repeat(3,minmax(72px,.6fr))_minmax(90px,.7fr)_32px] sm:items-end" data-testid={`row-plan-line-${index}`}>
                  <div className="col-span-2 sm:col-span-1">
                    <Label className="mb-1.5 block text-[10px] font-mono uppercase tracking-wide text-muted-foreground">Birthstone material</Label>
                    <FormField control={form.control} name={`lines.${index}.birthstoneId`} render={({ field }) => (
                      <Select value={field.value ? String(field.value) : ""} onValueChange={(value) => field.onChange(Number(value))}>
                      <SelectTrigger data-testid={`select-line-material-${index}`} className="h-9 rounded-md text-xs"><SelectValue placeholder={supplierCode ? "Choose material" : "Select supplier first"} /></SelectTrigger>
                      <SelectContent>{filteredMaterials.filter((stone) => stone.id === Number(field.value) || !selectedMaterialIds.has(stone.id)).map((stone) => <SelectItem key={stone.id} value={String(stone.id)}>{stone.birthstoneCode} · {stone.stoneSpeciesName} / {stone.stoneFinishName}</SelectItem>)}</SelectContent>
                      </Select>
                    )} />
                  </div>
                  {([
                    ["bundleCount", "Bundles", 1, 500, 1],
                    ["slabsPerBundle", "Slabs / bundle", 1, 500, 1],
                    ["sqFtPerSlab", "Sq ft / slab", 0.01, 500, 0.1],
                  ] as const).map(([name, label, min, max, step]) => <div key={name}>
                    <Label className="mb-1.5 block text-[10px] font-mono uppercase tracking-wide text-muted-foreground">{label}</Label>
                    <Input data-testid={`input-line-${name}-${index}`} type="number" min={min} max={max} step={step} className="h-9 rounded-md font-mono text-xs" {...form.register(`lines.${index}.${name}`, { valueAsNumber: true })} />
                  </div>)}
                  <div className="col-span-1 sm:text-right"><div className="text-[10px] font-mono uppercase text-muted-foreground">Estimate</div><div data-testid={`text-line-estimate-${index}`} className="mt-1 font-mono text-xs font-semibold">{money(estimate)}</div></div>
                  <button type="button" data-testid={`button-remove-line-${index}`} aria-label="Remove material line" disabled={fields.length === 1} onClick={() => remove(index)} className="col-span-1 grid h-8 w-8 place-items-center self-end rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-30"><Trash2 className="h-4 w-4" /></button>
                </div>;
              })}
            </div>
          </section>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#cbd9d1] bg-[#eff4f0] px-4 py-3">
            <div>
              <div className="text-[10px] font-mono font-semibold uppercase tracking-wide text-[#607a70]">Estimated material total</div>
              <div data-testid="text-estimated-total" className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#183b35]">{money(estimatedTotal)}</div>
            </div>
            <div className="text-right text-xs text-[#567066]">{watchedLines?.length ?? 0} material {(watchedLines?.length ?? 0) === 1 ? "line" : "lines"} · supplier catalog rates</div>
          </div>
          <div className="rounded-md border border-dashed border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">Saving creates or updates a draft in <span className="font-mono font-semibold text-foreground">Den 0.0.0 · stage -2</span>. Approval is a separate internal action and never creates inventory. Received shipments still require verified supplier invoice review. {operatorCode ? <span className="font-mono">Operator: {operatorCode}</span> : <span className="font-semibold text-destructive">Select an active operator before saving.</span>}</div>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" className="rounded-md" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" data-testid="button-save-plan" className="rounded-md" disabled={pending || !operatorCode}>{pending ? <><RefreshCw className="mr-2 h-4 w-4 animate-spin" />Saving plan</> : <>{plan ? "Save changes" : "Save draft"}<ArrowRight className="ml-2 h-4 w-4" /></>}</Button>
          </DialogFooter>
        </form>
      </Form>
    </DialogContent>
  </Dialog>;
}

function ProcurementPlanWorkflowCell({
  plan,
  code,
  approvePending,
  deletePending,
  rejectPending,
  onEdit,
  onApprove,
  onDelete,
  onReject,
}: {
  plan: ProcurementPlan;
  code: string;
  approvePending: boolean;
  deletePending: boolean;
  rejectPending: boolean;
  onEdit: (plan: ProcurementPlan) => void;
  onApprove: (id: number) => void;
  onDelete: (id: number) => void;
  onReject: (id: number) => void;
}) {
  const isDraft = plan.status === "draft";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span
        data-testid={`den-stage-plan-${plan.id}`}
        className={cn("rounded-sm px-2 py-1 font-mono text-[10px]", plan.movementStage === -2 ? "bg-[#f8f2e3] text-[#77643b]" : "bg-[#edf3ee] text-[#52675a]")}
      >
        {plan.denCode} · {plan.movementStage}
      </span>
      {isDraft ? (
        <div className="ml-auto flex flex-wrap gap-1.5 lg:ml-0">
          <Button data-testid={`button-edit-plan-${plan.id}`} size="sm" variant="outline" className="h-8 rounded-md px-2.5" onClick={() => onEdit(plan)}><Pencil className="mr-1.5 h-3.5 w-3.5" />Edit</Button>
          <Button data-testid={`button-approve-plan-${plan.id}`} size="sm" className="h-8 rounded-md px-2.5" disabled={approvePending || !code} onClick={() => onApprove(plan.id)}><Check className="mr-1.5 h-3.5 w-3.5" />Approve</Button>
          <Button data-testid={`button-delete-plan-${plan.id}`} size="sm" variant="outline" className="h-8 rounded-md px-2 text-destructive border-destructive/30 hover:bg-destructive/10 hover:text-destructive" disabled={deletePending} aria-label="Delete supplier quote" onClick={() => onDelete(plan.id)}><Trash2 className="h-3.5 w-3.5" /></Button>
        </div>
      ) : (
        <div className="ml-auto flex flex-wrap items-center gap-2 lg:ml-0">
          <span className="inline-flex items-center gap-1 text-[10px] text-[#52675a]"><Check className="h-3.5 w-3.5" />Awaiting Export</span>
          <Button data-testid={`button-reject-plan-${plan.id}`} size="sm" variant="outline" className="h-8 rounded-md px-2.5 text-amber-800 border-amber-300 bg-amber-50/70 hover:bg-amber-100 hover:text-amber-900" disabled={rejectPending || !code} onClick={() => onReject(plan.id)}><RotateCcw className="mr-1.5 h-3.5 w-3.5" />Reject</Button>
        </div>
      )}
    </div>
  );
}

function ProcurementPlanRow({
  plan,
  code,
  approvePending,
  deletePending,
  rejectPending,
  onEdit,
  onApprove,
  onDelete,
  onReject,
}: {
  plan: ProcurementPlan;
  code: string;
  approvePending: boolean;
  deletePending: boolean;
  rejectPending: boolean;
  onEdit: (plan: ProcurementPlan) => void;
  onApprove: (id: number) => void;
  onDelete: (id: number) => void;
  onReject: (id: number) => void;
}) {
  const isDraft = plan.status === "draft";
  return (
    <article
      data-testid={`card-procurement-plan-${plan.id}`}
      className="grid gap-3 p-4 transition-colors hover:bg-muted/20 lg:grid-cols-[minmax(180px,1.4fr)_minmax(160px,1.2fr)_110px_120px_120px_150px] lg:items-center"
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span data-testid={`text-plan-code-${plan.id}`} className="font-mono text-[13px] font-semibold">{plan.planCode}</span>
          <span
            data-testid={`status-plan-${plan.id}`}
            className={cn(
              "inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[9px] font-mono uppercase tracking-wide",
              isDraft ? "border-[#d7cba8] bg-[#f8f2e3] text-[#77643b]" : "border-[#b8c9bf] bg-[#edf3ee] text-[#52675a]",
            )}
          >
            {isDraft ? <Clock3 className="h-3 w-3" /> : <Check className="h-3 w-3" />}
            {plan.status}
          </span>
        </div>
        <div className="mt-1 truncate text-sm font-medium">
          {plan.supplierName} <span className="font-mono text-[10px] text-muted-foreground">{plan.supplierCode}</span>
        </div>
        <div className="mt-1 flex flex-wrap gap-x-3 text-[10px] text-muted-foreground lg:hidden">
          <span>{plan.lines.length} material lines</span>
          <span>{plan.plannedContainerNumber || "Container not assigned"}</span>
          <span>{dateLabel(plan.etaDate)}</span>
          <span>{money(plan.estimatedTotal)}</span>
        </div>
      </div>
      <div className="hidden min-w-0 lg:block">
        <div className="truncate text-xs font-medium">
          {plan.lines.slice(0, 2).map((line) => line.materialName).join(" · ") || "No material lines"}
        </div>
        {plan.lines.length > 2 && <div className="mt-1 text-[10px] text-muted-foreground">+{plan.lines.length - 2} more materials</div>}
        <div className="mt-1 font-mono text-[10px] text-muted-foreground">{plan.plannedContainerNumber || "Container not assigned"}</div>
      </div>
      <div className="flex items-center gap-1.5 text-xs lg:block">
        <Layers3 className="h-3.5 w-3.5 text-muted-foreground lg:hidden" />
        <span className="font-mono">{plan.totalBundleCount} / {plan.totalSlabCount}</span>
        <span className="text-[10px] text-muted-foreground lg:hidden">bundles / slabs</span>
      </div>
      <div className="hidden text-xs lg:block">{dateLabel(plan.etaDate)}</div>
      <div className="hidden font-mono text-xs font-semibold tnum lg:block">{money(plan.estimatedTotal)}</div>
      <ProcurementPlanWorkflowCell
        plan={plan}
        code={code}
        approvePending={approvePending}
        deletePending={deletePending}
        rejectPending={rejectPending}
        onEdit={onEdit}
        onApprove={onApprove}
        onDelete={onDelete}
        onReject={onReject}
      />
      {isDraft && plan.lastRejectionReason && (
        <div data-testid={`banner-rejection-reason-${plan.id}`} className="col-span-full flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-950">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
          <div className="min-w-0">
            <span className="font-semibold">Returned from Material Order: </span>
            <span>{plan.lastRejectionReason}</span>
            {plan.lastRejectedBy && <span className="ml-1.5 font-mono text-[10px] text-amber-800/80">({plan.lastRejectedBy})</span>}
          </div>
        </div>
      )}
      <details className="group col-span-full rounded border border-border/70">
        <summary data-testid={`button-expand-plan-${plan.id}`} className="flex cursor-pointer list-none items-center justify-between px-3 py-2 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><Rows3 className="h-3.5 w-3.5" />View material lines ({plan.lines.length})</span>
          <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" />
        </summary>
        <div className="divide-y divide-border border-t border-border/70">
          {plan.lines.map((line) => (
            <div key={line.id} data-testid={`line-plan-${plan.id}-${line.id}`} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] font-semibold text-foreground">{line.materialOrderId}</span>
                  <span className="truncate font-medium">{line.materialName}</span>
                </div>
                <div className="font-mono text-[10px] text-muted-foreground">{line.materialOrderCode} · {line.bundleCount} bdl × {line.slabsPerBundle} slabs</div>
              </div>
              <div className="shrink-0 text-right">
                <div className="font-mono">{line.slabCount} slabs</div>
                <div className="font-mono text-[10px] text-muted-foreground">{money(line.estimatedTotal)}</div>
              </div>
            </div>
          ))}
        </div>
        {plan.notes && <p className="border-t border-border/70 px-3 py-2 text-xs text-muted-foreground">{plan.notes}</p>}
        <div className="border-t border-border/70 p-3">
          <ShipmentDocumentPacket
            mode="plan"
            procurementPlanId={plan.id}
            supplierCode={plan.supplierCode}
            containerNumber={plan.plannedContainerNumber ?? null}
            highlightDenStage={plan.denCode}
            compact
          />
        </div>
      </details>
    </article>
  );
}

function ProcurementRegisterBody({
  queryError,
  errorText,
  loading,
  plansCount,
  visible,
  filter,
  code,
  approvePending,
  deletePending,
  rejectPending,
  onRetry,
  onStartNew,
  onEdit,
  onApprove,
  onDelete,
  onReject,
}: {
  queryError: boolean;
  errorText: string;
  loading: boolean;
  plansCount: number;
  visible: ProcurementPlan[];
  filter: "all" | "draft" | "approved";
  code: string;
  approvePending: boolean;
  deletePending: boolean;
  rejectPending: boolean;
  onRetry: () => void;
  onStartNew: () => void;
  onEdit: (plan: ProcurementPlan) => void;
  onApprove: (id: number) => void;
  onDelete: (id: number) => void;
  onReject: (id: number) => void;
}) {
  if (queryError) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-md border border-red-200 bg-red-50 p-4 sm:flex-row sm:items-center">
        <div className="flex-1">
          <div className="text-sm font-semibold text-red-900">Procurement data did not load</div>
          <div className="mt-1 text-xs text-red-800">{errorText}</div>
        </div>
        <Button data-testid="button-retry-procurement" variant="outline" size="sm" className="rounded-md" onClick={onRetry}>
          <RefreshCw className="mr-2 h-3.5 w-3.5" />Retry
        </Button>
      </div>
    );
  }
  if (loading) {
    return (
      <div className="space-y-2" data-testid="loading-procurement">
        {[0, 1, 2, 3].map((n) => (
          <div key={n} className="h-[86px] animate-pulse rounded-md border border-border bg-card/70">
            <div className="m-4 h-3 w-40 rounded bg-secondary" />
            <div className="mx-4 h-3 w-2/3 rounded bg-secondary/70" />
          </div>
        ))}
      </div>
    );
  }
  if (!plansCount) {
    return (
      <div className="rounded-md border border-dashed border-border bg-card px-6 py-14 text-center" data-testid="empty-procurement">
        <div className="mx-auto grid h-11 w-11 place-items-center rounded-full bg-secondary"><Container className="h-5 w-5 text-muted-foreground" /></div>
        <h3 className="mt-4 font-semibold">No container plans yet</h3>
        <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">Start with a supplier and add the material mix. The saved draft stays at Den 0.0.0 until your team approves it.</p>
        <Button data-testid="button-empty-create-plan" className="mt-5 rounded-md" onClick={onStartNew}><Plus className="mr-2 h-4 w-4" />Create first plan</Button>
      </div>
    );
  }
  if (!visible.length) {
    return (
      <div className="rounded-md border border-dashed border-border bg-card px-6 py-12 text-center text-sm text-muted-foreground" data-testid="empty-filtered-plans">
        No {filter} plans in this register.
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-md border border-border bg-card">
      <div className="hidden grid-cols-[minmax(180px,1.4fr)_minmax(160px,1.2fr)_110px_120px_120px_150px] gap-3 border-b border-border bg-secondary/45 px-4 py-2.5 text-[10px] font-mono uppercase tracking-wide text-muted-foreground lg:grid">
        <span>Plan / supplier</span><span>Material mix</span><span>Bundles / slabs</span><span>ETA</span><span>Estimate</span><span>Workflow</span>
      </div>
      <div className="divide-y divide-border">
        {visible.map((plan) => (
          <ProcurementPlanRow
            key={plan.id}
            plan={plan}
            code={code}
            approvePending={approvePending}
            deletePending={deletePending}
            rejectPending={rejectPending}
            onEdit={onEdit}
            onApprove={onApprove}
            onDelete={onDelete}
            onReject={onReject}
          />
        ))}
      </div>
    </div>
  );
}

function ProcurementActionDialogs({
  plans,
  code,
  approvingId,
  setApprovingId,
  approvePending,
  onApprove,
  rejectingId,
  setRejectingId,
  rejectReason,
  setRejectReason,
  rejectPending,
  onReject,
  deletingId,
  setDeletingId,
  deletePending,
  onDelete,
}: {
  plans: ProcurementPlan[];
  code: string;
  approvingId: number | null;
  setApprovingId: (id: number | null) => void;
  approvePending: boolean;
  onApprove: (plan: ProcurementPlan) => void;
  rejectingId: number | null;
  setRejectingId: (id: number | null) => void;
  rejectReason: string;
  setRejectReason: (v: string) => void;
  rejectPending: boolean;
  onReject: (plan: ProcurementPlan) => void;
  deletingId: number | null;
  setDeletingId: (id: number | null) => void;
  deletePending: boolean;
  onDelete: (plan: ProcurementPlan) => void;
}) {
  return (
    <>
      <Dialog open={approvingId !== null} onOpenChange={(open) => { if (!open && !approvePending) setApprovingId(null); }}>
        <DialogContent className="rounded-lg sm:max-w-md">
          <DialogHeader><div className="mb-1 grid h-9 w-9 place-items-center rounded-md bg-[#edf3ee] text-[#52675a]"><Check className="h-4 w-4" /></div><DialogTitle>Approve material plan?</DialogTitle></DialogHeader>
          <p className="text-sm leading-relaxed text-muted-foreground">This records an internal approval and advances the plan to <span className="font-mono text-foreground">Den 0.0.1 / stage -1</span>, Approved Material Orders; Awaiting Export. No supplier communication or inventory is created.</p>
          <DialogFooter>
            <Button type="button" variant="outline" className="rounded-md" disabled={approvePending} onClick={() => setApprovingId(null)}>Keep as draft</Button>
            <Button data-testid="button-confirm-approve" className="rounded-md" disabled={approvePending || !code || approvingId === null} onClick={() => { const plan = plans.find((entry) => entry.id === approvingId); if (plan) onApprove(plan); }}>{approvePending ? "Approving…" : "Confirm approval"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={rejectingId !== null} onOpenChange={(open) => { if (!open && !rejectPending) { setRejectingId(null); setRejectReason(""); } }}>
        <DialogContent className="rounded-lg sm:max-w-md">
          <DialogHeader>
            <div className="mb-1 grid h-9 w-9 place-items-center rounded-md bg-amber-100 text-amber-800"><RotateCcw className="h-4 w-4" /></div>
            <DialogTitle>Reject material order?</DialogTitle>
          </DialogHeader>
          <p className="text-sm leading-relaxed text-muted-foreground">This logs a rollback Movement Memo with your reason and returns the order from <span className="font-mono text-foreground">Den 0.0.1 / stage -1</span> back to <span className="font-mono text-foreground">Den 0.0.0 / stage -2</span> as a draft supplier quote so it can be revised or deleted.</p>
          <div className="space-y-1.5">
            <Label htmlFor="reject-reason" className="text-xs font-medium">Rejection reason *</Label>
            <Textarea
              id="reject-reason"
              data-testid="input-reject-reason"
              rows={3}
              maxLength={1000}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Explain why this material order is being rejected (e.g. pricing revision, quantity change, material substitution)..."
              className="rounded-md resize-y"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" className="rounded-md" disabled={rejectPending} onClick={() => { setRejectingId(null); setRejectReason(""); }}>Cancel</Button>
            <Button
              data-testid="button-confirm-reject"
              variant="destructive"
              className="rounded-md"
              disabled={rejectPending || !code || rejectingId === null || !rejectReason.trim()}
              onClick={() => { const plan = plans.find((entry) => entry.id === rejectingId); if (plan) onReject(plan); }}
            >
              {rejectPending ? "Rejecting…" : "Reject & return to quote"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deletingId !== null} onOpenChange={(open) => { if (!open && !deletePending) setDeletingId(null); }}>
        <DialogContent className="rounded-lg sm:max-w-md">
          <DialogHeader>
            <div className="mb-1 grid h-9 w-9 place-items-center rounded-md bg-destructive/10 text-destructive"><Trash2 className="h-4 w-4" /></div>
            <DialogTitle>Delete supplier quote?</DialogTitle>
          </DialogHeader>
          <p className="text-sm leading-relaxed text-muted-foreground">This unsaves and removes the draft supplier quote from <span className="font-mono text-foreground">Den 0.0.0</span> and the active procurement register while preserving the Movement Memo audit trail.</p>
          <DialogFooter>
            <Button type="button" variant="outline" className="rounded-md" disabled={deletePending} onClick={() => setDeletingId(null)}>Keep quote</Button>
            <Button
              data-testid="button-confirm-delete"
              variant="destructive"
              className="rounded-md"
              disabled={deletePending || deletingId === null}
              onClick={() => { const plan = plans.find((entry) => entry.id === deletingId); if (plan) onDelete(plan); }}
            >
              {deletePending ? "Deleting…" : "Delete supplier quote"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ProcurementSaveStatusBadge({ isFetching, isFetched }: { isFetching: boolean; isFetched: boolean }) {
  const label = isFetching ? "Refreshing procurement register…" : isFetched ? "Register current" : "Loading register";
  return (
    <div data-testid="text-procurement-save-state" aria-live="polite" className="flex items-center gap-2 text-[10px] text-muted-foreground">
      <span className={cn("h-1.5 w-1.5 rounded-full", isFetching ? "animate-pulse bg-amber-500" : "bg-[#718777]")} />
      {label}
    </div>
  );
}

export default function Procurement() {
  const { code } = useOperator();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const plansQuery = useListProcurementPlans();
  const suppliersQuery = useListSuppliers();
  const materialsQuery = useListBirthstones();
  const createPlan = useCreateProcurementPlan();
  const updatePlan = useUpdateProcurementPlan();
  const approvePlan = useApproveProcurementPlan();
  const rejectPlan = useRejectProcurementPlan();
  const deletePlan = useDeleteProcurementPlan({
    request: code ? { headers: { "x-operator-code": code } } : undefined,
  });
  const [filter, setFilter] = useState<"all" | "draft" | "approved">("all");
  const [editing, setEditing] = useState<ProcurementPlan | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [approvingId, setApprovingId] = useState<number | null>(null);
  const [rejectingId, setRejectingId] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const plans = plansQuery.data ?? [];
  const suppliers = suppliersQuery.data ?? [];
  const birthstones = materialsQuery.data ?? [];
  const visible = plans.filter((plan) => filter === "all" || plan.status === filter);
  const drafts = plans.filter((plan) => plan.status === "draft").length;
  const approved = plans.filter((plan) => plan.status === "approved").length;
  const busy = createPlan.isPending || updatePlan.isPending;
  const invalidatePlans = () => {
    void queryClient.invalidateQueries({ queryKey: getListProcurementPlansQueryKey() });
    void queryClient.invalidateQueries({ queryKey: getGetDenMapQueryKey() });
  };
  const showError = (error: unknown) => toast({ title: "Could not save plan", description: errMsg(error), variant: "destructive" });

  const startNew = () => { setEditing(null); setEditorOpen(true); };
  const startEdit = (plan: ProcurementPlan) => { setEditing(plan); setEditorOpen(true); };
  const submitPlan = (values: PlanFormValues) => {
    const body = {
      supplierCode: values.supplierCode,
      plannedContainerNumber: values.plannedContainerNumber.trim() || null,
      etaDate: values.etaDate || null,
      notes: values.notes.trim() || null,
      performedBy: code,
      lines: values.lines.map((line) => ({ birthstoneId: Number(line.birthstoneId), bundleCount: Number(line.bundleCount), slabsPerBundle: Number(line.slabsPerBundle), sqFtPerSlab: Number(line.sqFtPerSlab) })),
    };
    const onSuccess = (result: ProcurementPlan) => {
      void invalidatePlans();
      setEditorOpen(false);
      toast({ title: editing ? "Draft changes saved" : "Draft plan saved", description: `${result.planCode} · ${result.totalBundleCount} bundles / ${result.totalSlabCount} slabs` });
    };
    if (editing) updatePlan.mutate({ id: editing.id, data: body as ProcurementPlanUpdate }, { onSuccess, onError: showError });
    else createPlan.mutate({ data: body as ProcurementPlanInput }, { onSuccess, onError: showError });
  };
  const approve = (plan: ProcurementPlan) => approvePlan.mutate({ id: plan.id, data: { performedBy: code } }, {
    onSuccess: (result) => { void invalidatePlans(); setApprovingId(null); toast({ title: "Material plan approved", description: `${result.planCode} is now in Den 0.0.1 · stage -1.` }); },
    onError: (error) => { setApprovingId(null); toast({ title: "Approval failed", description: errMsg(error), variant: "destructive" }); },
  });
  const reject = (plan: ProcurementPlan) => {
    const trimmed = rejectReason.trim();
    if (!trimmed) return;
    rejectPlan.mutate({ id: plan.id, data: { performedBy: code, reason: trimmed } }, {
      onSuccess: (result) => {
        void invalidatePlans();
        setRejectingId(null);
        setRejectReason("");
        toast({ title: "Material order rejected", description: `${result.planCode} returned to Den 0.0.0 as a supplier quote.` });
      },
      onError: (error) => {
        toast({ title: "Rejection failed", description: errMsg(error), variant: "destructive" });
      },
    });
  };
  const removeDraft = (plan: ProcurementPlan) => deletePlan.mutate({ id: plan.id }, {
    onSuccess: (result) => {
      void invalidatePlans();
      setDeletingId(null);
      toast({ title: "Supplier quote deleted", description: `${result.planCode} removed from active procurement.` });
    },
    onError: (error) => {
      setDeletingId(null);
      toast({ title: "Delete failed", description: errMsg(error), variant: "destructive" });
    },
  });
  const loading = plansQuery.isLoading || suppliersQuery.isLoading || materialsQuery.isLoading;
  const queryError = plansQuery.isError || suppliersQuery.isError || materialsQuery.isError;
  const retryAll = () => { void plansQuery.refetch(); void suppliersQuery.refetch(); void materialsQuery.refetch(); };

  return <div className="space-y-6">
    <PageHeader kicker="Supplier material lines · traceable container planning" title="Procurement">
      <Button data-testid="button-create-plan" onClick={startNew} className="rounded-md"><FilePlus2 className="mr-2 h-4 w-4" />New plan</Button>
    </PageHeader>

    <div className="relative overflow-hidden rounded-lg border border-[#d8d2c5] bg-[#f1eee5] p-4 sm:p-5">
      <div className="absolute -right-10 -top-14 h-48 w-48 rounded-full border-[28px] border-[#d6d0c2]/55" />
      <div className="relative flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
        <div className="max-w-lg">
          <div className="mb-2 flex items-center gap-2 text-[10px] font-mono font-semibold uppercase tracking-[.16em] text-[#6f6a5d]"><Ship className="h-3.5 w-3.5" /> Material order lifecycle</div>
          <p className="text-sm leading-relaxed text-[#545044]">Build a material plan from a supplier catalog, then approve it internally before verified supplier invoice review. No supplier order is sent and no inventory is created here.</p>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:min-w-[500px]">
          <div data-testid="stage-open-ordered" className="rounded-md border border-[#c9c3b6] bg-[#faf9f5] p-3">
            <div className="flex items-center justify-between"><span className="font-mono text-[11px] font-semibold">Den 0.0.0</span><span className="font-mono text-[10px] text-muted-foreground">STAGE -2</span></div>
            <div className="mt-1 text-sm font-semibold">Open; Ordered</div><div className="mt-1 text-[11px] text-muted-foreground">{drafts} draft {drafts === 1 ? "plan" : "plans"} awaiting approval</div>
          </div>
          <div data-testid="stage-approved-awaiting-export" className="rounded-md border border-[#b8c9bf] bg-[#edf3ee] p-3">
            <div className="flex items-center justify-between"><span className="font-mono text-[11px] font-semibold">Den 0.0.1</span><span className="font-mono text-[10px] text-muted-foreground">STAGE -1</span></div>
            <div className="mt-1 text-sm font-semibold">Approved Material Orders</div><div className="mt-1 text-[11px] text-[#66766b]">{approved} approved · Awaiting Export</div>
          </div>
        </div>
      </div>
    </div>

    <section className="space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div><div className="text-[10px] font-mono uppercase tracking-[.15em] text-muted-foreground">Planning register</div><h2 className="mt-1 text-lg font-semibold tracking-tight">Container plans <span className="ml-1 font-mono text-sm font-normal text-muted-foreground">{plans.length}</span></h2></div>
        <div className="flex w-full rounded-md border border-border bg-card p-1 sm:w-auto" role="tablist" aria-label="Filter plans">
          {(["all", "draft", "approved"] as const).map((status) => <button type="button" role="tab" aria-selected={filter === status} data-testid={`filter-plans-${status}`} key={status} onClick={() => setFilter(status)} className={cn("flex-1 rounded px-3 py-1.5 text-xs capitalize transition-colors sm:flex-none", filter === status ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>{status === "all" ? "All plans" : status === "draft" ? `Drafts · ${drafts}` : `Approved · ${approved}`}</button>)}
        </div>
      </div>

      <ProcurementRegisterBody
        queryError={queryError}
        errorText={errMsg(plansQuery.error ?? suppliersQuery.error ?? materialsQuery.error)}
        loading={loading}
        plansCount={plans.length}
        visible={visible}
        filter={filter}
        code={code}
        approvePending={approvePlan.isPending}
        deletePending={deletePlan.isPending}
        rejectPending={rejectPlan.isPending}
        onRetry={retryAll}
        onStartNew={startNew}
        onEdit={startEdit}
        onApprove={setApprovingId}
        onDelete={setDeletingId}
        onReject={(id) => { setRejectReason(""); setRejectingId(id); }}
      />
    </section>

    <ProcurementSaveStatusBadge isFetching={plansQuery.isFetching} isFetched={plansQuery.isFetched} />

    <ProcurementActionDialogs
      plans={plans}
      code={code}
      approvingId={approvingId}
      setApprovingId={setApprovingId}
      approvePending={approvePlan.isPending}
      onApprove={approve}
      rejectingId={rejectingId}
      setRejectingId={setRejectingId}
      rejectReason={rejectReason}
      setRejectReason={setRejectReason}
      rejectPending={rejectPlan.isPending}
      onReject={reject}
      deletingId={deletingId}
      setDeletingId={setDeletingId}
      deletePending={deletePlan.isPending}
      onDelete={removeDraft}
    />

    <PlanEditor open={editorOpen} onOpenChange={setEditorOpen} plan={editing} suppliers={suppliers} birthstones={birthstones} onSave={submitPlan} pending={busy} operatorCode={code} />
  </div>;
}
