/**
 * Transcribed from the attached TH0236-25 invoice and packing-list PDFs.
 * Material-order and etch bundle IDs are stable test IDs; supplier IDs, codes,
 * row counts, quantities, and invoice identity come from the source documents.
 */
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
      bundles: [{ code: "169286TH", slabNumbers: ["13", "14", "15", "16", "17", "18"] },
        { code: "169287TH", slabNumbers: ["19", "20", "21", "22", "23"] }],
    },
    {
      materialOrderCode: "126.3.THRQTETAJPOL",
      description: "TAJ MAHAL - EXT-A - 3CM",
      quantityM2: 139.99,
      unitPricePerM2: 242.2,
      amountUsd: 33905.57,
      blockCode: "TH43058",
      bundles: [
        { code: "169445TH", slabNumbers: ["01", "02", "03", "04", "05", "06", "07"] },
        { code: "169446TH", slabNumbers: ["08", "09", "10", "11", "12", "13", "14"] },
        { code: "169447TH", slabNumbers: ["15", "16", "17", "18", "19", "20", "21"] },
      ],
    },
    {
      materialOrderCode: "126.1.THRQTEBELPOL",
      description: "BELLAGIO - EXT-A - 3CM",
      quantityM2: 32.23,
      unitPricePerM2: 150.7,
      amountUsd: 4857.06,
      blockCode: "TH42923",
      bundles: [{ code: "169460TH", slabNumbers: ["06", "07", "08", "09", "10"] }],
    },
    {
      materialOrderCode: "126.1.THRQTEBELHON",
      description: "BELLAGIO - HND - EXT-A - 3CM",
      quantityM2: 32.45,
      unitPricePerM2: 150.7,
      amountUsd: 4890.22,
      blockCode: "TH42923R",
      bundles: [{ code: "169459TH", slabNumbers: ["05", "04", "03", "02", "01"] }],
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
      bundle.slabNumbers.map((supplierSlabNumber) => ({
        supplierSlabNumber,
        materialOrderCode: material.materialOrderCode,
        supplierBundleCode: bundle.code,
        supplierBlockCode: material.blockCode,
        productDescription: material.description,
      })),
    ),
  ),
} as const;
