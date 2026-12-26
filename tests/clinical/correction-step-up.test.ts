// DEC-145 (3) (owner 2026-12-02): correcting a signed examination record (Koreksi, D-03) and a signed letter needs the
// same TOTP step-up as signing (D-01, D-04): a current 6-digit code, or none within 5 minutes of this session's last
// step-up; the proof is verified inside the tenant transaction (verifyStepUp) before record_correct / letter_correct.
// Through the server actions against a real database; only the request layer is replaced (requestContext, appPool, and
// the auth factory's stepUp / freshStepUp answering with the HYG-026 test proof). freshStepUp is stubbed to honour the
// window the action asks for, so a 6-minute-old step-up is refused only because the action narrows it to 5 minutes
// (the factory's own default is 10). Cases: no step-up, a malformed or refused code, an unminted proof, a stale
// fresh step-up → refused and nothing written; a code or a fresh step-up → a new version; another tenant → refused.
// Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import type { ActingContext } from "../../src/modules/org/identity";
import { stepUpForTests } from "../support/step-up";

const GOOD = "246810"; // the code the stubbed factory accepts
const FAKE = "135790"; // a code for which the stub returns an object no factory minted
const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown, ageMs: null as number | null, asked: [] as (number | undefined)[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {} }) }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));
vi.mock("../../src/auth/instance", () => ({
  getAuth: async () => ({
    stepUp: async (_h: Headers, code: string) => (code === GOOD ? stepUpForTests() : code === FAKE ? Object.freeze({ verified: true }) : null),
    // The last TOTP step-up was io.ageMs ago; the proof is issued only inside the window the caller asks for.
    freshStepUp: async (_h: Headers, maxAgeMs = 10 * 60_000) => {
      io.asked.push(maxAgeMs);
      return io.ageMs !== null && io.ageMs <= maxAgeMs ? stepUpForTests() : null;
    },
  }),
}));

const { APP_GROUP_ROLE, withTenantContext } = await import("../../src/db/rls/context");
const { openAppPool } = await import("../../src/db/rls/pool");
const { openExam, saveExam } = await import("../../src/modules/clinical/exam/exam");
const { getRecord, signRecord } = await import("../../src/modules/clinical/records/records");
const { createLetter, getLetter, saveTemplate, signLetter } = await import("../../src/modules/documents/documents");
const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const { renderedContext, STALE_CONTEXT } = await import("../../src/modules/org/context/context");
const { createHarness, testPool } = await import("../rls/harness");
const exam = await import("../../src/app/(app)/pemeriksaan/actions");
const doc = await import("../../src/app/(app)/templat/actions");

process.env.DEPLOY_ENV = "local";

type T = { tenantId: string; b1: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch: string };
let h: Awaited<ReturnType<typeof createHarness>>;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
let A: T; let B: T;
let OWN: P; let DOC: P; let FH: P; let BDOC: P;
let tplVersion: string;
const STEP = stepUpForTests();
const REFUSED = "Masukkan kode autentikator 6 digit yang masih berlaku.";
const LETTER = `{{klinik.nama}}\nSURAT KETERANGAN\nTanggal {{tanggal}}\nYang bertanda tangan menerangkan bahwa {{pasien.nama}} ({{pasien.no_rm}}) telah diperiksa.\nKeluhan: {{pemeriksaan.keluhan}}\n{{dokter.nama}} — SIP {{dokter.sip}}`;

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Koreksi Sintetis', 'emkm')`, [tenantId]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'K1', 'K1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1 };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`kor${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Koreksi ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (role !== "owner") await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.b1 });
  return { acc, staffId, tenantId: t.tenantId, role, branch: t.b1 };
}
const ctxOf = async (p: P): Promise<ActingContext> => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.role === "owner" ? undefined : p.branch });
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await ctxOf(p), fn);
async function form(p: P, fields: Record<string, string>, stale = false): Promise<FormData> {
  io.rc = { kind: "ok", active: { context: await ctxOf(p) } };
  const c = renderedContext(await ctxOf(p));
  const f = new FormData();
  f.append("ctx_t", c.t); f.append("ctx_r", stale ? "owner" : c.r); f.append("ctx_b", c.b);
  f.append("key", crypto.randomUUID());
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
}
async function visit(t: T, by: P): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, "");
  const pid = (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Koreksi', '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
             $5, 'fo_cashier') returning id`,
    [t.tenantId, t.b1, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), by.staffId])).rows[0].id as string;
  return (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [t.tenantId, t.b1, pid, by.staffId])).rows[0].id as string;
}
// A signed examination by DOC (signed through the module with the test proof).
async function signedExam() {
  const v = await visit(A, DOC);
  const { examId } = await as(DOC, (db) => openExam(db, crypto.randomUUID(), v));
  await as(DOC, (db) => saveExam(db, crypto.randomUUID(), examId, { subjective: "Kemerahan di pipi", assessment: "Akne ringan" }));
  await as(DOC, (db) => signRecord(db, crypto.randomUUID(), examId, STEP));
  return { v, examId };
}
const versions = async (examId: string) => (await h.admin.query(`select count(*)::int c from record_versions where examination_id = $1`, [examId])).rows[0].c as number;
let seq = 0;
// `seen`: the version the page showed, the newest one unless a test says otherwise.
const correctExam = async (p: P, x: { v: string; examId: string }, code: string, seen?: number) =>
  exam.correctAction({}, await form(p, { visit: x.v, exam: x.examId, seen: String(seen ?? await versions(x.examId)), subjective: `Kemerahan dikoreksi ${++seq}`, assessment: "Akne ringan", reason: "Salah tulis keluhan", totp_code: code }));

// A signed letter by DOC.
async function signedLetter() {
  const v = await visit(A, DOC);
  const { examId } = await as(DOC, (db) => openExam(db, crypto.randomUUID(), v));
  await as(DOC, (db) => saveExam(db, crypto.randomUUID(), examId, { subjective: "Kemerahan di pipi" }));
  const { letterId } = await as(DOC, (db) => createLetter(db, crypto.randomUUID(), v, tplVersion));
  await as(DOC, (db) => signLetter(db, crypto.randomUUID(), letterId, STEP));
  return letterId;
}
const letterVersions = async (id: string) => (await h.admin.query(`select count(*)::int c from medical_letter_versions where letter_id = $1`, [id])).rows[0].c as number;
const correctLetter = async (p: P, letterId: string, code: string, seen?: number) => {
  const body = (await as(DOC, (db) => getLetter(db, letterId))).body;
  return doc.correctLetterAction({}, await form(p, { letter: letterId, seen: String(seen ?? await letterVersions(letterId)), body: `${body}\nKoreksi ${++seq}.`, reason: "Salah tulis", totp_code: code }));
};

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.pool = app;
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner");
  DOC = await person(A, "doctor");
  FH = await person(A, "facility_head");
  BDOC = await person(B, "doctor");
  // DOC's verified STR and SIP at K1 (the letter template's {{dokter.sip}}).
  for (const [kind, b, exp] of [["str", null, null], ["sip", A.b1, "2099-12-31"]] as const) {
    const id = (await h.admin.query(
      `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`,
      [A.tenantId, DOC.staffId, kind, `${kind.toUpperCase()}-KOR-${++n}`, b, exp, OWN.staffId])).rows[0].id as string;
    await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, FH.staffId]);
  }
  tplVersion = (await as(FH, (db) => saveTemplate(db, crypto.randomUUID(), null, { kind: "letter", letterType: "surat_keterangan", name: "Surat Keterangan Koreksi", body: LETTER, paper: "a4" }))).versionId;
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});
beforeEach(() => {
  io.ageMs = null;
  io.asked = [];
});

describe("DEC-145 (3): Koreksi of a signed examination record needs the TOTP step-up", () => {
  it("refuses without a step-up, with a malformed or refused code, and with an unminted proof; nothing is written", async () => {
    const x = await signedExam();
    for (const c of ["", "12ab56", "000000", FAKE]) expect(await correctExam(DOC, x, c), `code "${c}"`).toMatchObject({ error: REFUSED });
    expect(await versions(x.examId)).toBe(1);
  });

  it("a current code corrects: a new version; the signed original stays readable", async () => {
    const x = await signedExam();
    expect(await correctExam(DOC, x, GOOD)).toMatchObject({ ok: expect.stringMatching(/^Koreksi tersimpan sebagai versi baru/) });
    const r = await as(DOC, (db) => getRecord(db, x.examId));
    expect(r.versions.map((v) => v.kind)).toEqual(expect.arrayContaining(["original", "correction"]));
    expect(r.current.subjective).toMatch(/^Kemerahan dikoreksi/);
  });

  it("a page that shows an older version cannot put its old text back: refused, also when both are sent at once, and the first correction stays", async () => {
    const x = await signedExam();
    expect(await correctExam(DOC, x, GOOD, 1)).toMatchObject({ ok: expect.any(String) });
    const first = (await as(DOC, (db) => getRecord(db, x.examId))).current.subjective;
    expect(await correctExam(DOC, x, GOOD, 1)).toMatchObject({ error: expect.stringMatching(/berubah sejak halaman ini dibuka/) });
    expect((await as(DOC, (db) => getRecord(db, x.examId))).current.subjective).toBe(first);
    const both = await Promise.all([correctExam(DOC, x, GOOD, 2), correctExam(DOC, x, GOOD, 2)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(await versions(x.examId)).toBe(3);
  });

  it("a fresh step-up corrects within 5 minutes; one 6 minutes old is refused (the action narrows the window to 5)", async () => {
    const x = await signedExam();
    io.ageMs = 4 * 60_000;
    expect(await correctExam(DOC, x, "")).toMatchObject({ ok: expect.any(String) });
    expect(await versions(x.examId)).toBe(2);
    io.ageMs = 6 * 60_000;
    expect(await correctExam(DOC, x, "")).toMatchObject({ error: REFUSED });
    expect(await versions(x.examId)).toBe(2);
    expect(io.asked.every((m) => m === 5 * 60_000)).toBe(true);
  });

  it("another tenant's doctor, even with a current code, cannot correct the record", async () => {
    const x = await signedExam();
    const r = await correctExam(BDOC, x, GOOD);
    expect(r.error).toBeTruthy();
    expect(r.ok).toBeUndefined();
    expect(await versions(x.examId)).toBe(1);
  });
});

// HYG-AUDIT-55 (0169, Permenkes 24/2022 Pasal 30(6)): after 2x24 h Koreksi is refused with its own copy; Tambah Adendum takes the
// same step-up, writes one addendum per key (a resend with the same key replays) and never changes the record.
async function ageExam(examId: string, hours: number) {
  await h.admin.query(`alter table examinations disable trigger examinations_guard`);
  try {
    await h.admin.query(`update examinations set signed_at = signed_at - make_interval(hours => $2) where id = $1`, [examId, hours]);
  } finally {
    await h.admin.query(`alter table examinations enable always trigger examinations_guard`);
  }
}
const addenda = async (examId: string) => (await h.admin.query(`select count(*)::int c from record_addenda where examination_id = $1`, [examId])).rows[0].c as number;
const addendumForm = (p: P, x: { v: string; examId: string }, code: string, extra: Record<string, string> = {}) =>
  form(p, { visit: x.v, exam: x.examId, body: "Kode diagnosis yang tepat L70.1.", reason: "Kode ICD-10 keliru", totp_code: code, ...extra });

describe("HYG-AUDIT-55: after 2x24 h only a signed addendum", () => {
  it("Koreksi after 50 h is refused with the addendum copy; nothing is written", async () => {
    const x = await signedExam();
    await ageExam(x.examId, 50);
    expect(await correctExam(DOC, x, GOOD)).toMatchObject({ error: expect.stringMatching(/^Lewat 2×24 jam sejak ditandatangani, isi klinis tidak dapat diubah/) });
    expect(await versions(x.examId)).toBe(1);
  });

  it("Tambah Adendum refuses without a valid step-up; a current code adds one; the same key replays; the record is unchanged", async () => {
    const x = await signedExam();
    await ageExam(x.examId, 50);
    for (const c of ["", "12ab56", "000000", FAKE]) expect(await exam.addendumAction({}, await addendumForm(DOC, x, c)), `code "${c}"`).toMatchObject({ error: REFUSED });
    expect(await addenda(x.examId)).toBe(0);
    const f = await addendumForm(DOC, x, GOOD);
    expect(await exam.addendumAction({}, f)).toMatchObject({ ok: expect.stringMatching(/^Adendum tersimpan/), n: 1 });
    // A resend of the same form (same key) replays: still one addendum.
    expect(await exam.addendumAction({ n: 1 }, f)).toMatchObject({ ok: expect.stringMatching(/^Adendum tersimpan/) });
    expect(await addenda(x.examId)).toBe(1);
    expect(await versions(x.examId)).toBe(1);
    const r = await as(DOC, (db) => getRecord(db, x.examId));
    expect(r.addenda.map((a) => [a.body, a.reason])).toEqual([["Kode diagnosis yang tepat L70.1.", "Kode ICD-10 keliru"]]);
    expect(r.current.assessment).toBe("Akne ringan");
    // Input bounds before any step-up is asked.
    io.asked = [];
    expect(await exam.addendumAction({}, await addendumForm(DOC, x, "", { body: "ab" }))).toMatchObject({ error: "Tulis isi adendum, 3 sampai 2.000 huruf." });
    expect(await exam.addendumAction({}, await addendumForm(DOC, x, "", { reason: "ab" }))).toMatchObject({ error: "Tulis alasannya, 3 sampai 500 huruf." });
    expect(io.asked).toEqual([]);
  });

  it("another tenant's doctor, even with a current code, cannot add an addendum; a stale form is refused first", async () => {
    const x = await signedExam();
    await ageExam(x.examId, 50);
    const r = await exam.addendumAction({}, await addendumForm(BDOC, x, GOOD));
    expect(r.error).toBeTruthy();
    expect(r.ok).toBeUndefined();
    io.ageMs = 0;
    const stale = await form(DOC, { visit: x.v, exam: x.examId, body: "Isi basi sekali", reason: "Uji konteks", totp_code: GOOD }, true);
    expect(await exam.addendumAction({}, stale)).toMatchObject({ error: STALE_CONTEXT });
    expect(await addenda(x.examId)).toBe(0);
  });
});

describe("DEC-145 (3): Koreksi of a signed letter needs the TOTP step-up", () => {
  it("refuses without a step-up, with a malformed or refused code, and with an unminted proof; nothing is written", async () => {
    const id = await signedLetter();
    for (const c of ["", "12ab56", "000000", FAKE]) expect(await correctLetter(DOC, id, c), `code "${c}"`).toMatchObject({ error: REFUSED });
    expect(await letterVersions(id)).toBe(1);
  });

  it("a current code corrects: a new version", async () => {
    const id = await signedLetter();
    expect(await correctLetter(DOC, id, GOOD)).toMatchObject({ ok: "Koreksi tersimpan sebagai versi baru." });
    expect(await letterVersions(id)).toBe(2);
  });

  it("a page that shows an older version of the letter is refused", async () => {
    const id = await signedLetter();
    expect(await correctLetter(DOC, id, GOOD, 1)).toMatchObject({ ok: expect.any(String) });
    expect(await correctLetter(DOC, id, GOOD, 1)).toMatchObject({ error: expect.stringMatching(/berubah sejak halaman ini dibuka/) });
    expect(await letterVersions(id)).toBe(2);
  });

  it("a fresh step-up corrects within 5 minutes; one 6 minutes old is refused", async () => {
    const id = await signedLetter();
    io.ageMs = 4 * 60_000;
    expect(await correctLetter(DOC, id, "")).toMatchObject({ ok: expect.any(String) });
    io.ageMs = 6 * 60_000;
    expect(await correctLetter(DOC, id, "")).toMatchObject({ error: REFUSED });
    expect(await letterVersions(id)).toBe(2);
    expect(io.asked.every((m) => m === 5 * 60_000)).toBe(true);
  });

  it("another tenant's doctor, even with a current code, cannot correct the letter", async () => {
    const id = await signedLetter();
    const r = await correctLetter(BDOC, id, GOOD);
    expect(r.error).toBeTruthy();
    expect(r.ok).toBeUndefined();
    expect(await letterVersions(id)).toBe(1);
  });

  it("HYG-009 B2-1: a form from another context is refused as stale before any step-up is asked or anything written", async () => {
    // (tests/context/stale-context.test.ts covers the non-step-up actions; the step-up ones are checked here.)
    const x = await signedExam();
    const id = await signedLetter();
    io.ageMs = 0;
    const f1 = await form(DOC, { visit: x.v, exam: x.examId, subjective: "Basi", reason: "Uji konteks", totp_code: GOOD }, true);
    expect(await exam.correctAction({}, f1)).toMatchObject({ error: STALE_CONTEXT });
    const f2 = await form(DOC, { letter: id, body: "Isi surat basi sekali", reason: "Uji konteks", totp_code: "" }, true);
    expect(await doc.correctLetterAction({}, f2)).toMatchObject({ error: STALE_CONTEXT });
    expect(io.asked).toEqual([]);
    expect([await versions(x.examId), await letterVersions(id)]).toEqual([1, 1]);
  });

  it("signing a letter still takes the same step-up (shared helper)", async () => {
    const v = await visit(A, DOC);
    const { examId } = await as(DOC, (db) => openExam(db, crypto.randomUUID(), v));
    await as(DOC, (db) => saveExam(db, crypto.randomUUID(), examId, { subjective: "Kemerahan di pipi" }));
    const { letterId } = await as(DOC, (db) => createLetter(db, crypto.randomUUID(), v, tplVersion));
    const shown = (await as(DOC, (db) => getLetter(db, letterId))).updated_at;
    // HYG-AUDIT-90: a post without the version the page showed is refused, even with a good code.
    expect(await doc.signLetterAction({}, await form(DOC, { letter: letterId, totp_code: GOOD }))).toMatchObject({ error: "Isi berubah sejak halaman ini dibuka. Muat ulang untuk melihat versi terbaru." });
    expect(await doc.signLetterAction({}, await form(DOC, { letter: letterId, shown, totp_code: "" }))).toMatchObject({ error: REFUSED });
    expect(await doc.signLetterAction({}, await form(DOC, { letter: letterId, shown, totp_code: GOOD }))).toMatchObject({ ok: "Surat ditandatangani dan terkunci." });
  });
});
