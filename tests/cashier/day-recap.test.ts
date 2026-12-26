// MF-3 Rekap Harian and Operan Shift (0508): the recap says the same rupiah as the reports K1, K2, K3 and K10; whoever may still count an open drawer reads no cash and no
// sales; days, roles and other clinics are bounded; a note stays until someone finishes it, reading twice and a double press change nothing; the text names no patient.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { type DayRecap, recapText, shiftName, shiftState, unfinished } from "../../src/modules/cashier/shifts/recap-text";
import { addShiftNote, dayRecap, finishShiftNote, readShiftNotes, shiftHandover, unreadNotes } from "../../src/modules/cashier/shifts/recap";
import { myShift, submitShiftCount } from "../../src/modules/cashier/shifts/shifts";
import { topUpBalance } from "../../src/modules/packages/packages";
import { kpi } from "../../src/modules/reporting/dashboards/dashboards";
import { addDays, code, dayAt, key, packageWorld, why } from "../packages/package-world";

let w: Awaited<ReturnType<typeof packageWorld>>;
const NAME = "Pasien Rahasia Rekap";
let pid: string;
const today = dayAt();
beforeAll(async () => {
  w = await packageWorld();
  pid = await w.patient(w.A, w.A.b1, NAME);
  const item = await w.packageItem("RKP", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
  const { pkg } = await w.sell(w.FO, pid, item, 1_000_000);
  await w.perform(pid, pkg);
  await w.as(w.FO, (db) => topUpBalance(db, key(), pid, null, { method: "edc", amount: 250_000, details: { card_type: "Debit" } } as never));
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: 1 }]));
  await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "balance", amount: 250_000 }, { method: "transfer", amount: 350_000, details: { reference: "TRF-RKP-1", bank: "BCA" } }]));
}, 240_000);
afterAll(() => w?.close());

const recap = (p: Parameters<typeof w.as>[0], b: string | null = null, d: string | null = null) => w.as(p, (db) => dayRecap(db, b, d));
const total = (k: "k1" | "k2" | "k3" | "k10") => w.as(w.OWN, (db) => kpi(db, { kpi: k, from: today, to: today, branchId: w.A.b1 })).then((r) => Number(r.total));

describe("Rekap Harian", () => {
  it("says the figures of the reports to the rupiah", async () => {
    const r = await recap(w.OWN, w.A.b1);
    expect([r.received, r.delivered, r.sales]).toEqual([await total("k1"), await total("k2"), await total("k3")]);
    expect(r.received).toBe(1_600_000);
    expect(r).toMatchObject({ blind: false, today: true, top_ups: 250_000, balance_used: 250_000, treatments_done: 1, open_bills: { n: 1, total: 400_000 } });
    expect(r.money.reduce((s, m) => s + Number(m.amount), 0) - Number(r.refunds)).toBe(r.received);
    expect(r.money.find((m) => m.method === "balance")).toBeUndefined();
    expect(r.patients.new + r.patients.returning).toBe(1);
    expect(r.staff).toEqual([expect.objectContaining({ role: "doctor", n: 1 })]);
  });
  it("hides cash, sums and sales from whoever may still count the open drawer, and says the day is not finished", async () => {
    for (const p of [w.FO, w.MGR]) {
      const r = await recap(p);
      expect([r.blind, r.received, r.sales, r.top_ups, r.target]).toEqual([true, null, null, null, null]);
      expect(r.money.find((m) => m.method === "cash")!.amount).toBeNull();
      expect(r.money.find((m) => m.method === "edc")!.amount).toBe(250_000);
      // A10-01: with the other ways to pay in view, the value of what was given would tell the cashier the cash; the manager reads it in the reports too
      expect(r.delivered).toBe(p === w.FO ? null : await total("k2"));
      const t = recapText(r);
      expect(t).toContain(`*Nilai tindakan, konsultasi, dan produk diserahkan* (tanpa PPN): ${p === w.FO ? "setelah shift ditutup" : "Rp"}`);
      expect(t).toContain("BELUM SELESAI: Shift");
      expect(t).not.toContain("1.000.000");
    }
  });
  it("names no patient, neither in the answer nor in the text", async () => {
    const r = await recap(w.OWN, w.A.b1);
    expect(JSON.stringify(r) + recapText(r)).not.toMatch(new RegExp(`${NAME}|${pid}`));
    expect(recapText(r)).toContain("*Uang masuk*: Rp1.600.000");
  });
  it("shows everything after the drawer is counted; the desk sees only its own difference", async () => {
    const s = (await w.as(w.FO, (db) => myShift(db)))!;
    await w.as(w.FO, (db) => submitShiftCount(db, key(), s.id, { countedCash: 1_000_000 }));
    const r = await recap(w.FO);
    expect([r.blind, r.received, r.delivered, r.shifts[0].variance]).toEqual([false, 1_600_000, await total("k2"), 0]);
    expect(unfinished(r).join()).not.toContain("masih buka");
    const other = await w.person(w.A, "fo_cashier", w.A.b1);
    expect((await recap(other)).shifts[0].variance).toBeNull();
  });
  it("names a drawer by its cashier, with the hours when one person had two that day, and says how it stands", () => {
    const x = (o: object) => ({ id: "1", cashier: "Rina (FO/Kasir)", state: "closed", opened_at: "2026-12-25T01:00:00Z", closed_at: "2026-12-25T07:27:00Z", variance: 0, ...o }) as DayRecap["shifts"][number];
    const a = x({}); const b = x({ id: "2", state: "open", opened_at: "2026-12-25T07:28:00Z", closed_at: null, variance: null });
    const day = (shifts: DayRecap["shifts"]) => ({ timezone: "Asia/Jakarta", shifts }) as DayRecap;
    expect(shiftName(a, day([a]))).toBe("Rina");
    expect([a, b].map((s) => shiftName(s, day([a, b])))).toEqual(["Rina, 08.00 sampai 14.27", "Rina, 14.28"]);
    expect([a, b, x({ variance: -5000 }), x({ state: "recount" }), x({ state: "pending_approval" })].map(shiftState)).toEqual(["Cocok", "Masih buka", "Selisih −Rp5.000", "Perlu dihitung ulang", "Menunggu persetujuan"]);
  });
  it("says in the copied text what the page says of every drawer, also of one that is open or must be counted again", async () => {
    const real = await recap(w.OWN, w.A.b1);
    const s = (id: string, cashier: string, state: string, opened_at: string, closed_at: string | null, variance: number | null) => ({ id, cashier, state, opened_at, closed_at, variance }) as DayRecap["shifts"][number];
    const t = recapText({ ...real, day: "2026-12-25", timezone: "Asia/Jakarta", shifts: [s("1", "Rina (FO/Kasir)", "closed", "2026-12-24T13:00:00Z", "2026-12-25T07:27:00Z", 0), s("2", "Rina (FO/Kasir)", "open", "2026-12-25T07:28:00Z", null, null),
      s("3", "Fajar", "recount", "2026-12-25T01:00:00Z", "2026-12-25T08:00:00Z", null), s("4", "Nadia", "pending_approval", "2026-12-25T01:00:00Z", "2026-12-25T08:00:00Z", -5000)] });
    expect(t.split("\n").filter((l) => l.startsWith("Laci "))).toEqual(["Laci Rina, 24 Des 20.00 sampai 14.27: cocok", "Laci Rina, 14.28: masih buka", "Laci Fajar: perlu dihitung ulang", "Laci Nadia: menunggu persetujuan"]);
    expect(t).toContain("BELUM SELESAI: Shift Rina, 14.28 masih buka; Shift Fajar perlu dihitung ulang; Selisih shift Nadia menunggu persetujuan");
    expect(t).not.toMatch(/Layanan selesai|mendadak/);
  });

  it("bounds the days, the roles, the branches and the clinic", async () => {
    expect(await why(recap(w.FO, null, addDays(today, -8)))).toContain("ERR_INVALID_INPUT");
    expect((await recap(w.FO, null, addDays(today, -7))).received).toBe(0);
    expect(await why(recap(w.OWN, w.A.b1, addDays(today, 2)))).toContain("ERR_INVALID_INPUT");
    expect(await code(recap(w.DOC))).toBe("ERR_FORBIDDEN");
    expect(await code(recap(w.FO2, w.A.b1))).toMatch(/ERR_NOT_FOUND|ERR_FORBIDDEN/);
    expect(await code(recap(w.BOWN, w.A.b1))).toBe("ERR_NOT_FOUND");
    expect((await recap(w.OWN, w.A.b2)).money).toEqual([]);
  });
});

describe("Operan Shift", () => {
  const list = (p = w.MGR) => w.as(p, (db) => shiftHandover(db));
  it("keeps a note until it is finished; pressed twice it is one note", async () => {
    const k = key();
    const add = () => w.as(w.FO, (db) => addShiftNote(db, k, null, { body: "Mesin EDC dipinjam apotek", forStaffId: w.MGR.staffId }));
    await add();
    await add();
    const n = (await list()).notes;
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ state: "open", for_me: true, read: false, mine: false });
    expect(await w.as(w.MGR, (db) => unreadNotes(db, w.A.b1))).toBe(1);
    expect(await w.as(w.FO, (db) => unreadNotes(db, w.A.b1))).toBe(0); // its writer has read it
    expect(await w.as(w.MGR, (db) => readShiftNotes(db, null, [n[0].id]))).toBe(1);
    expect(await w.as(w.MGR, (db) => readShiftNotes(db, null, [n[0].id]))).toBe(0);
    expect((await list(w.FO)).notes[0].readers).toHaveLength(1);
    expect((await list()).notes[0].state).toBe("open"); // read is not done
    await w.as(w.MGR, (db) => finishShiftNote(db, n[0].id));
    await w.as(w.FO, (db) => finishShiftNote(db, n[0].id));
    expect((await list()).notes[0]).toMatchObject({ state: "done" });
    expect(await w.as(w.MGR, (db) => unreadNotes(db, w.A.b1))).toBe(0);
  });
  it("counts what is still open by itself", async () => {
    expect((await list()).matters.open_bills).toBe(1);
  });
  it("refuses empty text, a person of another branch, a reader, another branch and another clinic", async () => {
    const add = (p: Parameters<typeof w.as>[0], b: string | null, n: { body: string; forStaffId?: string }) => why(w.as(p, (db) => addShiftNote(db, key(), b, n)));
    expect(await add(w.FO, null, { body: " a " })).toContain("ERR_INVALID_INPUT");
    expect(await add(w.FO, null, { body: "Untuk cabang lain", forStaffId: w.FO2.staffId })).toContain("ERR_INVALID_INPUT");
    expect(await add(w.FIN, w.A.b1, { body: "Dari keuangan" })).toContain("ERR_FORBIDDEN");
    const { notes } = await list();
    expect(await code(w.as(w.FO2, (db) => finishShiftNote(db, notes[0].id)))).toBe("ERR_NOT_FOUND");
    expect(await code(w.as(w.BOWN, (db) => finishShiftNote(db, notes[0].id)))).toBe("ERR_NOT_FOUND");
    expect(await w.h.admin.query(`update shift_notes set body = 'lain'`).then(() => "ok", (e) => e.code)).toBe("42501");
  });
});
