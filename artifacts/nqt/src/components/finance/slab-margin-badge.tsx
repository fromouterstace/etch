import { useQuery } from "@tanstack/react-query";

const apiUrl = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;

export function useFinancePermissions() {
  return useQuery<{ canViewFinance: boolean; canApproveManagerOverride: boolean }>({
    queryKey: ["finance-permissions"],
    queryFn: async () => {
      const r = await fetch(apiUrl("/api/finance/permissions"), { credentials: "include" });
      if (!r.ok) return { canViewFinance: false, canApproveManagerOverride: false };
      return r.json();
    },
    staleTime: 60_000,
  });
}

export function useSlabLandedCosts(slabIds: number[], enabled: boolean) {
  const key = slabIds.slice().sort((a, b) => a - b).join(",");
  return useQuery<{ items: Record<number, { landedCostCents: number }> }>({
    queryKey: ["finance-slab-costs", key],
    enabled: enabled && slabIds.length > 0,
    queryFn: async () => {
      const r = await fetch(apiUrl(`/api/finance/slabs/cost-margin?slabIds=${encodeURIComponent(key)}`), {
        credentials: "include",
      });
      if (!r.ok) return { items: {} };
      return r.json();
    },
  });
}

export function SlabMarginBadge({
  landedCostCents,
  salePriceDollars,
}: {
  landedCostCents: number | undefined;
  salePriceDollars: number;
}) {
  if (landedCostCents == null || landedCostCents <= 0) return null;
  const saleCents = Math.round(salePriceDollars * 100);
  const marginPct = saleCents > 0 ? ((saleCents - landedCostCents) / saleCents) * 100 : 0;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-secondary/60 px-2 py-0.5 text-[11px] text-muted-foreground tnum">
      <span>Cost ${(landedCostCents / 100).toFixed(2)}</span>
      <span>·</span>
      <span className={marginPct >= 30 ? "text-emerald-700 font-medium" : "text-amber-700 font-medium"}>
        {marginPct.toFixed(1)}% margin
      </span>
    </span>
  );
}
