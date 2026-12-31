export const MAX_COMMIT_INVOICE_LINE_ITEMS = 250;
export const MAX_COMMIT_INVOICE_BUNDLES = 2_000;
export const MAX_COMMIT_INVOICE_SLABS = 10_000;

export function isInvoiceCommitWorkWithinLimits(input: {
  lineItemCount: number;
  bundleCount: number;
  slabCount: number;
}): boolean {
  return input.lineItemCount <= MAX_COMMIT_INVOICE_LINE_ITEMS
    && input.bundleCount <= MAX_COMMIT_INVOICE_BUNDLES
    && input.slabCount <= MAX_COMMIT_INVOICE_SLABS;
}

export function validateInvoiceCommitWorkWithinLimits(
  items: readonly { bundleCount: number; totalSlabCount: number }[],
): string | null {
  if (items.length > MAX_COMMIT_INVOICE_LINE_ITEMS) {
    return `An invoice can contain at most ${MAX_COMMIT_INVOICE_LINE_ITEMS} material lines.`;
  }

  let bundleCount = 0;
  let slabCount = 0;
  for (const item of items) {
    if (item.bundleCount > MAX_COMMIT_INVOICE_BUNDLES) {
      return "A material line exceeds the maximum crate count.";
    }
    bundleCount += item.bundleCount;
    slabCount += item.totalSlabCount;
    if (!isInvoiceCommitWorkWithinLimits({ lineItemCount: items.length, bundleCount, slabCount })) {
      return "Invoice crate or slab totals exceed the commit limits.";
    }
  }
  return null;
}
