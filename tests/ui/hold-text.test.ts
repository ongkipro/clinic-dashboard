// P08 words without a database: the notes of an unpaid online booking, the state of the lawyer's lock, the DP sentence of the public booking page and the
// refusals the actions make before they reach the database.
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ asked: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath() {} }));
vi.mock("next/navigation", () => ({ redirect() {} }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => { state.asked++; return { kind: "blocked" }; }, appPool: async () => ({}) }));
import { dpNote, payBy } from "../../src/app/(public)/[slug]/booking/model";
import * as hold from "../../src/app/(app)/jadwal/hold-actions";
import { NEXT_STEP, noteText, stepText } from "../../src/app/(app)/jadwal/hold-text";
import { legalAction } from "../../src/app/(app)/pengaturan/syarat-dp/actions";
import { stateText } from "../../src/app/(app)/pengaturan/syarat-dp/model";
import { TREATMENT_TERMS_DRAFT } from "../../src/modules/public-site/legal-drafts";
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
    const base = { approved: false, practice: false, switched_on: false, forfeits: null, max_amount: null };
    expect(stateText(base).text).toContain("DP tertutup untuk pasien");
    expect(stateText({ ...base, practice: true }).text).toContain("data latihan");
    expect(stateText({ ...base, approved: true, forfeits: false, max_amount: 200_000 }).text).toContain("sampai Rp200.000, tanpa aturan DP hangus");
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
  it("the treatment terms draft frees the clinic from nothing and refuses no refund (DEPOSIT-17)", () => {
    const all = TREATMENT_TERMS_DRAFT.flatMap((p) => p.lines).join(" ");
    expect(TREATMENT_TERMS_DRAFT).toHaveLength(3);
    for (const x of ["boleh menolak tindakan", "tidak menggantikan persetujuan tindakan", "{kontak}", "Klinik tetap bertanggung jawab"]) expect(all).toContain(x);
    expect(all).not.toMatch(/tidak dapat dikembalikan|tidak bertanggung jawab/);
  });
});

describe("an unusable form never reaches the database", () => {
  it("holds, late money and the lawyer's answer", async () => {
    const late = { amount: "200.000", reference: "TRF-900100", outcome: "refund", sent_on: "2027-01-04", sent_time: "10:00", tz: "Asia/Jakarta" };
    const legal = { kind: "approved", approved_on: "2027-01-04", lawyer: "Advokat Sintetis", forfeits: "0", max_amount: "200.000", version: "1" };
    for (const [act, f, says] of [
      [hold.proofAction, { reference: "12" }, "nomor referensi"], [hold.endHoldAction, { reason: "x" }, "alasannya"], [hold.waiveAction, {}, "alasannya"], [hold.releaseAction, { id: "x" }, "tidak ditemukan"],
      [hold.arriveLateAction, { at: "" }, "jam datang"], [hold.lateMoneyAction, { ...late, amount: "0" }, "jumlah"], [hold.lateMoneyAction, { ...late, outcome: "x" }, "pilihan"],
      [hold.lateMoneyAction, { ...late, sent_time: "" }, "jam kirim"], [legalAction, { ...legal, lawyer: "" }, "nama advokat"], [legalAction, { ...legal, forfeits: "" }, "teks"], [legalAction, { ...legal, max_amount: "" }, "DP tertinggi"],
    ] as const) expect((await act({}, form(f))).error, says).toContain(says);
    expect(state.asked).toBe(0);
    await hold.lateMoneyAction({}, form(late));
    await legalAction({}, form(legal));
    expect(state.asked).toBe(2);
  });
});
