export interface GridSlabLike {
  id: number;
  bundleId: number;
  denCode: string;
  movementStage?: number;
  activeQuoteId?: number | null;
  activeQuoteCode?: string | null;
}

export interface GridSlotLike<TSlab extends GridSlabLike = GridSlabLike, TOrder = unknown> {
  denCode: string;
  whId: number;
  label: string;
  isVirtual: boolean;
  slabCount: number;
  slabs: TSlab[];
  orderCount: number;
  orders: TOrder[];
}

function collectUniqueSlabs<TSlab extends GridSlabLike>(
  slotSlabs: TSlab[],
  allSlabs: TSlab[],
  reservedStage?: number,
): TSlab[] {
  const seen = new Set<number>();
  const slabs: TSlab[] = [];
  const add = (slab: TSlab) => {
    if (seen.has(slab.id)) return;
    seen.add(slab.id);
    slabs.push(slab);
  };
  for (const slab of slotSlabs) {
    if (reservedStage != null && slab.movementStage != null && slab.movementStage !== reservedStage) continue;
    add(slab);
  }
  if (reservedStage != null) {
    for (const slab of allSlabs) {
      if (slab.activeQuoteId != null && slab.movementStage === reservedStage) add(slab);
    }
  }
  return slabs;
}

export function buildZone0Rollups<TSlab extends GridSlabLike, TOrder>(
  slotMap: Map<string, GridSlotLike<TSlab, TOrder>>,
  site1Code: string,
  site2Code: string,
): Map<string, GridSlotLike<TSlab, TOrder>> {
  const rollups = new Map<string, GridSlotLike<TSlab, TOrder>>();
  const defs: Array<{
    code: string;
    whId: number;
    label: string;
    match: (denCode: string) => boolean;
    reservedStage?: number;
  }> = [
    {
      code: "1.0.4",
      whId: 1,
      label: `${site1Code}-HOLD-OUT: Staged for outbound dispatch`,
      match: (d) => d === "1.0.4" || d.startsWith("1.0.4.") || d.startsWith("1.11."),
    },
    {
      code: "1.0.5",
      whId: 1,
      label: `${site1Code}-OUT: Loaded for outbound transfer`,
      match: (d) => d === "1.0.5" || d.startsWith("1.0.5.") || d.startsWith("1.12."),
    },
    {
      code: "1.0.6",
      whId: 1,
      label: `En Route to ${site2Code}`,
      match: (d) => d === "1.0.6" || d.startsWith("1.0.6.") || d.startsWith("1.13."),
    },
    {
      code: "2.0.4",
      whId: 2,
      label: `${site2Code}-HOLD-OUT: Held by active Sales Quotes`,
      match: (d) => d === "2.0.4" || d.startsWith("2.0.4.") || d.startsWith("2.11."),
      reservedStage: 16,
    },
    {
      code: "2.0.5",
      whId: 2,
      label: `${site2Code}-OUT: Finalized on Sales Invoices`,
      match: (d) => d === "2.0.5" || d.startsWith("2.0.5.") || d.startsWith("2.12."),
      reservedStage: 17,
    },
    {
      code: "2.0.6",
      whId: 2,
      label: "Sales Invoices In Payment",
      match: (d) => d === "2.0.6" || d === "2.13",
      reservedStage: 18,
    },
  ];

  const allSlots = Array.from(slotMap.values());
  const allSlabs = allSlots.flatMap((s) => s.slabs);
  for (const def of defs) {
    const matchedSlots = allSlots.filter((s) => def.match(s.denCode));
    const slabs = collectUniqueSlabs(
      matchedSlots.flatMap((s) => s.slabs),
      allSlabs,
      def.reservedStage,
    );
    const orders = matchedSlots.flatMap((s) => s.orders);
    rollups.set(def.code, {
      denCode: def.code,
      whId: def.whId,
      label: def.label,
      isVirtual: true,
      slabCount: slabs.length,
      slabs,
      orderCount: orders.length,
      orders,
    });
  }
  return rollups;
}

export function countPhysicalBayOccupancy<TSlab extends GridSlabLike, TOrder>(
  bayCodes: string[],
  slotMap: Map<string, GridSlotLike<TSlab, TOrder>>,
): { occupiedBays: number; totalBays: number; totalSlabs: number } {
  let occupiedBays = 0;
  let totalSlabs = 0;
  for (const code of bayCodes) {
    const slot = slotMap.get(code);
    if (slot && slot.slabCount > 0) {
      occupiedBays += 1;
      totalSlabs += slot.slabCount;
    }
  }
  return { occupiedBays, totalBays: bayCodes.length, totalSlabs };
}

export function partitionHoldInSlabs<TSlab extends GridSlabLike>(
  slabs: TSlab[],
): { awaitingBay: TSlab[]; draftLocked: TSlab[] } {
  const awaitingBay: TSlab[] = [];
  const draftLocked: TSlab[] = [];
  for (const slab of slabs) {
    if (slab.activeQuoteId != null) {
      draftLocked.push(slab);
    } else {
      awaitingBay.push(slab);
    }
  }
  return { awaitingBay, draftLocked };
}
