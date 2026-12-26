// CF-9 (0525): Dokter utama, the plans a doctor leaves behind, and Ringkasan untuk Dokter Baru at a second branch only with an open visit.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { doctorBrief, givePlans, leftPlans, mainDoctor, setMainDoctor, toldPatient } from "../../src/modules/clinical/doctors/doctors";
import { newDoctorMessage } from "../../src/modules/clinical/doctors/words";
import { listMedia } from "../../src/modules/clinical/media/media";
import { endMembership } from "../../src/modules/org/access/access";
import { branchLeftWork, leftWork } from "../../src/modules/org/staff/leaving";
import { lastWith } from "../../src/modules/scheduling/together/together";
import { signNote } from "../../src/modules/treatment/record";
import { key, type P, roomWorld, STEP, why, type World } from "../treatment/room-world";

let w: World;
beforeAll(async () => { w = await roomWorld(); }, 180_000);
afterAll(async () => { await w?.close(); });
const main = (p: P, pid: string) => w.as(p, (db) => mainDoctor(db, pid));
const audits = async (reason: string) => Number((await w.h.admin.query(`select count(*) from audit_events where reason_code = $1`, [reason])).rows[0].count);

describe("Dokter utama", () => {
  it("is optional, set by the desk, named first at the booking, changed only from what was on screen, and taken away again", async () => {
    const r = await w.ready([w.facial]);
    const d = await main(w.FO, r.pid);
    expect([d.now, d.plan?.id, d.doctors.map((x) => x.id)]).toEqual([null, w.DOC.staffId, [w.DOC.staffId]]);
    expect(await w.as(w.FO, (db) => lastWith(db, r.pid, w.A.b1, w.facial))).toBeNull();
    const k = key();
    expect(await w.as(w.FO, (db) => setMainDoctor(db, k, r.pid, w.DOC.staffId, "wish", null))).toBe(false);
    expect(await w.as(w.FO, (db) => setMainDoctor(db, k, r.pid, w.DOC.staffId, "wish", null))).toBe(true);
    const now = await main(w.MGR, r.pid);
    expect(now.now).toMatchObject({ id: w.DOC.staffId, why: "wish", here: true });
    expect((await w.as(w.FO, (db) => lastWith(db, r.pid, w.A.b1, w.facial)))?.main).toMatchObject({ staffId: w.DOC.staffId, here: true });
    expect(await why(w.as(w.BC, (db) => setMainDoctor(db, key(), r.pid, null, "wish", null)))).toBe("ERR_VERSION_CONFLICT:doctor_changed");
    expect(await why(w.as(w.BC, (db) => setMainDoctor(db, key(), r.pid, w.NUR.staffId, "wish", now.seen)))).toBe("ERR_INVALID_INPUT:not_a_doctor_here");
    expect(await why(w.as(w.BC, (db) => setMainDoctor(db, key(), r.pid, w.DOC2.staffId, "wish", now.seen)))).toBe("ERR_INVALID_INPUT:not_a_doctor_here");
    expect(await why(main(w.NUR, r.pid))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(main(w.BDOC, r.pid))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(w.as(w.BDOC, (db) => setMainDoctor(db, key(), r.pid, w.BDOC.staffId, "wish", now.seen)))).toMatch(/^ERR_NOT_FOUND/);
    await w.as(w.BC, (db) => setMainDoctor(db, key(), r.pid, null, "wish", now.seen));
    expect((await main(w.FO, r.pid)).now).toBeNull();
  });
});

describe("Ringkasan untuk Dokter Baru", () => {
  it("a second branch reads it only while the patient is there: reactions, answers, filler, photos of the first branch; audited", async () => {
    const filler = await w.svc("RW-FIL", "Filler Bibir", "threads", [{ role: "doctor", mode: "performs" }]);
    const r = await w.ready([filler, w.facial], { exam: { subjective: "Bibir tipis" } });
    const run = await w.start(w.DOC, r.visit, r.items[1]);
    await w.finish(w.DOC, run);
    await w.as(w.DOC, (db) => signNote(db, key(), run, "Catatan tindakan lengkap untuk uji reaksi kulit", STEP, undefined, undefined, undefined, { reaction: "blister", care: "Kompres dingin" }));
    const thread = await w.start(w.DOC, r.visit, r.items[0]);
    await w.finish(w.DOC, thread);
    await w.h.admin.query(`insert into clinical_incidents (tenant_id, branch_id, classification, occurred_at, patient_id, visit_id, summary, immediate_response, reported_by, reported_as, command_key)
      values ($1, $2, 'ktd', now(), $3, $4, 'Rahasia register', 'Ditangani', $5, 'doctor', $6)`, [w.A.tenantId, w.A.b1, r.pid, r.visit, w.DOC.staffId, key()]);
    expect(await why(w.as(w.DOC2, (db) => doctorBrief(db, r.visit)))).toMatch(/^ERR_NOT_FOUND/);
    await w.closeVisit(r.visit);
    expect(await why(w.as(w.DOC, (db) => doctorBrief(db, r.visit)))).toMatch(/^ERR_NOT_FOUND/);

    const b = await w.ready([], { pid: r.pid, at2: true, sign: false });
    const before = await audits("doctor_brief_viewed");
    const s = await w.as(w.DOC2, (db) => doctorBrief(db, b.visit));
    expect(await audits("doctor_brief_viewed")).toBe(before + 1);
    expect(s.inside.map((x) => [x.name, x.branch])).toEqual([["Filler Bibir", "Cabang R1"]]);
    expect(s.reactions).toEqual(expect.arrayContaining([expect.objectContaining({ source: "incident", what: "ktd" }), expect.objectContaining({ source: "note", what: "blister", treatment: "Facial Dasar" })]));
    expect(JSON.stringify(s)).not.toContain("Rahasia register");
    for (const p of [w.NUR2, w.FO2, w.FH2]) expect(await why(w.as(p, (db) => doctorBrief(db, b.visit)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(w.as(w.BDOC, (db) => doctorBrief(db, b.visit)))).toMatch(/^ERR_NOT_FOUND/);
  });

  it("face and body photos of the first branch open to the doctor during the visit, an intimate one never, and nobody else", async () => {
    const r = await w.ready([w.facial]);
    const sha = (c: string) => c.repeat(64);
    const add = async (area: string | null, c: string) => (await w.h.admin.query(`insert into clinical_media (tenant_id, branch_id, patient_id, visit_id, kind, angle, area, content_type, size_bytes, width, height, sha256, object_key, file_name, taken_at, uploaded_by, uploaded_as, intimate_requested_by, intimate_agreed_at, intimate_companion)
      values ($1, $2, $3, $4, 'photo', 'depan', $5, 'image/png', 10, 5, 5, $6, $7, 'uji.png', now(), $8, 'doctor', $9, case when $9::uuid is null then null else now() end, case when $9::uuid is null then null else 'declined' end) returning id`, [w.A.tenantId, w.A.b1, r.pid, r.visit, area, sha(c), `tenants/${w.A.tenantId}/clinical-media/${sha(c)}`, w.DOC.staffId, area === "intimate" ? w.DOC.staffId : null])).rows[0].id as string;
    await w.h.admin.query(`alter table clinical_media disable trigger user`);
    const [face, intimate, unnamed] = [await add("face", "a"), await add("intimate", "b"), await add(null, "c")];
    await w.h.admin.query(`alter table clinical_media enable always trigger clinical_media_guard`).catch(() => null);
    const seen = (p: P) => w.as(p, (db) => listMedia(db, r.pid)).then((x) => x.map((m) => m.id).sort());
    expect(await seen(w.DOC)).toEqual([face, intimate, unnamed].sort());
    expect(await seen(w.DOC2)).toEqual([]);
    const b = await w.ready([], { pid: r.pid, at2: true, sign: false });
    expect(await seen(w.DOC2)).toEqual([face]);
    for (const p of [w.NUR2, w.FH2]) expect(await seen(p)).toEqual([]);
    await w.closeVisit(b.visit);
    expect(await seen(w.DOC2)).toEqual([]);
  });
});

describe("a doctor leaves", () => {
  it("every active plan stays on the list until it has a new doctor; all or none; the main doctor follows; the patient is told once", async () => {
    const OUT = await w.person(w.A, "doctor");
    const [a, b, c] = [await w.ready([w.facial]), await w.ready([w.facial]), await w.ready([w.facial])];
    const plans = [a, b, c].map((x) => x.planId);
    await w.h.admin.query(`alter table care_plans disable trigger user`);
    await w.h.admin.query(`update care_plans set created_by = $1 where id = any($2::uuid[])`, [OUT.staffId, plans]);
    await w.h.admin.query(`alter table care_plans enable trigger user`);
    await w.as(w.FO, (db) => setMainDoctor(db, key(), a.pid, OUT.staffId, "plan", null));
    const list = () => w.as(w.MGR, (db) => leftPlans(db, OUT.staffId, null));
    expect((await list()).plans).toEqual([]); // still works here
    await w.as(w.OWN, (db) => endMembership(db, OUT.staffId));
    const l = await list();
    expect(l.plans.map((x) => x.plan_id).sort()).toEqual([...plans].sort());
    expect(l.doctors.map((x) => x.id)).toEqual([w.DOC.staffId]);
    expect((await w.as(w.MGR, (db) => leftWork(db, OUT.staffId, null))).counts.doctor_plan).toBe(3);
    expect((await w.as(w.MGR, (db) => branchLeftWork(db, w.A.b1))).find((x) => x.staff_id === OUT.staffId)?.n).toBe(3);
    expect((await main(w.FO, a.pid)).now).toMatchObject({ id: OUT.staffId, works: false });

    const give = (p: P, ids: string[], doctor: string, k = key()) => w.as(p, (db) => givePlans(db, k, OUT.staffId, w.A.b1, ids, doctor));
    expect(await why(give(w.MGR, [a.planId, crypto.randomUUID()], w.DOC.staffId))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(give(w.MGR, [a.planId], w.DOC2.staffId))).toBe("ERR_INVALID_INPUT:not_a_doctor_here");
    for (const p of [w.DOC, w.BC, w.FH]) expect(await why(give(p, [a.planId], w.DOC.staffId))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(give(w.BDOC, [a.planId], w.DOC.staffId))).toMatch(/^ERR_/);
    expect((await list()).plans).toHaveLength(3);
    const k = key();
    expect(await give(w.MGR, [a.planId, b.planId], w.DOC.staffId, k)).toEqual({ given: 2, replayed: false });
    expect(await give(w.MGR, [a.planId, b.planId], w.DOC.staffId, k)).toEqual({ given: 2, replayed: true });
    expect(await why(give(w.MGR, [a.planId], w.DOC.staffId))).toBe("ERR_VERSION_CONFLICT:plan_given");
    const after = await list();
    expect([after.plans.map((x) => x.plan_id), after.tell.map((x) => x.patient_id).sort()]).toEqual([[c.planId], [a.pid, b.pid].sort()]);
    expect((await main(w.FO, a.pid)).now).toMatchObject({ id: w.DOC.staffId, why: "left" });
    expect((await main(w.FO, b.pid)).now).toBeNull();
    await w.as(w.MGR, (db) => toldPatient(db, key(), OUT.staffId, w.A.b1, a.pid));
    expect(await why(w.as(w.MGR, (db) => toldPatient(db, key(), OUT.staffId, w.A.b1, a.pid)))).toBe("ERR_VERSION_CONFLICT:already_told");
    expect((await list()).tell.map((x) => x.patient_id)).toEqual([b.pid]);
    expect((await w.h.admin.query(`select count(*)::int as n from care_plans where created_by = $1`, [OUT.staffId])).rows[0].n).toBe(3); // who made the plan stays
    expect(newDoctorMessage({ clinic: "Klinik", branch: "R1", doctor: "dr. A" })).not.toMatch(/Program|Facial/);
  });
});
