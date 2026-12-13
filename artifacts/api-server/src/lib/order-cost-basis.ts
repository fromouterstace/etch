export interface CostBreakdownMetrics {
  sqFt: number;
  sqM: number;
  fobCost: number;
  proformaCost: number;
  purchasePriceVariance: number;
  customsDutyCost: number;
  freightLogisticsCost: number;
  landedCost: number;
  equipmentWearCost: number;
  employmentCost: number;
  grossCost: number;
  cogsBasis: number;
  fobPerSqft: number;
  ppvPerSqft: number;
  landedCostPerSqft: number;
  grossCostPerSqft: number;
}

export interface OrderCostSlabInput {
  slabId: number;
  qbrSlabId: string;
  bundleId: number;
  materialOrderCode: string;
  sqFt: number;
  sqM: number;
  denCode: string;
}

export interface OrderCostBundleInput {
  bundleId: number;
  bundleQbrId: string;
  materialOrderCode: string;
  crateCode: string | null;
  blockCode: string | null;
  denCode: string;
}

export interface OrderCostLineInput {
  lineId: number;
  lineNumber: number;
  materialOrderCode: string;
  productDescription: string;
  invoicedSqm: number;
  invoicedSqft: number;
  unitPricePerSqm: number | null;
  unitPricePerSqft: number | null;
  lineTotal: number;
}

export interface OrderCostBasisInput {
  orderCode: string;
  containerNumber: string;
  vendorInvoiceNumber: string;
  fobTotalUsd: number;
  proformaTotalUsd: number | null;
  customsDutyUsd: number;
  freightLogisticsUsd: number;
  dutyDeduplicated: boolean;
  equipmentWearCostPerSqft: number;
  employmentCostPerSqft: number;
  lines: OrderCostLineInput[];
  bundles: OrderCostBundleInput[];
  slabs: OrderCostSlabInput[];
}

export interface SlabCostBasisRow extends CostBreakdownMetrics {
  slabId: number;
  qbrSlabId: string;
  bundleId: number;
  materialOrderCode: string;
  denCode: string;
}

export interface BundleCostBasisRow extends CostBreakdownMetrics {
  bundleId: number;
  bundleQbrId: string;
  materialOrderCode: string;
  crateCode: string | null;
  blockCode: string | null;
  denCode: string;
  slabCount: number;
}

export interface MaterialOrderCostBasisRow extends CostBreakdownMetrics {
  materialOrderCode: string;
  productDescription: string;
  bundleCount: number;
  slabCount: number;
}

export interface OrderCostBasisReport {
  orderCode: string;
  containerNumber: string;
  vendorInvoiceNumber: string;
  rates: {
    equipmentWearCostPerSqft: number;
    employmentCostPerSqft: number;
    combinedOverheadPerSqft: number;
  };
  dutyDeduplicated: boolean;
  order: CostBreakdownMetrics & {
    materialOrderCount: number;
    bundleCount: number;
    slabCount: number;
  };
  materialOrders: MaterialOrderCostBasisRow[];
  bundles: BundleCostBasisRow[];
  slabs: SlabCostBasisRow[];
}

const SQFT_PER_SQM = 10.7639;

function r2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function r4(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 10000) / 10000;
}

function distributeExact(total: number, weights: number[]): number[] {
  if (weights.length === 0) return [];
  const cleanTotal = r2(total);
  const weightSum = weights.reduce((s, w) => s + Math.max(0, w), 0);
  const shares =
    weightSum > 0
      ? weights.map((w) => r2((cleanTotal * Math.max(0, w)) / weightSum))
      : weights.map(() => r2(cleanTotal / weights.length));
  const residual = r2(cleanTotal - shares.reduce((s, v) => s + v, 0));
  if (residual !== 0) {
    let bestIdx = 0;
    for (let i = 1; i < weights.length; i++) {
      if (weights[i]! > weights[bestIdx]!) bestIdx = i;
    }
    shares[bestIdx] = r2(shares[bestIdx]! + residual);
  }
  return shares;
}

function finalizeMetrics(parts: {
  sqFt: number;
  sqM: number;
  fobCost: number;
  proformaCost: number;
  customsDutyCost: number;
  freightLogisticsCost: number;
  equipmentWearCost: number;
  employmentCost: number;
}): CostBreakdownMetrics {
  const sqFt = r2(parts.sqFt);
  const sqM = r2(parts.sqM);
  const fobCost = r2(parts.fobCost);
  const proformaCost = r2(parts.proformaCost);
  const purchasePriceVariance = r2(fobCost - proformaCost);
  const customsDutyCost = r2(parts.customsDutyCost);
  const freightLogisticsCost = r2(parts.freightLogisticsCost);
  const landedCost = r2(fobCost + customsDutyCost + freightLogisticsCost);
  const equipmentWearCost = r2(parts.equipmentWearCost);
  const employmentCost = r2(parts.employmentCost);
  const grossCost = r2(landedCost + equipmentWearCost + employmentCost);
  const fobPerSqft = sqFt > 0 ? r4(fobCost / sqFt) : 0;
  const ppvPerSqft = sqFt > 0 ? r4(purchasePriceVariance / sqFt) : 0;
  const landedCostPerSqft = sqFt > 0 ? r4(landedCost / sqFt) : 0;
  const grossCostPerSqft = sqFt > 0 ? r4(grossCost / sqFt) : 0;
  return {
    sqFt,
    sqM,
    fobCost,
    proformaCost,
    purchasePriceVariance,
    customsDutyCost,
    freightLogisticsCost,
    landedCost,
    equipmentWearCost,
    employmentCost,
    grossCost,
    cogsBasis: grossCost,
    fobPerSqft,
    ppvPerSqft,
    landedCostPerSqft,
    grossCostPerSqft,
  };
}

function computeLineProforma(line: OrderCostLineInput): number | null {
  if (line.unitPricePerSqft != null && line.unitPricePerSqft > 0 && line.invoicedSqft > 0) {
    return r2(line.invoicedSqft * line.unitPricePerSqft);
  }
  return null;
}

function resolveLineProformaCosts(
  lines: OrderCostLineInput[],
  orderProformaTotal: number | null,
): number[] {
  const computed = lines.map(computeLineProforma);
  const allHaveUnitProforma = computed.every((v) => v !== null);
  if (allHaveUnitProforma && lines.length > 0) {
    const rawProformas = computed as number[];
    if (orderProformaTotal != null && orderProformaTotal > 0) {
      const diff = r2(orderProformaTotal - rawProformas.reduce((s, v) => s + v, 0));
      if (Math.abs(diff) <= 0.1 && rawProformas.length > 0) {
        const largest = rawProformas.reduce((best, v, idx, arr) => (v > arr[best]! ? idx : best), 0);
        rawProformas[largest] = r2(rawProformas[largest]! + diff);
      }
    }
    return rawProformas;
  }
  const target =
    orderProformaTotal != null && orderProformaTotal > 0
      ? orderProformaTotal
      : lines.reduce((s, l) => s + l.lineTotal, 0);
  return distributeExact(target, lines.map((l) => l.lineTotal));
}

function canonicalMaterialOrderKey(code: string): string {
  const trimmed = code.trim().toUpperCase();
  const lastDot = trimmed.lastIndexOf(".");
  return lastDot >= 0 ? trimmed.slice(lastDot + 1) : trimmed;
}

function groupByKey<T, K>(items: T[], getKey: (item: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const item of items) {
    const key = getKey(item);
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  }
  return map;
}

function buildSlabsForMaterialOrder(
  moSlabs: OrderCostSlabInput[],
  moMetrics: CostBreakdownMetrics,
): SlabCostBasisRow[] {
  if (moSlabs.length === 0) return [];
  const weights = moSlabs.map((sl) => sl.sqFt);
  const sFobs = distributeExact(moMetrics.fobCost, weights);
  const sProfs = distributeExact(moMetrics.proformaCost, weights);
  const sDuties = distributeExact(moMetrics.customsDutyCost, weights);
  const sFreights = distributeExact(moMetrics.freightLogisticsCost, weights);
  const sEquips = distributeExact(moMetrics.equipmentWearCost, weights);
  const sEmps = distributeExact(moMetrics.employmentCost, weights);
  return moSlabs.map((sl, j) => ({
    slabId: sl.slabId,
    qbrSlabId: sl.qbrSlabId,
    bundleId: sl.bundleId,
    materialOrderCode: sl.materialOrderCode,
    denCode: sl.denCode,
    ...finalizeMetrics({
      sqFt: sl.sqFt,
      sqM: sl.sqM || r2(sl.sqFt / SQFT_PER_SQM),
      fobCost: sFobs[j]!,
      proformaCost: sProfs[j]!,
      customsDutyCost: sDuties[j]!,
      freightLogisticsCost: sFreights[j]!,
      equipmentWearCost: sEquips[j]!,
      employmentCost: sEmps[j]!,
    }),
  }));
}

function buildBundleCostRows(
  bundles: OrderCostBundleInput[],
  slabRows: SlabCostBasisRow[],
): BundleCostBasisRow[] {
  const slabsByBundleId = groupByKey(slabRows, (sr) => sr.bundleId);
  return bundles.map((b) => {
    const bSlabs = slabsByBundleId.get(b.bundleId) ?? [];
    return {
      bundleId: b.bundleId,
      bundleQbrId: b.bundleQbrId,
      materialOrderCode: b.materialOrderCode,
      crateCode: b.crateCode,
      blockCode: b.blockCode,
      denCode: b.denCode,
      slabCount: bSlabs.length,
      ...finalizeMetrics({
        sqFt: bSlabs.reduce((s, x) => s + x.sqFt, 0),
        sqM: bSlabs.reduce((s, x) => s + x.sqM, 0),
        fobCost: bSlabs.reduce((s, x) => s + x.fobCost, 0),
        proformaCost: bSlabs.reduce((s, x) => s + x.proformaCost, 0),
        customsDutyCost: bSlabs.reduce((s, x) => s + x.customsDutyCost, 0),
        freightLogisticsCost: bSlabs.reduce((s, x) => s + x.freightLogisticsCost, 0),
        equipmentWearCost: bSlabs.reduce((s, x) => s + x.equipmentWearCost, 0),
        employmentCost: bSlabs.reduce((s, x) => s + x.employmentCost, 0),
      }),
    };
  });
}

export function computeOrderCostBasis(input: OrderCostBasisInput): OrderCostBasisReport {
  const equipRate = Math.max(0, Number(input.equipmentWearCostPerSqft) || 0);
  const empRate = Math.max(0, Number(input.employmentCostPerSqft) || 0);

  const lines = input.lines;
  const lineFobs = lines.map((l) => r2(l.lineTotal));
  const lineProformas = resolveLineProformaCosts(lines, input.proformaTotalUsd);
  const lineSqFts = lines.map((l) => (l.invoicedSqft > 0 ? l.invoicedSqft : r2(l.invoicedSqm * SQFT_PER_SQM)));
  const lineSqMs = lines.map((l) => (l.invoicedSqm > 0 ? l.invoicedSqm : r2(l.invoicedSqft / SQFT_PER_SQM)));

  const lineDuties = distributeExact(input.customsDutyUsd, lineFobs);
  const lineFreights = distributeExact(input.freightLogisticsUsd, lineSqFts);

  const totalSqFt = r2(lineSqFts.reduce((s, v) => s + v, 0) || input.slabs.reduce((s, sl) => s + sl.sqFt, 0));
  const totalSqM = r2(lineSqMs.reduce((s, v) => s + v, 0) || input.slabs.reduce((s, sl) => s + sl.sqM, 0));
  const orderEquipTotal = r2(totalSqFt * equipRate);
  const orderEmpTotal = r2(totalSqFt * empRate);
  const lineEquips = distributeExact(orderEquipTotal, lineSqFts);
  const lineEmps = distributeExact(orderEmpTotal, lineSqFts);

  const slabsByMo = groupByKey(input.slabs, (sl) => canonicalMaterialOrderKey(sl.materialOrderCode));
  const bundlesByMo = groupByKey(input.bundles, (b) => canonicalMaterialOrderKey(b.materialOrderCode));

  const materialOrders: MaterialOrderCostBasisRow[] = [];
  const slabRows: SlabCostBasisRow[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const moKey = canonicalMaterialOrderKey(line.materialOrderCode);
    const moSlabs = slabsByMo.get(moKey) ?? [];
    const moBundles = bundlesByMo.get(moKey) ?? [];
    const moMetrics = finalizeMetrics({
      sqFt: lineSqFts[i]!,
      sqM: lineSqMs[i]!,
      fobCost: lineFobs[i]!,
      proformaCost: lineProformas[i]!,
      customsDutyCost: lineDuties[i]!,
      freightLogisticsCost: lineFreights[i]!,
      equipmentWearCost: lineEquips[i]!,
      employmentCost: lineEmps[i]!,
    });
    materialOrders.push({
      materialOrderCode: line.materialOrderCode,
      productDescription: line.productDescription,
      bundleCount: moBundles.length,
      slabCount: moSlabs.length,
      ...moMetrics,
    });
    slabRows.push(...buildSlabsForMaterialOrder(moSlabs, moMetrics));
  }

  const bundleRows = buildBundleCostRows(input.bundles, slabRows);
  const orderFob = lines.length > 0 ? lineFobs.reduce((s, v) => s + v, 0) : input.fobTotalUsd;
  const orderProforma =
    lines.length > 0 ? lineProformas.reduce((s, v) => s + v, 0) : (input.proformaTotalUsd ?? orderFob);

  const orderMetrics = finalizeMetrics({
    sqFt: totalSqFt,
    sqM: totalSqM,
    fobCost: orderFob,
    proformaCost: orderProforma,
    customsDutyCost: input.customsDutyUsd,
    freightLogisticsCost: input.freightLogisticsUsd,
    equipmentWearCost: orderEquipTotal,
    employmentCost: orderEmpTotal,
  });

  return {
    orderCode: input.orderCode,
    containerNumber: input.containerNumber,
    vendorInvoiceNumber: input.vendorInvoiceNumber,
    rates: {
      equipmentWearCostPerSqft: r4(equipRate),
      employmentCostPerSqft: r4(empRate),
      combinedOverheadPerSqft: r4(equipRate + empRate),
    },
    dutyDeduplicated: input.dutyDeduplicated,
    order: {
      ...orderMetrics,
      materialOrderCount: materialOrders.length,
      bundleCount: bundleRows.length,
      slabCount: slabRows.length,
    },
    materialOrders,
    bundles: bundleRows,
    slabs: slabRows,
  };
}
