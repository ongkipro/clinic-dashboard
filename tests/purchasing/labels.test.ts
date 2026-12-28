// Pembelian labels: what the pages say when Kirim Transfer cannot open, which lines still wait for goods, and the address a saved form leaves for.
import { expect, it } from "vitest";
import { daysTo, openLines, poBadges, SAVED, SEGMENTS, transferBlock, withOk } from "../../src/app/(app)/pembelian/labels";
import { invoiceTotals } from "../../src/app/(app)/pembelian/utang/totals";

it("Kirim Transfer says why it cannot open: no destination before no stock", () => {
  expect(transferBlock(0, 0)).toMatch(/Hanya ada satu cabang/);
  expect(transferBlock(2, 0)).toMatch(/Belum ada stok/);
  expect(transferBlock(2, 1)).toBeNull();
});
it("one page alone gets no tab row: finance has Utang only", () => {
  expect(SEGMENTS("finance", "utang")).toEqual([]);
  expect(SEGMENTS("manager", "utang").map((t) => t.label)).toEqual(["PO", "Penerimaan", "Transfer", "Retur", "Pemasok", "Utang"]);
  expect(SEGMENTS("purchasing", "po").map((t) => t.label)).toEqual(["PO", "Penerimaan"]); // the rest is in the shared tab bar
  for (const r of ["manager", "purchasing", "pharmacist"]) expect(SEGMENTS(r, "transfer"), r).toEqual([]); // Transfer is in that bar: no second bar repeats it
});
it("only a sent PO waits for goods, on its active lines not received in full", () => {
  const line = (id: string, received: number, active = true) => ({ id, item_id: id, name: id, unit: "pcs", ordered: 10, received, active });
  const po = (state: string) => ({ state, lines: [line("a", 0), line("b", 10), line("c", 4), line("d", 0, false)] }) as never;
  expect(openLines(po("sent")).map((l) => l.id)).toEqual(["a", "c"]);
  expect(openLines(po("partially_received")).map((l) => l.id)).toEqual(["a", "c"]);
  for (const s of ["draft", "received", "cancelled"]) expect(openLines(po(s))).toEqual([]);
});
it("a saved form's address keeps the branch it had", () => {
  expect(withOk("/pembelian/retur", "retur")).toBe("/pembelian/retur?ok=retur");
  expect(withOk("/pembelian/retur?cabang=x", "retur")).toBe("/pembelian/retur?cabang=x&ok=retur");
  for (const k of Object.values(SAVED)) expect(k).toMatch(/\.$/);
});

it("Catat Faktur: Rp100.000 above the receipts is shown before saving; an emptied amount counts as nothing", () => {
  const rows = [{ receipt_id: "a", grni: 500_000 }, { receipt_id: "b", grni: 200_000 }];
  expect(invoiceTotals(rows, {})).toEqual({ received: 700_000, invoice: 700_000, difference: 0 });
  expect(invoiceTotals(rows, { a: "600.000" })).toEqual({ received: 700_000, invoice: 800_000, difference: 100_000 });
  expect(invoiceTotals(rows, { b: "" }).difference).toBe(-200_000);
  expect(invoiceTotals(rows, {}, 77_000)).toEqual({ received: 700_000, invoice: 777_000, difference: 0 }); // 0256: VAT under the lines is no price difference
});
it("daysTo counts whole days", () => { expect([daysTo("2026-12-31", "2027-01-30"), daysTo("2027-01-02", "2027-01-01")]).toEqual([30, -1]); });
it("a PO in the list has one word for its state: an approved draft is ready to send, a sent one no longer says who approved", () => {
  const a = (state?: string) => ({ needed: true, request: state ? { state } : null }) as never;
  const words = (state: string, x?: never) => poBadges({ state } as never, x).map((b) => b.label);
  expect(words("draft", a("approved"))).toEqual(["Draf, siap dikirim"]);
  expect(words("sent", a("approved"))).toEqual(["Terkirim"]);
  expect(words("draft", a("pending"))).toEqual(["Draf", "Menunggu Owner"]);
  expect(words("draft", a())).toEqual(["Draf", "Perlu persetujuan Owner"]);
  expect(words("draft")).toEqual(["Draf"]);
});
