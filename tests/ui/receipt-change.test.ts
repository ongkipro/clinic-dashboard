// A cash receipt adds up: the cash handed over, the change, the amount paid (AGY look test of 25 December: "Tunai Rp3.000.000, Kembalian Rp50.000").
import { expect, it } from "vitest";
import { changeLines } from "../../src/app/(app)/kasir/struk/correction";

const pay = (method: "cash" | "qris", amount: number, change: number | null) => ({ seq: 1, method, amount, change });

it("names the cash received and the change under the frozen text, only when change was given", () => {
  expect(changeLines({ payments: [pay("cash", 3_000_000, 50_000)] })).toEqual(["", "Uang diterima Rp3.050.000", "Kembalian Rp50.000"]);
  expect(changeLines({ payments: [pay("qris", 100_000, null), pay("cash", 185_000, 15_000)] })).toEqual(["", "Uang diterima Rp200.000", "Kembalian Rp15.000"]);
  expect(changeLines({ is_simulated: true, payments: [pay("cash", 3_000_000, 50_000)] })).toEqual([]); // a simulation took no cash
  expect(changeLines({ payments: [pay("cash", 200_000, 0), pay("qris", 1, null)] })).toEqual([]);
});
