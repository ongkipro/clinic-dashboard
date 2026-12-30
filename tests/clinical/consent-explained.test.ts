// P23 (0271): the new consent text and its start date, "sudah menjelaskan" by a doctor, the price that rose, the written withdrawal, the warning under 18 and who
// opens which photo. Off by default: old consents, old texts and old photos keep their result.
import { createHash } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { publish } from "../../src/modules/catalog/catalog";
import { captureConsent, checkTreatmentStart, consentPage, consentText, withdrawConsent } from "../../src/modules/clinical/consent/consent";
import { guardianText } from "../../src/modules/clinical/consent/guardian-text";
import { confirmExplanation, consentRules, setConsentRule, signWithdrawal, visitNotes, withdrawalText } from "../../src/modules/clinical/consent/rules";
import { consentDocument } from "../../src/modules/clinical/consent/refusal";
import { addPlanItem, createPlan, openExam } from "../../src/modules/clinical/exam/exam";
import { addMedia, compareMedia, issueToken, listMedia, redeemToken, setMediaArea } from "../../src/modules/clinical/media/media";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { grantPhotoConsent } from "../support/photo-consent";
import { pngNaming } from "../support/whole-png";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];

// A PNG of a given size (no real pixels; the checks read signature, IHDR, size and end).
const png = (w = 640, hgt = 240, salt = 0) => pngNaming(w, hgt, salt);

async function tenant(state = "live"): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Persetujuan Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("C1"), b2: await br("C2") };
}
async function person(t: T, roles: Role | Role[], ...branches: string[]): Promise<P> {
  const rs = Array.isArray(roles) ? roles : [roles];
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`csn${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Persetujuan ${n}` });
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

// A verified STR + branch permit for a staff member (pending as recorded, then verified by another person).
async function credential(t: T, p: P, profession: "dokter" | "perawat", branch: string, expires = "2099-12-31", validFrom = "2024-01-01") {
  const by = OWN.staffId;
  const permit = profession === "dokter" ? "sip" : "sipp";
  for (const [kind, b, exp] of [["str", null, null], [permit, branch, expires]] as const) {
    const id = (await h.admin.query(
      `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Konsil Kesehatan', $5, $6, $7, $8, $9) returning id`,
      [t.tenantId, p.staffId, kind, `NO-${++n}`, profession, b, validFrom, exp, by])).rows[0].id as string;
    await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, FH.staffId]);
  }
}
// A synthetic patient: an adult with a (synthetic, sealed-format) NIK by default; a newborn with no number.
async function patient(t: T, name = "Pasien Persetujuan", birth = "1990-01-01", newborn = false): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, "");
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, no_identity_reason, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), $2, $4::date, 'female', $5, $6, $7, $8, 'islam', 'Karyawan', 's1', 'kawin', $3,
            (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier' from patients where tenant_id = $1 returning id`,
    [t.tenantId, name, t.b1, birth, newborn ? "newborn_via_guardian" : "nik",
     newborn ? null : `v1.1.${id}.${id}.${id}`, newborn ? null : (id + id).slice(0, 43), newborn ? "Bayi sintetis" : null],
  )).rows[0].id as string;
}
async function visit(t: T, patientId: string, branch = t.b1): Promise<string> {
  return (await h.admin.query(
    `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', (select s.id from staff s where s.tenant_id = $1 limit 1)) returning id`,
    [t.tenantId, branch, patientId],
  )).rows[0].id as string;
}
// A draft examination by DOC with a plan of `items` (stage, version, qty, dose?).
async function planned(items: { stage?: number; version: string; qty: number; dose?: number }[], p?: string) {
  const pid = p ?? (await patient(A));
  const v = await visit(A, pid);
  const { examId } = await as(DOC, (db) => openExam(db, key(), v));
  const { planId } = await as(DOC, (db) => createPlan(db, key(), examId, "Program Tindakan", "Kondisi uji"));
  const ids: string[] = [];
  for (const i of items) {
    ids.push((await as(DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: i.stage ?? 1, catalog_version_id: i.version, qty: i.qty,
      ...(i.dose ? { dose_micro: i.dose, dose_unit: "unit" as const } : {}) }))).itemId);
  }
  return { patientId: pid, v, examId, planId, ids };
}
async function consent(who: P, v: string, planId: string, extra: Partial<Parameters<typeof captureConsent>[2]> = {}) {
  const t = await as(who, (db) => consentText(db, v, planId));
  return as(who, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png(), ...extra }));
}
const check = (v: string, items: string[], performer: P, supervisor: P | null = null, who: P = DOC) =>
  as(who, (db) => checkTreatmentStart(db, v, items, performer.staffId, supervisor?.staffId ?? null));

let A: T;
let B: T;
let OWN: P; let DOC: P; let DOC2: P; let NUR: P; let TH: P; let FH: P; let BC: P; let FO: P; let DOCB2: P;
let BDOC: P;
let facial: string; // service, category facial (floor: nurse performs)
let peel: string; // service with contraindications text
let botox: string; // service, category toxin
let DOC3: P; // a doctor without STR and SIP
let NUR2: P; // a nurse without STR and SIPP

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head", A.b1);
  DOC = await person(A, "doctor", A.b1); DOC2 = await person(A, "doctor", A.b1); NUR = await person(A, "nurse", A.b1); TH = await person(A, "therapist", A.b1);
  BC = await person(A, "bc", A.b1); FO = await person(A, "fo_cashier", A.b1);
  DOCB2 = await person(A, "doctor", A.b2);
  NUR2 = await person(A, "nurse", A.b1); BDOC = await person(B, "doctor", B.b1); DOC3 = await person(A, "doctor", A.b1);
  await credential(A, DOC, "dokter", A.b1);
  await credential(A, DOC2, "dokter", A.b1);
  await credential(A, NUR, "perawat", A.b1);
  const svc = async (c: string, name: string, category: string, f: Record<string, unknown>) => {
    const v = await as(OWN, (db) => publish(db, { kind: "service", code: c }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category, prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: `Templat persetujuan ${name}.`, delegation: "Dokter", aftercare_text: "Perawatan", ...f,
    } as never, "Layanan baru"));
    if (v.approvalId) await as(FH, (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
    return v.versionId;
  };
  facial = await svc("CS-FAC", "Facial Dasar", "facial", { eligibility: [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "performs" }, { role: "therapist", mode: "performs" }] });
  peel = await svc("CS-PEL", "Peeling Kimia", "peeling_chemical", { contraindications: "Kehamilan; isotretinoin aktif", eligibility: [{ role: "doctor", mode: "performs" }] });
  botox = await svc("CS-BTX", "Botox Dahi", "toxin", { eligibility: [{ role: "doctor", mode: "performs" }] });
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

const today = async () => (await h.admin.query(`select (now() at time zone 'Asia/Jakarta')::date::text as d`)).rows[0].d as string;
const day = async (n: number) => (await h.admin.query(`select ((now() at time zone 'Asia/Jakarta')::date + $1::int)::text as d`, [n])).rows[0].d as string;
const text = (who: P, v: string, plan: string) => as(who, (db) => consentText(db, v, plan));
const on = async (who = FH) => as(who, async (db) => setConsentRule(db, key(), who.branch!, { rule: "text", from: await today(), reason: "Sudah dibaca", responsible: "dr. Penanggung Jawab Uji", responsibleOn: await today() }));
const off = async (rule: "text" | "bc_body_photos" = "text") => as(FH, (db) => setConsentRule(db, key(), A.b1, { rule, from: null, reason: "Selesai diuji" }));
const explain = async (who: P, s: { v: string; planId: string }, scopes: Record<string, string> = {}, k = key()) => {
  const t = await text(who, s.v, s.planId);
  return as(who, (db) => confirmExplanation(db, k, { visitId: s.v, planId: s.planId, baseHash: t.base_hash!, scopes }));
};
const state = async (v: string) => (await as(DOC, (db) => consentPage(db, v))).plans[0].consent;
const price = async (item: string, value: number) => {
  const id = (await h.admin.query(`select item_id from catalog_versions where id = $1`, [item])).rows[0].item_id as string;
  await h.admin.query(`insert into branch_prices (tenant_id, branch_id, item_id, price, state, effective_from, reason, created_by, created_as) values ($1, $2, $3, $4, 'active', now(), 'Uji harga', $5, 'owner')`, [A.tenantId, A.b1, id, value, OWN.staffId]);
};
const rows = async (table: string) => Number((await h.admin.query(`select count(*) as n from ${table}`)).rows[0].n);

describe("without a start date (CLINICAL-24: only a warning)", () => {
  it("the text stays, a consent without explanation is taken, and nobody is named as explainer", async () => {
    const s = await planned([{ version: peel, qty: 1 }]);
    const t = await text(NUR, s.v, s.planId);
    expect(t).toMatchObject({ rule: false, explained: null, can_explain: false, items: [{ risky: true }] });
    expect(t.text).not.toContain("Perkiraan biaya");
    const { consentId } = await consent(NUR, s.v, s.planId);
    const d = await as(FH, (db) => consentDocument(db, consentId));
    expect(d.explained_by_name ?? null).toBeNull();
    expect(d.text).toBe(t.text);
  });
  it("a doctor's confirmation is one row for a double click and names them with the time; the nurse stands beside it as witness", async () => {
    const s = await planned([{ version: peel, qty: 1 }]);
    const before = await rows("procedure_explanations");
    const k = key();
    const t = await text(DOC2, s.v, s.planId);
    const go = () => as(DOC2, (db) => confirmExplanation(db, k, { visitId: s.v, planId: s.planId, baseHash: t.base_hash! }));
    const [a, b] = await Promise.all([go(), go()]);
    expect(a.explanationId).toBe(b.explanationId);
    expect((await explain(DOC2, s)).explanationId).toBe(a.explanationId);
    expect(await rows("procedure_explanations")).toBe(before + 1);
    // the page is told who counts as witness: not who explained, not a nurse without a licence (the rule of the signature itself)
    expect(await Promise.all([DOC2, NUR, NUR2].map(async (w) => (await text(w, s.v, s.planId)).witness))).toEqual([false, true, false]);
    const { consentId } = await consent(NUR, s.v, s.planId);
    const d = await as(DOC, (db) => consentDocument(db, consentId));
    expect(d).toMatchObject({ captured_as: "nurse", explained_by_name: (await text(DOC, s.v, s.planId)).explained!.by });
    expect(d.explained_at).toBeTruthy();
  });
  it("only a doctor of the branch with a valid STR and SIP confirms, over the text as it is now", async () => {
    const s = await planned([{ version: peel, qty: 1 }]);
    const t = await text(DOC, s.v, s.planId);
    const go = (who: P, hash = t.base_hash!) => as(who, (db) => confirmExplanation(db, key(), { visitId: s.v, planId: s.planId, baseHash: hash }));
    expect(await reason(go(NUR))).toBe("explain_doctor");
    expect(await reason(go(DOC3))).toBe("explain_credential");
    for (const who of [TH, FH, FO, BC]) expect(await code(go(who))).toBe("ERR_FORBIDDEN");
    expect(await code(go(DOCB2))).toBe("ERR_NOT_FOUND");
    expect(await code(go(BDOC))).toBe("ERR_NOT_FOUND");
    expect(await reason(go(DOC, "0".repeat(64)))).toBe("plan_changed");
  });
  it("a plan changed after the explanation is no longer explained", async () => {
    const s = await planned([{ version: peel, qty: 1 }]);
    await explain(DOC, s);
    await as(DOC, (db) => addPlanItem(db, key(), s.examId, s.planId, { stage: 2, catalog_version_id: facial, qty: 1 }));
    expect((await text(DOC, s.v, s.planId)).explained).toBeNull();
    const { consentId } = await consent(DOC, s.v, s.planId);
    expect((await as(DOC, (db) => consentDocument(db, consentId))).explained_by_name ?? null).toBeNull();
  });
});

describe("the start date", () => {
  it("the facility head alone sets it, under the own name of the responsible doctor (a lawyer is optional); not in the past; a double click is one row; the pages of others stay closed", async () => {
    const d = await today();
    const i = { rule: "text" as const, from: await day(3), reason: "Mulai minggu depan", responsible: "dr. Penanggung Jawab Uji", responsibleOn: d };
    for (const who of [OWN, DOC, NUR, FO]) expect(await code(as(who, (db) => setConsentRule(db, key(), A.b1, i)))).toBe("ERR_FORBIDDEN");
    expect(await code(as(FH, (db) => setConsentRule(db, key(), A.b2, i)))).toBe("ERR_FORBIDDEN");
    expect(await code(as(FH, (db) => setConsentRule(db, key(), B.b1, i)))).toBe("ERR_FORBIDDEN");
    expect(await reason(as(FH, (db) => setConsentRule(db, key(), A.b1, { ...i, responsible: "" })))).toBe("responsible");
    expect(await reason(as(FH, (db) => setConsentRule(db, key(), A.b1, { ...i, lawyer: "x" })))).toBe("lawyer");
    expect(await reason(as(FH, async (db) => setConsentRule(db, key(), A.b1, { ...i, responsibleOn: await day(1) })))).toBe("responsible_on");
    expect(await reason(as(FH, async (db) => setConsentRule(db, key(), A.b1, { ...i, from: await day(-1) })))).toBe("from");
    const before = await rows("consent_rule_starts");
    const k = key();
    await Promise.all([1, 2].map(() => as(FH, (db) => setConsentRule(db, k, A.b1, i))));
    expect(await rows("consent_rule_starts")).toBe(before + 1);
    const r = await as(FH, (db) => consentRules(db));
    expect(r.rules.text).toMatchObject({ on: false, from: i.from, responsible: "dr. Penanggung Jawab Uji", responsible_on: d, read_by: null });
    await as(FH, (db) => setConsentRule(db, key(), A.b1, { ...i, lawyer: "Ahli Hukum Sintetis" }));
    expect((await as(FH, (db) => consentRules(db))).rules.text).toMatchObject({ responsible: "dr. Penanggung Jawab Uji", read_by: "Ahli Hukum Sintetis" });
    expect(r.rules.bc_body_photos).toMatchObject({ on: false, from: null });
    for (const x of ["Hasil setiap orang berbeda dan tidak dijamin", "Alasan tindakan:", "tidak menghapus tanggung jawab klinik", "pendapat dokter lain"]) expect(r.text).toContain(x);
    // both texts of their own have Indikasi, but not the other two lines the law names
    expect(r.incomplete.map((x) => [x.name, x.missing])).toEqual([["Botox Dahi", ["Risiko pilihan lain", "Bila tidak dilakukan"]], ["Peeling Kimia", ["Risiko pilihan lain", "Bila tidak dilakukan"]]]);
    expect(r.without_text).toEqual([]);
    for (const who of [DOC, OWN, NUR]) expect(await code(as(who, (db) => consentRules(db)))).toBe("ERR_FORBIDDEN");
    await off();
  });
});

describe("the new text (CLINICAL-23, CLINICAL-24)", () => {
  it("waits for the doctor, names product, area and cost, keeps old consents, and asks again when the price rises", async () => {
    const old = await planned([{ version: peel, qty: 1 }]);
    const { consentId: oldId } = await consent(DOC, old.v, old.planId);
    const oldText = (await as(DOC, (db) => consentDocument(db, oldId))).text;
    await on();
    try {
      expect(await reason(on())).toBe("already_on");
      const s = await planned([{ version: peel, qty: 2 }]);
      const t = await text(NUR, s.v, s.planId);
      expect(t.rule).toBe(true);
      expect(t.text).toContain("Perkiraan biaya: Rp 1.000.000.");
      expect(t.text).toContain("Perkiraan biaya seluruhnya: Rp 1.000.000. Jumlah akhir sesuai tagihan.");
      expect(t.text).toContain("Templat persetujuan Peeling Kimia.");
      expect(await reason(consent(NUR, s.v, s.planId))).toBe("not_explained");
      expect(await reason(explain(DOC, s))).toBe("scope");
      await explain(DOC, s, { [s.ids[0]]: "Asam salisilat, wajah" });
      expect((await text(NUR, s.v, s.planId)).text).toContain("Produk dan area: Asam salisilat, wajah");
      await consent(NUR, s.v, s.planId);
      expect(await state(s.v)).toBe("active");
      // Another area: the patient signs again.
      await explain(DOC, s, { [s.ids[0]]: "Asam salisilat, punggung" });
      expect(await state(s.v)).toBe("outdated");
      await consent(NUR, s.v, s.planId);
      expect(await state(s.v)).toBe("active");
      await price(peel, 400_000);
      expect(await state(s.v)).toBe("active"); // cheaper asks nothing
      await price(peel, 650_000);
      expect(await state(s.v)).toBe("outdated");
      expect((await check(s.v, s.ids, DOC)).blockers).toContain("consent_mismatch");
      // The consent of before keeps its text and its result.
      expect(await state(old.v)).toBe("active");
      expect((await as(DOC, (db) => consentDocument(db, oldId))).text).toBe(oldText);
    } finally {
      await off();
    }
  });
  it("a treatment from the outside only (facial) does not wait for the explanation", async () => {
    await on();
    try {
      const s = await planned([{ version: facial, qty: 1 }]);
      await consent(NUR, s.v, s.planId);
      expect(await state(s.v)).toBe("active");
    } finally {
      await off();
    }
  });
});

describe("the written withdrawal (Permenkes 290/2008 Pasal 5)", () => {
  it("is signed once by who consented, or noted as unsigned; the document shows it; others are refused", async () => {
    await on();
    try {
      const s = await planned([{ version: facial, qty: 1 }]);
      const { consentId } = await consent(DOC, s.v, s.planId);
      expect(await reason(as(DOC, (db) => withdrawalText(db, consentId)))).toBe("not_withdrawn");
      await as(DOC, (db) => withdrawConsent(db, key(), consentId, "Ingin menunda dulu"));
      expect((await as(NUR, (db) => visitNotes(db, s.v))).unwritten).toEqual([consentId]);
      for (const who of [TH, FH, BC, FO]) expect(await code(as(who, (db) => withdrawalText(db, consentId)))).toBe("ERR_FORBIDDEN");
      for (const who of [DOCB2, BDOC]) expect(await code(as(who, (db) => withdrawalText(db, consentId)))).toBe("ERR_NOT_FOUND");
      const t = await as(NUR, (db) => withdrawalText(db, consentId));
      expect(t.text).toContain("Alasan: Ingin menunda dulu");
      expect(t.text).toContain("- Facial Dasar × 1");
      const go = (who: P, x: object, k = key()) => as(who, (db) => signWithdrawal(db, k, { consentId, expectedHash: t.content_hash, ...x }));
      for (const who of [DOCB2, BDOC]) expect(await code(go(who, { signature: png() }))).toBe("ERR_NOT_FOUND");
      expect(await reason(go(NUR, {}))).toBe("unsigned_reason");
      const k = key();
      const [a, b] = await Promise.all([go(NUR, { signature: png() }, k), go(NUR, { signature: png() }, k)]);
      expect(a.withdrawalId).toBe(b.withdrawalId);
      expect(await reason(go(NUR, { unsignedReason: "Tidak mau" }))).toBe("already_recorded");
      const d = await as(FH, (db) => consentDocument(db, consentId));
      expect(d.withdrawal).toMatchObject({ text: t.text, unsigned_reason: null, recorded_as: "nurse" });
      expect(d.withdrawal!.signature).toBeTruthy();
      expect((await as(NUR, (db) => visitNotes(db, s.v))).unwritten).toEqual([]);
    } finally {
      await off();
    }
    expect(await code(as(DOC, (db) => withdrawalText(db, crypto.randomUUID())))).toBe("ERR_NOT_FOUND");
  });
});

describe("under 18 (CLINICAL-25: a warning)", () => {
  it("says so on the day itself and names filler and toxin; an adult gets nothing; other roles, branches and clinics are refused", async () => {
    const birth = (await h.admin.query(`select ((now() at time zone 'Asia/Jakarta')::date - interval '18 years' + interval '1 day')::date::text as d`)).rows[0].d as string;
    const minor = await planned([{ version: botox, qty: 1 }], await patient(A, "Pasien Muda", birth));
    expect(await as(TH, (db) => visitNotes(db, minor.v))).toMatchObject({ minor: true, cosmetic: ["Botox Dahi"], rule: false });
    const adult = (await h.admin.query(`select ((now() at time zone 'Asia/Jakarta')::date - interval '18 years')::date::text as d`)).rows[0].d as string;
    const grown = await planned([{ version: facial, qty: 1 }], await patient(A, "Pasien Dewasa", adult));
    expect(await as(DOC, (db) => visitNotes(db, grown.v))).toMatchObject({ minor: false, cosmetic: [] });
    for (const who of [BC, FO, OWN, DOCB2, BDOC]) expect(await code(as(who, (db) => visitNotes(db, minor.v)))).toBe("ERR_NOT_FOUND");
  });
});

describe("a parent or guardian under the new text (q-privacy-12)", () => {
  it("signs one more paragraph, the same as shown, naming the paper that was seen; an adult and the old text get none", async () => {
    const birth = (await h.admin.query(`select ((now() at time zone 'Asia/Jakarta')::date - interval '15 years')::date::text as d`)).rows[0].d as string;
    const pid = await patient(A, "Pasien Remaja", birth);
    await h.admin.query(`insert into guardians (tenant_id, patient_id, guardian_name, relation, document_seen) values ($1, $2, 'Ibu Uji', 'ibu', 'kartu_keluarga')`, [A.tenantId, pid]);
    // 0666: an ended guardian (its paper would sort first) is neither offered nor named in the text that is signed.
    await h.admin.query(`insert into guardians (tenant_id, patient_id, guardian_name, relation, document_seen, ended_at) values ($1, $2, 'Ibu Uji', 'ibu', 'akta_lahir', now())`, [A.tenantId, pid]);
    const s = await planned([{ version: facial, qty: 1 }], pid);
    const signed = async (name: string) => {
      const { consentId } = await consent(NUR, s.v, s.planId, { signer: "guardian", guardianName: name, guardianRelation: "ibu" });
      return as(DOC, (db) => consentDocument(db, consentId));
    };
    expect((await signed("Ibu Uji")).text).not.toContain("yang belum berusia 18 tahun");
    await on();
    try {
      const t = await text(NUR, s.v, s.planId);
      await as(DOC, (db) => addPlanItem(db, key(), s.examId, s.planId, { stage: 2, catalog_version_id: facial, qty: 1 }));
      const now = await text(NUR, s.v, s.planId);
      const shown = guardianText(" ibu uji", "ibu", "Pasien Remaja", now.guardians);
      expect(shown).toContain("Saya sudah menunjukkan kartu keluarga.");
      expect(t.guardians).toEqual(now.guardians);
      expect(now.guardians).toEqual([{ name: "Ibu Uji", document: "kartu_keluarga" }]);
      const d = await signed("ibu uji");
      expect(d.text).toBe(`${now.text}\n\n${shown}`);
      expect(d.content_hash).toBe(createHash("sha256").update(d.text).digest("hex"));
      // The paragraph that was shown is the one that is signed: a paper noted, or a name corrected, in between is refused.
      const seen = guardianText("Ibu Uji", "ibu", "Pasien Remaja", now.guardians);
      const wali = { signer: "guardian", guardianName: "Ibu Uji", guardianRelation: "ibu" } as const;
      for (const guardianText of ["", seen.replace("kartu keluarga", "KTP")]) await expect(consent(NUR, s.v, s.planId, { ...wali, guardianText })).rejects.toMatchObject({ reason: "plan_changed" });
      const same = await consent(NUR, s.v, s.planId, { ...wali, guardianText: seen });
      expect((await as(DOC, (db) => consentDocument(db, same.consentId))).text).toContain(seen);
      const grown = await planned([{ version: facial, qty: 1 }]);
      const { consentId } = await consent(NUR, grown.v, grown.planId, { signer: "guardian", guardianName: "Pendamping Uji", guardianRelation: "lainnya" });
      expect((await as(DOC, (db) => consentDocument(db, consentId))).text).not.toContain("yang belum berusia 18 tahun");
    } finally {
      await off();
    }
  });

  it("a guardian written on a record that was merged into this one is offered and named too, as on the patient page", async () => {
    const birth = (await h.admin.query(`select ((now() at time zone 'Asia/Jakarta')::date - interval '15 years')::date::text as d`)).rows[0].d as string;
    const [pid, dup, other] = [await patient(A, "Remaja Gabungan", birth), await patient(A, "Remaja Ganda", birth), await patient(A, "Remaja Lain", birth)];
    for (const [p, name] of [[dup, "Ibu Gabungan"], [other, "Ibu Orang Lain"]])
      await h.admin.query(`insert into guardians (tenant_id, patient_id, guardian_name, relation, document_seen) values ($1, $2, $3, 'ibu', 'ktp')`, [A.tenantId, p, name]);
    await h.admin.query(`alter table patient_merges disable trigger patient_merges_guard`);
    await h.admin.query(`insert into patient_merges (tenant_id, survivor_id, merged_id, reason, merged_by, merged_as) values ($1, $2, $3, 'Data ganda sintetis', $4, 'records_officer')`, [A.tenantId, pid, dup, FO.staffId]);
    await h.admin.query(`alter table patient_merges enable always trigger patient_merges_guard`);
    const s = await planned([{ version: facial, qty: 1 }], pid);
    await on();
    try {
      const now = await text(NUR, s.v, s.planId);
      expect(now.guardians).toEqual([{ name: "Ibu Gabungan", document: "ktp" }]);
      const shown = guardianText("Ibu Gabungan", "ibu", "Remaja Gabungan", now.guardians);
      expect(shown).toContain("Saya sudah menunjukkan KTP.");
      const { consentId } = await consent(NUR, s.v, s.planId, { signer: "guardian", guardianName: "Ibu Gabungan", guardianRelation: "ibu", guardianText: shown });
      expect((await as(DOC, (db) => consentDocument(db, consentId))).text).toBe(`${now.text}\n\n${shown}`);
    } finally {
      await off();
    }
  });
});

describe("photos by what they show (CLINICAL-26)", () => {
  let salt = 100;
  const photo = (who: P, v: string, x: object = {}) => as(who, (db) => addMedia(db, key(), { visitId: v, kind: "photo", angle: "depan", fileName: "foto.png", bytes: png(800, 600, salt++), ...x }));
  const sees = async (who: P, patientId: string) => (await as(who, (db) => listMedia(db, patientId))).map((m) => m.id);
  const terms = { agreed: true, no_face: true, companion: "declined" } as const;
  it("BC sees and takes face photos only, until the facility head opens body photos; a photo without a name stays closed to BC", async () => {
    const s = await planned([{ version: facial, qty: 1 }]);
    await grantPhotoConsent(h.admin, A.tenantId, s.patientId);
    const face = (await photo(DOC, s.v, { area: "face" })).mediaId;
    const body = (await photo(NUR, s.v, { area: "body" })).mediaId;
    const unnamed = (await photo(NUR, s.v)).mediaId;
    const own = (await photo(BC, s.v)).mediaId;
    expect((await sees(BC, s.patientId)).sort()).toEqual([face, own].sort());
    expect((await sees(NUR, s.patientId)).length).toBe(4);
    expect(await reason(photo(BC, s.v, { area: "body" }))).toBe("bc_face_only");
    expect(await code(as(BC, (db) => issueToken(db, key(), body, "view", 60)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BC, (db) => compareMedia(db, face, body)))).toBe("ERR_NOT_FOUND");
    expect((await as(BC, (db) => db.query(`select id from clinical_media where patient_id = $1`, [s.patientId]))).rowCount).toBe(2); // row security, too
    await as(FH, async (db) => setConsentRule(db, key(), A.b1, { rule: "bc_body_photos", from: await today(), reason: "Dokter penanggung jawab setuju" }));
    expect((await sees(BC, s.patientId)).sort()).toEqual([face, body, own].sort());
    await off("bc_body_photos");
    await as(NUR, (db) => setMediaArea(db, key(), unnamed, "face"));
    expect(await sees(BC, s.patientId)).toContain(unnamed);
  });
  it("an intimate photo needs the confirmations and opens for the treating doctor and the facility head only", async () => {
    const s = await planned([{ version: facial, qty: 1 }]);
    await grantPhotoConsent(h.admin, A.tenantId, s.patientId);
    expect(await code(photo(DOC, s.v, { area: "intimate" }))).toBe("ERR_INVALID_INPUT");
    expect(await reason(photo(DOC, s.v, { area: "intimate", intimate: { ...terms, no_face: false } }))).toBe("intimate");
    expect(await code(photo(DOC, s.v, { area: "face", intimate: terms }))).toBe("ERR_INVALID_INPUT");
    expect(await reason(photo(BC, s.v, { area: "intimate", intimate: terms }))).toBe("bc_face_only");
    const id = (await photo(NUR, s.v, { area: "intimate", intimate: terms })).mediaId;
    expect((await h.admin.query(`select intimate_requested_by from clinical_media where id = $1`, [id])).rows[0].intimate_requested_by).toBe(DOC.staffId);
    for (const who of [DOC, FH]) expect(await sees(who, s.patientId)).toEqual([id]);
    for (const who of [NUR, TH, DOC2, BC]) {
      expect(await sees(who, s.patientId)).toEqual([]);
      expect(await code(as(who, (db) => issueToken(db, key(), id, "view", 60)))).toBe("ERR_NOT_FOUND");
    }
    // A link handed out before the photo was named intimate stops working.
    const other = (await photo(NUR, s.v, { area: "body" })).mediaId;
    const { token } = await as(NUR, (db) => issueToken(db, key(), other, "view", 60));
    const k = key();
    await Promise.all([1, 2].map(() => as(NUR, (db) => setMediaArea(db, k, other, "intimate"))));
    expect(await reason(as(NUR, (db) => redeemToken(db, token)))).toBe("access_revoked");
    expect(Number((await h.admin.query(`select count(*) as n from audit_events where object_id = $1 and reason_code = 'media_area_intimate'`, [other])).rows[0].n)).toBe(1);
    for (const who of [NUR, DOC2, DOCB2, BDOC]) expect(await code(as(who, (db) => setMediaArea(db, key(), id, "face")))).toBe("ERR_NOT_FOUND");
    for (const who of [BC, TH, FO]) expect(await code(as(who, (db) => setMediaArea(db, key(), id, "face")))).toBe("ERR_FORBIDDEN");
  });
});

// Rows other commands write (a package, a bill, a closed visit), put in place without them. Synthetic.
const raw = async (sql: string, args: unknown[] = []) => {
  await h.admin.query("begin");
  try {
    await h.admin.query("set local session_replication_role = replica");
    const table = /^\s*(?:insert into|update) (\w+)/.exec(sql)![1];
    const guards = (await h.admin.query(`select tgname from pg_trigger where tgrelid = $1::regclass and tgenabled = 'A' and not tgisinternal`, [table])).rows.map((x) => x.tgname as string);
    for (const g of guards) await h.admin.query(`alter table ${table} disable trigger ${g}`);
    const r = await h.admin.query(sql, args);
    for (const g of guards) await h.admin.query(`alter table ${table} enable always trigger ${g}`);
    await h.admin.query("commit");
    return r.rows;
  } catch (e) {
    await h.admin.query("rollback");
    throw e;
  }
};
const close = (v: string) => raw(`update visits set closed_at = clock_timestamp(), closed_by = checked_in_by where id = $1`, [v]);
const itemOf = async (version: string) => (await h.admin.query(`select item_id from catalog_versions where id = $1`, [version])).rows[0].item_id as string;
async function pack(patientId: string, version: string, sessions: number) {
  const item = await itemOf(version);
  const id = (await raw(`insert into packages (tenant_id, sold_branch_id, patient_id, is_opening, opening_batch_id, item_id, catalog_version_id, price, min_dp, validity_end, created_by, created_as)
    values ($1, $2, $3, true, gen_random_uuid(), $4, $5, 100000, 1, now() + interval '90 days', $6, 'owner') returning id`, [A.tenantId, A.b1, patientId, item, version, OWN.staffId]))[0].id as string;
  await raw(`insert into package_sessions (tenant_id, package_id, seq, service_item_id, allocated_value, tax_category, tax_basis, vat_base, vat_amount)
    select $1, $2, n, $3, 0, 'exempt_medical', 'Jasa medis', 0, 0 from generate_series(1, $4::int) n`, [A.tenantId, id, item, sessions]);
  return id;
}
const withRule = async (fn: () => Promise<void>) => { await on(); try { await fn(); } finally { await off(); } };

describe("repairs (0271 attacked): what the text costs, what is bound to what", () => {
  it("a course from a package is signed once: its sessions cost nothing, and the next visit asks nothing", () => withRule(async () => {
    const p = await patient(A);
    const id = await pack(p, facial, 2);
    const s = await planned([1, 2, 3].map((stage) => ({ stage, version: facial, qty: 1 })), p);
    const t = await text(NUR, s.v, s.planId);
    expect(t.text.match(/memakai paket yang sudah dibeli/g)).toHaveLength(2); // two sessions left, three stages
    expect(t.text).toContain("Perkiraan biaya seluruhnya: Rp 500.000.");
    expect(t.text).not.toContain("—");
    await consent(NUR, s.v, s.planId);
    await close(s.v);
    const v2 = await visit(A, p);
    await as(DOC, (db) => openExam(db, key(), v2));
    expect(await state(v2)).toBe("active");
    // The package ends: only a real bill is a rise, not the price list.
    await raw(`update package_sessions set state = 'closed' where package_id = $1`, [id]);
    expect(await state(v2)).toBe("active");
    const inv = (await raw(`insert into invoices (tenant_id, branch_id, sold_branch_id, patient_id, visit_id, number, state, is_pkp_at_issue, issued_at, issued_by, issued_as, command_key, created_by, created_as)
      values ($1, $2, $2, $3, $4, 'UJI-1', 'issued', false, now(), $5, 'fo_cashier', $6, $5, 'fo_cashier') returning id`, [A.tenantId, A.b1, p, v2, FO.staffId, key()]))[0].id as string;
    await raw(`insert into invoice_lines (tenant_id, branch_id, invoice_id, item_id, catalog_version_id, plan_item_id, quantity, unit_price, line_total, tax_category, tax_basis, vat_base, vat_amount)
      values ($1, $2, $3, $4, $5, $6, 1, 500000, 500000, 'exempt_medical', 'Jasa medis', 500000, 0)`, [A.tenantId, A.b1, inv, await itemOf(facial), facial, s.ids[1]]);
    expect(await state(v2)).toBe("outdated");
  }));
  it("a session already done from the package keeps standing as package, not at the list price", () => withRule(async () => {
    const p = await patient(A);
    const id = await pack(p, facial, 1);
    const s = await planned([{ version: facial, qty: 1 }], p);
    const x = (await raw(`insert into treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, performer_staff_id, identity_confirmed, started_by, started_as, start_command_key)
      values ($1, $2, $3, $4, $5, true, $5, 'nurse', $6) returning id`, [A.tenantId, A.b1, s.v, s.ids[0], NUR.staffId, key()]))[0].id;
    await raw(`update package_sessions set state = 'redeemed', reserved_visit_id = $2, reserved_execution_id = $3, beneficiary_patient_id = $4, redeemed_branch_id = $5, redeemed_at = now() where package_id = $1`, [id, s.v, x, p, A.b1]);
    expect((await text(NUR, s.v, s.planId)).text).toContain("Perkiraan biaya seluruhnya: Rp 0.");
  }));
  it("a price that moves after the explanation does not send the nurse back to the doctor; the patient reads the new price", () => withRule(async () => {
    const s = await planned([{ version: peel, qty: 1 }]);
    await explain(DOC, s, { [s.ids[0]]: "Asam glikolat, wajah" });
    await price(peel, 700_000);
    const t = await text(NUR, s.v, s.planId);
    expect(t.explained).not.toBeNull();
    expect(t.text).toContain("Rp 700.000");
    expect(t.text).toContain("Produk dan area: Asam glikolat, wajah");
    await consent(NUR, s.v, s.planId);
    expect(await state(s.v)).toBe("active");
  }));
  it("an item taken out and added again needs its product and area again", () => withRule(async () => {
    const s = await planned([{ version: peel, qty: 1 }]);
    await explain(DOC, s, { [s.ids[0]]: "Asam glikolat, wajah" });
    await raw(`update plan_items set removed_at = now() where id = $1`, [s.ids[0]]);
    await as(DOC, (db) => addPlanItem(db, key(), s.examId, s.planId, { stage: 1, catalog_version_id: peel, qty: 1 }));
    expect((await text(NUR, s.v, s.planId)).explained).toBeNull();
    expect(await reason(consent(NUR, s.v, s.planId))).toBe("not_explained");
  }));
  it("a signed item taken out and added again is not covered by the old price, product and area (outside review, 24 Dec 2026)", () => withRule(async () => {
    const s = await planned([{ version: peel, qty: 1 }]);
    await explain(DOC, s, { [s.ids[0]]: "Asam glikolat, wajah" });
    await consent(NUR, s.v, s.planId);
    expect(await state(s.v)).toBe("active");
    await raw(`update plan_items set removed_at = now() where id = $1`, [s.ids[0]]);
    const { itemId } = await as(DOC, (db) => addPlanItem(db, key(), s.examId, s.planId, { stage: 1, catalog_version_id: peel, qty: 1 }));
    expect(await state(s.v)).toBe("outdated");
    await explain(DOC, s, { [itemId]: "Asam salisilat, punggung" });
    await consent(NUR, s.v, s.planId);
    expect(await state(s.v)).toBe("active");
  }));
  it("only another product or area of a consented item asks again, and only while the rule runs", async () => {
    let s!: Awaited<ReturnType<typeof planned>>;
    await withRule(async () => {
      s = await planned([{ version: peel, qty: 1 }, { version: facial, qty: 1 }]);
      await explain(DOC, s, { [s.ids[0]]: "Asam glikolat, wajah", [s.ids[1]]: "Masker, wajah" });
      await consent(NUR, s.v, s.planId);
      const t = await text(NUR, s.v, s.planId);
      expect(t.items.map((i) => i.scope).sort()).toEqual(["Asam glikolat, wajah", "Masker, wajah"]);
      await raw(`update plan_items set removed_at = now() where id = $1`, [s.ids[1]]);
      await explain(DOC, s, { [s.ids[0]]: "Asam glikolat, wajah" });
      expect(await state(s.v)).toBe("active"); // the facial left the plan; the peel is the same
    });
    await explain(DOC2, s); // the old text is back and names no product
    expect(await state(s.v)).toBe("active");
    await withRule(async () => {
      expect(await state(s.v)).toBe("active");
      await explain(DOC, s, { [s.ids[0]]: "Asam glikolat, punggung" });
      expect(await state(s.v)).toBe("outdated");
      expect((await text(NUR, s.v, s.planId)).terms_changed).toBe(true);
    });
  });
  it("a product named after a signature without explanation asks for a new one", () => withRule(async () => {
    const s = await planned([{ version: facial, qty: 1 }]);
    await consent(NUR, s.v, s.planId);
    await explain(DOC, s, { [s.ids[0]]: "Masker arang, wajah" });
    expect(await state(s.v)).toBe("outdated");
  }));
  it("a withdrawal from before the start date asks for no paper", async () => {
    const s = await planned([{ version: facial, qty: 1 }]);
    const { consentId } = await consent(DOC, s.v, s.planId);
    await as(DOC, (db) => withdrawConsent(db, key(), consentId, "Ingin menunda dulu"));
    await raw(`update procedure_consents set captured_at = captured_at - interval '3 days', withdrawn_at = withdrawn_at - interval '2 days' where id = $1`, [consentId]);
    await withRule(async () => expect((await as(NUR, (db) => visitNotes(db, s.v))).unwritten).toEqual([]));
  });
  it("the witness is another licensed health worker than who explained", async () => {
    const s = await planned([{ version: peel, qty: 1 }]);
    await explain(DOC, s);
    const wit = async (who: P) => {
      const { consentId } = await consent(who, s.v, s.planId);
      return (await as(FH, (db) => consentDocument(db, consentId))).witness;
    };
    expect(await wit(NUR)).toBe(true);
    expect(await wit(DOC2)).toBe(true);
    expect(await wit(DOC)).toBe(false); // the same person
    expect(await wit(NUR2)).toBe(false); // no STR and SIPP on record
  });
});
