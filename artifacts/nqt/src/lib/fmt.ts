import { format } from "date-fns";
export const usd = (n: number | null | undefined) => n == null ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
export const usd0 = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
export const when = (s: string | null | undefined) => { if (!s) return "—"; try { return format(new Date(s), "MMM d, HH:mm"); } catch { return s; } };
export const day = (s: string | null | undefined) => { if (!s) return "—"; try { return format(new Date(s), "MMM d, yyyy"); } catch { return s; } };
export const PHASES = [
  { id: 0, name: "Transit", long: "0 · En Route", hue: "217 91% 55%" },
  { id: 1, name: "Site 1 Warehouse", long: "1 · Site 1", hue: "160 60% 38%" },
  { id: 2, name: "Site 2 Showroom", long: "2 · Site 2", hue: "221 39% 15%" },
  { id: 3, name: "Sold / Closed", long: "3 · Sold", hue: "25 90% 50%" },
];
export const phaseOf = (wh: number) => PHASES[wh] ?? PHASES[0];
export const errMsg = (e: unknown) => { const x = e as { data?: { error?: string; message?: string }; message?: string }; return x?.data?.error ?? x?.data?.message ?? x?.message ?? "Request failed"; };
