// The clinic of the room tests (CF-1 to CF-10): two clinics, two branches of the first with a doctor and a nurse each, services of several kinds and a
// visit that is examined, signed, agreed and paid. Synthetic data (MIG-2).
import pg from "pg";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { publish } from "../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam, saveExam, setMark, type MarkInput } from "../../src/modules/clinical/exam/exam";
import { signRecord, type StepUp } from "../../src/modules/clinical/records/records";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { finishTreatment, startTreatment, type StartInput } from "../../src/modules/treatment/treatment";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { billAndPay } from "../support/bill";
import { png } from "../support/png";
import { stepUpForTests } from "../support/step-up";

process.env.DEPLOY_ENV = "local";
export type T = { tenantId: string; b1: string; b2: string };
export type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];
export const STEP: StepUp = stepUpForTests();
export const key = () => crypto.randomUUID();
export const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));

export async function roomWorld() {
  const h: Harness = await createHarness();
  const app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  const owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  let n = 0;
  const tenant = async (): Promise<T> => {
    const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Ruang Sintetis', 'emkm')`, [tenantId]);
    const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, 'Asia/Jakarta') returning id`, [tenantId, c, `Cabang ${c}`])).rows[0].id as string;
    return { tenantId, b1: await br("R1"), b2: await br("R2") };
  };
  const person = async (t: T, role: Role, branch = t.b1): Promise<P> => {
    const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`rw${++n}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf ${role} ${n}` });
    const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
    const wide = WIDE.includes(role);
    if (!wide) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
    return { acc, staffId, tenantId: t.tenantId, role, branch: wide ? undefined : branch };
  };
  const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);

  const A = await tenant(); const B = await tenant();
  const [OWN, FH, DOC, NUR, TH, FO, BC, MGR, PH] = [await person(A, "owner"), await person(A, "facility_head"), await person(A, "doctor"), await person(A, "nurse"), await person(A, "therapist"),
    await person(A, "fo_cashier"), await person(A, "bc"), await person(A, "manager"), await person(A, "pharmacist")];
  const [DOC2, NUR2, FO2, FH2] = [await person(A, "doctor", A.b2), await person(A, "nurse", A.b2), await person(A, "fo_cashier", A.b2), await person(A, "facility_head", A.b2)];
  const [BDOC, BNUR] = [await person(B, "doctor"), await person(B, "nurse")];
  const licence = async (p: P, profession: "dokter" | "perawat") => {
    for (const [kind, b] of [["str", null], [profession === "dokter" ? "sip" : "sipp", p.branch!]] as const) {
      const id = (await h.admin.query(
        `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
         values ($1, $2, $3, $4, 'Konsil Kesehatan', $5, $6, '2024-01-01', $7, $8) returning id`, [A.tenantId, p.staffId, kind, `NO-${++n}`, profession, b, b ? "2099-12-31" : null, OWN.staffId])).rows[0].id as string;
      await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, FH.staffId]);
    }
  };
  for (const [p, profession] of [[DOC, "dokter"], [DOC2, "dokter"], [NUR, "perawat"], [NUR2, "perawat"], [TH, "perawat"]] as const) await licence(p, profession);
  /** A second nurse and a second doctor at branch 1 (wave 40), only where a test asks: other tests list who is there. */
  const colleagues = async () => {
    const [NUR3, DOC3] = [await person(A, "nurse"), await person(A, "doctor")];
    await licence(NUR3, "perawat"); await licence(DOC3, "dokter");
    return { NUR3, DOC3 };
  };
  const everyone = [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "performs" }, { role: "therapist", mode: "performs" }];
  const svc = async (code: string, name: string, category: string, eligibility: unknown[] = everyone) => {
    const v = await as(OWN, (db) => publish(db, { kind: "service", code }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category, prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: `Templat persetujuan ${name}.`, delegation: "Dokter", aftercare_text: "Perawatan", eligibility } as never, "Layanan baru"));
    if (v.approvalId) await as(FH, (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
    return v.versionId;
  };
  const [facial, facial2] = [await svc("RW-F1", "Facial Dasar", "facial"), await svc("RW-F2", "Facial Lengkap", "facial")];
  const medical = [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "supervised" }];
  const [laser, toxin] = [await svc("RW-L", "Laser Toning", "laser_non_ablative", medical), await svc("RW-T", "Toksin Dahi", "toxin", [{ role: "doctor", mode: "performs" }])];

  const patient = async (t: T = A, branch = t.b1): Promise<string> => {
    const id = crypto.randomUUID().replace(/-/g, "");
    return (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Ruang', '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
               (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`, [t.tenantId, branch, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
  };
  type Item = { version: string; stage?: number; qty?: number; dose_micro?: number; dose_unit?: string; note?: string };
  type Opts = { pid?: string; at2?: boolean; sign?: boolean; exam?: Record<string, unknown>; marks?: MarkInput[]; bill?: boolean };
  /** A visit with a signed examination, one plan with `items`, the consent and the paid bill. `at2`: at the second branch. */
  const ready = async (items: (string | Item)[], o: Opts = {}) => {
    const [doc, fo, branch] = o.at2 ? [DOC2, FO2, A.b2] : [DOC, FO, A.b1];
    const pid = o.pid ?? await patient();
    const visit = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [A.tenantId, branch, pid, fo.staffId])).rows[0].id as string;
    const { examId } = await as(doc, (db) => openExam(db, key(), visit));
    if (o.exam) await as(doc, (db) => saveExam(db, key(), examId, o.exam as never));
    const { planId } = await as(doc, (db) => createPlan(db, key(), examId, "Program Ruang", "Kondisi uji"));
    const ids: string[] = [];
    for (const i of items) {
      const x = typeof i === "string" ? { version: i } : i;
      ids.push((await as(doc, (db) => addPlanItem(db, key(), examId, planId, { stage: x.stage ?? 1, catalog_version_id: x.version, qty: x.qty ?? 1, ...(x.dose_micro ? { dose_micro: x.dose_micro, dose_unit: x.dose_unit } : {}), ...(x.note ? { note: x.note } : {}) } as never))).itemId);
    }
    for (const m of o.marks ?? []) await as(doc, (db) => setMark(db, key(), examId, m));
    if (o.sign !== false) {
      await as(doc, (db) => signRecord(db, key(), examId, STEP));
      const t = await as(doc, (db) => consentText(db, visit, planId));
      await as(doc, (db) => captureConsent(db, key(), { visitId: visit, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
      if (o.bill !== false) await billAndPay(h.admin, (fn) => as(fo, fn), visit, ids);
    }
    return { visit, examId, planId, items: ids, pid };
  };
  const start = async (who: P, visit: string, item: string, s: Partial<StartInput> = {}) => (await as(who, (db) => startTreatment(db, key(), visit, {
    performerId: who.staffId, identityConfirmed: true, planItemId: item, ...(who.role === "nurse" || who.role === "therapist" ? { supervisorId: who.branch === A.b2 ? DOC2.staffId : DOC.staffId } : {}), ...s }))).executionId;
  const finish = (who: P, execution: string, outcome: "completed" | "medical_stop" = "completed") => as(who, (db) => finishTreatment(db, key(), execution, outcome === "completed" ? { outcome } : { outcome, reason: "Reaksi pasien" } as never));
  const device = async (type: string, label: string, branch = A.b1) => (await h.admin.query(`insert into branch_devices (tenant_id, branch_id, device_type, label) values ($1, $2, $3, $4) returning id`, [A.tenantId, branch, type, label])).rows[0].id as string;
  const guardOff = async (table: string, fn: () => Promise<unknown>) => {
    await h.admin.query(`alter table ${table} disable trigger ${table}_guard`);
    try { await fn(); } finally { await h.admin.query(`alter table ${table} enable always trigger ${table}_guard`); }
  };
  /** Closes a visit as the desk does at the end of the day, without its other steps. */
  const closeVisit = async (visit: string) => { await w0(`update visits set closed_at = clock_timestamp(), closed_by = $2 where id = $1`, [visit, FO.staffId]); };
  const w0 = (sql: string, args: unknown[]) => h.admin.query(sql, args);
  const close = async () => { await app.end(); await owner.end(); await h.close(); };
  return { h, app, owner, as, A, B, OWN, FH, FH2, DOC, NUR, TH, FO, BC, MGR, PH, DOC2, NUR2, FO2, colleagues, BDOC, BNUR, facial, facial2, laser, toxin, svc, person, patient, ready, start, finish, device, guardOff, closeVisit, close };
}
export type World = Awaited<ReturnType<typeof roomWorld>>;
