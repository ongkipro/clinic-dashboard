// HYG-AUDIT-22 (button sweep P1, lane clinical). Through the real server actions and loaders against a real database;
// only the request layer is replaced (requestContext, appPool). Synthetic data (MIG-2).
// 1. Kirim ke Kasir on the exam sheet: the examining doctor of a visit without a BC confirms the selection
//    (selection_confirm, as the BC does) after signing; the visit is then in Kasir ▸ Siap ditagih. The key survives an
//    unknown outcome (a retry with the same key replays, never a second selection); once per visit; another tenant's
//    doctor is refused and writes nothing.
// 2. A late record correction in Persetujuan shows the approver the correction field by field (before / after), read
//    through record_get (one audited clinical read); another tenant's approver gets nothing; an approver who cannot read
//    the record here is not offered Setujui. HYG-AUDIT-55 (0169): record_correct no longer opens one, so the pending row is
//    seeded as 0071 wrote it; approving it is refused (correction_window_closed), rejecting closes it.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import type { ActingContext } from "../../src/modules/org/identity";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));

const { APP_GROUP_ROLE, withTenantContext } = await import("../../src/db/rls/context");
const { openAppPool } = await import("../../src/db/rls/pool");
const { decideApproval } = await import("../../src/modules/approvals/approvals");
const { publish } = await import("../../src/modules/catalog/catalog");
const { kasirQueue } = await import("../../src/modules/cashier/kasir/kasir");
const { addPlanItem, createPlan, openExam, saveExam } = await import("../../src/modules/clinical/exam/exam");
const { openIntake } = await import("../../src/modules/clinical/intake/intake");
const { confirmSelection } = await import("../../src/modules/pharmacy/pharmacy");
const { CommandError } = await import("../../src/lib/command");
const { signRecord } = await import("../../src/modules/clinical/records/records");
const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const { renderedContext } = await import("../../src/modules/org/context/context");
const { createHarness, testPool } = await import("../rls/harness");
const { stepUpForTests } = await import("../support/step-up");
const exam = await import("../../src/app/(app)/pemeriksaan/actions");
const sheet = await import("../../src/app/(app)/pemeriksaan/data");
const persetujuan = await import("../../src/app/(app)/persetujuan/data");
const { correctionRows } = await import("../../src/app/(app)/persetujuan/koreksi/delta");

process.env.DEPLOY_ENV = "local";

type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner"];
let h: Awaited<ReturnType<typeof createHarness>>;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
let A: T; let B: T;
let OWN: P; let FH: P; let RO: P; let ROB2: P; let RO12: P; let DOC: P; let DOC2: P; let BC: P; let FO: P; let BDOC: P; let BRO: P;
let laser: string;
const key = () => crypto.randomUUID();

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Sapu Klinis Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("K1"), b2: await br("K2") };
}
async function person(t: T, role: Role, branch?: string, also: string[] = []): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`swc${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Sapu ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of [branch ?? t.b1, ...also]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branch ?? t.b1 };
}
const ctxOf = async (p: P): Promise<ActingContext> => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await ctxOf(p), fn);
const actAs = async (p: P) => { io.rc = { kind: "ok", active: { context: await ctxOf(p), roles: [p.role] } }; };
async function visit(t: T, branch = t.b1): Promise<string> {
  const pid = (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     select $1, 'RM-' || lpad((count(*) + 1)::text, 6, '0'), 'Pasien Sapu', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2,
            (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier' from patients where tenant_id = $1 returning id`, [t.tenantId, branch])).rows[0].id as string;
  return (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', (select s.id from staff s where s.tenant_id = $1 limit 1)) returning id`,
    [t.tenantId, branch, pid])).rows[0].id as string;
}
// A signed examination by `doc` with one plan of the laser (qty 1): visit, examination, plan item. `sign: false` leaves
// the draft; `bc` opens the BC intake first.
async function signedWithPlan(doc: P, t: T, o: { sign?: boolean; bc?: P } = {}) {
  const v = await visit(t, doc.branch);
  if (o.bc) await as(o.bc, (db) => openIntake(db, key(), v));
  const { examId } = await as(doc, (db) => openExam(db, key(), v));
  await as(doc, (db) => saveExam(db, key(), examId, { subjective: "Flek di pipi", assessment: "Melasma epidermal", icd10_codes: ["L81.1"], vitals: { nadi: 78 } }));
  const { planId } = await as(doc, (db) => createPlan(db, key(), examId, "Program Flek", "Melasma"));
  const { itemId } = await as(doc, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: laser, qty: 1 }));
  if (o.sign !== false) await as(doc, (db) => signRecord(db, key(), examId, stepUpForTests()));
  return { v, examId, itemId };
}
async function kasirForm(p: P, v: string, item: string, k = key(), qty = "") {
  await actAs(p);
  const c = renderedContext(await ctxOf(p));
  const f = new FormData();
  f.append("ctx_t", c.t); f.append("ctx_r", c.r); f.append("ctx_b", c.b);
  f.append("key", k); f.append("visit", v); f.append("item", item);
  if (qty) f.append(`qty_${item}`, qty);
  return f;
}
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
const selections = async (v: string) => (await h.admin.query(`select confirmed_as, guiding_bc_staff_id, closing_bc_staff_id from selections where visit_id = $1`, [v])).rows;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.pool = app;
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head"); RO = await person(A, "records_officer"); ROB2 = await person(A, "records_officer", A.b2);
  RO12 = await person(A, "records_officer", A.b2, [A.b1]); // acts at branch 2, also holds branch 1
  DOC = await person(A, "doctor"); DOC2 = await person(A, "doctor"); BC = await person(A, "bc"); FO = await person(A, "fo_cashier");
  BDOC = await person(B, "doctor"); BRO = await person(B, "records_officer");
  const v = await as(OWN, (db) => publish(db, { kind: "service", code: "SW-LSR" }, {
    name: "Laser Sapu", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 900_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", consent_template: "Templat laser.", delegation: "Dokter", aftercare_text: "Perawatan",
    eligibility: [{ role: "doctor", mode: "performs" }], material_formula: [],
  } as never, "Layanan baru"));
  if (v.approvalId) await as(FH, (db) => decideApproval(db, v.approvalId!, true));
  laser = v.versionId;
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

it("keeps the peel safety questions after a price change supersedes the planned version", async () => {
  const fields = { name: "Peeling Uji", category: "peeling_chemical", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 400_000 } as const;
  const first = await as(OWN, (db) => publish(db, { kind: "service", code: "SW-PEEL" }, fields, "Layanan baru"));
  if (first.approvalId) await as(FH, (db) => decideApproval(db, first.approvalId!, true));
  const v = await visit(A, DOC.branch);
  const { examId } = await as(DOC, (db) => openExam(db, key(), v));
  const { planId } = await as(DOC, (db) => createPlan(db, key(), examId, "Program Uji", "Melasma"));
  await as(DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: first.versionId, qty: 1 }));
  const next = await as(OWN, (db) => publish(db, { itemId: first.itemId }, { ...fields, normal_price: 410_000 }, "Ubah harga"));
  if (next.approvalId) await as(FH, (db) => decideApproval(db, next.approvalId!, true));
  await actAs(DOC);
  const page = await sheet.loadSheet(v);
  if (page.kind !== "ok") throw new Error("not read");
  expect(page.catalog.map((x) => x.versionId)).not.toContain(first.versionId);
  const { doctorQuestions } = await import("../../src/app/(app)/pemeriksaan/safety");
  expect(doctorQuestions({ booked: null, planned: page.plannedCategories, intake: null, answered: {}, sex: "female", birthDate: null, on: page.sheet.visit.checked_in_at })).toContain("sunburn");
});

describe("Kirim ke Kasir on the exam sheet (visit without a BC)", () => {
  it("the examining doctor confirms after signing; the visit is Siap ditagih; a retry with the same key replays", async () => {
    const s = await signedWithPlan(DOC, A);
    await actAs(DOC);
    const before = await sheet.loadSheet(s.v);
    expect(before.kind === "ok" && before.selection).toBe("not_started");
    const k = key();
    const r = await exam.sendToKasirAction({ n: 3 }, await kasirForm(DOC, s.v, s.itemId, k, "2"));
    expect(r).toMatchObject({ ok: expect.stringContaining("dikirim ke Kasir"), n: 4 });
    expect(await selections(s.v)).toEqual([{ confirmed_as: "doctor", guiding_bc_staff_id: null, closing_bc_staff_id: null }]);
    expect((await h.admin.query(`select quantity::text q from selection_items where visit_id = $1`, [s.v])).rows).toEqual([{ q: "2" }]);
    // The same key again (a retry after an unknown outcome): the stored answer, not a second selection.
    expect(await exam.sendToKasirAction({ n: 4 }, await kasirForm(DOC, s.v, s.itemId, k, "2"))).toMatchObject({ ok: expect.any(String) });
    expect(await selections(s.v)).toHaveLength(1);
    // A new key: once per visit.
    expect(await exam.sendToKasirAction({}, await kasirForm(DOC, s.v, s.itemId))).toMatchObject({ error: "Pilihan kunjungan ini sudah dikonfirmasi dan dikirim ke Kasir." });
    const q = await as(FO, (db) => kasirQueue(db, A.b1));
    expect(q.ready.map((x) => x.visit_id)).toContain(s.v);
    await actAs(DOC);
    const after = await sheet.loadSheet(s.v);
    expect(after.kind === "ok" && after.selection).toBe("done");
  });

  it("refuses an empty choice and a bad quantity before the database; another tenant's doctor writes nothing", async () => {
    const s = await signedWithPlan(DOC, A);
    const empty = await kasirForm(DOC, s.v, s.itemId);
    empty.delete("item");
    expect(await exam.sendToKasirAction({}, empty)).toMatchObject({ error: "Pilih minimal satu item yang diambil pasien." });
    expect(await exam.sendToKasirAction({}, await kasirForm(DOC, s.v, s.itemId, key(), "0,00001"))).toMatchObject({ error: expect.stringContaining("Jumlah") });
    // A form rendered in another context (HYG-009 B2-1) is refused before the database.
    const stale = await kasirForm(DOC, s.v, s.itemId);
    stale.set("ctx_r", "owner");
    expect(await exam.sendToKasirAction({}, stale)).toMatchObject({ error: (await import("../../src/modules/org/context/context")).STALE_CONTEXT });
    const r = await exam.sendToKasirAction({}, await kasirForm(BDOC, s.v, s.itemId));
    expect(r.error).toBeTruthy();
    expect(r.ok).toBeUndefined();
    expect(await selections(s.v)).toEqual([]);
    expect((await h.admin.query(`select selection from visits where id = $1`, [s.v])).rows[0].selection).toBe("not_started");
  });
});

describe("the records officer reads records, not the work of the doctor (A4 F06, 07 and 19:151)", () => {
  it("no queue of today and no prices in the plan; the unsigned records stay; the facility head sees both", async () => {
    const s = await signedWithPlan(DOC, A);
    const page = async (p: P) => { await actAs(p); const q = await sheet.loadQueue(); const one = await sheet.loadSheet(s.v); if (q.kind !== "ok" || one.kind !== "ok") throw new Error("not read"); return { q, items: one.sheet.plans.flatMap((x) => x.items) }; };
    const ro = await page(RO); const fh = await page(FH);
    expect(ro.q.queue.visits).toEqual([]);
    expect(ro.q.unsigned).not.toBeNull();
    expect(ro.items.map((i) => [i.id, i.unit_price, i.line_total])).toEqual([[s.itemId, null, null]]);
    expect(fh.q.queue.visits.map((v) => v.id)).toContain(s.v);
    expect(fh.items[0].unit_price).toBeGreaterThan(0);
  });
});

describe("Kirim ke Kasir: the doctor path is bound in the database (0156, review F1/F2)", () => {
  const confirm = (p: P, v: string, item: string) => why(as(p, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: item }] })));

  it("another doctor of the branch is refused; nothing is written", async () => {
    const s = await signedWithPlan(DOC, A);
    expect(await confirm(DOC2, s.v, s.itemId)).toBe("ERR_FORBIDDEN:only the examining doctor confirms");
    expect(await exam.sendToKasirAction({}, await kasirForm(DOC2, s.v, s.itemId))).toMatchObject({ error: "Hanya dokter pemeriksa kunjungan ini yang mengirim pilihan ke Kasir." });
    expect(await selections(s.v)).toEqual([]);
  });

  it("the examining doctor before signing is refused; nothing is written", async () => {
    const s = await signedWithPlan(DOC, A, { sign: false });
    expect(await confirm(DOC, s.v, s.itemId)).toBe("ERR_VERSION_CONFLICT:the examination is not signed");
    expect(await selections(s.v)).toEqual([]);
  });

  it("a visit with an opened BC intake is refused for the doctor; the BC still confirms", async () => {
    const s = await signedWithPlan(DOC, A, { bc: BC });
    expect(await confirm(DOC, s.v, s.itemId)).toBe("ERR_VERSION_CONFLICT:a BC accompanies this visit");
    expect(await selections(s.v)).toEqual([]);
    expect(await confirm(BC, s.v, s.itemId)).toBe("ok");
    expect(await selections(s.v)).toEqual([{ confirmed_as: "bc", guiding_bc_staff_id: BC.staffId, closing_bc_staff_id: BC.staffId }]);
  });

  it("race: a BC opening the intake while the doctor confirms; the visit row lock serialises them", async () => {
    const s = await signedWithPlan(DOC, A);
    let release!: () => void;
    const hold = new Promise<void>((r) => { release = r; });
    let opened!: () => void;
    const isOpen = new Promise<void>((r) => { opened = r; });
    // The BC's transaction opens the intake and stays open (uncommitted).
    const bcTx = as(BC, async (db) => { await openIntake(db, key(), s.v); opened(); await hold; });
    await isOpen;
    let settled = false;
    const doc = confirm(DOC, s.v, s.itemId).finally(() => { settled = true; });
    await new Promise((r) => setTimeout(r, 400));
    expect(settled).toBe(false); // waits on the visit row
    release();
    await bcTx;
    expect(await doc).toBe("ERR_VERSION_CONFLICT:a BC accompanies this visit");
    expect(await selections(s.v)).toEqual([]);
  });
});

describe("late record correction in Persetujuan shows the correction", () => {
  async function late() {
    const s = await signedWithPlan(DOC, A);
    await h.admin.query(`alter table examinations disable trigger examinations_guard`);
    try {
      await h.admin.query(`update examinations set signed_at = signed_at - interval '50 hours' where id = $1`, [s.examId]);
    } finally {
      await h.admin.query(`alter table examinations enable always trigger examinations_guard`);
    }
    // A pending late correction requested before 0169 (the approval and the row as 0071 wrote them).
    const id = crypto.randomUUID();
    const approval = (await h.admin.query(
      `insert into approvals (tenant_id, branch_id, type, subject_kind, subject_id, state, requested_by, requested_as, request_reason)
       values ($1, $2, 'record_late_correction', 'record_correction', $3, 'pending', $4, 'doctor', 'Salah ketik asesmen') returning id`,
      [A.tenantId, A.b1, id, DOC.staffId])).rows[0].id as string;
    await h.admin.query(
      `insert into record_corrections (id, tenant_id, branch_id, examination_id, delta, reason, approval_id, requested_by, requested_as)
       values ($1, $2, $3, $4, $5::jsonb, 'Salah ketik asesmen', $6, $7, 'doctor')`,
      [id, A.tenantId, A.b1, s.examId, JSON.stringify({ assessment: "Melasma campuran", icd10_codes: ["L81.1", "L81.4"] }), approval, DOC.staffId]);
    return { ...s, approval };
  }
  const audited = async (examId: string, role: string) =>
    (await h.admin.query(`select count(*)::int c from audit_events where object_id = $1 and reason_code = 'record_viewed' and acting_role = $2`, [examId, role])).rows[0].c as number;

  it("the records officer sees before / after per field, through the audited reader, with the sheet link", async () => {
    const s = await late();
    await actAs(RO);
    const d = await persetujuan.loadDetail(s.approval);
    if (d.kind !== "ok") throw new Error(d.kind);
    expect(d.detail.blocked).toBeNull();
    expect(d.correction).toEqual({
      kind: "ok", visitId: s.v, examVersion: 1, applied: false,
      rows: [
        { label: "Asesmen", before: "Melasma epidermal", after: "Melasma campuran" },
        { label: "ICD-10", before: "L81.1 Kloasma / melasma", after: "L81.1 Kloasma / melasma, L81.4 Hiperpigmentasi melanin lain" },
      ],
    });
    expect(await audited(s.examId, "records_officer")).toBe(1);
    // 0169: approving is refused (no version is written); rejecting closes it; the record stays at version 1.
    expect(await why(as(FH, (db) => decideApproval(db, s.approval, true)))).toBe("ERR_VERSION_CONFLICT:correction_window_closed");
    await as(FH, (db) => decideApproval(db, s.approval, false, "Lewat 2x24 jam, gunakan adendum"));
    await actAs(FH);
    const done = await persetujuan.loadDetail(s.approval);
    if (done.kind !== "ok") throw new Error(done.kind);
    expect(done.correction).toMatchObject({ kind: "ok", applied: false, examVersion: 1, rows: [{ label: "Asesmen", before: "Melasma epidermal", after: "Melasma campuran" }, { label: "ICD-10" }] });
    expect((await h.admin.query(`select count(*)::int c from record_versions where examination_id = $1`, [s.examId])).rows[0].c).toBe(1);
  });

  it("another tenant's approver gets nothing; an approver at another branch is not offered the decision blind", async () => {
    const s = await late();
    await actAs(BRO);
    expect((await persetujuan.loadDetail(s.approval)).kind).toBe("not-found");
    expect(await audited(s.examId, "records_officer")).toBe(0);
    // A records officer of branch 2 only: the approval is not theirs to read.
    await actAs(ROB2);
    expect((await persetujuan.loadDetail(s.approval)).kind).toBe("not-found");
    // A records officer who also holds branch 1 but acts at branch 2: the approval reads, the record does not; no
    // Setujui is rendered and the database refuses a direct decision (0156), writing no version.
    await actAs(RO12);
    const d = await persetujuan.loadDetail(s.approval);
    if (d.kind !== "ok") throw new Error(d.kind);
    expect(d.detail.blocked).toBeNull();
    expect(d.correction).toEqual({ kind: "unavailable" });
    expect(await audited(s.examId, "records_officer")).toBe(0);
    // approval_decide itself admits them (a branch they hold); the 0156 trigger refuses (the raw message, then the reason
    // the approvals module passes on).
    const raw = (approve: boolean) => as(RO12, (db) => db.query(`select approval_decide($1, $2, $3)`, [s.approval, approve, approve ? null : "Tidak jelas"])).then(() => "ok", (e: Error) => e.message);
    expect(await raw(true)).toBe("ERR_FORBIDDEN: the approver cannot read the record here");
    expect(await raw(false)).toBe("ERR_FORBIDDEN: the approver cannot read the record here");
    expect(await why(as(RO12, (db) => decideApproval(db, s.approval, true)))).toBe("ERR_FORBIDDEN:the approver cannot read the record here");
    expect((await h.admin.query(`select state from approvals where id = $1`, [s.approval])).rows[0].state).toBe("pending");
    expect((await h.admin.query(`select count(*)::int c from record_versions where examination_id = $1`, [s.examId])).rows[0].c).toBe(1);
    // The same person acting at branch 1 reads it and decides.
    const at1 = { ...RO12, branch: A.b1 };
    await actAs(at1);
    const d1 = await persetujuan.loadDetail(s.approval);
    expect(d1.kind === "ok" && d1.correction?.kind).toBe("ok");
    expect(await why(as(at1, (db) => decideApproval(db, s.approval, true)))).toBe("ERR_VERSION_CONFLICT:correction_window_closed");
    expect(await why(as(at1, (db) => decideApproval(db, s.approval, false, "Lewat 2x24 jam")))).toBe("ok");
  });

  it("clinical reads unavailable (tenant closed for them): nothing shown, no decision", async () => {
    const s = await late();
    await h.admin.query(`update tenants_registry set lifecycle_state = 'onboarding' where id = $1`, [A.tenantId]);
    try {
      await actAs(RO);
      const d = await persetujuan.loadDetail(s.approval);
      if (d.kind !== "ok") throw new Error(d.kind);
      expect(d.correction).toEqual({ kind: "unavailable" });
      expect(await why(as(RO, (db) => decideApproval(db, s.approval, true)))).toMatch(/^ERR_/);
      expect((await h.admin.query(`select state from approvals where id = $1`, [s.approval])).rows[0].state).toBe("pending");
    } finally {
      await h.admin.query(`update tenants_registry set lifecycle_state = 'live' where id = $1`, [A.tenantId]);
    }
  });

  it("correctionRows lists only the changed keys, in the sheet's order", () => {
    expect(correctionRows({ subjective: "a", vitals: { nadi: 80 }, template_key: null, template_values: {} },
      { vitals: { nadi: 90, suhu_c10: 365 }, template_key: "jerawat", template_values: { derajat: "ringan" } })).toEqual([
      { label: "Templat", before: "Belum diisi", after: "Jerawat" },
      { label: "Isian templat", before: "Belum diisi", after: "Derajat ringan" },
      { label: "Tanda vital", before: "Nadi 80 x/menit", after: "Nadi 90 x/menit · Suhu 36,5 °C" },
    ]);
    // a second template comes with its figure, without a new key (0612)
    expect(correctionRows({ template_key: "jerawat", template_values: { derajat: "ringan" } }, { template_values: { derajat: "ringan", kerutan: "2" } })).toEqual([
      { label: "Templat", before: "Jerawat", after: "Jerawat, Penuaan" },
      { label: "Isian templat", before: "Derajat ringan", after: "Derajat ringan, Kerutan (1–5) 2" },
    ]);
  });
});
