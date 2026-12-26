// Outside review of 27 December (REVIEW-z-review-1.md): what a money form says after its answer. Rendered on the server with useActionState stubbed (no DOM library here).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ answers: {} as Record<string, object>, unticked: null as string[] | null, cause: false, now: {} as Record<string, string>, then: [] as Record<string, object>[], asks: [] as ((f: FormData) => string | null)[] }));
vi.mock("server-only", () => ({}));
const NONE = vi.hoisted(() => ({}));
vi.mock("react", async (orig) => {
  const r = await orig<typeof import("react")>();
  // unticked: the state of the boxes, the only empty list UseTodayForm keeps; cause: the cause of a refund, chosen; now: what a field says after more typing
  const useState = (init: unknown) => { const real = r.useState(init); if (typeof init === "string" && init in io.now) return [io.now[init], () => undefined]; return io.cause && init === "" ? ["patient", () => undefined] : io.unticked && Array.isArray(init) && init.length === 0 ? [io.unticked, () => undefined] : real; };
  return { ...r, useState, useActionState: (run: { name: string }) => {
    const [n, more] = r.useState(0); // each round of the render brings one more press
    if (n < io.then.length) more(n + 1);
    return [io.then.slice(0, n).findLast((x) => run.name in x)?.[run.name] ?? io.answers[run.name] ?? NONE, () => undefined, false];
  } };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }), usePathname: () => "/kasir", useSearchParams: () => new URLSearchParams() }));
vi.mock("../../src/app/(app)/kasir/actions", async () => new Proxy({}, { has: () => true, get: (_t, k) => (k === "then" ? undefined : Object.defineProperty(() => {}, "name", { value: String(k) })), getOwnPropertyDescriptor: () => ({ configurable: true, enumerable: true }) }));
vi.mock("../../src/app/(app)/piutang/actions", async () => new Proxy({}, { has: () => true, get: (_t, k) => (k === "then" ? undefined : Object.defineProperty(() => {}, "name", { value: String(k) })), getOwnPropertyDescriptor: () => ({ configurable: true, enumerable: true }) }));
vi.mock("../../src/app/(app)/kasir/tutup/actions", async () => new Proxy({}, { has: () => true, get: (_t, k) => (k === "then" ? undefined : Object.defineProperty(() => {}, "name", { value: String(k) })), getOwnPropertyDescriptor: () => ({ configurable: true, enumerable: true }) }));
vi.mock("../../src/app/(app)/komisi/actions", async () => new Proxy({}, { has: () => true, get: (_t, k) => (k === "then" ? undefined : Object.defineProperty(() => {}, "name", { value: String(k) })), getOwnPropertyDescriptor: () => ({ configurable: true, enumerable: true }) }));
vi.mock("../../src/app/(app)/pembelian/actions", async () => new Proxy({}, { has: () => true, get: (_t, k) => (k === "then" ? undefined : Object.defineProperty(() => {}, "name", { value: String(k) })), getOwnPropertyDescriptor: () => ({ configurable: true, enumerable: true }) }));
vi.mock("../../src/app/(app)/kasir/confirm", () => ({ ConfirmSubmit: (p: { ask: (f: FormData) => string | null }) => { io.asks.push(p.ask); return null; } }));
vi.mock("../../src/app/(app)/kasir/paket-saldo/actions", async () => new Proxy({}, { has: () => true, get: (_t, k) => (k === "then" ? undefined : Object.defineProperty(() => {}, "name", { value: String(k) })), getOwnPropertyDescriptor: () => ({ configurable: true, enumerable: true }) }));

const { ConsultationForms, PortPanel } = await import("../../src/app/(app)/kasir/forms");
const { UseTodayForm } = await import("../../src/app/(app)/kasir/paket-saldo/forms");
const { RefundForm } = await import("../../src/app/(app)/piutang/refund-forms");
const { PayManyForm } = await import("../../src/app/(app)/pembelian/utang/pay-forms");
const { TaxCorrectionForm } = await import("../../src/app/(app)/komisi/batch/[id]/koreksi-pajak/form");
const { HandOverForm } = await import("../../src/app/(app)/kasir/tutup/cash");
const { writtenTax } = await import("../../src/app/(app)/komisi/batch/[id]/bayar/form");
const ctx = {} as never;
const html = (c: unknown, p: object) => renderToStaticMarkup(createElement(c as never, { ctx, tz: "Asia/Jakarta", ...p } as never));
beforeEach(() => { io.answers = {}; io.unticked = null; io.cause = false; io.now = {}; io.then = []; io.asks = []; });

it("Pembayaran Online: one answer is shown, the last one", () => {
  // the answers come one after the other: first the page as it opened, then what each press returned
  const panel = (pending: object | null, ...presses: Record<string, object>[]) => {
    io.answers = {}; io.then = presses;
    return html(PortPanel, { invoice: "i", outstanding: 500_000, channels: ["qris"], pending, simulated: false });
  };
  const charge = { id: "c", channel: "qris", amount: 500_000, state: "pending", order_ref: "R", expires_at: "2026-12-27T03:00:00Z", is_simulated: false, review_flag: null, balance_pending: 0 };
  const made = { chargeAction: { ok: "Tagihan QRIS dibuat." } }, refused = { chargeAction: { error: "Sudah ada tagihan yang menunggu." } }, asked = { pollAction: { ok: "Belum dibayar." } }, gone = { cancelChargeAction: { ok: "Tagihan dibatalkan." } };
  const only = (page: string, text: string | null) => { for (const x of ["dibuat.", "menunggu.", "Belum dibayar.", "Tagihan dibatalkan."]) expect(page.includes(x), x).toBe(!!text && text.endsWith(x)); };
  only(panel(null, made), null);
  only(panel(charge, made), "dibuat.");
  only(panel(charge, refused), "menunggu.");
  only(panel(null, refused, gone), "Tagihan dibatalkan.");
  only(panel(null, made, asked, gone), "Tagihan dibatalkan.");
  only(panel(charge, gone, made), "dibuat.");
  // both buttons answered at once: what was cancelled, or not, is what counts
  only(panel(null, { ...asked, ...gone }), "Tagihan dibatalkan.");
});
it("Bebaskan: the reason that is shown is the one that is sent", () => {
  expect(html(ConsultationForms, { visit: "v", controls: [{ id: "C2", item: "Facial", control_date: "2026-12-27" }] })).toMatch(/name="ref" value="C2"/);
});
it("Pakai Hari Ini: a treatment that was unticked stays so after a refusal", () => {
  io.unticked = ["B"]; io.answers = { useTodayAction: { error: "Belum ada sesi yang dipesan.", n: 1 } };
  const page = html(UseTodayForm, { use: { packageId: "p", visitId: "v", services: [{ id: "A", name: "Facial" }, { id: "B", name: "Laser" }] } });
  expect(page.match(/aria-checked="(true|false)"/g)).toEqual(['aria-checked="true"', 'aria-checked="false"']);
});
it("Refund through a paylater or voucher says that the waived consultation fee is charged again", () => {
  io.cause = true;
  const line = { id: "L", name: "Facial", kind: "service", quantity: 1, unit_price: 500_000, substitution: false, line_total: 500_000, room: 500_000, delivered: false, blocked: null, paid: 500_000, cancelled: 0, moved: 0, given: 0,
    methods: { paylater: 500_000 }, paylater: 500_000, units_left: 1, fee: 100_000, take_off: null };
  const page = html(RefundForm, { invoice: "i", lines: [line], complaints: [], cashApprover: "Owner", owner: false, now: "2026-12-27T03:00:00Z" });
  expect(page).toMatch(/Biaya konsultasi Rp\s?100\.000 ditagih kembali\. Yang dikembalikan lewat penyedia Rp\s?400\.000/);
});
it("Bayar Pemasok: the question names where the money comes from", () => {
  html(PayManyForm, { branch: "b", supplier: "s", name: "PT Contoh", lines: [{ id: "F", label: "F-1", due: "", left: 100_000, overdue: false }], today: "2026-12-27", account: null, days: "7", all: false });
  const f = new FormData(); f.set("method", "cash");
  expect(io.asks[0](f)).toContain("Kas Kecil");
  f.set("method", "bank_transfer");
  expect(io.asks[0](f)).toContain("lewat bank");
});
it("Koreksi Pajak: a method chosen for money that comes back is not kept for money that goes out", () => {
  const values = { staff_id: "A", withheld: "400000", method: "petty_cash", reason: "" };
  const method = () => /name="method"[^>]*value="([^"]*)"|value="([^"]*)"[^>]*name="method"/.exec(html(TaxCorrectionForm, { batch: "b", people: [{ id: "A", name: "dr. Contoh", now: 300_000 }] }))?.slice(1).find((x) => x !== undefined);
  io.answers = { correctTaxAction: { error: "Tulis alasannya.", values } };
  expect(method()).toBe("petty_cash");
  io.now = { 400000: "200000" };
  expect(method()).toBe("");
  // another person: the same amount, the other way round
  io.now = {};
  const other = html(TaxCorrectionForm, { batch: "b", people: [{ id: "A", name: "dr. Contoh", now: 500_000 }, { id: "B", name: "dr. Lain", now: 300_000 }] });
  expect(other).toMatch(/name="method"[^>]*value="petty_cash"|value="petty_cash"[^>]*name="method"/);
  io.now = { A: "B" };
  expect(html(TaxCorrectionForm, { batch: "b", people: [{ id: "A", name: "dr. Contoh", now: 500_000 }, { id: "B", name: "dr. Lain", now: 300_000 }] })).not.toMatch(/name="method"[^>]*value="petty_cash"|value="petty_cash"[^>]*name="method"/);
});
it("Pembayaran komisi: a proposal sent back by a refusal is still a proposal, a written tax stays", () => {
  const p = { staff_id: "A", staff: "dr. Contoh", employment: "independent" as const, earned: 10_000_000, net: 10_000_000, gross_before: 0, proposed: 250_000 };
  const rule = { version: "x", from: "2024-01-01", base_percent: 50, source: "", steps: [{ percent: 5, up_to: null }] };
  expect(writtenTax(p, rule, { base_A: "10.000.000", tax_A: "250.000" })).toBeNull();
  expect(writtenTax(p, rule, { base_A: "10.000.000", tax_A: "240.000" })).toBe("240.000");
  expect(writtenTax(p, rule, { base_A: "10.000.000", tax_A: "" })).toBe("");
  expect(writtenTax(p, rule, {})).toBeNull();
});
it("Bagi uang di laci: a second person counts without learning the first count, and divides their own", () => {
  const page = () => html(HandOverForm, { shift: "s", counted: 1_000_000, second: true, receivers: [] });
  expect(page()).not.toMatch(/1\.000\.000/);
  expect(page()).toContain("Hitung dulu semua uang di laci.");
  io.answers = { handOverAction: { error: "x", values: { counted_again: "800000", to_bank: "600000" } } };
  expect(page()).toMatch(/shift berikutnya Rp\s?200\.000/);
  io.answers = {};
  expect(html(HandOverForm, { shift: "s", counted: 1_000_000, second: false, receivers: [] })).toMatch(/shift berikutnya Rp\s?1\.000\.000/);
});
