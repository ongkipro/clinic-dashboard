// The day of the front desk (0574): a visit nobody started is closed as "pulang sebelum dilayani" with why and is counted; Keperluan is set after the number too;
// the TV drops a number once somebody serves it; digits alone find a No. RM. Each with its refusals: step, role, other branch, other clinic, double press.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recordSource } from "../../src/modules/crm/sources/sources";
import { kasirQueue } from "../../src/modules/cashier/kasir/kasir";
import { getShift, myShift, openShift } from "../../src/modules/cashier/shifts/shifts";
import { openExam } from "../../src/modules/clinical/exam/exam";
import { upsertRoom } from "../../src/modules/org/branches/branches";
import { registerCaller } from "../../src/modules/patients/patients";
import { searchPatients } from "../../src/modules/patients/search/search";
import { leftUnserved } from "../../src/modules/reporting/review/review";
import { callTicket, displayFeed, pairDisplay, queueBoard, searchPatients as deskSearch, walkIn } from "../../src/modules/visits/queue/queue";
import { arrivalFacts, closeVisit, leaveVisit, setPurpose, today, untouched } from "../../src/modules/visits/visits";
import { code, dayAt, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";

let w: PackageWorld;
let CS: P;
let BFO: P;
beforeAll(async () => {
  w = await packageWorld();
  CS = await w.person(w.A, "central_cs");
  BFO = await w.person(w.B, "fo_cashier");
}, 300_000);
afterAll(async () => { await w?.close(); });

const came = async (name: string) => { const patient = await w.patient(w.A, w.A.b1, name); return { patient, ...(await w.as(w.FO, (db) => walkIn(db, key(), patient, null))) }; };
const onBoard = async (visit: string) => (await w.as(w.FO, (db) => today(db, w.A.b1))).visits.find((v) => v.id === visit)!;
const purposeOf = async (visit: string) => (await w.as(w.FO, (db) => arrivalFacts(db, w.A.b1))).visits[visit].purpose;

describe("Pulang sebelum dilayani", () => {
  it("closes the visit with its reason, once for a press sent twice, and Laporan Operasional counts it", async () => {
    const v = await came("Pasien Pulang Dulu");
    expect(untouched(await onBoard(v.visitId))).toBe(true);
    const k = key();
    await w.as(w.FO, (db) => leaveVisit(db, k, v.visitId, "long_wait"));
    await w.as(w.FO, (db) => leaveVisit(db, k, v.visitId, "long_wait"));
    const row = await onBoard(v.visitId);
    expect(row.closedAt).not.toBeNull();
    expect(row.left).toBe("long_wait");
    expect(untouched(row)).toBe(false);
    expect((await w.h.admin.query(`select count(*)::int n from audit_events where tenant_id = $1 and reason_code = 'visit_left_unserved'`, [w.A.tenantId])).rows[0].n).toBe(1);
    expect(await why(w.as(w.FO, (db) => leaveVisit(db, key(), v.visitId, "other")))).toBe("ERR_VERSION_CONFLICT:already_closed");
    const range = { from: dayAt(-1), to: dayAt(1), branchId: w.A.b1 };
    for (const p of [w.OWN, w.MGR, w.FIN]) expect(JSON.stringify(await w.as(p, (db) => leftUnserved(db, range))), p.role).toContain("long_wait");
    expect(JSON.stringify(await w.as(w.BOWN, (db) => leftUnserved(db, { ...range, branchId: null }).catch(() => [])))).not.toContain("long_wait");
    expect(await code(w.as(w.FO, (db) => leftUnserved(db, range)))).toBe("ERR_FORBIDDEN");
    // the other branch has its own number: her visit is not in it, and theirs is not in the first one
    const there = await w.patient(w.A, w.A.b2, "Pasien Pulang Cabang Dua");
    const t = await w.as(w.FO2, (db) => walkIn(db, key(), there, null));
    await w.as(w.FO2, (db) => leaveVisit(db, key(), t.visitId, "other"));
    const seen = async (branchId: string | null) => JSON.stringify(await w.as(w.OWN, (db) => leftUnserved(db, { ...range, branchId })));
    expect([await seen(w.A.b1), await seen(w.A.b2)].map((s) => [s.includes("long_wait"), s.includes("other")])).toEqual([[true, false], [false, true]]);
    expect(await seen(null)).toMatch(/long_wait.*other|other.*long_wait/);
  });
  it("is refused once somebody began, for a reason that is not one, for other roles, branches and clinics; the usual closing leaves no reason", async () => {
    const v = await came("Pasien Diperiksa");
    for (const p of [w.DOC, w.NUR, w.BC, w.PH, w.FIN, w.AU, CS]) expect(await code(w.as(p, (db) => leaveVisit(db, key(), v.visitId, "other"))), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [w.FO2, w.MGR2, BFO, w.BMGR, w.BOWN]) expect(await code(w.as(p, (db) => leaveVisit(db, key(), v.visitId, "other"))), p.role).toBe("ERR_NOT_FOUND");
    expect(await why(w.as(w.FO, (db) => leaveVisit(db, key(), v.visitId, "bosan" as never)))).toBe("ERR_INVALID_INPUT:left_reason");
    await w.as(w.DOC, (db) => openExam(db, key(), v.visitId));
    expect(untouched(await onBoard(v.visitId))).toBe(false);
    expect(await why(w.as(w.FO, (db) => leaveVisit(db, key(), v.visitId, "other")))).toBe("ERR_VERSION_CONFLICT:already_started");
    const plain = await came("Pasien Biasa");
    await w.as(w.MGR, (db) => closeVisit(db, key(), plain.visitId));
    expect((await onBoard(plain.visitId)).left).toBeNull();
  });
});

it("a package bill without a visit: the bills the board marks and Ringkasan Shift agree in count and sum; another branch sees none", async () => {
  const pid = await w.patient(w.A, w.A.b1, "Pasien Paket Belum Lunas");
  const { invoiceId } = await w.sell(w.FO, pid, await w.packageItem("DESK", 900_000, [{ serviceItemId: w.facial, count: 2 }]));
  const open = (await w.as(w.FO, (db) => kasirQueue(db, w.A.b1))).open;
  expect(open.filter((x) => x.patient?.id === pid).map((x) => [x.id, x.visit_id, x.outstanding])).toEqual([[invoiceId, null, 900_000]]);
  await w.as(w.FO, (db) => openShift(db, key(), { openingFloat: 0 }));
  const mine = (await w.as(w.FO, (db) => myShift(db)))!;
  expect((await w.as(w.FO, (db) => getShift(db, mine.id))).open_tagihan).toEqual({ count: open.length, total: open.reduce((s, x) => s + x.outstanding, 0) });
  expect((await w.as(w.FO2, (db) => kasirQueue(db, w.A.b2))).open.some((x) => x.id === invoiceId)).toBe(false);
});

describe("Keperluan after the number", () => {
  it("is set, changed and taken away until somebody serves her; twice the same press writes once", async () => {
    const v = await came("Pasien Keperluan");
    const k = key();
    for (let i = 0; i < 2; i++) await w.as(w.FO, (db) => setPurpose(db, k, v.visitId, "kontrol"));
    expect(await purposeOf(v.visitId)).toBe("kontrol");
    await w.as(w.MGR, (db) => setPurpose(db, key(), v.visitId, null));
    expect(await purposeOf(v.visitId)).toBeNull();
    for (const p of [w.DOC, w.BC, w.FIN, CS]) expect(await code(w.as(p, (db) => setPurpose(db, key(), v.visitId, "produk"))), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [w.FO2, BFO]) expect(await code(w.as(p, (db) => setPurpose(db, key(), v.visitId, "produk"))), p.role).toBe("ERR_NOT_FOUND");
    expect(await code(w.as(w.FO, (db) => setPurpose(db, key(), v.visitId, "arisan")))).toBe("ERR_INVALID_INPUT");
    await w.as(w.DOC, (db) => openExam(db, key(), v.visitId));
    expect(await why(w.as(w.FO, (db) => setPurpose(db, key(), v.visitId, "produk")))).toBe("ERR_VERSION_CONFLICT:already_started");
    const gone = await came("Pasien Sudah Pulang");
    await w.as(w.FO, (db) => leaveVisit(db, key(), gone.visitId, "long_wait"));
    expect(await why(w.as(w.FO, (db) => setPurpose(db, key(), gone.visitId, "produk")))).toBe("ERR_VERSION_CONFLICT:already_closed");
    // somebody with an appointment comes for that appointment
    const patient = await w.patient(w.A, w.A.b1, "Pasien Punya Janji");
    const starts = new Date(Date.now() + 3_600_000);
    await w.h.admin.query(`alter table appointments disable trigger appointments_guard`);
    const appointment = (await w.h.admin.query(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, state_changed_at, state_changed_by, channel, created_by, created_as)
      values ($1, $2, $3, $4, $5, $6, $7, 'arrived', now(), $5, 'phone', $5, 'fo_cashier') returning id`,
      [w.A.tenantId, w.A.b1, patient, w.facialV, w.DOC.staffId, starts, new Date(starts.getTime() + 1_800_000)]).finally(() => w.h.admin.query(`alter table appointments enable always trigger appointments_guard`))).rows[0].id;
    const booked = (await w.h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, appointment_id, checked_in_by) values ($1, $2, $3, 'booked', $4, $5) returning id`,
      [w.A.tenantId, w.A.b1, patient, appointment, w.FO.staffId])).rows[0].id as string;
    expect(await why(w.as(w.FO, (db) => setPurpose(db, key(), booked, "produk")))).toBe("ERR_INVALID_INPUT:booked_visit");
  });
});

describe("the screen in the waiting room", () => {
  it("a called number leaves the screen when the doctor starts, and comes back when she is called to another room", async () => {
    for (const name of ["Ruang Konsul", "Ruang Laser"]) await w.as(w.OWN, (db) => upsertRoom(db, w.A.b1, { name, kind: "consultation" }));
    const rooms = Object.fromEntries((await w.h.admin.query(`select id, name from rooms where branch_id = $1`, [w.A.b1])).rows.map((r) => [r.name, r.id]));
    const v = await came("Pasien Layar");
    const ticket = (await w.as(w.FO, (db) => queueBoard(db, w.A.b1))).tickets.find((t) => t.visitId === v.visitId)!;
    const { token } = await w.as(w.MGR, (db) => pairDisplay(db, key(), null, "TV Lobi"));
    const now = async () => (await displayFeed(w.app, token!))!.current.filter((x) => x.number === ticket.number);
    await w.as(w.FO, (db) => callTicket(db, key(), ticket.id, rooms["Ruang Konsul"]));
    const first = await now();
    expect(first).toEqual([expect.objectContaining({ room: "Ruang Konsul", at: expect.any(Number) })]);
    await new Promise((r) => setTimeout(r, 5));
    await w.as(w.FO, (db) => callTicket(db, key(), ticket.id, rooms["Ruang Konsul"]));
    const recall = await now();
    expect(recall).toEqual([expect.objectContaining({ room: "Ruang Konsul", at: expect.any(Number) })]);
    expect(recall[0].at).toBeGreaterThan(first[0].at);
    await w.as(w.DOC, (db) => openExam(db, key(), v.visitId));
    expect(await now()).toEqual([]);
    await w.as(w.FO, (db) => callTicket(db, key(), ticket.id, rooms["Ruang Laser"]));
    expect(await now()).toEqual([expect.objectContaining({ room: "Ruang Laser", at: expect.any(Number) })]);
  });
});

describe("digits in the patient search", () => {
  it("134 and the whole No. RM find RM-000134, the last six digits and 0812 a phone, and never a patient of another clinic", async () => {
    const id = await w.patient(w.A, w.A.b1, "Pasien Angka");
    await w.h.admin.query(`alter table patients disable trigger user`);
    try { await w.h.admin.query(`update patients set mrn = 'RM-000134' where id = $1`, [id]); } finally { await w.h.admin.query(`alter table patients enable trigger user`); }
    await w.h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', '+6281277654321')`, [w.A.tenantId, id]);
    const found = async (p: P, q: string) => { const r = await w.as(p, (db) => searchPatients(db, q)); return r.ok ? r.rows.map((x) => x.id) : r.code; };
    const desk = async (p: P, q: string) => (await w.as(p, (db) => deskSearch(db, q))).map((x) => x.id);
    for (const q of ["134", "RM-134", "rm-000134", "000134", "654321", "081277654321"]) {
      expect(await found(w.FO, q), q).toEqual([id]);
      expect(await desk(w.FO, q), q).toEqual([id]);
    }
    expect(await found(w.FO, "0812")).toEqual([]);
    expect(await found(BFO, "134")).toEqual([]);
    expect(await desk(BFO, "134")).toEqual([]);
  });
});

it("the short form records how she found the clinic with the patient, once for a request sent twice", async () => {
  const k = key();
  const x = { full_name: "Pasien Sumber Singkat", birth_date: "1994-02-03", sex: "female", phone: "081255500123", branch_id: w.A.b1 };
  const send = () => w.as(w.FO, async (db) => {
    const r = await registerCaller(db, k, x, null);
    if (r.ok) await recordSource(db, key(), { patientId: r.patientId, source: "instagram" });
    return r;
  });
  const a = await send(), b = await send();
  expect(a.ok && b.ok && a.patientId === b.patientId).toBe(true);
  expect((await w.h.admin.query(`select source, state from patient_sources where patient_id = $1`, [a.ok && a.patientId])).rows).toEqual([{ source: "instagram", state: "active" }]);
});
