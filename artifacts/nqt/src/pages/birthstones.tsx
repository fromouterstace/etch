import { useState, useMemo } from "react";
import { Link } from "wouter";
import { Plus, Search, Building2, Globe, Mail, Phone, User, FileUp, ArrowUpRight, Trash2 } from "lucide-react";
import {
  useListSuppliers,
  useCreateSupplier,
  useDeleteSupplier,
  useListBirthstones,
  useCreateBirthstone,
  type Birthstone,
  type BirthstoneInput,
  type Supplier,
  type SupplierInput,
} from "@workspace/api-client-react";
import { PageHeader, Empty, ErrorState, TableSkeleton, Birth, th, td, rowCls } from "@/components/bits";
import { SupplierInvoiceIngestDialog } from "@/components/supplier-invoice-ingest-dialog";
import { SupplierPackingListIngestDialog } from "@/components/supplier-packing-list-ingest-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useInvalidateAll } from "@/lib/invalidate";
import { usd, errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";

const blankBirthstone: BirthstoneInput = {
  supplierId: "",
  supplierName: "",
  stoneClassId: "",
  stoneClassName: "",
  stoneSpeciesId: "",
  stoneSpeciesName: "",
  stoneFinishId: "",
  stoneFinishName: "",
  defaultPricePerSqFt: 0,
};

const blankSupplier: SupplierInput = {
  supplierCode: "",
  name: "",
  country: "",
  contactName: "",
  contactEmail: "",
  contactPhone: "",
  notes: "",
};

const supplierSlug = (name: string) =>
  name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

function SupplierDirectoryCard({
  supplier: s,
  onAddBirthstone,
  onDelete,
}: {
  supplier: Supplier;
  onAddBirthstone: (code: string, name: string) => void;
  onDelete: (supplier: Supplier) => void;
}) {
  const href = `/suppliers/${supplierSlug(s.name)}`;
  return (
    <div
      data-testid={"card-supplier-" + s.supplierCode}
      className="group relative bg-card border border-card-border rounded-xl p-4 transition-all hover:shadow-md hover:border-foreground/40"
    >
      <Link href={href} className="block focus:outline-none" data-testid={"link-supplier-" + s.supplierCode}>
        <div className="flex items-start justify-between gap-2 mb-2 pr-32">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-foreground text-background font-mono text-xs font-semibold shrink-0">
                {s.supplierCode}
              </span>
              <h3 className="font-semibold text-sm text-foreground truncate group-hover:text-blue-600 transition-colors">
                {s.name}
              </h3>
            </div>
            {s.country && (
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground mt-1.5">
                <Globe className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{s.country}</span>
              </div>
            )}
          </div>
        </div>

        <div className="space-y-1 text-xs text-muted-foreground mt-3 pt-3 border-t border-border/60">
          {s.contactName && (
            <div className="flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{s.contactName}</span>
            </div>
          )}
          {s.contactEmail && (
            <div className="flex items-center gap-1.5">
              <Mail className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{s.contactEmail}</span>
            </div>
          )}
          {s.contactPhone && (
            <div className="flex items-center gap-1.5">
              <Phone className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{s.contactPhone}</span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between mt-3 pt-3 border-t border-border/60 text-xs">
          <span className="text-muted-foreground">
            <strong className="font-mono text-foreground">{s.birthstoneCount}</strong>{" "}
            {s.birthstoneCount === 1 ? "Birthstone" : "Birthstones"} ·{" "}
            <strong className="font-mono text-foreground">{s.slabCount}</strong>{" "}
            {s.slabCount === 1 ? "Slab" : "Slabs"}
          </span>
          <span className="inline-flex items-center gap-1 font-medium text-blue-600 group-hover:translate-x-0.5 transition-transform">
            Performance
            <ArrowUpRight className="w-3.5 h-3.5" />
          </span>
        </div>
      </Link>

      <div className="flex items-center gap-1 absolute top-3.5 right-3.5 z-10">
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs"
          onClick={() => onAddBirthstone(s.supplierCode, s.name)}
        >
          <Plus className="w-3 h-3" />
          Birthstone
        </Button>
        <Button
          size="sm"
          variant="ghost"
          data-testid={"button-delete-supplier-" + s.supplierCode}
          aria-label={`Delete ${s.name}`}
          className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
          onClick={() => onDelete(s)}
        >
          <Trash2 className="w-3.5 h-3.5" />
        </Button>
      </div>
    </div>
  );
}

function BirthstoneCatalogSection({
  search,
  setSearch,
  cls,
  setCls,
  classes,
  isError,
  error,
  refetch,
  isLoading,
  filteredBirthstones,
  onRegisterOpen,
}: {
  search: string;
  setSearch: (v: string) => void;
  cls: string;
  setCls: (v: string) => void;
  classes: string[];
  isError: boolean;
  error: unknown;
  refetch: () => void;
  isLoading: boolean;
  filteredBirthstones: Birthstone[];
  onRegisterOpen: () => void;
}) {
  return (
    <section>
      <div className="flex flex-col md:flex-row gap-3 mb-4">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            data-testid="input-search-birthstones"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search code, species, supplier"
            className="pl-9 rounded-lg bg-card"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {["", ...classes].map((c) => (
            <button
              key={c || "all"}
              data-testid={"filter-class-" + (c || "all")}
              onClick={() => setCls(c)}
              className={cn(
                "px-3 py-1.5 text-xs rounded-lg border transition-colors",
                cls === c
                  ? "bg-foreground text-background border-foreground"
                  : "border-border bg-card hover:border-foreground/50",
              )}
            >
              {c || "All classes"}
            </button>
          ))}
        </div>
      </div>

      {isError ? (
        <ErrorState onRetry={refetch} msg={errMsg(error)} />
      ) : isLoading ? (
        <TableSkeleton />
      ) : !filteredBirthstones.length ? (
        <Empty
          title="No Birthstones match"
          hint="Every slab descends from a Birthstone: Supplier + Class + Species + Finish."
        >
          <Button onClick={onRegisterOpen} className="rounded-lg">
            Register Birthstone
          </Button>
        </Empty>
      ) : (
        <div className="bg-card border border-card-border rounded-xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Code</th>
                <th className={th}>Supplier</th>
                <th className={th}>Class</th>
                <th className={th}>Species</th>
                <th className={th}>Finish</th>
                <th className={th + " text-right"}>$/sf</th>
                <th className={th + " text-right"}>Slabs</th>
              </tr>
            </thead>
            <tbody>
              {filteredBirthstones.map((b) => (
                <tr key={b.id} className={rowCls} data-testid={"row-birthstone-" + b.id}>
                  <td className={td}><Birth code={b.birthstoneCode} /></td>
                  <td className={td}>
                    <Link
                      href={`/suppliers/${supplierSlug(b.supplierName)}`}
                      className="hover:text-blue-600 hover:underline underline-offset-2"
                    >
                      <span className="font-mono text-[10px] text-muted-foreground mr-1.5">{b.supplierId}</span>
                      {b.supplierName}
                    </Link>
                  </td>
                  <td className={td}>
                    <span className="font-mono text-[10px] text-muted-foreground mr-1.5">{b.stoneClassId}</span>
                    {b.stoneClassName}
                  </td>
                  <td className={td + " font-medium"}>
                    <span className="font-mono text-[10px] text-muted-foreground mr-1.5 font-normal">{b.stoneSpeciesId}</span>
                    {b.stoneSpeciesName}
                  </td>
                  <td className={td}>
                    <span className="font-mono text-[10px] text-muted-foreground mr-1.5">{b.stoneFinishId}</span>
                    {b.stoneFinishName}
                  </td>
                  <td className={td + " text-right font-mono"}>{usd(b.defaultPricePerSqFt)}</td>
                  <td className={td + " text-right font-mono"}>{b.slabCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function SupplierDirectorySection({
  suppliers,
  selectedSupplier,
  onClearSelectedSupplier,
  suppliersError,
  suppliersErrObj,
  refetchSuppliers,
  suppliersLoading,
  onOpenAddSupplier,
  onAddBirthstone,
  onDeleteSupplier,
}: {
  suppliers: Supplier[];
  selectedSupplier: string;
  onClearSelectedSupplier: () => void;
  suppliersError: boolean;
  suppliersErrObj: unknown;
  refetchSuppliers: () => void;
  suppliersLoading: boolean;
  onOpenAddSupplier: () => void;
  onAddBirthstone: (code: string, name: string) => void;
  onDeleteSupplier: (s: Supplier) => void;
}) {
  return (
    <section>
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Building2 className="w-4 h-4 text-muted-foreground" />
          <h2 className="text-sm font-semibold text-foreground">
            Active Suppliers ({suppliers.length})
          </h2>
          {selectedSupplier && (
            <button type="button" onClick={onClearSelectedSupplier} className="text-xs text-primary hover:underline ml-2">
              Clear filter ({selectedSupplier})
            </button>
          )}
        </div>
      </div>

      {suppliersError ? (
        <ErrorState onRetry={refetchSuppliers} msg={errMsg(suppliersErrObj)} />
      ) : suppliersLoading ? (
        <TableSkeleton />
      ) : suppliers.length === 0 ? (
        <Empty
          title="No suppliers registered yet"
          hint="Add your first stone supplier to begin assigning Birthstone material codes."
        >
          <Button onClick={onOpenAddSupplier} className="rounded-lg">
            <Plus className="w-4 h-4" />
            Add New Supplier
          </Button>
        </Empty>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {suppliers.map((s) => (
            <SupplierDirectoryCard
              key={s.id}
              supplier={s}
              onAddBirthstone={onAddBirthstone}
              onDelete={onDeleteSupplier}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function AddSupplierDialog({
  open,
  onOpenChange,
  supplierForm,
  setSupplierField,
  isPending,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  supplierForm: SupplierInput;
  setSupplierField: (k: keyof SupplierInput, v: string) => void;
  isPending: boolean;
  onSubmit: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-xl max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-xl font-bold">Add New Supplier</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-[130px_1fr] gap-3">
            <div>
              <Label className="text-xs font-medium text-muted-foreground">Supplier Code *</Label>
              <Input
                data-testid="input-supplier-code"
                maxLength={6}
                placeholder="e.g. TGM"
                value={supplierForm.supplierCode}
                onChange={(e) => setSupplierField("supplierCode", e.target.value)}
                className="font-mono rounded-lg mt-1"
              />
            </div>
            <div>
              <Label className="text-xs font-medium text-muted-foreground">Supplier Name *</Label>
              <Input
                data-testid="input-supplier-name"
                placeholder="e.g. Brasigran Stone Exports"
                value={supplierForm.name}
                onChange={(e) => setSupplierField("name", e.target.value)}
                className="rounded-lg mt-1"
              />
            </div>
          </div>
          <div>
            <Label className="text-xs font-medium text-muted-foreground">Country / Origin</Label>
            <Input
              data-testid="input-supplier-country"
              placeholder="e.g. Brazil (Espirito Santo)"
              value={supplierForm.country ?? ""}
              onChange={(e) => setSupplierField("country", e.target.value)}
              className="rounded-lg mt-1"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs font-medium text-muted-foreground">Contact Name</Label>
              <Input
                data-testid="input-supplier-contact"
                placeholder="Primary sales contact"
                value={supplierForm.contactName ?? ""}
                onChange={(e) => setSupplierField("contactName", e.target.value)}
                className="rounded-lg mt-1"
              />
            </div>
            <div>
              <Label className="text-xs font-medium text-muted-foreground">Contact Phone</Label>
              <Input
                data-testid="input-supplier-phone"
                placeholder="+55 27 ..."
                value={supplierForm.contactPhone ?? ""}
                onChange={(e) => setSupplierField("contactPhone", e.target.value)}
                className="rounded-lg mt-1"
              />
            </div>
          </div>
          <div>
            <Label className="text-xs font-medium text-muted-foreground">Contact Email</Label>
            <Input
              data-testid="input-supplier-email"
              type="email"
              placeholder="exports@supplier.com"
              value={supplierForm.contactEmail ?? ""}
              onChange={(e) => setSupplierField("contactEmail", e.target.value)}
              className="rounded-lg mt-1"
            />
          </div>
          <div>
            <Label className="text-xs font-medium text-muted-foreground">Notes</Label>
            <Textarea
              data-testid="input-supplier-notes"
              placeholder="Shipping terms, lead times, or packing list conventions..."
              value={supplierForm.notes ?? ""}
              onChange={(e) => setSupplierField("notes", e.target.value)}
              className="rounded-lg mt-1"
              rows={2}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" className="rounded-lg" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button data-testid="button-submit-supplier" className="rounded-lg" disabled={isPending} onClick={onSubmit}>
            {isPending ? "Saving..." : "Add Supplier"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function isValidSupplierInput(form: SupplierInput): boolean {
  return Boolean(form.supplierCode.trim() && form.name.trim());
}

function formatSupplierField(k: keyof SupplierInput, v: string): string {
  return k === "supplierCode" ? v.toUpperCase().replace(/[^A-Z0-9]/g, "") : v;
}

function formatBirthstoneField(k: keyof BirthstoneInput, v: string): string | number {
  if (k === "defaultPricePerSqFt") return Number(v);
  if (k.endsWith("Id")) return v.toUpperCase();
  return v;
}

function DeleteSupplierDialog({
  deletingSupplier,
  isPending,
  onClose,
  onConfirm,
}: {
  deletingSupplier: Supplier | null;
  isPending: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={deletingSupplier !== null} onOpenChange={(isOpen) => { if (!isOpen && !isPending) onClose(); }}>
      <DialogContent className="rounded-xl max-w-md">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold">Delete {deletingSupplier?.name}?</DialogTitle>
        </DialogHeader>
        {deletingSupplier && (
          <div className="space-y-2 text-sm text-muted-foreground">
            {deletingSupplier.slabCount > 0 ? (
              <p className="text-destructive">
                <span className="font-mono font-semibold">{deletingSupplier.supplierCode}</span>{" "}
                still has {deletingSupplier.slabCount} active{" "}
                {deletingSupplier.slabCount === 1 ? "slab" : "slabs"} in inventory and cannot be deleted.
              </p>
            ) : (
              <p>
                This will remove{" "}
                <span className="font-mono font-semibold text-foreground">{deletingSupplier.supplierCode}</span>{" "}
                and its {deletingSupplier.birthstoneCount} unused Birthstone catalog{" "}
                {deletingSupplier.birthstoneCount === 1 ? "entry" : "entries"} from your organization.
              </p>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" className="rounded-lg" disabled={isPending} onClick={onClose}>Cancel</Button>
          <Button
            data-testid="button-confirm-delete-supplier"
            variant="destructive"
            className="rounded-lg"
            disabled={isPending || !deletingSupplier || deletingSupplier.slabCount > 0}
            onClick={onConfirm}
          >
            {isPending ? "Deleting..." : "Delete Supplier"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function Birthstones() {
  const [search, setSearch] = useState("");
  const [cls, setCls] = useState<string>("");
  const [selectedSupplier, setSelectedSupplier] = useState<string>("");

  const params = { search: search || undefined, stoneClass: cls || undefined };
  const {
    data: suppliers = [],
    isLoading: suppliersLoading,
    isError: suppliersError,
    error: suppliersErrObj,
    refetch: refetchSuppliers,
  } = useListSuppliers();
  const { data, isLoading, isError, error, refetch } = useListBirthstones(params);
  const { data: all = [] } = useListBirthstones();

  const classes = useMemo(() => Array.from(new Set(all.map((b) => b.stoneClassName))), [all]);
  const filteredBirthstones = useMemo(
    () =>
      (data ?? []).filter(
        (b) => !selectedSupplier || b.supplierId.toUpperCase() === selectedSupplier.toUpperCase(),
      ),
    [data, selectedSupplier],
  );

  // Add New Supplier dialog state
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [supplierForm, setSupplierForm] = useState<SupplierInput>(blankSupplier);
  const createSupplier = useCreateSupplier();
  const [deletingSupplier, setDeletingSupplier] = useState<Supplier | null>(null);
  const deleteSupplier = useDeleteSupplier();

  // Claude Invoice Ingest dialog state
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [packingListOpen, setPackingListOpen] = useState(false);

  // Register Birthstone dialog state
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<BirthstoneInput>(blankBirthstone);
  const create = useCreateBirthstone();

  const inv = useInvalidateAll();
  const { toast } = useToast();

  const setSupplierField = (k: keyof SupplierInput, v: string) =>
    setSupplierForm((f) => ({
      ...f,
      [k]: formatSupplierField(k, v),
    }));

  const submitSupplier = () => {
    if (!isValidSupplierInput(supplierForm)) {
      toast({
        title: "Missing required fields",
        description: "Supplier code (2–6 chars) and supplier name are required.",
        variant: "destructive",
      });
      return;
    }
    createSupplier.mutate(
      { data: supplierForm },
      {
        onSuccess: (s) => {
          inv();
          setSupplierOpen(false);
          setSupplierForm(blankSupplier);
          toast({ title: "Supplier added", description: `${s.supplierCode} — ${s.name}` });
        },
        onError: (e) =>
          toast({ title: "Could not add supplier", description: errMsg(e), variant: "destructive" }),
      },
    );
  };

  const confirmDeleteSupplier = () => {
    if (!deletingSupplier) return;
    const target = deletingSupplier;
    deleteSupplier.mutate(
      { id: target.id },
      {
        onSuccess: () => {
          inv();
          if (selectedSupplier.toUpperCase() === target.supplierCode.toUpperCase()) {
            setSelectedSupplier("");
          }
          setDeletingSupplier(null);
          toast({
            title: "Supplier deleted",
            description: `${target.supplierCode} — ${target.name} removed.`,
          });
        },
        onError: (e) => {
          setDeletingSupplier(null);
          toast({
            title: "Could not delete supplier",
            description: errMsg(e),
            variant: "destructive",
          });
        },
      },
    );
  };

  const set = (k: keyof BirthstoneInput, v: string) =>
    setForm((f) => ({
      ...f,
      [k]: formatBirthstoneField(k, v),
    }));

  const openBirthstoneForSupplier = (code: string, name: string) => {
    setForm({ ...blankBirthstone, supplierId: code, supplierName: name });
    setOpen(true);
  };

  const submit = () =>
    create.mutate(
      { data: form },
      {
        onSuccess: (b) => {
          inv();
          setOpen(false);
          setForm(blankBirthstone);
          toast({ title: "Birthstone registered", description: b.birthstoneCode });
        },
        onError: (e) =>
          toast({ title: "Registration failed", description: errMsg(e), variant: "destructive" }),
      },
    );

  const pairs: [keyof BirthstoneInput, keyof BirthstoneInput, string][] = [
    ["supplierId", "supplierName", "Supplier"],
    ["stoneClassId", "stoneClassName", "Class"],
    ["stoneSpeciesId", "stoneSpeciesName", "Species"],
    ["stoneFinishId", "stoneFinishName", "Finish"],
  ];

  return (
    <div className="space-y-6">
      <PageHeader kicker="Stone suppliers & Birthstone material taxonomy" title="Suppliers">
        <Button
          data-testid="button-add-supplier-invoice"
          onClick={() => setInvoiceOpen(true)}
          className="rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
        >
          <FileUp className="w-4 h-4" />
          Add Supplier Invoice
        </Button>
        <Button
          data-testid="button-add-supplier-packing-list"
          onClick={() => setPackingListOpen(true)}
          variant="outline"
          className="rounded-lg bg-card"
        >
          <FileUp className="w-4 h-4" />
          Add Supplier Packing List
        </Button>
        <Button
          data-testid="button-add-supplier"
          onClick={() => setSupplierOpen(true)}
          className="rounded-lg"
        >
          <Plus className="w-4 h-4" />
          Add New Supplier
        </Button>
        <Button
          data-testid="button-new-birthstone"
          variant="outline"
          onClick={() => {
            setForm(blankBirthstone);
            setOpen(true);
          }}
          className="rounded-lg bg-card"
        >
          <Plus className="w-4 h-4" />
          Register Birthstone
        </Button>
      </PageHeader>

      <SupplierDirectorySection
        suppliers={suppliers}
        selectedSupplier={selectedSupplier}
        onClearSelectedSupplier={() => setSelectedSupplier("")}
        suppliersError={suppliersError}
        suppliersErrObj={suppliersErrObj}
        refetchSuppliers={() => void refetchSuppliers()}
        suppliersLoading={suppliersLoading}
        onOpenAddSupplier={() => setSupplierOpen(true)}
        onAddBirthstone={openBirthstoneForSupplier}
        onDeleteSupplier={setDeletingSupplier}
      />

      <BirthstoneCatalogSection
        search={search}
        setSearch={setSearch}
        cls={cls}
        setCls={setCls}
        classes={classes}
        isError={isError}
        error={error}
        refetch={() => void refetch()}
        isLoading={isLoading}
        filteredBirthstones={filteredBirthstones}
        onRegisterOpen={() => setOpen(true)}
      />

      <AddSupplierDialog
        open={supplierOpen}
        onOpenChange={setSupplierOpen}
        supplierForm={supplierForm}
        setSupplierField={setSupplierField}
        isPending={createSupplier.isPending}
        onSubmit={submitSupplier}
      />

      {/* Register Birthstone Dialog */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="rounded-xl max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-xl font-bold">Register Birthstone</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            {suppliers.length > 0 && (
              <div>
                <Label className="text-xs font-medium text-muted-foreground">
                  Quick-fill existing supplier
                </Label>
                <div className="flex flex-wrap gap-1.5 mt-1">
                  {suppliers.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() =>
                        setForm((f) => ({
                          ...f,
                          supplierId: s.supplierCode,
                          supplierName: s.name,
                        }))
                      }
                      className={cn(
                        "px-2.5 py-1 text-xs rounded-md border font-mono transition-colors",
                        form.supplierId === s.supplierCode
                          ? "bg-foreground text-background border-foreground"
                          : "bg-secondary border-border hover:border-foreground/50",
                      )}
                    >
                      {s.supplierCode}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {pairs.map(([id, name, l]) => (
              <div key={id} className="grid grid-cols-[110px_1fr] gap-2">
                <div>
                  <Label className="text-[10px] font-mono uppercase">{l} ID</Label>
                  <Input
                    data-testid={"input-" + id}
                    maxLength={6}
                    value={String(form[id])}
                    onChange={(e) => set(id, e.target.value)}
                    className="font-mono rounded-lg"
                  />
                </div>
                <div>
                  <Label className="text-[10px] font-mono uppercase">{l} name</Label>
                  <Input
                    data-testid={"input-" + name}
                    value={String(form[name])}
                    onChange={(e) => set(name, e.target.value)}
                    className="rounded-lg"
                  />
                </div>
              </div>
            ))}
            <div>
              <Label className="text-[10px] font-mono uppercase">Default price per sq ft</Label>
              <Input
                data-testid="input-price"
                type="number"
                min={0}
                step="0.01"
                value={form.defaultPricePerSqFt}
                onChange={(e) => set("defaultPricePerSqFt", e.target.value)}
                className="font-mono rounded-lg"
              />
            </div>
            <div className="font-mono text-xs bg-secondary p-2.5 rounded-lg">
              Preview:{" "}
              {[form.supplierId, form.stoneClassId, form.stoneSpeciesId, form.stoneFinishId]
                .filter(Boolean)
                .join("-") || "—"}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" className="rounded-lg" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              data-testid="button-submit-birthstone"
              className="rounded-lg"
              disabled={create.isPending}
              onClick={submit}
            >
              {create.isPending ? "Registering" : "Register"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DeleteSupplierDialog
        deletingSupplier={deletingSupplier}
        isPending={deleteSupplier.isPending}
        onClose={() => setDeletingSupplier(null)}
        onConfirm={confirmDeleteSupplier}
      />

      <SupplierInvoiceIngestDialog
        open={invoiceOpen}
        onOpenChange={setInvoiceOpen}
        existingSuppliers={suppliers}
      />
      <SupplierPackingListIngestDialog
        open={packingListOpen}
        onOpenChange={setPackingListOpen}
        existingSuppliers={suppliers}
      />
    </div>
  );
}
