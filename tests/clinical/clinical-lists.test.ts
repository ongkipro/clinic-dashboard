// PLAN.md ranks 7, 8 and 10 on the real database (0198). package_sessions_left: the doctor and the BC read the sessions left and the expiry of a
// patient's packages, the same count Kasir calls "Sisa sesi", with no rupiah anywhere in the answer; every other role is refused; a patient of
// another branch or tenant is left out. pemeriksaan_unsigned: yesterday's draft (and a draft on a closed visit) is listed for its author and the
// facility head until it is signed. Plus Pasienku's loader on the real readers.
// treatment_waits: who can start a treatment now, by the room's own start rule. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { summaryIn } from "../../src/app/(app)/pasienku/load";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import { nextPatient } from "../../src/app/(app)/ruang/order";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, examQueue, examSheet, openExam } from "../../src/modules/clinical/exam/exam";
import { unsignedExams } from "../../src/modules/clinical/exam/unsigned";
import { cautionValues, openIntake, saveIntake, sendIntake } from "../../src/modules/clinical/intake/intake";
import { signRecord } from "../../src/modules/clinical/records/records";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { cancelPackage, patientPackages, reserveSession, setPackageContents } from "../../src/modules/packages/packages";
import { addBeneficiary, removeBeneficiary, setPackageSharing } from "../../src/modules/packages/sharing/sharing";
import { packageLine, sessionsLeft, sessionsLeftOrNull } from "../../src/modules/packages/sessions-left";
import { mergePatients } from "../../src/modules/patients/merge/merge";
import { getTreatment, roomList, treatmentWaits } from "../../src/modules/treatment/treatment";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { png } from "../support/png";
import { stepUpForTests } from "../support/step-up";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string; b3: string }; // b3 keeps WIT
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "marketing", "central_cs", "purchasing", "auditor"];
const key = () => crypto.randomUUID();
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? ""}:${e.message}`));

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Daftar Klinis Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string, tz = "Asia/Jakarta") => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, $3) returning id`, [tenantId, c, tz])).rows[0].id as string;
  return { tenantId, b1: await br("CL1"), b2: await br("CL2"), b3: await br("CL3", "Asia/Jayapura") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`cl${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Daftar ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const wide = TENANT_WIDE.includes(role);
  if (!wide) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: wide ? undefined : branch };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
async function patient(t: T, name = "Pasien Daftar", branch = t.b1): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, "");
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $5, '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`,
    [t.tenantId, branch, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), name])).rows[0].id as string;
}
async function visit(t: T, pid: string, o: { branch?: string; ago?: number; at?: string } = {}): Promise<string> {
  return (await h.admin.query(
    `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at)
     values ($1, $2, $3, 'walk_in', (select s.id from staff s where s.tenant_id = $1 limit 1),
             coalesce($5::timestamptz, now() - make_interval(days => $4))) returning id`,
    [t.tenantId, o.branch ?? t.b1, pid, o.ago ?? 0, o.at ?? null])).rows[0].id as string;
}
const close = (v: string) => h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v]);
const pkgOf = async (inv: string) => (await h.admin.query(`select id from packages where invoice_id = $1`, [inv])).rows[0].id as string;

let A: T; let B: T;
let OWN: P; let DOC: P; let DOC2: P; let DOCB2: P; let BC: P; let BC2: P; let FO: P; let FH: P; let MGR: P; let RO: P;
let BDOC: P; let BBC: P; let BFO: P;
let pkgItem: string; let bItem: string; let svcVersion: string; let svcItem: string;

async function catalog(own: P, fh: P) {
  const svc = await as(own, (db) => publish(db, { kind: "service", code: `CLF${++n}` }, {
    name: "Facial", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 200_000, category: "facial", treatment_min: 30, indications: "-", consent_template: "Templat.", delegation: "-", aftercare_text: "-",
    eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Baru"));
  if (svc.approvalId) await as(fh, (db) => decideApproval(db, svc.approvalId!, true));
  svcVersion ??= svc.versionId; svcItem ??= svc.itemId;
  const pk = await as(own, (db) => publish(db, { kind: "package", code: `CLP${++n}` }, { name: "Paket Glow 5x", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 1_000_000, installments_allowed: true, validity_days: 90 } as never, "Baru"));
  await as(own, (db) => setPackageContents(db, key(), pk.versionId, [{ serviceItemId: svc.itemId, count: 5 }]));
  return pk.itemId;
}
async function sell(fo: P, pid: string, item: string) {
  const { invoiceId } = await as(fo, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  await as(fo, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: 1 }]));
  await as(fo, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 1_000_000, cashTendered: 1_000_000 }]));
  return pkgOf(invoiceId);
}
// Rows moved past their guards (state the domain reaches over months); the triggers are back on at once.
async function past(table: string, sql: string, args: unknown[]) {
  await h.admin.query(`alter table ${table} disable trigger user`);
  try {
    await h.admin.query(sql, args);
  } finally {
    await h.admin.query(`alter table ${table} enable trigger user`);
    await h.admin.query(`alter table ${table} enable always trigger ${table}_guard`);
  }
}

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); DOC = await person(A, "doctor"); DOC2 = await person(A, "doctor"); DOCB2 = await person(A, "doctor", A.b2);
  BC = await person(A, "bc"); BC2 = await person(A, "bc"); FO = await person(A, "fo_cashier"); FH = await person(A, "facility_head"); MGR = await person(A, "manager"); RO = await person(A, "records_officer");
  const bown = await person(B, "owner"); BDOC = await person(B, "doctor"); BBC = await person(B, "bc"); BFO = await person(B, "fo_cashier");
  pkgItem = await catalog(OWN, FH); bItem = await catalog(bown, await person(B, "facility_head"));
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("rank 8: package_sessions_left", () => {
  it("3 sessions left read as 3 by the doctor and the BC, as in the money reader; the answer holds no price, paid share or balance", async () => {
    const pid = await patient(A, "Pasien Tiga Sesi");
    const v = await visit(A, pid);
    const pk = await sell(FO, pid, pkgItem);
    // two sessions set aside for the visit: 3 stay
    await as(FO, (db) => reserveSession(db, key(), pk, v));
    await as(FO, (db) => reserveSession(db, key(), pk, v));
    for (const who of [DOC, BC]) {
      const m = await as(who, (db) => sessionsLeft(db, [pid]));
      const [p] = m.get(pid)!;
      expect(m.get(pid)).toHaveLength(1);
      expect(p).toMatchObject({ id: pk, name: "Paket Glow 5x", left: 3, reserved: 2, expired: false, shared: false, status: "ready" });
      expect(Object.keys(p).sort()).toEqual(["expired", "id", "left", "name", "reserved", "shared", "status", "valid_until"]);
      expect(JSON.stringify([...m])).not.toMatch(/1000000|200000|price|paid|balance|unlocked|invoice|amount|rupiah/i);
    }
    const money = await as(FO, (db) => patientPackages(db, pid));
    const kasir = (money as unknown as { packages: { id: string; sessions: { state: string }[] }[] }).packages.find((x) => x.id === pk)!;
    expect(kasir.sessions.filter((s) => s.state === "available")).toHaveLength(3);
    const wib = (await h.admin.query(`select (validity_end at time zone 'Asia/Jakarta')::date::text d from packages where id = $1`, [pk])).rows[0].d;
    expect((await as(DOC, (db) => sessionsLeft(db, [pid]))).get(pid)![0].valid_until).toBe(wib);
  });
  it("the queue and the sheet carry the patient id the count is asked with", async () => {
    const pid = await patient(A, "Pasien Antre Paket");
    const v = await visit(A, pid);
    const pk = await sell(FO, pid, pkgItem);
    const inQueue = (await as(DOC, (db) => examQueue(db, A.b1))).visits.find((x) => x.id === v)!;
    const onSheet = (await as(DOC, (db) => examSheet(db, v))).patient.id;
    const m = await as(DOC, (db) => sessionsLeft(db, [inQueue.patient_id, onSheet]));
    expect([m.get(inQueue.patient_id)?.[0].left, m.get(onSheet)?.[0].id]).toEqual([5, pk]);
  });
  it("only the doctor, the BC, the nurse and the therapist: every other role is refused, and a page that shows it says 'not read' instead of none", async () => {
    const pid = await patient(A);
    await visit(A, pid);
    for (const role of ["facility_head", "records_officer", "pharmacist", "fo_cashier", "manager", "owner", "admin_pusat", "central_cs", "purchasing", "finance", "marketing", "auditor"] as Role[]) {
      const p = role === "facility_head" ? FH : role === "fo_cashier" ? FO : role === "manager" ? MGR : role === "owner" ? OWN : await person(A, role);
      expect([role, await code(as(p, (db) => sessionsLeft(db, [pid])))]).toEqual([role, "ERR_FORBIDDEN"]);
    }
    // the transaction stays usable after the refusal
    expect(await as(FH, async (db) => [await sessionsLeftOrNull(db, [pid]), (await db.query("select 1 as x")).rows[0].x])).toEqual([null, 1]);
  });
  it("another branch's or tenant's patient is left out; a mixed list answers the visible ones only", async () => {
    const mine = await patient(A); await visit(A, mine); await sell(FO, mine, pkgItem);
    const elsewhere = await patient(A, "Pasien Cabang Dua", A.b2); await visit(A, elsewhere, { branch: A.b2 }); await sell(FO, elsewhere, pkgItem);
    const noVisit = await patient(A, "Pasien Tanpa Kunjungan"); await sell(FO, noVisit, pkgItem);
    const foreign = await patient(B, "Pasien Rahasia B"); await visit(B, foreign); await sell(BFO, foreign, bItem);
    const all = [mine, elsewhere, noVisit, foreign, crypto.randomUUID()];
    for (const who of [DOC, BC]) expect([...(await as(who, (db) => sessionsLeft(db, all))).keys()]).toEqual([mine]);
    expect([...(await as(DOCB2, (db) => sessionsLeft(db, all))).keys()]).toEqual([elsewhere]);
    for (const who of [BDOC, BBC]) expect([...(await as(who, (db) => sessionsLeft(db, all))).keys()]).toEqual([foreign]);
  });
  it("a package past its validity says so; a cancelled one is not listed", async () => {
    const pid = await patient(A); await visit(A, pid);
    const old = await sell(FO, pid, pkgItem);
    const gone = await sell(FO, pid, pkgItem);
    await past("packages", `update packages set validity_end = now() - interval '1 day' where id = $1`, [old]);
    await as(MGR, (db) => cancelPackage(db, key(), gone, "Pasien pindah kota"));
    const rows = (await as(DOC, (db) => sessionsLeft(db, [pid]))).get(pid)!;
    expect(rows.map((x) => [x.id, x.expired, x.left])).toEqual([[old, true, 5]]);
    expect(packageLine(rows[0])).toMatch(/^Paket Glow 5x: sisa 5 sesi, masa berlaku habis /);
  });
  it("a merged patient's packages follow the patient; a shared package shows for its beneficiary until the access is removed", async () => {
    const keep = await patient(A, "Pasien Utama"); const dup = await patient(A, "Pasien Kembar");
    await visit(A, keep);
    await as(OWN, (db) => setPackageSharing(db, key(), pkgItem, true, "Uji berbagi"));
    const pk = await sell(FO, dup, pkgItem);
    await as(RO, (db) => mergePatients(db, key(), keep, dup, "Data kembar uji"));
    expect((await as(DOC, (db) => sessionsLeft(db, [keep]))).get(keep)?.map((x) => [x.id, x.shared])).toEqual([[pk, false]]);
    const friend = await patient(A, "Pasien Penerima"); await visit(A, friend);
    const { beneficiaryId } = await as(FO, (db) => addBeneficiary(db, key(), pk, friend, "Keluarga pemilik paket"));
    expect((await as(BC, (db) => sessionsLeft(db, [friend]))).get(friend)?.map((x) => [x.id, x.left, x.shared])).toEqual([[pk, 5, true]]);
    await as(FO, (db) => removeBeneficiary(db, key(), beneficiaryId, "Selesai uji"));
    expect((await as(BC, (db) => sessionsLeft(db, [friend]))).size).toBe(0);
  });
  it("the expiry is the branch's own date: a validity that ends just after midnight WIT reads as that day, not the day before", async () => {
    const doc3 = await person(A, "doctor", A.b3); const fo3 = await person(A, "fo_cashier", A.b3);
    const pid = await patient(A, "Pasien Jayapura", A.b3); await visit(A, pid, { branch: A.b3 });
    const pk = await sell(fo3, pid, pkgItem);
    const day = (await h.admin.query(`select ((now() at time zone 'Asia/Jayapura')::date + 20)::text d`)).rows[0].d as string;
    await past("packages", `update packages set validity_end = ($2::date + time '00:30') at time zone 'Asia/Jayapura' where id = $1`, [pk, day]);
    expect((await as(doc3, (db) => sessionsLeft(db, [pid]))).get(pid)![0].valid_until).toBe(day);
  });
  it("refuses a list over 200, a null list and a null id", async () => {
    const raw = (v: string) => as(DOC, (db) => db.query(`select package_sessions_left(${v})`)).then(() => "ok", (e) => (e as Error).message);
    expect(await raw("(select array_agg(gen_random_uuid()) from generate_series(1, 201))")).toContain("ERR_INVALID_INPUT");
    expect(await raw("null")).toContain("ERR_INVALID_INPUT");
    expect(await raw("array[null]::uuid[]")).toContain("ERR_INVALID_INPUT");
    // the module asks in batches, so a caller never meets the limit
    expect((await as(DOC, (db) => sessionsLeft(db, Array.from({ length: 201 }, () => crypto.randomUUID())))).size).toBe(0);
  });
  it("Pasienku: the package reminder of the BC's own patient (even without a visit here) and the patient waiting for the doctor both show 5 and the expiry", async () => {
    const pid = await patient(A, "Pasien Pengingat"); const pk = await sell(FO, pid, pkgItem);
    await h.admin.query(`select followup_create($1, $2, $3, 'package_expiry', 'package', $4, 'd14', 'bc', $5, (clock_timestamp() at time zone 'Asia/Jakarta')::date, clock_timestamp())`, [A.tenantId, A.b1, pid, pk, BC.staffId]);
    const waits = await patient(A, "Pasien Menunggu"); await sell(FO, waits, pkgItem);
    const v = await visit(A, waits);
    const { intakeId } = await as(BC, (db) => openIntake(db, key(), v));
    await as(BC, (db) => saveIntake(db, key(), intakeId, { complaint: "Keluhan uji", facts: [{ kind: "allergy", value: "Tidak ada" }] }));
    await as(BC, (db) => sendIntake(db, key(), intakeId));
    const s = await as(BC, (db) => summaryIn(db, "bc", A.b1, BC.staffId, "BC Satu"));
    if (s.kind !== "ok" || s.props.state.kind !== "ready") throw new Error("not ready");
    const d = s.props.state.data;
    const until = (await h.admin.query(`select (validity_end at time zone 'Asia/Jakarta')::date::text d from packages where id = $1`, [pk])).rows[0].d;
    if (d.packages.state !== "value" || d.waiting.state !== "value") throw new Error("lists unavailable");
    expect(d.packages.rows.map((r) => [r.patient, r.sessionsLeft, r.validUntil])).toEqual([["Pasien Pengingat", 5, until]]);
    expect(d.packages.note).toBeUndefined();
    expect(d.waiting.rows.map((r) => [r.patient, r.packages])).toEqual([["Pasien Menunggu", [expect.objectContaining({ name: "Paket Glow 5x", left: 5, reserved: 0, valid_until: until, expired: false })]]]);
    // a colleague without that follow-up reads nothing of a patient who never visited this branch
    expect((await as(BC2, (db) => sessionsLeft(db, [pid]))).size).toBe(0);
  });
});

describe("rank 10: pemeriksaan_unsigned", () => {
  const ids = async (p: P, b = A.b1) => (await as(p, (db) => unsignedExams(db, b))).exams.map((x) => x.visit_id);
  it("yesterday's draft is listed for its doctor and the facility head, with its author, and leaves after signing", async () => {
    const pid = await patient(A, "Pasien Kemarin");
    const v = await visit(A, pid, { ago: 1 });
    const { examId } = await as(DOC, (db) => openExam(db, key(), v));
    const u = await as(DOC, (db) => unsignedExams(db, A.b1));
    expect(u.exams.find((x) => x.visit_id === v)).toMatchObject({ exam_id: examId, days: 1, patient_name: "Pasien Kemarin", author_id: DOC.staffId });
    expect(u.total).toBe(u.exams.length);
    expect(Object.keys(u.exams[0]).sort()).toEqual(["author_id", "author_name", "checked_in_at", "days", "exam_id", "patient_mrn", "patient_name", "visit_id"]);
    expect(await ids(FH)).toContain(v);
    expect(await ids(DOC2)).not.toContain(v); // only the author signs: another doctor's draft is not their task
    await as(DOC, (db) => signRecord(db, key(), examId, stepUpForTests()));
    expect(await ids(DOC)).not.toContain(v);
    expect(await ids(FH)).not.toContain(v);
  });
  it("today's draft on an open visit stays in the queue only; once the visit is closed it moves here", async () => {
    const v = await visit(A, await patient(A));
    await as(DOC, (db) => openExam(db, key(), v));
    expect(await ids(DOC)).not.toContain(v);
    await close(v);
    expect((await as(DOC, (db) => unsignedExams(db, A.b1))).exams.find((x) => x.visit_id === v)?.days).toBe(0);
  });
  it("oldest first; the other branch and the other tenant are refused, other roles too", async () => {
    const old = await visit(A, await patient(A), { ago: 9 }); const newer = await visit(A, await patient(A), { ago: 2 });
    for (const v of [newer, old]) await as(DOC, (db) => openExam(db, key(), v));
    const list = await ids(FH);
    expect(list.indexOf(old)).toBeLessThan(list.indexOf(newer));
    expect(await ids(DOCB2, A.b2)).toEqual([]);
    expect(await code(as(DOCB2, (db) => unsignedExams(db, A.b1)))).toMatch(/ERR_(NOT_FOUND|FORBIDDEN)/);
    expect(await code(as(BDOC, (db) => unsignedExams(db, A.b1)))).toBe("ERR_NOT_FOUND");
    // the facility head reads every doctor's draft, so the wider role is tried across the branch and the tenant too
    for (const p of [await person(A, "facility_head", A.b2), await person(B, "facility_head")]) expect(await code(as(p, (db) => unsignedExams(db, A.b1)))).toBe("ERR_NOT_FOUND");
    // the records officer reads the names since 0248 (tests/clinical/consent-refusal.test.ts)
    for (const role of ["nurse", "therapist", "bc", "pharmacist", "fo_cashier", "manager", "owner", "admin_pusat", "central_cs", "purchasing", "finance", "marketing", "auditor"] as Role[]) {
      const p = role === "bc" ? BC : role === "fo_cashier" ? FO : role === "manager" ? MGR : role === "owner" ? OWN : await person(A, role);
      expect([role, await code(as(p, (db) => unsignedExams(db, A.b1)))]).toEqual([role, "ERR_FORBIDDEN"]);
    }
  });
  it("days are counted in the branch's zone, which the answer names (WIT, both sides of midnight)", async () => {
    const doc3 = await person(A, "doctor", A.b3);
    // Three local days ago at 00:30 and at 12:00: a count in WIB or UTC differs for at least one of them, whatever the time of this run.
    for (const at of ["00:30", "12:00"]) {
      const when = (await h.admin.query(`select (((now() at time zone 'Asia/Jayapura')::date - 3 + $1::time) at time zone 'Asia/Jayapura')::text x`, [at])).rows[0].x as string;
      const v = await visit(A, await patient(A, "Pasien WIT", A.b3), { branch: A.b3, at: when });
      await as(doc3, (db) => openExam(db, key(), v));
      const u = await as(doc3, (db) => unsignedExams(db, A.b3));
      expect([at, u.timezone, u.exams.find((x) => x.visit_id === v)?.days]).toEqual([at, "Asia/Jayapura", 3]);
    }
  });
  it("a doctor of two branches is told how many drafts wait at the other one, without a patient; nobody else is", async () => {
    const two = await person(A, "doctor");
    const rid = (await h.admin.query(`select id from staff_roles where tenant_id = $1 and staff_id = $2 and role = 'doctor'`, [A.tenantId, two.staffId])).rows[0].id as string;
    await assignBranch(h.admin, { tenantId: A.tenantId, staffRoleId: rid, branchId: A.b2 });
    const v = await visit(A, await patient(A, "Pasien Cabang Lain", A.b2), { branch: A.b2, ago: 2 });
    const { examId } = await as({ ...two, branch: A.b2 }, (db) => openExam(db, key(), v));
    const here = await as(two, (db) => unsignedExams(db, A.b1));
    expect([here.total, here.exams, here.elsewhere]).toEqual([0, [], [{ branch_name: "CL2", total: 1 }]]);
    expect((await as({ ...two, branch: A.b2 }, (db) => unsignedExams(db, A.b2))).elsewhere).toEqual([]);
    for (const p of [DOC, FH]) expect((await as(p, (db) => unsignedExams(db, A.b1))).elsewhere).toEqual([]);
    await as({ ...two, branch: A.b2 }, (db) => signRecord(db, key(), examId, stepUpForTests()));
    expect((await as(two, (db) => unsignedExams(db, A.b1))).elsewhere).toEqual([]);
  });
});

describe("rank 7: treatment_waits and the allergy answers of the queue", () => {
  const planned = async (v: string) => {
    const { examId } = await as(DOC, (db) => openExam(db, key(), v));
    const { planId } = await as(DOC, (db) => createPlan(db, key(), examId, "Program Uji", "Kondisi uji"));
    await as(DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: svcVersion, qty: 1 }));
    await as(DOC, (db) => signRecord(db, key(), examId, stepUpForTests()));
    return planId;
  };
  const consent = async (v: string, planId: string) => {
    const t = await as(DOC, (db) => consentText(db, v, planId));
    await as(DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
  };

  it("the patient who can start comes before one who came earlier; a consent of an earlier visit counts; the codes are the room's own", async () => {
    const NUR = await person(A, "nurse"); const THR = await person(A, "therapist");
    // Early: a plan from an earlier visit, no examination and no consent today. Ready: plan and consent from an earlier visit, examined today.
    const early = await patient(A, "Pasien Lama Datang"); const ready = await patient(A, "Pasien Siap");
    for (const p of [early, ready]) {
      const v = await visit(A, p, { ago: 7 });
      const plan = await planned(v);
      if (p === ready) await consent(v, plan);
      await close(v);
    }
    const ve = await visit(A, early); const vr = await visit(A, ready); // in this order of arrival
    const { examId } = await as(DOC, (db) => openExam(db, key(), vr));
    await as(DOC, (db) => signRecord(db, key(), examId, stepUpForTests()));
    // Both paid today (BILL-1, 0188): this test is about the consent and the examination, not the bill.
    for (const [v, p] of [[ve, early], [vr, ready]]) {
      const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { visitId: v, patientId: p }));
      await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: svcItem, quantity: 1 }]));
      await as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 200_000, cashTendered: 200_000 }]));
    }
    // the step column of this visit still says the consent was not taken: it cannot carry the order
    expect((await h.admin.query(`select consent from visits where id = $1`, [vr])).rows[0].consent).toBe("not_started");
    for (const p of [NUR, THR, DOC]) {
      const w = await as(p, (db) => treatmentWaits(db));
      expect([p.role, w.get(vr), w.get(ve)?.slice().sort()]).toEqual([p.role, [], ["consent_missing", "examination_unsigned"]]);
    }
    const [list, waits, sheet] = await as(NUR, async (db) => [await roomList(db), await treatmentWaits(db), await getTreatment(db, ve)] as const);
    expect(waits.get(ve)).toEqual(sheet.items[0].blockers);
    const mine = list.visits.filter((x) => x.visit_id === ve || x.visit_id === vr);
    expect(mine.map((x) => x.visit_id)).toEqual([ve, vr]);
    // 0674: only who may treat her is offered her. This service is for doctors: the nurse is offered nobody, a licensed doctor the one who can start.
    expect(nextPatient(mine, waits)).toBeNull();
    const D = await person(A, "doctor");
    for (const [kind, b] of [["str", null], ["sip", A.b1]]) {
      const id = (await h.admin.query(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
        values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`, [A.tenantId, D.staffId, kind, `CL-${kind}`, b, b && "2099-12-31", OWN.staffId])).rows[0].id;
      await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, FH.staffId]);
    }
    const [seen, open] = await as(D, async (db) => [(await roomList(db)).visits.filter((x) => x.visit_id === ve || x.visit_id === vr), await treatmentWaits(db)] as const);
    expect(seen.map((x) => x.visit_id)).toEqual([ve, vr]);
    expect(nextPatient(seen, open)?.visit_id).toBe(vr);
    await close(ve); await close(vr);
    expect([...(await as(NUR, (db) => treatmentWaits(db))).keys()].filter((x) => x === ve || x === vr)).toEqual([]);
  });
  it("another branch and another tenant see no visit of this one; roles outside the room are refused", async () => {
    const pid = await patient(A); const v0 = await visit(A, pid, { ago: 3 }); await planned(v0); await close(v0);
    const v = await visit(A, pid);
    expect((await as(DOC, (db) => treatmentWaits(db))).has(v)).toBe(true);
    for (const p of [DOCB2, await person(A, "nurse", A.b2), BDOC, await person(B, "nurse")]) expect((await as(p, (db) => treatmentWaits(db))).has(v)).toBe(false);
    for (const role of ["bc", "facility_head", "records_officer", "pharmacist", "fo_cashier", "manager", "owner", "admin_pusat", "central_cs", "purchasing", "finance", "marketing", "auditor"] as Role[]) {
      const p = role === "bc" ? BC : role === "fo_cashier" ? FO : role === "manager" ? MGR : role === "owner" ? OWN : role === "facility_head" ? FH : await person(A, role);
      expect([role, await code(as(p, (db) => treatmentWaits(db)))]).toEqual([role, "ERR_FORBIDDEN"]);
    }
    await close(v);
  });
  it("the allergy answers of several patients in one reading, for the doctor and the facility head; another branch's patient is refused", async () => {
    const answer = async (value: string) => {
      const pid = await patient(A); const v = await visit(A, pid);
      const { intakeId } = await as(BC, (db) => openIntake(db, key(), v));
      await as(BC, (db) => saveIntake(db, key(), intakeId, { complaint: "Uji", facts: [{ kind: "allergy", value }] }));
      await as(BC, (db) => sendIntake(db, key(), intakeId));
      return pid;
    };
    const none = await answer("Tidak ada"); const real = await answer("Lidokain");
    for (const p of [DOC, FH]) expect([...(await as(p, (db) => cautionValues(db, [none, real, none])))].sort()).toEqual([[none, ["Tidak ada"]], [real, ["Lidokain"]]].sort());
    expect(await code(as(DOCB2, (db) => cautionValues(db, [real])))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BDOC, (db) => cautionValues(db, [real])))).toBe("ERR_NOT_FOUND");
  });
});
