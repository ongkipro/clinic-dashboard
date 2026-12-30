// P06 and P07 screens without a database: DP Perlu Diputuskan shows each row in its group with the buttons of the role, the doctor's card never shows an
// amount, and the actions refuse an unusable form before they reach the database. The commands are tested in tests/cashier/deposit-outcomes.test.ts.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ desk: null as unknown, visit: null as unknown, stop: null as unknown, asked: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath() {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), redirect() {}, notFound() {} }));
vi.mock("@/components/ui/button", () => import("../../src/components/ui/button"));
vi.mock("../../src/app/(app)/kasir/dp/data", () => ({ loadDesk: async () => state.desk, loadVisitDeposit: async () => state.visit }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => { state.asked++; return { kind: "ok", active: { context: {} } }; }, appPool: async () => ({}) }));
vi.mock("../../src/db/rls/context", async (real) => ({ ...(await real<object>()), withTenantContext: async () => state.stop }));

import DpPage from "../../src/app/(app)/kasir/dp/page";
import { VisitDeposit } from "../../src/app/(app)/kasir/dp/visit-deposit";
import * as dp from "../../src/app/(app)/kasir/dp/actions";
import { issueAction } from "../../src/app/(app)/kasir/actions";
import { visitedAction } from "../../src/app/(app)/jadwal/visited-actions";
import { FreeCareMark } from "../../src/app/(app)/ruang/free-care";
import { DepositStop } from "../../src/app/(app)/pemeriksaan/deposit-stop";
import { doctorStopAction, doctorWithdrawAction } from "../../src/app/(app)/pemeriksaan/deposit-stop-action";
import type { DeskDeposit } from "../../src/modules/cashier/deposits/outcomes";

const html = (e: ReactElement) => renderToStaticMarkup(e);
const ID = "0197f0a0-0000-7000-8000-000000000001";
const ctx = { tenantId: ID } as never;
const row = (o: Partial<DeskDeposit>): DeskDeposit => ({ id: ID, branch_id: ID, patient: { id: ID, name: "Sinta", mrn: "RM-1" }, amount: 200_000, method: "cash", service: "Laser", starts_at: null, appointment_id: ID, visit_id: ID,
  received_at: "2026-12-20T03:00:00Z", group: "waiting", cause: null, since: "2026-12-20T03:00:00Z", claimable: null, refund_id: null, refund_state: null, asked_at: null, due_at: null, refund_amount: null, care: null, forfeits: true, ...o });
async function page(role: string, deposits: DeskDeposit[], forfeited: unknown[] = [], corrections: unknown[] = [], paid: unknown[] = [], branches: { id: string; name: string; timezone?: string }[] = [{ id: ID, name: "Kemang" }]) {
  state.desk = { kind: "ok", ctx, role, branches, paid, desk: { role, staff_id: ID, deposits, forfeited, corrections } };
  const main = DpPage() as ReactElement<{ children: ReactElement<{ children: ReactElement<{ children: ReactElement }> }> }>; // Main > Announcer > Suspense > Body
  const body = main.props.children.props.children.props.children as ReactElement;
  return html(await (body.type as () => Promise<ReactElement>)());
}
const forfeit = { id: ID, branch_id: ID, patient: { id: ID, name: "Rina", mrn: "RM-2" }, amount: 200_000, service: "Laser", starts_at: null, at: "2026-12-20T03:00:00Z", code: "no_show", by: "Ayu", mine: false };
beforeEach(() => { state.asked = 0; });

describe("DP Perlu Diputuskan", () => {
  it("nothing to decide is one sentence; the live region for the last answer is there already", async () => {
    const out = await page("fo_cashier", []);
    expect(out).toContain("Tidak ada DP yang perlu diputuskan.");
    expect(out).toMatch(/<p role="status" aria-live="polite"/);
  });
  it("front office: the patient chooses, and an arrived DP is settled or explained; no forfeit and no correction", async () => {
    const out = await page("fo_cashier", [row({}), row({ group: "arrived" }), row({ group: "stuck", care: false })], [forfeit]);
    for (const t of ["Pasien perlu memilih (1)", "Pasien sudah datang, DP belum terpakai (1)", "Masuk Saldo", "Kembalikan Uang", "Tidak Jadi Dilayani", "Rp200.000", "DP hangus 12 bulan terakhir (1)"]) expect(out, t).toContain(t);
    expect(out).not.toContain("Hanguskan");
    expect(out).not.toContain(">Koreksi<");
    expect(out).toContain(`/kasir/kunjungan/${ID}`);
  });
  it("the manager corrects another person's forfeit, not his own; the owner takes a correction back and does not ask for money himself", async () => {
    expect(await page("manager", [row({ group: "stuck", care: false })], [forfeit])).toMatch(/Hanguskan[\s\S]*Koreksi/);
    expect(await page("manager", [], [{ ...forfeit, mine: true }])).toContain("minta Owner mengoreksi");
    const own = await page("owner", [row({})], [], [{ ...forfeit, kind: "mistake", reason: "Salah baris", reversed_at: null }]);
    expect(own).toContain("Tarik Koreksi");
    expect(own).toContain("staf lain yang mengajukan");
    expect(own).not.toContain("Kembalikan Uang");
  });
  it("a stop the doctor has not confirmed: front office takes it back, the manager may also say it was the clinic, the auditor only reads", async () => {
    const d = [row({ group: "unconfirmed", cause: "doctor" })];
    const fo = await page("fo_cashier", d), lead = await page("manager", d), audit = await page("auditor", d);
    expect([fo.includes("Tarik Catatan"), />Kendala klinik</.test(fo)]).toEqual([true, false]);
    expect([lead.includes("Tarik Catatan"), />Kendala klinik</.test(lead)]).toEqual([true, true]);
    expect(audit).not.toContain("<button");
  });
  it("a DP paid from the patient page: a practice payment is said to be one, a late or double one asks for a call", async () => {
    const x = { id: ID, branch_id: ID, patient: { id: ID, name: "Sinta", mrn: "RM-1" }, service: "Laser", starts_at: "2026-12-29T03:00:00Z", amount: 100_000, at: "2026-12-27T03:00:00Z", flag: null, simulated: true };
    const out = await page("fo_cashier", [], [], [], [x, { ...x, flag: "paid_after_expiry" }, { ...x, flag: "paid_after_cash" }]);
    for (const t of ["DP dari Halaman Pasien (3)", "tidak masuk kas", "Latihan", "Masuk setelah batas", "Dibayar dua kali", "Rp100.000"]) expect(out, t).toContain(t);
    expect(await page("auditor", [], [], [], [{ ...x, patient: { id: ID, name: null, mrn: "***1" } }])).not.toContain(`/pasien/${ID}`);
  });
  it("the auditor reads without a button and without a name", async () => {
    const out = await page("auditor", [row({ patient: { id: ID, name: null, mrn: "***1" } }), row({ group: "asked", refund_state: "requested", refund_amount: 200_000, due_at: "2026-12-27T03:00:00Z" })]);
    expect(out).not.toMatch(/Masuk Saldo|Kembalikan Uang|Buka Persetujuan/);
    expect(out).toContain("menunggu persetujuan");
  });
  it("on the visit's bill page: told to the patient once it is in the balance; nothing without a DP", async () => {
    state.visit = { ctx, role: "fo_cashier", state: "moved_to_balance", amount: 200_000, code: "arrived_not_billed", open: null };
    expect(html((await VisitDeposit({ visit: ID }))!)).toContain("DP Rp200.000 masuk saldo pasien. Beri tahu pasien.");
    state.visit = { ctx, role: "fo_cashier", state: "applied", amount: 200_000, code: "applied_on_arrival", open: null };
    expect(await VisitDeposit({ visit: ID })).toBeNull();
  });
  it("prints each DP row in its branch timezone (Makassar WITA over midnight)", async () => {
    const out = await page("owner", [row({ starts_at: "2026-12-22T16:30:00Z" })], [], [], [], [{ id: ID, name: "Makassar", timezone: "Asia/Makassar" }]);
    expect(out.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")).toContain("23 Des 2026, 00.30 WITA");
  });
  it("an approved DP refund links straight to the ready refund filter", async () => {
    const out = await page("fo_cashier", [row({ group: "asked", refund_state: "approved", refund_amount: 200_000 })]);
    expect(out).toContain('href="/piutang?lihat=refund&amp;status=siap"');
    expect(out).toContain(">Buka Refund<");
    expect(out).not.toContain("Buka Piutang &amp; Refund");
  });
});

describe("the doctor's card", () => {
  const card = async (s: unknown, closed = false) => { state.stop = s; const e = await DepositStop({ ctx, visit: ID, closed }); return e ? html(e) : ""; };
  it("no amount; the cashier's record is confirmed; nothing without a DP or on a closed visit nobody asked about", async () => {
    const open = await card({ cause: null, state: null, open: true });
    expect(open).toContain("Layanan Tidak Dilakukan");
    expect(open).not.toContain("Rp");
    expect(await card({ cause: "declined", state: "unconfirmed", open: true })).toContain("Pastikan Alasan");
    expect(await card({ cause: "declined", state: "unconfirmed", open: true }, true)).toContain("Catatan Ini Salah"); // also after the visit closed
    expect(open).not.toContain("Catatan Ini Salah");
    expect(await card({ cause: "doctor", state: "waiting", open: false })).not.toContain("<button");
    expect([await card(null), await card({ cause: null, state: null, open: true }, true)]).toEqual(["", ""]);
  });
});

describe("Tanpa Tagihan in the treatment room (P06)", () => {
  const room = async (f: object, unpaid = true) => { state.stop = { can_mark: true, items: [], complaints: [], incidents: [], ...f }; const e = await FreeCareMark({ ctx, visit: ID, item: ID, name: "Facial", started: false, unpaid }); return e ? html(e) : ""; };
  it("stopped by the bill and no complaint yet: it says what to do first; otherwise the button, or nothing", async () => {
    expect(await room({})).toContain(`/keluhan/baru?visit=${ID}`);
    expect([await room({}, false), await room({ can_mark: false })]).toEqual(["", ""]);
    const ready = await room({ complaints: [{ id: ID, at: "2026-12-20T03:00:00Z", open: true }] });
    expect([ready.includes("Tanpa Tagihan"), ready.includes("/keluhan/baru")]).toEqual([true, false]);
  });
});

describe("a form that cannot be used is refused before the database", () => {
  const f = (o: Record<string, string>) => { const x = new FormData(); for (const [k, v] of Object.entries({ key: ID, ...o })) x.set(k, v); return x; };
  it("DP: id, reason, cause, account", async () => {
    const e = async (a: typeof dp.stopAction, o: Record<string, string>) => (await a({}, f(o))).error;
    expect(await e(dp.toBalanceAction, { deposit: "x" })).toContain("DP tidak ditemukan");
    expect(await e(dp.toBalanceAction, { deposit: ID, group: "stuck" })).toContain("Tulis alasannya");
    expect(await e(dp.forfeitAction, { deposit: ID, reason: " a " })).toContain("Tulis alasannya");
    expect(await e(dp.moneyBackAction, { deposit: ID, acc_bank: "BCA" })).toContain("kosongkan ketiganya");
    expect(await e(dp.stopAction, { visit: ID, cause: "lain" })).toBe("Pilih alasannya.");
    expect(await e(dp.correctAction, { deposit: ID, kind: "x", reason: "abc" })).toBe("Pilih jenis koreksinya.");
    expect(await e(dp.undoAction, { correction: ID })).toContain("Tulis alasannya");
    expect(await e(visitedAction, { id: ID, outcome: "forfeit" })).toContain("Tulis alasannya");
    expect(await e(dp.withdrawStopAction, { visit: "x" })).toContain("DP tidak ditemukan");
    expect(await e(doctorWithdrawAction, { visit: "x" })).toContain("Kunjungan tidak ditemukan");
    expect(await e(doctorStopAction, { visit: ID, cause: "clinic" })).toBe("Pilih alasannya.");
    expect(state.asked).toBe(0);
  });
  it("a discount: a reason always, a note for 'lain', the first treatment for a touch-up (P06)", async () => {
    const e = async (o: Record<string, string>) => (await issueAction({}, f({ "item:0": ID, "qty:0": "1", "disc:0": "10.000", ...o }))).error ?? "";
    const none = await e({}), other = await e({ "why:0": "lain" }), touch = await e({ "why:0": "touch_up" });
    expect([none, other, touch].every((x) => x.length > 10)).toBe(true);
    expect(new Set([none, other, touch]).size).toBe(3);
    expect(state.asked).toBe(0);
  });
});
