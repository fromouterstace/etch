import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Warehouse from "./warehouse";

// Self-contained panels inside the drawer with their own data needs; not part of the rules tested here.
vi.mock("@/components/order-cost-basis-card", () => ({ OrderCostBasisCard: () => null }));
vi.mock("@/components/bundle-photo-assignment", () => ({ BundlePhotoAssignment: () => null }));

const posts: Array<{ url: string; body: Record<string, unknown> }> = [];

const slab = (id: number, slabSeq: number, denCode: string, movementStage: number) => ({
  id, bundleId: 7, containerId: 3, slabSeq, denCode, movementStage, whId: Number(denCode[0]), status: 1,
  qbrSlabId: `126.1.THRQTEBELPOL.1.${slabSeq}`, birthstoneCode: "THRQTEBELPOL", speciesName: "Bellagio",
  finishName: "Polished", stageLabel: "Test stage", sqFt: 61.67, activeQuoteId: null,
});

const bundle = (denCode: string, movementStage: number) => ({
  id: 7, containerId: 3, bundleSeq: 1, denCode, movementStage, whId: Number(denCode[0]), slabCount: 2,
  qbrBundleId: "126.1.THRQTEBELPOL.1", birthstoneCode: "THRQTEBELPOL", totalSqFt: 123.34,
});

const order = (stage: number) => ({
  id: 11, orderCode: "126.7.THR", stage, stageLabel: "Test stage", supplierCode: "THR", supplierName: "Thor",
  vendorInvoiceNumber: "TH-0236/25", totalCrates: 1, totalSlabs: 2, packingListMapped: false,
  containerNumber: null, physicalContainerRowId: 5,
  materials: [{ id: 3, materialOrderCode: "THRQTEBELPOL", speciesName: "Bellagio", finishName: "Polished", crateCount: 1, slabCount: 2 }],
});

const slot = (denCode: string, contents: { slabs?: unknown[]; orders?: unknown[] }) => ({
  denCode, whId: Number(denCode[0]), label: denCode, isVirtual: false,
  slabs: contents.slabs ?? [], slabCount: contents.slabs?.length ?? 0,
  orders: contents.orders ?? [], orderCount: contents.orders?.length ?? 0,
});

/** Serves the drawer's data from memory and records every write the screen sends. */
function serve(slots: unknown[], bundles: unknown[] = []) {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (init?.method === "POST") {
      posts.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      return Response.json({ denCode: "1.0.1" });
    }
    if (url.includes("/api/dens/map")) return Response.json({ warehouses: [], slots });
    if (url.includes("/api/bundles")) return Response.json(bundles);
    if (url.includes("/api/settings/facilities")) return Response.json({ facilities: [] });
    return Response.json([]);
  });
}

async function openDen(code: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Warehouse />
    </QueryClientProvider>,
  );
  await screen.findByTestId(`den-cell-${code}`);
  // Re-read the cell until it carries data, because the grid redraws while its queries settle.
  await waitFor(() => expect(screen.getByTestId(`den-cell-${code}`).textContent).toMatch(/[1-9]\d* (bundles?|slabs?|orders?)$/));
  fireEvent.click(screen.getByTestId(`den-cell-${code}`));
}

beforeEach(() => {
  posts.length = 0;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("asks for the supplier packing list instead of advancing an unmapped order at 1.0.1", async () => {
  serve([slot("1.0.1", { orders: [order(6)] })]);
  await openDen("1.0.1");

  expect(await screen.findByTestId("button-ingest-packing-list-11")).toBeTruthy();
  expect(screen.queryByTestId("button-advance-order-11")).toBeNull();
});

it("unpacks an order at 1.0.0 only after the invoice review is confirmed", async () => {
  serve([slot("1.0.0", { orders: [order(5)] })]);
  await openDen("1.0.0");
  const advance = await screen.findByTestId<HTMLButtonElement>("button-advance-order-11");
  expect(advance.disabled).toBe(true);

  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(advance);

  await waitFor(() => expect(posts[0]?.body).toMatchObject({ invoiceReviewConfirmed: true }));
  expect(posts[0]?.url).toContain("/api/physical-containers/5/advance");
});

it("shows bundles without parent order cards in 1.0.2, with the move button off until a Den is chosen", async () => {
  serve([slot("1.0.2", { slabs: [slab(1, 1, "1.0.2", 7)], orders: [order(7)] })], [bundle("1.0.2", 7)]);
  await openDen("1.0.2");

  const move = await screen.findByTestId<HTMLButtonElement>("button-move-bundle-7");
  expect(move.disabled).toBe(true);
  expect(screen.queryByText("Order 126.7.THR")).toBeNull();
});

it("nests a bundle's slabs in slab-number order and accepts it from 2.0.0 into 2.0.1", async () => {
  serve([slot("2.0.0", { slabs: [slab(2, 2, "2.0.0", 12), slab(1, 1, "2.0.0", 12)] })], [bundle("2.0.0", 12)]);
  await openDen("2.0.0");
  const accept = await screen.findByTestId("button-accept-bundle-7");
  const nested = screen.getAllByTestId(/^link-den-slab-/).map((row) => row.dataset.testid);
  expect(nested).toEqual(["link-den-slab-1", "link-den-slab-2"]);

  fireEvent.click(accept);

  await waitFor(() => expect(posts[0]?.body).toMatchObject({ targetStage: 13 }));
  expect(posts[0]?.url).toContain("/api/bundles/7/advance");
});

it("shows individual slab cards in 2.0.2 with the move button off until a Den is chosen", async () => {
  serve([slot("2.0.2", { slabs: [slab(1, 1, "2.0.2", 14)] })], [bundle("2.0.2", 14)]);
  await openDen("2.0.2");

  const move = await screen.findByTestId<HTMLButtonElement>("button-move-slab-1");
  expect(move.disabled).toBe(true);
  expect(screen.queryByTestId("den-bundle-7")).toBeNull();
});
