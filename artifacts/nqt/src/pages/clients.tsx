import { Fragment, useMemo, useState } from "react";
import { Link } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Users, Search, Plus, ChevronDown, Mail, Phone, Trash2, Loader2 } from "lucide-react";
import {
  useListQuotes,
  useListClients,
  useCreateClient,
  useArchiveClient,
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

const clientFormSchema = z.object({
  name: z.string().trim().min(1, "Enter a client name.").max(200, "Keep the name under 200 characters."),
  email: z.string().trim().email("Enter a valid email address.").or(z.literal("")),
  phone: z.string().trim().max(40, "Keep the phone number under 40 characters."),
});

type ClientFormValues = z.infer<typeof clientFormSchema>;
type ClientRow = {
  name: string;
  nameKey: string;
  email?: string | null;
  phone?: string | null;
  quotes: SalesQuote[];
  total: number;
  paid: number;
  last: string;
};

function clientNameKey(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export default function Clients() {
  const quotesQuery = useListQuotes();
  const directoryQuery = useListClients();
  const createClient = useCreateClient();
  const archiveClient = useArchiveClient();
  const invalidate = useInvalidateAll();
  const { toast } = useToast();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [clientToRemove, setClientToRemove] = useState<string | null>(null);
  const data = quotesQuery.data ?? [];
  const form = useForm<ClientFormValues>({
    resolver: zodResolver(clientFormSchema),
    defaultValues: { name: "", email: "", phone: "" },
  });

  const clients = useMemo(() => {
    const archivedKeys = new Set(directoryQuery.data?.archivedNameKeys ?? []);
    const map = new Map<string, ClientRow>();
    data.forEach((quote) => {
      const nameKey = clientNameKey(quote.clientName);
      if (archivedKeys.has(nameKey)) return;
      const client = map.get(nameKey) ?? {
        name: quote.clientName,
        nameKey,
        email: quote.clientEmail,
        phone: quote.clientPhone,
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
    });

    (directoryQuery.data?.clients ?? []).forEach((profile) => {
      const client = map.get(profile.nameKey);
      if (client) {
        client.email ||= profile.email;
        client.phone ||= profile.phone;
        return;
      }
      map.set(profile.nameKey, {
        name: profile.name,
        nameKey: profile.nameKey,
        email: profile.email,
        phone: profile.phone,
        quotes: [],
        total: 0,
        paid: 0,
        last: profile.createdAt,
      });
    });
    return Array.from(map.values()).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  }, [data, directoryQuery.data]);

  const list = clients.filter((client) =>
    !q ||
    `${client.name} ${client.email ?? ""} ${client.phone ?? ""}`
      .toLowerCase()
      .includes(q.toLowerCase()),
  );
  const isLoading = quotesQuery.isLoading || directoryQuery.isLoading;
  const isError = quotesQuery.isError || directoryQuery.isError;
  const error = quotesQuery.error ?? directoryQuery.error;

  const handleAddClient = (values: ClientFormValues) => {
    createClient.mutate(
      {
        data: {
          name: values.name.trim(),
          email: values.email.trim() || undefined,
          phone: values.phone.trim() || undefined,
        },
      },
      {
        onSuccess: () => {
          invalidate();
          form.reset();
          setAddOpen(false);
          toast({ title: "Client added" });
        },
        onError: (err) =>
          toast({ title: "Could not add client", description: errMsg(err), variant: "destructive" }),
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
      <PageHeader icon={Users} title="Clients" kicker="Clients, contact details, and quote history">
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
      <div className="relative mb-4">
        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <Input data-testid="input-search-clients" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search clients" className="pl-9 bg-card rounded-lg" />
      </div>
      {isError ? (
        <ErrorState onRetry={() => { void quotesQuery.refetch(); void directoryQuery.refetch(); }} msg={errMsg(error)} />
      ) : isLoading ? (
        <TableSkeleton />
      ) : !list.length ? (
        <Empty title="No clients yet" hint="Add a client here or create a quote in the Quote Builder.">
          <Button onClick={() => setAddOpen(true)} data-testid="button-add-first-client">
            <Plus className="w-4 h-4" /> Add Client
          </Button>
        </Empty>
      ) : (
        <div className="bg-card border border-border rounded-xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Client</th>
                <th className={th}>Contact</th>
                <th className={th + " text-right"}>Quotes</th>
                <th className={th + " text-right"}>Quoted</th>
                <th className={th + " text-right"}>Paid</th>
                <th className={th}>Last activity</th>
                <th className={th}></th>
              </tr>
            </thead>
            <tbody>
              {list.map((client) => (
                <Fragment key={client.nameKey}>
                  <tr
                    className={rowCls + " cursor-pointer"}
                    onClick={() => setOpen(open === client.nameKey ? null : client.nameKey)}
                    data-testid={"row-client-" + client.nameKey}
                  >
                    <td className={td}>
                      <div className="flex items-center gap-2.5">
                        <span className="w-8 h-8 rounded-full bg-sky-100 text-sky-700 grid place-items-center text-[11px] font-semibold">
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
                    <td className={td + " text-right tnum"}>{client.quotes.length}</td>
                    <td className={td + " text-right tnum"}>{usd(client.total)}</td>
                    <td className={td + " text-right tnum text-green-700"}>{usd(client.paid)}</td>
                    <td className={td + " text-xs"}>{day(client.last)}</td>
                    <td className={td}>
                      <div className="flex items-center justify-end gap-3">
                        <button
                          type="button"
                          aria-label={`Remove ${client.name}`}
                          title="Remove client"
                          className="text-muted-foreground hover:text-destructive"
                          data-testid={"button-remove-client-" + client.nameKey}
                          onClick={(event) => { event.stopPropagation(); setClientToRemove(client.name); }}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                        <ChevronDown className={cn("w-4 h-4 transition-transform", open === client.nameKey && "rotate-180")} />
                      </div>
                    </td>
                  </tr>
                  {open === client.nameKey && (
                    <tr key={client.nameKey + "-quotes"}>
                      <td colSpan={7} className="bg-secondary/50 px-4 py-3">
                        {client.quotes.length ? (
                          <div className="flex flex-wrap gap-2">
                            {client.quotes.map((quote) => (
                              <Link key={quote.id} href={"/quotes/" + quote.id} className="bg-card border border-border rounded-lg px-3 py-2 text-xs hover:border-foreground/30">
                                <div className="font-mono font-semibold">{quote.quoteCode}</div>
                                <div className="text-muted-foreground">{quote.stageLabel} · {usd(quote.totalAmount)}</div>
                              </Link>
                            ))}
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">No quotes have been created for this client yet.</p>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={addOpen} onOpenChange={(nextOpen) => { if (!createClient.isPending) { setAddOpen(nextOpen); if (!nextOpen) form.reset(); } }}>
        <DialogContent className="rounded-xl max-w-lg">
          <DialogHeader>
            <DialogTitle>Add Client</DialogTitle>
          </DialogHeader>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(handleAddClient)} className="space-y-4">
              <FormField
                control={form.control}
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
                control={form.control}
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
                control={form.control}
                name="phone"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Phone</FormLabel>
                    <FormControl><Input {...field} type="tel" placeholder="Phone number" data-testid="input-new-client-phone" /></FormControl>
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
