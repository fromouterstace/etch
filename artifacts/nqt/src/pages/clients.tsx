import { Fragment, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Users, Search, Plus, ChevronDown, Mail, Phone, Trash2, Pencil, Tag, Loader2, Check, Building2, MapPin } from "lucide-react";
import {
  useListQuotes,
  useListClients,
  useCreateClient,
  useUpdateClient,
  useArchiveClient,
  type ClientDirectoryResponse,
  type ClientTag,
  type SalesQuote,
} from "@workspace/api-client-react";
import { PageHeader, Tile, Empty, ErrorState, TableSkeleton, th, td, rowCls } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { usd, day, errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { useInvalidateAll } from "@/lib/invalidate";

const CLIENT_TAG_OPTIONS: Array<{ value: ClientTag; label: string; pillCls: string }> = [
  { value: "architect", label: "Architect", pillCls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  { value: "fabricator", label: "Fabricator", pillCls: "bg-amber-50 text-amber-800 border-amber-200" },
  { value: "home owner", label: "Home Owner", pillCls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  { value: "designer", label: "Designer", pillCls: "bg-pink-50 text-pink-700 border-pink-200" },
  { value: "contractor", label: "Contractor", pillCls: "bg-sky-50 text-sky-700 border-sky-200" },
  { value: "realtor", label: "Realtor", pillCls: "bg-violet-50 text-violet-700 border-violet-200" },
];

const TAG_META = new Map(CLIENT_TAG_OPTIONS.map((t) => [t.value, t]));

const clientTagEnum = z.enum([
  "architect",
  "fabricator",
  "home owner",
  "designer",
  "contractor",
  "realtor",
]);

const clientFormSchema = z.object({
  name: z.string().trim().min(1, "Enter a client name.").max(200, "Keep the name under 200 characters."),
  email: z.string().trim().email("Enter a valid email address.").or(z.literal("")),
  phone: z.string().trim().max(40, "Keep the phone number under 40 characters."),
  tags: z.array(clientTagEnum),
});

type ClientFormValues = z.infer<typeof clientFormSchema>;
type ClientRow = {
  id: number | null;
  name: string;
  nameKey: string;
  email?: string | null;
  phone?: string | null;
  tags: ClientTag[];
  quotes: SalesQuote[];
  total: number;
  paid: number;
  last: string;
};

type ShipToContact = {
  id: number;
  clientId: number | null;
  name: string;
  company: string;
  email: string;
  phone: string;
  address: string | null;
};

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

async function fetchShipToContacts(): Promise<ShipToContact[]> {
  const response = await fetch(apiUrl("/api/ship-to-contacts"), { credentials: "include" });
  if (!response.ok) throw new Error("Could not load Ship To contacts.");
  const payload = (await response.json()) as { shipToContacts: ShipToContact[] };
  return payload.shipToContacts;
}

function clientNameKey(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function TagPicker({
  value,
  onChange,
  testIdPrefix,
}: {
  value: ClientTag[];
  onChange: (next: ClientTag[]) => void;
  testIdPrefix: string;
}) {
  const toggle = (tag: ClientTag) => {
    if (value.includes(tag)) {
      onChange(value.filter((t) => t !== tag));
    } else {
      onChange([...value, tag]);
    }
  };

  return (
    <div className="flex flex-wrap gap-2">
      {CLIENT_TAG_OPTIONS.map((option) => {
        const selected = value.includes(option.value);
        return (
          <button
            key={option.value}
            type="button"
            data-testid={`${testIdPrefix}-${option.value.replace(/\s+/g, "-")}`}
            aria-pressed={selected}
            onClick={() => toggle(option.value)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
              selected
                ? option.pillCls + " ring-1 ring-current/30"
                : "bg-card text-muted-foreground border-border hover:bg-secondary hover:text-foreground",
            )}
          >
            {selected && <Check className="w-3 h-3" />}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function accumulateQuoteClients(
  quotes: SalesQuote[],
  archivedKeys: Set<string>,
): Map<string, ClientRow> {
  const map = new Map<string, ClientRow>();
  for (const quote of quotes) {
    const nameKey = clientNameKey(quote.clientName);
    if (archivedKeys.has(nameKey)) continue;
    const client = map.get(nameKey) ?? {
      id: null,
      name: quote.clientName,
      nameKey,
      email: quote.clientEmail,
      phone: quote.clientPhone,
      tags: [],
      quotes: [],
      total: 0,
      paid: 0,
      last: quote.createdAt,
    };
    client.quotes.push(quote);
    client.total += quote.totalAmount;
    if (quote.paidAt) client.paid += quote.totalAmount;
    if (quote.createdAt > client.last) client.last = quote.createdAt;
    client.email ||= quote.clientEmail;
    client.phone ||= quote.clientPhone;
    map.set(nameKey, client);
  }
  return map;
}

function buildMergedClientRows(
  quotes: SalesQuote[],
  directoryData: ClientDirectoryResponse | undefined,
): ClientRow[] {
  const archivedKeys = new Set(directoryData?.archivedNameKeys ?? []);
  const map = accumulateQuoteClients(quotes, archivedKeys);
  for (const profile of directoryData?.clients ?? []) {
    const existing = map.get(profile.nameKey);
    if (existing) {
      existing.id = profile.id;
      existing.name = profile.name;
      existing.email = profile.email;
      existing.phone = profile.phone;
      existing.tags = profile.tags ?? [];
      continue;
    }
    map.set(profile.nameKey, {
      id: profile.id,
      name: profile.name,
      nameKey: profile.nameKey,
      email: profile.email,
      phone: profile.phone,
      tags: profile.tags ?? [],
      quotes: [],
      total: 0,
      paid: 0,
      last: profile.createdAt,
    });
  }
  return Array.from(map.values()).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

function ShipToContactsSection({
  clientId,
  clientNameKeyValue,
  contacts,
  isLoading,
  isError,
  onRetry,
}: {
  clientId: number | null;
  clientNameKeyValue: string;
  contacts: ShipToContact[];
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}) {
  const linkedContacts = clientId === null ? [] : contacts.filter((contact) => contact.clientId === clientId);
  return (
    <section aria-label="Ship To contacts">
      <div className="mb-2 flex items-center gap-2 text-xs font-semibold">
        <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
        Ship To Contacts
        {!isLoading && !isError && (
          <span className="font-mono text-muted-foreground">({linkedContacts.length})</span>
        )}
      </div>
      {isLoading ? (
        <p className="text-xs text-muted-foreground">Loading Ship To contacts…</p>
      ) : isError ? (
        <div className="flex items-center gap-2 text-xs text-destructive">
          <span>Ship To contacts could not be loaded.</span>
          <button
            type="button"
            data-testid={`button-retry-ship-to-${clientId ?? clientNameKeyValue}`}
            className="underline underline-offset-2"
            onClick={onRetry}
          >
            Retry
          </button>
        </div>
      ) : linkedContacts.length ? (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {linkedContacts.map((contact) => (
            <article
              key={contact.id}
              data-testid={`card-ship-to-contact-${contact.id}`}
              className="rounded-lg border border-border bg-card p-3 text-xs"
            >
              <div className="font-semibold">{contact.name}</div>
              <div className="mt-0.5 flex items-center gap-1 text-muted-foreground">
                <Building2 className="h-3 w-3 shrink-0" />{contact.company}
              </div>
              <div className="mt-2 flex items-center gap-1 text-muted-foreground">
                <Mail className="h-3 w-3 shrink-0" />{contact.email}
              </div>
              <div className="mt-1 flex items-center gap-1 text-muted-foreground">
                <Phone className="h-3 w-3 shrink-0" />{contact.phone}
              </div>
              {contact.address && (
                <div className="mt-1 flex items-start gap-1 text-muted-foreground">
                  <MapPin className="mt-0.5 h-3 w-3 shrink-0" />
                  <span>{contact.address}</span>
                </div>
              )}
            </article>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {clientId === null
            ? "Save this client to the directory before linking Ship To contacts."
            : "No Ship To contacts are linked to this client yet."}
        </p>
      )}
    </section>
  );
}

function QuoteHistorySection({ quotes }: { quotes: SalesQuote[] }) {
  return (
    <section aria-label="Quote history">
      <div className="mb-2 text-xs font-semibold">Quote History</div>
      {quotes.length ? (
        <div className="flex flex-wrap gap-2">
          {quotes.map((quote) => (
            <Link key={quote.id} href={"/quotes/" + quote.id} className="bg-card border border-border rounded-lg px-3 py-2 text-xs hover:border-foreground/30">
              <div className="font-mono font-semibold">{quote.quoteCode}</div>
              <div className="text-muted-foreground">{quote.stageLabel} · {usd(quote.totalAmount)}</div>
            </Link>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">No quotes have been created for this client yet.</p>
      )}
    </section>
  );
}

function ClientDirectoryRow({
  client,
  shipToContacts,
  shipToLoading,
  shipToError,
  onRetryShipTo,
  isOpen,
  onToggle,
  onEdit,
  onRemove,
}: {
  client: ClientRow;
  shipToContacts: ShipToContact[];
  shipToLoading: boolean;
  shipToError: boolean;
  onRetryShipTo: () => void;
  isOpen: boolean;
  onToggle: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  return (
    <Fragment>
      <tr
        className={rowCls + " cursor-pointer"}
        onClick={onToggle}
        data-testid={"row-client-" + client.nameKey}
      >
        <td className={td}>
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-full bg-sky-100 text-sky-700 grid place-items-center text-[11px] font-semibold shrink-0">
              {client.name.split(" ").map((word) => word[0]).join("").slice(0, 2)}
            </span>
            <span className="font-medium" data-testid={"text-client-name-" + client.nameKey}>{client.name}</span>
          </div>
        </td>
        <td className={td + " text-xs text-muted-foreground"}>
          {client.email && <div className="flex items-center gap-1"><Mail className="w-3 h-3" />{client.email}</div>}
          {client.phone && <div className="flex items-center gap-1"><Phone className="w-3 h-3" />{client.phone}</div>}
          {!client.email && !client.phone && "—"}
        </td>
        <td className={td} data-testid={"tags-client-" + client.nameKey}>
          {client.tags.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {client.tags.map((tag) => {
                const meta = TAG_META.get(tag);
                return (
                  <span
                    key={tag}
                    className={cn(
                      "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium",
                      meta?.pillCls ?? "bg-secondary text-foreground border-border",
                    )}
                  >
                    {meta?.label ?? tag}
                  </span>
                );
              })}
            </div>
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          )}
        </td>
        <td className={td + " text-right tnum"}>{client.quotes.length}</td>
        <td className={td + " text-right tnum"}>{usd(client.total)}</td>
        <td className={td + " text-right tnum text-green-700"}>{usd(client.paid)}</td>
        <td className={td + " text-xs"}>{day(client.last)}</td>
        <td className={td}>
          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              aria-label={`Edit ${client.name}`}
              title="Edit client"
              className="text-muted-foreground hover:text-foreground"
              data-testid={"button-edit-client-" + client.nameKey}
              onClick={(event) => { event.stopPropagation(); onEdit(); }}
            >
              <Pencil className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label={`Remove ${client.name}`}
              title="Remove client"
              className="text-muted-foreground hover:text-destructive"
              data-testid={"button-remove-client-" + client.nameKey}
              onClick={(event) => { event.stopPropagation(); onRemove(); }}
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <ChevronDown className={cn("w-4 h-4 transition-transform", isOpen && "rotate-180")} />
          </div>
        </td>
      </tr>
      {isOpen && (
        <tr>
          <td colSpan={8} className="bg-secondary/50 px-4 py-3">
            <div className="space-y-4">
              <ShipToContactsSection
                clientId={client.id}
                clientNameKeyValue={client.nameKey}
                contacts={shipToContacts}
                isLoading={shipToLoading}
                isError={shipToError}
                onRetry={onRetryShipTo}
              />
              <QuoteHistorySection quotes={client.quotes} />
            </div>
          </td>
        </tr>
      )}
    </Fragment>
  );
}

function ClientsDirectoryTable({
  isError,
  error,
  isLoading,
  clientsCount,
  list,
  shipToContacts,
  shipToLoading,
  shipToError,
  onRetryShipTo,
  openKey,
  onRetry,
  onClearFilters,
  onAddOpen,
  onToggleRow,
  onEdit,
  onRemove,
}: {
  isError: boolean;
  error: unknown;
  isLoading: boolean;
  clientsCount: number;
  list: ClientRow[];
  shipToContacts: ShipToContact[];
  shipToLoading: boolean;
  shipToError: boolean;
  onRetryShipTo: () => void;
  openKey: string | null;
  onRetry: () => void;
  onClearFilters: () => void;
  onAddOpen: () => void;
  onToggleRow: (key: string) => void;
  onEdit: (client: ClientRow) => void;
  onRemove: (name: string) => void;
}) {
  if (isError) return <ErrorState onRetry={onRetry} msg={errMsg(error)} />;
  if (isLoading) return <TableSkeleton />;
  if (!list.length) {
    return (
      <Empty
        title={clientsCount ? "No clients match that filter" : "No clients yet"}
        hint={clientsCount ? "Try clearing the search or tag filter." : "Add a client here or create a quote in the Quote Builder."}
      >
        {clientsCount ? (
          <Button variant="outline" onClick={onClearFilters}>Clear filters</Button>
        ) : (
          <Button onClick={onAddOpen} data-testid="button-add-first-client">
            <Plus className="w-4 h-4" /> Add Client
          </Button>
        )}
      </Empty>
    );
  }
  return (
    <div className="bg-card border border-border rounded-xl overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className={th}>Client</th>
            <th className={th}>Contact</th>
            <th className={th}>Tags</th>
            <th className={th + " text-right"}>Quotes</th>
            <th className={th + " text-right"}>Quoted</th>
            <th className={th + " text-right"}>Paid</th>
            <th className={th}>Last activity</th>
            <th className={th}></th>
          </tr>
        </thead>
        <tbody>
          {list.map((client) => (
            <ClientDirectoryRow
              key={client.nameKey}
              client={client}
              shipToContacts={shipToContacts}
              shipToLoading={shipToLoading}
              shipToError={shipToError}
              onRetryShipTo={onRetryShipTo}
              isOpen={openKey === client.nameKey}
              onToggle={() => onToggleRow(client.nameKey)}
              onEdit={() => onEdit(client)}
              onRemove={() => onRemove(client.name)}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Clients() {
  const quotesQuery = useListQuotes();
  const directoryQuery = useListClients();
  const createClient = useCreateClient();
  const updateClient = useUpdateClient();
  const archiveClient = useArchiveClient();
  const invalidate = useInvalidateAll();
  const { toast } = useToast();
  const [q, setQ] = useState("");
  const [tagFilter, setTagFilter] = useState<ClientTag | "all">("all");
  const [open, setOpen] = useState<string | null>(null);
  const shipToQuery = useQuery({
    queryKey: ["clients-directory-ship-to-contacts"],
    queryFn: fetchShipToContacts,
    enabled: Boolean(open),
  });
  const [addOpen, setAddOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<ClientRow | null>(null);
  const [clientToRemove, setClientToRemove] = useState<string | null>(null);
  const data = quotesQuery.data ?? [];

  const addForm = useForm<ClientFormValues>({
    resolver: zodResolver(clientFormSchema),
    defaultValues: { name: "", email: "", phone: "", tags: [] },
  });

  const editForm = useForm<ClientFormValues>({
    resolver: zodResolver(clientFormSchema),
    defaultValues: { name: "", email: "", phone: "", tags: [] },
  });

  const clients = useMemo(
    () => buildMergedClientRows(data, directoryQuery.data),
    [data, directoryQuery.data],
  );

  const list = clients.filter((client) => {
    if (tagFilter !== "all" && !client.tags.includes(tagFilter)) return false;
    if (!q) return true;
    const haystack = `${client.name} ${client.email ?? ""} ${client.phone ?? ""} ${client.tags.join(" ")}`.toLowerCase();
    return haystack.includes(q.toLowerCase());
  });

  const isLoading = quotesQuery.isLoading || directoryQuery.isLoading;
  const isError = quotesQuery.isError || directoryQuery.isError;
  const error = quotesQuery.error ?? directoryQuery.error;
  const isSavingEdit = updateClient.isPending || createClient.isPending;

  const openEditDialog = (client: ClientRow) => {
    setEditingClient(client);
    editForm.reset({
      name: client.name,
      email: client.email ?? "",
      phone: client.phone ?? "",
      tags: [...client.tags],
    });
  };

  const handleAddClient = (values: ClientFormValues) => {
    createClient.mutate(
      {
        data: {
          name: values.name.trim(),
          email: values.email.trim() || null,
          phone: values.phone.trim() || null,
          tags: values.tags,
        },
      },
      {
        onSuccess: () => {
          invalidate();
          addForm.reset({ name: "", email: "", phone: "", tags: [] });
          setAddOpen(false);
          toast({ title: "Client added" });
        },
        onError: (err) =>
          toast({ title: "Could not add client", description: errMsg(err), variant: "destructive" }),
      },
    );
  };

  const handleEditClient = (values: ClientFormValues) => {
    if (!editingClient) return;
    const payload = {
      name: values.name.trim(),
      email: values.email.trim() || null,
      phone: values.phone.trim() || null,
      tags: values.tags,
    };

    if (editingClient.id !== null) {
      updateClient.mutate(
        { id: editingClient.id, data: payload },
        {
          onSuccess: () => {
            invalidate();
            setEditingClient(null);
            toast({ title: "Client updated" });
          },
          onError: (err) =>
            toast({ title: "Could not update client", description: errMsg(err), variant: "destructive" }),
        },
      );
      return;
    }

    createClient.mutate(
      {
        data: {
          ...payload,
          previousName: editingClient.name,
        },
      },
      {
        onSuccess: () => {
          invalidate();
          setEditingClient(null);
          toast({ title: "Client updated" });
        },
        onError: (err) =>
          toast({ title: "Could not update client", description: errMsg(err), variant: "destructive" }),
      },
    );
  };

  const handleRemoveClient = () => {
    if (!clientToRemove) return;
    archiveClient.mutate(
      { data: { name: clientToRemove } },
      {
        onSuccess: () => {
          invalidate();
          setOpen(null);
          setClientToRemove(null);
          toast({ title: "Client removed from the directory" });
        },
        onError: (err) =>
          toast({ title: "Could not remove client", description: errMsg(err), variant: "destructive" }),
      },
    );
  };

  return (
    <div>
      <PageHeader icon={Users} title="Clients" kicker="Clients, contact details, tags, and quote history">
        <div className="flex flex-wrap items-center gap-2">
          <Button data-testid="button-add-client" variant="outline" onClick={() => setAddOpen(true)}>
            <Plus className="w-4 h-4" /> Add Client
          </Button>
          <Link href="/quotes" data-testid="link-new-quote" className="inline-flex items-center gap-1.5 bg-primary text-primary-foreground text-sm font-medium px-3.5 py-2 rounded-lg hover:opacity-90">
            <Plus className="w-4 h-4" /> New Quote
          </Link>
        </div>
      </PageHeader>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
        <Tile tone="sky" label="Clients" value={clients.length} />
        <Tile tone="lavender" label="Quotes" value={data.length} />
        <Tile tone="green" label="Lifetime quoted" value={usd(clients.reduce((sum, client) => sum + client.total, 0))} />
        <Tile tone="teal" label="Collected" value={usd(clients.reduce((sum, client) => sum + client.paid, 0))} />
      </div>
      <div className="space-y-3 mb-4">
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input data-testid="input-search-clients" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search clients by name, email, phone, or tag" className="pl-9 bg-card rounded-lg" />
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter clients by tag">
          <button
            type="button"
            data-testid="filter-client-tag-all"
            onClick={() => setTagFilter("all")}
            className={cn(
              "inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
              tagFilter === "all"
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-card text-muted-foreground border-border hover:bg-secondary hover:text-foreground",
            )}
          >
            <Tag className="w-3 h-3" /> All tags
          </button>
          {CLIENT_TAG_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              data-testid={`filter-client-tag-${option.value.replace(/\s+/g, "-")}`}
              onClick={() => setTagFilter(tagFilter === option.value ? "all" : option.value)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                tagFilter === option.value
                  ? option.pillCls + " ring-1 ring-current/30"
                  : "bg-card text-muted-foreground border-border hover:bg-secondary hover:text-foreground",
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <ClientsDirectoryTable
        isError={isError}
        error={error}
        isLoading={isLoading}
        clientsCount={clients.length}
        list={list}
        shipToContacts={shipToQuery.data ?? []}
        shipToLoading={shipToQuery.isLoading}
        shipToError={shipToQuery.isError}
        onRetryShipTo={() => { void shipToQuery.refetch(); }}
        openKey={open}
        onRetry={() => { void quotesQuery.refetch(); void directoryQuery.refetch(); }}
        onClearFilters={() => { setQ(""); setTagFilter("all"); }}
        onAddOpen={() => setAddOpen(true)}
        onToggleRow={(key) => setOpen(open === key ? null : key)}
        onEdit={openEditDialog}
        onRemove={setClientToRemove}
      />

      <Dialog open={addOpen} onOpenChange={(nextOpen) => { if (!createClient.isPending) { setAddOpen(nextOpen); if (!nextOpen) addForm.reset({ name: "", email: "", phone: "", tags: [] }); } }}>
        <DialogContent className="rounded-xl max-w-lg">
          <DialogHeader>
            <DialogTitle>Add Client</DialogTitle>
          </DialogHeader>
          <Form {...addForm}>
            <form onSubmit={addForm.handleSubmit(handleAddClient)} className="space-y-4">
              <FormField
                control={addForm.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Client name</FormLabel>
                    <FormControl><Input {...field} autoFocus placeholder="Business or person" data-testid="input-new-client-name" /></FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={addForm.control}
                name="email"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Email</FormLabel>
                    <FormControl><Input {...field} type="email" placeholder="name@example.com" data-testid="input-new-client-email" /></FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={addForm.control}
                name="phone"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Phone</FormLabel>
                    <FormControl><Input {...field} type="tel" placeholder="Phone number" data-testid="input-new-client-phone" /></FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={addForm.control}
                name="tags"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Tags</FormLabel>
                    <FormControl>
                      <TagPicker value={field.value} onChange={field.onChange} testIdPrefix="toggle-new-client-tag" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button>
                <Button type="submit" disabled={createClient.isPending} data-testid="button-save-client">
                  {createClient.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
                  {createClient.isPending ? "Saving..." : "Add Client"}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      <Dialog open={editingClient !== null} onOpenChange={(nextOpen) => { if (!isSavingEdit && !nextOpen) setEditingClient(null); }}>
        <DialogContent className="rounded-xl max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit Client</DialogTitle>
          </DialogHeader>
          <Form {...editForm}>
            <form onSubmit={editForm.handleSubmit(handleEditClient)} className="space-y-4">
              <FormField
                control={editForm.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Client name</FormLabel>
                    <FormControl><Input {...field} autoFocus placeholder="Business or person" data-testid="input-edit-client-name" /></FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={editForm.control}
                name="email"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Email</FormLabel>
                    <FormControl><Input {...field} type="email" placeholder="name@example.com" data-testid="input-edit-client-email" /></FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={editForm.control}
                name="phone"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Phone</FormLabel>
                    <FormControl><Input {...field} type="tel" placeholder="Phone number" data-testid="input-edit-client-phone" /></FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={editForm.control}
                name="tags"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Tags</FormLabel>
                    <FormControl>
                      <TagPicker value={field.value} onChange={field.onChange} testIdPrefix="toggle-edit-client-tag" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <DialogFooter>
                <Button type="button" variant="outline" disabled={isSavingEdit} onClick={() => setEditingClient(null)}>Cancel</Button>
                <Button type="submit" disabled={isSavingEdit} data-testid="button-save-edit-client">
                  {isSavingEdit && <Loader2 className="w-4 h-4 animate-spin" />}
                  {isSavingEdit ? "Saving..." : "Save Changes"}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      <Dialog open={clientToRemove !== null} onOpenChange={(nextOpen) => { if (!archiveClient.isPending && !nextOpen) setClientToRemove(null); }}>
        <DialogContent className="rounded-xl max-w-md">
          <DialogHeader>
            <DialogTitle>Remove client?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {clientToRemove} will be hidden from the active Clients list. Existing quote and invoice history will be kept.
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={archiveClient.isPending} onClick={() => setClientToRemove(null)}>Cancel</Button>
            <Button type="button" variant="destructive" disabled={archiveClient.isPending} onClick={handleRemoveClient} data-testid="button-confirm-remove-client">
              {archiveClient.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
              {archiveClient.isPending ? "Removing..." : "Remove Client"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
