import { format } from "date-fns";
export const usd = (n: number | null | undefined) => n == null ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
export const usd0 = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
export const when = (s: string | null | undefined) => { if (!s) return "—"; try { return format(new Date(s), "MMM d, HH:mm"); } catch { return s; } };
export const day = (s: string | null | undefined) => { if (!s) return "—"; try { return format(new Date(s), "MMM d, yyyy"); } catch { return s; } };
export const PHASES = [
  { id: 0, name: "Transit", long: "0 · En Route", hue: "200 22% 40%" },
  { id: 1, name: "Houston", long: "1 · Houston", hue: "42 58% 44%" },
  { id: 2, name: "TCF Showroom", long: "2 · TCF", hue: "174 42% 30%" },
  { id: 3, name: "Sold / Closed", long: "3 · Sold", hue: "14 62% 50%" },
];
export const phaseOf = (wh: number) => PHASES[wh] ?? PHASES[0];
export const errMsg = (e: unknown) => { const x = e as { data?: { error?: string; message?: string }; message?: string }; return x?.data?.error ?? x?.data?.message ?? x?.message ?? "Request failed"; };
