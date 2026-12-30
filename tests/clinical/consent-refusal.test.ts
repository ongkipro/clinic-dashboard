// GAPS N05 (0248): a refused treatment in writing (Permenkes 290/2008 Pasal 16) that cannot be started by command, what an examination still waits
// for, the signed document as it was signed, the list with patient and open reviews, and "Belum Ditandatangani" for the records officer.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { publish } from "../../src/modules/catalog/catalog";
import { captureConsent, checkTreatmentStart, consentPage, consentQueue, consentSignature, consentText, reviewContraindication, withdrawConsent } from "../../src/modules/clinical/consent/consent";
import { consentDocument, endRefusal, refusalParts, refuseTreatment, visitConsents } from "../../src/modules/clinical/consent/refusal";
import { confirmExplanation, setConsentRule, signWithdrawal, withdrawalText } from "../../src/modules/clinical/consent/rules";
import { refusalText } from "../../src/modules/clinical/consent/refusal-text";
import { addPlanItem, createPlan, openExam, planOptions, removePlanItem } from "../../src/modules/clinical/exam/exam";
import { visitNext } from "../../src/app/(app)/kasir/visit-next";
import { kasirQueue, kasirVisitLines } from "../../src/modules/cashier/kasir/kasir";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { unsignedExams } from "../../src/modules/clinical/exam/unsigned";
import { treatmentOpenPoints } from "../../src/modules/treatment/open-points";
import { treatmentWaits } from "../../src/modules/treatment/treatment";
import { signRecord } from "../../src/modules/clinical/records/records";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { setStaffName } from "../../src/modules/org/staff/staff";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { stepUpForTests } from "../support/step-up";
import { pngNaming } from "../support/whole-png";

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];
const STEP = stepUpForTests();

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
const sign = (examId: string) => as(DOC, (db) => signRecord(db, key(), examId, STEP));
const check = (v: string, items: string[], performer: P, supervisor: P | null = null, who: P = DOC) =>
  as(who, (db) => checkTreatmentStart(db, v, items, performer.staffId, supervisor?.staffId ?? null));

let A: T;
let B: T;
let OWN: P; let DOC: P; let DOC2: P; let NUR: P; let TH: P; let FH: P; let RO: P; let BC: P; let FO: P; let PH: P; let DOCB2: P;
let BDOC: P;
let toxin: string; // product (PR-11 "units of a product"), no contraindications
let facial: string; // service, category facial (floor: nurse performs)
let peel: string; // service with contraindications text

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head", A.b1);
  DOC = await person(A, "doctor", A.b1); DOC2 = await person(A, "doctor", A.b1); NUR = await person(A, "nurse", A.b1); TH = await person(A, "therapist", A.b1);
  RO = await person(A, "records_officer", A.b1); BC = await person(A, "bc", A.b1); FO = await person(A, "fo_cashier", A.b1); PH = await person(A, "pharmacist", A.b1);
  DOCB2 = await person(A, "doctor", A.b2);
  BDOC = await person(B, "doctor", B.b1);
  await credential(A, DOC, "dokter", A.b1);
  await credential(A, DOC2, "dokter", A.b1);
  await credential(A, NUR, "perawat", A.b1);
  const prod = async (c: string, name: string) => (await as(OWN, (db) => publish(db, { kind: "product", code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 50_000 }, "Produk"))).versionId;
  toxin = await prod("CS-TOX", "Toksin Botulinum");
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
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

const refuse = async (who: P, v: string, planId: string, items: string[], x: Partial<Parameters<typeof refuseTreatment>[2]> = {}, k = key()) => {
  const parts = await as(who, (db) => refusalParts(db, v, planId));
  const reasonText = x.reason ?? "Ingin mempertimbangkan dulu";
  return as(who, (db) => refuseTreatment(db, k, { visitId: v, planId, items, reason: reasonText, signer: "patient", shown: refusalText(parts, items, reasonText), signature: png(), ...x }));
};
const state = async (v: string) => (await as(DOC, (db) => consentPage(db, v))).plans[0].consent;
const step = async (v: string) => (await h.admin.query(`select consent from visits where id = $1`, [v])).rows[0].consent as string;

describe("N05.1: Pasien Menolak", () => {
  it("a refused item cannot be started; the other items keep their consent; a new consent leaves it out; the history keeps every version", async () => {
    const s = await planned([{ version: toxin, qty: 1 }, { stage: 2, version: facial, qty: 1 }]);
    const [a, b] = s.ids;
    await consent(DOC, s.v, s.planId);
    await sign(s.examId);
    expect((await check(s.v, [b], DOC)).blockers).toEqual([]);
    const { consentId } = await refuse(NUR, s.v, s.planId, [b]);
    expect((await check(s.v, [b], DOC)).blockers).toEqual(["consent_refused"]);
    expect((await check(s.v, [a], DOC)).blockers).toEqual([]); // signed for before, not refused
    expect([await state(s.v), await step(s.v)]).toEqual(["active", "done"]);
    const page = await as(DOC, (db) => consentPage(db, s.v));
    expect(page.plans[0].items.map((i) => i.refusal ?? null)).toEqual([null, consentId]);
    expect(page.plans[0].history.map((x) => [x.version, x.state, x.refuse_reason ?? null, x.refused_items ?? null])).toEqual([
      [2, "refused", "Ingin mempertimbangkan dulu", ["Facial Dasar"]], [1, "active", null, null]]);
    // The next consent text no longer asks for the refused item, and does not cover it.
    const t = await as(DOC, (db) => consentText(db, s.v, s.planId));
    expect(t.text).not.toContain("Facial Dasar");
    expect(t.items.map((i) => i.plan_item_id)).toEqual([a]);
    await consent(DOC, s.v, s.planId);
    expect((await check(s.v, [b], DOC)).blockers).toEqual(["consent_refused"]);
    // Refused twice: the plan no longer offers it.
    expect(await reason(refuse(NUR, s.v, s.planId, [b]))).toBe("plan_changed");
  });

  it("the patient changes their mind: the refusal ends, stays in the history, and a new consent is needed before the start", async () => {
    const s = await planned([{ version: toxin, qty: 1 }, { stage: 2, version: facial, qty: 1 }]);
    await consent(DOC, s.v, s.planId);
    await sign(s.examId);
    const { consentId } = await refuse(DOC, s.v, s.planId, [s.ids[1]]);
    const k = key();
    await as(NUR, (db) => endRefusal(db, k, s.v, consentId, "Pasien berubah pikiran"));
    expect((await as(NUR, (db) => endRefusal(db, k, s.v, consentId, "Pasien berubah pikiran"))).replayed).toBe(true); // double click
    expect(await reason(as(NUR, (db) => endRefusal(db, key(), s.v, consentId, "Pasien berubah pikiran")))).toBe("refusal_not_active");
    expect([await state(s.v), await step(s.v)]).toEqual(["outdated", "not_started"]);
    expect((await check(s.v, [s.ids[1]], DOC)).blockers).toEqual(["consent_mismatch"]);
    await consent(DOC, s.v, s.planId);
    expect((await check(s.v, s.ids, DOC)).blockers).toEqual([]);
    const hist = (await as(DOC, (db) => consentPage(db, s.v))).plans[0].history;
    expect(hist.map((x) => [x.version, x.state])).toEqual([[3, "active"], [2, "withdrawn"], [1, "superseded"]]);
  });

  it("refused again after a change of mind: the consent of the other items stands again (outside review, 24 Dec 2026)", async () => {
    const s = await planned([{ version: toxin, qty: 1 }, { stage: 2, version: facial, qty: 1 }]);
    await consent(DOC, s.v, s.planId);
    await sign(s.examId);
    const { consentId } = await refuse(DOC, s.v, s.planId, [s.ids[1]]);
    await as(NUR, (db) => endRefusal(db, key(), s.v, consentId, "Pasien berubah pikiran"));
    expect(await state(s.v)).toBe("outdated");
    const again = await refuse(NUR, s.v, s.planId, [s.ids[1]]);
    expect([await state(s.v), await step(s.v)]).toEqual(["active", "done"]);
    expect((await check(s.v, [s.ids[0]], DOC)).blockers).toEqual([]);
    await as(NUR, (db) => endRefusal(db, key(), s.v, again.consentId, "Mau lagi"));
    expect(await state(s.v)).toBe("outdated");
  });

  it("every item refused: the plan is refused, nothing is left to sign, and a refusal is not a consent that can be withdrawn", async () => {
    const s = await planned([{ version: toxin, qty: 1 }]);
    const { consentId } = await refuse(DOC, s.v, s.planId, s.ids);
    expect([await state(s.v), await step(s.v)]).toEqual(["refused", "done"]);
    expect(await reason(consent(DOC, s.v, s.planId))).toBe("empty_plan");
    expect(await reason(as(DOC, (db) => withdrawConsent(db, key(), consentId, "Salah tekan")))).toBe("consent_not_active");
    const q = (await as(NUR, (db) => consentQueue(db, A.b1))).visits.find((x) => x.visit_id === s.v)!;
    expect(q).toMatchObject({ patient_id: s.patientId, plans: [{ consent: "refused", refused: 1, unreviewed: 0 }] });
    // In the database itself: a refusal keeps its content and is never deleted or turned into a consent.
    for (const sql of ["update procedure_consents set state = 'active' where id = $1", "update procedure_consents set refuse_reason = 'lain lagi' where id = $1", "delete from procedure_consents where id = $1"])
      expect(await code(h.admin.query(sql, [consentId]))).toBe("raw:42501");
  });

  it("the room list: a refused item speaks for the visit only when nothing else is left to do", async () => {
    const { v, examId, planId, ids } = await planned([{ version: facial, qty: 1 }, { version: facial, qty: 1, stage: 2 }]);
    // 0572: the list names what is signed for, without what is refused
    const signed = async () => (await as(NUR, (db) => consentQueue(db, A.b1))).visits.find((x) => x.visit_id === v)!.plans[0].items;
    const both = (await signed())!;
    expect(both).toHaveLength(2);
    expect(both.every((x) => typeof x === "string" && x.length > 1)).toBe(true);
    await sign(examId);
    const waits = async () => (await as(NUR, (db) => treatmentWaits(db))).get(v);
    await refuse(DOC, v, planId, [ids[0]]);
    expect(await waits()).toContain("consent_missing");
    expect(await waits()).not.toContain("consent_refused");
    expect(await signed()).toHaveLength(1);
    await refuse(DOC, v, planId, [ids[1]]);
    expect(await signed()).toEqual([]);
    expect(await waits()).toContain("consent_refused");
  });
  it("a refused treatment taken out of the plan and put back is not covered by the consent signed before the refusal", async () => {
    const s = await planned([{ version: toxin, qty: 1 }, { stage: 2, version: facial, qty: 1 }]);
    await consent(DOC, s.v, s.planId);
    await refuse(DOC, s.v, s.planId, [s.ids[1]]);
    await as(DOC, (db) => removePlanItem(db, key(), s.examId, s.ids[1]));
    expect(await state(s.v)).toBe("active"); // what is left was signed for
    const { itemId } = await as(DOC, (db) => addPlanItem(db, key(), s.examId, s.planId, { stage: 2, catalog_version_id: facial, qty: 1 }));
    await sign(s.examId);
    expect(await state(s.v)).toBe("outdated");
    expect((await check(s.v, [itemId], DOC)).blockers).toEqual(["consent_mismatch"]);
    await consent(DOC, s.v, s.planId);
    expect((await check(s.v, [itemId], DOC)).blockers).toEqual([]);
  });

  it("two people refuse the same treatment at once: one refusal; a refusal and a consent at once never leave the refused item covered", async () => {
    const s = await planned([{ version: toxin, qty: 1 }, { stage: 2, version: facial, qty: 1 }]);
    const both = await Promise.all([reason(refuse(DOC, s.v, s.planId, [s.ids[1]])), reason(refuse(NUR, s.v, s.planId, [s.ids[1]]))]);
    expect(both.sort()).toEqual(["ok", "plan_changed"]);
    const t = await planned([{ version: toxin, qty: 1 }, { stage: 2, version: facial, qty: 1 }]);
    await sign(t.examId);
    await Promise.all([reason(refuse(DOC, t.v, t.planId, [t.ids[1]])), reason(consent(NUR, t.v, t.planId))]);
    expect((await check(t.v, [t.ids[1]], DOC)).blockers).toEqual(["consent_refused"]);
  });

  it("a refused treatment is not offered for sale and cannot be sent to the cashier; refused after it was sent, nothing of it is left to bill", async () => {
    const s = await planned([{ version: facial, qty: 1 }, { stage: 2, version: facial, qty: 1 }]);
    await sign(s.examId);
    const { consentId } = await refuse(DOC, s.v, s.planId, [s.ids[1]]);
    const offered = async () => (await as(BC, (db) => planOptions(db, s.v))).plans[0].items.map((i) => i.refused ?? false);
    expect(await offered()).toEqual([false, true]);
    expect(await reason(as(BC, (db) => confirmSelection(db, key(), s.v, { items: s.ids.map((planItemId) => ({ planItemId })) })))).toBe("item_refused");
    await as(DOC, (db) => endRefusal(db, key(), s.v, consentId, "Pasien berubah pikiran"));
    expect(await offered()).toEqual([false, false]);
    await as(BC, (db) => confirmSelection(db, key(), s.v, { items: s.ids.map((planItemId) => ({ planItemId })) }));
    const dropped = async () => (await as(FO, (db) => kasirVisitLines(db, s.v))).lines.map((l) => l.dropped).sort();
    expect(await dropped()).toEqual([false, false]);
    await refuse(DOC, s.v, s.planId, [s.ids[1]]);
    expect(await dropped()).toEqual([false, true]);
  });

  it("a treatment the doctor holds back is not offered for sale and cannot be sent to the cashier, until he clears it", async () => {
    const s = await planned([{ version: facial, qty: 1 }, { stage: 2, version: peel, qty: 1 }]);
    await sign(s.examId);
    const offered = async () => (await as(BC, (db) => planOptions(db, s.v))).plans[0].items.map((i) => i.held ?? false);
    const send = () => as(BC, (db) => confirmSelection(db, key(), s.v, { items: s.ids.map((planItemId) => ({ planItemId })) }));
    expect(await offered()).toEqual([false, false]); // not judged yet: still offered, as before
    await as(DOC, (db) => reviewContraindication(db, key(), s.examId, s.ids[1], "blocked", "Pasien hamil"));
    expect(await offered()).toEqual([false, true]);
    expect(JSON.stringify(await as(BC, (db) => planOptions(db, s.v)))).not.toContain("Pasien hamil");
    expect(await reason(send())).toBe("item_held");
    await as(DOC, (db) => reviewContraindication(db, key(), s.examId, s.ids[1], "cleared"));
    expect(await offered()).toEqual([false, false]);
    expect(await reason(send())).toBe("ok");
  });

  it("everything refused after it was sent to the cashier: the visit leaves the queue, no step waits for the treatment, and it closes", async () => {
    const s = await planned([{ version: facial, qty: 1 }]);
    await sign(s.examId);
    await as(BC, (db) => confirmSelection(db, key(), s.v, { items: [{ planItemId: s.ids[0] }] }));
    const ready = async () => (await as(FO, (db) => kasirQueue(db))).ready.some((r) => r.visit_id === s.v);
    const next = async () => (await as(FO, (db) => visitNext(db, "fo_cashier", s.v, A.b1)))?.step;
    expect([await ready(), await next()]).toEqual([true, "choice"]);
    const { consentId } = await refuse(DOC, s.v, s.planId, s.ids);
    expect([await ready(), await next()]).toEqual([false, "close"]);
    await as(DOC, (db) => endRefusal(db, key(), s.v, consentId, "Pasien berubah pikiran"));
    expect([await ready(), await next()]).toEqual([true, "choice"]);
    await refuse(DOC, s.v, s.planId, s.ids);
    expect(await code(as(FO, (db) => db.query(`select visit_close($1)`, [s.v])))).toBe("ok");
  });

  it("at another branch the history names the branch that holds the document, which only that branch opens", async () => {
    const s = await planned([{ version: toxin, qty: 1 }]);
    const { consentId } = await refuse(DOC, s.v, s.planId, s.ids);
    const v2 = await visit(A, s.patientId, A.b2);
    await as(DOCB2, (db) => openExam(db, key(), v2));
    const row = (await as(DOCB2, (db) => consentPage(db, v2))).plans[0].history[0];
    expect(row).toMatchObject({ consent_id: consentId, branch_name: "C1" });
    expect(await code(as(DOCB2, (db) => consentDocument(db, consentId)))).toBe("ERR_NOT_FOUND");
    expect((await as(DOC, (db) => consentPage(db, s.v))).plans[0].history[0].branch_name).toBeUndefined();
    // The patient may change their mind there.
    expect(await code(as(DOCB2, (db) => endRefusal(db, key(), v2, consentId, "Pasien berubah pikiran")))).toBe("ok");
  });

  it("a double click records one refusal; the same key with another reason is refused", async () => {
    const s = await planned([{ version: toxin, qty: 1 }]);
    const k = key();
    const one = await refuse(DOC, s.v, s.planId, s.ids, {}, k);
    const parts = await as(BDOC, (db) => refusalParts(db, s.v, s.planId)).catch((e) => e as Error);
    expect(parts).toBeInstanceOf(Error); // another clinic reads nothing
    const shown = (await h.admin.query(`select consent_text from procedure_consents where id = $1`, [one.consentId])).rows[0].consent_text as string;
    const again = (r: string) => as(DOC, (db) => refuseTreatment(db, k, { visitId: s.v, planId: s.planId, items: s.ids, reason: r, signer: "patient", shown, signature: png() }));
    expect(await again("Ingin mempertimbangkan dulu")).toEqual({ consentId: one.consentId, replayed: true });
    expect(await code(again("Alasan lain"))).toBe("ERR_IDEMPOTENCY_CONFLICT");
    expect((await h.admin.query(`select count(*)::int as n from procedure_consents where visit_id = $1`, [s.v])).rows[0].n).toBe(1);
  });

  it("refuses: wrong role, other branch, other clinic, closed visit, a text that differs, no reason, no signature, a minor signing alone, an item already begun", async () => {
    const s = await planned([{ version: toxin, qty: 1 }]);
    for (const who of [TH, BC, FO, FH, RO, PH]) expect(await code(refuse(who, s.v, s.planId, s.ids)), who.role).toBe("ERR_FORBIDDEN");
    for (const who of [DOCB2, BDOC]) expect(await code(refuse(who, s.v, s.planId, s.ids)), who.branch).toBe("ERR_NOT_FOUND");
    expect(await reason(refuse(DOC, s.v, s.planId, s.ids, { shown: "Teks lain" }))).toBe("plan_changed");
    expect(await reason(refuse(DOC, s.v, s.planId, s.ids, { reason: "x" }))).toBe("reason");
    expect(await reason(refuse(DOC, s.v, s.planId, []))).toBe("items");
    expect(await reason(refuse(DOC, s.v, s.planId, s.ids, { signature: Buffer.from("bukan gambar") }))).toBe("signature");
    const child = await planned([{ version: toxin, qty: 1 }], await patient(A, "Pasien Anak", "2015-01-01"));
    expect(await reason(refuse(DOC, child.v, child.planId, child.ids))).toBe("guardian_required");
    expect(await reason(refuse(DOC, child.v, child.planId, child.ids, { signer: "guardian", guardianName: "Ibu Sintetis", guardianRelation: "ibu" }))).toBe("ok");
    await consent(DOC, s.v, s.planId);
    await sign(s.examId);
    await h.admin.query(`insert into treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, performer_staff_id, identity_confirmed, started_by, started_as, start_command_key)
                         values ($1, $2, $3, $4, $5, true, $5, 'doctor', $6)`, [A.tenantId, A.b1, s.v, s.ids[0], DOC.staffId, key()]);
    expect(await reason(refuse(DOC, s.v, s.planId, s.ids))).toBe("item_started");
    const c = await planned([{ version: toxin, qty: 1 }]);
    const parts = await as(DOC, (db) => refusalParts(db, c.v, c.planId));
    await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [c.v]);
    expect(await reason(as(DOC, (db) => refuseTreatment(db, key(), { visitId: c.v, planId: c.planId, items: c.ids, reason: "Tidak jadi", signer: "patient", shown: refusalText(parts, c.ids, "Tidak jadi"), signature: png() })))).toBe("visit_closed");
  });

  it("leaves no clinical text in the audit log or the events", async () => {
    const s = await planned([{ version: facial, qty: 1 }]);
    const { consentId } = await refuse(DOC, s.v, s.planId, s.ids, { reason: "Takut nyeri sekali" });
    await as(DOC, (db) => endRefusal(db, key(), s.v, consentId, "Sudah tidak takut nyeri"));
    const log = (await h.admin.query(`select action, reason_code, to_jsonb(a)::text as t from audit_events a where object_id = $1 order by seq`, [consentId])).rows;
    expect(log.map((x) => [x.action, x.reason_code])).toEqual([["sign", "consent_refused"], ["sign", "consent_refusal_ended"]]);
    const ev = (await h.admin.query(`select type, to_jsonb(e)::text as t from domain_events e where aggregate_id = $1 order by occurred_at, id`, [consentId])).rows;
    expect(ev.map((x) => x.type)).toEqual(["ConsentRefused", "ConsentRefusalEnded"]);
    expect(JSON.stringify([log, ev])).not.toMatch(/nyeri|Facial/);
  });
});

describe("N05.2: what a treatment still waits for", () => {
  const points = (v: string, who: P = DOC) => as(who, (db) => treatmentOpenPoints(db, v));
  it("names review, consent and payment per item with the codes of the room; nothing blocks only when all are done", async () => {
    const s = await planned([{ version: peel, qty: 1 }]);
    await sign(s.examId);
    const row = async () => (await points(s.v)).items.find((i) => i.plan_item_id === s.ids[0])!.blockers.sort();
    expect(await row()).toEqual(["consent_missing", "contraindication_unresolved", "payment_unpaid"]);
    expect((await as(NUR, (db) => consentQueue(db, A.b1))).visits.find((x) => x.visit_id === s.v)!.plans[0]).toMatchObject({ consent: "none", unreviewed: 1, held: 0, refused: 0 });
    await as(DOC, (db) => reviewContraindication(db, key(), s.examId, s.ids[0], "blocked", "Sedang hamil"));
    expect((await as(NUR, (db) => consentQueue(db, A.b1))).visits.find((x) => x.visit_id === s.v)!.plans[0]).toMatchObject({ unreviewed: 0, held: 1 });
    await as(DOC, (db) => reviewContraindication(db, key(), s.examId, s.ids[0], "cleared"));
    await consent(DOC, s.v, s.planId);
    expect(await row()).toEqual(["payment_unpaid"]);
    const { consentId } = await refuse(DOC, s.v, s.planId, s.ids);
    expect(await row()).toEqual(["consent_refused", "payment_unpaid"]);
    await as(DOC, (db) => endRefusal(db, key(), s.v, consentId, "Pasien berubah pikiran"));
  });
  it("is for the clinical readers of the branch only", async () => {
    const s = await planned([{ version: toxin, qty: 1 }]);
    for (const who of [DOC, NUR, TH, FH, RO]) expect(await code(points(s.v, who)), who.role).toBe("ok");
    for (const who of [BC, FO, PH, DOCB2, BDOC]) expect(await code(points(s.v, who)), `${who.role} ${who.branch}`).toBe("ERR_NOT_FOUND");
  });
});

describe("N05.4: the signed document", () => {
  it("is the signed text, also after the template changed; opening it and its signature leave an audit row", async () => {
    const s = await planned([{ version: facial, qty: 1 }]);
    const t = await as(DOC, (db) => consentText(db, s.v, s.planId));
    const { consentId } = await consent(DOC, s.v, s.planId);
    await h.admin.query(`alter table catalog_versions disable trigger user`);
    try {
      await h.admin.query(`update catalog_versions set consent_template = 'Templat baru sama sekali.' where id = $1`, [facial]);
      expect((await as(DOC, (db) => consentText(db, s.v, s.planId))).text).toContain("Templat baru sama sekali.");
      const d = await as(RO, (db) => consentDocument(db, consentId));
      expect(d).toMatchObject({ text: t.text, content_hash: t.content_hash, state: "active", refusal: false, version: 1, signer: "patient", branch_name: "C1", reader_name: "Staf Persetujuan 7" });
    } finally {
      await h.admin.query(`update catalog_versions set consent_template = 'Templat persetujuan Facial Dasar.' where id = $1`, [facial]);
      await h.admin.query(`alter table catalog_versions enable trigger user`);
    }
    expect((await as(RO, (db) => consentSignature(db, consentId))).equals(png())).toBe(true);
    const log = (await h.admin.query(`select action, reason_code from audit_events where object_id = $1 order by seq`, [consentId])).rows.map((x) => [x.action, x.reason_code]);
    expect(log).toEqual([["sign", "consent_recorded"], ["clinical_read", "consent_document_viewed"], ["media_view", "consent_signature_viewed"]]);
    expect(await as(RO, (db) => visitConsents(db, s.v))).toMatchObject([{ id: consentId, version: 1, state: "active", refusal: false }]);
    for (const who of [BC, FO, PH, DOCB2, BDOC]) {
      expect(await code(as(who, (db) => consentDocument(db, consentId))), `${who.role} ${who.branch}`).toBe("ERR_NOT_FOUND");
      expect(await as(who, (db) => visitConsents(db, s.v)), who.role).toEqual([]);
    }
  });

  it("0665: consentDocument keeps captured_by, explained_by and withdrawal recorded_by of that day while reader_name uses the new name", async () => {
    const docExp = await person(A, "doctor", A.b1);
    const nurCap = await person(A, "nurse", A.b1);
    const roRead = await person(A, "records_officer", A.b1);
    await credential(A, docExp, "dokter", A.b1);
    await credential(A, nurCap, "perawat", A.b1);
    const nameOf = async (id: string) => (await h.admin.query(`select display_name from staff where id = $1`, [id])).rows[0].display_name as string;
    const [docOld, nurOld, roOld] = [await nameOf(docExp.staffId), await nameOf(nurCap.staffId), await nameOf(roRead.staffId)];

    const captureFull = async () => {
      const s = await planned([{ version: facial, qty: 1 }]);
      const t0 = await as(docExp, (db) => consentText(db, s.v, s.planId));
      await as(docExp, (db) => confirmExplanation(db, key(), { visitId: s.v, planId: s.planId, baseHash: t0.base_hash! }));
      const { consentId } = await consent(nurCap, s.v, s.planId);
      await as(nurCap, (db) => withdrawConsent(db, key(), consentId, "Pasien menunda"));
      const wt = await as(nurCap, (db) => withdrawalText(db, consentId));
      await as(nurCap, (db) => signWithdrawal(db, key(), { consentId, expectedHash: wt.content_hash, signature: png() }));
      return consentId;
    };

    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
    await as(FH, (db) => setConsentRule(db, key(), A.b1, { rule: "text", from: today, reason: "Uji dokumen persetujuan", responsible: "dr. Penanggung Jawab", responsibleOn: today }));
    try {
      const c1 = await captureFull();
      await as(OWN, (db) => setStaffName(db, docExp.staffId, { seen: docOld, name: "dr. Nama Baru Penjelas", reason: "Perbaikan nama dokter" }));
      await as(OWN, (db) => setStaffName(db, nurCap.staffId, { seen: nurOld, name: "Ns. Nama Baru Pencatat", reason: "Perbaikan nama perawat" }));
      await as(OWN, (db) => setStaffName(db, roRead.staffId, { seen: roOld, name: "RM Nama Baru Pembaca", reason: "Perbaikan nama perekam" }));

      const d1 = await as(roRead, (db) => consentDocument(db, c1));
      expect(d1.captured_by_name).toBe(nurOld);
      expect(d1.explained_by_name).toBe(docOld);
      expect(d1.withdrawal?.recorded_by_name).toBe(nurOld);
      expect(d1.reader_name).toBe("RM Nama Baru Pembaca");

      const c2 = await captureFull();
      const d2 = await as(roRead, (db) => consentDocument(db, c2));
      expect(d2.captured_by_name).toBe("Ns. Nama Baru Pencatat");
      expect(d2.explained_by_name).toBe("dr. Nama Baru Penjelas");
      expect(d2.withdrawal?.recorded_by_name).toBe("Ns. Nama Baru Pencatat");
      expect(d2.reader_name).toBe("RM Nama Baru Pembaca");
    } finally {
      await as(FH, (db) => setConsentRule(db, key(), A.b1, { rule: "text", from: null, reason: "Selesai uji dokumen" }));
    }
  });
});

describe("N05.5: Belum Ditandatangani for the records officer", () => {
  it("lists patient, doctor and date of the branch's drafts, with no visit to open and no clinical text", async () => {
    const s = await planned([{ version: toxin, qty: 1 }], await patient(A, "Pasien Draf Kemarin"));
    await h.admin.query(`alter table visits disable trigger user`);
    await h.admin.query(`update visits set checked_in_at = checked_in_at - interval '2 days' where id = $1`, [s.v]);
    await h.admin.query(`alter table visits enable trigger user`);
    const row = (await as(RO, (db) => unsignedExams(db, A.b1))).exams.find((x) => x.exam_id === s.examId)!;
    expect(Object.keys(row).sort()).toEqual(["author_id", "author_name", "checked_in_at", "days", "exam_id", "patient_mrn", "patient_name"]);
    expect(row).toMatchObject({ patient_name: "Pasien Draf Kemarin", days: 2, author_id: DOC.staffId });
    expect((await as(FH, (db) => unsignedExams(db, A.b1))).exams.find((x) => x.exam_id === s.examId)?.visit_id).toBe(s.v);
    expect(await code(as(RO, (db) => unsignedExams(db, A.b2)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(RO, (db) => unsignedExams(db, B.b1)))).toBe("ERR_NOT_FOUND");
    for (const who of [NUR, TH, BC, FO, PH]) expect(await code(as(who, (db) => unsignedExams(db, A.b1))), who.role).toBe("ERR_FORBIDDEN");
  });
});
