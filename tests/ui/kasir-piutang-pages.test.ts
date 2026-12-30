// Kasir and Piutang pages (package P6): a refused page keeps its own title and names who may open it; writing off a receivable starts with
// one quiet button, and the reason, the amount and the send button exist only in the confirm dialog (nothing to submit before it is open);
// a link shown for a returned booking deposit never leads back to the list it stands in; a refusal keeps what was typed. No database.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), redirect() {}, notFound() {} }));
vi.mock("../../src/app/(app)/piutang/actions", () => ({ requestWriteOffAction: async () => ({}), writeOffAction: async () => ({}), refundAction: async () => ({}), payRefundAction: async () => ({}), collectAction: async () => ({}), convertAction: async () => ({}),
  takeOffAction: async () => ({}), payoutAction: async () => ({}), withdrawRefundAction: async () => ({}) }));
// alert-dialog.tsx imports through the @/ alias, which vitest does not resolve
vi.mock("@/components/ui/button", () => import("../../src/components/ui/button"));
import * as kasir from "../../src/app/(app)/kasir/frame";
import { InvoiceTable, openColumns } from "../../src/app/(app)/kasir/invoice-table";
import { arrived, dpBack, NOT_IN_DRAWER, payState } from "../../src/app/(app)/kasir/labels";
import * as piutang from "../../src/app/(app)/piutang/frame";
import { WriteOffForm } from "../../src/app/(app)/piutang/forms";
import { AccountFields } from "../../src/app/(app)/piutang/refund-fields";
import { PayoutForm, PayRefundForm, RefundForm, TakeOffForm } from "../../src/app/(app)/piutang/refund-forms";
import { bankPaid, paidWith, payWays, refundQuestion, reversible } from "../../src/app/(app)/piutang/refund-model";
import { refundTo } from "../../src/app/(app)/audit/internal/labels";
import { cashRefundHold, neverGiven } from "../../src/app/(app)/piutang/refund-limit";

const html = (e: ReactElement) => renderToStaticMarkup(e);
const src = (p: string) => readFileSync(join(__dirname, "../../src/app/(app)", p), "utf8");

describe("refused Kasir and Piutang pages", () => {
  it("keep their title in one h1, and say what is refused", () => {
    const k = html(h(kasir.Main, null, h(kasir.NotOkState, { d: { kind: "forbidden", role: "doctor" }, title: "Tagihan Terbuka" })));
    const p = html(h(piutang.Main, null, h(piutang.NotOkState, { d: { kind: "forbidden", role: "doctor" }, title: "Ajukan Refund" })));
    for (const [out, title, object] of [[k, "Tagihan Terbuka", "kasir"], [p, "Ajukan Refund", "piutang dan refund"]] as const) {
      expect(out.match(/<h1/g)).toHaveLength(1);
      expect(out).toMatch(new RegExp(`<h1[^>]*>${title}</h1>`));
      expect(out).toContain(`Anda tidak memiliki akses ke ${object}.`);
    }
  });
});

describe("a debt of an import that was undone", () => {
  it("has a word of its own in the list and on its page, and borrows no tagihan of a sale without a visit", () => {
    expect(piutang.RECEIVABLE_STATE.opening_reversed).toEqual(["Impor dibatalkan", "neutral"]); // without it both pages failed on the missing state
    expect(src("piutang/data.ts")).toContain("r.visit_id !== null && x.visit_id === r.visit_id");
  });
});

describe("write-off of a receivable", () => {
  const ctx = {} as Parameters<typeof WriteOffForm>[0]["ctx"];
  it.each([[true, /Hapus Buku Rp300\.000/], [false, /Ajukan Hapus Buku/]])("owner %s: one button that opens the dialog, no form and no submit before it", (owner, label) => {
    const out = html(h(WriteOffForm, { ctx, receivable: "r", open: 300000, owner }));
    expect(out).toMatch(label);
    expect(out).toContain('aria-haspopup="dialog"');
    expect(out.match(/<button/g)).toHaveLength(1);
    expect(out).not.toMatch(/<form|type="submit"/);
  });
  it("the key lives outside the dialog, so closing it after an unknown outcome cannot renew it", () => {
    const body = src("piutang/forms.tsx").split("export function WriteOffForm")[1];
    expect(body).toContain('name="key" value={k.key}');
    expect(body).not.toContain("<Key");
  });
});

it("a returned booking deposit is plain text in the refund list, not a link to the list itself", () => {
  expect(src("piutang/refund-table.tsx")).toContain('href={f.kind === "deposit" ? undefined : `/piutang/refund/${f.id}`}');
});

// React resets the uncontrolled fields of a form after every action, and a refusal of the database mounts the keyed form again: a part
// payment stood at the full remainder again and a typed "Uang diterima" was gone. Every field a person fills is therefore controlled.
describe("a refusal keeps what was typed", () => {
  const FIELDS = /^(FormInput|SearchInput|FormSelect|FormCombobox|FormDatePicker|FormSegmented|textarea)$/;
  const uncontrolled = (text: string) => {
    const found: string[] = [];
    const visit = (n: ts.Node) => {
      if ((ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && FIELDS.test(n.tagName.getText())) {
        const props = n.attributes.properties;
        const name = props.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === "name")?.initializer?.getText();
        const held = props.some((p) => (ts.isJsxAttribute(p) ? p.name.getText() === "value" : /^(kept|detail)\(/.test(p.expression.getText())));
        if (name && !held) found.push(name);
      }
      n.forEachChild(visit);
    };
    visit(ts.createSourceFile("f.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
    return found;
  };
  // "q": the patient search, whose action returns the text it was sent (s.q)
  it.each([["kasir/forms.tsx", ['"q"']], ["piutang/forms.tsx", []], ["piutang/refund-forms.tsx", []], ["piutang/refund-fields.tsx", []], ["kasir/paket-saldo/forms.tsx", ['"q"']], ["kasir/paket-saldo/opening-deposit.tsx", []]] as [string, string[]][])(
    "%s has no other uncontrolled field", (file, allowed) => expect(uncontrolled(src(file))).toEqual(allowed));
  it("the scan sees an uncontrolled field", () => expect(uncontrolled('<FormInput name="amount" defaultValue="1" />')).toEqual(['"amount"']));
});

it("an open visit of an earlier day shows its date, one of today only its time", () => {
  const now = "2026-12-23T03:00:00Z"; // 10.00 WIB
  expect(arrived("2026-12-22T17:30:00Z", now, "Asia/Jakarta")).toBe("00.30 WIB"); // already 23 Dec in Jakarta
  expect(arrived("2026-12-22T03:00:00Z", now, "Asia/Jakarta")).toBe("22 Des 2026, 10.00 WIB");
  // the day turns at the branch: 23.30 WIB of the 22nd is 00.30 of the 23rd in Bali
  expect(arrived("2026-12-22T16:30:00Z", now, "Asia/Jakarta")).toBe("22 Des 2026, 23.30 WIB");
  expect(arrived("2026-12-22T16:30:00Z", now, "Asia/Makassar")).toBe("00.30 WITA");
  expect(arrived("2026-12-22T15:30:00Z", now, "Asia/Jayapura")).toBe("00.30 WIT");
});

it("the tagihan reads Dibayar from the money received, and offers a void only while the whole total is owed", () => {
  const page = src("kasir/[invoiceId]/page.tsx");
  expect(page).toContain("const paid = i.lines.reduce((t, l) => t + Number(l.paid), 0);"); // not total − outstanding: a receivable is not a payment
  expect(page).toMatch(/i\.outstanding === i\.total && !i\.void_pending && VOIDERS\.has\(d\.role\) && \(elsewhere\s+\? [^\n]+<BranchFirst [^\n]+\n\s+: <VoidForm/);
});

// 0210: kasir_invoice_row returns what was received.
describe("a tagihan that became a receivable with nothing paid is not Lunas", () => {
  it("in the state every page reads", () => {
    const st = (outstanding: number, received: number, state = "issued", total = 400_000) => payState({ total, outstanding, received, state }).label;
    expect([st(0, 0), st(0, 150_000), st(0, 400_000), st(100_000, 300_000), st(400_000, 0)]).toEqual(
      ["Sisa tidak ditagih lagi", "Sisa tidak ditagih lagi", "Lunas", "Dibayar sebagian", "Belum dibayar"]);
    expect(st(100_000, 0)).toBe("Belum dibayar"); // the other Rp300.000 became a receivable: nobody paid a part
    expect(payState({ total: 0, outstanding: 0, received: 0, state: "issued", taken_off: 400_000 }).label).toBe("Semua item dibatalkan"); // 0250
    expect([st(0, 0, "void"), st(0, 0, "issued", 0)]).toEqual(["Dibatalkan", "Lunas"]); // a tagihan of Rp0 after a full discount
  });
  it("in the lists of Kasir", () => {
    const row = (id: string, received: number) => ({ id, number: `INV-${id}`, state: "issued" as const, counter: false, visit_id: null, issued_at: "2026-12-23T03:00:00Z", patient: null,
      total: 400_000, outstanding: 0, received, void_pending: false });
    const out = (r: ReturnType<typeof row>) => html(h(InvoiceTable, { tz: "Asia/Jakarta", caption: "Uji", rows: [r] }));
    expect(out(row("a", 0))).toContain("Sisa tidak ditagih lagi");
    expect(out(row("a", 0))).not.toContain("Lunas");
    expect(out(row("b", 400_000))).toContain("Lunas");
  });
  it("Tagihan Terbuka says of how much the rest is, only when a part was paid", () => {
    const row = (outstanding: number) => ({ id: "x", number: "INV-x", state: "issued" as const, counter: false, visit_id: null, issued_at: "2026-12-23T03:00:00Z", patient: null, total: 400_000, outstanding, received: 400_000 - outstanding, void_pending: false, sold: "Jual Cepat" as const });
    const rest = (n: number) => html(h("p", null, openColumns(true, "Asia/Jakarta").find((c) => c.id === "jumlah")!.cell(row(n))));
    expect(rest(150_000)).toContain("dari Rp400.000");
    expect(rest(400_000)).not.toContain("dari");
  });
  it("on Tagihan Kunjungan and the tagihan itself", () => {
    expect(src("kasir/kunjungan/[visitId]/page.tsx")).toContain("payState(d.issued)");
    expect(src("kasir/[invoiceId]/page.tsx")).toContain("payState({ ...i, received: kept })");
  });
});

it("whole units that were never given are not called a discount; a part of a price is", () => {
  const line = { substitution: false, delivered: true, quantity: 3, line_total: 1_000_000, room: 1_000_000, units_left: 2 }; // one of three is done
  expect([333_333, 333_334, 666_667].map((a) => neverGiven(line, a))).toEqual([true, true, true]);
  expect([100_000, 500_000, 1_000_000].map((a) => neverGiven(line, a))).toEqual([false, false, false]); // the third unit was given
  expect(neverGiven({ ...line, delivered: false, units_left: 3 }, 1_000_000)).toBe(true);
  expect(neverGiven({ ...line, units_left: 0 }, 333_333)).toBe(false);
});
it("a DP is given back only the way deposit_refund_clinic takes it; one paid from the balance offers nothing here", () => {
  expect(["cash", "edc", "transfer", "qris", "balance"].map((m) => dpBack(m).map((x) => x.value))).toEqual([["cash", "transfer"], ["transfer", "edc"], ["transfer"], ["transfer"], []]);
});
it("Audit Internal says how the money of a refund left", () => {
  expect([["balance", null], ["cash", "cash"], ["cash", "transfer"], ["cash", "split"], ["cash", null]].map(([destination, paidMethod]) => refundTo({ destination: destination!, paidMethod })))
    .toEqual(["Saldo", "Tunai", "Transfer", "Tunai dan transfer", "Uang"]);
});
it("the cash refund hint names the case of the chosen line, with the amount that takes a treatment", () => {
  const line = { kind: "service" as const, substitution: false, quantity: 1, line_total: 450_000, room: 450_000 };
  expect(cashRefundHold(line)).toBe("Jika refund mencapai Rp450.000, tindakan ini tidak dapat dimulai sampai refund ditolak.");
  expect(cashRefundHold({ ...line, room: 400_000 })).toContain("Rp400.000"); // Rp50.000 was given back before
  expect(cashRefundHold({ ...line, quantity: 3, line_total: 1_000_000, room: 1_000_000 })).toBe("Jika refund mencapai Rp333.333, tidak semua dari 3 tindakan ini dapat dimulai sampai refund ditolak.");
  expect(cashRefundHold({ ...line, kind: "product" })).toBe("Selama refund ini menunggu, produk tidak dapat diserahkan.");
  expect(cashRefundHold({ ...line, substitution: true })).toBeNull(); // the package session covers the start
});

// P02, P05 (0249): the refund pages say the original payment, ask before anything is chosen, and offer only the ways the money may leave.
describe("refund, take off and payout forms", () => {
  const ctx = {} as Parameters<typeof RefundForm>[0]["ctx"];
  const line = (x: object) => ({ id: "l1", name: "Facial", kind: "service", substitution: false, quantity: 1, unit_price: 600_000, line_total: 600_000, room: 600_000, paid: 600_000, cancelled: 0, moved: 0, given: 0,
    delivered: false, methods: { edc: 600_000 }, last_paid_at: "2026-12-20T03:00:00Z", fee: 0, units_left: 1, take_off: null, blocked: null, ...x }) as unknown as Parameters<typeof RefundForm>[0]["lines"][number];
  const now = "2026-12-23T03:00:00Z";
  const text = (e: ReactElement) => html(e).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  it("Ajukan Refund shows how the item was paid and preselects no cause", () => {
    const out = html(h(RefundForm, { tz: "Asia/Jakarta", ctx, invoice: "i1", lines: [line({})], complaints: [], cashApprover: "Owner", owner: false, now }));
    expect(out).toContain("Dibayar dengan EDC Rp600.000.");
    expect(out.match(/name="cause"/g)).toHaveLength(3);
    expect(out.match(/<input[^>]*name="cause"[^>]*>/g)!.join("")).not.toContain("checked");
    expect(out).not.toContain("Keluhan setelah tindakan");
    // paid by card today, but the money goes to the balance: undoing it on the machine too would pay the patient twice
    expect(html(h(RefundForm, { tz: "Asia/Jakarta", ctx, invoice: "i1", lines: [line({ last_paid_at: now })], complaints: [], cashApprover: "Owner", owner: false, now }))).not.toContain("mesin EDC");
  });
  it("Batalkan Item splits what is not paid, what covers the rest of the bill and what goes back", () => {
    const l = line({ line_total: 600_000, paid: 300_000, room: 0, methods: { cash: 300_000 } });
    const props = { ctx, invoice: "i", lines: [l], approver: "Owner", owner: false };
    const some = text(h(TakeOffForm, { ...props, owed: 500_000 })); // the other item still owes Rp200.000
    expect(some).toContain("Rp300.000 tidak ditagih lagi. Rp200.000 yang sudah dibayar pindah ke item lain di tagihan ini. Rp100.000 dikembalikan ke pasien.");
    expect(some).toContain("Dikembalikan ke");
    expect(html(h(TakeOffForm, { ...props, owed: 500_000 }))).toMatch(/name="moved" value="0"\/><input type="hidden" name="total" value="600000"\/><input type="hidden" name="owed" value="500000"\/>/); // what the sums above were made from is sent along
    expect(text(h(TakeOffForm, { ...props, owed: 900_000 }))).not.toContain("Dikembalikan ke"); // nothing left over, nothing to choose
    expect(text(h(TakeOffForm, { ...props, lines: [line({ take_off: "delivered" })], owed: 0 }))).toContain("Tidak ada item yang bisa dibatalkan");
  });
  it("Cairkan Saldo and Bayar Refund follow the origin of the money", () => {
    const pay = (room: number, cash: number) => text(h(PayoutForm, { ctx, patient: "p", branch: null, room, cash, approver: "Owner" }));
    expect(pay(500_000, 0)).toContain("Rp500.000 lewat transfer bank.");
    expect(pay(500_000, 200_000)).toContain("Rp200.000 tunai dan Rp300.000 lewat transfer bank.");
    const ways = payWays;
    expect(text(h(PayRefundForm, { ctx, refund: "r", money: 100_000, cash: 40_000, held: true }))).toContain("Serahkan Rp40.000 tunai dan transfer Rp60.000.");
    expect(ways(100_000, 0)).toEqual(["transfer"]);
    expect(ways(100_000, 100_000)).toEqual(["cash", "transfer"]);
    expect(ways(100_000, 40_000)).toEqual(["split", "transfer"]);
    expect(ways(null, null)).toEqual(["cash", "transfer"]); // a refund from before the rule
    for (const cash of [null, 100_000, 40_000]) expect(ways(100_000, cash, null, false)).toEqual(["transfer"]); // no drawer with that cash (0556)
    const none = text(h(PayRefundForm, { ctx, refund: "r", money: 100_000, cash: 100_000, held: false }));
    expect(none).toContain(NOT_IN_DRAWER);
  });
  it("tells what the machine or the bank may still undo, and nothing afterwards", () => {
    const at = (methods: Record<string, number>, paid: string) => reversible({ methods, last_paid_at: paid }, now, "Asia/Jakarta");
    expect(at({ edc: 1 }, "2026-12-22T18:00:00Z")).toContain("mesin EDC"); // 01.00 WIB of the same day
    expect(at({ edc: 1 }, "2026-12-22T03:00:00Z")).toBeNull();
    expect(at({ qris: 1 }, "2026-12-20T03:00:00Z")).toContain("27 Des 2026");
    expect(at({ qris: 1 }, "2026-12-10T03:00:00Z")).toBeNull();
    expect(at({ cash: 1 }, now)).toBeNull();
    expect([bankPaid({ cash: 1, balance: 2 }), bankPaid({ cash: 1, qris: 2 })]).toEqual([false, true]);
    expect(paidWith({ cash: 1000, balance: 2000 })).toBe("Tunai Rp1.000 + Saldo pasien Rp2.000");
  });
  it("the account fields say what happens to the number", () => {
    expect(html(h(AccountFields, { kept: () => ({ value: "", onChange() {} }) }))).toContain("Nama dan nomor dihapus dari catatan setelah refund dibayar.");
  });
});

it("Refund ke Saldo asks only about a refund that can go through", () => {
  const q = { cause: "patient", reason: "berubah pikiran", asked: 100_000, price: 275_000, name: "Serum", whole: false };
  expect(refundQuestion(q)).toMatch(/^Refund Rp100\.000 untuk Serum dihitung sebagai potongan/);
  expect(refundQuestion({ ...q, whole: true })).toMatch(/tidak dapat dibatalkan\. Lanjutkan/);
  expect(refundQuestion({ ...q, whole: true, given: 50_000 })).toMatch(/menunggu persetujuan Owner/);
  for (const bad of [{ cause: "" }, { reason: " a " }, { asked: 0 }, { asked: 275_001 }]) expect(refundQuestion({ ...q, ...bad })).toBeNull();
});
