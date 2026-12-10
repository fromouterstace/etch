export type Zone = { name: string; codes: string[] };
export type Facility = { id: number; code: string; name: string; zones: Zone[] };
const range = (p: string, n: number) => Array.from({ length: n }, (_, i) => p + i);
export const FACILITIES: Facility[] = [
  { id: 0, code: "OTW", name: "OTW - On The Way", zones: [{ name: "Zone 0", codes: range("0.0.", 7) }] },
  { id: 1, code: "HOU", name: "HOU - Houston Facility", zones: [{ name: "Zone 0", codes: range("1.0.", 3) }, { name: "Zone 1", codes: range("1.1.", 10) }, { name: "Zone 2", codes: range("1.2.", 10) }, { name: "Zone 3", codes: range("1.3.", 10) }] },
  { id: 2, code: "TCF", name: "TCF - TCF Facility", zones: [{ name: "Zone 0", codes: range("2.0.", 3) }, ...Array.from({ length: 10 }, (_, z) => ({ name: "Zone " + (z + 1), codes: range("2." + (z + 1) + ".", 10) }))] },
  { id: 3, code: "SOLD", name: "Post-Sale", zones: [{ name: "Zone 0", codes: ["3.0.0", "3.0.1"] }] },
];
export const denCountFor = (wh: number) => (FACILITIES[wh]?.zones ?? []).reduce((a, z) => a + z.codes.length, 0);
