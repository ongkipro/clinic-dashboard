// The rows of a commission slip, in the order they add up. Pure: tests/ui/komisi-pages.test.ts holds the sums.
import type { Slip, TaxMethod } from "../../../modules/commission/commission";
import { rp } from "./labels";

// 0349: how the difference was settled; more: tax was withheld too little
export const SETTLED: Record<TaxMethod, (more: boolean) => string> = {
  transfer: (more) => (more ? "dikembalikan lewat transfer" : "dibayarkan lewat transfer"), petty_cash: (more) => (more ? "dikembalikan tunai" : "dibayarkan tunai"),
  salary: (more) => (more ? "dipotong dari gaji" : "ditambahkan ke gaji"), clinic: () => "ditanggung klinik",
};
const date = (d: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
export type SlipRow = { label: string; amount: number; total?: boolean };
export function slipRows(s: Slip, type: Record<string, string>, month: (key: string) => string): SlipRow[] {
  const n = (v: number | null) => Number(v ?? 0);
  const less = (v: number | null) => (n(v) === 0 ? 0 : -n(v));
  const months = s.recovered_months.map((m) => m.month).filter((m): m is string => m !== null).map(month);
  const rest: SlipRow[] = s.recovered === null
    // a batch from before 0269
    ? [{ label: "Penyesuaian", amount: n(s.adjustments) }, { label: "Bawaan bulan lalu", amount: less(s.carry_forward_in) }, { label: "Dibawa ke bulan berikutnya", amount: n(s.carry_forward_out) }]
    : [{ label: "Penurunan karena refund atau koreksi", amount: less(s.lowered) }, { label: `Potongan utang lama${months.length > 0 ? ` (komisi yang dibayar ${months.join(", ")})` : ""}`, amount: less(s.recovered) }];
  return [
    ...s.types.map((t) => ({ label: `Komisi ${type[t.type] ?? "lain"} (${t.count})`, amount: n(t.amount) })),
    ...(s.types.length === 1 ? [] : [{ label: "Jumlah komisi", amount: n(s.gross), total: true }]),
    ...rest.filter((r) => r.amount !== 0),
    { label: s.withheld === null ? "Dibayarkan" : "Jumlah sebelum pajak", amount: n(s.net_payable), total: true },
    ...(s.withheld === null ? [] : [{ label: "Pajak dipotong", amount: less(s.withheld) }, { label: "Diterima", amount: n(s.net_payable) - n(s.withheld), total: true }]),
    // what the clinic bears takes nothing from the person, so its amount stands in the words
    ...(s.tax_corrections ?? []).map((c) => (c.method === "clinic" ? { label: `Koreksi pajak ${date(c.on)} ${rp(n(c.amount))}, ${SETTLED.clinic(true)}`, amount: 0 }
      : { label: `Koreksi pajak ${date(c.on)}, ${SETTLED[c.method](n(c.amount) > 0)}`, amount: less(c.amount) })),
  ];
}
