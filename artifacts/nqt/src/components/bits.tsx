import { type ReactNode } from "react";
import { Link } from "wouter";
import { AlertTriangle, RotateCw, Layers } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { phaseOf } from "@/lib/fmt";
import { cn } from "@/lib/utils";

export function PageHeader({ kicker, title, children }: { kicker: string; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-foreground/15 pb-5 mb-6 rise">
      <div>
        <div className="font-mono text-[10px] uppercase tracking-[0.25em] text-accent">{kicker}</div>
        <h1 className="font-display text-3xl md:text-4xl font-semibold tracking-tight mt-1">{title}</h1>
      </div>
      {children && <div className="flex flex-wrap gap-2 items-center">{children}</div>}
    </div>
  );
}

export function Den({ code, className }: { code: string | null | undefined; className?: string }) {
  if (!code) return <span className="text-muted-foreground">—</span>;
  const wh = Number(code.split(".")[0]);
  const p = phaseOf(isNaN(wh) ? 0 : wh);
  return (
    <span data-testid={"den-" + code} className={cn("inline-flex items-center gap-1.5 font-mono text-[11px] px-1.5 py-0.5 rounded-sm border", className)}
      style={{ borderColor: "hsl(" + p.hue + " / .45)", background: "hsl(" + p.hue + " / .08)", color: "hsl(" + p.hue + ")" }}>
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: "hsl(" + p.hue + ")" }} />{code}
    </span>
  );
}

export function Qbr({ value, href }: { value: string | null | undefined; href?: string }) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  const half = Math.floor(value.length / 2);
  const inner = (<span className="font-mono text-[11.5px] tracking-tight"><span className="text-primary font-medium">{value.slice(0, half)}</span><span className="text-foreground/70">{value.slice(half)}</span></span>);
  return href ? <Link href={href} className="hover:underline underline-offset-4 decoration-accent">{inner}</Link> : inner;
}

export function Stage({ n, label }: { n: number; label?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <span className="font-mono text-[10px] w-6 h-5 grid place-items-center rounded-sm bg-foreground text-background">{String(n).padStart(2, "0")}</span>
      {label && <span className="text-foreground/80 truncate">{label}</span>}
    </span>
  );
}

export function Birth({ code }: { code: string }) {
  return <span className="font-mono text-[11px] px-1.5 py-0.5 bg-secondary rounded-sm border border-foreground/10">{code}</span>;
}

export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return <div className="space-y-2">{Array.from({ length: rows }).map((_, i) => <Skeleton key={i} className="h-9 w-full bg-foreground/[0.06]" style={{ opacity: 1 - i * 0.12 }} />)}</div>;
}

export function ErrorState({ onRetry, msg }: { onRetry: () => void; msg?: string }) {
  return (
    <div className="border border-destructive/40 bg-destructive/5 p-6 flex items-center gap-4 rounded-sm">
      <AlertTriangle className="w-5 h-5 text-destructive" />
      <div className="flex-1 text-sm"><div className="font-medium">The ledger could not be read.</div><div className="text-muted-foreground">{msg ?? "The API did not respond."}</div></div>
      <button data-testid="button-retry" onClick={onRetry} className="inline-flex items-center gap-1.5 text-sm font-medium border border-foreground/20 px-3 py-1.5 rounded-sm hover:bg-foreground hover:text-background transition-colors"><RotateCw className="w-3.5 h-3.5" />Retry</button>
    </div>
  );
}

export function Empty({ title, hint, children }: { title: string; hint: string; children?: ReactNode }) {
  return (
    <div className="border border-dashed border-foreground/20 rounded-sm py-14 px-6 text-center ledger-rule">
      <div className="mx-auto w-12 h-12 grid place-items-center border border-foreground/20 bg-card rotate-45 mb-5"><Layers className="w-5 h-5 -rotate-45 text-primary" /></div>
      <div className="font-display text-xl">{title}</div>
      <p className="text-sm text-muted-foreground mt-1 max-w-sm mx-auto">{hint}</p>
      {children && <div className="mt-4 flex justify-center">{children}</div>}
    </div>
  );
}

export function Panel({ title, meta, children, className }: { title: string; meta?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("bg-card border border-card-border rounded-sm rise", className)}>
      <header className="flex items-center justify-between px-4 py-2.5 border-b border-card-border">
        <h2 className="font-mono text-[10.5px] uppercase tracking-[0.2em] text-foreground/70">{title}</h2>
        {meta && <div className="text-xs text-muted-foreground">{meta}</div>}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

export const th = "text-left font-mono text-[10px] uppercase tracking-[0.15em] text-muted-foreground font-normal px-3 py-2 border-b border-foreground/15 whitespace-nowrap";
export const td = "px-3 py-2 border-b border-foreground/[0.07] whitespace-nowrap align-middle";
export const rowCls = "transition-colors hover:bg-primary/[0.05]";
