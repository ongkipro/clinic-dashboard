// P03 (rulebook 26 and 27) at the desk: what the visit's bill starts with, the words of a waiting medicine, the visit's next step, and the months of Sampel.
import { createElement as h } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { monthChips, monthName, shiftMonth } from "../../src/app/(app)/stok/sampel/model";
import { firstRows, waitingRows } from "../../src/app/(app)/kasir/visit-lines";
import { nextOf } from "../../src/app/(app)/kasir/visit-next";
import type { VisitLines, VisitProduct } from "../../src/modules/cashier/kasir/kasir";
import type { RenderedContext } from "../../src/modules/org/context/context";

vi.mock("../../src/app/(app)/kasir/actions", () => ({ declineProductAction: async () => ({}) }));
const { LaterBills, productState, StoppedProducts, VisitProducts } = await import("../../src/app/(app)/kasir/visit-products");

const p = (o: Partial<VisitProduct> = {}): VisitProduct => ({
  dispensing_id: "d1", item_id: "i1", name: "Krim Malam", source: "prescription", selection_item_id: null, quantity: 1, open: 1, handed: false, price: 95_000, state: "unbilled", cause: null, ...o,
});
const line = (o: Partial<VisitLines["lines"][number]>): VisitLines["lines"][number] =>
  ({ item_id: "s1", name: "Facial", kind: "service", price: 500_000, quantity: 1, selection_item_id: null, billed: false, session: false, ...o }) as VisitLines["lines"][number];

describe("what a bill starts with", () => {
  it("a medicine goes whole with its link; a chosen product keeps its link only when nothing of it is billed yet", () => {
    expect(waitingRows([p({ quantity: 2, open: 2 })])).toEqual([{ item_id: "i1", name: "Krim Malam", price: 95_000, kind: "product", quantity: 2, dispensing_id: "d1" }]);
    expect(waitingRows([p({ source: "selection", selection_item_id: "x1", quantity: 2, open: 2 })])).toEqual([{ item_id: "i1", name: "Krim Malam", price: 95_000, kind: "product", quantity: 2, selection_item_id: "x1" }]);
    expect(waitingRows([p({ source: "selection", selection_item_id: "x1", quantity: 2, open: 1 })])).toEqual([{ item_id: "i1", name: "Krim Malam", price: 95_000, kind: "product", quantity: 1 }]);
    // a broken quantity has no row a line can bill exactly, so the line names the waiting product itself
    expect(waitingRows([p({ source: "selection", quantity: 2, open: 2 })])[0]).toMatchObject({ dispensing_id: "d1" });
  });
  it("billed, declined, free and unpriced items are never put on a bill", () => {
    expect(waitingRows([p({ state: "billed", open: 0 }), p({ state: "declined" }), p({ state: "covered", open: 0 }), p({ price: null })])).toEqual([]);
  });
  it("the first bill: treatments of the choice, then each waiting product once; a reserved session and a declined product stay out", () => {
    const lines = [line({}), line({ item_id: "s2", session: true }), line({ item_id: "i2", name: "Serum", kind: "product", selection_item_id: "x2" }), line({ item_id: "i3", name: "Toner", kind: "product", selection_item_id: "x3" }),
      line({ item_id: "i4", name: "Tanpa stok", kind: "product" })];
    const products = [p({ item_id: "i2", name: "Serum", source: "selection", selection_item_id: "x2" }), p({ item_id: "i3", name: "Toner", source: "selection", selection_item_id: "x3", state: "declined" }), p()];
    lines.push(line({ item_id: "i5", name: "Dibatalkan apoteker", kind: "product", selection_item_id: "x5", dropped: true }));
    expect(firstRows({ lines, products }).map((r) => [r.name, r.selection_item_id ?? null, r.dispensing_id ?? null])).toEqual([["Facial", null, null], ["Tanpa stok", null, null], ["Serum", "x2", null], ["Krim Malam", null, "d1"]]);
  });
});

describe("Produk dan obat at the cashier", () => {
  const ctx = {} as RenderedContext;
  it("says the state in plain words", () => {
    expect([p(), p({ price: null }), p({ handed: true }), p({ quantity: 2 }), p({ state: "billed" }), p({ state: "billed", handed: true }), p({ state: "declined" }), p({ state: "covered" })].map((x) => productState(x).label))
      .toEqual(["Belum ditagih", "Harga belum diisi", "Sudah diserahkan, belum ditagih", "1 belum ditagih", "Sudah ditagih", "Sudah diserahkan", "Tidak diambil", "Gratis, ditanggung klinik"]);
  });
  it("Tidak Diambil only on what still waits, Jadi Diambil on a marked one, nothing for who may not mark; no Rp0", () => {
    const list = [p(), p({ dispensing_id: "d2", name: "Tablet", state: "declined" }), p({ dispensing_id: "d3", name: "Salep", state: "billed" }), p({ dispensing_id: "d4", name: "Sirup", handed: true }), p({ dispensing_id: "d5", name: "Gel", price: null })];
    const out = html(h(VisitProducts, { ctx, products: list, marks: true }));
    expect([...out.matchAll(/<button[^>]*aria-label="([^"]+)"/g)].map((m) => m[1])).toEqual(["Tidak Diambil: Krim Malam", "Jadi Diambil: Tablet", "Tidak Diambil: Gel"]);
    expect(out).toContain("Harga belum diisi");
    expect(out).not.toMatch(/Rp\s?0\b/);
    expect(html(h(VisitProducts, { ctx, products: list, marks: false }))).not.toContain("<button");
    expect(html(h(VisitProducts, { ctx, products: [], marks: true }))).toBe("");
  });
  it("a stopped paid item leads to its bill; no empty cards", () => {
    expect(html(h(StoppedProducts, { rows: [{ invoice_id: "inv", line_id: "l", name: "Krim Malam", paid: 95_000 }] }))).toMatch(/Dibatalkan apoteker.*Sudah dibayar Rp.?95\.000\. Kembalikan uangnya.*href="\/kasir\/inv"/);
    expect(html(h(StoppedProducts, { rows: [{ invoice_id: "inv", line_id: "l", name: "Krim Malam", paid: 0 }] }))).toMatch(/Belum dibayar\. Batalkan tagihannya/);
    expect(html(h(StoppedProducts, { rows: [] })) + html(h(LaterBills, { rows: [] }))).toBe("");
  });
});

it("the visit's next step names the product bill before \"obat belum diserahkan\"", () => {
  const v = { closedAt: null, payment: "done", dispensing: "in_progress", treatment: "done" } as Parameters<typeof nextOf>[0];
  expect(nextOf(v, 1, [], false, true)).toEqual({ step: "product", blocker: null });
  expect(nextOf(v, 1, [], false, false)).toEqual({ step: "blocked", blocker: "pending_dispensing" });
});

it("Sampel: the month beside it, also over New Year; the branch stays in the address", () => {
  expect([shiftMonth("2027-01-01", -1), shiftMonth("2026-12-01", 1), monthName("2026-12-01")]).toEqual(["2026-12", "2027-01", "Desember 2026"]);
  expect(monthChips("2026-12-01", "2026-12-24", null)).toEqual([{ label: "November 2026", href: "/stok/sampel?bulan=2026-11", active: false }, { label: "Bulan ini", href: "/stok/sampel", active: true }]);
  expect(monthChips("2026-10-01", "2026-12-24", "b").map((c) => [c.label, c.active])).toEqual([["September 2026", false], ["Oktober 2026", true], ["November 2026", false], ["Bulan ini", false]]);
  expect(monthChips("2026-10-01", "2026-12-24", "b")[0].href).toBe("/stok/sampel?cabang=b&bulan=2026-09");
});
