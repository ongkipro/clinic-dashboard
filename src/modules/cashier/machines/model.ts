// EDC machines and QRIS stickers as the pages need them (MF-7). Pure: read by the browser too.
export type MachineKind = "edc" | "qris" | "paylater" | "voucher";
export type Machine = { id: string; kind: MachineKind; branch_id: string | null; branch: string | null; name: string; bank: string | null; usual_days: number | null; fee_percent: number | null; active: boolean };
export const MACHINE_KIND: Record<MachineKind, string> = { edc: "Mesin EDC", qris: "QRIS", paylater: "Paylater", voucher: "Voucher platform" };
/** The kind of machine a way of paying belongs to; undefined: it has none (cash, transfer, online QRIS). */
export const kindOf = (method: string): MachineKind | undefined => ({ edc: "edc", qris_manual: "qris", paylater: "paylater", voucher: "voucher" } as const)[method as "edc"];

/** What a provider still has to pay, per day of payment. late: older than the usual days of that machine or provider. */
export type OpenDay = { branch_id: string; method: string; machine_id: string | null; day: string; amount: number; age: number; late: boolean };
export type OpenGroup = { key: string; branch_id: string; method: string; machine_id: string | null; amount: number; late: number; oldest: number; days: OpenDay[] };
/** One row per branch, way of paying and machine; the oldest money first. */
export function openGroups(days: OpenDay[]): OpenGroup[] {
  const by = new Map<string, OpenGroup>();
  for (const d of days) {
    const key = `${d.branch_id}:${d.method}:${d.machine_id ?? ""}`;
    const g = by.get(key) ?? { key, branch_id: d.branch_id, method: d.method, machine_id: d.machine_id, amount: 0, late: 0, oldest: 0, days: [] };
    g.amount += Number(d.amount); if (d.late) g.late += Number(d.amount);
    g.oldest = Math.max(g.oldest, d.age); g.days.push(d); by.set(key, g);
  }
  return [...by.values()].sort((a, b) => Number(b.late > 0) - Number(a.late > 0) || b.oldest - a.oldest);
}
/** A fee far from the usual one asks for a look and blocks nothing: more than a fifth of the usual fee and more than Rp1.000 off. */
export function feeIsOdd(gross: number, fee: number, percent: number | null | undefined) {
  if (percent == null || gross <= 0) return false;
  const usual = (gross * Number(percent)) / 100, off = Math.abs(fee - usual);
  return off > 1000 && off > usual / 5;
}
/** seq of each tender of a bill: the database writes a voucher first (0529). */
export function seqOf(tenders: { method: string }[]) {
  const order = tenders.map((t, i) => ({ i, late: t.method === "voucher" ? 0 : 1 })).sort((a, b) => a.late - b.late || a.i - b.i);
  return tenders.map((_, i) => order.findIndex((o) => o.i === i) + 1);
}
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** The machine a payment form names; "" for a way of paying without one and for "Belum tahu". */
export function machineOf(f: FormData, method: string, prefix = "") {
  const v = f.get(`${prefix}machine`);
  return (method === "edc" || method === "qris_manual") && typeof v === "string" && ID.test(v) ? v : "";
}
/** Cocokkan Mesin: no slip yet, or money came after it. */
export const slipDue = (m: { amount: number; slip: { expected: number } | null }) => (m.slip === null ? Number(m.amount) !== 0 : Number(m.slip.expected) !== Number(m.amount));
export const slipsMissing = (d: { can_note: boolean; machines: Parameters<typeof slipDue>[0][] }) => (d.can_note ? d.machines.filter(slipDue).length : 0);
