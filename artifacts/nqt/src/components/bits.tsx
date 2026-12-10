import { type ReactNode } from "react";
import { Link } from "wouter";
import { AlertTriangle, RotateCw, Inbox, type LucideIcon } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { phaseOf } from "@/lib/fmt";
import { cn } from "@/lib/utils";

export function PageHeader({ kicker, title, children, icon: Icon }: { kicker: string; title: string; children?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 mb-6 rise">
      <div>
        <h1 className="text-2xl md:text-[26px] font-bold tracking-tight text-foreground flex items-center gap-2">{Icon && <Icon className="w-6 h-6 text-accent" />}{title}</h1>
        <p className="text-sm text-muted-foreground mt-1">{kicker}</p>
      </div>
      {children && <div className="flex flex-wrap gap-2 items-center">{children}</div>}
    </div>
  );
}

export const TONES = {
  mint: "bg-emerald-50 border-emerald-100 [--t:var(--color-emerald-700)]",
  rose: "bg-rose-50 border-rose-100 [--t:var(--color-rose-600)]",
  lavender: "bg-violet-50 border-violet-100 [--t:var(--color-violet-700)]",
  amber: "bg-amber-50 border-amber-100 [--t:var(--color-amber-700)]",
  sky: "bg-sky-50 border-sky-100 [--t:var(--color-sky-700)]",
  orange: "bg-orange-50 border-orange-100 [--t:var(--color-orange-600)]",
  teal: "bg-teal-50 border-teal-100 [--t:var(--color-teal-700)]",
  red: "bg-red-50 border-red-100 [--t:var(--color-red-600)]",
  green: "bg-green-50 border-green-100 [--t:var(--color-green-700)]",
  gray: "bg-gray-50 border-gray-100 [--t:var(--color-gray-800)]",
  white: "bg-card border-card-border [--t:hsl(var(--foreground))]",
} as const;
export type Tone = keyof typeof TONES;

export function Tile({ label, value, sub, tone = "white", icon: Icon, testId, children }: { label: string; value?: ReactNode; sub?: ReactNode; tone?: Tone; icon?: LucideIcon; testId?: string; children?: ReactNode }) {
  return (
    <div data-testid={testId} className={cn("border rounded-xl p-4 transition-shadow hover:shadow-sm", TONES[tone])}>
      <div className="flex items-center gap-1.5 text-[12.5px] text-[color:var(--t)] opacity-80">{Icon && <Icon className="w-3.5 h-3.5" />}{label}</div>
      {value !== undefined && <div className="text-[22px] font-bold mt-1.5 tnum text-[color:var(--t)]">{value}</div>}
      {sub && <div className="text-[11.5px] text-muted-foreground mt-1">{sub}</div>}
      {children}
    </div>
  );
}

export function Den({ code, className }: { code: string | null | undefined; className?: string }) {
  if (!code) return <span className="text-muted-foreground">—</span>;
  const wh = Number(code.split(".")[0]);
  const p = phaseOf(isNaN(wh) ? 0 : wh);
  return (
    <span data-testid={"den-" + code} className={cn("inline-flex items-center gap-1.5 font-mono text-[11px] px-2 py-0.5 rounded-full border", className)}
      style={{ borderColor: "hsl(" + p.hue + " / .25)", background: "hsl(" + p.hue + " / .07)", color: "hsl(" + p.hue + ")" }}>
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: "hsl(" + p.hue + ")" }} />{code}
    </span>
  );
}

export function Qbr({ value, href }: { value: string | null | undefined; href?: string }) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  const inner = <span className="font-mono text-[12px] font-medium text-foreground">{value}</span>;
  return href ? <Link href={href} className="hover:text-accent hover:underline underline-offset-4">{inner}</Link> : inner;
}

export function Stage({ n, label }: { n: number; label?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <span className="font-mono text-[10.5px] px-1.5 h-5 grid place-items-center rounded-md bg-secondary border border-border">{String(n).padStart(2, "0")}</span>
      {label && <span className="text-foreground/80 truncate">{label}</span>}
    </span>
  );
}

export function Birth({ code }: { code: string }) {
  return <span className="font-mono text-[11px] px-2 py-0.5 bg-secondary rounded-md border border-border">{code}</span>;
}

export function Pill({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full", className)}>{children}</span>;
}

export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return <div className="space-y-2">{Array.from({ length: rows }).map((_, i) => <Skeleton key={i} className="h-10 w-full rounded-lg" style={{ opacity: 1 - i * 0.1 }} />)}</div>;
}

export function ErrorState({ onRetry, msg }: { onRetry: () => void; msg?: string }) {
  return (
    <div className="border border-red-100 bg-red-50 p-5 flex items-center gap-4 rounded-xl">
      <AlertTriangle className="w-5 h-5 text-red-600" />
      <div className="flex-1 text-sm"><div className="font-semibold">Could not load data</div><div className="text-muted-foreground">{msg ?? "The API did not respond."}</div></div>
      <button data-testid="button-retry" onClick={onRetry} className="inline-flex items-center gap-1.5 text-sm font-medium bg-card border border-border px-3 py-1.5 rounded-lg hover:bg-secondary transition-colors"><RotateCw className="w-3.5 h-3.5" />Retry</button>
    </div>
  );
}

export function Empty({ title, hint, children }: { title: string; hint: string; children?: ReactNode }) {
  return (
    <div className="border border-dashed border-border rounded-xl py-12 px-6 text-center bg-card">
      <div className="mx-auto w-11 h-11 grid place-items-center rounded-full bg-secondary mb-3"><Inbox className="w-5 h-5 text-muted-foreground" /></div>
      <div className="font-semibold">{title}</div>
      <p className="text-sm text-muted-foreground mt-1 max-w-sm mx-auto">{hint}</p>
      {children && <div className="mt-4 flex justify-center">{children}</div>}
    </div>
  );
}

export function Panel({ title, meta, children, className, icon: Icon, sub }: { title: string; meta?: ReactNode; children: ReactNode; className?: string; icon?: LucideIcon; sub?: string }) {
  return (
    <section className={cn("bg-card border border-card-border rounded-xl shadow-[0_1px_2px_rgba(16,24,40,0.04)] rise", className)}>
      <header className="flex items-start justify-between gap-3 px-5 pt-4 pb-3">
        <div><h2 className="font-semibold text-[15px] flex items-center gap-2">{Icon && <Icon className="w-4 h-4" />}{title}</h2>{sub && <p className="text-xs text-muted-foreground mt-0.5">{sub}</p>}</div>
        {meta && <div className="text-xs text-muted-foreground">{meta}</div>}
      </header>
      <div className="px-5 pb-5">{children}</div>
    </section>
  );
}

export const th = "text-left text-[11.5px] font-medium text-muted-foreground px-4 py-2.5 border-b border-border bg-secondary/60 whitespace-nowrap";
export const td = "px-4 py-2.5 border-b border-border/70 whitespace-nowrap align-middle";
export const rowCls = "transition-colors hover:bg-secondary/70";
