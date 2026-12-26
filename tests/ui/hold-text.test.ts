// P08 words without a database: the notes of an unpaid online booking, the state of the lawyer's lock, the DP sentence of the public booking page and the
// refusals the actions make before they reach the database.
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ asked: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath() {} }));
vi.mock("next/navigation", () => ({ redirect() {} }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => { state.asked++; return { kind: "blocked" }; }, appPool: async () => ({}) }));
import { dpNote, payBy, priceText } from "../../src/modules/public-site/booking/model";
import * as hold from "../../src/app/(app)/jadwal/hold-actions";
import { NEXT_STEP, noteText, stepText } from "../../src/app/(app)/jadwal/hold-text";
import { legalAction } from "../../src/app/(app)/pengaturan/syarat-dp/actions";
import { asRead, FORFEIT_WARNING, stateText } from "../../src/app/(app)/pengaturan/syarat-dp/model";
import type { HoldNote } from "../../src/modules/cashier/deposits/holds";

const ID = "0197f0a0-0000-7000-8000-000000000001";
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries({ id: ID, key: ID, ...o })) f.set(k, v); return f; };
beforeEach(() => { state.asked = 0; });

describe("words", () => {
  it("money that came late says when, whether it was in time and where it enters the books", () => {
    const n: HoldNote = { kind: "late_money", at: "2027-01-05T03:00:00Z", by: "Ayu", sent_at: "2027-01-04T03:00:00Z", on_time: false, amount: 200_000, reference: "TRF-1", outcome: "refund", reason: null, new_id: null };
    const t = noteText(n, "Asia/Jakarta");
    for (const x of ["Rp200.000", "TRF-1", "setelah batas DP", "uang dikembalikan", "oleh Ayu"]) expect(t).toContain(x);
    expect(NEXT_STEP.refund).toContain("transfer");
  });
  it("late money in the list says the step that is still open", () => {
    expect(stepText({ step: "lapsed", outcome: null })).toBe("");
    expect(stepText({ step: "receive", outcome: "refund" })).toBe(NEXT_STEP.refund);
    expect(stepText({ step: "refund", outcome: "refund" })).toContain("Ajukan pencairan");
    for (const t of [...Object.values(NEXT_STEP), stepText({ step: "refund", outcome: "refund" })]) expect(t).not.toMatch(/[—_]/);
  });
  it("the lock: closed for patients, practice on a copy, open with its limit", () => {
    const base = { approved: false, practice: false, switched_on: false, forfeits: null, max_amount: null, responsible: null, approved_on: null };
    expect(stateText(base).text).toContain("DP tertutup untuk pasien");
    expect(stateText({ ...base, practice: true }).text).toContain("data latihan");
    const on = stateText({ ...base, approved: true, forfeits: false, max_amount: 200_000, responsible: "Sari Dewi", approved_on: "2026-12-24" }).text;
    for (const x of ["tanpa DP hangus", "Sari Dewi", "sampai Rp200.000"]) expect(on).toContain(x);
  });
  it("the booking page says who pays and shows the stored terms; without the rule nothing", () => {
    const rule = { dpBooking: true, dpTerms: "Uang muka (DP) Rp{jumlah} adalah bagian dari harga layanan." };
    expect(dpNote(150_000, rule)).toBe("Uang muka (DP) Rp150.000 adalah bagian dari harga layanan.");
    expect(dpNote(150_000, rule, true)).toMatch(/^Pasien baru: DP Rp150\.000\. Pasien lama tidak perlu DP\. Uang muka/);
    expect(dpNote(150_000, { dpBooking: false, dpTerms: rule.dpTerms })).toBeNull();
    expect(dpNote(null, rule)).toBeNull();
    expect(payBy("2027-01-05T07:00:00Z", "Asia/Jakarta")).toBe("Selasa, 5 Jan 2027, 14.00 WIB");
    expect(payBy("x", "Asia/Jakarta")).toBeNull();
  });
  it("the text as the patient reads it: the clinic's hours, no hours at a limit of 0; the warning names the risk", () => {
    const t = "DP Rp{jumlah}. Beri tahu kami paling lambat {jam} jam sebelumnya. Hubungi {kontak}.";
    expect(asRead(t, 24)).toContain("paling lambat 24 jam sebelumnya");
    expect(asRead(t, 0)).toContain("Beri tahu kami sebelum jam janji.");
    expect(asRead(t, 24)).not.toMatch(/[{}]/);
    expect(FORFEIT_WARNING).toContain("diancam pidana");
  });
});

describe("an unusable form never reaches the database", () => {
  it("holds, late money and the DP terms", async () => {
    const late = { amount: "200.000", reference: "TRF-900100", outcome: "refund", sent_on: "2027-01-04", sent_time: "10:00", tz: "Asia/Jakarta" };
    const legal = { kind: "approved", approved_on: "2027-01-04", responsible: "Pemilik Sintetis", forfeits: "0", max_amount: "200.000", version: "2" };
    for (const [act, f, says] of [
      [hold.proofAction, { reference: "12" }, "nomor referensi"], [hold.endHoldAction, { reason: "x" }, "alasannya"], [hold.waiveAction, {}, "alasannya"], [hold.releaseAction, { id: "x" }, "tidak ditemukan"],
      [hold.arriveLateAction, { at: "" }, "jam datang"], [hold.lateMoneyAction, { ...late, amount: "0" }, "jumlah"], [hold.lateMoneyAction, { ...late, outcome: "x" }, "pilihan"],
      [hold.lateMoneyAction, { ...late, sent_time: "" }, "jam kirim"], [legalAction, { ...legal, responsible: "" }, "penanggung jawab"], [legalAction, { ...legal, forfeits: "1" }, "penasihat hukum"], [legalAction, { ...legal, forfeits: "1", lawyer: "Penasihat Sintetis" }, "peringatannya"], [legalAction, { ...legal, forfeits: "" }, "teks"], [legalAction, { ...legal, max_amount: "" }, "DP tertinggi"],
    ] as const) expect((await act({}, form(f))).error, says).toContain(says);
    expect(state.asked).toBe(0);
    await hold.lateMoneyAction({}, form(late));
    await legalAction({}, form(legal));
    expect(state.asked).toBe(2);
  });
});

it("a treatment for Rp0 says Rp0 on the public booking page, never the word null", () => {
  const t = (...prices: number[]) => ({ slug: "konsultasi", prices: prices.map((amount, i) => ({ branchSlug: `c${i}`, amount })) }) as unknown as Parameters<typeof priceText>[0];
  expect([t(0), t(0, 350_000), t(350_000), t()].map((x) => priceText(x))).toEqual(["Rp0", "Mulai Rp0", "Rp350.000", null]);
});
