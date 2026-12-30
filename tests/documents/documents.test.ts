// T-058 Done-when: scenario PR-74 (02:715) — a doctor creates a surat keterangan from a template; when the doctor
// signs it, it is stored as part of the medical record and cannot be edited, only corrected by a new version.
// Plus the plan review: template versions (immutable once used, retire), placeholders (closed set, required,
// malformed, patient data refused), roles and kinds, preview without patient rows, the examining doctor, SIP,
// late correction through the approval beside the record correction, readers, guards, audit and events
// content-free, exit, cross-tenant.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { cancelApproval, decideApproval } from "../../src/modules/approvals/approvals";
import { openExam, saveExam } from "../../src/modules/clinical/exam/exam";
import { renderPdf } from "../../src/modules/clinical/records/pdf";
import { correctRecord, signRecord, type StepUp } from "../../src/modules/clinical/records/records";
import {
  correctLetter, createLetter, getLetter, getTemplate, letterHead, letterLines, letterOptions, letterPdf, letterSignature, lettersBetween, listLetters, listTemplates, retireTemplate, saveLetter, saveTemplate, signLetter,
} from "../../src/modules/documents/documents";
import { FIELDS, PLACEHOLDER_HINT } from "../../src/app/(app)/templat/labels";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { setStaffName } from "../../src/modules/org/staff/staff";
import { cancelArrival } from "../../src/modules/visits/visits";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { shownSubject } from "../support/approval-subject";
import { stepUpForTests } from "../support/step-up";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];
const TABLES = ["document_templates", "document_template_versions", "medical_letters", "medical_letter_versions", "medical_letter_corrections"];
const STEP: StepUp = stepUpForTests();
const LETTER = `{{klinik.nama}}\nSURAT KETERANGAN\nTanggal {{tanggal}}\nYang bertanda tangan menerangkan bahwa {{pasien.nama}} ({{pasien.no_rm}}) telah diperiksa.\nKeluhan: {{pemeriksaan.keluhan}}\n{{dokter.nama}} — SIP {{dokter.sip}}`;

async function tenant(state = "live"): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Surat Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("S1"), b2: await br("S2") };
}
async function person(t: T, roles: Role | Role[], ...branches: string[]): Promise<P> {
  const rs = Array.isArray(roles) ? roles : [roles];
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`srt${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Surat ${n}` });
  for (const role of rs) {
    const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
    if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  }
  return { acc, staffId, tenantId: t.tenantId, role: rs[0], branch: TENANT_WIDE.includes(rs[0]) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>, role?: Role) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: role ?? p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const reason = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e as { reason?: string }).reason ?? (e as Error).message);
const key = () => crypto.randomUUID();

async function patient(t: T, name = "Pasien Surat"): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, "");
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), $2, '1990-01-01', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $3,
            (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier' from patients where tenant_id = $1 returning id`,
    [t.tenantId, name, t.b1, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)],
  )).rows[0].id as string;
}
async function visit(t: T, patientId: string, branch = t.b1): Promise<string> {
  return (await h.admin.query(
    `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', (select s.id from staff s where s.tenant_id = $1 limit 1)) returning id`,
    [t.tenantId, branch, patientId],
  )).rows[0].id as string;
}
// A verified SIP for a doctor at a branch (recorded by the owner, verified by the facility head).
async function sip(t: T, p: P, branch: string, number: string) {
  for (const [kind, b, exp] of [["str", null, null], ["sip", branch, "2099-12-31"]] as const) {
    const id = (await h.admin.query(
      `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`,
      [t.tenantId, p.staffId, kind, kind === "sip" ? number : `STR-${++n}`, b, exp, OWN.staffId])).rows[0].id as string;
    await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, FH.staffId]);
  }
}
// Moves a letter's signature into the past (the database owner stands in for time passing).
async function age(letterId: string, hours: number) {
  await h.admin.query(`alter table medical_letters disable trigger medical_letters_guard`);
  try {
    await h.admin.query(`update medical_letters set signed_at = signed_at - make_interval(hours => $2) where id = $1`, [letterId, hours]);
  } finally {
    await h.admin.query(`alter table medical_letters enable always trigger medical_letters_guard`);
  }
}
const audits = async (id: string) => (await h.admin.query(`select action, reason_code, reason from audit_events where object_id = $1 order by seq`, [id])).rows;

let A: T;
let B: T;
let OWN: P; let AP: P; let FH: P; let DOC: P; let DOC2: P; let RO: P; let NUR: P; let FO: P; let MGR: P; let DOCB2: P; let BDOC: P; let BAP: P;
let triggersAtStart: { tgname: string; tgenabled: string }[]; // read before any test toggles a guard (age() re-enables it)
let tplVersion: string; // the active version of A's surat keterangan template
let tplId: string;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner"); AP = await person(A, "admin_pusat"); FH = await person(A, "facility_head", A.b1);
  DOC = await person(A, "doctor", A.b1); DOC2 = await person(A, "doctor", A.b1); RO = await person(A, "records_officer", A.b1);
  NUR = await person(A, "nurse", A.b1); FO = await person(A, "fo_cashier", A.b1); MGR = await person(A, "manager", A.b1);
  DOCB2 = await person(A, "doctor", A.b2);
  BDOC = await person(B, "doctor", B.b1); BAP = await person(B, "admin_pusat");
  triggersAtStart = (await h.admin.query(`select tgname, tgenabled from pg_trigger where (tgrelid = any($1::regclass[]) or tgname = 'approvals_letter_correction_sync') and not tgisinternal order by 1`,
    [TABLES])).rows;
  await sip(A, DOC, A.b1, "SIP-DOK-001");
  const t = await as(FH, (db) => saveTemplate(db, key(), null, { kind: "letter", letterType: "surat_keterangan", name: "Surat Keterangan Sehat", body: LETTER, paper: "a4" }));
  tplId = t.templateId;
  tplVersion = t.versionId;
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("scenario PR-74: signed letter", () => {
  it("a doctor creates a surat keterangan from a template; signed, it is part of the record, never edited, only corrected by a new version", async () => {
    const pid = await patient(A, "Pasien Rahasia Surat");
    const v = await visit(A, pid);
    const { examId } = await as(DOC, (db) => openExam(db, key(), v));
    await as(DOC, (db) => saveExam(db, key(), examId, { subjective: "Kemerahan di pipi" }));
    const { letterId } = await as(DOC, (db) => createLetter(db, key(), v, tplVersion));
    let l = await as(DOC, (db) => getLetter(db, letterId));
    // Placeholders resolved from the tenant, the patient, the examination and the doctor's SIP.
    expect(l.body).toContain("PT Klinik Surat Sintetis");
    expect(l.body).toContain("Pasien Rahasia Surat (RM-");
    expect(l.body).toContain("Keluhan: Kemerahan di pipi");
    expect(l.body).toContain("SIP SIP-DOK-001");
    expect(l.body).not.toMatch(/\{\{|\}\}/);
    expect([l.state, l.letter_type, l.own]).toEqual(["draft", "surat_keterangan", true]);
    // The draft can be edited by its author; the template version is now used.
    await as(DOC, (db) => saveLetter(db, key(), letterId, `${l.body}\nIstirahat 2 hari.`));
    expect((await h.admin.query(`select used_at from document_template_versions where id = $1`, [tplVersion])).rows[0].used_at).not.toBeNull();
    // Signing needs the step-up proof; then the body is frozen as version 1 and stored with the record.
    expect(await reason(as(DOC, (db) => signLetter(db, key(), letterId, {} as StepUp)))).toBe("step_up_required");
    expect(await reason(as(DOC, (db) => signLetter(db, key(), letterId, { verified: true } as unknown as StepUp)))).toBe("step_up_required");
    const { versionId } = await as(DOC, (db) => signLetter(db, key(), letterId, STEP));
    l = await as(DOC, (db) => getLetter(db, letterId));
    expect([l.state, l.versions.length, l.versions[0].version, l.versions[0].kind, l.versions[0].id]).toEqual(["signed", 1, 1, "original", versionId]);
    expect(l.body).toContain("Istirahat 2 hari.");
    expect(letterPdf(l).subarray(0, 5).toString()).toBe("%PDF-");
    // It cannot be edited ...
    expect(await code(as(DOC, (db) => saveLetter(db, key(), letterId, "Isi baru yang lain sekali")))).toBe("ERR_VERSION_CONFLICT");
    await expect(h.admin.query(`update medical_letters set body = body || ' diam-diam' where id = $1`, [letterId])).rejects.toThrow(/only by a new version/);
    await expect(h.admin.query(`update medical_letter_versions set body = body || ' x' where letter_id = $1`, [letterId])).rejects.toThrow(/never change/);
    // ... only corrected by a new version (within 48 h by the author), the original kept.
    const c = await as(DOC, (db) => correctLetter(db, key(), letterId, l.body.replace("2 hari", "3 hari"), "Salah tulis lama istirahat"));
    expect(c.kind).toBe("version");
    l = await as(DOC, (db) => getLetter(db, letterId));
    expect(l.versions.map((x) => [x.version, x.kind, x.reason])).toEqual([[2, "correction", "Salah tulis lama istirahat"], [1, "original", null]]);
    expect(l.body).toContain("3 hari");
    expect(l.versions[1].body).toContain("2 hari");
    expect(await code(as(DOC, (db) => correctLetter(db, key(), letterId, l.body, "Tidak berubah")))).toBe("ERR_INVALID_INPUT");
    // Part of the medical record: the record readers read it; others do not.
    for (const who of [FH, RO]) expect((await as(who, (db) => getLetter(db, letterId))).state, who.role).toBe("signed");
    for (const who of [NUR, FO, MGR, OWN, AP]) expect(await code(as(who, (db) => getLetter(db, letterId))), who.role).toBe("ERR_FORBIDDEN");
    // Direct reads through RLS: the record readers of the branch only.
    const direct = (who: P) => as(who, async (db) => (await db.query(`select (select count(*) from medical_letters where id = $1)::int + (select count(*) from medical_letter_versions where letter_id = $1)::int as n`, [letterId])).rows[0].n as number);
    for (const who of [NUR, FO, MGR, OWN, AP, DOCB2]) expect(await direct(who), who.role).toBe(0);
    expect(await direct(RO)).toBe(3);
    // A draft has no PDF.
    const d0 = await as(DOC, (db) => createLetter(db, key(), v, tplVersion));
    expect(() => letterPdf({ ...l, state: "draft" })).toThrow();
    expect(await code(as(DOC, (db) => correctLetter(db, key(), d0.letterId, "Koreksi atas draf yang belum ditandatangani", "Alasan")))).toBe("ERR_VERSION_CONFLICT");
    expect(await code(as(DOCB2, (db) => getLetter(db, letterId)))).toBe("ERR_NOT_FOUND");
    expect((await as(RO, (db) => listLetters(db, { patientId: pid }))).letters.map((x) => x.id).sort()).toEqual([letterId, d0.letterId].sort());
    // Audit and events: no content; idempotency results hold ids only.
    const au = await audits(letterId);
    expect(au.map((r) => [r.action, r.reason_code])).toEqual(expect.arrayContaining([["sign", "letter_created"], ["sign", "letter_saved"], ["sign", "letter_signed"],
      ["sign", "letter_corrected"], ["clinical_read", "letter_viewed"]]));
    expect(au.every((r) => r.reason === null)).toBe(true);
    const ev = (await h.admin.query(`select type, payload from domain_events where aggregate_id = $1 order by occurred_at, id`, [letterId])).rows;
    expect(ev.map((e) => e.type)).toEqual(["LetterSigned", "LetterCorrected"]);
    expect(JSON.stringify(ev)).not.toMatch(/rahasia|kemerahan|istirahat/i);
    const idem = (await h.admin.query(`select result::text as r from idempotency_records where command like 'letter_%' or command like 'template_%'`)).rows;
    expect(idem.every((r) => (r.r ?? "").length < 120)).toBe(true);
    expect(JSON.stringify(idem)).not.toMatch(/rahasia|istirahat/i);
  });

  it("HYG-AUDIT-90 (0191): only the draft the page showed is signed; a stale version is refused, the current one signs", async () => {
    const v = await visit(A, await patient(A));
    const { letterId } = await as(DOC, (db) => createLetter(db, key(), v, tplVersion));
    const l = await as(DOC, (db) => getLetter(db, letterId));
    await as(DOC, (db) => saveLetter(db, key(), letterId, `${l.body}\nDiubah dari tab lain.`));
    expect(await reason(as(DOC, (db) => signLetter(db, key(), letterId, STEP, l.updated_at)))).toBe("stale_version");
    expect(await code(as(DOC, (db) => signLetter(db, key(), letterId, STEP, l.updated_at)))).toBe("ERR_VERSION_CONFLICT");
    const now = await as(DOC, (db) => getLetter(db, letterId));
    expect([now.state, now.versions.length]).toEqual(["draft", 0]);
    expect(await code(as(DOC2, (db) => signLetter(db, key(), letterId, STEP, l.updated_at)))).toBe(await code(as(DOC2, (db) => signLetter(db, key(), letterId, STEP))));
    expect(await code(as(BDOC, (db) => signLetter(db, key(), letterId, STEP, now.updated_at)))).toBe("ERR_NOT_FOUND"); // another tenant
    expect(await code(as(DOCB2, (db) => signLetter(db, key(), letterId, STEP, now.updated_at)))).toBe("ERR_NOT_FOUND"); // another branch
    expect(await code(as(DOC, (db) => db.query(`select letter_sign($1, null::timestamptz)`, [letterId])))).toBe("raw:22023");
    const k = key();
    const { versionId } = await as(DOC, (db) => signLetter(db, k, letterId, STEP, now.updated_at));
    expect(await as(DOC, (db) => signLetter(db, k, letterId, STEP, now.updated_at))).toEqual({ versionId, replayed: true });
    expect((await as(DOC, (db) => signLetter(db, key(), letterId, STEP, now.updated_at))).versionId).toBe(versionId);
    expect(await reason(as(DOC, (db) => signLetter(db, key(), letterId, STEP, l.updated_at)))).toBe("stale_version"); // also once signed
    expect((await as(DOC, (db) => getLetter(db, letterId))).body).toContain("Diubah dari tab lain.");
  });

  it("AU-clinical-10 (0580): a letter of 60 days ago is found by its patient and by a period; a doctor's period holds the own letters; other branch, clinic and roles are refused", async () => {
    const pid = await patient(A, "Pasien Surat Lama");
    const v = await visit(A, pid);
    const { letterId } = await as(DOC, (db) => createLetter(db, key(), v, tplVersion));
    await as(DOC, (db) => signLetter(db, key(), letterId, STEP));
    await h.admin.query(`alter table medical_letters disable trigger medical_letters_guard`);
    await h.admin.query(`update medical_letters set created_at = created_at - interval '60 days', signed_at = signed_at - interval '60 days' where id = $1`, [letterId]);
    await h.admin.query(`alter table medical_letters enable always trigger medical_letters_guard`);
    const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
    const ids = (r: { letters: { id: string }[] }) => r.letters.map((l) => l.id);
    const between = (p: P, from = day(61), to = day(59)) => as(p, (db) => lettersBetween(db, from, to));
    expect(ids(await as(DOC, (db) => listLetters(db)))).not.toContain(letterId); // the default list is 30 days
    for (const who of [DOC, DOC2, FH, RO]) expect(ids(await as(who, (db) => listLetters(db, { patientId: pid }))), who.role).toEqual([letterId]);
    for (const who of [DOC, FH, RO]) expect(ids(await between(who)), who.role).toEqual([letterId]);
    expect(ids(await between(FH, day(60), day(60)))).toEqual([letterId]); // both days count
    expect(ids(await between(FH, day(59), day(31)))).toEqual([]);
    expect(ids(await between(DOC2))).toEqual([]); // as in the list of 30 days: the doctor's own
    expect((await as(DOC, (db) => getLetter(db, letterId))).state).toBe("signed");
    expect(ids(await between(DOCB2))).toEqual([]);
    expect(ids(await as(DOCB2, (db) => listLetters(db, { patientId: pid })))).toEqual([]);
    expect(await code(as(DOCB2, (db) => getLetter(db, letterId)))).toBe("ERR_NOT_FOUND");
    expect(ids(await between(BDOC))).toEqual([]);
    expect(ids(await as(BDOC, (db) => listLetters(db, { patientId: pid })))).toEqual([]);
    for (const who of [NUR, FO, MGR, OWN, AP]) expect(await code(between(who)), who.role).toBe("ERR_FORBIDDEN");
    expect(await code(between(FH, day(1), day(2)))).toBe("ERR_INVALID_INPUT");
  });

  it("HYG-AUDIT-90 (0191): a letter save that commits while the signature waits for the row is seen: the signature is refused", async () => {
    const v = await visit(A, await patient(A));
    const { letterId } = await as(DOC, (db) => createLetter(db, key(), v, tplVersion));
    const shown = (await as(DOC, (db) => getLetter(db, letterId))).updated_at;
    const holder = testPool({ connectionString: h.ownerUrl(), max: 1 });
    const c = await holder.connect();
    try {
      await c.query("begin");
      await c.query(`select set_config('app.tenant_id', $1, true)`, [A.tenantId]);
      expect((await c.query(`update medical_letters set body = body || ' Tersimpan lebih dulu.', updated_at = clock_timestamp() where id = $1`, [letterId])).rowCount).toBe(1);
      const sign = reason(as(DOC, (db) => signLetter(db, key(), letterId, STEP, shown)));
      await expect.poll(async () => (await h.admin.query(`select count(*)::int n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query like '%letter_sign%'`)).rows[0].n, { timeout: 10_000 }).toBeGreaterThan(0);
      await c.query("commit");
      expect(await sign).toBe("stale_version");
    } finally {
      await c.query("rollback").catch(() => {});
      c.release();
      await holder.end();
    }
    expect((await as(DOC, (db) => getLetter(db, letterId))).state).toBe("draft");
  });

  it("HYG-AUDIT-116 (0190): the PDF prints the signature in the branch's own time (a signature before 07:00 WIB; a WITA branch)", async () => {
    const v = await visit(A, await patient(A));
    const { letterId } = await as(DOC, (db) => createLetter(db, key(), v, tplVersion));
    await as(DOC, (db) => signLetter(db, key(), letterId, STEP));
    const line = async () => letterPdf(await as(DOC, (db) => getLetter(db, letterId))).toString("latin1").replace(/\) Tj[\s\S]*?\(/g, " ");
    await h.admin.query(`alter table medical_letters disable trigger medical_letters_guard`);
    try {
      await h.admin.query(`update medical_letters set signed_at = '2026-08-31T18:30:00Z' where id = $1`, [letterId]); // 1 September 01:30 WIB
    } finally {
      await h.admin.query(`alter table medical_letters enable always trigger medical_letters_guard`);
    }
    expect(await line()).toMatch(/1 September 2026 pukul 01[.:]30 WIB/);
    expect(await line()).not.toContain("2026-08-31T18:30");
    await h.admin.query(`update branches set timezone = 'Asia/Makassar' where id = $1`, [A.b1]);
    try {
      expect(await line()).toMatch(/1 September 2026 pukul 02[.:]30 WITA/);
    } finally {
      await h.admin.query(`update branches set timezone = 'Asia/Jakarta' where id = $1`, [A.b1]);
    }
  });

  it("HYG-AUDIT-55 (0169, Pasal 30(6)): after 48 h a letter never changes; a pending late correction from before is only rejected or cancelled", async () => {
    const pid = await patient(A);
    const v = await visit(A, pid);
    const { letterId } = await as(DOC2, (db) => createLetter(db, key(), v, tplVersion));
    await as(DOC2, (db) => signLetter(db, key(), letterId, STEP));
    await age(letterId, 49);
    const body = (await as(DOC2, (db) => getLetter(db, letterId))).body;
    const refused = await as(DOC2, (db) => correctLetter(db, key(), letterId, `${body}\nTambahan terlambat.`, "Terlambat menambahkan")).then(() => "ok", (e) => `${e.code}:${e.reason}`);
    expect(refused).toBe("ERR_VERSION_CONFLICT:correction_window_closed");
    expect(await code(as(DOC2, (db) => db.query(`select letter_correct($1, $2, 'Lewat SQL langsung')`, [letterId, `${body}\nLewat SQL.`])))).not.toBe("ok");
    expect((await h.admin.query(`select count(*)::int c from approvals where subject_kind = 'letter_correction' and requested_by = $1`, [DOC2.staffId])).rows[0].c).toBe(0);
    expect((await as(DOC2, (db) => getLetter(db, letterId))).correctable_direct).toBe(false);
    // Pending ones requested before 0169 (seeded as 0075 wrote them): approve refused, reject and cancel close them.
    const legacy = async (text: string) => {
      const id = crypto.randomUUID();
      const l = (await h.admin.query(`select tenant_id, branch_id from medical_letters where id = $1`, [letterId])).rows[0];
      const approvalId = (await h.admin.query(
        `insert into approvals (tenant_id, branch_id, type, subject_kind, subject_id, state, requested_by, requested_as, request_reason)
         values ($1, $2, 'record_late_correction', 'letter_correction', $3, 'pending', $4, 'doctor', 'Terlambat') returning id`,
        [l.tenant_id, l.branch_id, id, DOC2.staffId])).rows[0].id as string;
      await h.admin.query(
        `insert into medical_letter_corrections (id, tenant_id, branch_id, letter_id, body, reason, approval_id, requested_by, requested_as)
         values ($1, $2, $3, $4, $5, 'Terlambat', $6, $7, 'doctor')`, [id, l.tenant_id, l.branch_id, letterId, `${body}\n${text}`, approvalId, DOC2.staffId]);
      return approvalId;
    };
    const a1 = await legacy("Satu.");
    expect((await as(DOC2, (db) => getLetter(db, letterId))).pending_correction).toBe(true);
    expect(await as(RO, (db) => shownSubject(db, "records_officer", a1))).toMatchObject({ facts: [], changes: [], impact: [expect.stringMatching(/hanya dapat ditolak/)], link: { href: `/templat/surat/${letterId}` } }); // 0196: the letter only, never its text
    expect(await code(as(RO, (db) => decideApproval(db, a1, true)))).toBe("ERR_VERSION_CONFLICT");
    expect((await h.admin.query(`select state from approvals where id = $1`, [a1])).rows[0].state).toBe("pending");
    await as(FH, (db) => decideApproval(db, a1, false, "Lewat 2x24 jam"));
    const a2 = await legacy("Dua.");
    await as(DOC2, (db) => cancelApproval(db, a2));
    const l = await as(RO, (db) => getLetter(db, letterId));
    expect(l.versions).toHaveLength(1);
    expect(l.body).toBe(body);
    expect((await h.admin.query(`select state from medical_letter_corrections where letter_id = $1 order by state`, [letterId])).rows.map((r) => r.state))
      .toEqual(["cancelled", "rejected"]);
    // The record trigger ignores letter corrections: rejecting the letter one leaves record rows alone, and a record exam
    // signed 49 h ago refuses correction too.
    expect((await h.admin.query(`select count(*)::int as n from record_corrections where approval_id = any($1::uuid[])`, [[a1, a2]])).rows[0].n).toBe(0);
    const ev = await visit(A, await patient(A));
    const { examId } = await as(DOC2, (db) => openExam(db, key(), ev));
    await as(DOC2, (db) => saveExam(db, key(), examId, { subjective: "Keluhan awal" }));
    await as(DOC2, (db) => signRecord(db, key(), examId, STEP));
    await h.admin.query(`alter table examinations disable trigger examinations_guard`);
    try {
      await h.admin.query(`update examinations set signed_at = signed_at - interval '49 hours' where id = $1`, [examId]);
    } finally {
      await h.admin.query(`alter table examinations enable always trigger examinations_guard`);
    }
    expect(await code(as(DOC2, (db) => correctRecord(db, key(), examId, { subjective: "Keluhan dikoreksi" }, "Koreksi rekam medis")))).toBe("ERR_VERSION_CONFLICT");
  });
});

describe("templates: versions, placeholders, roles", () => {
  it("the fields the form offers per kind (templat/labels.ts FIELDS) are the database's", async () => {
    for (const [kind, f] of Object.entries(FIELDS)) {
      const t = await as(OWN, (db) => saveTemplate(db, key(), null, { kind: kind as "receipt", ...(kind === "letter" ? { letterType: "resume" as const } : {}),
        name: `Isian ${kind}`, body: f.allowed.map((k) => `{{${k}}}`).join("\n"), paper: "a4" }));
      const d = await as(OWN, (db) => getTemplate(db, t.templateId));
      expect({ kind, required: d.required, allowed: d.allowed }).toEqual({ kind, ...f });
      expect(f.allowed.filter((k) => !PLACEHOLDER_HINT[k])).toEqual([]);
      // the preview has a sample for every field of the receipt ("-" stands for a value nobody gave)
      if (kind === "receipt") expect(d.versions[0].preview.split("\n").map((line, i) => (line === "-" ? f.allowed[i] : null)).filter(Boolean)).toEqual(["klinik.npwp"]);
      await as(OWN, (db) => retireTemplate(db, key(), t.templateId));
    }
  });
  it("Simpan Versi publishes n+1, the used version stays; retire stops new letters; placeholders closed and required", async () => {
    const t = await as(AP, (db) => saveTemplate(db, key(), null, { kind: "letter", letterType: "rujukan", name: "Surat Rujukan", body: LETTER, paper: "a4" }));
    const pid = await patient(A);
    const v = await visit(A, pid);
    await as(DOC, (db) => createLetter(db, key(), v, t.versionId));
    const t2 = await as(AP, (db) => saveTemplate(db, key(), t.templateId, { body: `${LETTER}\nRujukan ke {{cabang.nama}}`, paper: "a4" }));
    const d = await as(AP, (db) => getTemplate(db, t.templateId));
    expect(d.versions.map((x) => [x.version, x.state, x.used])).toEqual([[2, "active", false], [1, "retired", true]]);
    expect(d.versions[1].body).toBe(LETTER);
    expect(d.writable).toBe(true);
    // The retired version cannot start a letter; the new one can.
    const v2 = await visit(A, await patient(A));
    expect(await code(as(DOC, (db) => createLetter(db, key(), v2, t.versionId)))).toBe("ERR_NOT_FOUND");
    await as(DOC, (db) => createLetter(db, key(), v2, t2.versionId));
    // Retire: no new letters; saving again refused.
    await as(OWN, (db) => retireTemplate(db, key(), t.templateId));
    expect((await as(AP, (db) => getTemplate(db, t.templateId))).versions.map((x) => x.state)).toEqual(["retired", "retired"]);
    expect(await reason(as(OWN, (db) => retireTemplate(db, key(), t.templateId)))).toBe("template_retired");
    expect(await reason(as(AP, (db) => saveTemplate(db, key(), t.templateId, { body: LETTER, paper: "a4" })))).toBe("template_retired");
    const v3 = await visit(A, await patient(A));
    expect(await code(as(DOC, (db) => createLetter(db, key(), v3, t2.versionId)))).toBe("ERR_NOT_FOUND");
    expect((await as(DOC, (db) => letterOptions(db, null))).templates.map((x) => x.version_id)).not.toContain(t2.versionId);
    // Placeholders.
    const save = (body: string, kind: "letter" | "receipt" | "consent" | "legal" = "letter", paper: "a4" | "80mm" | "58mm" = "a4", name = "Templat Uji") =>
      as(AP, (db) => saveTemplate(db, key(), null, { kind, ...(kind === "letter" ? { letterType: "resume" as const } : {}), name, body, paper }));
    expect(await reason(save(LETTER.replace("{{dokter.sip}}", "")))).toBe("missing_placeholder");
    expect(await reason(save(`${LETTER} {{pasien.nik}}`))).toBe("unknown_placeholder");
    expect(await reason(save(`${LETTER} {pasien.nama}`))).toBe("malformed_placeholder");
    expect(await reason(save(`${LETTER} {{ pasien.nama }}`))).toBe("malformed_placeholder");
    expect(await reason(save(`${LETTER} RM-000123`))).toBe("patient_data_in_template");
    expect(await reason(save(`${LETTER} NIK 3174012345678901`))).toBe("patient_data_in_template");
    expect(await reason(save(LETTER, "letter", "a4", "Surat rm-000123"))).toBe("patient_data_in_template");
    // Not patient data: phone numbers, dates, NIB (13 digits).
    await save(`${LETTER}\nTelp 081234567890 · 2026-11-10 · NIB 1234567890123`);
    expect(await reason(save(LETTER, "letter", "80mm"))).toBe("paper");
    const receipt = "{{klinik.nama}} {{cabang.alamat}} NPWP {{klinik.npwp}} No {{struk.nomor}} {{tanggal}} {{struk.baris}} Total {{struk.total}}";
    const rc = await save(receipt, "receipt", "58mm", "Struk Kasir");
    // A receipt version cannot start a letter.
    expect(await code(as(DOC, (db) => createLetter(db, key(), v3, rc.versionId)))).toBe("ERR_NOT_FOUND");
    expect(await reason(save(`${receipt} {{dokter.sip}}`, "receipt", "80mm"))).toBe("unknown_placeholder");
    const legal = "Kebijakan privasi {{klinik.nama}} dikelola bersama {{vendor.nama}} per {{tanggal}}.";
    const lg = await save(legal, "legal", "a4", "Kebijakan Privasi");
    // Preview: synthetic samples, never patient rows; vendor placeholders marked.
    const pv = (await as(AP, (db) => getTemplate(db, lg.templateId))).versions[0].preview;
    expect(pv).toContain("PT Klinik Surat Sintetis");
    expect(pv).not.toContain("{{");
    const lp = (await as(FH, (db) => getTemplate(db, tplId))).versions[0].preview;
    expect(lp).toContain("Pasien Contoh (RM-CONTOH)");
    expect(lp).not.toMatch(/Pasien Rahasia/);
  });

  it("roles: owner and admin pusat every kind; facility head consent and letter; doctor reads letter templates only", async () => {
    const receipt = "{{klinik.nama}} {{cabang.alamat}} NPWP {{klinik.npwp}} No {{struk.nomor}} {{tanggal}} {{struk.baris}} Total {{struk.total}}";
    const r = await as(OWN, (db) => saveTemplate(db, key(), null, { kind: "receipt", name: "Struk Pemilik", body: receipt, paper: "80mm" }));
    expect(await code(as(FH, (db) => saveTemplate(db, key(), null, { kind: "receipt", name: "Struk FH", body: receipt, paper: "80mm" })))).toBe("ERR_FORBIDDEN");
    expect(await code(as(FH, (db) => saveTemplate(db, key(), r.templateId, { body: receipt, paper: "80mm" })))).toBe("ERR_FORBIDDEN");
    expect(await code(as(FH, (db) => getTemplate(db, r.templateId)))).toBe("ERR_NOT_FOUND");
    for (const who of [DOC, NUR, FO, MGR, RO]) {
      expect(await code(as(who, (db) => saveTemplate(db, key(), null, { kind: "letter", letterType: "resume", name: "Coba", body: LETTER, paper: "a4" }))), who.role).toBe("ERR_FORBIDDEN");
    }
    const kinds = async (who: P) => [...new Set((await as(who, (db) => listTemplates(db, null))).templates.map((x) => x.kind))].sort();
    expect(await kinds(OWN)).toEqual(expect.arrayContaining(["letter", "receipt"]));
    expect(await kinds(FH)).not.toContain("receipt");
    expect(await kinds(DOC)).toEqual(["letter"]);
    expect(await code(as(DOC, (db) => getTemplate(db, r.templateId)))).toBe("ERR_NOT_FOUND");
    expect((await as(DOC, (db) => getTemplate(db, tplId))).writable).toBe(false);
    for (const who of [NUR, FO, MGR, RO]) expect(await code(as(who, (db) => listTemplates(db, null))), who.role).toBe("ERR_FORBIDDEN");
    // Direct reads through RLS follow the same kinds.
    const direct = (who: P) => as(who, async (db) => (await db.query(`select count(*)::int as n from document_template_versions v where v.template_id = $1`, [r.templateId])).rows[0].n as number);
    expect([await direct(OWN), await direct(AP), await direct(FH), await direct(DOC), await direct(NUR)]).toEqual([1, 1, 0, 0, 0]);
  });
});

describe("letters: authorship, examination, options, readers", () => {
  it("the examining doctor writes the letter; without an examination any doctor of the branch; '-' when no SIP", async () => {
    const pid = await patient(A);
    const v = await visit(A, pid);
    const { examId } = await as(DOC, (db) => openExam(db, key(), v));
    expect(examId).toBeTruthy();
    expect(await reason(as(DOC2, (db) => createLetter(db, key(), v, tplVersion)))).toMatch(/only the examining doctor/);
    const opts = await as(DOC2, (db) => letterOptions(db, v));
    expect(opts.visits[0]).toMatchObject({ visit_id: v, examined_by_other: true });
    const v2 = await visit(A, await patient(A));
    const { letterId } = await as(DOC2, (db) => createLetter(db, key(), v2, tplVersion));
    const l = await as(DOC2, (db) => getLetter(db, letterId));
    expect(l.body).toContain("SIP -");
    expect(l.body).toContain("Keluhan: -");
    // Only its author changes it; another doctor reads it.
    expect(await reason(as(DOC, (db) => saveLetter(db, key(), letterId, "Isi yang diubah dokter lain")))).toMatch(/only the doctor who wrote/);
    expect(await code(as(DOC, (db) => signLetter(db, key(), letterId, STEP)))).toBe("ERR_FORBIDDEN");
    expect((await as(DOC, (db) => getLetter(db, letterId))).own).toBe(false);
    // Other branch, roles, unresolved placeholders, closed visits.
    expect(await code(as(DOCB2, (db) => createLetter(db, key(), v2, tplVersion)))).toBe("ERR_NOT_FOUND");
    for (const who of [NUR, FH, RO, FO]) expect(await code(as(who, (db) => createLetter(db, key(), v2, tplVersion))), who.role).toBe("ERR_FORBIDDEN");
    expect(await reason(as(DOC2, (db) => saveLetter(db, key(), letterId, "Isi dengan {{pasien.nama}} tersisa")))).toBe("unresolved_placeholder");
    const v3 = (await h.admin.query(
      `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, now() - interval '3 days') returning id`,
      [A.tenantId, A.b1, await patient(A), FO.staffId])).rows[0].id as string;
    await h.admin.query(`update visits set closed_at = now() - interval '2 days', closed_by = checked_in_by where id = $1`, [v3]);
    expect(await reason(as(DOC, (db) => createLetter(db, key(), v3, tplVersion)))).toBe("visit_closed");
    // Lists: the doctor's own recent letters; the visit's letters.
    expect((await as(DOC2, (db) => listLetters(db))).letters.map((x) => x.id)).toContain(letterId);
    expect((await as(DOC, (db) => listLetters(db))).letters.map((x) => x.id)).not.toContain(letterId);
    expect((await as(DOC, (db) => listLetters(db, { visitId: v2 }))).letters.map((x) => x.id)).toEqual([letterId]);
    // Second factor required at signing.
    const noTotp = await person(A, "doctor", A.b1);
    await h.admin.query(`update auth_user set two_factor_enabled = false where id = $1`, [noTotp.acc]);
    const v4 = await visit(A, await patient(A));
    const nl = await as(noTotp, (db) => createLetter(db, key(), v4, tplVersion));
    expect(await reason(as(noTotp, (db) => signLetter(db, key(), nl.letterId, STEP)))).toBe("second_factor_required");
  });

  it("0667: a cancelled arrival gets no letter and is not offered, also when it is named", async () => {
    const v = await visit(A, await patient(A, "Pasien Salah Datang"));
    const real = await visit(A, await patient(A, "Pasien Benar Datang"));
    const offered = async (named: string | null) => { const o = await as(DOC, (db) => letterOptions(db, named)); return [...o.visits, ...o.earlier].map((x) => x.visit_id); };
    expect(await offered(null)).toContain(v);
    await as(FO, (db) => cancelArrival(db, key(), v, "wrong_patient"));
    expect(await reason(as(DOC, (db) => createLetter(db, key(), v, tplVersion)))).toBe("arrival_cancelled");
    expect((await h.admin.query(`select count(*)::int as n from medical_letters where visit_id = $1`, [v])).rows[0].n).toBe(0);
    expect(await offered(null)).not.toContain(v);
    expect(await offered(null)).toContain(real);
    expect(await offered(v)).toEqual([]);
    // Who may not see the visit is told nothing about it.
    expect(await code(as(BDOC, (db) => createLetter(db, key(), v, tplVersion)))).toBe("ERR_NOT_FOUND");
  });

  it("0663: after the day of the visit only the examining doctor writes a letter; body carries today's date and names the visit date", async () => {
    const pOld = await patient(A, "Pasien Kunjungan Lalu");
    const vOld = (await h.admin.query(
      `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, now() - interval '3 days') returning id`,
      [A.tenantId, A.b1, pOld, FO.staffId])).rows[0].id as string;
    const { examId } = await as(DOC, (db) => openExam(db, key(), vOld));
    await as(DOC, (db) => saveExam(db, key(), examId, { subjective: "Kontrol pascatindakan" }));
    await h.admin.query(`update visits set closed_at = now() - interval '2 days', closed_by = checked_in_by where id = $1`, [vOld]);
    const dates = (await h.admin.query(
      `select to_char((clock_timestamp() at time zone 'Asia/Jakarta')::date, 'DD-MM-YYYY') as today,
              to_char((checked_in_at at time zone 'Asia/Jakarta')::date, 'DD-MM-YYYY') as vday
         from visits where id = $1`, [vOld])).rows[0] as { today: string; vday: string };
    // Template without {{kunjungan.tanggal}}: body holds today's date for {{tanggal}} and appends "Tanggal kunjungan: DD-MM-YYYY".
    const { letterId: l1 } = await as(DOC, (db) => createLetter(db, key(), vOld, tplVersion));
    const body1 = (await as(DOC, (db) => getLetter(db, l1))).body;
    expect(body1).toContain(`Tanggal ${dates.today}`);
    expect(body1.endsWith(`\n\nTanggal kunjungan: ${dates.vday}`)).toBe(true);
    // Template that already names {{kunjungan.tanggal}}: fills both dates, does not append the extra line.
    const withVisitDay = await as(FH, (db) => saveTemplate(db, key(), null, {
      kind: "letter", letterType: "surat_keterangan", name: "Surat Dengan Tanggal Kunjungan",
      body: `${LETTER}\nDatang pada {{kunjungan.tanggal}}.`, paper: "a4",
    }));
    const { letterId: l2 } = await as(DOC, (db) => createLetter(db, key(), vOld, withVisitDay.versionId));
    const body2 = (await as(DOC, (db) => getLetter(db, l2))).body;
    expect(body2).toContain(`Tanggal ${dates.today}`);
    expect(body2).toContain(`Datang pada ${dates.vday}.`);
    expect(body2).not.toContain("Tanggal kunjungan:");
    // A visit of today never gets the appended line, even with a template without {{kunjungan.tanggal}}.
    const vToday = await visit(A, await patient(A));
    const { letterId: lToday } = await as(DOC, (db) => createLetter(db, key(), vToday, tplVersion));
    expect((await as(DOC, (db) => getLetter(db, lToday))).body).not.toContain("Tanggal kunjungan:");
    // Another doctor at the same branch is refused; a doctor at another branch gets ERR_NOT_FOUND.
    expect(await reason(as(DOC2, (db) => createLetter(db, key(), vOld, tplVersion)))).toMatch(/only the examining doctor/);
    expect(await code(as(DOCB2, (db) => createLetter(db, key(), vOld, tplVersion)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BDOC, (db) => createLetter(db, key(), vOld, tplVersion)))).toBe("ERR_NOT_FOUND");
    for (const who of [DOCB2, BDOC]) expect((await as(who, (db) => letterOptions(db, vOld))).earlier).toEqual([]);
    // letterOptions: old visit appears in earlier (not visits) for DOC, absent for DOC2.
    const optsDoc = await as(DOC, (db) => letterOptions(db, null));
    expect(optsDoc.visits.map((x) => x.visit_id)).not.toContain(vOld);
    expect(optsDoc.earlier.map((x) => x.visit_id)).toContain(vOld);
    const optsDoc2 = await as(DOC2, (db) => letterOptions(db, null));
    expect(optsDoc2.earlier.map((x) => x.visit_id)).not.toContain(vOld);
    // A visit of 40 days ago: absent without p_visit, present in earlier when named.
    const v40 = (await h.admin.query(
      `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, now() - interval '40 days') returning id`,
      [A.tenantId, A.b1, await patient(A, "Pasien Empat Puluh Hari"), FO.staffId])).rows[0].id as string;
    await as(DOC, (db) => openExam(db, key(), v40));
    await h.admin.query(`update visits set closed_at = now() - interval '39 days', closed_by = checked_in_by where id = $1`, [v40]);
    expect((await as(DOC, (db) => letterOptions(db, null))).earlier.map((x) => x.visit_id)).not.toContain(v40);
    expect((await as(DOC, (db) => letterOptions(db, v40))).earlier.map((x) => x.visit_id)).toEqual([v40]);
    await as(FH, (db) => retireTemplate(db, key(), withVisitDay.templateId));
  });

  it("the active branch binds: a doctor of two branches, SIP of the branch only and verified; template reads need the role at the branch", async () => {
    const both = await person(A, "doctor", A.b1, A.b2);
    // SIP verified at b2 only, and a pending one at b1: neither fills b1's letter.
    await sip(A, both, A.b2, "SIP-B2-ONLY");
    await h.admin.query(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
                         values ($1, $2, 'sip', 'SIP-PENDING-B1', 'Dinas Kesehatan', 'dokter', $3, '2024-01-01', '2099-12-31', $4)`, [A.tenantId, both.staffId, A.b1, OWN.staffId]);
    const v = await visit(A, await patient(A));
    const { letterId } = await as(both, (db) => createLetter(db, key(), v, tplVersion));
    const l = await as(both, (db) => getLetter(db, letterId));
    expect(l.body).toContain("SIP -");
    // Acting at b2 (b1 still allowed in the session): b1's letter is neither read nor changed.
    const atB2 = await resolveContext(app, both.acc, { tenantId: A.tenantId, actingRole: "doctor", activeBranchId: A.b2 });
    const wide = { ...atB2, allowedBranchIds: [A.b2, A.b1] };
    expect(await code(withTenantContext(app, wide, (db) => getLetter(db, letterId)))).toBe("ERR_NOT_FOUND");
    expect(await code(withTenantContext(app, wide, (db) => saveLetter(db, key(), letterId, "Isi diubah dari cabang lain")))).toBe("ERR_NOT_FOUND");
    // Template reads by RLS need the acting role at the active branch, not at another branch the staff still holds.
    const two = await person(A, "doctor", A.b1, A.b2);
    const twoB2 = await resolveContext(app, two.acc, { tenantId: A.tenantId, actingRole: "doctor", activeBranchId: A.b2 });
    const readTpl = () => withTenantContext(app, twoB2, async (db) => (await db.query(`select count(*)::int as n from document_templates where id = $1`, [tplId])).rows[0].n as number);
    expect(await readTpl()).toBe(1);
    await h.admin.query(`delete from staff_branches where staff_id = $1 and branch_id = $2`, [two.staffId, A.b2]);
    expect(await readTpl()).toBe(0);
    // A stale session with no branch role left reads nothing.
    const gone = await person(A, "doctor", A.b2);
    const goneCtx = await resolveContext(app, gone.acc, { tenantId: A.tenantId, actingRole: "doctor", activeBranchId: A.b2 });
    await h.admin.query(`delete from staff_branches where staff_id = $1`, [gone.staffId]);
    expect(await withTenantContext(app, goneCtx, async (db) => (await db.query(`select count(*)::int as n from document_templates where id = $1`, [tplId])).rows[0].n)).toBe(0);
    // A closed tenant has neither configuration nor clinical_read: a request that was under way is refused, and nobody of it comes in any more (0458).
    const before = await resolveContext(app, AP.acc, { tenantId: A.tenantId, actingRole: AP.role, activeBranchId: AP.branch });
    await h.admin.query(`update tenants_registry set lifecycle_state = 'closed' where id = $1`, [A.tenantId]);
    try {
      expect(await code(withTenantContext(app, before, (db) => listTemplates(db, null)))).toBe("ERR_TENANT_SUSPENDED");
      await expect(as(AP, (db) => listTemplates(db, null))).rejects.toThrow("no active membership");
    } finally {
      await h.admin.query(`update tenants_registry set lifecycle_state = 'live' where id = $1`, [A.tenantId]);
    }
  });

  it("exit: letters read, never written; onboarding: templates configured", async () => {
    const pid = await patient(A);
    const v = await visit(A, pid);
    const { letterId } = await as(DOC, (db) => createLetter(db, key(), v, tplVersion));
    await h.admin.query(`update tenants_registry set lifecycle_state = 'exit' where id = $1`, [A.tenantId]);
    try {
      expect((await as(RO, (db) => getLetter(db, letterId))).state).toBe("draft");
      expect(await code(as(DOC, (db) => saveLetter(db, key(), letterId, "Isi saat keluar layanan")))).toBe("ERR_TENANT_SUSPENDED");
      expect(await code(as(DOC, (db) => createLetter(db, key(), v, tplVersion)))).toBe("ERR_TENANT_SUSPENDED");
      expect(await code(as(AP, (db) => saveTemplate(db, key(), tplId, { body: LETTER, paper: "a4" })))).toBe("ERR_TENANT_SUSPENDED");
    } finally {
      await h.admin.query(`update tenants_registry set lifecycle_state = 'live' where id = $1`, [A.tenantId]);
    }
    const on = await tenant("onboarding");
    const ap = await person(on, "admin_pusat");
    const t = await as(ap, (db) => saveTemplate(db, key(), null, { kind: "letter", letterType: "resume", name: "Resume Medis", body: LETTER, paper: "a4" }));
    expect((await as(ap, (db) => listTemplates(db, "letter"))).templates.map((x) => x.id)).toEqual([t.templateId]);
  });
});

describe("guards, helpers, support classes, cross-tenant", () => {
  it("nothing deleted; versions fixed; used_at set once; retire one way; letters frozen after signing; triggers always", async () => {
    const t = await as(AP, (db) => saveTemplate(db, key(), null, { kind: "letter", letterType: "resume", name: "Resume Guard", body: LETTER, paper: "a4" }));
    await expect(h.admin.query(`delete from document_templates where id = $1`, [t.templateId])).rejects.toThrow(/never deleted/);
    await expect(h.admin.query(`update document_template_versions set body = body || ' x' where id = $1`, [t.versionId])).rejects.toThrow(/fixed once saved/);
    await expect(h.admin.query(`update document_template_versions set state = state where id = $1`, [t.versionId])).rejects.toThrow(/fixed once saved/);
    await h.admin.query(`update document_template_versions set used_at = now() where id = $1`, [t.versionId]);
    await expect(h.admin.query(`update document_template_versions set used_at = now() + interval '1 day' where id = $1`, [t.versionId])).rejects.toThrow(/fixed once saved/);
    await h.admin.query(`update document_template_versions set state = 'retired' where id = $1`, [t.versionId]);
    await expect(h.admin.query(`update document_template_versions set state = 'active' where id = $1`, [t.versionId])).rejects.toThrow(/fixed once saved/);
    await expect(h.admin.query(`update document_templates set name = 'Ganti Nama' where id = $1`, [t.templateId])).rejects.toThrow(/only retires/);
    await expect(h.admin.query(`update document_templates set name = 'Ganti Nama', state = 'retired', retired_at = now(), retired_by = $2, retired_as = 'admin_pusat' where id = $1`,
      [t.templateId, AP.staffId])).rejects.toThrow(/only retires/);
    await expect(h.admin.query(
      `insert into document_template_versions (tenant_id, template_id, kind, version, body, paper, created_by, created_as, used_at) values ($1, $2, 'letter', 9, $3, 'a4', $4, 'admin_pusat', now())`,
      [A.tenantId, t.templateId, LETTER, AP.staffId])).rejects.toThrow(/first state/);
    const v = await visit(A, await patient(A));
    const { letterId } = await as(DOC, (db) => createLetter(db, key(), v, tplVersion));
    await expect(h.admin.query(`update medical_letters set author_id = $2 where id = $1`, [letterId, DOC2.staffId])).rejects.toThrow(/keeps its visit/);
    await expect(h.admin.query(`delete from medical_letters where id = $1`, [letterId])).rejects.toThrow(/never deleted/);
    for (const x of TABLES) await expect(h.admin.query(`truncate ${x} cascade`)).rejects.toThrow();
    // As migrated (read in beforeAll): every guard and the approval sync fire always, also for a replica session.
    expect(triggersAtStart.map((r) => `${r.tgname}:${r.tgenabled}`)).toHaveLength(11);
    expect(triggersAtStart.every((r) => r.tgenabled === "A"), JSON.stringify(triggersAtStart)).toBe(true);
  });

  it("support classes; helpers not executable; cross-tenant reads and writes nothing", async () => {
    const kinds = (await h.admin.query(`select table_name, support_class from support_object_kinds where table_name = any($1::text[]) order by 1`, [TABLES.map((x) => `public.${x}`)])).rows;
    expect(kinds.map((k) => `${k.table_name}:${k.support_class}`).sort()).toEqual([
      "public.document_template_versions:config", "public.document_templates:config", "public.medical_letter_corrections:never",
      "public.medical_letter_versions:never", "public.medical_letters:never"]);
    for (const f of ["documents_guard()", "template_placeholders(text)", "template_check(text,text,text)", "template_fill(text,jsonb)", "letter_values(uuid,uuid,uuid)",
      "letter_hash(text)", "letter_current(uuid,uuid)", "template_actor(text)", "letter_actor()", "letter_own(record,uuid)", "letter_body_ok(text)",
      "letter_write_version(medical_letters,text,text,uuid,text,uuid)", "letter_correction_sync()", "template_reader()", "letter_reader()", "letter_row(medical_letters)"]) {
      for (const r of ["clinic_app", "clinic_vendor", "clinic_operator"]) {
        expect((await h.admin.query(`select has_function_privilege($1, $2, 'execute') as ok`, [r, `public.${f}`])).rows[0].ok, `${r} ${f}`).toBe(false);
      }
    }
    const v = await visit(A, await patient(A));
    const { letterId } = await as(DOC, (db) => createLetter(db, key(), v, tplVersion));
    for (const x of TABLES) expect(await as(BDOC, async (db) => (await db.query(`select count(*)::int as n from ${x}`)).rows[0].n), x).toBe(0);
    expect(await as(BAP, async (db) => (await db.query(`select count(*)::int as n from document_templates`)).rows[0].n)).toBe(0);
    expect(await code(as(BAP, (db) => getTemplate(db, tplId)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BAP, (db) => saveTemplate(db, key(), tplId, { body: LETTER, paper: "a4" })))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BAP, (db) => retireTemplate(db, key(), tplId)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BDOC, (db) => createLetter(db, key(), v, tplVersion)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BDOC, (db) => getLetter(db, letterId)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BDOC, (db) => saveLetter(db, key(), letterId, "Isi lintas tenant")))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BDOC, (db) => signLetter(db, key(), letterId, STEP)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BDOC, (db) => correctLetter(db, key(), letterId, "Isi lintas tenant", "Alasan")))).toBe("ERR_NOT_FOUND");
    expect((await as(BDOC, (db) => listLetters(db, { visitId: v }))).letters).toEqual([]);
    expect((await as(BDOC, (db) => letterOptions(db, v))).visits).toEqual([]);
    expect((await as(BDOC, (db) => letterOptions(db, v))).earlier).toEqual([]);
  });

  it("0665: getLetter keeps the author's name of the signing day on a signed letter, and shows the new name on a draft or later signature", async () => {
    const doc = await person(A, "doctor", A.b1);
    await sip(A, doc, A.b1, `SIP-NAMA-${++n}`);
    const oldName = (await h.admin.query(`select display_name from staff where id = $1`, [doc.staffId])).rows[0].display_name as string;
    const v1 = await visit(A, await patient(A, "Pasien Surat Tetap"));
    const signed = await as(doc, (db) => createLetter(db, key(), v1, tplVersion));
    await as(doc, (db) => signLetter(db, key(), signed.letterId, STEP));
    const v2 = await visit(A, await patient(A, "Pasien Draf Baru"));
    const draft = await as(doc, (db) => createLetter(db, key(), v2, tplVersion));

    await as(OWN, (db) => setStaffName(db, doc.staffId, { seen: oldName, name: "dr. Nama Baru Surat", reason: "Perbaikan nama penulis surat" }));
    expect((await as(doc, (db) => getLetter(db, signed.letterId))).author_name).toBe(oldName);
    expect((await as(doc, (db) => getLetter(db, draft.letterId))).author_name).toBe("dr. Nama Baru Surat");

    await as(doc, (db) => signLetter(db, key(), draft.letterId, STEP));
    expect((await as(doc, (db) => getLetter(db, draft.letterId))).author_name).toBe("dr. Nama Baru Surat");
  });

  it("letterPdf keeps exact bytes without head, prepends head lines before title, and letterLines omits whole-line duplicates only", async () => {
    const v = await visit(A, await patient(A, "Pasien Surat Kop"));
    const { letterId } = await as(DOC, (db) => createLetter(db, key(), v, tplVersion));
    await as(DOC, (db) => signLetter(db, key(), letterId, STEP));
    const l = await as(DOC, (db) => getLetter(db, letterId));
    const plain = letterPdf(l);
    const legacy = renderPdf([
      { text: "SURAT KETERANGAN", bold: true },
      { text: "" },
      { text: l.body },
      { text: "" },
      { text: letterSignature(l) },
    ]);
    expect(plain.equals(legacy)).toBe(true);

    const withHead = letterPdf(l, ["Klinik Kop", "Kemang", "Telepon atau WhatsApp: +62 811-0000-0999"]).toString("latin1");
    expect(withHead.indexOf("Klinik Kop")).toBeGreaterThan(-1);
    expect(withHead.indexOf("Klinik Kop")).toBeLessThan(withHead.indexOf("SURAT KETERANGAN"));
    expect(withHead).toContain(l.body.split("\n")[0]);

    const head = { clinic: "Klinik Kop", legal: "PT Klinik Kop", branch: "Kemang", address: "Jl. Kemang Raya 1", phone: "+6281100000999" };
    expect(letterLines(head, "PT Klinik Kop\nKemang\nJl. Kemang Raya 1\nIsi surat")).toEqual({
      clinic: "Klinik Kop", legal: null, branch: null, address: null, phone: "+6281100000999",
    });
    expect(letterLines(head, "PT Klinik Kop\nJl. Kemang Raya 1\nIsi surat")).toEqual({
      clinic: "Klinik Kop", legal: null, branch: "Kemang", address: null, phone: "+6281100000999",
    });
  });

  it("the letterhead is the letter's own branch: at another branch or without one the letter does not open", async () => {
    await h.admin.query(`update branches set address = 'Jl. ' || name, whatsapp_number = case name when 'S1' then '+6281100000111' else '+6281100000222' end where tenant_id = $1`, [A.tenantId]);
    const both = await person(A, "doctor", A.b1, A.b2);
    const { letterId } = await as(DOC, async (db) => createLetter(db, key(), await visit(A, await patient(A, "Pasien Dua Cabang")), tplVersion));
    await as(DOC, (db) => signLetter(db, key(), letterId, STEP));
    const paper = async (branch: string | undefined) => {
      const ctx = { ...(await resolveContext(app, both.acc, { tenantId: A.tenantId, actingRole: "doctor", activeBranchId: A.b1 })), activeBranchId: branch };
      return withTenantContext(app, ctx, async (db) => ({ letter: await getLetter(db, letterId), head: await letterHead(db, ctx.activeBranchId!) }));
    };
    const { letter, head } = await paper(A.b1);
    expect(head).toEqual({ legal: "PT Klinik Surat Sintetis", branch: letter.branch_name, address: "Jl. S1", phone: "+6281100000111" });
    expect(await code(paper(A.b2))).toBe("ERR_NOT_FOUND");
    expect(await code(paper(undefined))).not.toBe("ok");
    // the letterhead of another clinic's branch is empty (row security)
    expect(await as(DOC, (db) => letterHead(db, B.b1))).toEqual({ legal: "", branch: "", address: null, phone: null });
  });
});
