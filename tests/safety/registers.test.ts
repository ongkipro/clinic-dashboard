// GAPS N15 and RULES-BUILD P22 (migration 0227), rules CLINICAL-28, 29, 30 and STOCK-24. Incidents: every staff role but the auditor reports; the late mark; a
// stopped treatment and a MERAH complaint lead to a filled-in report and nothing is sent; another doctor reviews when the officer treated; several outside
// reports, a missing number never holds the closing; the printed version for outside holds no identity. Logbook: stored waste with its last day, emergency
// kit, temperatures, pages of 50, one reminder per case. Each with refusals for role, branch and another clinic, and the same key twice. Synthetic data.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { ROLES } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { publish } from "../../src/modules/catalog/catalog";
import { flagComplaint } from "../../src/modules/clinical/complaints/complaints";
import { list as notifications } from "../../src/modules/notifications/notifications";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import {
  addReportLine, complaintIncident, declineIncident, incidentPrefill, incidentPrint, kitNotice, setKitList, setPlace, stepReportLine,
} from "../../src/modules/safety/registers";
import { type EntryInput, handleIncident, incidentGet, incidentList, logbookOverview, recordEntry, reportIncident, runDueScan, SafetyError } from "../../src/modules/safety/safety";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string; name: string };
const WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Register Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("S1"), b2: await br("S2") };
}
async function person(t: T, role: Role, branch = t.b1, name = `Petugas Nomor${++n}`): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`reg${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: name });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch, name };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof SafetyError ? `${e.code}:${e.reason}` : e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const raw = (sql: string, args: unknown[] = []) => h.admin.query(sql, args).then(() => "ok", (e) => `raw:${e.code}`);
const key = () => crypto.randomUUID();
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
const plus = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
async function paused<R>(tables: string[], fn: () => Promise<R>) {
  for (const t of tables) await h.admin.query(`alter table ${t} disable trigger ${t}_guard`);
  try {
    return await fn();
  } finally {
    for (const t of tables) await h.admin.query(`alter table ${t} enable always trigger ${t}_guard`);
  }
}
async function patient(t: T, name: string) {
  return (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status,
       registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $3,
       (select id from staff where tenant_id = $1 limit 1), 'fo_cashier') returning id, mrn`, [t.tenantId, name, t.b1])).rows[0] as { id: string; mrn: string };
}
async function stopped(t: T, pt: string, doc: P, outcome = "medical_stop") {
  const ins = async (table: string, sql: string, args: unknown[]) => paused([table], async () => (await h.admin.query(sql, args)).rows[0].id as string);
  const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t.tenantId, t.b1, pt, doc.staffId])).rows[0].id as string;
  const exam = await ins("examinations", `insert into examinations (tenant_id, branch_id, visit_id, patient_id, author_id) values ($1, $2, $3, $4, $5) returning id`, [t.tenantId, t.b1, v, pt, doc.staffId]);
  const plan = await ins("care_plans", `insert into care_plans (tenant_id, branch_id, patient_id, title, condition, created_exam_id, created_by) values ($1, $2, $3, 'Rencana', 'Kondisi', $4, $5) returning id`, [t.tenantId, t.b1, pt, exam, doc.staffId]);
  const item = await ins("plan_items", `insert into plan_items (tenant_id, branch_id, plan_id, examination_id, stage, catalog_version_id, qty) values ($1, $2, $3, $4, 1, $5, 1) returning id`, [t.tenantId, t.b1, plan, exam, PEEL]);
  const execution = await ins("treatment_executions", `insert into treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, performer_staff_id, identity_confirmed, state, started_by, started_as,
      start_command_key, started_at, finished_at, finished_by, finished_as, finish_command_key, outcome, stop_reason)
      values ($1, $2, $3, $4, $5, true, 'finished', $5, 'doctor', $6, now() - interval '1 hour', now(), $5, 'doctor', $7, $8, 'Kulit melepuh saat peeling') returning id`,
    [t.tenantId, t.b1, v, item, doc.staffId, `k-${key()}`, `k-${key()}`, outcome]);
  return { v, execution };
}
const inbox = async (p: P, subject: string) => (await as(p, (db) => notifications(db))).filter((x) => x.subjectId === subject).map((x) => x.type);

let A: T; let B: T;
let OWN: P; let AU: P; let FH: P; let FH2: P; let MGR: P; let NUR: P; let DOC: P; let TH: P; let PH: P; let PH2: P; let FO: P; let BNUR: P; let BFH: P;
let PEEL: string;
const report = (who: P, more: object = {}, branch = A.b1, k = key()) =>
  as(who, (db) => reportIncident(db, k, branch, { classification: "knc", occurredAt: ago(1), summary: "Botol hampir tertukar", immediateResponse: "Dipisahkan", ...more } as never));
const entry = (who: P, e: EntryInput, branch = A.b1, k = key()) => as(who, (db) => recordEntry(db, k, branch, e)).then((r) => r.entryId);
const page = (who: P, kind: Parameters<typeof logbookOverview>[2], p = 1, branch = A.b1) => as(who, (db) => logbookOverview(db, branch, kind, p));

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); AU = await person(A, "auditor"); FH = await person(A, "facility_head", A.b1, "dr. Ayu Lestari"); FH2 = await person(A, "facility_head", A.b2);
  MGR = await person(A, "manager"); NUR = await person(A, "nurse", A.b1, "Lina Marlina"); DOC = await person(A, "doctor", A.b1, "dr. Bima Saputra"); TH = await person(A, "therapist");
  PH = await person(A, "pharmacist"); PH2 = await person(A, "pharmacist", A.b2); FO = await person(A, "fo_cashier"); BNUR = await person(B, "nurse"); BFH = await person(B, "facility_head");
  PEEL = (await as(OWN, (db) => publish(db, { kind: "service", code: "SR-PEL" }, { name: "Peeling Uji", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000 } as never, "Layanan baru"))).versionId;
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("CLINICAL-28: who reports, and when", () => {
  it("every staff role but the auditor reports and reads only its own report; clinic-wide roles name a branch", async () => {
    const other = (await report(NUR)).incidentId;
    for (const role of ROLES.filter((r) => r !== "auditor")) {
      const p = await person(A, role);
      const { incidentId } = await report(p);
      const list = await as(p, (db) => incidentList(db, A.b1));
      expect(list.can_report, role).toBe(true);
      expect(list.incidents.some((i) => i.id === incidentId), role).toBe(true);
      const register = ["owner", "facility_head"].includes(role);
      expect([list.register, list.incidents.some((i) => i.id === other)], role).toEqual([register, register]);
      expect(await code(as(p, (db) => incidentGet(db, other))), role).toBe(register ? "ok" : "ERR_NOT_FOUND");
      expect(await code(report(p, {}, B.b1)), role).toBe("ERR_FORBIDDEN"); // another clinic
      expect((await as(p, (db) => db.query(`select id from clinical_incidents where id = $1`, [incidentId]))).rows, role).toHaveLength(1);
      if (!register) expect((await as(p, (db) => db.query(`select id from clinical_incidents where id = $1`, [other]))).rows, role).toEqual([]);
      if (!WIDE.includes(role)) expect(await code(report(p, {}, A.b2)), role).toBe("ERR_FORBIDDEN");
    }
    expect(await code(report(AU))).toBe("ERR_FORBIDDEN");
    const k = key();
    expect((await report(FO, {}, A.b1, k)).incidentId).not.toBe(other);
    expect((await report(FO, { occurredAt: ago(1).slice(0, 13) + ":00:00.000Z" }, A.b1, k).catch((e) => ({ incidentId: e.code }))).incidentId).toBe("ERR_IDEMPOTENCY_CONFLICT");
  });

  it("a report later than 2x24 hours is accepted and marked", async () => {
    const late = (await report(NUR, { occurredAt: ago(49) })).incidentId;
    const soon = (await report(NUR, { occurredAt: ago(47) })).incidentId;
    expect([(await as(NUR, (db) => incidentGet(db, late))).late, (await as(NUR, (db) => incidentGet(db, soon))).late]).toEqual([true, false]);
  });
});

describe("a stopped treatment and a MERAH complaint lead to an incident", () => {
  it("the stopped treatment fills in patient, time and treatment; reading it reports nothing", async () => {
    const pt = await patient(A, "Citra Kirana");
    const s = await stopped(A, pt.id, DOC);
    const before = (await h.admin.query(`select count(*)::int n from clinical_incidents`)).rows[0].n;
    const f = await as(NUR, (db) => incidentPrefill(db, { executionId: s.execution }));
    expect(f).toMatchObject({ patient_id: pt.id, visit_id: s.v, name: "Citra Kirana", treatment: "Peeling Uji", outcome: "medical_stop", text: "Kulit melepuh saat peeling", recorded: false });
    expect((await h.admin.query(`select count(*)::int n from clinical_incidents`)).rows[0].n).toBe(before);
    for (const p of [FO, MGR, OWN]) expect(await code(as(p, (db) => incidentPrefill(db, { executionId: s.execution }))), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [PH, FH2, BNUR]) expect(await code(as(p, (db) => incidentPrefill(db, { executionId: s.execution }))), p.role).toBe("ERR_NOT_FOUND");
    const { incidentId } = await report(NUR, { classification: "ktd", patientId: pt.id, visitId: s.v, executionId: s.execution });
    expect((await as(NUR, (db) => incidentGet(db, incidentId))).treatment).toBe("Peeling Uji");
    expect((await as(NUR, (db) => incidentPrefill(db, { executionId: s.execution }))).recorded).toBe(true);
    // a treatment of another visit is not accepted
    const pt2 = await patient(A, "Citra Lain");
    const s2 = await stopped(A, pt2.id, DOC);
    expect(await code(report(NUR, { patientId: pt2.id, visitId: s2.v, executionId: s.execution }))).toBe("ERR_NOT_FOUND");
    expect(await raw(`update clinical_incidents set execution_id = null where id = $1`, [incidentId])).toBe("raw:42501");
  });

  it("MERAH asks once: Ya leads to the filled-in report, Tidak is recorded with its reason; other complaints do not ask", async () => {
    const pt = await patient(A, "Dewi Anggraini");
    const flag = (triage: "merah" | "kuning") => as(DOC, (db) => flagComplaint(db, key(), { kind: "klinis", source: "staff_flag", triage, patientId: pt.id, summary: "Luka melebar setelah tindakan" } as never)).then((r) => r.taskId);
    const red = await flag("merah"); const red2 = await flag("merah"); const yellow = await flag("kuning");
    expect((await as(DOC, (db) => complaintIncident(db, red))).ask).toBe(true);
    expect((await as(DOC, (db) => complaintIncident(db, yellow))).ask).toBe(false);
    expect(await as(DOC, (db) => incidentPrefill(db, { complaintId: red }))).toMatchObject({ patient_id: pt.id, text: "Luka melebar setelah tindakan" });
    const { incidentId } = await report(DOC, { classification: "ktd", patientId: pt.id, complaintId: red });
    expect(await as(DOC, (db) => complaintIncident(db, red))).toMatchObject({ ask: false, recorded: true, incident_id: incidentId });
    expect(await as(NUR, (db) => complaintIncident(db, red))).toEqual({ ask: false, recorded: true }); // not their report
    const k = key();
    const one = await as(NUR, (db) => declineIncident(db, k, red2, "Reaksi yang wajar menurut dokter"));
    expect(await as(NUR, (db) => declineIncident(db, k, red2, "Reaksi yang wajar menurut dokter"))).toEqual({ answerId: one.answerId, replayed: true });
    expect(await as(FH, (db) => complaintIncident(db, red2))).toMatchObject({ ask: false, recorded: false, reason: "Reaksi yang wajar menurut dokter" });
    expect(await why(as(FH, (db) => declineIncident(db, key(), red2, "Lagi")))).toBe("ERR_VERSION_CONFLICT:incident_answered");
    expect(await why(as(FH, (db) => declineIncident(db, key(), yellow, "Bukan")))).toBe("ERR_VERSION_CONFLICT:incident_answered");
    for (const p of [FO, MGR, TH, OWN]) for (const f of [complaintIncident, (db: pg.PoolClient, t: string) => declineIncident(db, key(), t, "Tidak")]) expect(await code(as(p, (db) => f(db, red) as Promise<unknown>)), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [FH2, BNUR]) for (const f of [complaintIncident, (db: pg.PoolClient, t: string) => declineIncident(db, key(), t, "Tidak")]) expect(await code(as(p, (db) => f(db, red) as Promise<unknown>)), p.role).toBe("ERR_NOT_FOUND");
    expect(await raw(`delete from complaint_incident_answers`)).toBe("raw:42501");
  });
});

describe("handling: the reviewer, several outside reports, the two printed versions", () => {
  it("an officer who treated this patient names another doctor", async () => {
    const doctorHead = await person(A, "facility_head", A.b1, "dr. Eka Wijaya");
    const pt = await patient(A, "Fitri Handayani");
    const s = await stopped(A, pt.id, doctorHead);
    const { incidentId } = await report(NUR, { classification: "ktd", patientId: pt.id, visitId: s.v });
    const step = (x: object) => as(doctorHead, (db) => handleIncident(db, key(), incidentId, x as never));
    await step({ step: "take" });
    expect((await as(doctorHead, (db) => incidentGet(db, incidentId))).needs_reviewer).toBe(true);
    expect((await as(FH, (db) => incidentGet(db, incidentId))).needs_reviewer).toBe(false);
    const inv = { step: "investigate", investigation: "Konsentrasi terlalu tinggi", rootCause: "Label serupa" };
    expect(await why(step(inv))).toBe("ERR_INVALID_INPUT:reviewer");
    expect(await why(step({ ...inv, reviewer: " DR. eka wijaya " }))).toBe("ERR_INVALID_INPUT:reviewer");
    await step({ ...inv, reviewer: "dr. Gita, klinik lain" });
    expect((await as(FH, (db) => incidentGet(db, incidentId))).reviewer_name).toBe("dr. Gita, klinik lain");
    expect((await as(NUR, (db) => incidentGet(db, incidentId))).reviewer_name).toBeUndefined();
  });

  it("two recipients with two numbers; the pharmacist's part; the incident closes while a number is missing", async () => {
    const { incidentId: id } = await report(NUR, { classification: "ktd" });
    const step = (x: object) => as(FH, (db) => handleIncident(db, key(), id, x as never));
    await step({ step: "take" });
    expect(await code(as(PH, (db) => incidentGet(db, id)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(PH, (db) => addReportLine(db, key(), id, { channel: "bpom_obat", recipient: "BPOM" })))).toBe("ERR_NOT_FOUND");
    await step({ step: "determine", reportRequired: true, recipient: "Kementerian Kesehatan", dueOn: plus(today(), 3), channel: "kemenkes" });
    const k = key();
    const line = { channel: "bpom_obat" as const, recipient: "BPOM, efek samping obat", batchNo: "LD-22", dueOn: today() };
    const { lineId } = await as(FH, (db) => addReportLine(db, k, id, line));
    expect(await as(FH, (db) => addReportLine(db, k, id, line))).toEqual({ lineId, replayed: true });
    expect(await inbox(PH, id)).toEqual(["incident_report_line"]);
    const mine = await as(PH, (db) => incidentGet(db, id));
    expect([mine.reports!.map((r) => r.channel), mine.can_add_report, mine.can_handle, mine.investigation]).toEqual([["kemenkes", "bpom_obat"], true, false, undefined]);
    expect((await as(NUR, (db) => incidentGet(db, id))).reports).toBeNull();
    // past its date: told once
    await runDueScan(app, today()); await runDueScan(app, plus(today(), 1));
    expect((await inbox(PH, id)).filter((x) => x === "incident_report_due")).toHaveLength(1);
    const send = (who: P, l: string, x: object) => as(who, (db) => stepReportLine(db, key(), id, l, x as never));
    expect(await why(send(PH, lineId, { step: "number", reference: "B-1" }))).toBe("ERR_VERSION_CONFLICT:report_number");
    expect(await why(send(PH, lineId, { step: "send", sentOn: plus(today(), 1) }))).toBe("ERR_INVALID_INPUT:sent_on");
    await send(PH, lineId, { step: "send", sentOn: today() });
    expect(await why(send(PH, lineId, { step: "withdraw", reason: "Salah" }))).toBe("ERR_VERSION_CONFLICT:report_sent");
    // closing with one report without its number and one not sent
    await step({ step: "investigate", investigation: "Dosis tepat, reaksi alergi", rootCause: "Alergi belum diketahui" });
    await step({ step: "close", correctiveAction: "Tanya alergi sebelum anestesi" });
    expect(await as(FH, (db) => incidentGet(db, id))).toMatchObject({ state: "closed", open_reports: 2 });
    await send(PH, lineId, { step: "number", reference: "BPOM-0042" });
    const first = (await as(FH, (db) => incidentGet(db, id))).reports![0];
    await send(FH, first.id, { step: "send", sentOn: today(), reference: "KEMKES-77" });
    expect((await as(FH, (db) => incidentGet(db, id))).reports!.map((r) => [r.channel, r.reference])).toEqual([["kemenkes", "KEMKES-77"], ["bpom_obat", "BPOM-0042"]]);
    const extra = await as(FH, (db) => addReportLine(db, key(), id, { channel: "dinkes", recipient: "Dinas Kesehatan" }));
    await send(FH, extra.lineId, { step: "withdraw", reason: "Tidak perlu menurut dinas" });
    expect((await as(FH, (db) => incidentGet(db, id))).open_reports).toBe(0);
    for (const p of [NUR, MGR, OWN, AU]) expect(await code(as(p, (db) => addReportLine(db, key(), id, { channel: "dinkes", recipient: "Dinas" }))), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [FH2, PH2, BFH]) for (const f of [(db: pg.PoolClient) => addReportLine(db, key(), id, { channel: "dinkes", recipient: "Dinas" }), (db: pg.PoolClient) => stepReportLine(db, key(), id, lineId, { step: "number", reference: "X" })])
      expect(await code(as(p, f as (db: pg.PoolClient) => Promise<unknown>)), p.role).toBe("ERR_NOT_FOUND");
    expect(await raw(`update clinical_incident_reports set reference = 'lain' where id = $1`, [lineId])).toBe("raw:42501");
    expect(await raw(`delete from clinical_incident_reports where id = $1`, [lineId])).toBe("raw:42501");
    expect(await code(as(FH, (db) => db.query(`select * from clinical_incident_reports`)))).toBe("raw:42501");
  });

  it("outside review 028: the number of the first report never lands on another recipient's report", async () => {
    const { incidentId: id } = await report(NUR, { classification: "ktd" });
    const step = (x: object) => as(FH, (db) => handleIncident(db, key(), id, x as never));
    await step({ step: "take" });
    await step({ step: "determine", reportRequired: true, recipient: "Dinas Kesehatan", dueOn: plus(today(), 3), channel: "dinkes" });
    const { lineId } = await as(FH, (db) => addReportLine(db, key(), id, { channel: "bpom_obat", recipient: "BPOM" }));
    const first = (await as(FH, (db) => incidentGet(db, id))).reports!.find((r) => r.channel === "dinkes")!;
    await as(FH, (db) => stepReportLine(db, key(), id, first.id, { step: "send", sentOn: today(), reference: "DK-1" }));
    await step({ step: "submit", reference: "DK-1" });
    const bpom = (await as(FH, (db) => incidentGet(db, id))).reports!.find((r) => r.id === lineId)!;
    expect([bpom.sent_on, bpom.reference]).toEqual([undefined, undefined]);
  });

  it("the outside version holds no identity; both are written to the audit log", async () => {
    const pt = await patient(A, "Hana Permatasari");
    const s = await stopped(A, pt.id, DOC);
    const { incidentId: id } = await report(NUR, { classification: "ktd", patientId: pt.id, visitId: s.v, executionId: s.execution,
      summary: `Pasien HANA Permatasari (${pt.mrn}) melepuh, ditangani dr. Bima Saputra dan Lina.`, immediateResponse: "Ibu Permatasari dikompres. Hanapun tenang." });
    const inside = await as(FH, (db) => incidentPrint(db, id, false));
    expect(inside).toMatchObject({ patient_name: "Hana Permatasari", reported_name: "Lina Marlina", clinic: "PT Register Sintetis", branch: "S1" });
    const out = await as(FH, (db) => incidentPrint(db, id, true));
    const text = JSON.stringify(out);
    for (const w of [/hana\b/i, /permatasari/i, /bima/i, /saputra/i, /lina\b/i, /marlina/i, /RM-\d/, new RegExp(pt.id), /ayu lestari/i]) expect(text, String(w)).not.toMatch(w);
    expect(out.summary).toContain("[disamarkan]");
    expect(out.immediate_response).toContain("Hanapun tenang"); // whole words only
    expect(out.reported_as).toBe("nurse");
    expect((await h.admin.query(`select reason_code from audit_events where object_id = $1 and reason_code like 'incident_print%' order by seq`, [id])).rows.map((r) => r.reason_code)).toEqual(["incident_print", "incident_print_outside"]);
    expect((await as(OWN, (db) => incidentPrint(db, id, false))).patient_name).toBeUndefined();
    for (const p of [NUR, DOC, MGR, FO, PH]) expect(await code(as(p, (db) => incidentPrint(db, id, true))), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [FH2, BFH]) expect(await code(as(p, (db) => incidentPrint(db, id, true))), p.role).toBe("ERR_NOT_FOUND");
  });
});

describe("the outside version, harder names (review of N15)", () => {
  it("covers two-letter names, the record number in any case, the examining doctor, a merged record's name, phone and identity numbers; dates stay", async () => {
    const pt = await patient(A, "Li Na");
    const twin = await patient(A, "Kirana Wulandari");
    const EXAM = await person(A, "doctor", A.b1, "dr. Galih Prakoso");
    const s = await stopped(A, pt.id, DOC);
    await paused(["examinations"], () => h.admin.query(`update examinations set author_id = $2 where visit_id = $1`, [s.v, EXAM.staffId]));
    await paused(["patient_merges"], () => h.admin.query(`insert into patient_merges (tenant_id, survivor_id, merged_id, reason, merged_by, merged_as) values ($1, $2, $3, 'Data ganda sintetis', $4, 'records_officer')`, [A.tenantId, pt.id, twin.id, FH.staffId]));
    const { incidentId: id } = await report(NUR, { classification: "ktd", patientId: pt.id, visitId: s.v,
      summary: `Li Na (${pt.mrn.toLowerCase()}, dulu Kirana) LI NA melepuh. Diperiksa dr. Galih pada 2026-12-24 10:30, suhu alat 41 derajat.`,
      immediateResponse: "Ibu Na dihubungi di 0812-3456-7890 dan +62 813 1111 2222. NIK 3174012345678901, surel li.na@contoh.test." });
    const out = await as(FH, (db) => incidentPrint(db, id, true));
    const text = `${out.summary} ${out.immediate_response}`;
    for (const w of [/\bLi\b/, /\bNa\b/, /LI NA/, /kirana/i, /rm-\d/i, /galih/i, /0812/, /7890/, /813 1111/, /3174012345678901/, /contoh\.test/]) expect(text, String(w)).not.toMatch(w);
    expect(text).toContain("2026-12-24 10:30");
    expect(text).toContain("41 derajat");
  });
});

// Second look of the outside review of 24 Dec 2026 (r-clinical).
describe("found by the outside review", () => {
  const corrected = (s: { v: string; execution: string }, to: P) => h.admin.query(`insert into treatment_performer_corrections (tenant_id, branch_id, visit_id, execution_id, seq, from_staff_id, to_staff_id, reason, signed_by, signed_as, content_hash, command_key)
    values ($1, $2, $3, $4, 1, $5, $6, 'Nama pelaksana salah', $5, 'doctor', repeat('a', 64), $7)`, [A.tenantId, A.b1, s.v, s.execution, DOC.staffId, to.staffId, key()]);
  it("the outside version covers telephone and identity numbers however they are written, and no date, time or dose (second reading of outside review 032)", async () => {
    const masked = async (t: string) => (await h.admin.query(`select incident_masked($1, '{}'::text[], null) as r`, [t])).rows[0].r as string;
    for (const t of ["0812-3456-7890", "0812 3456 7890", "+62 812 3456 7890", "(0812) 3456 789", "08 12 34 56 78 90", "08123456789", "62 812-3456-7890", "HP.0812 3456 7890", "0811.2026.1234",
      "0215551234", "02155512345", "0274555123", "+62215551234", "62215551234", "021 555 1234", "(021) 5551234", "+62 21 5551234", "021-5551234",
      "3171234506900001", "317123-450690-0001", "317123 450690 0001", "31.71.23.450690.0001", "3171 2345 0690 0001", "317123-080590-0001", "0001234567890", "01.234.567.8-012.000",
      "+62 (21) 555-1234", "(+62) 21-555-1234", "(+62 21) 555-1234", "+62 (0)21 555-1234", "6221-555-1234", "6221 5551234", "0274-51234", "0341 51234", "08.12.34.56.20.30", "31.12.23.450690.0001", "31-12-23-450690-0001", "0812-10-11-2026", "+62081234567890", "+620812-3456-7890", "62081234567890", "0274-12.34.56", "(0274) 12.34.56", "+62 274 12.34.56", "0811 12.34.56", "0812 3456 12.34",
      "08.12 3456 7890", "+62 812-10-12-2025", "+62 21-10-12-2025", "(021) 10-12-2025", "0812 10-12-2025", "08-12-34-56-78", "12-07-23 150890 0001"]) {
      expect(await masked(`Hubungi ${t}, segera`), t).toMatch(/^Hubungi (HP\.|\()?\[disamarkan\], segera$/);
    }
    for (const t of ["Datang 08-05-2026 14.30", "Datang 08.05.2026 14.30", "Datang 08-05-2026 14:30", "Jam 08.30 12-05-2026", "Jam 08.00 (12-05-2026)", "Tanggal 08-05-2026 0.5 ml", "Tanggal 08-05-2026 100 mg",
      "Umur 62 20-05-2026", "Nomor 62. 20-05-2026", "Tanggal 05-08-2026 14.30", "Tanggal 17-08-26 10.30 20 menit", "Jam 08.30-09.15 10 ml", "Jam 10.08 12-05-2026", "Dari 05-01-2027 05-02-2027",
      "Dosis 0,5 ml, 20 menit", "Batch LOT20260812",
      "Dosis 0.8 12-05-2026", "Dosis 0.80 08.00-09.00", "Umur 62 8.30 12-05-2026", "Umur 62 8.00-10.00 12-05-2026", "Jam 08.00 - 9.30 12-05-2026", "Jam 08.30 - 12-05-2026", "Jam 08.00.00-09.00.00",
      "Dari 05-08-26 - 10-08-26", "Dari 08-05-2026-10-05-2026", "Dari 08-05-26-10-05-26", "Dosis 62.50 12-05-2026", "Dosis 62.50 08.00-09.00", "Umur 62 21.30 05-08-2026", "Umur 62 20.30 21.30", "Dosis 0.8 - 1.6 - 2.4 - 3.2 - 4.0 ml", "Dosis 0.8-1.2-1.6-2.0-2.4 ml"]) expect(await masked(t)).toBe(t);
  });
  it("outside review 032: the assistant named by the corrected record is masked outside and reviews nothing alone; landlines and spaced identity numbers are covered", async () => {
    const head = await person(A, "facility_head", A.b1, "dr. Wulan Maharani");
    const pt = await patient(A, "Siska Amara");
    const s = await stopped(A, pt.id, DOC);
    await h.admin.query(`insert into treatment_assistant_corrections (tenant_id, branch_id, visit_id, execution_id, seq, from_staff_id, to_staff_id, reason, signed_by, signed_as, content_hash, command_key)
      values ($1, $2, $3, $4, 1, null, $5, 'Asisten belum dicatat', $6, 'doctor', repeat('a', 64), $7)`, [A.tenantId, A.b1, s.v, s.execution, head.staffId, DOC.staffId, key()]);
    const { incidentId: id } = await report(NUR, { classification: "ktd", patientId: pt.id, visitId: s.v, summary: "Dibantu dr. Wulan Maharani, kulit melepuh pada 05-01-2027 10:30.",
      immediateResponse: "Keluarga dihubungi di 021-5551234, 021 555 1234 dan +62 21 5551234. NIK 3171 0123 4567 8901 dan 3171-0123-4567-8902. Dosis 0,5 ml, 20 menit." });
    const out = await as(FH, (db) => incidentPrint(db, id, true));
    const text = `${out.summary} ${out.immediate_response}`;
    for (const w of [/wulan/i, /maharani/i, /5551234/, /555 1234/, /3171/, /890[12]/]) expect(text, String(w)).not.toMatch(w);
    for (const w of ["05-01-2027 10:30", "0,5 ml", "20 menit"]) expect(text).toContain(w);
    await as(head, (db) => handleIncident(db, key(), id, { step: "take" } as never));
    expect((await as(head, (db) => incidentGet(db, id))).needs_reviewer).toBe(true);
  });

  it("the first doctor of an examination that was handed over is masked outside too (second look at outside review 032)", async () => {
    const first = await person(A, "doctor", A.b1, "dr. Tirta Mahendra");
    const pt = await patient(A, "Sekar Widuri");
    const s = await stopped(A, pt.id, DOC);
    await h.admin.query(`insert into exam_draft_events (tenant_id, branch_id, examination_id, seq, kind, author_id, to_staff_id, content, content_hash, reason, created_by, created_as)
      select x.tenant_id, x.branch_id, x.id, 1, 'handed', $2, x.author_id, '{}', repeat('a', 64), 'Ganti shift', $2, 'doctor' from examinations x where x.visit_id = $1`, [s.v, first.staffId]);
    const { incidentId: id } = await report(NUR, { classification: "ktd", patientId: pt.id, visitId: s.v, summary: "Diperiksa dr. Tirta Mahendra lebih dulu, lalu dilanjutkan dokter lain." });
    expect((await as(FH, (db) => incidentPrint(db, id, true))).summary).not.toMatch(/tirta|mahendra/i);
  });

  it("an officer named as performer by the corrected record names another doctor too", async () => {
    const head = await person(A, "facility_head", A.b1, "dr. Yudha Kelana");
    const pt = await patient(A, "Rina Amalia");
    const s = await stopped(A, pt.id, DOC);
    await corrected(s, head);
    const { incidentId } = await report(NUR, { classification: "ktd", patientId: pt.id, visitId: s.v });
    await as(head, (db) => handleIncident(db, key(), incidentId, { step: "take" } as never));
    expect((await as(head, (db) => incidentGet(db, incidentId))).needs_reviewer).toBe(true);
  });
  it("the pharmacist does not send or withdraw the facility head's report to another office", async () => {
    const { incidentId: id } = await report(NUR, { classification: "ktd" });
    const national = (await as(FH, (db) => addReportLine(db, key(), id, { channel: "knkp", recipient: "KNKP" }))).lineId;
    const medicine = (await as(FH, (db) => addReportLine(db, key(), id, { channel: "bpom_obat", recipient: "BPOM" }))).lineId;
    const step = (who: P, l: string, x: object) => code(as(who, (db) => stepReportLine(db, key(), id, l, x as never)));
    expect(await step(PH, national, { step: "withdraw", reason: "Tidak perlu" })).toBe("ERR_FORBIDDEN");
    expect(await step(PH, medicine, { step: "send", sentOn: today() })).toBe("ok");
    expect(await step(FH, national, { step: "send", sentOn: today() })).toBe("ok");
  });
  it("the outside version hides a merged file's number, the corrected performer and telephone numbers with brackets", async () => {
    const pt = await patient(A, "Sekar Ayuningtyas"); const twin = await patient(A, "Sekar Ayu");
    const real = await person(A, "doctor", A.b1, "dr. Ratna Dewanti");
    const s = await stopped(A, pt.id, DOC);
    await corrected(s, real);
    await paused(["patient_merges"], () => h.admin.query(`insert into patient_merges (tenant_id, survivor_id, merged_id, reason, merged_by, merged_as) values ($1, $2, $3, 'Data ganda sintetis', $4, 'records_officer')`, [A.tenantId, pt.id, twin.id, FH.staffId]));
    const { incidentId: id } = await report(NUR, { classification: "ktd", patientId: pt.id, visitId: s.v,
      summary: `Berkas lama ${twin.mrn}, dikerjakan dr. Ratna pada 2026-12-24 10:30.`, immediateResponse: "Dihubungi di (0812) 3456-7890 dan (021) 555-1234." });
    const out = await as(FH, (db) => incidentPrint(db, id, true));
    const text = `${out.summary} ${out.immediate_response}`;
    for (const w of [new RegExp(twin.mrn), /ratna/i, /7890/, /1234/]) expect(text, String(w)).not.toMatch(w);
    expect(text).toContain("2026-12-24 10:30");
  });
  it("a condition without a patient, reported from a complaint, does not print the name of the complaint's patient outside", async () => {
    const pt = await patient(A, "Tiara Puspa");
    const { taskId } = await as(DOC, (db) => flagComplaint(db, key(), { kind: "klinis", source: "staff_flag", triage: "merah", patientId: pt.id, summary: "Bengkak" } as never));
    const { incidentId: id } = await report(DOC, { classification: "kpc", complaintId: taskId, summary: "Label botol tertukar, diketahui saat Tiara mengeluh." });
    expect((await as(FH, (db) => incidentPrint(db, id, true))).summary).not.toMatch(/tiara/i);
  });
});

describe("logbook: stored waste", () => {
  it("the last day is written on the row; near it one reminder; a handover takes the chosen rows once", async () => {
    const t = today();
    const store = (cat: string, storage: string, on = t) => entry(NUR, { kind: "waste_stored", performedOn: on, wasteCategory: cat, quantityGrams: 800, storage } as never);
    const sharp = await store("sharps", "normal"); const frozen = await store("infectious", "frozen"); const drug = await store("pharmaceutical", "normal");
    const until = async (id: string) => (await h.admin.query(`select store_until::text d from logbook_entries where id = $1`, [id])).rows[0].d;
    expect([await until(sharp), await until(frozen), await until(drug)]).toEqual([plus(t, 2), plus(t, 90), plus(t, 180)]);
    await runDueScan(app, t);
    expect(await inbox(MGR, sharp)).toEqual([]);
    await runDueScan(app, plus(t, 1)); await runDueScan(app, plus(t, 2));
    expect(await inbox(MGR, sharp)).toEqual(["waste_near_limit"]);
    expect(await inbox(MGR, frozen)).toEqual([]);
    const o = await page(MGR, "b3_waste");
    expect(o.stored.map((x) => x.id)).toEqual(expect.arrayContaining([sharp, frozen, drug]));
    const hand = (closes: string[], wasteCategory = "sharps") => entry(NUR, { kind: "b3_waste", performedOn: t, wasteCategory, quantityGrams: 800, handlerName: "PT Pengolah Berizin", handoverRef: "MNF-9", closes } as never);
    expect(await why(hand([frozen]))).toBe("ERR_VERSION_CONFLICT:waste_closed"); // another category
    await hand([sharp]);
    expect(await why(hand([sharp]))).toBe("ERR_VERSION_CONFLICT:waste_closed");
    const after = await page(MGR, "b3_waste");
    expect(after.stored.some((x) => x.id === sharp)).toBe(false);
    expect(after.entries.find((e) => e.id === sharp)?.handed_over).toBe(true);
    expect(await why(entry(NUR, { kind: "waste_stored", performedOn: t, wasteCategory: "sharps", quantityGrams: 1, storage: "normal", corrects: sharp, note: "Salah" }))).toBe("ERR_VERSION_CONFLICT:waste_handed_over");
    // a corrected row is replaced, not counted twice
    const fixed = await entry(NUR, { kind: "waste_stored", performedOn: t, wasteCategory: "infectious", quantityGrams: 900, storage: "normal", corrects: frozen, note: "Bukan beku" });
    expect((await page(MGR, "b3_waste")).stored.map((x) => x.id)).toEqual(expect.arrayContaining([fixed]));
    expect((await page(MGR, "b3_waste")).stored.some((x) => x.id === frozen)).toBe(false);
    for (const p of [PH, FH, FO, OWN, AU]) expect(await code(as(p, (db) => recordEntry(db, key(), A.b1, { kind: "waste_stored", performedOn: t, wasteCategory: "sharps", quantityGrams: 1, storage: "normal" }))), p.role).toBe("ERR_FORBIDDEN");
  });
});

describe("logbook: emergency kit", () => {
  it("no first check claims nothing; a check, an opening, a late or expired kit; the decision of the facility head; never a block", async () => {
    const t = today();
    expect(await as(TH, (db) => kitNotice(db))).toEqual({ checked: false, problems: [] });
    // 0398: a decision taken while the kit was never checked is shown too
    await entry(FH, { kind: "emergency_kit", event: "decision", performedOn: t, continue: true, note: "Kit diperiksa sore ini" });
    expect(await as(DOC, (db) => kitNotice(db))).toMatchObject({ checked: false, decision: { continue: true, note: "Kit diperiksa sore ini" } });
    const old = await entry(NUR, { kind: "emergency_kit", event: "check", performedOn: plus(t, -40), complete: true, sealed: true, nearestExpiry: plus(t, -1) });
    const late = await as(DOC, (db) => kitNotice(db));
    expect(late.problems).toEqual(["late", "expired"]);
    await runDueScan(app, t); await runDueScan(app, t);
    expect(await inbox(PH, old)).toEqual(["kit_problem", "kit_problem"]); // late, and an expired item
    const k = key();
    const decide = { kind: "emergency_kit", event: "decision", performedOn: t, continue: false, note: "Suntikan ditunda sampai isi kit diganti" } as const;
    const id = await entry(FH, decide, A.b1, k);
    expect(await entry(FH, decide, A.b1, k)).toBe(id);
    expect((await as(DOC, (db) => kitNotice(db))).decision).toMatchObject({ continue: false, name: "dr. Ayu Lestari" });
    expect(await code(entry(NUR, decide))).toBe("ERR_FORBIDDEN");
    expect(await why(entry(FH, { ...decide, note: "" }))).toBe("ERR_INVALID_INPUT:note");
    const bad = await entry(PH, { kind: "emergency_kit", event: "check", performedOn: t, complete: false, sealed: false, items: "Adrenalin 1 ampul" });
    expect((await as(DOC, (db) => kitNotice(db))).problems).toEqual(["incomplete", "seal_broken"]);
    expect(await inbox(FH, bad)).toEqual(["kit_problem"]);
    expect(await why(entry(PH, { kind: "emergency_kit", event: "check", performedOn: t, complete: false, sealed: true }))).toBe("ERR_INVALID_INPUT:items");
    await entry(NUR, { kind: "emergency_kit", event: "check", performedOn: t, complete: true, sealed: true, nearestExpiry: plus(t, 90) });
    expect((await as(DOC, (db) => kitNotice(db))).problems).toEqual([]);
    const pt = await patient(A, "Indah Puspita");
    await stopped(A, pt.id, DOC);
    const open = await entry(TH, { kind: "emergency_kit", event: "opened", performedOn: t, items: "Adrenalin 1 ampul", patientId: pt.id });
    expect((await as(DOC, (db) => kitNotice(db))).problems).toEqual(["opened"]);
    expect(await inbox(PH, open)).toEqual(["kit_opened"]);
    expect((await page(PH, "emergency_kit")).entries.find((e) => e.id === open)?.patient_name).toBe("Indah Puspita");
    const listed = async () => (await h.admin.query(`select count(*)::int n from audit_events where tenant_id = $1 and reason_code = 'kit_patients_listed'`, [A.tenantId])).rows[0].n as number;
    const seen = await listed();
    expect(seen).toBeGreaterThan(0); // names of patients were shown to the pharmacist
    for (const p of [MGR, OWN, AU]) expect(JSON.stringify(await page(p, "emergency_kit")), p.role).not.toMatch(new RegExp(`Indah|${pt.id}`));
    expect(await listed()).toBe(seen); // and to nobody else
    for (const p of [FO, OWN, MGR]) expect(await code(as(p, (db) => kitNotice(db))), p.role).toBe("ERR_FORBIDDEN");
    expect(await as(BNUR, (db) => kitNotice(db))).toEqual({ checked: false, problems: [] });
    // the list: doctor in charge and pharmacist, versions kept
    const lk = key();
    const l1 = await as(PH, (db) => setKitList(db, lk, A.b1, { place: "Ruang tindakan 1", contents: "Adrenalin, spuit 1 ml" }));
    expect(await as(PH, (db) => setKitList(db, lk, A.b1, { place: "Ruang tindakan 1", contents: "Adrenalin, spuit 1 ml" }))).toEqual({ listId: l1.listId, replayed: true });
    await as(FH, (db) => setKitList(db, key(), A.b1, { place: "Ruang tindakan 1", contents: "Adrenalin, spuit 1 ml, oksigen" }));
    expect((await page(NUR, "emergency_kit")).kit_list).toMatchObject({ contents: "Adrenalin, spuit 1 ml, oksigen", set_name: "dr. Ayu Lestari" });
    for (const [p, b] of [[NUR, A.b1], [MGR, A.b1], [PH, A.b2], [PH, B.b1]] as const) expect(await code(as(p, (db) => setKitList(db, key(), b, { place: "Rak", contents: "Isi" }))), p.role).toBe("ERR_FORBIDDEN");
  });
});

describe("logbook: temperatures", () => {
  it("a reading keeps the limits of its moment; outside them pharmacist and facility head are told", async () => {
    const t = today();
    const k = key();
    const fridge = { name: "Kulkas obat", kind: "fridge", low: 20, high: 80 } as const;
    const { placeId } = await as(PH, (db) => setPlace(db, k, A.b1, fridge));
    expect(await as(PH, (db) => setPlace(db, k, A.b1, fridge))).toEqual({ placeId, replayed: true });
    expect(await why(as(PH, (db) => setPlace(db, key(), A.b1, { ...fridge, name: "KULKAS OBAT" })))).toBe("ERR_INVALID_INPUT:place_name");
    expect(await why(as(PH, (db) => setPlace(db, key(), A.b1, { name: "Gudang", kind: "room" })))).toBe("ERR_INVALID_INPUT:limits");
    const read = (low: number, high: number, now: number, who = NUR, at = A.b1) => entry(who, { kind: "temperature", performedOn: t, placeId, slot: "morning", low, high, now }, at);
    const ok = await read(25, 71, 48); const hot = await read(30, 110, 60, PH);
    expect([await inbox(PH, ok), await inbox(FH, hot)]).toEqual([[], ["temperature_out"]]);
    await as(PH, (db) => setPlace(db, key(), A.b1, { ...fridge, id: placeId, high: 120 }));
    const rows = (await page(FH, "temperature")).entries;
    expect(rows.find((e) => e.id === hot)).toMatchObject({ place_name: "Kulkas obat", limit_high: 80, out_of_range: true, temp_high: 110 });
    for (const [l, u, c] of [[50, 40, 45], [20, 80, 90], [1, 2, 1.5]]) expect(await code(read(l, u, c)), `${l}`).toBe("ERR_INVALID_INPUT");
    expect(await code(read(30, 40, 35, FH))).toBe("ERR_FORBIDDEN");
    expect(await code(read(30, 40, 35, BNUR, B.b1))).toBe("ERR_NOT_FOUND"); // another clinic's place
    for (const [p, b] of [[NUR, A.b1], [MGR, A.b1], [PH, A.b2], [PH, B.b1]] as const) expect(await code(as(p, (db) => setPlace(db, key(), b, fridge))), p.role).toBe("ERR_FORBIDDEN");
  });
});

describe("logbook: corrections (review of P22)", () => {
  const t = today();
  const stored = (g: number) => entry(NUR, { kind: "waste_stored", performedOn: t, wasteCategory: "chemical", quantityGrams: g, storage: "normal" });
  const hand = (more: object, k = key()) => entry(NUR, { kind: "b3_waste", performedOn: t, wasteCategory: "chemical", quantityGrams: 500, handlerName: "PT Pengolah Berizin", handoverRef: "MNF-21", ...more } as EntryInput, A.b1, k);
  const waiting = async () => (await page(MGR, "b3_waste")).stored.map((x) => x.id);

  it("a corrected handover says again which stored waste went along: forgotten waste joins, wrongly ticked waste comes back, never two handovers", async () => {
    const [a, b, c] = [await stored(100), await stored(200), await stored(300)];
    const first = await hand({ closes: [a] });
    expect(await waiting()).toEqual(expect.arrayContaining([b, c]));
    const row = (await page(MGR, "b3_waste")).entries.find((e) => e.id === first)!;
    expect(row.closes?.map((x) => x.id)).toEqual([a]);
    const k = key();
    const second = await hand({ closes: [b], corrects: first, note: "Salah centang" }, k);
    expect(await hand({ closes: [b], corrects: first, note: "Salah centang" }, k)).toBe(second); // double click
    const now = await waiting();
    expect([now.includes(a), now.includes(b), now.includes(c)]).toEqual([true, false, true]);
    expect(await why(hand({ closes: [b] }))).toBe("ERR_VERSION_CONFLICT:waste_closed"); // in the corrected handover already
    await hand({ closes: [a] });
    expect(await waiting()).toEqual(expect.not.arrayContaining([a, b]));
    const third = await hand({ closes: [], corrects: second, note: "Belum diangkut" });
    expect(await waiting()).toContain(b);
    const list = (await page(MGR, "b3_waste")).entries;
    expect([list.find((e) => e.id === b)?.handed_over, list.find((e) => e.id === a)?.handed_over, list.find((e) => e.id === third)?.closes]).toEqual([false, true, []]);
    // a caller that does not name the waste (the image before this) keeps what the corrected handover took
    const fourth = await hand({ closes: [b, c] });
    await as(NUR, (db) => db.query(`select logbook_record($1, $2, $3::jsonb)`, [key(), A.b1, JSON.stringify({ kind: "b3_waste", performed_on: t, waste_category: "chemical", quantity_grams: 501, handler_name: "PT Pengolah Berizin", handover_ref: "MNF-21", corrects: fourth, note: "Berat salah" })]));
    expect(await waiting()).toEqual(expect.not.arrayContaining([b, c]));
  });

  it("two people correct the same entry: one is kept, the other is told", async () => {
    const w = await stored(700);
    const fix = (g: number) => why(entry(NUR, { kind: "waste_stored", performedOn: t, wasteCategory: "chemical", quantityGrams: g, storage: "normal", corrects: w, note: "Berat salah" }));
    expect((await Promise.all([fix(710), fix(720)])).sort()).toEqual(["ERR_VERSION_CONFLICT:entry_corrected", "ok"]);
    const { rows } = await h.admin.query(`select count(*)::int n from logbook_entries where corrects = $1`, [w]);
    expect(rows[0].n).toBe(1);
  });

  it("two people hand over the same stored waste at once: one takes it, the other is told", async () => {
    const w = await stored(640);
    expect((await Promise.all([why(hand({ closes: [w] })), why(hand({ closes: [w] }))])).sort()).toEqual(["ERR_VERSION_CONFLICT:waste_closed", "ok"]);
  });

  it("a correction that shows a problem for the first time tells the pharmacist and the facility head; one of a known problem tells nobody again", async () => {
    const { placeId } = await as(PH, (db) => setPlace(db, key(), A.b1, { name: "Kulkas koreksi", kind: "fridge", low: 20, high: 80 }));
    const temp = (high: number, corrects?: string) => entry(NUR, { kind: "temperature", performedOn: t, placeId, slot: "evening", low: 30, high, now: 50, ...(corrects ? { corrects, note: "Salah baca" } : {}) });
    const fine = await temp(60);
    const hot = await temp(160, fine);
    expect([await inbox(PH, hot), await inbox(FH, hot)]).toEqual([["temperature_out"], ["temperature_out"]]);
    expect(await inbox(PH, await temp(150, hot))).toEqual([]);
    const kit = (complete: boolean, corrects?: string) => entry(NUR, { kind: "emergency_kit", event: "check", performedOn: plus(t, -100), complete, sealed: true, items: "Adrenalin 1 ampul", ...(corrects ? { corrects, note: "Salah pilih" } : {}) });
    const good = await kit(true);
    const bad = await kit(false, good);
    expect([await inbox(PH, bad), await inbox(FH, bad)]).toEqual([["kit_problem"], ["kit_problem"]]);
    expect(await inbox(PH, await kit(false, bad))).toEqual([]);
  });

  it("correcting the check from before an opening does not hide the opening; a corrected opening counts with its new date", async () => {
    const at = A.b2; const N2 = await person(A, "nurse", at); const T2 = await person(A, "therapist", at);
    const problems = async () => (await as(N2, (db) => kitNotice(db))).problems;
    const kit = (more: object = {}, performedOn = t) => entry(N2, { kind: "emergency_kit", event: "check", performedOn, complete: true, sealed: true, ...more } as EntryInput, at);
    const morning = await kit();
    const open = await entry(T2, { kind: "emergency_kit", event: "opened", performedOn: t, items: "Adrenalin 1 ampul" }, at);
    expect(await problems()).toEqual(["opened"]);
    const later = await kit({ corrects: morning, note: "Tanggal kedaluwarsa salah", nearestExpiry: plus(t, 60) });
    expect(await problems()).toEqual(["opened"]);
    // opened yesterday, before the check of today
    const moved = await entry(T2, { kind: "emergency_kit", event: "opened", performedOn: plus(t, -1), items: "Adrenalin 1 ampul", corrects: open, note: "Tanggal salah" }, at);
    expect(await problems()).toEqual([]);
    await entry(T2, { kind: "emergency_kit", event: "opened", performedOn: t, items: "Adrenalin 1 ampul", corrects: moved, note: "Ternyata hari ini" }, at);
    expect(await problems()).toEqual(["opened"]);
    // a new check after the opening closes it, and correcting the older check does not come before the new one
    await kit({ nearestExpiry: plus(t, 90) });
    await kit({ corrects: later, note: "Isi kurang waktu itu", complete: false, items: "Spuit" });
    expect(await problems()).toEqual([]);
  });
});

describe("logbook: pages", () => {
  it("260 entries are all reachable, 50 a page, newest first, without a gap or a double; a page past the end is empty", async () => {
    await h.admin.query(`insert into logbook_entries (tenant_id, branch_id, kind, performed_on, method, items_text, passed, command_key, recorded_by, recorded_as)
      select $1, $2, 'sterilization', current_date - (g / 3), 'autoclave', 'Set ' || g, true, 'seed-key-' || g, $3, 'nurse' from generate_series(1, 260) g`, [A.tenantId, A.b2, NUR.staffId]);
    const all: string[] = [];
    for (let p = 1; p <= 6; p++) {
      const o = await page(FH2, "sterilization", p, A.b2);
      expect([o.total, o.page_size, o.entries.length]).toEqual([260, 50, p < 6 ? 50 : 10]);
      all.push(...o.entries.map((e) => e.id));
    }
    expect(new Set(all).size).toBe(260);
    expect((await page(FH2, "sterilization", 7, A.b2)).entries).toEqual([]);
    expect((await as(FH2, (db) => db.query(`select logbook_overview($1, 'sterilization') r`, [A.b2]))).rows[0].r.entries).toHaveLength(200); // the image before 0227
    for (const p of [FH, BFH]) expect(await code(page(p, "sterilization", 2, A.b2)), p.role).toBe("ERR_NOT_FOUND");
    expect(await code(page(FO, "sterilization", 2))).toBe("ERR_FORBIDDEN");
  });
});
