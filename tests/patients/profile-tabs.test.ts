// HYG-AUDIT-34 (PR-49, NEEDS-REVIEW #3): the Profil Pasien 360° tabs on a real database. Each tab comes from a reader that already
// exists and only for the roles it admits (07): visits for the scheduling readers, record content for doctor / records officer /
// facility head through the audited record_get, packages and bills for the cashier roles, WhatsApp headers for the inbox roles.
// Nurse, FO and finance never get record content; another tenant's patient yields nothing; contact masking follows 07 ◐; every
// tab covers the merge cluster (PR-85) and Resep opens signed prescriptions only.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { flagComplaint, takeComplaint } from "../../src/modules/clinical/complaints/complaints";
import { openComplaintHandler } from "../../src/modules/clinical/complaints/followed";
import { openExam, saveExam } from "../../src/modules/clinical/exam/exam";
import { patientCautions } from "../../src/modules/clinical/intake/intake";
import { listMedia } from "../../src/modules/clinical/media/media";
import { patientPlans } from "../../src/modules/clinical/plans/plans";
import { patientProgress } from "../../src/modules/clinical/progress/progress";
import { sessionsLeft } from "../../src/modules/packages/sessions-left";
import { PROFILE_READERS as ROLES } from "../../src/modules/patients/profile";
import { lastSessions } from "../../src/modules/treatment/record";
import { addRecordAddendum, signRecord } from "../../src/modules/clinical/records/records";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { mergePatients, unmergePatients } from "../../src/modules/patients/merge/merge";
import { CAUTION_READERS, contactView, CONTACT_MASKED, loadTabs, NURSES, overviewParts, profileTabs, tabOf, type Tabs } from "../../src/app/(app)/pasien/[id]/tabs";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { stepUpForTests } from "../support/step-up";

process.env.DEPLOY_ENV = "local"; // synthetic data only (MIG-2)

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "central_cs"];
const key = () => crypto.randomUUID();

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Profil 360 Sintetis', 'emkm')`, [tenantId]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'P1', 'Cabang Satu', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1 };
}
async function person(t: T, role: Role, at: string = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`p360${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `dr. Profil ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const branch = TENANT_WIDE.includes(role) ? undefined : at;
  if (branch) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const tabs = (p: P, patient: string) => as(p, (db) => loadTabs(db, p.role, patient, p.branch ?? null));
const kinds = (t: Tabs) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v.kind]));
const views = async (id: string, reason: string) =>
  Number((await h.admin.query(`select count(*) from audit_events where object_id = $1 and reason_code = $2`, [id, reason])).rows[0].count);
const recordViews = (exam: string) => views(exam, "record_viewed");
async function newPatient(t: T, mrn: string, name: string, by: string, at: string = t.b1): Promise<string> {
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, $2, $3, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $4, $5, 'fo_cashier') returning id`,
    [t.tenantId, mrn, name, at, by],
  )).rows[0].id as string;
}
// Fixture rows written as the database owner with the user triggers off (the writers are tested in their own suites).
async function raw(table: string, sql: string, args: unknown[]): Promise<string> {
  await h.admin.query(`alter table ${table} disable trigger user`);
  try {
    return (await h.admin.query(sql, args)).rows[0].id as string;
  } finally {
    await h.admin.query(`alter table ${table} enable trigger user`);
  }
}

let A: T;
let B: T;
const R: Partial<Record<Role, P>> = {};
let BFO: P; let BOWN: P; let BFIN: P; let BDOC: P;
let patientId: string;
let examId: string;
let visitId: string;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  for (const r of ["owner", "finance", "manager", "fo_cashier", "central_cs", "bc", "doctor", "nurse", "therapist", "admin_pusat", "records_officer", "facility_head", "pharmacist"] as Role[]) {
    R[r] = await person(A, r);
  }
  BFO = await person(B, "fo_cashier");
  BOWN = await person(B, "owner");
  BFIN = await person(B, "finance");
  BDOC = await person(B, "doctor");
  patientId = (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-000001', 'Rina Profil', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`,
    [A.tenantId, A.b1, R.fo_cashier!.staffId],
  )).rows[0].id as string;
  // One closed-in-the-past walk-in visit with a signed record (the record-copy fixture shape).
  const visit = (await h.admin.query(
    `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, now() - interval '1 day') returning id`,
    [A.tenantId, A.b1, patientId, R.fo_cashier!.staffId],
  )).rows[0].id as string;
  visitId = visit;
  ({ examId } = await as(R.doctor!, (db) => openExam(db, key(), visit)));
  await as(R.doctor!, (db) => saveExam(db, key(), examId, {
    subjective: "Jerawat di dagu", objective: "Papul di dagu", assessment: "Akne vulgaris ringan", plan_note: "Kontrol dua minggu", icd10_codes: ["L70.0"], vitals: {},
  }));
  await as(R.doctor!, (db) => signRecord(db, key(), examId, stepUpForTests()));
}, 300_000);
afterAll(async () => {
  await owner?.end();
  await app?.end();
  await h?.close();
});

describe("Profil Pasien 360° tabs per role (07)", () => {
  it("each role gets exactly the tabs its readers admit", async () => {
    const expected: Partial<Record<Role, Record<string, string>>> = {
      owner: { visits: "ok", records: "none", treatments: "none", prescriptions: "none", packages: "ok", paidNotDone: "ok", invoices: "ok", conversations: "ok" },
      finance: { visits: "none", records: "none", treatments: "none", prescriptions: "none", packages: "ok", paidNotDone: "ok", invoices: "ok", conversations: "none" },
      manager: { visits: "ok", records: "none", treatments: "none", prescriptions: "none", packages: "ok", paidNotDone: "ok", invoices: "ok", conversations: "ok" },
      fo_cashier: { visits: "ok", records: "none", treatments: "none", prescriptions: "none", packages: "ok", paidNotDone: "ok", invoices: "ok", conversations: "ok" },
      central_cs: { visits: "ok", records: "none", treatments: "none", prescriptions: "none", packages: "none", paidNotDone: "none", invoices: "none", conversations: "ok" },
      bc: { visits: "ok", records: "none", treatments: "none", prescriptions: "none", packages: "none", paidNotDone: "none", invoices: "none", conversations: "ok" },
      doctor: { visits: "ok", records: "ok", treatments: "ok", prescriptions: "ok", packages: "none", paidNotDone: "none", invoices: "none", conversations: "none" },
      nurse: { visits: "ok", records: "none", treatments: "none", prescriptions: "none", packages: "none", paidNotDone: "none", invoices: "none", conversations: "none" },
      records_officer: { visits: "none", records: "ok", treatments: "ok", prescriptions: "ok", packages: "none", paidNotDone: "none", invoices: "none", conversations: "none" },
      facility_head: { visits: "none", records: "ok", treatments: "ok", prescriptions: "ok", packages: "none", paidNotDone: "none", invoices: "none", conversations: "none" },
      pharmacist: { visits: "none", records: "none", treatments: "none", prescriptions: "ok", packages: "none", paidNotDone: "none", invoices: "none", conversations: "none" },
    };
    for (const [role, want] of Object.entries(expected)) expect(kinds(await tabs(R[role as Role]!, patientId)), role).toEqual(want);
  });

  it("the scheduling readers see the visit; the cashier roles see the balance and the scope of their bills", async () => {
    for (const r of ["owner", "fo_cashier", "nurse", "bc"] as Role[]) {
      const t = await tabs(R[r]!, patientId);
      expect(t.visits.kind === "ok" && t.visits.data.map((v) => [v.kind, v.closed, v.branch]), r).toEqual([["walk_in", false, "Cabang Satu"]]);
    }
    const fo = await tabs(R.fo_cashier!, patientId);
    expect(fo.packages.kind === "ok" && fo.packages.data.balance).toBe(0);
    expect(fo.invoices).toEqual({ kind: "ok", data: { scope: "branch", rows: [], capped: false } });
    expect((await tabs(R.owner!, patientId)).invoices).toEqual({ kind: "ok", data: { scope: "tenant", rows: [], capped: false } });
  });

  it("record content opens only through record_get, one audit event per open; clinical tabs stay empty for non-clinical roles", async () => {
    const before = await recordViews(examId);
    const doc = await tabs(R.doctor!, patientId);
    expect(doc.records.kind === "ok" && doc.records.data.map((r) => [r.state, r.activeBranch, r.summary])).toEqual([
      ["signed", true, { assessment: "Akne vulgaris ringan", icd10: ["L70.0"], plan: "Kontrol dua minggu", addenda: [] }],
    ]);
    expect(await recordViews(examId)).toBe(before + 1);
    // HYG-AUDIT-55 (0169): a signed addendum shows after the summary, with its author and date; the content is unchanged.
    await as(R.doctor!, (db) => addRecordAddendum(db, key(), examId, "Jerawat membaik, lanjut Kontrol dua minggu.", "Tambahan catatan", stepUpForTests()));
    const withAdd = await tabs(R.doctor!, patientId);
    const sum = withAdd.records.kind === "ok" ? withAdd.records.data[0].summary : null;
    expect(sum?.assessment).toBe("Akne vulgaris ringan");
    expect(sum?.addenda).toEqual([expect.stringMatching(/^Jerawat membaik, lanjut Kontrol dua minggu\. \(.+, \d+ .+ \d{4}\)$/)]);
    // Roles without the 07 clinical-content cell: no record tab, no audited read, nothing clinical anywhere in their tabs.
    for (const r of ["nurse", "fo_cashier", "owner", "finance", "bc", "central_cs", "manager"] as Role[]) {
      const t = await tabs(R[r]!, patientId);
      expect(t.records.kind, r).toBe("none");
      expect(JSON.stringify(t), r).not.toMatch(/Akne|L70|Kontrol dua|Jerawat/);
    }
    expect(await recordViews(examId)).toBe(before + 2); // the two doctor opens above
  });

  it("only the open tab is read: the overview and the other tabs open no record, Rekam Medis does", async () => {
    const before = await recordViews(examId);
    const show = (role: Role, section?: string) => { const t = tabOf(profileTabs(role), section); return as(R[role]!, (db) => loadTabs(db, role, patientId, R[role]!.branch ?? null, t.sections)); };
    expect((await show("doctor")).records.kind).toBe("none");
    expect((await show("doctor", "persetujuan")).records.kind).toBe("none");
    const money = await show("fo_cashier", "tagihan");
    expect([money.packages.kind, money.invoices.kind, money.visits.kind]).toEqual(["ok", "ok", "none"]);
    expect(await recordViews(examId)).toBe(before);
    expect((await show("doctor", "resep")).records.kind).toBe("ok");
    expect(await recordViews(examId)).toBe(before + 1);
    // An address that names a section of another role opens the overview and reads no record.
    expect((await show("fo_cashier", "rekam-medis")).records.kind).toBe("none");
  });

  it("the tabs of a role hold each of its sections once, the overview first; an unknown section opens the overview", () => {
    const of = (role: Role) => profileTabs(role).map((t) => `${t.label}: ${t.sections.join(" ")}`);
    expect(of("doctor")).toEqual(["Ringkasan: ringkasan dokter-utama catatan-layanan", "Kunjungan: kunjungan", "Rencana: rencana rutinitas", "Rekam Medis: rekam-medis tindakan resep surat salinan", "Foto & Dokumen: foto", "Paket & Saldo: paket-saldo", "Persetujuan: persetujuan", "Data Diri: data-diri wali"]);
    expect(of("manager")).toEqual(["Ringkasan: ringkasan dokter-utama catatan-layanan bc-pendamping", "Kunjungan: kunjungan", "Paket & Tagihan: paket-saldo belum-dikerjakan tagihan voucher", "Persetujuan: persetujuan", "Komunikasi: komunikasi", "Data Diri: data-diri wali halaman-pasien sumber diajak-oleh"]);
    // A role without a card of its own opens on the civil data.
    expect(of("records_officer")[0]).toBe("Ringkasan: ringkasan data-diri wali");
    expect(of("pharmacist")[0]).toBe("Ringkasan: ringkasan data-diri wali");
    const withLog = ROLES.filter((r) => profileTabs(r).some((t) => t.sections.includes("riwayat-akses")));
    expect(withLog).toEqual(["owner", "facility_head"]);
    const tabs = profileTabs("fo_cashier");
    expect(tabOf(tabs, "tagihan").id).toBe("paket-saldo");
    for (const x of [undefined, "", "rekam-medis", "constructor"]) expect(tabOf(tabs, x).id).toBe("ringkasan");
  });

  it("AU-front-5: every saved address opens the tab that holds its section, also where it moved to Data Diri", () => {
    for (const role of ROLES) {
      const tabs = profileTabs(role), all = tabs.flatMap((t) => t.sections);
      expect(new Set(all).size, role).toBe(all.length);
      for (const s of all) expect(tabOf(tabs, s).sections, `${role} ${s}`).toContain(s);
      expect(all, role).toContain("data-diri");
      expect(tabs[0].id, role).toBe("ringkasan");
    }
    expect(tabOf(profileTabs("fo_cashier"), "halaman-pasien").label).toBe("Data Diri");
  });

  it("AU-front-5: a card of the overview stands only for a role its reader already admits; the others are refused by the database", async () => {
    const admitted = async (role: Role, fn: (db: pg.PoolClient) => Promise<unknown>) => as(R[role]!, fn).then(() => true, (e) => { if (e instanceof CommandError) return false; throw e; });
    for (const role of ROLES.filter((r) => R[r])) {
      const cards = overviewParts(role), nurse = NURSES.includes(role);
      const progress = await admitted(role, (db) => patientProgress(db, patientId)), last = await admitted(role, (db) => lastSessions(db, visitId));
      const plans = await admitted(role, (db) => patientPlans(db, patientId)), left = await admitted(role, (db) => sessionsLeft(db, [patientId]));
      const photos = await admitted(role, (db) => listMedia(db, patientId));
      expect([role, cards.includes("tindakan-terakhir")]).toEqual([role, nurse ? last : progress]);
      expect([role, cards.includes("rencana-ringkas")]).toEqual([role, (plans && role !== "fo_cashier") || (nurse && left)]); // the desk opens the plan in its own tab
      if (cards.includes("foto-terakhir")) expect([role, photos]).toEqual([role, true]);
      expect([role, CAUTION_READERS.includes(role)]).toEqual([role, await admitted(role, (db) => patientCautions(db, patientId))]);
      const t = await tabs(R[role]!, patientId);
      expect([role, cards.includes("paket-tagihan")]).toEqual([role, t.invoices.kind === "ok" && t.packages.kind === "ok"]);
      if (cards.includes("kunjungan-terakhir")) expect([role, t.visits.kind]).toEqual([role, "ok"]);
    }
  });

  it("AU-front-5: an open complaint names its handler only to whoever may read it; the desk learns only that there is one", async () => {
    expect(await as(R.fo_cashier!, (db) => openComplaintHandler(db, patientId))).toBeNull();
    const { taskId } = await as(R.doctor!, (db) => flagComplaint(db, key(), { patientId, kind: "klinis", source: "staff_flag", summary: "Kemerahan rahasia", triage: "kuning" }));
    await as(R.facility_head!, (db) => takeComplaint(db, key(), taskId));
    const name = (await h.admin.query(`select display_name from staff where id = $1`, [R.facility_head!.staffId])).rows[0].display_name as string;
    expect(await as(R.nurse!, (db) => openComplaintHandler(db, patientId))).toMatchObject({ id: taskId, work: { by: name } });
    for (const role of ["fo_cashier", "manager", "central_cs"] as Role[]) expect(await as(R[role]!, (db) => openComplaintHandler(db, patientId)), role).toEqual({ id: null, work: null });
    for (const p of [BFO, BDOC]) expect(await as(p, (db) => openComplaintHandler(db, patientId)), p.role).toBeNull();
  });

  it("another tenant's owner, finance, doctor and FO get nothing for this patient id on any tab", async () => {
    const empty = (t: Tabs) => Object.entries(t).every(([, v]) => v.kind === "none" || v.kind === "unavailable"
      || (v.kind === "ok" && (Array.isArray(v.data) ? v.data.length === 0 : "rows" in (v.data as object) ? (v.data as { rows: unknown[] }).rows.length === 0 : false)));
    for (const p of [BFO, BOWN, BFIN, BDOC]) {
      const t = await tabs(p, patientId);
      expect(empty(t), `${p.role}: ${JSON.stringify(kinds(t))}`).toBe(true);
      if (["owner", "finance", "fo_cashier"].includes(p.role)) expect(t.packages.kind, p.role).toBe("unavailable"); // ERR_NOT_FOUND in tenant B
      expect(JSON.stringify(t), p.role).not.toMatch(/Akne|L70|Cabang Satu/);
    }
    expect(await recordViews(examId)).toBeGreaterThan(0);
  });

  it("FO without an active branch: the cashier tabs say so instead of failing", async () => {
    const fo = R.fo_cashier!, ctx = await resolveContext(app, fo.acc, { tenantId: fo.tenantId, actingRole: "fo_cashier", activeBranchId: fo.branch });
    const t = await withTenantContext(app, { ...ctx, activeBranchId: undefined }, (db) => loadTabs(db, "fo_cashier", patientId, null));
    expect(t.invoices.kind).toBe("unavailable");
  });

  it("contact data is masked for the ◐ patient-identity roles of 07 (DEC-138 (7)) and clear for the ● roles", () => {
    expect([...CONTACT_MASKED].sort()).toEqual(["admin_pusat", "bc", "central_cs", "finance", "nurse", "pharmacist", "therapist"]);
    for (const r of CONTACT_MASKED) {
      const v = contactView(r, "+6281100002009", "Jl. Sintetis 1");
      expect(v.phone, r).not.toContain("0000");
      expect(v.phone.endsWith("2009"), r).toBe(true);
      expect(v.address, r).toBe("Disembunyikan untuk peran Anda");
    }
    for (const r of ["owner", "manager", "fo_cashier", "doctor", "records_officer", "facility_head"]) {
      expect(contactView(r, "+6281100002009", "Jl. Sintetis 1"), r).toEqual({ phone: "+62 811-0000-2009", address: "Jl. Sintetis 1" });
    }
  });

  it("merge cluster (PR-85, T-042): the survivor shows the duplicate's visit, invoice and signed prescription; unmerge removes them", async () => {
    const dup = await newPatient(A, "RM-000002", "Rina Profil Ganda", R.fo_cashier!.staffId);
    const dv = (await h.admin.query(
      `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, now() - interval '30 days') returning id`,
      [A.tenantId, A.b1, dup, R.fo_cashier!.staffId])).rows[0].id as string;
    const inv = await raw("invoices",
      `insert into invoices (tenant_id, branch_id, sold_branch_id, patient_id, number, state, is_pkp_at_issue, issued_at, issued_by, issued_as, command_key, created_by, created_as)
       values ($1, $2, $2, $3, 'INV-GANDA-1', 'issued', false, now() - interval '30 days', $4, 'fo_cashier', $5, $4, 'fo_cashier') returning id`,
      [A.tenantId, A.b1, dup, R.fo_cashier!.staffId, `fixture-${key()}`]);
    const rx = await raw("prescriptions",
      `insert into prescriptions (tenant_id, branch_id, visit_id, patient_id, prescriber_staff_id, state, command_key, signed_at, valid_until, set48_snapshot)
       values ($1, $2, $3, $4, $5, 'signed', $6, now() - interval '30 days', now() + interval '30 days', '{}') returning id`,
      [A.tenantId, A.b1, dv, dup, R.doctor!.staffId, `fixture-${key()}`]);
    const draft = await raw("prescriptions",
      `insert into prescriptions (tenant_id, branch_id, visit_id, patient_id, prescriber_staff_id, state, command_key)
       values ($1, $2, $3, $4, $5, 'draft', $6) returning id`,
      [A.tenantId, A.b1, dv, dup, R.doctor!.staffId, `fixture-${key()}`]);

    const before = await Promise.all([tabs(R.owner!, patientId), tabs(R.doctor!, patientId)]);
    expect(before[0].visits.kind === "ok" && before[0].visits.data.some((v) => v.id === dv)).toBe(false);
    const { mergeId } = await as(R.records_officer!, (db) => mergePatients(db, key(), patientId, dup, "Duplikat pendaftaran sintetis"));

    const own = await tabs(R.owner!, patientId);
    expect(own.visits.kind === "ok" && own.visits.data.map((v) => v.id)).toContain(dv);
    expect(own.invoices.kind === "ok" && own.invoices.data.rows.map((x) => [x.id, x.number, x.outstanding])).toEqual([[inv, "INV-GANDA-1", 0]]);
    const fin = await tabs(R.finance!, patientId);
    expect(fin.invoices.kind === "ok" && fin.invoices.data.rows.map((x) => x.id)).toEqual([inv]);
    const fo = await tabs(R.fo_cashier!, patientId);
    expect(fo.visits.kind === "ok" && fo.visits.data.map((v) => v.id)).toContain(dv);

    const seen = await views(rx, "prescription_viewed");
    const doc = await tabs(R.doctor!, patientId);
    expect(doc.visits.kind === "ok" && doc.visits.data.map((v) => v.id)).toContain(dv);
    // Signed prescriptions only: the draft is never listed nor opened (no audited read of it).
    expect(doc.prescriptions.kind === "ok" && doc.prescriptions.data.map((x) => [x.id, x.state, x.items])).toEqual([[rx, "signed", []]]);
    expect(await views(rx, "prescription_viewed")).toBe(seen + 1);
    expect(await views(draft, "prescription_viewed")).toBe(0);
    const ph = await tabs(R.pharmacist!, patientId);
    expect(ph.prescriptions.kind === "ok" && ph.prescriptions.data.map((x) => x.id)).toEqual([rx]);

    await as(R.records_officer!, (db) => unmergePatients(db, key(), mergeId, "Ternyata dua pasien berbeda"));
    const after = await Promise.all([tabs(R.owner!, patientId), tabs(R.doctor!, patientId)]);
    expect(after[0].visits.kind === "ok" && after[0].visits.data.some((v) => v.id === dv)).toBe(false);
    expect(after[0].invoices.kind === "ok" && after[0].invoices.data.rows).toEqual([]);
    expect(after[1].prescriptions.kind === "ok" && after[1].prescriptions.data).toEqual([]);
  });

  it("a duplicate merged in from another branch: its branch-2 rows reach no branch-1-only role; a branch-2 doctor and the owner see them", async () => {
    const b2 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'P2', 'Cabang Dua', 'Asia/Jakarta') returning id`, [A.tenantId])).rows[0].id as string;
    const fo2 = await person(A, "fo_cashier", b2);
    const doc2 = await person(A, "doctor", b2);
    const dup = await newPatient(A, "RM-000003", "Rina Profil Cabang Dua", fo2.staffId, b2);
    const dv = (await h.admin.query(
      `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, now() - interval '20 days') returning id`,
      [A.tenantId, b2, dup, fo2.staffId])).rows[0].id as string;
    const { examId: ex2 } = await as(doc2, (db) => openExam(db, key(), dv));
    await as(doc2, (db) => saveExam(db, key(), ex2, {
      subjective: "Flek di pipi", objective: "Makula di pipi", assessment: "Melasma epidermal", plan_note: "Tabir surya", icd10_codes: ["L81.1"], vitals: {},
    }));
    await as(doc2, (db) => signRecord(db, key(), ex2, stepUpForTests()));
    const inv = await raw("invoices",
      `insert into invoices (tenant_id, branch_id, sold_branch_id, patient_id, number, state, is_pkp_at_issue, issued_at, issued_by, issued_as, command_key, created_by, created_as)
       values ($1, $2, $2, $3, 'INV-CABANG2-1', 'issued', false, now() - interval '20 days', $4, 'fo_cashier', $5, $4, 'fo_cashier') returning id`,
      [A.tenantId, b2, dup, fo2.staffId, `fixture-${key()}`]);
    const rx = await raw("prescriptions",
      `insert into prescriptions (tenant_id, branch_id, visit_id, patient_id, prescriber_staff_id, state, command_key, signed_at, valid_until, set48_snapshot)
       values ($1, $2, $3, $4, $5, 'signed', $6, now() - interval '20 days', now() + interval '30 days', '{}') returning id`,
      [A.tenantId, b2, dv, dup, doc2.staffId, `fixture-${key()}`]);
    const { mergeId } = await as(R.records_officer!, (db) => mergePatients(db, key(), patientId, dup, "Duplikat lintas cabang sintetis"));
    try {
      const b2Rows = [dv, ex2, inv, rx];
      // Branch-1-only roles: the cluster widens the patient filter, but RLS still decides each row by its branch.
      const record1 = await recordViews(ex2);
      for (const r of ["doctor", "fo_cashier", "manager", "nurse", "bc", "records_officer", "facility_head", "pharmacist"] as Role[]) {
        const t = JSON.stringify(await tabs(R[r]!, patientId));
        for (const id of b2Rows) expect(t, `${r} sees ${id}`).not.toContain(id);
        expect(t, r).not.toMatch(/Cabang Dua|Melasma|L81|INV-CABANG2/);
      }
      expect(await recordViews(ex2)).toBe(record1);
      expect(await views(rx, "prescription_viewed")).toBe(0);
      // Positive controls: the branch-2 doctor sees the duplicate's visit, record and prescription; the tenant-wide owner its visit and invoice.
      const d2 = await tabs(doc2, patientId);
      expect(d2.visits.kind === "ok" && d2.visits.data.map((v) => v.id)).toContain(dv);
      expect(d2.records.kind === "ok" && d2.records.data.map((x) => [x.id, x.activeBranch, x.summary?.assessment])).toContainEqual([ex2, true, "Melasma epidermal"]);
      expect(d2.prescriptions.kind === "ok" && d2.prescriptions.data.map((x) => x.id)).toEqual([rx]);
      const own = await tabs(R.owner!, patientId);
      expect(own.visits.kind === "ok" && own.visits.data.map((v) => v.id)).toContain(dv);
      expect(own.invoices.kind === "ok" && own.invoices.data.rows.map((x) => x.id)).toContain(inv);
      expect(JSON.stringify(own)).not.toMatch(/Melasma|L81/);
    } finally {
      await as(R.records_officer!, (db) => unmergePatients(db, key(), mergeId, "Fixture dibersihkan"));
    }
  });
});
