// GAPS N04 (0238), the complete treatment record: the note and signature of the person who gave the care (kept unsigned, signed, corrected within 48
// hours, an addendum later), the record with performer, assistant, materials, batch and expiry, the room and person of a waiting patient, "Tugas saya",
// treatments only in the lists, the overdue device before the start, aftercare and the request for a control visit. Roles, branches, another clinic,
// double clicks. Synthetic data (MIG-2).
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
import { createDepot } from "../../src/modules/inventory/depots/depots";
import { issueMaterials, requestMaterials, setItemClass } from "../../src/modules/inventory/materials/materials";
import { receiveStock, saveItem } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import {
  finishTreatment, getTreatment, roomList, startTreatment, type StartInput, treatmentWaits,
} from "../../src/modules/treatment/treatment";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { billAndPay } from "../support/bill";
import { wibDay } from "../support/dates";
import { stepUpForTests } from "../support/step-up";
import { recordDeviceLine, roomNotes } from "../../src/modules/safety/delegation";
import { closeDeviceReports, reportDevice } from "../../src/modules/safety/devices";
import { mergePatients } from "../../src/modules/patients/merge/merge";
import { read } from "../../src/modules/safety/safety";
import { requestRecordCopy } from "../../src/modules/clinical/records/records";
import { setHours, setServices } from "../../src/modules/org/branches/branches";
import { cancelAppointment, markNoShow, reschedule } from "../../src/modules/scheduling/appointments/appointments";
import { book } from "../../src/modules/scheduling/booking/booking";
import { setWeek } from "../../src/modules/scheduling/rosters/rosters";
import { buildTenantExportFiles, requestTenantExport, type TenantSnapshot } from "../../src/modules/export/tenant.export";
import { confirmSelection, prepareDispensing } from "../../src/modules/pharmacy/pharmacy";
import { handOver } from "../support/hand-over";
import { askControl, closeControl, controlRequests, keepNote, notesDue, patientTreatments, setVisitRoom, signNote, visitRecord } from "../../src/modules/treatment/record";
import { treatmentOpenPoints } from "../../src/modules/treatment/open-points";
import { png } from "../support/png";
import { countMenu } from "../../src/components/shell/counts";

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
async function ready(versions: string[], opts: { sign?: boolean; consent?: boolean; bill?: boolean } = {}) {
  const pid = await patient(A, A.b1);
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
let facial: string; let gel: string;
let ROOM: string; let ROOMDEP: string; let G1: string;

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
  await credential(A, TH, "perawat", A.b1);
  const svc = async (c: string, name: string, category: string, eligibility: unknown[]) => {
    const v = await as(OWN, (db) => publish(db, { kind: "service", code: c }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category, prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: `Templat persetujuan ${name}.`, delegation: "Dokter", aftercare_text: "Perawatan", eligibility,
    } as never, "Layanan baru"));
    if (v.approvalId) await as(FH, (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
    return v.versionId;
  };
  facial = await svc("RG-FAC", "Facial Dasar", "facial", [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "performs" }, { role: "therapist", mode: "performs" }]);
  const gelCat = (await as(OWN, (db) => publish(db, { kind: "material", code: "RG-GEL" }, { name: "Gel Ruang", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
  gel = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: gelCat, unit: "ml", storage: "ruang", highValue: false, active: true }))).itemId;
  G1 = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [A.b1])).rows[0].id;
  ROOM = (await h.admin.query(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, 'Ruang Tindakan A', 'treatment') returning id`, [A.tenantId, A.b1])).rows[0].id;
  ROOMDEP = (await as(PH, (db) => createDepot(db, key(), { branchId: null, name: "Depot Ruang A", kind: "ruang", roomId: ROOM }))).depotId;
  await as(PH, (db) => receiveStock(db, key(), null, { itemId: gel, batchNo: "GR-1", expiry: day(200), quantity: "500", reason: "stok_awal" }));
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

const call0 = (db: pg.PoolClient, ids: string[], ap: string) => read<number>(db, `select control_requests_booked($1::uuid[], $2) as r`, [ids, ap]);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
const NOTE = "Pipi kanan dan kiri, dua lapis, kemerahan ringan.";
// one finished treatment by `who`
async function treated(who: P, version = facial) {
  const s = await ready([version]);
  const { executionId } = await start(who, s.v, { planItemId: s.items[0] });
  await as(who, (db) => finishTreatment(db, key(), executionId, { outcome: "completed" }));
  return { ...s, e: executionId };
}
const guardOff = async (table: string, fn: () => Promise<unknown>) => {
  await h.admin.query(`alter table ${table} disable trigger ${table}_guard`);
  try { await fn(); } finally { await h.admin.query(`alter table ${table} enable always trigger ${table}_guard`); }
};
const signedAgo = (e: string, ago: string, finished = ago) => guardOff("treatment_notes", async () => {
  await h.admin.query(`update treatment_notes set signed_at = now() - $2::interval where execution_id = $1`, [e, ago]);
  await guardOff("treatment_executions", () => h.admin.query(`update treatment_executions set finished_at = now() - $2::interval where id = $1`, [e, finished]));
});

describe("the note and signature of the person who gave the care", () => {
  it("nurse and therapist each finish and sign; the signed note is final and holds what was signed", async () => {
    for (const who of [NUR, TH]) {
      const s = await treated(who);
      expect((await as(who, (db) => notesDue(db))).map((x) => x.execution_id)).toContain(s.e);
      expect((await as(who, (db) => visitRecord(db, s.v))).items[0]).toMatchObject({ may: "sign", notes: [] });
      const k = key();
      const first = await as(who, (db) => signNote(db, k, s.e, NOTE, STEP));
      expect(first).toMatchObject({ version: 1, signed: true, replayed: false });
      expect(await as(who, (db) => signNote(db, k, s.e, NOTE, STEP))).toMatchObject({ id: first.id, replayed: true }); // double click
      expect(await why(as(who, (db) => signNote(db, key(), s.e, "Catatan lain", STEP)))).toBe("ERR_VERSION_CONFLICT:note_signed");
      expect(await why(as(who, (db) => keepNote(db, key(), s.e, "Catatan lain")))).toBe("ERR_VERSION_CONFLICT:note_signed");
      const [row] = (await h.admin.query(`select * from treatment_notes where execution_id = $1`, [s.e])).rows;
      expect(row).toMatchObject({ signed_by: who.staffId, signed_as: who.role, body: NOTE, content: { note: NOTE, outcome: "completed", name: "Facial Dasar" } });
      expect(row.content_hash).toMatch(/^[0-9a-f]{64}$/);
      await expect(h.admin.query(`update treatment_notes set body = 'Diubah' where id = $1`, [row.id])).rejects.toThrow(/final/);
      await expect(h.admin.query(`delete from treatment_notes where id = $1`, [row.id])).rejects.toThrow(/never deleted/);
      expect((await as(who, (db) => notesDue(db))).map((x) => x.execution_id)).not.toContain(s.e);
      const audit = (await h.admin.query(`select reason_code from audit_events where object_kind = 'treatment_note' and object_id = $1`, [row.id])).rows;
      expect(audit).toEqual([{ reason_code: "treatment_note_signed" }]);
    }
  });

  it("Selesai Tindakan with a note and a code is one step: both stand, a second click changes nothing, and a refused signature finishes nothing", async () => {
    const both = async (s: { v: string }, e: string, k: string, body: string) => as(NUR, async (db) => {
      const f = await finishTreatment(db, k, e, { outcome: "completed" });
      return [f, await signNote(db, k, e, body, STEP)];
    });
    const s = await ready([facial]);
    const { executionId: e } = await start(NUR, s.v, { planItemId: s.items[0] });
    expect(await why(both(s, e, key(), ""))).toMatch(/^ERR_INVALID_INPUT:body/);
    expect((await h.admin.query(`select state from treatment_executions where id = $1`, [e])).rows[0].state).toBe("started");
    const k = key();
    await both(s, e, k, NOTE);
    await both(s, e, k, NOTE);
    expect((await h.admin.query(`select count(*)::int as n, min(signed_as) as r from treatment_notes where execution_id = $1`, [e])).rows[0]).toEqual({ n: 1, r: "nurse" });
  });

  it("only who gave the care signs, with a second factor and a proof; the assistant may keep the note until then", async () => {
    const s = await ready([facial]);
    const { executionId: e } = await start(NUR, s.v, { planItemId: s.items[0], assistantId: TH.staffId });
    expect(await why(as(NUR, (db) => signNote(db, key(), e, NOTE, STEP)))).toBe("ERR_VERSION_CONFLICT:not_finished");
    await as(TH, (db) => finishTreatment(db, key(), e, { outcome: "completed" }));
    expect(await why(as(TH, (db) => signNote(db, key(), e, NOTE, STEP)))).toBe("ERR_FORBIDDEN:performer_only");
    expect(await why(as(DOC, (db) => keepNote(db, key(), e, NOTE)))).toBe("ERR_FORBIDDEN:not_your_treatment");
    await as(TH, (db) => keepNote(db, key(), e, "Pipi kiri"));
    const draft = async () => (await as(TH, (db) => visitRecord(db, s.v))).items[0].notes[0].written_at;
    const first = await draft();
    await as(TH, (db) => keepNote(db, key(), e, NOTE, first)); // still open: replaced, not a second version
    expect((await as(TH, (db) => visitRecord(db, s.v))).items[0]).toMatchObject({ may: "write", notes: [{ version: 1, body: NOTE, signed_at: null }] });
    // 0242: a screen that shows an older text, or none, neither replaces nor signs over what a colleague wrote meanwhile
    for (const seen of [first, undefined]) {
      expect(await why(as(NUR, (db) => keepNote(db, key(), e, "Catatan perawat", seen)))).toBe("ERR_VERSION_CONFLICT:note_changed");
      expect(await why(as(NUR, (db) => signNote(db, key(), e, "Catatan perawat", STEP, undefined, seen)))).toBe("ERR_VERSION_CONFLICT:note_changed");
    }
    expect(await why(as(NUR, (db) => keepNote(db, key(), e, "Catatan perawat", "kemarin")))).toBe("ERR_INVALID_INPUT:note");
    const seen = await draft();
    expect(await why(as(NUR, (db) => signNote(db, key(), e, NOTE, {} as StepUp)))).toBe("ERR_FORBIDDEN:step_up_required");
    await h.admin.query(`update auth_user set two_factor_enabled = false where id = $1`, [NUR.acc]);
    try {
      expect(await why(as(NUR, (db) => signNote(db, key(), e, NOTE, STEP, undefined, seen)))).toBe("ERR_FORBIDDEN:second_factor_required");
    } finally {
      await h.admin.query(`update auth_user set two_factor_enabled = true where id = $1`, [NUR.acc]);
    }
    await as(NUR, (db) => signNote(db, key(), e, `${NOTE} Dibaca ulang.`, STEP, undefined, seen));
    expect((await as(DOC, (db) => visitRecord(db, s.v))).items[0]).toMatchObject({ may: null, notes: [{ version: 1, body: `${NOTE} Dibaca ulang.`, signed_as: "nurse" }] });
  });

  it("a correction is a new signed version with a reason; after 48 hours, or when signed a day late, only an addendum", async () => {
    const s = await treated(NUR);
    await as(NUR, (db) => signNote(db, key(), s.e, NOTE, STEP));
    const change = { kind: "correction" as const, version: 1, reason: "Salah sisi" };
    expect(await why(as(NUR, (db) => signNote(db, key(), s.e, NOTE, STEP, change)))).toBe("ERR_INVALID_INPUT:no_change");
    expect(await why(as(NUR, (db) => signNote(db, key(), s.e, "Pipi kiri saja", STEP, { ...change, reason: "" })))).toBe("ERR_INVALID_INPUT:reason");
    expect(await as(NUR, (db) => signNote(db, key(), s.e, "Pipi kiri saja", STEP, change))).toMatchObject({ version: 2 });
    expect(await why(as(NUR, (db) => signNote(db, key(), s.e, "Pipi kanan saja", STEP, change)))).toBe("ERR_VERSION_CONFLICT:stale_version"); // another tab
    const notes = (await as(DOC, (db) => visitRecord(db, s.v))).items[0].notes;
    expect(notes.map((n) => [n.version, n.kind, n.body, n.reason])).toEqual([[1, "original", NOTE, null], [2, "correction", "Pipi kiri saja", "Salah sisi"]]);
    await signedAgo(s.e, "49 hours");
    expect((await as(NUR, (db) => visitRecord(db, s.v))).items[0].may).toBe("add");
    expect(await why(as(NUR, (db) => signNote(db, key(), s.e, "Pipi kanan", STEP, { ...change, version: 2 })))).toBe("ERR_VERSION_CONFLICT:correction_window_closed");
    expect(await as(NUR, (db) => signNote(db, key(), s.e, "Pasien menelepon, tidak ada keluhan", STEP, { kind: "addendum", version: 2, reason: "Kabar pasien" }))).toMatchObject({ version: 3 });
    const late = await treated(NUR);
    await as(NUR, (db) => signNote(db, key(), late.e, NOTE, STEP));
    await signedAgo(late.e, "1 hour", "30 hours"); // signed after the day of the treatment
    expect((await as(NUR, (db) => visitRecord(db, late.v))).items[0].may).toBe("add");
  });

  it("another branch, another clinic and the front office see nothing and write nothing", async () => {
    const s = await treated(NUR);
    for (const p of [DOCB2, BDOC]) {
      expect(await code(as(p, (db) => visitRecord(db, s.v)))).toBe("ERR_NOT_FOUND");
      expect(await code(as(p, (db) => signNote(db, key(), s.e, NOTE, STEP)))).toBe("ERR_NOT_FOUND");
      expect(await code(as(p, (db) => keepNote(db, key(), s.e, NOTE)))).toBe("ERR_NOT_FOUND");
      expect(await code(as(p, (db) => askControl(db, key(), s.e, day(7))))).toBe("ERR_NOT_FOUND");
      expect(await code(as(p, (db) => setVisitRoom(db, key(), s.v, null, null)))).toBe("ERR_NOT_FOUND");
    }
    for (const p of [FO, MGR, PH]) {
      expect(await code(as(p, (db) => visitRecord(db, s.v)))).toBe("ERR_FORBIDDEN");
      expect(await code(as(p, (db) => notesDue(db)))).toBe("ERR_FORBIDDEN");
      expect(await code(as(p, (db) => setVisitRoom(db, key(), s.v, null, null)))).toBe("ERR_FORBIDDEN");
      expect(await code(as(p, (db) => askControl(db, key(), s.e, day(7))))).toBe("ERR_FORBIDDEN");
    }
    // the tables themselves answer nobody
    expect(await code(as(NUR, (db) => db.query(`select * from treatment_notes`)))).toBe("raw:42501");
  });
});

describe("the record of a treatment", () => {
  it("doctor reads performer, assistant, room, outcome, amount, batch, expiry and the device line; the patient's list is for the record readers of the branch", async () => {
    const s = await ready([facial]);
    const { requestId } = await as(NUR, (db) => requestMaterials(db, key(), { visitId: s.v, roomDepotId: ROOMDEP, planItemId: s.items[0], lines: [{ itemId: gel, quantity: "10" }] }));
    await as(PH, (db) => issueMaterials(db, key(), requestId, { fromDepotId: G1 }));
    const { executionId: e } = await start(NUR, s.v, { planItemId: s.items[0], materialRequestId: requestId, assistantId: TH.staffId });
    const dev = (await h.admin.query(`insert into branch_devices (tenant_id, branch_id, device_type, label) values ($1, $2, 'facial_machine', 'Laser Catatan') returning id`, [A.tenantId, A.b1])).rows[0].id as string;
    await as(NUR, (db) => recordDeviceLine(db, key(), e, { deviceId: dev, area: "Pipi", settings: "10 J" }));
    await as(NUR, (db) => finishTreatment(db, key(), e, { outcome: "completed", materials: { [requestId]: [{ itemId: gel, quantity: "7" }] } }));
    await as(NUR, (db) => signNote(db, key(), e, NOTE, STEP));
    const full = { name: "Facial Dasar", outcome: "completed", room: "Ruang Tindakan A", performer: expect.any(String), assistant: expect.any(String), supervisor: null,
      materials: [{ name: "Gel Ruang", unit: "ml", amount: 7, batch_no: "GR-1", expiry: day(200) }], devices: [{ device: "Laser Catatan", area: "Pipi", settings: "10 J" }], notes: [{ body: NOTE }] };
    const r = await as(DOC, (db) => visitRecord(db, s.v));
    expect(r.items[0]).toMatchObject({ ...full, aftercare: "Perawatan", may: null, control: null });
    for (const p of [DOC, FH]) expect(await as(p, (db) => patientTreatments(db, s.pid))).toMatchObject([full]);
    expect((await h.admin.query(`select count(*)::int n from audit_events where object_id = $1 and reason_code = 'treatment_records_viewed'`, [s.pid])).rows[0].n).toBe(2);
    for (const p of [NUR, TH, FO, MGR, OWN]) expect([p.role, await code(as(p, (db) => patientTreatments(db, s.pid)))]).toEqual([p.role, "ERR_FORBIDDEN"]);
    expect(await as(DOCB2, (db) => patientTreatments(db, s.pid))).toEqual([]);
    expect(await code(as(BDOC, (db) => patientTreatments(db, s.pid)))).toBe("ERR_NOT_FOUND");
  });
  it("a filler used from two batches stands in the record under both, with what was used of each (0446)", async () => {
    const { itemId: catalogItemId } = await as(OWN, (db) => publish(db, { kind: "material", code: "RG-FIL" }, { name: "Filler Ruang", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"));
    const filler = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId, unit: "ml", storage: "ruang", highValue: false, active: true }))).itemId;
    await as(PH, (db) => setItemClass(db, key(), filler, "precise"));
    const got = (batchNo: string, d: number) => as(PH, (db) => receiveStock(db, key(), null, { itemId: filler, batchNo, expiry: day(d), quantity: "1", reason: "stok_awal" })).then((r) => r.batchId);
    const [one, two] = [await got("FR-1", 100), await got("FR-2", 200)];
    const s = await ready([facial]);
    const { requestId } = await as(NUR, (db) => requestMaterials(db, key(), { visitId: s.v, roomDepotId: ROOMDEP, planItemId: s.items[0], lines: [{ itemId: filler, quantity: "2" }] }));
    await as(PH, (db) => issueMaterials(db, key(), requestId, { fromDepotId: G1 }));
    const { executionId: e } = await start(NUR, s.v, { planItemId: s.items[0], materialRequestId: requestId });
    const finish = (materials: { itemId: string; quantity: string; batchId?: string }[], k = key()) => as(NUR, (db) => finishTreatment(db, k, e, { outcome: "completed", materials: { [requestId]: materials } }));
    expect(await why(finish([{ itemId: filler, quantity: "1.3" }]))).toMatch(/^ERR_INVALID_INPUT/); // from which batch?
    expect(await code(finish([{ itemId: filler, quantity: "1.2", batchId: one }, { itemId: filler, quantity: "0.3", batchId: two }]))).toBe("ERR_STOCK_INSUFFICIENT");
    expect((await as(NUR, (db) => getTreatment(db, s.v))).items[0].execution!.state).not.toBe("finished");
    const k = key();
    for (let i = 0; i < 2; i++) await finish([{ itemId: filler, quantity: "0.8", batchId: one }, { itemId: filler, quantity: "0.5", batchId: two }], k);
    const { materials } = (await as(DOC, (db) => visitRecord(db, s.v))).items[0];
    expect(materials.map((m) => [m.batch_no, m.amount]).sort()).toEqual([["FR-1", 0.8], ["FR-2", 0.5]]);
  });
});

describe("the room list", () => {
  it("a room and a person for a waiting patient; Tugas saya; the start's own room wins", async () => {
    const s = await ready([facial]);
    const mine = async (p: P) => (await as(p, (db) => roomList(db))).visits.find((v) => v.visit_id === s.v)!;
    expect(await mine(TH)).toMatchObject({ room: null, taken_by: null, mine: false });
    const k = key();
    const one = await as(NUR, (db) => setVisitRoom(db, k, s.v, ROOM, TH.staffId));
    expect(await as(NUR, (db) => setVisitRoom(db, k, s.v, ROOM, TH.staffId))).toEqual({ ...one, replayed: true });
    expect(await mine(TH)).toMatchObject({ room: { id: ROOM }, mine: true });
    expect(await mine(NUR)).toMatchObject({ room: { id: ROOM }, mine: false });
    expect((await as(NUR, (db) => getTreatment(db, s.v))).assigned).toEqual({ room_id: ROOM, staff_id: TH.staffId });
    expect(await code(as(NUR, (db) => setVisitRoom(db, key(), s.v, key(), null)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(NUR, (db) => setVisitRoom(db, key(), s.v, ROOM, BDOC.staffId)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(NUR, (db) => setVisitRoom(db, key(), s.v, ROOM, FO.staffId)))).toBe("ERR_NOT_FOUND");
    await as(NUR, (db) => setVisitRoom(db, key(), s.v, null, null)); // taken back
    expect(await mine(TH)).toMatchObject({ room: null, mine: false });
    await start(NUR, s.v, { planItemId: s.items[0], roomId: ROOM });
    expect(await mine(NUR)).toMatchObject({ room: { id: ROOM }, mine: true });
  });

  it("treatments only: no package, no product the patient left out or declined; a product used in the room stays", async () => {
    const product = async (c: string) => {
      const p = await as(OWN, (db) => publish(db, { kind: "product", code: c }, { name: `Produk ${c}`, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 50_000 } as never, "Produk"));
      await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: p.itemId, unit: "pcs", storage: "ruang", highValue: false, active: true }));
      return p.versionId;
    };
    const [sun, serum] = [await product("RC-SUN"), await product("RC-SER")];
    const s = await ready([facial, sun, serum], { bill: false });
    const [f, a, b] = s.items;
    const names = async () => (await as(DOC, (db) => getTreatment(db, s.v))).items.map((i) => i.plan_item_id).sort();
    expect(await names()).toEqual([f, a, b].sort()); // not decided yet
    await as(FO, (db) => confirmSelection(db, key(), s.v, { items: [{ planItemId: f }, { planItemId: b }] }));
    expect(await names()).toEqual([f, b].sort()); // the sunscreen was left out
    // A4 F04: the checklist knows the product as one; the list of the room holds treatments only, and a paid product never calls the patient ready
    const seen = (await as(NUR, (db) => getTreatment(db, s.v))).items;
    expect(Object.fromEntries(seen.map((i) => [i.plan_item_id, i.kind]))).toEqual({ [f]: "service", [b]: "product" });
    const listed = async (v: string) => (await as(NUR, (db) => roomList(db))).visits.find((x) => x.visit_id === v)?.items.map((i) => i.plan_item_id);
    expect(await listed(s.v)).toEqual([f]);
    expect((await as(NUR, (db) => treatmentOpenPoints(db, s.v)))!.items.map((i) => i.plan_item_id)).toEqual([f]);
    const shop = await ready([serum], { bill: false }); // nothing to do in the room but a serum to take home
    expect(await listed(shop.v)).toBeUndefined();
    expect((await as(NUR, (db) => treatmentWaits(db))).has(shop.v)).toBe(false);
    const [d] = (await h.admin.query(`select d.id from dispensings d join selection_items i on i.id = d.selection_item_id where i.plan_item_id = $1`, [b])).rows;
    await h.admin.query(`insert into product_declines (tenant_id, branch_id, visit_id, dispensing_id, units, cause, command_key, declined_by, declined_as) values ($1, $2, $3, $4, 1, 'not_taken', $5, $6, 'fo_cashier')`,
      [A.tenantId, A.b1, s.v, d.id, key(), FO.staffId]);
    expect(await names()).toEqual([f]); // declined at the desk
    expect((await as(NUR, (db) => treatmentWaits(db))).has(s.v)).toBe(true);
    // a visit whose plan holds only a declined product leaves the list
    const only = await ready([sun], { bill: false });
    await h.admin.query(`insert into visit_no_purchases (tenant_id, branch_id, visit_id, patient_id, reason, command_key, recorded_by, recorded_as) values ($1, $2, $3, $4, 'thinking', $5, $6, 'bc')`,
      [A.tenantId, A.b1, only.v, only.pid, key(), FO.staffId]);
    expect((await as(NUR, (db) => roomList(db))).visits.map((v) => v.visit_id)).not.toContain(only.v);
    expect((await as(NUR, (db) => treatmentWaits(db))).has(only.v)).toBe(false);
  });

  it("a device past its check is named with the date before the start, and never blocks it", async () => {
    const d = (await h.admin.query(`insert into branch_devices (tenant_id, branch_id, device_type, label) values ($1, $2, 'ipl', 'IPL Lewat') returning id`, [A.tenantId, A.b1])).rows[0].id as string;
    await h.admin.query(`insert into device_schedules (tenant_id, branch_id, device_id, kind, interval_days, next_due_on, set_by) values ($1, $2, $3, 'calibration', 365, $4, $5)`, [A.tenantId, A.b1, d, day(-3), MGR.staffId]);
    const s = await ready([facial]);
    const notes = await as(NUR, (db) => roomNotes(db, s.v));
    expect(notes.devices.find((x) => x.id === d)).toMatchObject({ overdue: true, type: "ipl", due: [{ kind: "calibration", on: day(-3) }] });
    // 0406: reported as unusable (0367), it says so in the room; a repair clears it, and the start is never held
    const down = async () => (await as(NUR, (db) => roomNotes(db, s.v))).devices.find((x) => x.id === d)!.down;
    expect(await down()).toBe(false);
    const { reportId } = await as(NUR, (db) => reportDevice(db, key(), A.b1, { deviceId: d, usable: false, problem: "Layar mati" }));
    expect(await down()).toBe(true);
    expect(await code(start(NUR, s.v, { planItemId: s.items[0] }))).toBe("ok");
    await as(NUR, (db) => closeDeviceReports(db, key(), A.b1, { deviceId: d, seen: [reportId], repairedBy: "Teknisi Uji", adjusted: false }));
    expect(await down()).toBe(false);
  });
});

describe("the request for a control visit", () => {
  it("reaches the front office with a person's date and no clinical text; closed once", async () => {
    const s = await treated(NUR);
    await as(NUR, (db) => signNote(db, key(), s.e, NOTE, STEP));
    for (const d of [day(0), day(400), "besok"]) expect(await code(as(NUR, (db) => askControl(db, key(), s.e, d)))).toBe("ERR_INVALID_INPUT");
    const k = key();
    const { requestId } = await as(NUR, (db) => askControl(db, k, s.e, day(14)));
    expect(await as(NUR, (db) => askControl(db, k, s.e, day(14)))).toEqual({ requestId, replayed: true });
    expect(await why(as(DOC, (db) => askControl(db, key(), s.e, day(20))))).toBe("ERR_VERSION_CONFLICT:control_open");
    const list = await as(FO, (db) => controlRequests(db, A.b1));
    const row = list.requests.find((x) => x.id === requestId)!;
    expect(row).toMatchObject({ patient_id: s.pid, treatment: "Facial Dasar", wanted_on: day(14), treated_on: day(0) });
    expect(JSON.stringify(list)).not.toContain("kemerahan");
    expect((await h.admin.query(`select recipient_role r, branch_id b from notifications where type = 'control_asked' and subject_id = $1`, [requestId])).rows).toEqual([{ r: "fo_cashier", b: A.b1 }]);
    for (const p of [NUR, DOC, MGR, OWN]) expect([p.role, await code(as(p, (db) => controlRequests(db, A.b1)))]).toEqual([p.role, "ERR_FORBIDDEN"]);
    const FO2 = await person(A, "fo_cashier", A.b2); const BFO = await person(B, "fo_cashier", B.b1);
    for (const p of [FO2, BFO]) {
      expect(await code(as(p, (db) => controlRequests(db, A.b1)))).toBe("ERR_NOT_FOUND");
      expect(await code(as(p, (db) => closeControl(db, key(), requestId, "booked")))).toBe("ERR_NOT_FOUND");
    }
    expect(await code(as(NUR, (db) => closeControl(db, key(), requestId, "booked")))).toBe("ERR_FORBIDDEN"); // the room only withdraws
    expect(await code(as(MGR, (db) => closeControl(db, key(), requestId, "dropped")))).toBe("ERR_FORBIDDEN");
    const c = key();
    await as(FO, (db) => closeControl(db, c, requestId, "booked"));
    expect(await as(FO, (db) => closeControl(db, c, requestId, "booked"))).toEqual({ replayed: true });
    expect(await why(as(FO, (db) => closeControl(db, key(), requestId, "dropped")))).toBe("ERR_VERSION_CONFLICT:control_closed");
    expect((await as(NUR, (db) => visitRecord(db, s.v))).items[0].control).toEqual({ id: requestId, wanted_on: day(14), outcome: "booked", by_room: false, starts_at: null });
    const again = await as(NUR, (db) => askControl(db, key(), s.e, day(30))); // a new request after the first is settled
    await as(NUR, (db) => closeControl(db, key(), again.requestId, "dropped"));
  });
});

// 0242: found when the package was checked.
describe("two people, old screens and old rows", () => {
  it("two signatures or two first notes at once: one stands, the other is told", async () => {
    const s = await treated(NUR);
    const keep = await Promise.all([NUR, NUR].map((p, i) => why(as(p, (db) => keepNote(db, key(), s.e, `Catatan ${i}`)))));
    expect(keep.sort()).toEqual(["ERR_VERSION_CONFLICT:note_changed", "ok"]);
    const seen = (await as(NUR, (db) => visitRecord(db, s.v))).items[0].notes[0].written_at;
    const sign = await Promise.all([1, 2].map((i) => why(as(NUR, (db) => signNote(db, key(), s.e, `Tanda tangan ${i}`, STEP, undefined, seen)))));
    expect(sign.sort()).toEqual(["ERR_VERSION_CONFLICT:note_signed", "ok"]);
    const ask = await Promise.all([DOC, NUR].map((p) => why(as(p, (db) => askControl(db, key(), s.e, day(9))))));
    expect(ask.sort()).toEqual(["ERR_VERSION_CONFLICT:control_open", "ok"]);
    expect((await h.admin.query(`select count(*)::int n from treatment_notes where execution_id = $1`, [s.e])).rows[0].n).toBe(1);
  });

  it("a treatment from before notes were asked is on no list and carries no warning, but may still get a note", async () => {
    const s = await treated(NUR);
    expect((await as(NUR, (db) => visitRecord(db, s.v))).items[0].asked).toBe(true);
    await guardOff("treatment_executions", () => h.admin.query(`update treatment_executions set finished_at = '2020-01-01' where id = $1`, [s.e]));
    expect((await as(NUR, (db) => notesDue(db))).map((x) => x.execution_id)).not.toContain(s.e);
    expect((await as(NUR, (db) => visitRecord(db, s.v))).items[0]).toMatchObject({ asked: false, may: "sign" });
    expect((await as(DOC, (db) => patientTreatments(db, s.pid)))[0].asked).toBe(false);
    expect(await as(NUR, (db) => signNote(db, key(), s.e, NOTE, STEP))).toMatchObject({ version: 1 });
  });

  it("an old screen cannot start a paid package, or a product the pharmacy handed over; a product still open can be used in the room", async () => {
    const pkg = await as(OWN, (db) => publish(db, { kind: "package", code: "RC-PKT" }, { name: "Paket Tiga Facial", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 900_000, validity_days: 365,
      contents: [{ version_id: facial, quantity: 3 }] } as never, "Paket"));
    const p = await ready([pkg.versionId], { bill: false });
    expect(await why(start(DOC, p.v, { planItemId: p.items[0] }))).toMatch(/not_in_room/);
    const serum = await as(OWN, (db) => publish(db, { kind: "product", code: "RC-HAND" }, { name: "Serum Serah", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 50_000 } as never, "Produk"));
    const item = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: serum.itemId, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId;
    await as(PH, (db) => receiveStock(db, key(), null, { itemId: item, batchNo: "SR-1", expiry: day(200), quantity: "10", reason: "stok_awal" }));
    const one = async () => {
      const s = await ready([serum.versionId], { bill: false });
      await as(FO, (db) => confirmSelection(db, key(), s.v, { items: [{ planItemId: s.items[0] }] }));
      await billAndPay(h.admin, (fn) => as(FO, fn), s.v, s.items);
      return s;
    };
    const used = await one();
    expect(await why(start(DOC, used.v, { planItemId: used.items[0] }))).toBe("ok"); // DEC-065
    expect((await as(NUR, (db) => roomList(db))).visits.find((v) => v.visit_id === used.v)!.items.map((i) => i.plan_item_id)).toEqual(used.items); // started: it is work of the room
    const s = await one();
    const d = (await h.admin.query(`select d.id from dispensings d join selection_items i on i.id = d.selection_item_id where i.plan_item_id = $1`, [s.items[0]])).rows[0].id as string;
    await as(PH, (db) => prepareDispensing(db, key(), d));
    await as(PH, (db) => handOver(db, key(), d, { checks: { identity: true, validity: true, dose: true, allergy: true, clarification: true, label: true, counselling: true } }));
    expect(await why(start(DOC, s.v, { planItemId: s.items[0] }))).toBe("ERR_START_BLOCKED:not_in_room");
  });

  it("the menu counts what the list has for the next seven days, for the desk of that branch and Central CS only", async () => {
    const CS = await person(A, "central_cs"), FO2 = await person(A, "fo_cashier", A.b2), BFO = await person(B, "fo_cashier", B.b1);
    const count = (p: P, branchId: string | null) => as(p, (db) => countMenu(db, { role: p.role, branchId })).then((c) => c["permintaan-kontrol"]);
    const listed = async () => { const l = await as(FO, (db) => controlRequests(db, A.b1)); return l.requests.filter((r) => r.wanted_on <= day(7)).length; };
    const before = await count(FO, A.b1);
    expect(before).toBe(await listed());
    for (const d of [7, 8]) { const s = await treated(NUR); await as(NUR, (db) => askControl(db, key(), s.e, day(d))); } // the last day counted, and the day after it
    expect(await count(FO, A.b1)).toBe(before! + 1);
    expect(await listed()).toBe(before! + 1);
    expect([await count(CS, A.b1), await count(CS, null), await count(FO2, A.b2), await count(BFO, B.b1)]).toEqual([before! + 1, before! + 1, 0, 0]);
    expect(await count(NUR, A.b1)).toBeUndefined(); // no such page
    const due = (p: P, b: string) => as(p, (db) => db.query(`select control_requests_due($1)`, [b])).then(() => "ok", (e) => (e as { code: string }).code);
    expect([await due(NUR, A.b1), await due(MGR, A.b1), await due(FO2, A.b1), await due(BFO, A.b1)]).toEqual(["42501", "42501", "P0002", "P0002"]);
  });

  it("the desk sees the next appointment of the patient; Central CS reads and closes for every branch; two at once close one time", async () => {
    const s = await treated(NUR);
    const { requestId } = await as(NUR, (db) => askControl(db, key(), s.e, day(10)));
    const CS = await person(A, "central_cs");
    const row = async (p: P) => (await as(p, (db) => controlRequests(db, A.b1))).requests.find((x) => x.id === requestId)!;
    expect((await row(CS)).next_on).toBeNull();
    const book = (state: string, at: string) => h.admin.query(
      `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
       values ($1, $2, $3, $4, $5, $6::timestamptz, $6::timestamptz + interval '30 minutes', $7, 'phone', $8, 'fo_cashier') returning id`, [A.tenantId, A.b1, s.pid, facial, DOC.staffId, at, state, FO.staffId]);
    await h.admin.query(`update appointments set state = 'arrived', state_changed_at = now(), state_changed_by = $2 where id = $1`,
      [(await book("booked", new Date(Date.now() + 3_600_000).toISOString())).rows[0].id, FO.staffId]); // she came an hour early: today's own appointment is not her next one
    expect((await row(CS)).next_id).toBeNull();
    const next = (await book("booked", `${day(12)}T00:15:00+07:00`)).rows[0].id; // 17:15 UTC the day before: the branch's own day counts
    expect(await row(FO)).toMatchObject({ next_on: day(12), next_id: next });
    const close = await Promise.all([CS, FO].map((p) => why(as(p, (db) => closeControl(db, key(), requestId, "booked")))));
    expect(close.sort()).toEqual(["ERR_VERSION_CONFLICT:control_closed", "ok"]);
    const again = await as(NUR, (db) => askControl(db, key(), s.e, day(20)));
    await as(NUR, (db) => closeControl(db, key(), again.requestId, "dropped"));
    expect((await as(NUR, (db) => visitRecord(db, s.v))).items[0].control).toMatchObject({ outcome: "dropped", by_room: true });
  });

  it("the patient's copy and the clinic's export hold every signed note, never an unsigned one; a later signature makes the copy old", async () => {
    const s = await treated(NUR);
    await as(NUR, (db) => keepNote(db, key(), s.e, "Draf rahasia"));
    const copy = async () => as(DOC, async (db) => {
      const r = await requestRecordCopy(db, key(), s.pid, "Permintaan pasien");
      return { id: r.requestId, pdf: r.pdf.toString("latin1"), data: JSON.stringify((await db.query(`select record_copy_data($1) as r`, [r.requestId])).rows[0].r) };
    });
    const first = await copy();
    expect(first.data).toContain("Facial Dasar");
    expect(first.data + first.pdf).not.toContain("Draf rahasia");
    const seen = (await as(NUR, (db) => visitRecord(db, s.v))).items[0].notes[0].written_at;
    await as(NUR, (db) => signNote(db, key(), s.e, NOTE, STEP, undefined, seen));
    const old = async (id: string) => (await h.admin.query(`select record_copy_outdated(q) as r from record_copy_requests q where id = $1`, [id])).rows[0].r;
    expect(await old(first.id)).toBe(true);
    await as(NUR, (db) => signNote(db, key(), s.e, "Pipi kiri saja", STEP, { kind: "correction", version: 1, reason: "=Salah sisi" }));
    const now = await copy();
    expect(await old(now.id)).toBe(false);
    for (const t of ["Catatan tindakan - Facial Dasar, versi 1", "Koreksi catatan tindakan - Facial Dasar, versi 2", "Pipi kiri saja", "Alasan: =Salah sisi", ", Perawat, pada "]) expect(now.pdf, t).toContain(t);

    const other = await treated(NUR); // finished, note not signed
    await as(NUR, (db) => keepNote(db, key(), other.e, "Draf rahasia"));
    const { id } = await as(OWN, (db) => requestTenantExport(db, key(), STEP));
    const db = await app.connect();
    try {
      const c = (await db.query(`select export_claim(300) as r`)).rows[0].r as { id: string; generation: number };
      expect(c.id).toBe(id);
      await db.query("begin");
      await db.query(`select set_config('app.tenant_id', $1, true), set_config('app.allowed_branch_ids', '*', true)`, [A.tenantId]);
      const snap = (await db.query(`select export_snapshot_read($1, $2) as s`, [id, c.generation])).rows[0].s as TenantSnapshot & { treatments: { execution_id: string; note: string | null; note_version: number | null }[] };
      await db.query("commit");
      expect(snap.treatments.filter((t) => t.execution_id === s.e).map((t) => [t.note_version, t.note])).toEqual([[1, NOTE], [2, "Pipi kiri saja"]]);
      expect(snap.treatments.filter((t) => t.execution_id === other.e)).toMatchObject([{ note: null, note_version: null }]);
      expect(JSON.stringify(snap.treatments)).not.toContain("Draf rahasia");
      const file = (x: TenantSnapshot) => Buffer.from(buildTenantExportFiles({ ...x, patients: [] }).find((f) => f.path === "csv/tindakan.csv")!.bytes).toString("utf8");
      const rows = file(snap).split("\r\n").filter((l) => l.startsWith(s.e));
      expect(rows).toHaveLength(2);
      expect(rows[1]).toMatch(/,2,correction,Pipi kiri saja,'=Salah sisi,/); // no formula runs in a spreadsheet
      expect(file({ ...snap, treatments: undefined })).toMatch(/^\uFEFFexecution_id,/); // a snapshot from before 0242: the heading only
    } finally {
      db.release();
    }
  });
});

// 0280 (c-care-3): Buat Janji with the ticked requests books and closes them in one command; a cancelled or missed appointment puts them back.
describe("the control appointment closes its request", () => {
  const D = (n: number) => day(n);
  const at = (d: string, hhmm: string) => new Date(`${d}T${hhmm}:00+07:00`);
  let used = 0;
  const slot = (n = 9) => { const i = used++; return at(D(n + Math.floor(i / 12)), `${String(8 + (i % 12)).padStart(2, "0")}:00`); }; // each booking its own hour
  let CS: P;
  beforeAll(async () => {
    CS = await person(A, "central_cs");
    await as(OWN, (db) => setHours(db, A.b1, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "07:00", closes: "23:00" }))));
    const item = (await h.admin.query(`select item_id from catalog_versions where id = $1`, [facial])).rows[0].item_id as string;
    await as(OWN, (db) => setServices(db, A.b1, [item]));
    const monday = (d: string) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x; };
    for (const n of [9, 16, 23]) { // 23: slot(16) runs on to day 17, which is the week after when day 16 is a Sunday
      const m = monday(D(n));
      const days = [0, 1, 2, 3, 4, 5, 6].map((i) => { const x = new Date(m); x.setUTCDate(x.getUTCDate() + i); return x.toISOString().slice(0, 10); });
      await as(OWN, (db) => setWeek(db, A.b1, days[0], [DOC2.staffId], days.map((date) => ({ staffId: DOC2.staffId, date, starts: "07:00", ends: "23:00", kind: "work" as const }))));
    }
  }, 60_000);
  const make = (who: P, patientId: string, controls: string[] | undefined, startsAt: Date, k = key()) =>
    as(who, (db) => book(db, k, { branchId: A.b1, patientId, versionId: facial, startsAt, staffId: DOC2.staffId, channel: "phone", controls }));
  const ask = async (e: string, n = 9) => (await as(NUR, (db) => askControl(db, key(), e, D(n)))).requestId;
  const rows = async (e: string) => (await h.admin.query(`select id, outcome, appointment_id, reopens, again, wanted_on::text, asked_by from control_visit_requests where execution_id = $1 order by asked_at, id`, [e])).rows;
  const listed = async (e: string) => { const ids = (await rows(e)).map((r) => r.id); return (await as(FO, (db) => controlRequests(db, A.b1))).requests.filter((r) => ids.includes(r.id)); };
  const booked = async (pid: string) => (await h.admin.query(`select count(*)::int n from appointments where patient_id = $1`, [pid])).rows[0].n as number;

  it("books and closes the ticked requests in one command; a second click books and closes nothing more", async () => {
    const s = await ready([facial, facial]);
    const es: string[] = [];
    for (const i of s.items) {
      const { executionId } = await start(NUR, s.v, { planItemId: i });
      await as(NUR, (db) => finishTreatment(db, key(), executionId, { outcome: "completed" }));
      es.push(executionId);
    }
    const [r1, r2] = [await ask(es[0]), await ask(es[1])];
    const [k, when] = [key(), slot()];
    const b = await make(FO, s.pid, [r2, r1, r1], when, k);
    expect(await make(FO, s.pid, [r2, r1, r1], when, k)).toMatchObject({ appointmentId: b.appointmentId, replayed: true });
    expect(await booked(s.pid)).toBe(1);
    for (const e of es) {
      expect(await rows(e)).toMatchObject([{ outcome: "booked", appointment_id: b.appointmentId, reopens: null, again: null }]);
      expect(await listed(e)).toEqual([]);
    }
    expect((await as(NUR, (db) => visitRecord(db, s.v))).items.map((i) => i.control)).toMatchObject([{ outcome: "booked", by_room: false }, { outcome: "booked", by_room: false }]);
    const audit = (await h.admin.query(`select count(*)::int n from audit_events where object_kind = 'control_visit_request' and object_id = any($1::uuid[]) and reason_code = 'control_visit_booked'`, [[r1, r2]])).rows[0].n;
    expect(audit).toBe(2);
    expect(await why(make(FO, s.pid, [r1], slot(), k))).toMatch(/^ERR_IDEMPOTENCY_CONFLICT/);
  });

  it("without a tick the request stays, with the date of the appointment beside it", async () => {
    const s = await treated(NUR);
    await ask(s.e);
    await make(CS, s.pid, undefined, slot());
    expect(await listed(s.e)).toMatchObject([{ next_on: D(9), again: null }]);
  });

  it("another patient's, another branch's, another clinic's or a settled request, and a role that keeps no list: nothing is booked", async () => {
    const s = await treated(NUR); const o = await treated(NUR);
    const mine = await ask(s.e); const other = await ask(o.e);
    const none = "ERR_NOT_FOUND:request not found";
    expect(await why(make(FO, s.pid, [mine, other], slot()))).toBe(none);
    expect(await why(make(FO, s.pid, [key()], slot()))).toBe(none);
    expect(await why(make(MGR, s.pid, [mine], slot()))).toMatch(/^ERR_FORBIDDEN/);
    expect(await code(make(FO, s.pid, Array.from({ length: 21 }, () => key()), slot()))).toBe("ERR_INVALID_INPUT");
    // the command itself, for an appointment that is not the caller's to use
    const ap = (await make(FO, s.pid, undefined, slot())).appointmentId;
    const direct = (p: P, ids: string[], a = ap) => why(as(p, (db) => call0(db, ids, a)));
    const FO2 = await person(A, "fo_cashier", A.b2); const BFO = await person(B, "fo_cashier", B.b1);
    for (const p of [FO2, BFO]) expect(await direct(p, [mine])).toMatch(/^ERR_NOT_FOUND/);
    for (const p of [NUR, DOC, OWN]) expect(await direct(p, [mine])).toMatch(/^ERR_FORBIDDEN/);
    await as(FO, (db) => cancelAppointment(db, key(), ap, "Pasien berhalangan"));
    expect(await direct(FO, [mine])).toBe("ERR_VERSION_CONFLICT:not_scheduled");
    expect(await rows(s.e)).toMatchObject([{ id: mine, outcome: null }]);
    await as(FO, (db) => closeControl(db, key(), mine, "dropped"));
    const before = await booked(s.pid);
    expect(await why(make(FO, s.pid, [mine], slot()))).toBe("ERR_VERSION_CONFLICT:control_closed");
    expect(await booked(s.pid)).toBe(before);
    expect(await rows(o.e)).toMatchObject([{ id: other, outcome: null }]);
  });

  it("two desks at once: one appointment closes the request, the other desk is told and books nothing", async () => {
    const s = await treated(NUR);
    const r = await ask(s.e);
    const x = await Promise.all([make(FO, s.pid, [r], slot()), make(CS, s.pid, [r], slot())].map(why));
    expect(x.sort()).toEqual(["ERR_VERSION_CONFLICT:control_closed", "ok"]);
    expect(await booked(s.pid)).toBe(1);
  });

  it("cancelled: the request stands in the list again as a new row; moved: only when the new appointment ends", async () => {
    const s = await treated(NUR);
    const r = await ask(s.e);
    const first = await make(FO, s.pid, [r], slot());
    // 0292: the room reads the time of the appointment that stands, also after it was moved
    const when = async () => new Date((await as(NUR, (db) => visitRecord(db, s.v))).items[0].control!.starts_at!).getTime();
    const startOf = async (id: string) => ((await h.admin.query(`select starts_at from appointments where id = $1`, [id])).rows[0].starts_at as Date).getTime();
    expect(await when()).toBe(await startOf(first.appointmentId));
    const moved = await as(FO, (db) => reschedule(db, key(), first.appointmentId, slot(16), DOC2.staffId));
    expect(await when()).toBe(await startOf(moved.appointmentId));
    expect(await listed(s.e)).toEqual([]);
    const k = key();
    await as(FO, (db) => cancelAppointment(db, k, moved.appointmentId, "Pasien berhalangan"));
    await as(FO, (db) => cancelAppointment(db, k, moved.appointmentId, "Pasien berhalangan"));
    const [old, now, ...more] = await rows(s.e);
    expect(more).toEqual([]);
    expect(old).toMatchObject({ id: r, outcome: "booked", appointment_id: first.appointmentId });
    expect(now).toMatchObject({ outcome: null, appointment_id: null, reopens: r, again: "cancelled", wanted_on: D(9), asked_by: NUR.staffId });
    expect(await listed(s.e)).toMatchObject([{ id: now.id, again: "cancelled", next_on: null }]);
    expect((await h.admin.query(`select recipient_role r, branch_id b from notifications where type = 'control_asked' and subject_id = $1`, [now.id])).rows).toEqual([{ r: "fo_cashier", b: A.b1 }]);
    expect((await as(NUR, (db) => visitRecord(db, s.v))).items[0].control).toMatchObject({ id: now.id, outcome: null, starts_at: null });
    // booked again, then the patient does not come
    const second = await make(FO, s.pid, [now.id], slot());
    await h.admin.query(`update resource_reservations set active = false where appointment_id = $1`, [second.appointmentId]);
    await h.admin.query(`update appointments set state = 'no_show', state_changed_at = now(), state_changed_by = $2 where id = $1`, [second.appointmentId, FO.staffId]);
    expect(await listed(s.e)).toMatchObject([{ again: "no_show" }]);
  });

  it("two requests of a patient record that was merged since: one appointment settles both, a real no-show brings both back once", async () => {
    const s = await ready([facial, facial]);
    const es: string[] = [];
    for (const i of s.items) {
      const { executionId } = await start(NUR, s.v, { planItemId: i });
      await as(NUR, (db) => finishTreatment(db, key(), executionId, { outcome: "completed" }));
      es.push(executionId);
    }
    const ids = [await ask(es[0]), await ask(es[1])];
    const kept = await patient(A, A.b1);
    const RO = await person(A, "records_officer");
    await as(RO, (db) => mergePatients(db, key(), kept, s.pid, "Orang yang sama, terdaftar dua kali"));
    expect((await as(FO, (db) => controlRequests(db, A.b1))).requests.filter((r) => ids.includes(r.id)).map((r) => r.patient_id)).toEqual([kept, kept]);
    const b = await make(FO, kept, ids, slot());
    // the hour has passed, on another day than her visit (a patient who is here that day is no no-show, 0368)
    await h.admin.query(`alter table appointments disable trigger appointments_guard`);
    await h.admin.query(`update appointments set starts_at = now() - interval '51 hours', ends_at = now() - interval '50 hours' where id = $1`, [b.appointmentId]);
    await h.admin.query(`alter table appointments enable always trigger appointments_guard`);
    const k = key();
    for (let i = 0; i < 2; i++) await as(FO, (db) => markNoShow(db, k, b.appointmentId));
    for (const e of es) expect(await rows(e)).toMatchObject([{ outcome: "booked" }, { outcome: null, again: "no_show" }]);
  });

  it("the room withdraws while the desk books: one of them wins, and never an appointment beside a withdrawn request", async () => {
    const s = await treated(NUR);
    const r = await ask(s.e);
    const x = await Promise.all([make(FO, s.pid, [r], slot()), as(NUR, (db) => closeControl(db, key(), r, "dropped"))].map(why));
    expect([...x].sort()).toEqual(["ERR_VERSION_CONFLICT:control_closed", "ok"]);
    expect(await booked(s.pid)).toBe(x[0] === "ok" ? 1 : 0);
  });

  it("a request the room settled or asked again since does not come back, nor one that was closed by hand", async () => {
    const s = await treated(NUR);
    const b = await make(FO, s.pid, [await ask(s.e)], slot());
    await ask(s.e, 20); // the room wants another day
    await as(FO, (db) => cancelAppointment(db, key(), b.appointmentId, "Pasien berhalangan"));
    expect((await listed(s.e)).map((x) => [x.wanted_on, x.again])).toEqual([[D(20), null]]);
    const o = await treated(NUR);
    const r = await ask(o.e);
    const c = await make(FO, o.pid, undefined, slot());
    await as(FO, (db) => closeControl(db, key(), r, "booked"));
    await as(FO, (db) => cancelAppointment(db, key(), c.appointmentId, "Pasien berhalangan"));
    expect(await listed(o.e)).toEqual([]);
  });
});

// 0280 (c-care-3): the clinic's export.
describe("the clinic's export holds what a treatment used, why a patient came and what nobody was asked", () => {
  it("one row per material and batch, the estimate without a batch; the purpose of a visit; an incomplete patient as such; nothing of another clinic", async () => {
    const cat = (await as(OWN, (db) => publish(db, { kind: "material", code: "RG-KAP" }, { name: "=Kapas Ruang", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
    const cotton = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "lembar", storage: "ruang", highValue: false, active: true }))).itemId;
    await as(PH, (db) => setItemClass(db, key(), cotton, "bulk"));
    await as(PH, (db) => receiveStock(db, key(), null, { itemId: cotton, batchNo: "KP-1", expiry: day(200), quantity: "500", reason: "stok_awal" }));
    const s = await ready([facial]);
    const lines = [{ itemId: gel, quantity: "10" }, { itemId: cotton, quantity: "5" }];
    const { requestId } = await as(NUR, (db) => requestMaterials(db, key(), { visitId: s.v, roomDepotId: ROOMDEP, planItemId: s.items[0], lines }));
    await as(PH, (db) => issueMaterials(db, key(), requestId, { fromDepotId: G1 }));
    const { executionId: e } = await start(NUR, s.v, { planItemId: s.items[0], materialRequestId: requestId });
    await as(NUR, (db) => finishTreatment(db, key(), e, { outcome: "completed", materials: { [requestId]: [{ itemId: gel, quantity: "2.5" }, { itemId: cotton, quantity: "3" }] } }));
    // the record on screen and the signed version hold the estimate too, without a batch (0281)
    const used = [{ name: "Gel Ruang", unit: "ml", amount: 2.5, batch_no: "GR-1", expiry: day(200) }, { name: "=Kapas Ruang", unit: "lembar", amount: 3, batch_no: null, expiry: null, estimated: true }];
    expect((await as(DOC, (db) => visitRecord(db, s.v))).items[0].materials).toEqual(used);
    expect((await as(FH, (db) => patientTreatments(db, s.pid)))[0].materials).toEqual(used);
    await as(NUR, (db) => signNote(db, key(), e, NOTE, STEP));
    expect((await h.admin.query(`select content->'materials' as m from treatment_notes where execution_id = $1`, [e])).rows).toEqual([{ m: used }]);
    const open = await ready([facial]); // started, not finished: not in the file
    const running = (await start(NUR, open.v, { planItemId: open.items[0] })).executionId;
    const bp = await patient(B, B.b1);
    const bv = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, purpose) values ($1, $2, $3, 'walk_in', $4, 'produk') returning id`, [B.tenantId, B.b1, bp, BDOC.staffId])).rows[0].id as string;
    const caller = (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       select tenant_id, 'RM-999999', 'Penelepon Sintetis', birth_date, sex, 'newborn_via_guardian', 'Fixture sintetis', 'belum_diisi', 'Belum diisi', 'belum_diisi', 'belum_diisi', registered_branch_id, created_by, created_as
         from patients where id = $1 returning id`, [s.pid])).rows[0].id as string;
    const cv = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, purpose) values ($1, $2, $3, 'walk_in', $4, 'kontrol') returning id`, [A.tenantId, A.b1, caller, FO.staffId])).rows[0].id as string;

    await h.admin.query(`alter table tenant_exports disable trigger user`); // the export of an earlier test is still running
    await h.admin.query(`delete from tenant_exports where tenant_id = $1`, [A.tenantId]);
    await h.admin.query(`alter table tenant_exports enable trigger user`);
    const { id } = await as(OWN, (db) => requestTenantExport(db, key(), STEP));
    const db = await app.connect();
    let snap: TenantSnapshot;
    try {
      const c = (await db.query(`select export_claim(300) as r`)).rows[0].r as { id: string; generation: number };
      expect(c.id).toBe(id);
      await db.query("begin");
      await db.query(`select set_config('app.tenant_id', $1, true), set_config('app.allowed_branch_ids', '*', true)`, [A.tenantId]);
      snap = (await db.query(`select export_snapshot_read($1, $2) as s`, [id, c.generation])).rows[0].s as TenantSnapshot;
      await db.query("commit");
    } finally {
      db.release();
    }
    const mine = snap.treatment_materials!.filter((m) => m.execution_id === e);
    expect(mine).toHaveLength(2);
    expect(mine).toEqual(expect.arrayContaining([
      { execution_id: e, branch_id: A.b1, patient_id: s.pid, visit_id: s.v, material: "Gel Ruang", unit: "ml", amount: 2.5, batch_no: "GR-1", expiry: day(200), estimated: false },
      { execution_id: e, branch_id: A.b1, patient_id: s.pid, visit_id: s.v, material: "=Kapas Ruang", unit: "lembar", amount: 3, batch_no: null, expiry: null, estimated: true }]));
    expect(snap.treatment_materials!.some((m) => m.execution_id === running)).toBe(false);
    expect(snap.visits.find((v) => v.id === cv)?.purpose).toBe("kontrol");
    expect(snap.visits.find((v) => v.id === s.v)?.purpose).toBeNull();
    expect(JSON.stringify(snap)).not.toContain(bv);
    const files = buildTenantExportFiles({ ...snap, tenant_keys: [], patients: snap.patients.filter((p) => p.id === caller), record_versions: [], media: [] });
    const text = (n: string) => Buffer.from(files.find((f) => f.path === `csv/${n}.csv`)!.bytes).toString("utf8").split("\r\n");
    expect(text("bahan_tindakan").filter((l) => l.startsWith(e)).map((l) => l.split(",").slice(4).join(",")).sort()).toEqual(["'=Kapas Ruang,lembar,3,,,true", `Gel Ruang,ml,2.5,GR-1,${day(200)},false`]);
    expect(text("kunjungan").find((l) => l.startsWith(cv))).toMatch(/,kontrol$/);
    expect(text("pasien")[0]).toMatch(/,religion,occupation,education,marital_status$/);
    expect(text("pasien")[1]).toMatch(/,belum_diisi,Belum diisi,belum_diisi,belum_diisi$/);
    // a snapshot from before 0280: the heading only
    const old = buildTenantExportFiles({ ...snap, treatment_materials: undefined, tenant_keys: [], patients: [], record_versions: [], media: [] });
    expect(Buffer.from(old.find((f) => f.path === "csv/bahan_tindakan.csv")!.bytes).toString("utf8")).toMatch(/^\uFEFFexecution_id,[^\n]*\r\n$/);
  });
});
