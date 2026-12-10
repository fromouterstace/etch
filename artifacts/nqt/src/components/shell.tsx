import { type ReactNode, useState } from "react";
import { Link, useLocation } from "wouter";
import { LayoutGrid, Boxes, Map, Receipt, Gem, ShieldCheck, Menu, X, UserRound } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useOperator } from "@/lib/operator";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/", label: "Command", icon: LayoutGrid, code: "00" },
  { href: "/inventory", label: "Inventory", icon: Boxes, code: "01" },
  { href: "/dens", label: "Den Map", icon: Map, code: "02" },
  { href: "/quotes", label: "Quotes", icon: Receipt, code: "03" },
  { href: "/birthstones", label: "Birthstones", icon: Gem, code: "04" },
  { href: "/governance", label: "Governance", icon: ShieldCheck, code: "05" },
];

export function OperatorSelect({ compact }: { compact?: boolean }) {
  const { code, users, setCode, user } = useOperator();
  return (
    <div className={cn("space-y-1.5", compact && "space-y-0")}>
      {!compact && <div className="font-mono text-[9.5px] uppercase tracking-[0.25em] text-sidebar-foreground/50">Active operator</div>}
      <Select value={code} onValueChange={setCode}>
        <SelectTrigger data-testid="select-operator" className="h-auto py-2 rounded-sm bg-sidebar-accent border-sidebar-border text-sidebar-foreground font-mono text-xs">
          <div className="flex items-center gap-2 min-w-0"><UserRound className="w-3.5 h-3.5 text-sidebar-primary shrink-0" /><SelectValue placeholder="Loading users" /></div>
        </SelectTrigger>
        <SelectContent>
          {users.map((u) => (
            <SelectItem key={u.userCode} value={u.userCode} className="font-mono text-xs">{u.userCode} <span className="text-muted-foreground font-sans ml-1">{u.fullName}</span></SelectItem>
          ))}
        </SelectContent>
      </Select>
      {!compact && user && <div className="text-[11px] text-sidebar-foreground/60 truncate">{user.fullName} · {user.role}{user.canApproveDeletionKey !== "none" ? " · key: " + user.canApproveDeletionKey.replace("_", " ") : ""}</div>}
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [loc] = useLocation();
  const [open, setOpen] = useState(false);
  const active = (h: string) => (h === "/" ? loc === "/" : loc.startsWith(h) || (h === "/inventory" && loc.startsWith("/slabs")));
  const nav = (
    <nav className="space-y-0.5">
      {NAV.map((n) => (
        <Link key={n.href} href={n.href} onClick={() => setOpen(false)} data-testid={"link-nav-" + n.label.toLowerCase().replace(" ", "-")}
          className={cn("group flex items-center gap-3 px-3 py-2 rounded-sm text-sm transition-all",
            active(n.href) ? "bg-sidebar-primary text-sidebar-primary-foreground" : "text-sidebar-foreground/75 hover:text-sidebar-foreground hover:bg-sidebar-accent")}>
          <span className="font-mono text-[10px] opacity-60 w-4">{n.code}</span>
          <n.icon className="w-4 h-4" />
          <span className="flex-1">{n.label}</span>
          <span className={cn("w-1 h-1 rounded-full bg-current transition-opacity", active(n.href) ? "opacity-100" : "opacity-0 group-hover:opacity-40")} />
        </Link>
      ))}
    </nav>
  );
  const brand = (
    <div className="flex items-center gap-3">
      <div className="w-9 h-9 bg-sidebar-primary grid place-items-center rounded-sm font-display font-extrabold text-sidebar-primary-foreground text-sm">NQT</div>
      <div><div className="font-display text-sidebar-foreground text-[15px] leading-tight font-semibold">NaturalQuoteTracker</div><div className="font-mono text-[9.5px] tracking-[0.2em] uppercase text-sidebar-foreground/50">Texas Counter Fitters</div></div>
    </div>
  );
  return (
    <div className="min-h-[100dvh] flex">
      <aside className="hidden lg:flex w-64 shrink-0 bg-sidebar flex-col p-4 gap-8 sticky top-0 h-[100dvh] border-r border-sidebar-border">
        {brand}
        {nav}
        <div className="mt-auto space-y-4">
          <div className="font-mono text-[9.5px] leading-relaxed text-sidebar-foreground/40 border-t border-sidebar-border pt-3">1·3·7 DOUBLE PLAY<br />DEN N.N.N · QBR PALINDROME</div>
          <OperatorSelect />
        </div>
      </aside>
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="lg:hidden bg-sidebar flex items-center justify-between px-4 py-3 sticky top-0 z-40">
          {brand}
          <button data-testid="button-menu" onClick={() => setOpen(!open)} className="text-sidebar-foreground p-1">{open ? <X /> : <Menu />}</button>
        </header>
        {open && <div className="lg:hidden bg-sidebar p-4 space-y-4 border-t border-sidebar-border sticky top-[60px] z-40">{nav}<OperatorSelect /></div>}
        <main className="flex-1 vein px-4 md:px-8 py-6 md:py-8 max-w-[1500px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
