/**
 * Transcribed from the attached TH0236-25 invoice and packing-list PDFs.
 * Material-order and etch bundle IDs are stable test IDs; supplier IDs, codes,
 * row counts, dimensions, areas, weights, quantities, and invoice identity come
 * directly from the source documents.
 */
export interface CanonicalPackingListSlabSpec {
  slabNo: string;
  slabWidth: number;
  slabHeight: number;
  slabCm: number;
  slabSqft: number;
  slabSqm: number;
  slabQuantity: number;
  slabNetKg: number;
  slabGrossKg: number;
}

export const canonicalSupplierInvoice = {
  supplierCode: "THR",
  supplierName: "THOR GRANITOS E MARMORES LTDA",
  vendorInvoiceNumber: "TH-0236/25",
  containerNumber: "FCIU 638409-5",
  invoiceDate: "2025-04-01",
  etaDate: "2025-05-13",
  currency: "USD",
  totalAmount: 52386.03,
  bundleCount: 7,
  slabCount: 42,
  materials: [
    {
      materialOrderCode: "126.2.THRGRABLDLTH",
      description: "BLACK DIAMOND - EXT-A - LTH - 3CM",
      quantityM2: 73.76,
      unitPricePerM2: 118.4,
      amountUsd: 8733.18,
      blockCode: "TH42904R",
      bundles: [
        {
          code: "169286TH",
          slabNumbers: ["13", "14", "15", "16", "17", "18"],
          slabs: [
            { slabNo: "13", slabWidth: 133.86, slabHeight: 78.74, slabCm: 3.0, slabSqft: 73.19, slabSqm: 6.8, slabQuantity: 1, slabNetKg: 575.64, slabGrossKg: 580.83 },
            { slabNo: "14", slabWidth: 133.86, slabHeight: 78.74, slabCm: 3.0, slabSqft: 73.19, slabSqm: 6.8, slabQuantity: 1, slabNetKg: 575.64, slabGrossKg: 580.83 },
            { slabNo: "15", slabWidth: 133.86, slabHeight: 77.56, slabCm: 3.0, slabSqft: 72.12, slabSqm: 6.7, slabQuantity: 1, slabNetKg: 567.18, slabGrossKg: 580.83 },
            { slabNo: "16", slabWidth: 133.86, slabHeight: 77.56, slabCm: 3.0, slabSqft: 72.12, slabSqm: 6.7, slabQuantity: 1, slabNetKg: 567.18, slabGrossKg: 580.83 },
            { slabNo: "17", slabWidth: 133.86, slabHeight: 76.38, slabCm: 3.0, slabSqft: 71.04, slabSqm: 6.6, slabQuantity: 1, slabNetKg: 558.71, slabGrossKg: 580.83 },
            { slabNo: "18", slabWidth: 133.86, slabHeight: 78.74, slabCm: 3.0, slabSqft: 73.19, slabSqm: 6.8, slabQuantity: 1, slabNetKg: 575.65, slabGrossKg: 580.85 },
          ],
        },
        {
          code: "169287TH",
          slabNumbers: ["19", "20", "21", "23", "22"],
          slabs: [
            { slabNo: "19", slabWidth: 133.86, slabHeight: 78.74, slabCm: 3.0, slabSqft: 73.19, slabSqm: 6.8, slabQuantity: 1, slabNetKg: 581.95, slabGrossKg: 584.0 },
            { slabNo: "20", slabWidth: 133.86, slabHeight: 78.74, slabCm: 3.0, slabSqft: 73.19, slabSqm: 6.8, slabQuantity: 1, slabNetKg: 581.95, slabGrossKg: 584.0 },
            { slabNo: "21", slabWidth: 133.86, slabHeight: 78.74, slabCm: 3.0, slabSqft: 73.19, slabSqm: 6.8, slabQuantity: 1, slabNetKg: 581.95, slabGrossKg: 584.0 },
            { slabNo: "23", slabWidth: 133.07, slabHeight: 72.05, slabCm: 3.0, slabSqft: 66.63, slabSqm: 6.19, slabQuantity: 1, slabNetKg: 529.75, slabGrossKg: 584.0 },
            { slabNo: "22", slabWidth: 133.86, slabHeight: 78.35, slabCm: 3.0, slabSqft: 72.87, slabSqm: 6.77, slabQuantity: 1, slabNetKg: 579.4, slabGrossKg: 584.0 },
          ],
        },
      ],
    },
    {
      materialOrderCode: "126.3.THRQTETAJPOL",
      description: "TAJ MAHAL - EXT-A - 3CM",
      quantityM2: 139.99,
      unitPricePerM2: 242.2,
      amountUsd: 33905.57,
      blockCode: "TH43058",
      bundles: [
        {
          code: "169445TH",
          slabNumbers: ["01", "02", "03", "04", "05", "06", "07"],
          slabs: [
            { slabNo: "01", slabWidth: 129.92, slabHeight: 74.8, slabCm: 3.0, slabSqft: 67.49, slabSqm: 6.27, slabQuantity: 1, slabNetKg: 508.67, slabGrossKg: 547.86 },
            { slabNo: "02", slabWidth: 129.92, slabHeight: 79.92, slabCm: 3.0, slabSqft: 72.12, slabSqm: 6.7, slabQuantity: 1, slabNetKg: 543.55, slabGrossKg: 547.86 },
            { slabNo: "03", slabWidth: 129.92, slabHeight: 79.92, slabCm: 3.0, slabSqft: 72.12, slabSqm: 6.7, slabQuantity: 1, slabNetKg: 543.55, slabGrossKg: 547.86 },
            { slabNo: "04", slabWidth: 129.92, slabHeight: 79.92, slabCm: 3.0, slabSqft: 72.12, slabSqm: 6.7, slabQuantity: 1, slabNetKg: 543.55, slabGrossKg: 547.86 },
            { slabNo: "05", slabWidth: 129.92, slabHeight: 79.92, slabCm: 3.0, slabSqft: 72.12, slabSqm: 6.7, slabQuantity: 1, slabNetKg: 543.55, slabGrossKg: 547.86 },
            { slabNo: "06", slabWidth: 129.92, slabHeight: 79.92, slabCm: 3.0, slabSqft: 72.12, slabSqm: 6.7, slabQuantity: 1, slabNetKg: 543.55, slabGrossKg: 547.86 },
            { slabNo: "07", slabWidth: 129.92, slabHeight: 79.92, slabCm: 3.0, slabSqft: 72.12, slabSqm: 6.7, slabQuantity: 1, slabNetKg: 543.58, slabGrossKg: 547.84 },
          ],
        },
        {
          code: "169446TH",
          slabNumbers: ["08", "09", "10", "11", "12", "13", "14"],
          slabs: [
            { slabNo: "08", slabWidth: 129.53, slabHeight: 79.92, slabCm: 3.0, slabSqft: 71.9, slabSqm: 6.68, slabQuantity: 1, slabNetKg: 544.29, slabGrossKg: 553.58 },
            { slabNo: "09", slabWidth: 129.53, slabHeight: 79.92, slabCm: 3.0, slabSqft: 71.9, slabSqm: 6.68, slabQuantity: 1, slabNetKg: 544.29, slabGrossKg: 553.58 },
            { slabNo: "10", slabWidth: 129.53, slabHeight: 79.92, slabCm: 3.0, slabSqft: 71.9, slabSqm: 6.68, slabQuantity: 1, slabNetKg: 544.29, slabGrossKg: 553.58 },
            { slabNo: "11", slabWidth: 129.53, slabHeight: 79.92, slabCm: 3.0, slabSqft: 71.9, slabSqm: 6.68, slabQuantity: 1, slabNetKg: 544.29, slabGrossKg: 553.58 },
            { slabNo: "12", slabWidth: 129.53, slabHeight: 79.92, slabCm: 3.0, slabSqft: 71.9, slabSqm: 6.68, slabQuantity: 1, slabNetKg: 544.29, slabGrossKg: 553.58 },
            { slabNo: "13", slabWidth: 129.53, slabHeight: 79.92, slabCm: 3.0, slabSqft: 71.9, slabSqm: 6.68, slabQuantity: 1, slabNetKg: 544.29, slabGrossKg: 553.58 },
            { slabNo: "14", slabWidth: 129.53, slabHeight: 79.92, slabCm: 3.0, slabSqft: 71.9, slabSqm: 6.68, slabQuantity: 1, slabNetKg: 544.26, slabGrossKg: 553.52 },
          ],
        },
        {
          code: "169447TH",
          slabNumbers: ["15", "16", "17", "18", "19", "20", "21"],
          slabs: [
            { slabNo: "15", slabWidth: 129.53, slabHeight: 79.92, slabCm: 3.0, slabSqft: 71.9, slabSqm: 6.68, slabQuantity: 1, slabNetKg: 540.0, slabGrossKg: 549.29 },
            { slabNo: "16", slabWidth: 129.53, slabHeight: 79.92, slabCm: 3.0, slabSqft: 71.9, slabSqm: 6.68, slabQuantity: 1, slabNetKg: 540.0, slabGrossKg: 549.29 },
            { slabNo: "17", slabWidth: 129.53, slabHeight: 79.92, slabCm: 3.0, slabSqft: 71.9, slabSqm: 6.68, slabQuantity: 1, slabNetKg: 540.0, slabGrossKg: 549.29 },
            { slabNo: "18", slabWidth: 129.53, slabHeight: 79.92, slabCm: 3.0, slabSqft: 71.9, slabSqm: 6.68, slabQuantity: 1, slabNetKg: 540.0, slabGrossKg: 549.29 },
            { slabNo: "19", slabWidth: 129.53, slabHeight: 79.92, slabCm: 3.0, slabSqft: 71.9, slabSqm: 6.68, slabQuantity: 1, slabNetKg: 540.0, slabGrossKg: 549.29 },
            { slabNo: "20", slabWidth: 129.53, slabHeight: 79.92, slabCm: 3.0, slabSqft: 71.9, slabSqm: 6.68, slabQuantity: 1, slabNetKg: 540.0, slabGrossKg: 549.29 },
            { slabNo: "21", slabWidth: 129.53, slabHeight: 79.92, slabCm: 3.0, slabSqft: 71.9, slabSqm: 6.68, slabQuantity: 1, slabNetKg: 540.0, slabGrossKg: 549.26 },
          ],
        },
      ],
    },
    {
      materialOrderCode: "126.1.THRQTEBELPOL",
      description: "BELLAGIO - EXT-A - 3CM",
      quantityM2: 32.23,
      unitPricePerM2: 150.7,
      amountUsd: 4857.06,
      blockCode: "TH42923",
      bundles: [
        {
          code: "169460TH",
          slabNumbers: ["06", "07", "08", "09", "10"],
          slabs: [
            { slabNo: "06", slabWidth: 130.31, slabHeight: 77.17, slabCm: 3.0, slabSqft: 69.86, slabSqm: 6.49, slabQuantity: 1, slabNetKg: 526.57, slabGrossKg: 539.19 },
            { slabNo: "07", slabWidth: 130.31, slabHeight: 76.77, slabCm: 3.0, slabSqft: 69.43, slabSqm: 6.45, slabQuantity: 1, slabNetKg: 523.32, slabGrossKg: 536.53 },
            { slabNo: "08", slabWidth: 130.31, slabHeight: 76.77, slabCm: 3.0, slabSqft: 69.43, slabSqm: 6.45, slabQuantity: 1, slabNetKg: 523.32, slabGrossKg: 536.53 },
            { slabNo: "09", slabWidth: 130.31, slabHeight: 76.38, slabCm: 3.0, slabSqft: 69.1, slabSqm: 6.42, slabQuantity: 1, slabNetKg: 520.89, slabGrossKg: 533.87 },
            { slabNo: "10", slabWidth: 130.31, slabHeight: 76.38, slabCm: 3.0, slabSqft: 69.1, slabSqm: 6.42, slabQuantity: 1, slabNetKg: 520.9, slabGrossKg: 533.88 },
          ],
        },
      ],
    },
    {
      materialOrderCode: "126.1.THRQTEBELHON",
      description: "BELLAGIO - HND - EXT-A - 3CM",
      quantityM2: 32.45,
      unitPricePerM2: 150.7,
      amountUsd: 4890.22,
      blockCode: "TH42923R",
      bundles: [
        {
          code: "169459TH",
          slabNumbers: ["05", "04", "03", "02", "01"],
          slabs: [
            { slabNo: "05", slabWidth: 130.31, slabHeight: 77.17, slabCm: 3.0, slabSqft: 69.86, slabSqm: 6.49, slabQuantity: 1, slabNetKg: 523.0, slabGrossKg: 536.0 },
            { slabNo: "04", slabWidth: 130.31, slabHeight: 77.17, slabCm: 3.0, slabSqft: 69.86, slabSqm: 6.49, slabQuantity: 1, slabNetKg: 523.0, slabGrossKg: 536.0 },
            { slabNo: "03", slabWidth: 130.31, slabHeight: 77.17, slabCm: 3.0, slabSqft: 69.86, slabSqm: 6.49, slabQuantity: 1, slabNetKg: 523.0, slabGrossKg: 536.0 },
            { slabNo: "02", slabWidth: 130.31, slabHeight: 77.17, slabCm: 3.0, slabSqft: 69.86, slabSqm: 6.49, slabQuantity: 1, slabNetKg: 523.0, slabGrossKg: 536.0 },
            { slabNo: "01", slabWidth: 130.31, slabHeight: 77.17, slabCm: 3.0, slabSqft: 69.86, slabSqm: 6.49, slabQuantity: 1, slabNetKg: 523.0, slabGrossKg: 536.0 },
          ],
        },
      ],
    },
  ],
} as const;

const packingListMaterialOrder = [
  "126.1.THRQTEBELPOL",
  "126.1.THRQTEBELHON",
  "126.2.THRGRABLDLTH",
  "126.3.THRQTETAJPOL",
];
const packingListMaterials = packingListMaterialOrder.map((code) =>
  canonicalSupplierInvoice.materials.find((material) => material.materialOrderCode === code)!,
);

export const canonicalSupplierPackingList = {
  invoiceNumber: "TH-0236/25",
  containerNumber: "FCIU 638409-5",
  packingListNumber: null,
  summary: "Seven crates and 42 slabs for invoice TH-0236/25.",
  totals: { bundleCount: 7, slabCount: 42 },
  slabItems: packingListMaterials.flatMap((material) =>
    material.bundles.flatMap((bundle) =>
      bundle.slabs.map((slab) => ({
        supplierSlabNumber: slab.slabNo,
        materialOrderCode: material.materialOrderCode,
        supplierBundleCode: bundle.code,
        supplierBlockCode: material.blockCode,
        productDescription: material.description,
        slabWidth: slab.slabWidth,
        slabHeight: slab.slabHeight,
        slabCm: slab.slabCm,
        slabSqft: slab.slabSqft,
        slabSqm: slab.slabSqm,
        slabQuantity: slab.slabQuantity,
        slabNetKg: slab.slabNetKg,
        slabGrossKg: slab.slabGrossKg,
      })),
    ),
  ),
} as const;
