import { useState, useMemo } from "react";
import { Plus, Search } from "lucide-react";
import { useListBirthstones, useCreateBirthstone, type BirthstoneInput } from "@workspace/api-client-react";
import { PageHeader, Empty, ErrorState, TableSkeleton, Birth, th, td, rowCls } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useInvalidateAll } from "@/lib/invalidate";
import { usd, errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";

const blank: BirthstoneInput = { supplierId: "", supplierName: "", stoneClassId: "", stoneClassName: "", stoneSpeciesId: "", stoneSpeciesName: "", stoneFinishId: "", stoneFinishName: "", defaultPricePerSqFt: 0 };

export default function Birthstones() {
  const [search, setSearch] = useState("");
  const [cls, setCls] = useState<string>("");
  const params = { search: search || undefined, stoneClass: cls || undefined };
  const { data, isLoading, isError, error, refetch } = useListBirthstones(params);
  const { data: all = [] } = useListBirthstones();
  const classes = useMemo(() => Array.from(new Set(all.map((b) => b.stoneClassName))), [all]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<BirthstoneInput>(blank);
  const create = useCreateBirthstone();
  const inv = useInvalidateAll();
  const { toast } = useToast();
  const set = (k: keyof BirthstoneInput, v: string) => setForm((f) => ({ ...f, [k]: k === "defaultPricePerSqFt" ? Number(v) : k.endsWith("Id") ? v.toUpperCase() : v }));
  const submit = () => create.mutate({ data: form }, {
    onSuccess: (b) => { inv(); setOpen(false); setForm(blank); toast({ title: "Birthstone registered", description: b.birthstoneCode }); },
    onError: (e) => toast({ title: "Registration failed", description: errMsg(e), variant: "destructive" }),
  });
  const pairs: [keyof BirthstoneInput, keyof BirthstoneInput, string][] = [["supplierId", "supplierName", "Supplier"], ["stoneClassId", "stoneClassName", "Class"], ["stoneSpeciesId", "stoneSpeciesName", "Species"], ["stoneFinishId", "stoneFinishName", "Finish"]];
  return (
    <div>
      <PageHeader kicker="Material taxonomy" title="Birthstone Catalog">
        <Button data-testid="button-new-birthstone" onClick={() => setOpen(true)} className="rounded-sm"><Plus className="w-4 h-4" />Register Birthstone</Button>
      </PageHeader>
      <div className="flex flex-col md:flex-row gap-3 mb-4">
        <div className="relative flex-1"><Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" /><Input data-testid="input-search-birthstones" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search code, species, supplier" className="pl-9 rounded-sm bg-card" /></div>
        <div className="flex flex-wrap gap-1.5">
          {["", ...classes].map((c) => <button key={c || "all"} data-testid={"filter-class-" + (c || "all")} onClick={() => setCls(c)} className={cn("px-3 py-1.5 text-xs rounded-sm border transition-colors", cls === c ? "bg-foreground text-background border-foreground" : "border-foreground/20 bg-card hover:border-foreground/50")}>{c || "All classes"}</button>)}
        </div>
      </div>
      {isError ? <ErrorState onRetry={() => refetch()} msg={errMsg(error)} /> : isLoading ? <TableSkeleton /> : !data?.length ? <Empty title="No Birthstones match" hint="Every slab descends from a Birthstone: Supplier + Class + Species + Finish."><Button onClick={() => setOpen(true)} className="rounded-sm">Register the first</Button></Empty> : (
        <div className="bg-card border border-card-border rounded-sm overflow-x-auto"><table className="w-full text-sm">
          <thead><tr><th className={th}>Code</th><th className={th}>Supplier</th><th className={th}>Class</th><th className={th}>Species</th><th className={th}>Finish</th><th className={th + " text-right"}>$/sf</th><th className={th + " text-right"}>Slabs</th></tr></thead>
          <tbody>{data.map((b) => (
            <tr key={b.id} className={rowCls} data-testid={"row-birthstone-" + b.id}>
              <td className={td}><Birth code={b.birthstoneCode} /></td>
              <td className={td}><span className="font-mono text-[10px] text-muted-foreground mr-1.5">{b.supplierId}</span>{b.supplierName}</td>
              <td className={td}><span className="font-mono text-[10px] text-muted-foreground mr-1.5">{b.stoneClassId}</span>{b.stoneClassName}</td>
              <td className={td + " font-medium"}><span className="font-mono text-[10px] text-muted-foreground mr-1.5 font-normal">{b.stoneSpeciesId}</span>{b.stoneSpeciesName}</td>
              <td className={td}><span className="font-mono text-[10px] text-muted-foreground mr-1.5">{b.stoneFinishId}</span>{b.stoneFinishName}</td>
              <td className={td + " text-right font-mono"}>{usd(b.defaultPricePerSqFt)}</td>
              <td className={td + " text-right font-mono"}>{b.slabCount}</td>
            </tr>))}</tbody>
        </table></div>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="rounded-sm max-w-lg">
          <DialogHeader><DialogTitle className="font-display text-2xl">Register Birthstone</DialogTitle></DialogHeader>
          <div className="space-y-3">
            {pairs.map(([id, name, l]) => (
              <div key={id} className="grid grid-cols-[110px_1fr] gap-2">
                <div><Label className="text-[10px] font-mono uppercase">{l} ID</Label><Input data-testid={"input-" + id} maxLength={6} value={String(form[id])} onChange={(e) => set(id, e.target.value)} className="font-mono rounded-sm" /></div>
                <div><Label className="text-[10px] font-mono uppercase">{l} name</Label><Input data-testid={"input-" + name} value={String(form[name])} onChange={(e) => set(name, e.target.value)} className="rounded-sm" /></div>
              </div>))}
            <div><Label className="text-[10px] font-mono uppercase">Default price per sq ft</Label><Input data-testid="input-price" type="number" min={0} step="0.01" value={form.defaultPricePerSqFt} onChange={(e) => set("defaultPricePerSqFt", e.target.value)} className="font-mono rounded-sm" /></div>
            <div className="font-mono text-xs bg-secondary p-2 rounded-sm">Preview: {[form.supplierId, form.stoneClassId, form.stoneSpeciesId, form.stoneFinishId].filter(Boolean).join("-") || "—"}</div>
          </div>
          <DialogFooter><Button variant="outline" className="rounded-sm" onClick={() => setOpen(false)}>Cancel</Button><Button data-testid="button-submit-birthstone" className="rounded-sm" disabled={create.isPending} onClick={submit}>{create.isPending ? "Registering" : "Register"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
