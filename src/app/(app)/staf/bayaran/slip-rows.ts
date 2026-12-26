// The rows of a pay slip in the order they add up to what was paid. Pure: tests/pay/slip-rows.test.ts holds the sums.
import type { PaySlip } from "../../../../modules/pay/pay";

export type PayRow = { label: string; amount: number; total?: boolean };
const NAME = { bonus: "Bonus", addition: "Tambahan", deduction: "Potongan", tax: "Pajak dipotong" } as const;
export function payRows(s: Pick<PaySlip, "sums" | "corrections" | "items" | "batch_apart">, month: (key: string) => string): PayRow[] {
  const x = s.sums;
  const commission = s.batch_apart ? 0 : x.commission - x.withheld;
  return [
    ...(x.seat !== 0 ? [{ label: `Uang duduk (${x.shifts} kali hadir)`, amount: x.seat }] : []),
    ...(x.seat_paid !== x.seat ? [{ label: "Sudah tercakup komisi, dibayar yang lebih besar", amount: x.seat_paid - x.seat }] : []),
    ...s.corrections.map((c) => ({ label: `Koreksi uang duduk ${month(c.period)}`, amount: c.paid })),
    ...s.items.map((i) => ({ label: `${NAME[i.kind]}: ${i.reason}`, amount: i.kind === "deduction" || i.kind === "tax" ? -i.amount : i.amount })),
    ...(commission !== 0 ? [{ label: "Komisi", amount: commission }] : []),
    { label: "Dibayarkan", amount: x.total, total: true },
  ];
}
