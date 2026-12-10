import { Fragment, useMemo, useState } from "react";
import { Link } from "wouter";
import { Users, Search, Plus, ChevronDown, Mail, Phone } from "lucide-react";
import { useListQuotes } from "@workspace/api-client-react";
import { PageHeader, Tile, Empty, ErrorState, TableSkeleton, th, td, rowCls } from "@/components/bits";
import { Input } from "@/components/ui/input";
import { usd, day, errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";

export default function Clients() {
  const { data = [], isLoading, isError, error, refetch } = useListQuotes();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const clients = useMemo(() => {
    const m = new Map<string, { name: string; email?: string | null; phone?: string | null; quotes: typeof data; total: number; paid: number; last: string }>();
    data.forEach((x) => { const c = m.get(x.clientName) ?? { name: x.clientName, email: x.clientEmail, phone: x.clientPhone, quotes: [], total: 0, paid: 0, last: x.createdAt };
      c.quotes.push(x); c.total += x.totalAmount; if (x.paidAt) c.paid += x.totalAmount; if (x.createdAt > c.last) c.last = x.createdAt; c.email ||= x.clientEmail; c.phone ||= x.clientPhone; m.set(x.clientName, c); });
    return Array.from(m.values()).sort((a, b) => b.total - a.total);
  }, [data]);
  const list = clients.filter((c) => !q || (c.name + " " + (c.email ?? "")).toLowerCase().includes(q.toLowerCase()));
  return (
    <div>
      <PageHeader icon={Users} title="Clients" kicker="Every client compiled from TCF sales quotes and invoices">
        <Link href="/quotes" data-testid="link-new-quote" className="inline-flex items-center gap-1.5 bg-primary text-primary-foreground text-sm font-medium px-3.5 py-2 rounded-lg hover:opacity-90"><Plus className="w-4 h-4" />New Quote</Link>
      </PageHeader>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
        <Tile tone="sky" label="Clients" value={clients.length} />
        <Tile tone="lavender" label="Quotes" value={data.length} />
        <Tile tone="green" label="Lifetime quoted" value={usd(clients.reduce((a, c) => a + c.total, 0))} />
        <Tile tone="teal" label="Collected" value={usd(clients.reduce((a, c) => a + c.paid, 0))} />
      </div>
      <div className="relative mb-4"><Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" /><Input data-testid="input-search-clients" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search clients" className="pl-9 bg-card rounded-lg" /></div>
      {isError ? <ErrorState onRetry={() => refetch()} msg={errMsg(error)} /> : isLoading ? <TableSkeleton /> : !list.length ? <Empty title="No clients yet" hint="Clients appear once a quote is drafted in the Quote Builder." /> : (
        <div className="bg-card border border-border rounded-xl overflow-x-auto"><table className="w-full text-sm">
          <thead><tr><th className={th}>Client</th><th className={th}>Contact</th><th className={th + " text-right"}>Quotes</th><th className={th + " text-right"}>Quoted</th><th className={th + " text-right"}>Paid</th><th className={th}>Last activity</th><th className={th}></th></tr></thead>
          <tbody>{list.map((c) => (<Fragment key={c.name}>
            <tr key={c.name} className={rowCls + " cursor-pointer"} onClick={() => setOpen(open === c.name ? null : c.name)} data-testid={"row-client-" + c.name}>
              <td className={td}><div className="flex items-center gap-2.5"><span className="w-8 h-8 rounded-full bg-sky-100 text-sky-700 grid place-items-center text-[11px] font-semibold">{c.name.split(" ").map((w) => w[0]).join("").slice(0, 2)}</span><span className="font-medium">{c.name}</span></div></td>
              <td className={td + " text-xs text-muted-foreground"}>{c.email && <div className="flex items-center gap-1"><Mail className="w-3 h-3" />{c.email}</div>}{c.phone && <div className="flex items-center gap-1"><Phone className="w-3 h-3" />{c.phone}</div>}{!c.email && !c.phone && "—"}</td>
              <td className={td + " text-right tnum"}>{c.quotes.length}</td>
              <td className={td + " text-right tnum"}>{usd(c.total)}</td>
              <td className={td + " text-right tnum text-green-700"}>{usd(c.paid)}</td>
              <td className={td + " text-xs"}>{day(c.last)}</td>
              <td className={td}><ChevronDown className={cn("w-4 h-4 transition-transform", open === c.name && "rotate-180")} /></td>
            </tr>
            {open === c.name && <tr key={c.name + "-x"}><td colSpan={7} className="bg-secondary/50 px-4 py-3"><div className="flex flex-wrap gap-2">{c.quotes.map((x) => <Link key={x.id} href={"/quotes/" + x.id} className="bg-card border border-border rounded-lg px-3 py-2 text-xs hover:border-foreground/30"><div className="font-mono font-semibold">{x.quoteCode}</div><div className="text-muted-foreground">{x.stageLabel} · {usd(x.totalAmount)}</div></Link>)}</div></td></tr>}
          </Fragment>))}</tbody>
        </table></div>
      )}
    </div>
  );
}
