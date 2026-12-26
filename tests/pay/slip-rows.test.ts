// The rows of a pay slip add up to what was paid (PF-2). Pure.
import { describe, expect, it } from "vitest";
import { payRows } from "../../src/app/(app)/staf/bayaran/slip-rows";
import type { Sums } from "../../src/modules/pay/pay";

const sums = (x: Partial<Sums>): Sums => ({ staff_id: "s", shifts: 0, seat: 0, seat_paid: 0, correction: 0, bonus: 0, addition: 0, deduction: 0, tax: 0, earned: 0, commission: 0, withheld: 0, total: 0, typed: false, waits: false, ...x });
const item = (kind: "bonus" | "addition" | "deduction" | "tax", amount: number) => ({ id: kind, kind, amount, reason: "Uji coba", branch: "Kemang", by: "Fitri", at: "2026-12-01T00:00:00Z" });
const month = (m: string) => m;
const adds = (rows: ReturnType<typeof payRows>) => {
  const total = rows.at(-1)!;
  expect(total).toMatchObject({ label: "Dibayarkan", total: true });
  expect(rows.slice(0, -1).reduce((n, r) => n + r.amount, 0)).toBe(total.amount);
};

describe("pay slip rows", () => {
  it("adds uang duduk, a correction, every typed kind and the commission after its tax", () => {
    const rows = payRows({ sums: sums({ shifts: 4, seat: 600_000, seat_paid: 600_000, correction: -150_000, bonus: 200_000, addition: 50_000, deduction: 25_000, tax: 10_000, earned: 1_000_000, commission: 1_000_000, withheld: 50_000, total: 1_615_000 }),
      corrections: [{ period: "2026-10", paid: -150_000 }], items: [item("bonus", 200_000), item("addition", 50_000), item("deduction", 25_000), item("tax", 10_000)], batch_apart: false }, month);
    adds(rows);
    expect(rows.map((r) => r.label)).toContain("Uang duduk (4 kali hadir)");
  });
  it("shows what the commission already covers when the higher of the two is paid", () => {
    const rows = payRows({ sums: sums({ shifts: 5, seat: 500_000, seat_paid: 200_000, earned: 300_000, commission: 300_000, total: 500_000 }), corrections: [], items: [], batch_apart: false }, month);
    adds(rows);
    expect(rows[1]).toEqual({ label: "Sudah tercakup komisi, dibayar yang lebih besar", amount: -300_000 });
  });
  it("leaves out a commission that was paid apart", () => {
    const rows = payRows({ sums: sums({ shifts: 1, seat: 100_000, seat_paid: 100_000, earned: 900_000, commission: 900_000, total: 100_000 }), corrections: [], items: [], batch_apart: true }, month);
    adds(rows);
    expect(rows.map((r) => r.label)).not.toContain("Komisi");
  });
});
