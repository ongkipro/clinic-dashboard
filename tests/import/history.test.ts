// PF-3 (PR-85, DATA-58, migration 0514): moving over with the history and the booked days. The person's own CSV files go through the real path (dry run, stage,
// approve, apply, roll back): allergy, last visit, old treatments, a package with several treatments, appointments with their DP. Synthetic data only.
import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { decideAllergy } from "../../src/modules/clinical/exam/exam";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { publish } from "../../src/modules/catalog/catalog";
import {
  applyApproved, approveImportBatch, checkOpeningAppointments, dryRunValidateImport, knownImportedPatients, rollbackImportBatch, stageForApproval,
} from "../../src/modules/import";
import { readOpeningSheets } from "../../src/modules/import/opening-sheet";
import { setHours, setServices, upsertRoom } from "../../src/modules/org/branches/branches";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { addLeave, setWeek } from "../../src/modules/scheduling/rosters/rosters";
import { confirmAttendance } from "../../src/modules/scheduling/appointments/appointments";
import { kpi } from "../../src/modules/reporting/dashboards/dashboards";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";

let h: Harness; let app: pg.Pool; let owner: pg.Pool; let exec: pg.Pool; let n = 0;
type T = { tenantId: string; b1: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const [dek, hmac] = [randomBytes(32), randomBytes(32)];
const WIDE = ["owner", "finance", "admin_pusat", "central_cs", "auditor"];
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Pindahan Sintetis', 'emkm')`, [tenantId]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'CAB01', 'Cabang Satu', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1 };
}
async function person(t: T, role: Role, name: string): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`pindah${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: name });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.b1 });
  return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const localDay = (d: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + d * 86_400_000));
const week = (d: string) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
const [CUT, DAY, LEAVE] = [localDay(-1), localDay(9), localDay(10)];

let A: T; let B: T; let OWN: P; let FH: P; let FO: P; let DOC: P; let bOWN: P;

const SRC = "legacy_clinic_system";
async function read(p: P, t: T, files: Record<string, string>) {
  const r = readOpeningSheets((f) => files[f] ?? "");
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  const base = { sourceSystem: SRC, cutoverDate: CUT, ...r.rows };
  const input = { ...base, existingPatientExternalIds: await as(p, (db) => knownImportedPatients(db, hmac, base)) };
  const codes = (await h.admin.query(`select code from catalog_items where tenant_id = $1 and kind = 'service'`, [t.tenantId])).rows.map((x) => x.code as string);
  const d = dryRunValidateImport({ ...input, tenantHmacKey: hmac, knownBranchCodes: new Set(["CAB01"]), knownServiceCodes: new Set(codes) });
  return { d, input, at: r.rowNoOf };
}
async function dry(p: P, t: T, files: Record<string, string>) {
  const { d, at } = await read(p, t, files);
  if (!d.ok) return d.issues.map((i) => `${i.entity}:${at(i.entity, i.rowNo)}:${i.code}`);
  return (await as(p, (db) => checkOpeningAppointments(db, hmac, SRC, d.rows))).map((x) => `appointments:${at("appointments", x.row)}:${x.problem}${x.detail?.name ? `:${x.detail.name}` : ""}`);
}
async function stage(p: P, t: T, files: Record<string, string>) {
  const { input } = await read(p, t, files);
  const s = await stageForApproval(exec, { tenantId: t.tenantId, actorStaffId: p.staffId, tenantHmacKey: hmac, dek, dekVersion: 1, branchIdByCode: new Map([["CAB01", t.b1]]), input, commandKey: crypto.randomUUID() });
  await as(p, (db) => approveImportBatch(db, s.batchId, s.validationRevision, s.validatedManifestSha256));
  return s;
}
const apply = (p: P, s: Awaited<ReturnType<typeof stage>>) =>
  applyApproved(exec, { tenantId: p.tenantId, actorStaffId: p.staffId, batchId: s.batchId, validationRevision: s.validationRevision, manifestSha256: s.validatedManifestSha256, dek });
const bring = async (files: Record<string, string>) => { const s = await stage(OWN, A, files); await apply(OWN, s); return s; };
const local = async (entity: string, batch: string) => (await h.admin.query(`select local_id from source_id_map where batch_id = $1 and entity = $2 order by local_id`, [batch, entity])).rows.map((r) => r.local_id as string);
const old = (p: P, patient: string) => as(p, async (db) => (await db.query(`select patient_old_system($1) as r`, [patient])).rows[0].r);
const msg = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e as Error).message);

const HEAD = "kode_pasien;nama;tanggal_lahir;jenis_kelamin;nik;no_hp;kode_cabang;kunjungan_terakhir;jumlah_kunjungan;alergi;catatan\n";
const pat = (code: string, last = "", visits = "", allergy = "", note = "") => `${code};Pasien ${code};1990-05-17;P;;;CAB01;${last};${visits};"${allergy}";${note}\n`;
const TREAT = "kode_pasien;kode_cabang;tanggal;tindakan;pelaksana\n";
const JANJI = "kode_pasien;kode_cabang;tanggal;jam;kode_layanan;pelaksana;kode_dp\n";
const DP = "kode;kode_pasien;kode_cabang;jumlah\n";
const PKG = "kode;kode_pasien;kode_cabang;kode_layanan;total_sesi;sesi_terpakai;nilai_paket;sudah_dibayar;sudah_terpakai;berlaku_sampai\n";

async function service(code: string) {
  const v = await as(OWN, (db) => publish(db, { kind: "service", code }, {
    name: `Layanan ${code}`, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 300_000, category: "consultation",
    prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter",
    aftercare_text: "Perawatan setelah tindakan", eligibility: [{ role: "doctor", mode: "performs" }], resources: [{ kind: "room", code: "consultation" }],
  } as never, "Layanan baru"));
  if (v.approvalId) await as(FH, (db) => decideApproval(db, v.approvalId!, true));
  return v.itemId;
}

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  exec = testPool({ connectionString: h.urlAs(await h.createLoginRole("", ["clinic_executor"])), max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner", "Rina Owner"); FH = await person(A, "facility_head", "dr. Kepala"); FO = await person(A, "fo_cashier", "Lia Depan");
  DOC = await person(A, "doctor", "dr. Tara"); await person(A, "nurse", "Dewi Perawat"); bOWN = await person(B, "owner", "Owner Lain");
  await as(OWN, (db) => setHours(db, A.b1, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "09:00", closes: "17:00" }))));
  for (const name of ["Konsul 1", "Konsul 2"]) await as(OWN, (db) => upsertRoom(db, A.b1, { name, kind: "consultation" }));
  const items = [await service("FCL-01"), await service("LSR-01")];
  await service("ELSE");
  await as(OWN, (db) => setServices(db, A.b1, items));
  for (const w of new Set([week(DAY), week(LEAVE)])) {
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => new Date(Date.parse(`${w}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
    await as(OWN, (db) => setWeek(db, A.b1, w, [DOC.staffId], days.filter((d) => d > localDay(0)).map((date) => ({ staffId: DOC.staffId, date, starts: "09:00", ends: "15:00", kind: "work" as const }))));
  }
  await as(OWN, (db) => addLeave(db, { branchId: A.b1, staffId: DOC.staffId, from: LEAVE, to: LEAVE, kind: "leave", reason: "Cuti tahunan" }));
}, 300_000);
afterAll(async () => { await app?.end(); await exec?.end(); await owner?.end(); await h?.close(); });

describe("the files", () => {
  it("says only that the cutover date is missing, not that every date is wrong", async () => {
    const r = readOpeningSheets((f) => ({ sheet_patients: HEAD + pat("X-1") })[f as "sheet_patients"] ?? "");
    if (!r.ok) throw new Error("sheet");
    const d = dryRunValidateImport({ sourceSystem: SRC, cutoverDate: "", ...r.rows, tenantHmacKey: hmac, knownBranchCodes: new Set(["CAB01"]), knownServiceCodes: new Set() } as never);
    expect(d).toEqual({ ok: false, issues: [{ entity: "patients", rowNo: 0, code: "invalid_cutover_date" }] });
  });
  it("names what is wrong in the new columns and sheets by the row of the file", async () => {
    expect(await dry(OWN, A, {
      sheet_patients: HEAD + pat("X1", localDay(3)) + pat("X2", "", "banyak") + pat("X3", "", "", "a".repeat(501)),
      sheet_treatments: `${TREAT}X1;CAB01;${localDay(2)};Facial;\nX1;CAB01;2026-01-02;F;\nX9;CAB01;2026-01-02;Facial;\n`,
      sheet_appointments: `${JANJI}X1;CAB01;${DAY};10.10;FCL-01;;\nX1;CAB01;${DAY};10.30;FCL-01;;DP-9\nX1;CAB01;${DAY};10.30;FCL-01;;\n`,
      sheet_packages: `${PKG}K1;X1;CAB01;FCL-01;5;1;1000000;1000000;200000;\nK1;X1;CAB01;LSR-01;5;1;500000;500000;0;\nK1;X1;CAB01;ELSE;5;1;;;;\nK2;X1;CAB01;FCL-01;5;1;1000000;1000000;0;\nK2;X2;CAB01;LSR-01;5;1;;;;\nK3;X1;CAB01;FCL-01;5;1;1000000;1000000;0;\nK3;X1;CAB01;FCL-01;5;1;;;;\n`,
    })).toEqual([
      "patients:2:invalid_last_visit", "patients:3:invalid_visit_count", "patients:4:allergy_too_long",
      "packages:4:package_money_mixed", "packages:6:package_rows_differ", "packages:8:duplicate_external_id_in_batch",
      "treatments:2:invalid_treatment_date", "treatments:3:invalid_treatment", "treatments:4:unknown_patient_ref",
      "appointments:2:invalid_appointment_time", "appointments:3:unknown_deposit_ref", "appointments:4:duplicate_appointment",
    ]);
  });
});

describe("moving over", () => {
  let first: Awaited<ReturnType<typeof stage>>; let p1: string; let p2: string;
  it("the dry run names every clash of the sheet Janji and leaves nothing behind", async () => {
    const before = (await h.admin.query(`select (select count(*) from patients)::int p, (select count(*) from appointments)::int a, (select count(*) from import_batches)::int b`)).rows[0];
    const row = (p: string, d: string, t: string, s: string, who = "") => `${p};CAB01;${d};${t};${s};${who};\n`;
    expect(await dry(OWN, A, {
      sheet_patients: HEAD + ["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "Q8", "Q9"].map((c) => pat(c)).join(""),
      sheet_appointments: JANJI + row("Q1", DAY, "10.00", "FCL-01", "dr. tara") + row("Q2", DAY, "10.15", "FCL-01", "dr. Tara") + row("Q1", DAY, "10:15", "LSR-01")
        + row("Q3", LEAVE, "10.00", "FCL-01", "dr. Tara") + row("Q4", DAY, "18.00", "FCL-01") + row("Q5", DAY, "15.30", "FCL-01", "dr. Tara") + row("Q6", DAY, "11.00", "FCL-01", "Dewi Perawat")
        + row("Q7", DAY, "11.00", "FCL-01", "Orang Lama") + row("Q8", DAY, "11.00", "ELSE") + row("Q9", CUT, "11.00", "FCL-01") + row("Q2", DAY, "10.00", "LSR-01"),
    })).toEqual([
      "appointments:3:performer_busy:dr. Tara", "appointments:4:patient_overlap", "appointments:5:performer_leave:dr. Tara", "appointments:6:branch_closed", "appointments:7:performer_no_shift:dr. Tara",
      "appointments:8:performer_not_allowed:Dewi Perawat", "appointments:9:performer_unknown", "appointments:10:service_not_here", "appointments:11:day_passed", "appointments:12:nobody_free",
    ]);
    expect((await h.admin.query(`select (select count(*) from patients)::int p, (select count(*) from appointments)::int a, (select count(*) from import_batches)::int b`)).rows[0]).toEqual(before);
  });

  it("brings allergy, history, a package with two treatments and the appointment with its DP; no message goes out", async () => {
    first = await bring({
      sheet_patients: HEAD + pat("L1", localDay(-40), "8", "Lidokain; Udang ; tidak ada", "Suka sore") + pat("L2"),
      sheet_treatments: `${TREAT}L1;CAB01;${localDay(-40)};Facial Brightening;dr. Lama\nL1;CAB01;${localDay(-40)};Facial Brightening;dr. Lama\nL2;CAB01;${localDay(-5)};Peeling;\n`,
      sheet_packages: `${PKG}K1;L1;CAB01;FCL-01;5;2;1000000;1000000;199999;\nK1;L1;CAB01;LSR-01;4;0;;;;\nK2;L2;CAB01;FCL-01;2;0;600000;600000;0;\nK2;L2;CAB01;LSR-01;1;0;400000;100000;0;\nK2;L2;CAB01;ELSE;3;3;300000;300000;300000;\n`,
      sheet_booking_dps: `${DP}DP-1;L1;CAB01;100000\n`,
      sheet_appointments: `${JANJI}L1;CAB01;${DAY};10.00;FCL-01;dr. Tara;DP-1\nL2;CAB01;${DAY};10.30;LSR-01;;\n`,
    });
    [p1, p2] = (await h.admin.query(`select id from patients where tenant_id = $1 and full_name in ('Pasien L1','Pasien L2') order by full_name`, [A.tenantId])).rows.map((r) => r.id as string);
    const caution = (await h.admin.query(`select exam_cautions($1, $2) as r`, [A.tenantId, p1])).rows[0].r as { value: string; provenance: string; decision?: string }[];
    expect(caution.map((c) => [c.value, c.provenance, c.decision]).sort()).toEqual([["Lidokain", "imported", undefined], ["Udang", "imported", undefined]]); // not confirmed yet
    const sessions = (await h.admin.query(
      `select ci.code, count(*)::int n, sum(s.allocated_value)::int v, min(s.seq)::int lo, max(s.seq)::int hi from package_sessions s join packages k on k.id = s.package_id join catalog_items ci on ci.id = s.service_item_id
        where k.id = any ($1) group by k.id, ci.code order by 3 desc`, [await local("packages", first.batchId)])).rows;
    // K1: 800.001 over seven sessions; K2: each treatment its own money, the finished one leaves no session
    expect(sessions).toEqual([{ code: "FCL-01", n: 2, v: 600000, lo: 1, hi: 2 }, { code: "LSR-01", n: 4, v: 457143, lo: 4, hi: 7 }, { code: "FCL-01", n: 3, v: 342858, lo: 1, hi: 3 }, { code: "LSR-01", n: 1, v: 100000, lo: 3, hi: 3 }]);
    const ap = (await h.admin.query(`select a.patient_id, a.state, a.channel, a.performer_staff_id, to_char(a.starts_at at time zone 'Asia/Jakarta','HH24:MI') t, d.amount::int dp from appointments a left join booking_deposits d on d.appointment_id = a.id where a.tenant_id = $1 order by a.starts_at`, [A.tenantId])).rows;
    expect(ap).toEqual([{ patient_id: p1, state: "booked", channel: "staff", performer_staff_id: DOC.staffId, t: "10:00", dp: 100000 }, { patient_id: p2, state: "booked", channel: "staff", performer_staff_id: DOC.staffId, t: "10:30", dp: null }]);
    expect((await h.admin.query(`select type, count(*)::int n from domain_events where tenant_id = $1 and type ~ '^Appointment' group by 1`, [A.tenantId])).rows).toEqual([]);
  });

  it("shows it as 'Dari sistem lama': the doctor all of it, the front desk the last visit only, another clinic nothing", async () => {
    expect(await old(DOC, p1)).toEqual({
      last_visit: localDay(-40), visits: 8, note: "Suka sore",
      treatments: [{ on: localDay(-40), treatment: "Facial Brightening", performer: "dr. Lama", branch: "Cabang Satu" }, { on: localDay(-40), treatment: "Facial Brightening", performer: "dr. Lama", branch: "Cabang Satu" }],
    });
    expect(await old(FO, p1)).toEqual({ last_visit: localDay(-40), visits: 8 });
    expect(await old(FO, p2)).toEqual({ last_visit: localDay(-5), visits: null });
    expect(await msg(old(bOWN, p1))).toMatch(/ERR_NOT_FOUND/);
    expect(await msg(h.admin.query(`update patient_old_records set note = 'x'`))).toMatch(/never changes/);
    expect(await msg(as(DOC, (db) => db.query(`select * from patient_old_treatments`)))).toMatch(/permission denied/);
  });

  it("the doctor of the visit confirms one imported allergy and clears the other", async () => {
    const visit = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [A.tenantId, A.b1, p1, FO.staffId])).rows[0].id as string;
    const facts = (await h.admin.query(`select f.id, f.value, f.created_at::text as at from intake_facts f where f.patient_id = $1 order by f.value`, [p1])).rows as { id: string; value: string; at: string }[];
    await as(DOC, (db) => decideAllergy(db, crypto.randomUUID(), visit, facts[0].id, { decision: "confirmed" } as never, facts[0].at));
    await as(DOC, (db) => decideAllergy(db, crypto.randomUUID(), visit, facts[1].id, { decision: "cleared", reason: "Pasien makan udang tanpa keluhan" }, facts[1].at));
    const now = (await h.admin.query(`select exam_cautions($1, $2) as r`, [A.tenantId, p1])).rows[0].r as { value: string; provenance: string }[];
    expect(now.map((c) => [c.value, c.provenance])).toEqual([["Lidokain", "clinician_verified"]]);
  });

  it("the first visit here of an imported patient counts as kembali, that of a new one as baru", async () => {
    const fresh = (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
      values ($1, 'RM-990001', 'Pasien Baru', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`, [A.tenantId, A.b1, FO.staffId])).rows[0].id as string;
    await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4)`, [A.tenantId, A.b1, fresh, FO.staffId]);
    const k10 = await as(OWN, (db) => kpi(db, { kpi: "k10", from: localDay(0), to: localDay(0) }));
    expect(k10.by_dim).toEqual({ new: 1, returning: 1 });
  });

  it("a later file may name a patient of an earlier import; the same file again brings nothing twice; another clinic's batch is refused", async () => {
    const file = { sheet_treatments: `${TREAT}L2;CAB01;${localDay(-90)};Laser Rejuvenation;Bidan Sri\n` };
    expect(await dry(OWN, A, file)).toEqual([]);
    expect(await dry(bOWN, B, file)).toEqual(["treatments:2:unknown_patient_ref"]);
    const s = await stage(OWN, A, file);
    expect(await msg(apply(bOWN, s))).toMatch(/ERR_NOT_FOUND/);
    expect(await apply(OWN, s)).toMatchObject({ appliedCount: 1 });
    const twice = await stage(OWN, A, file);
    expect(await apply(OWN, twice)).toMatchObject({ appliedCount: 0, replayedCount: 1 });
    expect((await old(DOC, p2)).treatments).toHaveLength(2);
    expect(await msg(as(bOWN, (db) => rollbackImportBatch(db, first.batchId, "owner_cancelled")))).toMatch(/ERR_NOT_FOUND/);
  });

  it("an old patient is not new, and one who vanished is called: once, the last seen first, at most 20 a night", async () => {
    const g = await bring({ sheet_patients: HEAD + Array.from({ length: 23 }, (_, i) => pat(`G${i}`, localDay(-400 - i))).join("") + pat("H1", localDay(-3)) + pat("H2") });
    const gone = new Map((await h.admin.query(`select id, full_name from patients where opening_batch_id = $1`, [g.batchId])).rows.map((r) => [r.id as string, r.full_name as string]));
    const scan = async () => { await h.admin.query(`select followup_scan_tenant($1)`, [A.tenantId]); return (await h.admin.query(`select patient_id, role_queue, step from followups where tenant_id = $1 and rule_code = 'dormant' order by created_at, id`, [A.tenantId])).rows; };
    const one = await scan();
    expect(one).toHaveLength(20);
    expect(one.every((f) => f.step === "old_system" && f.role_queue === "cs")).toBe(true);
    expect(new Set(one.map((f) => gone.get(f.patient_id)))).toEqual(new Set(Array.from({ length: 20 }, (_, i) => `Pasien G${i}`)));
    expect(await scan()).toHaveLength(23); // the rest the next night; H1 was here last week, H2 has no last visit, L1 and L2 are expected
    expect(await scan()).toHaveLength(23);
    expect((await h.admin.query(`select patient_is_new($1, $2) r`, [A.tenantId, one[0].patient_id])).rows[0].r).toBe(false);
  });

  it("the book changed after the dry run: nothing of the batch goes in, and the row is named", async () => {
    const s = await stage(OWN, A, { sheet_patients: HEAD + pat("Z1") + pat("Z2"), sheet_appointments: `${JANJI}Z1;CAB01;${DAY};12.00;FCL-01;;\nZ2;CAB01;${DAY};12.00;FCL-01;dr. Tara;\n` });
    expect(await msg(apply(OWN, s))).toBe("ERR_VERSION_CONFLICT: appointment_row_2");
    expect((await h.admin.query(`select count(*)::int n from patients where tenant_id = $1 and full_name like 'Pasien Z%'`, [A.tenantId])).rows[0].n).toBe(0);
  });

  it("taking the import back takes all of it: appointments leave the book, DP and history go, the allergy no longer warns", async () => {
    const roll = (b: string) => as(OWN, (db) => rollbackImportBatch(db, b, "owner_cancelled"));
    const s = await bring({
      sheet_patients: HEAD + pat("R1", localDay(-10), "3", "Latex", "Catatan"), sheet_booking_dps: `${DP}DP-R;R1;CAB01;50000\n`, sheet_treatments: `${TREAT}R1;CAB01;${localDay(-10)};Peeling;\n`,
      sheet_appointments: `${JANJI}R1;CAB01;${DAY};13.00;FCL-01;dr. Tara;DP-R\n`,
    });
    const [ap] = await local("appointments", s.batchId); const [pt] = await local("patients", s.batchId);
    expect(await roll(s.batchId)).toMatchObject({ state: "rolled_back" });
    expect((await h.admin.query(`select state, cancel_cause, state_reason from appointments where id = $1`, [ap])).rows[0]).toEqual({ state: "cancelled", cancel_cause: "clinic", state_reason: "Impor dibatalkan" });
    expect((await h.admin.query(`select count(*)::int n from resource_reservations where appointment_id = $1 and active`, [ap])).rows[0].n).toBe(0);
    expect((await h.admin.query(`select count(*)::int n from booking_deposits where appointment_id = $1 and state = 'held'`, [ap])).rows[0].n).toBe(0);
    expect(await msg(old(DOC, pt))).toMatch(/ERR_NOT_FOUND/);
    expect(await msg(roll(s.batchId))).toMatch(/ERR_VERSION_CONFLICT/);
    // the front desk already worked with one of its appointments: the import stays
    const [mine] = await local("appointments", first.batchId);
    await as(FO, (db) => confirmAttendance(db, crypto.randomUUID(), mine));
    expect(await msg(roll(first.batchId))).toMatch(/ERR_DOWNSTREAM_ACTIVITY/);
  });
});
