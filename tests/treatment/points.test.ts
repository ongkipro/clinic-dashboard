// Titik dan dosis yang dikerjakan: the signed plan in the room, the versions of what was really done, what the signature covers, the comparison with the
// material counted, and the earlier session on the next examination. Roles, branches, another clinic, double clicks. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { publish } from "../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, examSheet, type MarkInput, openExam, setMark } from "../../src/modules/clinical/exam/exam";
import { signRecord, type StepUp } from "../../src/modules/clinical/records/records";
import { createDepot } from "../../src/modules/inventory/depots/depots";
import { issueMaterials, requestMaterials } from "../../src/modules/inventory/materials/materials";
import { receiveStock, saveItem } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import {
  finishTreatment, startTreatment, type StartInput,
} from "../../src/modules/treatment/treatment";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { billAndPay } from "../support/bill";
import { wibDay } from "../support/dates";
import { stepUpForTests } from "../support/step-up";
import { patientTreatments, signNote, visitRecord } from "../../src/modules/treatment/record";
import { materialGaps, pointTotals } from "../../src/modules/treatment/point-sums";
import { marksFromSession, pointSessions, type PointInput, savePoints, treatmentPoints } from "../../src/modules/treatment/points";
import { png } from "../support/png";
import { buildTenantExportFiles, requestTenantExport, type TenantSnapshot } from "../../src/modules/export/tenant.export";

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
async function ready(versions: string[], opts: { sign?: boolean; consent?: boolean; bill?: boolean; marks?: MarkInput[]; pid?: string } = {}) {
  const pid = opts.pid ?? await patient(A, A.b1);
  const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [A.tenantId, A.b1, pid, FO.staffId])).rows[0].id as string;
  const { examId } = await as(DOC, (db) => openExam(db, key(), v));
  const { planId } = await as(DOC, (db) => createPlan(db, key(), examId, "Program Ruang", "Kondisi uji"));
  const items: string[] = [];
  for (const ver of versions) items.push((await as(DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: ver, qty: 1 }))).itemId);
  for (const m of opts.marks ?? []) await as(DOC, (db) => setMark(db, key(), examId, m));
  if (opts.sign !== false) await as(DOC, (db) => signRecord(db, key(), examId, STEP));
  if (opts.consent !== false && opts.sign !== false) {
    const t = await as(DOC, (db) => consentText(db, v, planId));
    await as(DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
  }
  if (opts.bill !== false) await billAndPay(h.admin, (fn) => as(FO, fn), v, items);
  return { v, examId, planId, items, pid };
}
const start = (who: P, v: string, s: Partial<StartInput> & { planItemId: string }, k = key()) =>
  as(who, (db) => startTreatment(db, k, v, { performerId: who.staffId, identityConfirmed: true, supervisorId: DOC.staffId, ...s }));

let A: T; let B: T;
let OWN: P; let FH: P; let DOC: P; let DOC2: P; let NUR: P; let TH: P; let FO: P; let PH: P; let DOCB2: P; let BDOC: P;
let facial: string; let gel: string; let gelItem: string; let gelVersion: string; let serum: string;
let ROOM: string; let ROOMDEP: string; let G1: string;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head", A.b1);
  DOC = await person(A, "doctor", A.b1); DOC2 = await person(A, "doctor", A.b1); NUR = await person(A, "nurse", A.b1); TH = await person(A, "therapist", A.b1);
  FO = await person(A, "fo_cashier", A.b1); PH = await person(A, "pharmacist", A.b1); DOCB2 = await person(A, "doctor", A.b2);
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
  serum = await svc("RG-INJ", "Injeksi Serum", "injection", [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "supervised" }]);
  const gelCat = (await as(OWN, (db) => publish(db, { kind: "material", code: "RG-GEL" }, { name: "Gel Ruang", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
  gelItem = gelCat;
  gelVersion = (await h.admin.query(`select id from catalog_versions where item_id = $1 and state = 'active'`, [gelCat])).rows[0].id;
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

const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
const NOTE = "Pipi kanan dan kiri, dua lapis, kemerahan ringan.";
const guardOff = async (table: string, fn: () => Promise<unknown>) => {
  await h.admin.query(`alter table ${table} disable trigger ${table}_guard`);
  try { await fn(); } finally { await h.admin.query(`alter table ${table} enable always trigger ${table}_guard`); }
};

const mark = (x: Partial<MarkInput> = {}): MarkInput => ({ template: "face_front", layer: "tindakan", x: 400, y: 200, label: "Dahi kiri", dose_micro: 2_000_000, dose_unit: "ml", ...x });
const pt = (x: Partial<PointInput> = {}): PointInput => ({ template: "face_front", x: 400, y: 200, label: "Dahi kiri", dose_micro: 2_000_000, dose_unit: "ml", item_id: gelItem, ...x });
// this fixture issues no material, so the note says why (CF-3: an injection is not signed without its product or a listed reason)
const NOTE_KEY = (e: string, points?: number, who = NUR) => as(who, (db) => signNote(db, key(), e, NOTE, STEP, undefined, undefined, points, { no_product: "not_used" }));
const of = async (who: P, v: string) => (await as(who, (db) => treatmentPoints(db, v))).items;

describe("the signed plan in the room", () => {
  it("shows the action points of the signed examination with product and dose, not the complaint, and nothing of an unsigned one", async () => {
    const marks = [mark({ catalog_version_id: gelVersion }), mark({ x: 600, label: "Dahi kanan" }), mark({ layer: "keluhan", label: "Kerutan", dose_micro: undefined, dose_unit: undefined })];
    const s = await ready([serum], { marks });
    const [item] = await of(NUR, s.v);
    expect(item).toMatchObject({ plan_item_id: s.items[0], execution_id: null, injected: true, may: null, done: null, used: null });
    expect(item.plan!.points).toEqual([{ template: "face_front", x: 400, y: 200, label: "Dahi kiri", dose_micro: 2_000_000, dose_unit: "ml", item_id: gelItem, name: "Gel Ruang" },
      { template: "face_front", x: 600, y: 200, label: "Dahi kanan", dose_micro: 2_000_000, dose_unit: "ml" }]);
    const draft = await ready([serum], { marks, sign: false, bill: false });
    expect((await of(NUR, draft.v)).every((x) => x.plan === null)).toBe(true);
  });
  it("a point without a service stands at the injected treatment only; a point of a service stands at that service", async () => {
    const s = await ready([serum, facial], { marks: [mark(), mark({ x: 100, label: "Pipi", catalog_version_id: facial })] });
    const items = await of(DOC, s.v);
    const labels = (i: string) => items.find((x) => x.plan_item_id === i)!.plan?.points.map((p) => p.label);
    expect(labels(s.items[0])).toEqual(["Dahi kiri"]);
    expect(labels(s.items[1])).toEqual(["Pipi"]);
  });
});

describe("the points really done", () => {
  it("are kept as versions, a double click is one version, an old screen and the same list are refused, and rows never change", async () => {
    const s = await ready([serum], { marks: [mark({ catalog_version_id: gelVersion })] });
    const { executionId: e } = await start(NUR, s.v, { planItemId: s.items[0], assistantId: TH.staffId });
    expect(await why(as(NUR, (db) => savePoints(db, key(), e, [], 0)))).toBe("ERR_INVALID_INPUT:points");
    const k = key();
    expect(await as(NUR, (db) => savePoints(db, k, e, [pt()], 0))).toMatchObject({ version: 1, replayed: false });
    expect(await as(NUR, (db) => savePoints(db, k, e, [pt()], 0))).toMatchObject({ version: 1, replayed: true });
    expect(await why(as(NUR, (db) => savePoints(db, key(), e, [pt({ x: 1 })], 0)))).toBe("ERR_VERSION_CONFLICT:points_changed");
    expect(await why(as(NUR, (db) => savePoints(db, key(), e, [pt()], 1)))).toBe("ERR_INVALID_INPUT:points_same");
    const race = await Promise.all([1, 2].map((x) => why(as(NUR, (db) => savePoints(db, key(), e, [pt({ x })], 1)))));
    expect(race.sort()).toEqual(["ERR_VERSION_CONFLICT:points_changed", "ok"]);
    await as(TH, (db) => savePoints(db, key(), e, [pt(), pt({ x: 600, item_id: undefined })], 2)); // the assistant
    expect((await of(NUR, s.v))[0]).toMatchObject({ may: "write", done: { version: 3, points: [{ name: "Gel Ruang" }, { x: 600 }] } });
    await expect(h.admin.query(`update treatment_points set points = '[]' where execution_id = $1`, [e])).rejects.toThrow();
    await expect(h.admin.query(`delete from treatment_points where execution_id = $1`, [e])).rejects.toThrow();
  });
  it("refuses a wrong point, a product that is not of this treatment, and whoever did not do the treatment", async () => {
    const s = await ready([serum]);
    const { executionId: e } = await start(NUR, s.v, { planItemId: s.items[0] });
    const save = (who: P, p: PointInput) => why(as(who, (db) => savePoints(db, key(), e, [p], 0)));
    for (const bad of [{ x: 1001 }, { y: -1 }, { dose_micro: 0 }, { dose_micro: 1.5 }, { dose_unit: "vial" }, { label: " " }, { template: "back" }]) expect(await save(NUR, pt({ item_id: undefined, ...bad }))).toBe("ERR_INVALID_INPUT:point");
    expect(await save(NUR, pt())).toBe("ERR_INVALID_INPUT:product"); // neither planned nor asked for
    expect(await save(DOC2, pt({ item_id: undefined }))).toBe("ERR_FORBIDDEN:not_your_treatment");
    expect((await save(FO, pt({ item_id: undefined }))).split(":")[0]).toBe("ERR_FORBIDDEN");
    for (const who of [DOCB2, BDOC]) {
      expect((await save(who, pt({ item_id: undefined }))).split(":")[0]).toBe("ERR_NOT_FOUND");
      expect(await code(as(who, (db) => treatmentPoints(db, s.v)))).toBe("ERR_NOT_FOUND");
      expect(await code(as(who, (db) => pointSessions(db, s.v)))).toBe("ERR_NOT_FOUND");
    }
  });
  it("the signature covers the version on screen; later only the performer corrects, signed and with a reason, until the note itself is closed", async () => {
    const s = await ready([serum], { marks: [mark({ catalog_version_id: gelVersion })] });
    const { executionId: e } = await start(NUR, s.v, { planItemId: s.items[0], assistantId: TH.staffId });
    await as(NUR, (db) => savePoints(db, key(), e, [pt()], 0));
    expect(await why(as(NUR, (db) => savePoints(db, key(), e, [pt({ x: 9 })], 1, { reason: "Belum ditandatangani", stepUp: STEP })))).toBe("ERR_VERSION_CONFLICT:not_signed");
    await as(NUR, (db) => finishTreatment(db, key(), e, { outcome: "completed" }));
    expect(await why(NOTE_KEY(e))).toBe("ERR_VERSION_CONFLICT:points_changed"); // the screen showed none
    await NOTE_KEY(e, 1);
    const [signed] = (await h.admin.query(`select content from treatment_notes where execution_id = $1`, [e])).rows;
    expect(signed.content.points).toMatchObject({ version: 1, points: [{ label: "Dahi kiri", dose_micro: 2_000_000, name: "Gel Ruang" }] });
    expect(await why(as(NUR, (db) => savePoints(db, key(), e, [pt({ x: 9 })], 1)))).toBe("ERR_VERSION_CONFLICT:points_signed");
    const correct = { reason: "Dosis salah tulis", stepUp: STEP };
    expect(await why(as(TH, (db) => savePoints(db, key(), e, [pt({ x: 9 })], 1, correct)))).toBe("ERR_FORBIDDEN:performer_only");
    expect((await of(NUR, s.v))[0].may).toBe("correct");
    await as(NUR, (db) => savePoints(db, key(), e, [pt({ dose_micro: 3_000_000 })], 1, correct));
    const row = (await h.admin.query(`select reason, content_hash, signed_at is not null as signed from treatment_points where execution_id = $1 and version = 2`, [e])).rows[0];
    expect(row).toEqual({ reason: "Dosis salah tulis", content_hash: expect.stringMatching(/^[0-9a-f]{64}$/), signed: true });
    expect((await as(DOC, (db) => patientTreatments(db, s.pid)))[0].points).toMatchObject({ version: 2, reason: "Dosis salah tulis", points: [{ dose_micro: 3_000_000 }] });
    await guardOff("treatment_notes", () => h.admin.query(`update treatment_notes set signed_at = now() - interval '3 days' where execution_id = $1`, [e]));
    expect((await of(NUR, s.v))[0].may).toBe(null);
    expect(await why(as(NUR, (db) => savePoints(db, key(), e, [pt()], 2, correct)))).toBe("ERR_VERSION_CONFLICT:points_closed");
  });
  it("stand beside the material counted: a difference is found, and no stock moves", async () => {
    const s = await ready([serum]);
    const { requestId } = await as(NUR, (db) => requestMaterials(db, key(), { visitId: s.v, roomDepotId: ROOMDEP, planItemId: s.items[0], lines: [{ itemId: gel, quantity: "5" }] }));
    await as(PH, (db) => issueMaterials(db, key(), requestId, { fromDepotId: G1 }));
    const { executionId: e } = await start(NUR, s.v, { planItemId: s.items[0], materialRequestId: requestId });
    await as(NUR, (db) => finishTreatment(db, key(), e, { outcome: "completed", materials: { [requestId]: [{ itemId: gel, quantity: "4.5" }] } }));
    const moves = async () => (await h.admin.query(`select count(*)::int n from stock_movements where tenant_id = $1`, [A.tenantId])).rows[0].n;
    const before = await moves();
    await as(NUR, (db) => savePoints(db, key(), e, [pt(), pt({ x: 600 })], 0)); // asked for, so it may be named
    expect(await moves()).toBe(before);
    const [i] = await of(NUR, s.v);
    expect(i.used).toEqual([{ item_id: gelItem, unit: "ml", amount: 4.5 }]);
    expect(materialGaps(i.done!.points, i.used!)).toMatchObject([{ micro: 4_000_000, used: 4_500_000 }]);
    expect((await as(NUR, (db) => visitRecord(db, s.v))).items[0].points).toMatchObject({ version: 1 });
  });
});

describe("Sesi lalu", () => {
  it("the doctor of the next visit reads it and takes it into the open draft once; other patients, doctors and clinics cannot", async () => {
    const s = await ready([serum], { marks: [mark({ catalog_version_id: gelVersion })] });
    const { executionId: e } = await start(NUR, s.v, { planItemId: s.items[0] });
    await as(NUR, (db) => savePoints(db, key(), e, [pt({ dose_micro: 2_500_000 }), pt({ x: 600, item_id: undefined })], 0));
    await as(NUR, (db) => finishTreatment(db, key(), e, { outcome: "completed" }));
    await h.admin.query(`update visits set closed_at = clock_timestamp(), closed_by = checked_in_by where id = $1`, [s.v]);
    const next = await ready([facial], { pid: s.pid, sign: false, bill: false });
    const [past] = await as(DOC, (db) => pointSessions(db, next.v));
    expect(past).toMatchObject({ execution_id: e, name: "Injeksi Serum", outcome: "completed", points: [{ dose_micro: 2_500_000 }, { x: 600 }] });
    expect((await as(DOC, (db) => pointSessions(db, s.v)))).toEqual([]); // its own visit is not an earlier one
    const k = key();
    const double = await Promise.all([1, 2].map(() => as(DOC, (db) => marksFromSession(db, k, next.examId, e))));
    expect(double.map((x) => x.added)).toEqual([2, 2]);
    const marks = (await as(DOC, (db) => examSheet(db, next.v))).examination!.marks;
    expect(marks).toMatchObject([{ layer: "tindakan", dose_micro: 2_500_000, catalog_version_id: gelVersion }, { x: 600 }]);
    expect(await why(as(DOC, (db) => marksFromSession(db, key(), next.examId, e)))).toMatch(/points_present/);
    expect((await as(DOC, (db) => examSheet(db, next.v))).examination!.marks).toHaveLength(2);
    expect(await code(as(DOC2, (db) => marksFromSession(db, key(), next.examId, e)))).toBe("ERR_FORBIDDEN");
    expect(await code(as(BDOC, (db) => marksFromSession(db, key(), next.examId, e)))).toBe("ERR_NOT_FOUND");
    const other = await ready([facial], { sign: false, bill: false });
    expect(await code(as(DOC, (db) => marksFromSession(db, key(), other.examId, e)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(NUR, (db) => pointSessions(db, next.v)))).toBe("ERR_FORBIDDEN");
  });
});

describe("repairs of the outside review (0424)", () => {
  // a finished treatment with these points, and the same patient's open draft at the next visit
  const pair = async (points: PointInput[]) => {
    const s = await ready([serum], { marks: [mark({ catalog_version_id: gelVersion })] });
    const { executionId: e } = await start(NUR, s.v, { planItemId: s.items[0] });
    await as(NUR, (db) => savePoints(db, key(), e, points, 0));
    await as(NUR, (db) => finishTreatment(db, key(), e, { outcome: "completed" }));
    await h.admin.query(`update visits set closed_at = clock_timestamp(), closed_by = checked_in_by where id = $1`, [s.v]);
    return { e, s, next: await ready([facial], { pid: s.pid, sign: false, bill: false }) };
  };
  const marksOf = async (v: string) => (await as(DOC, (db) => examSheet(db, v))).examination!.marks;

  it("two points at one place both arrive with their dose; a second press still adds nothing", async () => {
    const { e, next } = await pair([pt({ label: "Lapis dalam", dose_micro: 1_000_000 }), pt({ label: "Lapis luar", dose_micro: 3_000_000 })]);
    expect((await as(DOC, (db) => marksFromSession(db, key(), next.examId, e))).added).toBe(2);
    expect((await marksOf(next.v)).map((m) => [m.label, m.dose_micro])).toEqual([["Lapis dalam", 1_000_000], ["Lapis luar", 3_000_000]]);
    expect(await why(as(DOC, (db) => marksFromSession(db, key(), next.examId, e)))).toMatch(/points_present/);
    expect(await marksOf(next.v)).toHaveLength(2);
  });

  it("a product that left the catalog: its point is neither lost beside another one nor doubled, and the read is audited", async () => {
    const { e, next } = await pair([pt()]);
    await as(DOC, (db) => setMark(db, key(), next.examId, mark({ label: "Titik dokter", dose_micro: 500_000 }))); // same place, no product
    const seen = async () => Number((await h.admin.query(`select count(*) as n from audit_events where tenant_id = $1 and action = 'clinical_read' and object_id = $2`, [A.tenantId, e])).rows[0].n);
    const before = await seen();
    await guardOff("catalog_versions", () => h.admin.query(`update catalog_versions set state = 'superseded' where id = $1`, [gelVersion]));
    try {
      expect((await as(DOC, (db) => marksFromSession(db, key(), next.examId, e))).added).toBe(1);
      expect((await marksOf(next.v)).map((m) => m.label)).toEqual(["Titik dokter", "Dahi kiri (Gel Ruang)"]);
      expect(await why(as(DOC, (db) => marksFromSession(db, key(), next.examId, e)))).toMatch(/points_present/);
      expect(await seen()).toBe(before + 1);
    } finally {
      await guardOff("catalog_versions", () => h.admin.query(`update catalog_versions set state = 'active' where id = $1`, [gelVersion]));
    }
  });

  it("points taken over while the product was in the catalog are not doubled after it left", async () => {
    const { e, next } = await pair([pt()]);
    await as(DOC, (db) => marksFromSession(db, key(), next.examId, e));
    await guardOff("catalog_versions", () => h.admin.query(`update catalog_versions set state = 'superseded' where id = $1`, [gelVersion]));
    try {
      expect(await why(as(DOC, (db) => marksFromSession(db, key(), next.examId, e)))).toMatch(/points_present/);
      expect(await marksOf(next.v)).toHaveLength(1);
    } finally {
      await guardOff("catalog_versions", () => h.admin.query(`update catalog_versions set state = 'active' where id = $1`, [gelVersion]));
    }
  });

  it("a session whose points were emptied meanwhile is not found, instead of already there", async () => {
    const { e, next } = await pair([pt()]);
    await as(NUR, (db) => savePoints(db, key(), e, [], 1));
    expect(await code(as(DOC, (db) => marksFromSession(db, key(), next.examId, e)))).toBe("ERR_NOT_FOUND");
  });

  it("the full export of the clinic holds every version of the points, one line per point", async () => {
    const s = await ready([serum], { marks: [mark({ catalog_version_id: gelVersion })] });
    const { executionId: e } = await start(NUR, s.v, { planItemId: s.items[0] });
    await as(NUR, (db) => savePoints(db, key(), e, [pt({ dose_micro: 2_500_000 }), pt({ x: 600, item_id: undefined })], 0));
    await as(NUR, (db) => finishTreatment(db, key(), e, { outcome: "completed" }));
    await NOTE_KEY(e, 1);
    await as(NUR, (db) => savePoints(db, key(), e, [pt({ dose_micro: 50_000 })], 1, { reason: "Dosis salah ketik", stepUp: STEP }));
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
    const file = (x: TenantSnapshot) => Buffer.from(buildTenantExportFiles({ ...x, tenant_keys: [], patients: [], record_versions: [], media: [] })
      .find((f) => f.path === "csv/titik_tindakan.csv")!.bytes).toString("utf8").split("\r\n");
    const rows = file(snap).filter((l) => l.startsWith(e)).map((l) => l.split(","));
    expect(rows.map((r) => [r[4], ...r.slice(11)])).toEqual([
      ["1", "1", "face_front", "400", "200", "Dahi kiri", "Gel Ruang", "2.5", "ml"], ["1", "2", "face_front", "600", "200", "Dahi kiri", "", "2", "ml"],
      ["2", "1", "face_front", "400", "200", "Dahi kiri", "Gel Ruang", "0.05", "ml"]]);
    expect(rows[0][8]).toBe(""); // unsigned version: no reason and no seal
    expect(rows[2][8]).toBe("Dosis salah ketik");
    expect(rows[2][10]).toBe((await h.admin.query(`select content_hash from treatment_points where execution_id = $1 and version = 2`, [e])).rows[0].content_hash);
    expect(file({ ...snap, treatment_points: undefined }).filter(Boolean)).toHaveLength(1); // a snapshot from before 0424: the heading only
  });
});

describe("sums", () => {
  it("adds per product and unit without floats, and leaves out units that cannot be compared", () => {
    const p = (dose_micro: number, dose_unit = "unit", item_id?: string) => ({ template: "body", x: 1, y: 1, label: "a", dose_micro, dose_unit, item_id });
    expect(pointTotals([p(100_000, "ml"), p(200_000, "ml"), p(4_000_000, "unit", "i")]).map((t) => [t.item_id, t.unit, t.micro, t.points])).toEqual([[undefined, "ml", 300_000, 2], ["i", "unit", 4_000_000, 1]]);
    expect(materialGaps([p(4_000_000, "unit", "i")], [{ item_id: "i", unit: "vial", amount: 1 }])).toEqual([]);
    expect(materialGaps([p(300_000, "ml", "i")], [{ item_id: "i", unit: "ml", amount: 0.3 }])).toEqual([]);
    expect(materialGaps([p(4_000_000, "unit", "i")], [{ item_id: "i", unit: "IU", amount: 6 }])).toMatchObject([{ used: 6_000_000 }]);
    // points without a product: compared with the one material of that unit, not when there are two or a named point has it
    const toxin = { item_id: "i", unit: "U", amount: 1 };
    expect(materialGaps([p(8_000_000, "unit")], [toxin, { item_id: "g", unit: "pcs", amount: 2 }])).toMatchObject([{ item_id: "i", micro: 8_000_000, used: 1_000_000 }]);
    expect(materialGaps([p(1_000_000, "unit")], [toxin])).toEqual([]);
    expect(materialGaps([p(8_000_000, "unit")], [toxin, { item_id: "j", unit: "IU", amount: 7 }])).toEqual([]);
    expect(materialGaps([p(1_000_000, "unit", "i"), p(8_000_000, "unit")], [toxin])).toEqual([]);
  });
});
