// A cash receipt adds up: the cash handed over, the change, the amount paid (AGY look test of 25 December: "Tunai Rp3.000.000, Kembalian Rp50.000").
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { changeLines, noProof, simulatedLines } from "../../src/app/(app)/kasir/struk/correction";

const pay = (method: "cash" | "qris", amount: number, change: number | null) => ({ seq: 1, method, amount, change });

it("names the cash received and the change under the frozen text, only when change was given", () => {
  expect(changeLines({ payments: [pay("cash", 3_000_000, 50_000)] })).toEqual(["", "Uang diterima Rp3.050.000", "Kembalian Rp50.000"]);
  expect(changeLines({ payments: [pay("qris", 100_000, null), pay("cash", 185_000, 15_000)] })).toEqual(["", "Uang diterima Rp200.000", "Kembalian Rp15.000"]);
  expect(changeLines({ is_simulated: true, payments: [pay("cash", 3_000_000, 50_000)] })).toEqual([]); // a simulation took no cash
  expect(changeLines({ payments: [pay("cash", 200_000, 0), pay("qris", 1, null)] })).toEqual([]);
});
it("a simulated receipt says under its total that no money came in, and is no proof of payment; a real one is left alone", () => {
  expect(simulatedLines({ is_simulated: true })).toEqual(["", "Pembayaran simulasi. Uangnya belum diterima.", "Struk ini bukan bukti pembayaran."]);
  expect(simulatedLines({ is_simulated: false })).toEqual([]);
  expect([noProof({ is_simulated: true } as never), noProof({ cancel: { state: "approved" } } as never), noProof({ cancel: { state: "pending" } } as never), noProof({} as never)]).toEqual([true, true, false, false]);
  // the screen and the PDF put the same lines together
  const order = /cancelLines\(r, tz\), \.\.\.receiptLines\(r\.body, noProof\(r\)\), \.\.\.simulatedLines\(r\), \.\.\.changeLines\(r\), \.\.\.correctionLines\(r, tz\)/;
  for (const f of ["page.tsx", "pdf/route.ts"]) expect(readFileSync(join(import.meta.dirname, "../../src/app/(app)/kasir/struk/[receiptId]", f), "utf8")).toMatch(order);
});
