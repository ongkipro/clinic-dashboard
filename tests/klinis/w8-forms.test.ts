// HYG-AUDIT-42 wave 8 (klinis P2): the Pendampingan selection question names the item count and the estimated total, Batalkan
// Permintaan asks first, the "Buka Persetujuan Tindakan" link is for doctor/nurse only, and the BC Pembimbing card offers "Saya BC
// Pendamping" only on a plan with no guiding BC and no pending replacement. Rendered on the server with useActionState stubbed (no DOM
// library in this repo); the SQL side is tests/commission/commission.test.ts.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const answer = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("react", async (orig) => {
  const r = await orig<typeof import("react")>();
  return { ...r, useActionState: () => [answer.current, () => undefined, false] };
});
vi.mock("../../src/app/(app)/permintaan/actions", () => ({
  cancelRequestAction: vi.fn(), createRequestAction: vi.fn(), decideRequestAction: vi.fn(), decideSubstitutionAction: vi.fn(),
}));
// ConfirmSubmit is replaced by a recorder, so the tests see which buttons ask first and with what question (a plain Button records nothing).
const asked = vi.hoisted(() => ({ calls: [] as { label: string; ask: unknown }[] }));
vi.mock("../../src/app/(app)/kasir/confirm", async () => {
  const { createElement: h } = await import("react");
  return { ConfirmSubmit: (p: { label: string; ask: unknown }) => { asked.calls.push(p); return h("button", { type: "submit" }, p.label); } };
});
vi.mock("../../src/app/(app)/pendampingan/actions", () => ({ confirmAction: vi.fn(), guidingAction: vi.fn(), openAction: vi.fn(), saveAction: vi.fn() }));

const { selectionQuestion, GuidingForm, SelectionForm } = await import("../../src/app/(app)/pendampingan/forms");
const { CancelForm, DecideForm, cancelQuestion } = await import("../../src/app/(app)/permintaan/forms");
const { decisionNote } = await import("../../src/app/(app)/permintaan/labels");
const ctx = { tenantId: "00000000-0000-7000-8000-0000000000aa", actingRole: "bc", branchId: "00000000-0000-7000-8000-0000000000bb" } as never;
const ID = "00000000-0000-7000-8000-0000000000c1";
const fd = (o: [string, string][]) => { const f = new FormData(); for (const [k, v] of o) f.append(k, v); return f; };

describe("Konfirmasi & Kirim ke Kasir asks first", () => {
  const rows = [{ id: "a", qty: 1, unit_price: 250_000 }, { id: "b", qty: 2, unit_price: 100_000 }, { id: "c", qty: 1, unit_price: null }];
  it("names the chosen item count and the integer total (blank quantity = the plan's)", () => {
    expect(selectionQuestion(rows, fd([["item", "a"], ["qty_a", "3"], ["item", "b"], ["qty_b", ""]])))
      .toBe("Konfirmasi 2 item senilai perkiraan Rp950.000 dan kirim ke Kasir? Pilihan hanya dapat dikonfirmasi sekali per kunjungan.");
  });
  it("asks nothing when no item is chosen (the server refuses an empty selection; the press posts and shows that refusal)", () => {
    expect(selectionQuestion(rows, fd([]))).toBeNull();
  });
  it("the button asks first with this question", () => {
    asked.calls = [];
    answer.current = {};
    const plans = [{ id: ID, title: "Program", state: "active", created_at: "2026-12-01", items: [{ id: "a", stage: 1, item_id: ID, version_id: ID, name: "Facial", kind: "service", qty: 1, unit_price: 250_000, line_total: 250_000 }] }];
    renderToStaticMarkup(createElement(SelectionForm, { ctx, visit: ID, plans } as never));
    const c = asked.calls.find((x) => x.label === "Konfirmasi & Kirim ke Kasir");
    expect(c).toBeDefined();
    expect((c!.ask as (f: FormData) => string)(fd([["item", "a"]]))).toMatch(/^Konfirmasi 1 item senilai perkiraan Rp250\.000/);
  });
  it("the first facial of a package the patient takes is not in the total; a second one is", () => {
    asked.calls = [];
    answer.current = {};
    const item = (id: string) => ({ id, stage: 1, item_id: ID, version_id: ID, name: "Facial", kind: "service", qty: 1, unit_price: 250_000, line_total: 250_000 });
    const plans = [{ id: ID, title: "Program", state: "active", created_at: "2026-12-01", items: [item("a"), item("b")] }];
    const out = renderToStaticMarkup(createElement(SelectionForm, { ctx, visit: ID, plans, taken: [{ name: "Paket 5 Sesi", services: [ID] }] } as never));
    expect(out.match(/termasuk Paket 5 Sesi, tidak dibayar lagi/g)).toHaveLength(1);
    expect((asked.calls.find((x) => x.label === "Konfirmasi & Kirim ke Kasir")!.ask as (f: FormData) => string)(fd([["item", "a"], ["item", "b"]]))).toMatch(/^Konfirmasi 2 item senilai perkiraan Rp250\.000/);
  });
  it("a quantity of 0 is not asked about: the press posts and the server names the field", () => {
    expect(selectionQuestion(rows, fd([["item", "a"], ["qty_a", "0"]]))).toBeNull();
  });
  it("leaves the total out when a price is unknown or a quantity is not whole", () => {
    expect(selectionQuestion(rows, fd([["item", "a"], ["item", "c"]]))).toMatch(/^Konfirmasi 2 item dan kirim ke Kasir\?/);
    expect(selectionQuestion(rows, fd([["item", "a"], ["qty_a", "1.5"]]))).toMatch(/^Konfirmasi 1 item dan kirim ke Kasir\?/);
  });
});

describe("Permintaan", () => {
  it("Batalkan Permintaan asks first, naming the request kind and patient", () => {
    asked.calls = [];
    answer.current = {};
    renderToStaticMarkup(createElement(CancelForm, { ctx, request: ID, open: true, what: "Tindakan Tambahan untuk Sari" }));
    expect(asked.calls).toEqual([expect.objectContaining({ label: "Batalkan Permintaan", ask: cancelQuestion("Tindakan Tambahan untuk Sari") })]);
    expect(cancelQuestion("Tindakan Tambahan untuk Sari")).toContain("Tindakan Tambahan untuk Sari");
  });
  it("the note beside the decision forms comes from can_decide: a decider reads none, the requester-decider reads 'self', others who decide", () => {
    expect(decisionNote({ can_decide: true, can_cancel: false }, true)).toBeNull(); // doctor / facility head deciding
    expect(decisionNote({ can_decide: true, can_cancel: false }, false)).toBeNull(); // a delegated nurse (future can_decide) sees no refusal
    expect(decisionNote({ can_decide: false, can_cancel: true }, true)).toBe("self"); // a doctor's own request
    expect(decisionNote({ can_decide: false, can_cancel: true }, false)).toBe("others"); // a nurse or BC requester
    expect(decisionNote({ can_decide: false, can_cancel: false }, false)).toBe("others");
  });
  it("Buka Persetujuan Tindakan after an approval: shown to doctor/nurse (consent), not to a facility head", () => {
    answer.current = { ok: "Permintaan disetujui.", consentOpened: ID, n: 1 };
    const props = { ctx, request: ID, visit: ID, prominent: true, open: false, label: "Tambahan" };
    expect(renderToStaticMarkup(createElement(DecideForm, { ...props, consent: true }))).toContain("Buka Persetujuan Tindakan");
    expect(renderToStaticMarkup(createElement(DecideForm, { ...props, consent: false }))).not.toContain("Buka Persetujuan Tindakan");
  });
});

describe("BC Pembimbing card", () => {
  const plan = (o: object) => ({ plan_id: ID, title: "Program Jerawat", active: null, pending: null, ...o });
  it("no guiding BC: Saya BC Pembimbing", () => {
    answer.current = {};
    const out = renderToStaticMarkup(createElement(GuidingForm, { ctx, visit: ID, plan: plan({}) }));
    expect(out).toContain("Belum ada BC Pembimbing.");
    expect(out).toContain("Saya BC Pembimbing");
  });
  it("another BC set: named, no form; a pending replacement: Menunggu persetujuan, no form", () => {
    const other = renderToStaticMarkup(createElement(GuidingForm, { ctx, visit: ID, plan: plan({ active: { staff_id: ID, name: "Dewi", mine: false } }) }));
    expect(other).toContain("BC Pembimbing: Dewi");
    expect(other).not.toContain("<form");
    const mine = renderToStaticMarkup(createElement(GuidingForm, { ctx, visit: ID, plan: plan({ active: { staff_id: ID, name: "X", mine: true } }) }));
    expect(mine).toContain("BC Pembimbing: Anda");
    expect(mine).not.toContain("<form");
    const waiting = renderToStaticMarkup(createElement(GuidingForm, { ctx, visit: ID, plan: plan({ pending: { staff_id: ID, name: "Dewi", mine: false } }) }));
    expect(waiting).toContain("Menunggu persetujuan:");
    expect(waiting).not.toContain("<form");
  });
});
