// Whose patient a visit is (0673): the doctor derived from the booking, taken by starting the examination, taken over, handed on, given back and set by the desk.
// Synthetic data on a local database (MIG-2).
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { examQueue, openExam, startExam } from "../../src/modules/clinical/exam/exam";
import { upsertRoom } from "../../src/modules/org/branches/branches";
import { setVisitRoom } from "../../src/modules/treatment/record";
import { setVisitDoctor, visitDoctor } from "../../src/modules/visits/doctor";
import { walkIn } from "../../src/modules/visits/queue/queue";
import { cancelArrival, checkIn, closeVisit, joinVisit } from "../../src/modules/visits/visits";
import { key, type P, packageWorld, type PackageWorld, why } from "../packages/package-world";

let w: PackageWorld;
let DOC2: P; let NODOC: P; let TH: P; let RO: P; let BDOC: P; let BFO: P;
const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;
const one = async (sql: string, args: unknown[] = []) => Number((await q(`select count(*)::int as n ${sql}`, args))[0].n);
let names = 0;
const patient = () => w.patient(w.A, w.A.b1, `Pasien Dokter ${++names}`);
// An appointment of this minute, today.
async function appt(pid: string, by: P, minutes = 0) {
  const at = new Date(Math.floor(Date.now() / 60_000) * 60_000 + minutes * 1000);
  await q(`alter table appointments disable trigger appointments_guard`);
  try {
    return (await q(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
      values ($1, $2, $3, $4, $5, $6, $6::timestamptz + interval '1 minute', 'booked', 'phone', $7, 'fo_cashier') returning id`, [w.A.tenantId, w.A.b1, pid, w.facialV, by.staffId, at, w.FO.staffId]))[0].id as string;
  } finally {
    await q(`alter table appointments enable always trigger appointments_guard`);
  }
}
const walk = async () => (await w.as(w.FO, async (db) => walkIn(db, key(), await patient(), null))).visitId;
const bookedVisit = async (by: P) => (await w.as(w.FO, async (db) => checkIn(db, key(), await appt(await patient(), by)))).visitId;
const now = async (v: string) => (await q(`select doctor_id, how from visit_doctor_now($1, $2)`, [w.A.tenantId, v]))[0] as { doctor_id: string | null; how: string } | undefined;
const rows = (v: string) => q(`select how, doctor_id, reason, set_by, set_as from visit_doctors where visit_id = $1 order by set_at, id`, [v]);
const notices = (v: string, open = false) => q(`select recipient_staff_id as to, settled_at from notifications where type = 'visit_doctor_changed' and subject_id = $1 ${open ? "and settled_at is null" : ""} order by created_at, id`, [v]);
const set = (p: P, v: string, doctor: P | null, seen: P | null, reason: string | null = null, k = key()) =>
  w.as(p, (db) => setVisitDoctor(db, k, v, doctor?.staffId ?? null, seen?.staffId ?? null, reason));
const start = (p: P, v: string, seen: P | null = null, take = false, k = key()) => w.as(p, (db) => startExam(db, k, v, seen?.staffId ?? null, take));
const exams = (v: string) => q(`select id, author_id from examinations where visit_id = $1`, [v]);

beforeAll(async () => {
  w = await packageWorld();
  DOC2 = await w.person(w.A, "doctor", w.A.b1);
  NODOC = await w.person(w.A, "doctor", w.A.b1); // no licence at this branch
  TH = await w.person(w.A, "therapist", w.A.b1);
  RO = await w.person(w.A, "records_officer", w.A.b1);
  BDOC = await w.person(w.B, "doctor", w.B.b1);
  BFO = await w.person(w.B, "fo_cashier", w.B.b1);
  for (const [kind, b] of [["str", null], ["sip", w.A.b1]] as const) {
    const id = (await q(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
      values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`, [w.A.tenantId, DOC2.staffId, kind, `NO-D2-${kind}`, b, b ? "2099-12-31" : null, w.OWN.staffId]))[0].id;
    await q(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, w.FH.staffId]);
  }
}, 300_000);
afterAll(async () => { await w?.close(); });

describe("whose patient she is (visit_doctor_now)", () => {
  it("the doctor she booked, also through a service joined on arrival; a nurse or a therapist makes it nobody's; nothing is written", async () => {
    const v = await bookedVisit(w.DOC);
    expect(await now(v)).toEqual({ doctor_id: w.DOC.staffId, how: "booked" });
    expect(await now(await bookedVisit(w.NUR))).toBeUndefined();
    expect(await now(await bookedVisit(TH))).toBeUndefined();
    const pid = await patient();
    const j = (await w.as(w.FO, (db) => walkIn(db, key(), pid, null))).visitId;
    expect(await now(j)).toBeUndefined();
    const ap = await appt(pid, DOC2);
    await w.as(w.FO, (db) => joinVisit(db, key(), j, ap));
    expect(await now(j)).toEqual({ doctor_id: DOC2.staffId, how: "booked" });
    expect(await one(`from visit_doctors where visit_id = any($1)`, [[v, j]])).toBe(0);
  });
  it("a doctor behind a nurse's or a therapist's appointment is still her doctor, and a colleague is asked first", async () => {
    const pid = await patient(), other = await patient();
    const v = (await w.as(w.FO, async (db) => checkIn(db, key(), await appt(pid, w.NUR)))).visitId; // the appointment of the visit itself
    const ap = await appt(pid, w.DOC, 1);
    await w.as(w.FO, (db) => joinVisit(db, key(), v, ap));
    const walkin = (await w.as(w.FO, (db) => walkIn(db, key(), other, null))).visitId; // both joined, the therapist first
    for (const a of [await appt(other, TH), await appt(other, w.DOC, 1)]) await w.as(w.FO, (db) => joinVisit(db, key(), walkin, a));
    for (const x of [v, walkin]) {
      expect(await now(x)).toEqual({ doctor_id: w.DOC.staffId, how: "booked" });
      expect(await why(start(DOC2, x))).toBe("ERR_VERSION_CONFLICT:other_doctor");
    }
  });
  it("given back means nobody although she booked; the examination names its doctor", async () => {
    const v = await bookedVisit(w.DOC);
    await set(w.DOC, v, null, w.DOC);
    expect(await now(v)).toEqual({ doctor_id: null, how: "released" });
    expect(await w.as(w.FO, (db) => visitDoctor(db, v))).toBeNull();
    await start(DOC2, v);
    expect(await now(v)).toEqual({ doctor_id: DOC2.staffId, how: "exam" });
    expect(await w.as(w.FO, (db) => visitDoctor(db, v))).toMatchObject({ id: DOC2.staffId, since: expect.any(String) });
  });
  it("the list of the doctor carries it, with the number, the hour and the doctors she can be given to", async () => {
    const v = await bookedVisit(w.DOC); const free = await walk();
    const list = await w.as(w.DOC, (db) => examQueue(db, w.A.b1));
    expect(list.visits.find((x) => x.id === v)).toMatchObject({ doctor_id: w.DOC.staffId, doctor_how: "booked", doctor_since: null, starts_at: expect.any(String), ticket: { number: expect.stringMatching(/^[A-Z]+-\d+$/), state: "waiting", called_at: null } });
    expect(list.visits.find((x) => x.id === free)).toMatchObject({ doctor_id: null, doctor_name: null, starts_at: null });
    expect(list.doctors!.map((d) => d.id).sort()).toEqual([w.DOC.staffId, DOC2.staffId].sort()); // not the one without a licence
    const ro = await w.as(RO, (db) => examQueue(db, w.A.b1));
    expect([ro.doctors, ro.rooms, ro.visits.find((x) => x.id === v)?.ticket]).toEqual([[], [], null]);
  });
});

describe("Mulai Pemeriksaan (exam_start)", () => {
  it("a free patient is taken by the press; one booked for her writes nothing", async () => {
    const free = await walk();
    const { examId } = await start(w.DOC, free);
    expect(await rows(free)).toEqual([{ how: "taken", doctor_id: w.DOC.staffId, reason: null, set_by: w.DOC.staffId, set_as: "doctor" }]);
    expect(await exams(free)).toEqual([{ id: examId, author_id: w.DOC.staffId }]);
    expect((await start(w.DOC, free)).examId).toBe(examId); // open again: the same sheet
    const own = await bookedVisit(w.DOC);
    await start(w.DOC, own);
    expect([await rows(own), (await exams(own)).length, await notices(own)]).toEqual([[], 1, []]);
  });
  it("a colleague's patient asks first; the answer counts only for the doctor the page showed", async () => {
    const v = await bookedVisit(w.DOC);
    expect(await why(start(DOC2, v))).toBe("ERR_VERSION_CONFLICT:other_doctor");
    expect(await why(start(DOC2, v, NODOC, true))).toBe("ERR_VERSION_CONFLICT:doctor_changed");
    expect(await why(start(DOC2, v, null, true))).toBe("ERR_VERSION_CONFLICT:doctor_changed");
    expect([await exams(v), await rows(v), await notices(v)]).toEqual([[], [], []]);
    await start(DOC2, v, w.DOC, true);
    expect((await rows(v)).map((r) => [r.how, r.doctor_id])).toEqual([["taken", DOC2.staffId]]);
    expect((await exams(v))[0].author_id).toBe(DOC2.staffId);
    expect((await notices(v)).map((x) => x.to)).toEqual([w.DOC.staffId]); // told although only booked
  });
  it("a sheet a colleague began is left alone", async () => {
    const v = await walk();
    await start(w.DOC, v);
    expect(await why(start(DOC2, v, w.DOC, true))).toBe("ERR_VERSION_CONFLICT:exam_of_colleague");
    expect((await exams(v)).map((e) => e.author_id)).toEqual([w.DOC.staffId]);
    expect(await rows(v)).toHaveLength(1);
  });
});

describe("two at once, and twice", () => {
  it("two doctors start one free patient; two desks set a doctor on the same view", async () => {
    const v = await walk();
    expect((await Promise.all([why(start(w.DOC, v)), why(start(DOC2, v))])).sort()).toEqual(["ERR_VERSION_CONFLICT:exam_of_colleague", "ok"]);
    expect([(await exams(v)).length, (await rows(v)).length]).toEqual([1, 1]);
    const d = await walk();
    expect((await Promise.all([why(set(w.FO, d, w.DOC, null)), why(set(w.MGR, d, DOC2, null))])).sort()).toEqual(["ERR_VERSION_CONFLICT:doctor_changed", "ok"]);
    expect([(await rows(d)).length, (await notices(d)).length]).toEqual([1, 1]);
  });
  it("the same key again: the same answer, one row, one notice", async () => {
    const v = await walk(), k = key(), s = await walk(), k2 = key();
    const a = await set(w.FO, v, w.DOC, null, "Permintaan pasien", k), b = await set(w.FO, v, w.DOC, null, "Permintaan pasien", k);
    expect([b.result, a.replayed, b.replayed]).toEqual([a.result, false, true]);
    expect([(await rows(v)).length, (await notices(v)).length]).toEqual([1, 1]);
    expect((await start(w.DOC, s, null, false, k2)).examId).toBe((await start(w.DOC, s, null, false, k2)).examId);
    expect([(await rows(s)).length, (await exams(s)).length]).toEqual([1, 1]);
  });
});

describe("who may, and what is refused", () => {
  it("the desk sets, the doctor hands on and gives back her own; each refusal by its word", async () => {
    const v = await walk();
    await set(w.FO, v, w.DOC, null);
    expect(await why(set(w.FO, v, w.DOC, w.DOC))).toBe("ERR_VERSION_CONFLICT:doctor_same");
    expect(await why(set(DOC2, v, NODOC, w.DOC))).toMatch(/^ERR_FORBIDDEN/); // a colleague's patient
    expect(await why(set(DOC2, v, null, w.DOC))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(set(w.DOC, v, NODOC, w.DOC))).toBe("ERR_NOT_FOUND:doctor not found");
    expect(await why(set(w.DOC, v, DOC2, w.DOC, "ab"))).toBe("ERR_INVALID_INPUT:reason");
    expect(await why(set(w.DOC, v, DOC2, w.DOC, "a".repeat(201)))).toBe("ERR_INVALID_INPUT:reason");
    await set(w.DOC, v, DOC2, w.DOC);
    await set(w.FH, v, null, DOC2);
    await set(w.DOC, v, w.DOC, null);
    expect((await rows(v)).map((r) => [r.how, r.set_as])).toEqual([["desk", "fo_cashier"], ["handed", "doctor"], ["released", "facility_head"], ["taken", "doctor"]]);
    await start(w.DOC, v);
    expect(await why(set(w.FO, v, DOC2, w.DOC))).toBe("ERR_VERSION_CONFLICT:exam_started");
    const c = await walk();
    await w.as(w.FO, (db) => closeVisit(db, key(), c));
    expect(await why(set(w.FO, c, w.DOC, null))).toBe("ERR_VERSION_CONFLICT:visit_closed");
    expect(await why(start(w.DOC, c))).toBe("ERR_VERSION_CONFLICT:visit_closed");
  });
  it("owner and manager may; nurse, therapist, BC, pharmacist and finance may not", async () => {
    const v = await walk();
    await set(w.OWN, v, w.DOC, null);
    await set(w.MGR, v, null, w.DOC);
    for (const p of [w.NUR, TH, w.BC, w.PH, w.FIN, w.AU]) {
      expect(await why(set(p, v, w.DOC, null)), p.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(start(p, v)), p.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(w.as(p, (db) => visitDoctor(db, v))), p.role).toMatch(/^ERR_FORBIDDEN/);
    }
    for (const p of [w.FO, w.MGR, w.FH]) expect(await why(start(p, v)), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await rows(v)).toHaveLength(2);
  });
  it("branch 2 and clinic B do not find a visit of branch 1", async () => {
    const v = await walk();
    const FH2 = { ...w.FH, branch: w.A.b2 }, DOCB2 = { ...w.DOC, branch: w.A.b2 };
    for (const p of [w.MGR2, w.FO2, FH2, DOCB2, w.BOWN, w.BMGR, BFO, BDOC]) {
      expect(await why(set(p, v, w.DOC, null)), p.role).toBe("ERR_NOT_FOUND:visit not found");
      expect(await why(w.as(p, (db) => visitDoctor(db, v))), p.role).toBe("ERR_NOT_FOUND:visit not found");
    }
    for (const p of [DOCB2, BDOC]) expect(await why(start(p, v)), p.role).toBe("ERR_NOT_FOUND:visit not found");
    expect(await rows(v)).toEqual([]);
  });
  it("the app role cannot touch the table, and a row stays as it was written", async () => {
    const v = await walk();
    await set(w.FO, v, w.DOC, null);
    for (const sql of [`select * from visit_doctors`, `update visit_doctors set reason = null`, `delete from visit_doctors`,
      `insert into visit_doctors (tenant_id, branch_id, visit_id, doctor_id, how, set_by, set_as) select tenant_id, branch_id, id, checked_in_by, 'desk', checked_in_by, 'owner' from visits limit 1`,
      `select * from visit_doctor_now('${w.A.tenantId}', '${v}')`, `select visit_doctor_choices('${w.A.tenantId}', '${w.A.b1}')`])
      expect(await why(w.as(w.OWN, (db: pg.PoolClient) => db.query(sql))), sql).toMatch(/^raw:42501/);
    await expect(q(`update visit_doctors set how = 'taken' where visit_id = $1`, [v])).rejects.toThrow();
    await expect(q(`delete from visit_doctors where visit_id = $1`, [v])).rejects.toThrow();
  });
});

describe("what it does not disturb", () => {
  it("Batalkan Kedatangan still works after a doctor or a room was set, and still not after an examination", async () => {
    const cancel = (v: string) => why(w.as(w.FO, (db) => cancelArrival(db, key(), v, "wrong_patient")));
    const a = await walk();
    await set(w.FO, a, w.DOC, null);
    expect(await cancel(a)).toBe("ok");
    const b = await bookedVisit(w.DOC);
    await set(DOC2, b, DOC2, w.DOC).catch(() => undefined);
    await set(w.FO, b, DOC2, w.DOC).catch(() => undefined);
    await set(DOC2, b, null, DOC2);
    expect(await cancel(b)).toBe("ok");
    await w.as(w.OWN, (db) => upsertRoom(db, w.A.b1, { name: "Ruang Dokter Uji", kind: "treatment" }));
    const room = (await q(`select id from rooms where branch_id = $1 and name = 'Ruang Dokter Uji'`, [w.A.b1]))[0].id as string;
    const c = await walk();
    await w.as(w.NUR, (db) => setVisitRoom(db, key(), c, room, w.NUR.staffId));
    expect(await cancel(c)).toBe("ok");
    const d = await walk();
    await start(w.DOC, d);
    expect(await cancel(d)).toBe("ERR_VERSION_CONFLICT:arrival_used");
  });
  it("performer and commission of a finished treatment stay; notice and audit carry no name and no reason", async () => {
    const pid = await patient();
    const item = await w.packageItem("DOK-KOM", 1_200_000, [{ serviceItemId: w.facial, count: 2 }]);
    const { pkg } = await w.sell(w.FO, pid, item, 1_200_000);
    const done = await w.perform(pid, pkg);
    await q(`select commission_accrue_execution($1, $2)`, [w.A.tenantId, done.executionId]);
    const facts = async () => [
      await q(`select id, performer_staff_id, state from treatment_executions where id = $1`, [done.executionId]),
      await q(`select to_jsonb(x) as r from commission_entitlements x where tenant_id = $1 order by x.id`, [w.A.tenantId]),
      await q(`select to_jsonb(x) as r from commission_contributions x where tenant_id = $1 order by x.id`, [w.A.tenantId]),
      await q(`select author_id from examinations where visit_id = $1`, [done.visit])];
    const before = await facts();
    expect(before[0]).toMatchObject([{ performer_staff_id: w.DOC.staffId }]);
    // the command refuses a begun examination; even a row written by hand moves nothing
    expect(await why(set(w.FO, done.visit, DOC2, w.DOC))).toBe("ERR_VERSION_CONFLICT:exam_started");
    await q(`insert into visit_doctors (tenant_id, branch_id, visit_id, doctor_id, how, set_by, set_as) values ($1, $2, $3, $4, 'desk', $5, 'fo_cashier')`, [w.A.tenantId, w.A.b1, done.visit, DOC2.staffId, w.FO.staffId]);
    expect(await facts()).toEqual(before);
    expect((await now(done.visit))!.doctor_id).toBe(w.DOC.staffId);

    const v = await walk();
    await set(w.FO, v, w.DOC, null, "Alasan rahasia sintetis");
    const said = [...await q(`select to_jsonb(n)::text as j from notifications n where subject_id = $1`, [v]), ...await q(`select to_jsonb(e)::text as j from audit_events e where object_id = $1`, [v]),
      ...await q(`select to_jsonb(i)::text as j from idempotency_records i where command = 'visit.doctor_set'`)];
    expect(said.length).toBeGreaterThan(2);
    for (const x of said) expect(x.j).not.toMatch(/Alasan rahasia|Pasien Dokter|Staf \d/);
    expect((await q(`select reason_code from audit_events where object_id = $1 and reason_code like 'visit_doctor%'`, [v])).map((x) => x.reason_code)).toEqual(["visit_doctor_desk"]);
  });
  it("the doctor who gives her back or takes her ends the older notice herself", async () => {
    const back = await walk();
    await set(w.FO, back, w.DOC, null);
    expect(await notices(back, true)).toHaveLength(1);
    await set(w.DOC, back, null, w.DOC);
    expect(await notices(back, true)).toEqual([]);
    const taken = await walk();
    await set(w.FO, taken, w.DOC, null);
    await set(w.FO, taken, null, w.DOC); // told that she is no longer hers
    expect(await notices(taken, true)).toHaveLength(1);
    await start(w.DOC, taken);
    expect(await notices(taken, true)).toEqual([]);
  });
  it("one notice stands at a time, and it ends when the doctor is done or the visit closes", async () => {
    const v = await walk();
    await set(w.FO, v, w.DOC, null);
    await set(w.FO, v, DOC2, w.DOC);
    expect((await notices(v)).length).toBe(3);
    expect((await notices(v, true)).map((x) => x.to).sort()).toEqual([w.DOC.staffId, DOC2.staffId].sort());
    await w.as(w.FO, (db) => closeVisit(db, key(), v));
    expect(await notices(v, true)).toEqual([]);
    const s = await walk();
    await set(w.FO, s, w.DOC, null);
    await w.as(w.DOC, (db) => openExam(db, key(), s)); // the former app
    expect(await notices(s, true)).toHaveLength(1);
    await q(`update visits set doctor = 'done' where id = $1`, [s]);
    expect(await notices(s, true)).toEqual([]);
  });
});
