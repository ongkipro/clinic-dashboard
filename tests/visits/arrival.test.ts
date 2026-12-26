// GAPS N02 (0229): arrival, queue and closing the visit. Done when: a visit with an unsigned draft and a paid, not performed facial lists both in
// the question and still closes; "Data belum lengkap" goes away when the record is complete; an examined patient is never "Menunggu"; the staff
// on duty equal Jadwal Staf for that day. Plus Keperluan with its double press, "Paket aktif", and each reader's refusals (role, branch, clinic).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { openExam } from "../../src/modules/clinical/exam/exam";
import { upsertRoom } from "../../src/modules/org/branches/branches";
import { reserveSession } from "../../src/modules/packages/packages";
import { dutyToday } from "../../src/modules/scheduling/rosters/duty";
import { branchLeave, weekShifts } from "../../src/modules/scheduling/rosters/rosters";
import { listStaff } from "../../src/modules/org/staff/staff";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { beingServed, callTicket, displayFeed, pairDisplay, queueBoard, walkIn } from "../../src/modules/visits/queue/queue";
import { VISIT_PURPOSES } from "../../src/modules/visits/schema";
import { arrivalFacts, closeVisit, closingOpen } from "../../src/modules/visits/visits";
import { addDays, code, dayAt, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";

vi.mock("server-only", () => ({}));
const { ClosingNote } = await import("../../src/app/(app)/hari-ini/closing-note");
const { ArrivalBadges } = await import("../../src/app/(app)/antrean/badges");
const { PURPOSE } = await import("../../src/app/(app)/antrean/labels");
const { readBranchToday } = await import("../../src/app/(app)/ringkasan/cabang/today");

let w: PackageWorld;
let CS: P;
let AP: P;
beforeAll(async () => {
  w = await packageWorld();
  CS = await w.person(w.A, "central_cs");
  AP = await w.person(w.A, "admin_pusat");
}, 300_000);
afterAll(async () => { await w?.close(); });

const facts = (p: P, branch = w.A.b1) => w.as(p, (db) => arrivalFacts(db, branch));
const left = (p: P, v: string) => w.as(p, (db) => closingOpen(db, v));
async function pay(pid: string, visit: string, itemId: string, amount: number, quantity = 1, paid = true) {
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: visit }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId, quantity }]));
  if (paid) await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount, cashTendered: amount }]));
}

describe("closing names what is open", () => {
  it("an unsigned draft and a paid facial that was not done are both named, without an amount, and the visit still closes", async () => {
    const pid = await w.patient(w.A, w.A.b1, "Pasien Tutup");
    const v = await w.visit(pid, w.A.b1);
    expect(await left(w.FO, v)).toEqual({ doctor: null, undone: [], requests: [] });
    await w.as(w.DOC, (db) => openExam(db, key(), v));
    await pay(pid, v, w.facial, 600_000);
    const doctor = (await w.h.admin.query(`select display_name from staff where id = $1`, [w.DOC.staffId])).rows[0].display_name as string;
    const open = { doctor, undone: [{ name: "Facial Paket", quantity: 1, package: false }], requests: [] };
    for (const p of [w.FO, w.MGR, w.OWN, AP]) expect(await left(p, v), p.role).toEqual(open);
    const html = renderToStaticMarkup(createElement(ClosingNote, { reading: false, open }));
    expect(html).toContain(`Pemeriksaan ${doctor} belum ditandatangani`);
    expect(html).toContain("Sudah dibayar, belum dikerjakan: Facial Paket.");
    await w.as(w.FO, (db) => closeVisit(db, key(), v));
    expect((await w.h.admin.query(`select closed_at is not null as closed from visits where id = $1`, [v])).rows[0].closed).toBe(true);
  }, 60_000);

  it("a treatment that started leaves the list; an unpaid bill is not on it; a held package session is, and goes back when the visit closes", async () => {
    const pid = await w.patient(w.A, w.A.b1, "Pasien Dikerjakan");
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    await pay(pid, v, w.facial, 600_000, 1, false);
    expect((await left(w.FO, v)).undone).toEqual([]);
    const other = await w.patient(w.A, w.A.b1, "Pasien Selesai");
    const b = await w.visitWith(other, w.A.b1, [w.facialV]);
    await pay(other, b.v, w.facial, 600_000);
    expect((await left(w.FO, b.v)).undone).toHaveLength(1);
    const e = await w.as(w.DOC, (db) => startTreatment(db, key(), b.v, { planItemId: b.items[0], performerId: w.DOC.staffId, identityConfirmed: true }));
    expect((await left(w.FO, b.v)).undone).toEqual([]);
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
    expect((await left(w.FO, b.v)).undone).toEqual([]);
    expect(items).toHaveLength(1);

    const holder = await w.patient(w.A, w.A.b1, "Pasien Sesi");
    const { pkg } = await w.sell(w.FO, holder, await w.packageItem("N02A", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]), 1_000_000);
    const hv = await w.visit(holder, w.A.b1);
    await w.as(w.FO, (db) => reserveSession(db, key(), pkg, hv));
    const held = await left(w.FO, hv);
    expect(held.undone).toEqual([{ name: "Facial Paket", quantity: 1, package: true }]);
    expect(renderToStaticMarkup(createElement(ClosingNote, { reading: false, open: held }))).toContain("Facial Paket (sesi paket). Sesi paket kembali ke paketnya");
    await w.as(w.FO, (db) => closeVisit(db, key(), hv));
    expect((await w.sessions(pkg)).map((x) => x.state)).toEqual(["available", "available"]);
  }, 60_000);

  it("a failed read is said, and nothing is drawn when nothing is open", () => {
    const draw = (open: Parameters<typeof ClosingNote>[0]["open"], reading = false) => renderToStaticMarkup(createElement(ClosingNote, { reading, open }));
    expect(draw(null)).toContain("Kunjungan tetap bisa ditutup.");
    expect(draw(undefined, true)).toContain("Memeriksa");
    expect(draw({ doctor: null, undone: [], requests: [] })).not.toContain("<p");
  });

  it("refuses other roles, another branch and another clinic", async () => {
    const v = await w.visit(await w.patient(w.A, w.A.b1), w.A.b1);
    for (const p of [w.DOC, w.NUR, w.BC, w.PH, w.FIN, w.AU, CS]) expect(await code(left(p, v)), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [w.FO2, w.MGR2, w.BMGR, w.BOWN]) expect(await code(left(p, v)), p.role).toBe("ERR_NOT_FOUND");
  });
});

describe("beside a name today", () => {
  it("Data belum lengkap stands on an online booking's record until its parts are filled, on the visit and on an arrival", async () => {
    const pid = await w.patient(w.A, w.A.b1, "Pasien Online");
    const v = await w.visit(pid, w.A.b1);
    expect((await facts(w.FO)).missing[pid]).toEqual([]);
    const set = async (sql: string) => {
      await w.h.admin.query(`alter table patients disable trigger user`);
      try { await w.h.admin.query(`update patients set ${sql} where id = $1`, [pid]); } finally { await w.h.admin.query(`alter table patients enable trigger user`); }
    };
    await set(`religion = 'belum_diisi', education = 'belum_diisi', occupation = 'Belum diisi'`);
    const f = await facts(w.FO);
    expect(f.missing[pid]).toEqual(["agama", "pekerjaan", "pendidikan"]);
    expect(f.visits[v].patientId).toBe(pid);
    const html = renderToStaticMarkup(createElement(ArrivalBadges, { patientId: pid, name: "Pasien Online", missing: f.missing[pid], openPack: true }));
    expect(html).toMatch(new RegExp(`href="/pasien/${pid}\\?bagian=data-diri"[^>]*>.*Data belum lengkap`));
    await set(`religion = 'islam', education = 's1', occupation = 'Karyawan'`);
    expect((await facts(w.FO)).missing[pid]).toEqual([]);
    expect(renderToStaticMarkup(createElement(ArrivalBadges, { patientId: pid, name: "Pasien Online", missing: [], openPack: true }))).toBe("");
  });

  it("Paket aktif shows while a session can be used, Sesi paket dipesan once one is held here; it links only for a role that may open it", async () => {
    const pid = await w.patient(w.A, w.A.b1, "Pasien Paket Aktif");
    const { pkg } = await w.sell(w.FO, pid, await w.packageItem("N02B", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]), 1_000_000);
    const v = await w.visit(pid, w.A.b1);
    const none = await w.visit(await w.patient(w.A, w.A.b1), w.A.b1);
    const f = await facts(AP);
    expect([f.visits[v].package, f.visits[none].package]).toEqual(["active", null]);
    expect(JSON.stringify(f)).not.toMatch(/1000000|amount|price/);
    const draw = (openPack: boolean) => renderToStaticMarkup(createElement(ArrivalBadges, { patientId: pid, name: "Pasien", pack: "active", openPack }));
    expect(draw(true)).toContain(`href="/kasir/paket-saldo/${pid}"`);
    expect(draw(false)).not.toContain("href");
    await w.as(w.FO, (db) => reserveSession(db, key(), pkg, v));
    expect((await facts(w.FO)).visits[v].package).toBe("reserved");
    // past its last day it is no longer offered
    const old = await w.patient(w.A, w.A.b1, "Pasien Paket Habis");
    const gone = await w.sell(w.FO, old, await w.packageItem("N02C", 1_000_000, [{ serviceItemId: w.facial, count: 1 }]), 1_000_000);
    await w.setEnd(gone.pkg, `${dayAt(-1)} 23:59`);
    const ov = await w.visit(old, w.A.b1);
    expect((await facts(w.FO)).visits[ov].package).toBeNull();
  }, 60_000);

  it("refuses other roles, another branch and another clinic; a visit of another branch is not in it", async () => {
    for (const p of [w.DOC, w.NUR, w.BC, w.PH, w.FIN, w.AU, CS]) expect(await code(facts(p)), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [w.FO2, w.MGR2, w.BMGR, w.BOWN]) expect(await code(facts(p)), p.role).toBe("ERR_NOT_FOUND");
    const v = await w.visit(await w.patient(w.A, w.A.b1), w.A.b1);
    expect(Object.keys((await facts(w.FO2, w.A.b2)).visits)).not.toContain(v);
  });
});

describe("Keperluan of a walk-in", () => {
  it("is optional, is stored, and a double press opens one visit; the same key with another purpose is refused", async () => {
    expect(Object.keys(PURPOSE)).toEqual([...VISIT_PURPOSES]);
    const pid = await w.patient(w.A, w.A.b1, "Pasien Keperluan");
    const k = key();
    const go = (purpose: string | null, kk = k) => w.as(w.FO, (db) => walkIn(db, kk, pid, null, false, purpose));
    const [one, two] = await Promise.all([go("kontrol"), go("kontrol")]);
    expect(two.visitId).toBe(one.visitId);
    expect((await w.h.admin.query(`select id, purpose from visits where patient_id = $1`, [pid])).rows).toEqual([{ id: one.visitId, purpose: "kontrol" }]);
    expect(await code(go("produk"))).toBe("ERR_IDEMPOTENCY_CONFLICT");
    expect((await facts(w.FO)).visits[one.visitId]).toMatchObject({ purpose: "kontrol", service: null });
    const plain = await w.as(w.FO, async (db) => walkIn(db, key(), await w.patient(w.A, w.A.b1), null));
    expect((await facts(w.FO)).visits[plain.visitId].purpose).toBeNull();
    // the word is not in the event
    const events = (await w.h.admin.query(`select payload::text as p from domain_events where aggregate_id = $1`, [one.visitId])).rows;
    expect(events.length).toBeGreaterThan(0);
    expect(events.map((x) => x.p).join()).not.toContain("kontrol");
  });

  it("refuses an unknown word, other roles, another branch and another clinic's patient", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const go = (p: P, branch: string | null = null, purpose = "produk") => why(w.as(p, (db) => walkIn(db, key(), pid, branch, false, purpose)));
    expect(await go(w.FO, null, "keranjang")).toBe("ERR_INVALID_INPUT:purpose");
    for (const p of [w.DOC, w.NUR, w.BC, w.PH, w.FIN, CS]) expect(await go(p), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await go(w.FO, w.A.b2)).toMatch(/^ERR_NOT_FOUND/);
    expect(await go(w.BMGR)).toMatch(/^ERR_NOT_FOUND/);
    expect((await w.h.admin.query(`select count(*)::int as n from visits where patient_id = $1`, [pid])).rows[0].n).toBe(0);
  });
});

describe("a number is served when the work starts", () => {
  it("an examined patient is never waiting, on the board and on the TV; a later call shows as called until the treatment starts", async () => {
    await w.as(w.OWN, (db) => upsertRoom(db, w.A.b1, { name: "Konsul N02", kind: "consultation" }));
    const room = (await w.h.admin.query(`select id from rooms where branch_id = $1 and name = 'Konsul N02'`, [w.A.b1])).rows[0].id as string;
    const { token } = await w.as(w.OWN, (db) => pairDisplay(db, key(), w.A.b1, "TV N02"));
    const wait = await w.as(w.FO, async (db) => walkIn(db, key(), await w.patient(w.A, w.A.b1), null));
    const seen = await w.as(w.FO, async (db) => walkIn(db, key(), await w.patient(w.A, w.A.b1), null));
    const look = async (visit: string) => {
      const t = (await w.as(w.FO, (db) => queueBoard(db, null))).tickets.find((x) => x.visitId === visit)!;
      return { t, served: beingServed(t, (await facts(w.FO)).visits[visit]?.servedAt) };
    };
    expect((await look(seen.visitId)).served).toBe(false);
    expect((await displayFeed(w.app, token!))!.next).toEqual(expect.arrayContaining([wait.number, seen.number]));
    await w.as(w.DOC, (db) => openExam(db, key(), seen.visitId));
    const now = await look(seen.visitId);
    expect([now.t.state, now.served]).toEqual(["waiting", true]);
    const next = (await displayFeed(w.app, token!))!.next;
    expect(next).toContain(wait.number);
    expect(next).not.toContain(seen.number);
    // called on to another room: called again, not served since
    await w.as(w.FO, (db) => callTicket(db, key(), now.t.id, room));
    expect(await look(seen.visitId)).toMatchObject({ t: { state: "called" }, served: false });
    await w.as(w.FO, (db) => closeVisit(db, key(), seen.visitId));
    expect(await look(seen.visitId)).toMatchObject({ t: { state: "done" }, served: false });
  }, 60_000);

  it("the rule itself: skipped or called before the start counts as served, after it not, done never", () => {
    const at = new Date("2026-12-24T03:00:00Z");
    const before = new Date(at.getTime() - 60_000);
    const after = new Date(at.getTime() + 60_000);
    expect([["waiting", null], ["called", before], ["called", after], ["skipped", null], ["skipped", after], ["done", before]].map(([state, calledAt]) => beingServed({ state, calledAt } as never, at)))
      .toEqual([true, true, false, true, false, false]);
    expect(beingServed({ state: "waiting", calledAt: null }, null)).toBe(false);
  });
});

describe("Bertugas hari ini", () => {
  it("equals Jadwal Staf and the manager's home for the day: names, roles, hours; who is away without the reason", async () => {
    const today = dayAt();
    const add = (staff: string, starts: string, ends: string, kind = "work", branch = w.A.b1, day = today) => w.h.admin.query(
      `insert into staff_shifts (tenant_id, branch_id, staff_id, shift_date, starts, ends, kind, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [w.A.tenantId, branch, staff, day, starts, ends, kind, w.OWN.staffId]);
    await add(w.DOC.staffId, "09:00", "12:00");
    await add(w.DOC.staffId, "13:00", "17:00");
    await add(w.NUR.staffId, "08:00", "16:00");
    await add(w.BC.staffId, "08:00", "16:00");
    await add(w.FO.staffId, "08:00", "16:00", "work", w.A.b1, addDays(today, 1)); // tomorrow only
    await w.h.admin.query(
      `insert into staff_leave (tenant_id, branch_id, staff_id, kind, from_date, to_date, reason, created_by) values ($1, $2, $3, 'sick', $4, $4, 'Demam tinggi', $5)`,
      [w.A.tenantId, w.A.b1, w.BC.staffId, today, w.OWN.staffId]);
    const duty = await w.as(w.FO, (db) => dutyToday(db, w.A.b1));
    expect(duty.today).toBe(today);
    expect(duty.staff.map((s) => [s.id, s.roles, s.hours, s.away]).sort()).toEqual([
      [w.DOC.staffId, ["doctor"], [{ starts: "09:00", ends: "12:00" }, { starts: "13:00", ends: "17:00" }], false],
      [w.NUR.staffId, ["nurse"], [{ starts: "08:00", ends: "16:00" }], false],
      [w.BC.staffId, ["bc"], [{ starts: "08:00", ends: "16:00" }], true],
    ].sort());
    expect(JSON.stringify(duty)).not.toMatch(/sick|Demam/);
    expect(await w.as(CS, (db) => dutyToday(db, w.A.b1))).toEqual(duty);
    // the same rows Jadwal Staf draws, read as its owner reads them
    const [names, shifts, leave] = await w.as(w.OWN, async (db) => [
      new Map((await listStaff(db)).map((s) => [s.staffId, s.name])), (await weekShifts(db, w.A.b1, today)).filter((x) => x.date === today && x.kind === "work"), await branchLeave(db, w.A.b1, today, today),
    ] as const);
    expect(duty.staff.flatMap((s) => s.hours.map((x) => `${s.name} ${x.starts}-${x.ends}`)).sort()).toEqual(shifts.map((x) => `${names.get(x.staffId)} ${x.starts}-${x.ends}`).sort());
    expect(duty.staff.filter((s) => s.away).map((s) => s.id)).toEqual(leave.map((l) => l.staffId));
    // and the list on the manager's home
    const home = (await w.as(w.MGR, (db) => readBranchToday(db, w.A.b1))).staff;
    expect(duty.staff.filter((s) => !s.away).map((s) => s.id).sort()).toEqual(home.present.map((s) => s.staffId).sort());
    expect(duty.staff.filter((s) => s.away).map((s) => s.id)).toEqual(home.absent.map((s) => s.staffId));
  }, 60_000);

  it("refuses the roles with Jadwal Staf or without a reason to know, another branch and another clinic", async () => {
    const ask = (p: P, b = w.A.b1) => code(w.as(p, (db) => dutyToday(db, b)));
    for (const p of [w.OWN, AP, w.MGR, w.DOC, w.NUR, w.BC, w.PH, w.FIN, w.AU]) expect(await ask(p), p.role).toBe("ERR_FORBIDDEN");
    expect(await ask(w.FO2)).toBe("ERR_NOT_FOUND");
    expect(await ask(CS, w.B.b1)).toBe("ERR_NOT_FOUND");
    expect(await ask(await w.person(w.B, "central_cs"))).toBe("ERR_NOT_FOUND");
  });
});

it("0229 only adds: no table or row is dropped, visit_close is not in it", () => {
  const sql = readFileSync(join(import.meta.dirname, "../../drizzle/0229_visit_arrival.sql"), "utf8");
  expect(sql).not.toMatch(/\b(DROP|TRUNCATE|DELETE)\b|FUNCTION public\.visit_close\(/);
});
