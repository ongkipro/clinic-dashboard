// Words of the cashier's refund pages (AU-money-10, 11, 14, 16, 21): the state of a refund, the paper the patient signs, one name for QRIS, promo filters. No database.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { Steps } from "../../src/app/(app)/kasir/steps";
import { TENDER, TENDER_BLOCKED } from "../../src/app/(app)/kasir/labels";
import { refundState } from "../../src/app/(app)/piutang/refund-model";
import { hasProof, refundProofLines } from "../../src/app/(app)/piutang/refund-proof";
import type { Refund } from "../../src/modules/cashier/refunds/refunds";

const state = (x: object) => refundState({ state: "failed", failure_code: null, destination: "cash", amount: 100, covered: 0, ...x }).label;
const refund = (x: object) => ({ state: "paid", destination: "cash", paid_method: "cash", amount: 100_000, money: 100_000, cash: 100_000, paid_at: "2026-12-25T03:00:00Z", invoice: "INV-1",
  patient: { name: "Pasien Uji", mrn: "RM-1" }, paid_by: { name: "Rina Wulandari", role: "fo_cashier" }, paid_reference: null, name: "Laser Rahasia", reason: "Alasan Rahasia", ...x }) as unknown as Refund;
const lines = (x: object) => refundProofLines(refund(x), { clinic: "Klinik Uji", branch: "Kemang", when: () => "25 Des 2026, 10.00", rp: (n) => `Rp${n}` });

describe("refund words", () => {
  it("tells withdrawn from refused, and money that only moved from money that was paid", () => {
    expect([state({ failure_code: "withdrawn" }), state({ failure_code: "rejected" }), state({ state: "approved" }), state({ state: "requested" }), state({ state: "paid" }),
      state({ state: "paid", destination: "balance" }), state({ state: "paid", destination: "balance", covered: 100 })])
      .toEqual(["Ditarik", "Ditolak", "Siap dibayar", "Diajukan", "Dibayar", "Masuk saldo", "Dipindah"]);
  });
  it("Bukti Pengembalian: only for money handed over, with the parts of a split, a place to sign, and no treatment or reason", () => {
    expect([refund({}), refund({ paid_method: "transfer" }), refund({ destination: "balance" }), refund({ state: "approved" }), refund({ paid_method: "paylater" })].map(hasProof)).toEqual([true, true, false, false, false]);
    const cash = lines({});
    expect(cash).toEqual(expect.arrayContaining(["Bukti Pengembalian Uang", "Pasien Uji · RM-1", "Tagihan INV-1", "Total dikembalikan  Rp100000", "Nama dan tanda tangan"]));
    expect(cash.join("\n")).toMatch(/Dibayar oleh Rina Wulandari, /);
    expect(cash.join("\n")).not.toMatch(/Rahasia/);
    expect(lines({ paid_method: "split", cash: 40_000 })).toEqual(expect.arrayContaining(["Tunai  Rp40000", "Transfer  Rp60000"]));
  });
  it("a step says who, in which role and why; one that has not happened says so", () => {
    const out = renderToStaticMarkup(h(Steps, { items: [{ label: "Disetujui", done: true, by: { name: "Rina Wulandari", role: "manager" } as never, reason: "Sesuai aturan" }, { label: "Dibayar", done: false }] }));
    expect(out).toMatch(/Rina Wulandari, [^<]*Manaj/);
    expect(out).toContain("Alasan: Sesuai aturan");
    expect(out).toContain("Dibayar<span class=\"sr-only\">, belum</span>");
  });
  it("one QRIS for the desk; the online one carries its own name and no blocked words of its own", () => {
    expect([TENDER.qris_manual, TENDER.qris]).toEqual(["QRIS", "QRIS Online"]);
    expect(Object.keys(TENDER_BLOCKED).sort()).toEqual(["balance", "method_disabled"]);
  });
});
