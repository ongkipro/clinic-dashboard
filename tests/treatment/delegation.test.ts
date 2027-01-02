// 0231 (RULES-BUILD P22; CLINICAL-22, 31, 32, 33): the written delegation (a warning until the facility head sets the date it holds the start), the supervising
// doctor told and on leave, the doctor's confirmation, the device line with the previous line of the same device, treatment and patient only, the
// competence letters with their reminders, the practice places and the shared head. Roles, branches, another clinic, double clicks. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { publish } from "../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../src/modules/clinical/exam/exam";
import { signRecord, type StepUp } from "../../src/modules/clinical/records/records";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { blockersOf, finishTreatment, getTreatment, startTreatment, type StartInput } from "../../src/modules/treatment/treatment";
import { checkTreatmentStart } from "../../src/modules/clinical/consent/consent";
import {
  competenceOverview, confirmTreatment, delegationOverview, recordCompetence, recordDelegation, recordDeviceLine, revokeDelegation, roomNotes, setDelegationHold, setPracticePlaces,
} from "../../src/modules/safety/delegation";
import { runDueScan } from "../../src/modules/safety/safety";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { billAndPay } from "../support/bill";
import { wibDay } from "../support/dates";
import { stepUpForTests } from "../support/step-up";
import { png } from "../support/png";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];
const STEP: StepUp = stepUpForTests();

async function tenant(state = "live"): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Ruang Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("R1"), b2: await br("R2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`rng${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Ruang ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const blocked = (x: Promise<unknown>) => x.then(() => [] as string[], (e) => blockersOf(e));
const key = () => crypto.randomUUID();
const day = wibDay; // HYG-018: the Asia/Jakarta calendar date (the branch-local day the writers compare with)
async function credential(t: T, p: P, profession: "dokter" | "perawat", branch: string) {
  const permit = profession === "dokter" ? "sip" : "sipp";
  for (const [kind, b] of [["str", null], [permit, branch]] as const) {
    const id = (await h.admin.query(
      `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Konsil Kesehatan', $5, $6, '2024-01-01', $7, $8) returning id`,
      [t.tenantId, p.staffId, kind, `NO-${++n}`, profession, b, b ? "2099-12-31" : null, OWN.staffId])).rows[0].id as string;
    await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, FH.staffId]);
  }
}
async function patient(t: T, branch: string): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, "");
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Ruang', '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`,
    [t.tenantId, branch, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
}
// A visit with a signed exam, one plan of `versions` (one item each), an active consent and (unless bill is false) the paid bill.
async function ready(versions: string[], opts: { sign?: boolean; consent?: boolean; bill?: boolean; pid?: string } = {}) {
  const pid = opts.pid ?? await patient(A, A.b1);
  const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [A.tenantId, A.b1, pid, FO.staffId])).rows[0].id as string;
  const { examId } = await as(DOC, (db) => openExam(db, key(), v));
  const { planId } = await as(DOC, (db) => createPlan(db, key(), examId, "Program Ruang", "Kondisi uji"));
  const items: string[] = [];
  for (const ver of versions) items.push((await as(DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: ver, qty: 1 }))).itemId);
  if (opts.sign !== false) await as(DOC, (db) => signRecord(db, key(), examId, STEP));
  if (opts.consent !== false && opts.sign !== false) {
    const t = await as(DOC, (db) => consentText(db, v, planId));
    await as(DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
  }
  if (opts.bill !== false) await billAndPay(h.admin, (fn) => as(FO, fn), v, items);
  return { v, examId, planId, items, pid };
}
const start = (who: P, v: string, s: Partial<StartInput> & { planItemId: string }, k = key()) =>
  as(who, (db) => startTreatment(db, k, v, { performerId: who.staffId, identityConfirmed: true, ...s }));

let A: T; let B: T;
let OWN: P; let FH: P; let DOC: P; let DOC2: P; let NUR: P; let TH: P; let FO: P; let PH: P; let MGR: P; let DOCB2: P; let BDOC: P;
let peel: string; let laser: string;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head", A.b1);
  DOC = await person(A, "doctor", A.b1); DOC2 = await person(A, "doctor", A.b1); NUR = await person(A, "nurse", A.b1); TH = await person(A, "therapist", A.b1);
  FO = await person(A, "fo_cashier", A.b1); PH = await person(A, "pharmacist", A.b1); MGR = await person(A, "manager", A.b1); DOCB2 = await person(A, "doctor", A.b2);
  BDOC = await person(B, "doctor", B.b1);
  await credential(A, DOC, "dokter", A.b1);
  await credential(A, DOC2, "dokter", A.b1);
  await credential(A, NUR, "perawat", A.b1);
  const svc = async (c: string, name: string, category: string, eligibility: unknown[]) => {
    const v = await as(OWN, (db) => publish(db, { kind: "service", code: c }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category, prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: `Templat persetujuan ${name}.`, delegation: "Dokter", aftercare_text: "Perawatan", eligibility,
    } as never, "Layanan baru"));
    if (v.approvalId) await as(FH, (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
    return v.versionId;
  };
  peel = await svc("RG-PEL", "Peeling Ringan", "peeling_chemical", [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "supervised" }]);
  laser = await svc("RG-LAS", "Laser Wajah", "laser_non_ablative", [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "supervised" }]);
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});


const plus = (d: string, k: number) => new Date(Date.parse(`${d}T00:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);
const today = () => day(0);
const reason = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e as { reason?: string }).reason ?? `raw:${e.code ?? e.message}`);
const count = async (table: string) => (await h.admin.query(`select count(*)::int n from ${table}`)).rows[0].n as number;
const notices = async (type: string, subject: string) =>
  (await h.admin.query(`select recipient_role r, recipient_staff_id s, branch_id b from notifications where type = $1 and subject_id = $2 order by recipient_role desc nulls last, id`, [type, subject])).rows as { r: string | null; s: string | null; b: string | null }[];
const paper = (o: Partial<Parameters<typeof recordDelegation>[3]> = {}) => ({ staffId: NUR.staffId, category: "peeling_chemical", validFrom: today(), validUntil: plus(today(), 200), paperRef: "Map perawat, lembar 3", ...o });
const check = (s: { v: string; items: string[] }, sup: string | null = DOC.staffId) => as(NUR, (db) => checkTreatmentStart(db, s.v, s.items, NUR.staffId, sup));

describe("written delegation (CLINICAL-31)", () => {
  it("a missing delegation warns and does not hold; the supervising doctor is told once; from the date of the facility head it holds the start", async () => {
    const s = await ready([peel]);
    expect(await check(s)).toMatchObject({ ok: true, blockers: [], warnings: ["delegation_missing"] });
    const k = key();
    const { executionId } = await start(NUR, s.v, { planItemId: s.items[0], supervisorId: DOC.staffId }, k);
    await start(NUR, s.v, { planItemId: s.items[0], supervisorId: DOC.staffId }, k); // double click
    expect(await notices("supervisor_chosen", s.v)).toEqual([{ r: null, s: DOC.staffId, b: A.b1 }]);
    await as(NUR, (db) => finishTreatment(db, key(), executionId, { outcome: "completed" }));

    const t = await ready([peel]);
    for (const p of [DOC, NUR, MGR, OWN]) expect(await code(as(p, (db) => setDelegationHold(db, key(), A.b1, today(), "Mulai wajib")))).toBe("ERR_FORBIDDEN");
    expect(await reason(as(FH, (db) => setDelegationHold(db, key(), A.b1, plus(today(), -1), "Mulai wajib")))).toBe("from");
    await as(FH, (db) => setDelegationHold(db, key(), A.b1, plus(today(), 1), "Mulai besok"));
    expect((await check(t)).ok).toBe(true); // from tomorrow: today still warns only
    await as(FH, (db) => setDelegationHold(db, key(), A.b1, today(), "Mulai hari ini"));
    expect(await blocked(start(NUR, t.v, { planItemId: t.items[0], supervisorId: DOC.staffId }))).toEqual(["delegation_missing"]);
    // a doctor of the branch records it on the spot; the start goes on
    const before = await count("treatment_delegations");
    const dk = key();
    const { delegationId } = await as(DOC, (db) => recordDelegation(db, dk, A.b1, paper()));
    expect((await as(DOC, (db) => recordDelegation(db, dk, A.b1, paper()))).delegationId).toBe(delegationId);
    expect(await count("treatment_delegations")).toBe(before + 1);
    expect(await check(t)).toMatchObject({ ok: true, warnings: [] });
    // withdrawn, then lapsed
    const rk = key();
    await as(FH, (db) => revokeDelegation(db, rk, delegationId, "Dokter pindah"));
    expect((await as(FH, (db) => revokeDelegation(db, rk, delegationId, "Dokter pindah"))).replayed).toBe(true);
    expect(await reason(as(FH, (db) => revokeDelegation(db, key(), delegationId, "Dokter pindah")))).toBe("delegation_revoked");
    expect((await check(t)).blockers).toEqual(["delegation_missing"]);
    await h.admin.query(`insert into treatment_delegations (tenant_id, branch_id, staff_id, category, doctor_id, valid_from, valid_until, paper_ref, recorded_by, recorded_as)
      values ($1, $2, $3, 'peeling_chemical', $4, $5, $6, 'Lembar lama', $4, 'doctor')`, [A.tenantId, A.b1, NUR.staffId, DOC.staffId, plus(today(), -400), plus(today(), -1)]);
    expect((await check(t)).blockers).toEqual(["delegation_expired"]);
    // the doctor who does it alone needs none
    expect(await code(start(DOC, t.v, { planItemId: t.items[0] }))).toBe("ok");
    const hk = key();
    const holds = await count("delegation_holds");
    await as(FH, (db) => setDelegationHold(db, hk, A.b1, null, "Kembali memberi peringatan"));
    await as(FH, (db) => setDelegationHold(db, hk, A.b1, null, "Kembali memberi peringatan"));
    expect(await count("delegation_holds")).toBe(holds + 1);
    expect((await as(FH, (db) => delegationOverview(db))).hold_from).toBeNull();
  });

  it("a supervising doctor on leave that day is named, also as a blocker once the branch holds", async () => {
    await as(DOC, (db) => recordDelegation(db, key(), A.b1, paper()));
    const s = await ready([peel]);
    await h.admin.query(`insert into staff_leave (tenant_id, staff_id, branch_id, kind, from_date, to_date, reason, created_by) values ($1, $2, $3, 'leave', $4, $4, 'Cuti tahunan', $5)`, [A.tenantId, DOC2.staffId, A.b1, today(), MGR.staffId]);
    expect((await check(s, DOC2.staffId)).warnings).toEqual(["supervisor_away"]);
    expect((await check(s)).warnings).toEqual([]);
    expect((await as(NUR, (db) => roomNotes(db, s.v))).away).toEqual([(await h.admin.query(`select display_name n from staff where id = $1`, [DOC2.staffId])).rows[0].n]);
  });

  it("who records what: only a category this profession may do under supervision, a licensed doctor of the branch, roles, branches and another clinic", async () => {
    expect(await reason(as(DOC, (db) => recordDelegation(db, key(), A.b1, paper({ category: "filler" }))))).toBe("not_delegable");
    expect(await reason(as(DOC, (db) => recordDelegation(db, key(), A.b1, paper({ staffId: TH.staffId }))))).toBe("not_delegable");
    expect(await reason(as(DOC, (db) => recordDelegation(db, key(), A.b1, paper({ validUntil: plus(today(), 800) }))))).toBe("valid_until");
    expect(await reason(as(FH, (db) => recordDelegation(db, key(), A.b1, paper())))).toBe("doctor"); // the head names the doctor who signed
    expect(await reason(as(FH, (db) => recordDelegation(db, key(), A.b1, paper({ doctorId: DOCB2.staffId }))))).toBe("doctor");
    const { delegationId } = await as(FH, (db) => recordDelegation(db, key(), A.b1, paper({ doctorId: DOC.staffId })));
    for (const p of [NUR, TH, FO, PH, MGR, OWN]) {
      expect(await code(as(p, (db) => recordDelegation(db, key(), A.b1, paper())))).toBe("ERR_FORBIDDEN");
      expect(await code(as(p, (db) => revokeDelegation(db, key(), delegationId, "Coba saja")))).toBe("ERR_FORBIDDEN");
    }
    for (const p of [FO, PH, MGR, OWN, TH]) expect(await code(as(p, (db) => delegationOverview(db)))).toBe("ERR_FORBIDDEN");
    for (const p of [DOCB2, BDOC]) {
      expect(await code(as(p, (db) => recordDelegation(db, key(), A.b1, paper())))).toBe("ERR_FORBIDDEN");
      expect(await code(as(p, (db) => revokeDelegation(db, key(), delegationId, "Coba saja")))).toBe("ERR_NOT_FOUND");
      expect((await as(p, (db) => delegationOverview(db))).delegations).toEqual([]);
    }
    const mine = await as(NUR, (db) => delegationOverview(db));
    expect(mine).toMatchObject({ can_write: false, can_hold: false, staff: [], doctors: [], to_confirm: [] });
    expect(mine.delegations.every((d) => d.staff_id === NUR.staffId)).toBe(true);
    await expect(h.admin.query(`delete from treatment_delegations where id = $1`, [delegationId])).rejects.toThrow();
    await expect(h.admin.query(`update treatment_delegations set valid_until = valid_until + 10 where id = $1`, [delegationId])).rejects.toThrow();
  });

  it("a letter ends when the doctor who signed it no longer works at the branch; it is named as lapsed and can be recorded again", async () => {
    const GONE = await person(A, "doctor", A.b1); const N2 = await person(A, "nurse", A.b1);
    await credential(A, GONE, "dokter", A.b1); await credential(A, N2, "perawat", A.b1);
    const { delegationId } = await as(GONE, (db) => recordDelegation(db, key(), A.b1, paper({ staffId: N2.staffId })));
    const s = await ready([peel]);
    const state = async () => (await as(N2, (db) => checkTreatmentStart(db, s.v, s.items, N2.staffId, DOC.staffId))).warnings;
    const shown = async () => (await as(FH, (db) => delegationOverview(db))).delegations.find((d) => d.id === delegationId)?.state;
    expect([await state(), await shown()]).toEqual([[], "valid"]);
    await h.admin.query(`delete from staff_branches where tenant_id = $1 and staff_id = $2 and role = 'doctor'`, [A.tenantId, GONE.staffId]);
    expect([await state(), await shown()]).toEqual([["delegation_expired"], "doctor_left"]);
    await as(DOC, (db) => recordDelegation(db, key(), A.b1, paper({ staffId: N2.staffId })));
    expect(await state()).toEqual([]);
  });

  it("outside review 029: a letter holds only while the licence of the doctor who signed it is valid", async () => {
    const LIC = await person(A, "doctor", A.b1); const N3 = await person(A, "nurse", A.b1);
    await credential(A, LIC, "dokter", A.b1); await credential(A, N3, "perawat", A.b1);
    const { delegationId } = await as(LIC, (db) => recordDelegation(db, key(), A.b1, paper({ staffId: N3.staffId })));
    const s = await ready([peel]);
    const state = async () => (await as(N3, (db) => checkTreatmentStart(db, s.v, s.items, N3.staffId, DOC.staffId))).warnings;
    const shown = async () => (await as(FH, (db) => delegationOverview(db))).delegations.find((d) => d.id === delegationId)?.state;
    expect([await state(), await shown()]).toEqual([[], "valid"]);
    await h.admin.query(`update staff_credentials set state = 'suspended', ended_at = now(), ended_by = recorded_by, end_reason = 'Izin habis' where tenant_id = $1 and staff_id = $2 and kind = 'sip'`, [A.tenantId, LIC.staffId]);
    expect([await state(), await shown()]).toEqual([["delegation_expired"], "doctor_unlicensed"]);
  });

  it("a doctor confirms the finished delegated treatment once; not the performer, not another branch or clinic", async () => {
    const s = await ready([peel]);
    const { executionId: e } = await start(NUR, s.v, { planItemId: s.items[0], supervisorId: DOC.staffId });
    expect(await reason(as(DOC, (db) => confirmTreatment(db, key(), e)))).toBe("not_delegated"); // still running
    await as(NUR, (db) => finishTreatment(db, key(), e, { outcome: "completed" }));
    expect((await as(DOC, (db) => delegationOverview(db))).to_confirm.find((x) => x.execution_id === e)).toMatchObject({ mine: true, treatment: "Peeling Ringan", outcome: "completed" });
    for (const p of [NUR, FH, MGR, OWN]) expect(await code(as(p, (db) => confirmTreatment(db, key(), e)))).toBe("ERR_FORBIDDEN");
    for (const p of [DOCB2, BDOC]) expect(await code(as(p, (db) => confirmTreatment(db, key(), e)))).toBe("ERR_NOT_FOUND");
    const k = key();
    const a = await as(DOC, (db) => confirmTreatment(db, k, e, "Sesuai rencana"));
    expect((await as(DOC, (db) => confirmTreatment(db, k, e, "Sesuai rencana"))).confirmationId).toBe(a.confirmationId);
    expect(await reason(as(DOC, (db) => confirmTreatment(db, key(), e)))).toBe("treatment_confirmed");
    expect((await as(DOC, (db) => delegationOverview(db))).to_confirm.some((x) => x.execution_id === e)).toBe(false);
    // what the doctor wrote is read back in the treatment room, by the people of that room only
    const by = (await h.admin.query(`select display_name n from staff where id = $1`, [DOC.staffId])).rows[0].n;
    expect((await as(NUR, (db) => roomNotes(db, s.v))).items[0].confirmed).toMatchObject({ by, note: "Sesuai rencana" });
    const w = await ready([peel]);
    expect((await as(NUR, (db) => roomNotes(db, w.v))).items[0].confirmed).toBeNull();
  });

  // Outside review of 24 Dec 2026 (r-clinical).
  it("outside review: the doctor whom the corrected record names as performer does not confirm that treatment", async () => {
    const s = await ready([peel]);
    const { executionId: e } = await start(NUR, s.v, { planItemId: s.items[0], supervisorId: DOC.staffId });
    await as(NUR, (db) => finishTreatment(db, key(), e, { outcome: "completed" }));
    await as(NUR, (db) => db.query(`select treatment_performer_correct($1, $2, $3, 'Dokter yang mengerjakan')`, [key(), e, DOC.staffId]));
    expect(await code(as(DOC, (db) => confirmTreatment(db, key(), e)))).toBe("ERR_FORBIDDEN");
    await as(DOC2, (db) => confirmTreatment(db, key(), e));
    // the room shows who treated according to the corrected record
    expect((await as(DOC, (db) => getTreatment(db, s.v))).items[0].execution?.performer_staff_id).toBe(DOC.staffId);
    const mine = async (p: P) => (await as(p, (db) => db.query(`select treatment_room_list() r`))).rows[0].r.visits.find((x: { visit_id: string }) => x.visit_id === s.v).mine;
    expect([await mine(DOC), await mine(NUR)]).toEqual([true, false]);
  });
  it("outside review: a facility head who also nurses does not write a delegation to themselves", async () => {
    const X = await person(A, "facility_head", A.b1);
    await assignBranch(h.admin, { tenantId: A.tenantId, staffRoleId: await assignRole(h.admin, { tenantId: A.tenantId, staffId: X.staffId, role: "nurse" }), branchId: A.b1 });
    expect(await reason(as(X, (db) => recordDelegation(db, key(), A.b1, paper({ staffId: X.staffId, doctorId: DOC.staffId }))))).toBe("own_delegation");
  });
});

describe("the device line (CLINICAL-22)", () => {
  it("one line per treatment with area and settings; the previous line only for the same device, treatment and patient; a correction is a new line", async () => {
    const dev = async (label: string, branch = A.b1) => (await h.admin.query(`insert into branch_devices (tenant_id, branch_id, device_type, label) values ($1, $2, 'facial_machine', $3) returning id`, [A.tenantId, branch, label])).rows[0].id as string;
    const d1 = await dev("Laser Kamar 1"); const d2 = await dev("Laser Kamar 2"); const far = await dev("Laser Cabang Lain", A.b2);
    await h.admin.query(`insert into device_schedules (tenant_id, branch_id, device_id, kind, interval_days, next_due_on, set_by) values ($1, $2, $3, 'calibration', 365, $4, $5)`, [A.tenantId, A.b1, d2, plus(today(), -3), MGR.staffId]);
    const s = await ready([laser]);
    const { executionId: e } = await start(DOC, s.v, { planItemId: s.items[0] });
    const line = { deviceId: d1, area: "Pipi kanan dan kiri", settings: "12 J/cm2, 30 ms, spot 10 mm" };
    const k = key();
    const { lineId } = await as(NUR, (db) => recordDeviceLine(db, k, e, line));
    expect((await as(NUR, (db) => recordDeviceLine(db, k, e, line))).lineId).toBe(lineId);
    const { lineId: fixed } = await as(DOC, (db) => recordDeviceLine(db, key(), e, { ...line, settings: "11 J/cm2, 30 ms", corrects: lineId }));
    expect(await reason(as(DOC, (db) => recordDeviceLine(db, key(), e, { ...line, corrects: lineId })))).toBe("device_line_corrected");
    expect(await count("treatment_device_lines")).toBe(2);
    const own = await as(NUR, (db) => roomNotes(db, s.v));
    expect(own.items[0]).toMatchObject({ uses_device: true, previous: [], lines: [{ id: fixed, device_id: d1, settings: "11 J/cm2, 30 ms" }] });
    expect(own.devices.map((d) => [d.label, d.overdue])).toEqual([["Laser Kamar 1", false], ["Laser Kamar 2", true]]);
    for (const p of [FO, PH, MGR, OWN, FH]) {
      expect(await code(as(p, (db) => recordDeviceLine(db, key(), e, line)))).toBe("ERR_FORBIDDEN");
      expect(await code(as(p, (db) => roomNotes(db, s.v)))).toBe("ERR_FORBIDDEN");
    }
    for (const p of [DOCB2, BDOC]) {
      expect(await code(as(p, (db) => recordDeviceLine(db, key(), e, line)))).toBe("ERR_NOT_FOUND");
      expect(await code(as(p, (db) => roomNotes(db, s.v)))).toBe("ERR_NOT_FOUND");
    }
    expect(await code(as(NUR, (db) => recordDeviceLine(db, key(), e, { ...line, deviceId: far })))).toBe("ERR_NOT_FOUND");
    // the same session on a second area: both lines are the last session, not only the newest (CW-4)
    await as(NUR, (db) => recordDeviceLine(db, key(), e, { ...line, area: "Dagu", settings: "9 J/cm2, 30 ms" }));
    await as(DOC, (db) => finishTreatment(db, key(), e, { outcome: "completed" }));
    await h.admin.query(`update visits set closed_at = now(), closed_by = $2 where id = $1`, [s.v, FO.staffId]);
    // the next visit of the same patient: the same treatment shows the last line of that device, another treatment and another patient nothing
    const again = await ready([laser, peel], { pid: s.pid });
    const other = await ready([laser]);
    const n2 = await as(NUR, (db) => roomNotes(db, again.v));
    const of = (id: string) => n2.items.find((x) => x.plan_item_id === id)!;
    expect(of(again.items[0]).previous).toMatchObject([{ device_id: d1, area: line.area, settings: "11 J/cm2, 30 ms" }, { device_id: d1, area: "Dagu", settings: "9 J/cm2, 30 ms" }]);
    expect(of(again.items[1]).previous).toEqual([]);
    expect((await as(NUR, (db) => roomNotes(db, other.v))).items[0].previous).toEqual([]);
    // the older visit, opened again after a newer session, does not call the newer one "the last session"
    const { executionId: e2 } = await start(DOC, again.v, { planItemId: again.items[0] });
    await as(DOC, (db) => recordDeviceLine(db, key(), e2, { ...line, settings: "14 J/cm2" }));
    expect((await as(NUR, (db) => roomNotes(db, s.v))).items.find((x) => x.plan_item_id === s.items[0])!.previous).toEqual([]);
  });
});

describe("competence letters, practice places, shared head (CLINICAL-32, 33)", () => {
  it("a missing or lapsed letter warns and never holds a start; reminders at 60 and 30 days once each, to the owner and the facility head of the doctor's branch", async () => {
    const row = async (p: P, who = OWN) => (await as(who, (db) => competenceOverview(db))).doctors.find((d) => d.staff_id === p.staffId);
    expect(await row(DOC)).toMatchObject({ state: "missing", letter: null, places: 1, too_many: false });
    const s = await ready([peel]);
    expect(await code(start(DOC, s.v, { planItemId: s.items[0] }))).toBe("ok");
    const k = key(); const letter = { number: "KT-01", issuer: "Kolegium", expiresOn: plus(today(), 50) };
    const { letterId } = await as(OWN, (db) => recordCompetence(db, k, DOC.staffId, letter));
    expect((await as(OWN, (db) => recordCompetence(db, k, DOC.staffId, letter))).letterId).toBe(letterId);
    expect(await count("staff_competence_letters")).toBe(1);
    expect(await row(DOC)).toMatchObject({ state: "ending", letter: { number: "KT-01" } });
    await runDueScan(app, today()); await runDueScan(app, plus(today(), 1));
    const both = [{ r: "owner", s: null, b: null }, { r: "facility_head", s: null, b: A.b1 }];
    expect(await notices("competence_letter_due", letterId)).toEqual(both);
    await runDueScan(app, plus(today(), 25));
    expect(await notices("competence_letter_due", letterId)).toEqual([both[0], both[0], both[1], both[1]]);
    await as(FH, (db) => recordCompetence(db, key(), DOC.staffId, { ...letter, number: "KT-02", expiresOn: plus(today(), -1) }));
    expect(await row(DOC, FH)).toMatchObject({ state: "expired" });
  });

  it("more than three practice places warn; one person heading two branches is named; roles, branches, another clinic", async () => {
    const k = key();
    await as(OWN, (db) => setPracticePlaces(db, k, DOC.staffId, 3)); await as(OWN, (db) => setPracticePlaces(db, k, DOC.staffId, 3));
    expect(await count("staff_practice_places")).toBe(1);
    const o = await as(OWN, (db) => competenceOverview(db));
    expect(o.doctors.find((d) => d.staff_id === DOC.staffId)).toMatchObject({ outside: 3, places: 4, too_many: true });
    expect(o.shared_heads).toEqual([]);
    const two = await person(A, "facility_head", A.b2, A.b1);
    expect((await as(OWN, (db) => competenceOverview(db))).shared_heads).toMatchObject([{ branches: ["R1", "R2"] }]);
    expect((await as(two, (db) => competenceOverview(db))).doctors.map((d) => d.staff_id)).toEqual([DOCB2.staffId]); // the active branch only
    expect(await code(as(two, (db) => setPracticePlaces(db, key(), DOC.staffId, 1)))).toBe("ERR_NOT_FOUND");
    for (const p of [DOC, NUR, FO, PH, MGR, TH]) {
      expect(await code(as(p, (db) => competenceOverview(db)))).toBe("ERR_FORBIDDEN");
      expect(await code(as(p, (db) => setPracticePlaces(db, key(), DOC.staffId, 1)))).toBe("ERR_FORBIDDEN");
      expect(await code(as(p, (db) => recordCompetence(db, key(), DOC.staffId, { number: "XX", issuer: "Coba", expiresOn: today() })))).toBe("ERR_FORBIDDEN");
    }
    const bown = await person(B, "owner");
    expect(await code(as(bown, (db) => setPracticePlaces(db, key(), DOC.staffId, 1)))).toBe("ERR_NOT_FOUND");
    expect((await as(bown, (db) => competenceOverview(db))).doctors.every((d) => d.staff_id === BDOC.staffId)).toBe(true);
    expect(await code(as(OWN, (db) => recordCompetence(db, key(), NUR.staffId, { number: "XX", issuer: "Coba", expiresOn: today() })))).toBe("ERR_NOT_FOUND"); // not a doctor
  });

  it("a delegation about to end is told to the facility head once; the scan refuses a bound connection", async () => {
    const { delegationId } = await as(DOC, (db) => recordDelegation(db, key(), A.b1, paper({ category: "injection", validUntil: plus(today(), 20) })));
    await runDueScan(app, today()); await runDueScan(app, plus(today(), 1));
    expect(await notices("delegation_due", delegationId)).toEqual([{ r: "facility_head", s: null, b: A.b1 }]);
    await expect(as(OWN, (db) => db.query(`select staff_paper_scan_tenant($1, null)`, [A.tenantId]))).rejects.toMatchObject({ code: "42501" });
  });
});
