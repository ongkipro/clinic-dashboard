// The finance and owner day (d-money): what is to pay first, an expense's invoice number a person can read, a draft commission batch without a false Rp0.
import { describe, expect, it } from "vitest";
import { byDue, invoiceNo } from "../../src/app/(app)/pembelian/labels";
import { explain } from "../../src/app/(app)/keuangan/rekon/model";
import { batchStates } from "../../src/app/(app)/keuangan/ringkasan/reader";

describe("finance day", () => {
  it("open invoices stand first, the nearest due date on top; then the settled ones, newest first", () => {
    const x = (id: string, state: string, due_date: string) => ({ id, state, due_date });
    const xs = [x("later", "open", "2027-01-20"), x("old", "paid", "2026-10-01"), x("late", "open", "2026-12-01"), x("new", "paid", "2026-12-20")];
    expect(byDue(xs).map((i) => i.id)).toEqual(["late", "later", "new", "old"]);
    expect(xs[0].id).toBe("later"); // the reader's rows are not reordered in place
  });
  it("only a number made from the expense's own id is shortened", () => {
    expect(invoiceNo("EXP-01A28769FD4270008000ABCD12345678")).toBe("EXP-12345678");
    for (const n of ["INV-DEMO-101", "EXP-2026-1"]) expect(invoiceNo(n)).toBe(n);
  });
  it("a draft batch has no amount yet; the others add up per state", () => {
    expect(batchStates([{ state: "draft", net_payable: 0 }, { state: "paid", net_payable: 100 }, { state: "paid", net_payable: 50 }])).toEqual([
      { state: "draft", count: 1, amount: { state: "unavailable", reason: "Dihitung saat diajukan" } }, { state: "paid", count: 2, amount: { state: "value", rp: 150 } }]);
  });
  it("a difference is never titled with a whole id; a receipt number stays as it is", () => {
    const x = (label: string) => explain({ kind: "missing", difference: 150_000, ref: { kind: "treatment_execution", id: label, label } } as unknown as Parameters<typeof explain>[0]);
    expect(x("01a2a589-b521-70d5-8afb-90fb3231fb3b")).toBe("Tindakan 3231FB3B · Belum masuk buku besar · +Rp150.000");
    expect(x("KW-KMG-202612-0087")).toContain("KW-KMG-202612-0087 ·");
  });
});
