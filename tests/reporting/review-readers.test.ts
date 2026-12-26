// P29 (migrations 0235, 0236): the report details and the owner's list. Per treatment (owner question 21), stops per performer (rulebook 61),
// the clinic's own cancellations beside K12 (rulebook 20), the age of a debt from its bill in K4 (rulebook 102), shortages and surpluses apart
// in K18 (rulebook 84), staff names in Atribusi, and the unusual money actions (rulebook 46). Real PostgreSQL, synthetic data; the facts come
// from the real commands wherever a command makes them.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ROLES, type Role } from "../../src/auth/policy";
import { loadAtribusiIn } from "../../src/app/(app)/laporan/atribusi/data";
import { cancelTable, stopTable, treatmentTable } from "../../src/app/(app)/laporan/_components/details";
import { exportIn } from "../../src/app/(app)/laporan/_components/export";
import { reportIn } from "../../src/app/(app)/laporan/_components/load";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice, receivePayment, requestVoid } from "../../src/modules/cashier/kasir/kasir";
import { payRefund, requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { publish } from "../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../src/modules/clinical/exam/exam";
import { signRecord } from "../../src/modules/clinical/records/records";
import { createRule, decideRuleVersion } from "../../src/modules/commission/commission";
import { createLead } from "../../src/modules/crm/leads/leads";
import { receiveCosted } from "../../src/modules/inventory/costing/costing";
import { createDepot } from "../../src/modules/inventory/depots/depots";
import { consumeMaterials, issueMaterials, requestMaterials } from "../../src/modules/inventory/materials/materials";
import { saveItem } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { LEVEL3_ROLES } from "../../src/modules/org/schema";
import { decideSubstitution, requestSubstitution, reserveSession, setPackageContents } from "../../src/modules/packages/packages";
import { kpi, type K12Extra } from "../../src/modules/reporting/dashboards/dashboards";
import { BY_ID } from "../../src/modules/reporting/reports/dictionary";
import { read } from "../../src/modules/reporting/reports/readers";
import { clinicCancellations, leadAssignees, devicePayback, productResults, RESULTS_BY, treatmentReport, treatmentResults, treatmentStops, unusual, type Unusual, UNUSUAL_KINDS } from "../../src/modules/reporting/review/review";
import { cancelByClinicShown } from "../../src/modules/scheduling/appointments/appointments";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { stepUpForTests } from "../support/step-up";
import { png } from "../support/png";

process.env.DEPLOY_ENV = "local";
let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string; name: string };
const WIDE: string[] = ROLES.filter((r) => !(LEVEL3_ROLES as readonly string[]).includes(r));
const STEP = stepUpForTests();
const key = () => crypto.randomUUID();
const localDay = (plus = 0) => new Date(Date.now() + plus * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const PER = () => ({ from: localDay(-3), to: localDay(3), branchId: null as string | null });
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Tinjauan Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("TJ1"), b2: await br("TJ2") };
}
async function person(t: T, role: Role, name: string, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`tj${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: name });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branches[0] ?? t.b1, name };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
async function patient(t: T): Promise<string> {
  const x = key().replace(/-/g, "");
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Rahasia', '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`, [t.tenantId, t.b1, `v1.1.${x}.${x}.${x}`, (x + x).slice(0, 43)])).rows[0].id as string;
}
// rows the writers stamp with the clock, written with their dates
async function seedRaw(tables: string[], fn: () => Promise<void>) {
  const off: [string, string][] = [];
  for (const tb of tables) for (const r of (await h.admin.query(`select tgname from pg_trigger where tgrelid = $1::regclass and not tgisinternal and tgenabled <> 'D'`, [tb])).rows) off.push([tb, r.tgname]);
  for (const [tb, tg] of off) await h.admin.query(`alter table ${tb} disable trigger ${tg}`);
  try { await fn(); } finally { for (const [tb, tg] of off) await h.admin.query(`alter table ${tb} enable always trigger ${tg}`); }
}

let A: T; let B: T;
let OWN: P; let FIN: P; let AUD: P; let FH: P; let MGR: P; let MGR2: P; let DOC: P; let NUR: P; let PH: P; let FO: P; let FO2: P; let CS: P; let MK: P; let BOWN: P; let BAUD: P;
let facial: string; let facialV: string; let peel: string; let peelV: string; let gel: string; let room: string; let store: string;

async function treat(item: string, version: string, price: number, o: { outcome?: "completed" | "patient_stop"; gel?: string; branch?: string; session?: string; sessionItem?: string; pid?: string } = {}) {
  const branch = o.branch ?? A.b1;
  const [doc, fo] = [{ ...DOC, branch }, branch === A.b1 ? FO : FO2];
  const pid = o.pid ?? await patient(A);
  const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [A.tenantId, branch, pid, fo.staffId])).rows[0].id as string;
  const { examId } = await as(doc, (db) => openExam(db, key(), v));
  const { planId } = await as(doc, (db) => createPlan(db, key(), examId, "Program", "Kondisi rahasia pasien"));
  const { itemId } = await as(doc, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: version, qty: 1 }));
  await as(doc, (db) => signRecord(db, key(), examId, STEP));
  const ct = await as(doc, (db) => consentText(db, v, planId));
  await as(doc, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: ct.content_hash, signature: png() }));
  if (o.session) await as(fo, (db) => reserveSession(db, key(), o.session!, v, o.sessionItem));
  else {
    const { invoiceId } = await as(fo, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
    await as(fo, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: 1 }]));
    await as(fo, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: price, cashTendered: price }]));
  }
  let request: string | null = null;
  if (o.gel) {
    request = (await as(NUR, (db) => requestMaterials(db, key(), { visitId: v, roomDepotId: room, planItemId: itemId, lines: [{ itemId: gel, quantity: o.gel! }] }))).requestId;
    await as(PH, (db) => issueMaterials(db, key(), request!, { fromDepotId: store }));
  }
  const e = await as(doc, (db) => startTreatment(db, key(), v, { planItemId: itemId, performerId: DOC.staffId, identityConfirmed: true }));
  if (request) await as(NUR, (db) => consumeMaterials(db, key(), request!));
  await as(doc, (db) => finishTreatment(db, key(), e.executionId, o.outcome === "patient_stop" ? { outcome: "patient_stop", reason: "Alasan klinis rahasia" } : { outcome: "completed" }));
}
// a booked appointment at `hours` from now, without the calendar around it
async function appointment(t: T, hours: number, branch: string, by: P, version: string) {
  const s = new Date(Date.now() + hours * 3_600_000 + ++n * 1000);
  return (await h.admin.query(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
    values ($1, $2, $3, $4, $5, $6::timestamptz, $6::timestamptz + interval '30 minutes', 'booked', 'phone', $5, 'fo_cashier') returning id`, [t.tenantId, branch, await patient(t), version, by.staffId, s])).rows[0].id as string;
}

beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner", "Pemilik Satu"); FIN = await person(A, "finance", "Keuangan Dua"); AUD = await person(A, "auditor", "Auditor Tiga"); FH = await person(A, "facility_head", "Penanggung Empat");
  MGR = await person(A, "manager", "Manajer Lima"); MGR2 = await person(A, "manager", "Manajer Enam", A.b2); DOC = await person(A, "doctor", "Dokter Tujuh", A.b1, A.b2); NUR = await person(A, "nurse", "Perawat Delapan");
  PH = await person(A, "pharmacist", "Apoteker Sembilan"); FO = await person(A, "fo_cashier", "FO Sepuluh"); FO2 = await person(A, "fo_cashier", "FO Sebelas", A.b2);
  CS = await person(A, "central_cs", "CS Dua Belas"); MK = await person(A, "marketing", "Marketing Tiga Belas");
  BOWN = await person(B, "owner", "Pemilik Klinik B"); BAUD = await person(B, "auditor", "Auditor Klinik B");
  for (const [kind, b] of [["str", null], ["sip", A.b1], ["sip", A.b2]] as const) {
    const id = (await h.admin.query(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`, [A.tenantId, DOC.staffId, kind, `NO-${++n}`, b, b ? "2099-12-31" : null, OWN.staffId])).rows[0].id as string;
    await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, FH.staffId]);
  }
  const svc = async (c: string, name: string, price: number) => {
    const v = await as(OWN, (db) => publish(db, { kind: "service", code: c }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: price, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: `Templat ${name}.`, delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    } as never, "Layanan baru"));
    if (v.approvalId) await as(FH, (db) => decideApproval(db, v.approvalId!, true));
    return v;
  };
  ({ itemId: facial, versionId: facialV } = await svc("TJ-FAC", "Facial Dasar", 500_000));
  ({ itemId: peel, versionId: peelV } = await svc("TJ-PEL", "Peeling Wajah", 800_000));
  const rule = await as(OWN, (db) => createRule(db, key(), { contributionType: "performer", name: "Pelaksana", kind: "fixed", fixedAmount: 50_000 }));
  await as(OWN, (db) => decideRuleVersion(db, key(), rule.versionId, "activate"));
  const cat = (await as(OWN, (db) => publish(db, { kind: "material", code: "TJ-GEL" }, { name: "Gel", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
  gel = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId as string;
  store = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [A.b1])).rows[0].id as string;
  room = (await as(PH, (db) => createDepot(db, key(), { branchId: null, name: "Ruang Satu", kind: "ruang" }))).depotId;
  await as(PH, (db) => receiveCosted(db, key(), null, { itemId: gel, batchNo: "TJ-1", expiry: localDay(400), quantity: "10", reason: "stok_awal", unitCost: 10_000 }));

  await treat(facial, facialV, 500_000, { gel: "2" });
  await treat(facial, facialV, 500_000);
  await treat(peel, peelV, 800_000, { outcome: "patient_stop" });
  // a package of the facial sold at branch 1, one session done at branch 2
  const pv = await as(OWN, (db) => publish(db, { kind: "package", code: "TJ-PKT" }, { name: "Paket Facial", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 1_200_000, installments_allowed: true } as never, "Paket"));
  await as(OWN, (db) => setPackageContents(db, key(), pv.versionId, [{ serviceItemId: facial, count: 3 }]));
  const pid = await patient(A);
  const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: pv.itemId, quantity: 1 }]));
  await as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 1_200_000, cashTendered: 1_200_000 }]));
  const pkg = (await h.admin.query(`select id from packages where invoice_id = $1`, [invoiceId])).rows[0].id as string;
  await treat(facial, facialV, 0, { branch: A.b2, session: pkg, pid });
}, 300_000);
afterAll(async () => { setKekRingForTests(undefined); await owner?.end(); await app?.end(); await h?.close(); });

describe("Laporan Perawatan per treatment", () => {
  const sum = (rows: { value: number; material: number; commission: number }[]) => rows.reduce((s, r) => [s[0] + r.value, s[1] + r.material, s[2] + r.commission], [0, 0, 0]);
  it("the columns add up to the parts of K2 and K7, over the clinic and per branch", async () => {
    for (const branchId of [null, A.b1, A.b2]) {
      const w = { ...PER(), branchId };
      const rows = await as(OWN, (db) => treatmentReport(db, w));
      const [k2, k7] = [await as(OWN, (db) => kpi(db, { kpi: "k2", ...w })), await as(OWN, (db) => kpi(db, { kpi: "k7", ...w }))];
      const dim = (r: typeof k2, ...d: string[]) => d.reduce((s, x) => s + Number(r.by_dim[x] ?? 0), 0);
      expect(sum(rows)).toEqual([dim(k2, "treatment", "session"), dim(k7, "material_cost"), dim(k7, "performer_commission")]);
    }
  });
  it("a package session counts for its treatment at the branch that did it; the names are the catalog's", async () => {
    const all = await as(OWN, (db) => treatmentReport(db, PER()));
    const f = all.find((r) => r.item_id === facial)!;
    expect(f).toMatchObject({ name: "Facial Dasar", done: 3, value: 1_400_000, material: -20_000, uncosted: 0, estimated: 0 });
    expect(await as(OWN, (db) => treatmentReport(db, { ...PER(), branchId: A.b2 }))).toEqual([expect.objectContaining({ item_id: facial, done: 1, value: 400_000 })]);
  });
  it("a manager sees the own branch only; another branch and another clinic's branch are not found; other roles are refused; clinic B sees nothing of A", async () => {
    expect((await as(MGR2, (db) => treatmentReport(db, PER()))).map((r) => r.value)).toEqual([400_000]);
    expect(await why(as(MGR2, (db) => treatmentReport(db, { ...PER(), branchId: A.b1 })))).toBe("ERR_NOT_FOUND");
    expect(await why(as(BOWN, (db) => treatmentReport(db, { ...PER(), branchId: A.b1 })))).toBe("ERR_NOT_FOUND");
    for (const p of [DOC, NUR, PH, FO, CS, MK]) expect(await why(as(p, (db) => treatmentReport(db, PER())))).toBe("ERR_FORBIDDEN");
    expect(await as(BOWN, (db) => treatmentReport(db, PER()))).toEqual([]);
  });
  it("the table: an unknown material cost makes the cost and the rest unknown, for the row and the sum, never Rp0", () => {
    const [t] = treatmentTable([
      { key: "a", branch: null, minutes: 60, name: "Facial", done: 2, value: 1_000_000, material: -20_000, commission: -100_000, uncosted: 0, estimated: 1 },
      { key: null, branch: null, minutes: 0, name: null, done: 0, value: 0, material: -5_000, commission: 0, uncosted: 1, estimated: 0 }]);
    expect(t.rows).toEqual([
      { tindakan: "Facial (bahan sebagian estimasi)", jumlah: { kind: "count", value: 2 }, nilai: { kind: "money", rupiah: 1_000_000 }, bahan: { kind: "money", rupiah: 20_000 }, komisi: { kind: "money", rupiah: 100_000 }, sisa: { kind: "money", rupiah: 880_000 }, persen: { kind: "ratio", num: 880_000, den: 1_000_000 }, jam: { kind: "money", rupiah: 880_000 }, satuan: { kind: "money", rupiah: 10_000 } },
      expect.objectContaining({ tindakan: "Biaya tanpa tindakan", bahan: "Belum lengkap", sisa: "Belum lengkap" })]);
    expect(t.total).toMatchObject({ bahan: "Belum lengkap", sisa: "Belum lengkap", nilai: { kind: "money", rupiah: 1_000_000 } });
    expect(treatmentTable([])).toEqual([]);
  });
  it("PF-5: per treatment, performer, room and device the totals are the same; two devices in one treatment are one row; what nobody recorded stands apart", async () => {
    const total = (rows: { done: number; value: number; material: number; commission: number }[]) => [rows.reduce((x, r) => x + r.done, 0), ...sum(rows)];
    const ex = (await h.admin.query<{ id: string }>(`select id from treatment_executions where tenant_id = $1 and branch_id = $2 and outcome = 'completed' order by finished_at limit 2`, [A.tenantId, A.b1])).rows.map((r) => r.id);
    const dev = async (label: string) => (await h.admin.query(`insert into branch_devices (tenant_id, branch_id, device_type, label) values ($1, $2, 'laser', $3) returning id`, [A.tenantId, A.b1, label])).rows[0].id as string;
    const [l1, l2] = [await dev("Laser Uji"), await dev("Cahaya Uji")];
    await h.admin.query(`alter table treatment_device_lines disable trigger user`);
    for (const [e, d] of [[ex[0], l1], [ex[0], l2], [ex[0], l1], [ex[1], l1]]) await h.admin.query(`insert into treatment_device_lines (tenant_id, branch_id, execution_id, device_id, area, settings, recorded_by, recorded_as) values ($1, $2, $3, $4, 'Wajah', '12 J', $5, 'nurse')`, [A.tenantId, A.b1, e, d, NUR.staffId]);
    await h.admin.query(`alter table treatment_device_lines enable trigger user`);
    for (const branchId of [null, A.b1, A.b2]) {
      const w = { ...PER(), branchId }, plain = total(await as(OWN, (db) => treatmentReport(db, w)));
      for (const by of RESULTS_BY) expect(total(await as(OWN, (db) => treatmentResults(db, w, by))), by).toEqual(plain);
    }
    const byDevice = await as(OWN, (db) => treatmentResults(db, PER(), "device"));
    expect(byDevice.map((r) => [r.name, r.done]).sort()).toEqual([["Cahaya Uji + Laser Uji", 1], ["Laser Uji", 1], [null, expect.any(Number)]].sort());
    const people = await as(OWN, (db) => treatmentResults(db, PER(), "performer"));
    expect(people.every((r) => r.key === null || !!r.name)).toBe(true);
    expect((await as(MGR2, (db) => treatmentResults(db, PER(), "performer"))).reduce((x, r) => x + r.value, 0)).toBe(400_000);
    expect(await why(as(MGR2, (db) => treatmentResults(db, { ...PER(), branchId: A.b1 }, "room")))).toBe("ERR_NOT_FOUND");
    expect(await why(as(DOC, (db) => treatmentResults(db, PER(), "performer")))).toBe("ERR_FORBIDDEN");
    expect(await why(as(OWN, (db) => treatmentResults(db, PER(), "day" as never)))).toBe("ERR_INVALID_INPUT");
    // balik modal: a treatment with two devices is shared, the sum stays whole; the price is for owner and finance
    await h.admin.query(`alter table device_prices disable trigger user`);
    for (const d of [l1, l2]) await h.admin.query(`insert into device_prices (tenant_id, device_id, price, command_key, set_by, set_as) values ($1, $2, 10000000, $3, $4, 'owner')`, [A.tenantId, d, key(), OWN.staffId]);
    await h.admin.query(`alter table device_prices enable trigger user`);
    const back = await as(OWN, (db) => devicePayback(db, null));
    expect(back.map((r) => [r.label, r.done, r.price])).toEqual([["Cahaya Uji", 1, 10_000_000], ["Laser Uji", 2, 10_000_000]]);
    const named = byDevice.filter((r) => r.key !== null);
    expect(back.reduce((x, r) => x + r.rest, 0)).toBe(sum(named).reduce((x, y) => x + y, 0));
    expect(await why(as(MGR, (db) => devicePayback(db, null)))).toBe("ERR_FORBIDDEN");
    expect(await as(BOWN, (db) => devicePayback(db, null))).toEqual([]);
    const page = await as(MGR, (db) => reportIn(db, "perawatan", "manager", { dari: localDay(-1), sampai: localDay(), menurut: "alat" }));
    if (page.kind !== "ok") throw new Error(page.kind);
    expect(page.props.more!.map((t) => t.caption)).toEqual(["Per alat"]); // no Balik modal alat for the manager
    expect(page.props.tabs!.filter((t) => t.active).map((t) => t.label)).toEqual(["Alat"]);
  });
  it("PF-5: products by what was handed over: equal to the product part of K2", async () => {
    const rows = await as(OWN, (db) => productResults(db, PER()));
    const k2 = await as(OWN, (db) => kpi(db, { kpi: "k2", ...PER() }));
    expect(rows.reduce((x, r) => x + r.value, 0)).toBe(Number(k2.by_dim.product ?? 0));
    expect(await why(as(FO, (db) => productResults(db, PER())))).toBe("ERR_FORBIDDEN");
  });
  it("the page shows the table for a role that may read it, with the period of the filter", async () => {
    const q = { dari: localDay(-1), sampai: localDay() };
    const r = await as(MGR, (db) => reportIn(db, "perawatan", "manager", q));
    expect(r.kind === "ok" && r.props.more?.map((t) => t.caption)).toEqual(["Per tindakan"]);
    // the figure above the table holds products and consultation fees too: the page and the file say so
    const file = await as(OWN, (db) => exportIn(db, "perawatan", "owner", q));
    for (const out of [r.kind === "ok" ? r.props.more?.[0].note : "", file.kind === "csv" ? file.body : ""]) expect(out).toContain("Biaya konsultasi yang ditagih terpisah tidak ada di sini");
  });
});

describe("Laporan Staf: how treatments ended", () => {
  it("counts per performer, without the written reason; refusals", async () => {
    const rows = await as(MGR, (db) => treatmentStops(db, PER()));
    expect(rows).toEqual([{ staff_id: DOC.staffId, name: "Dokter Tujuh", finished: 3, patient_stop: 1, other_stop: 0 }]);
    expect((await as(OWN, (db) => treatmentStops(db, PER())))[0].finished).toBe(4);
    expect(stopTable(rows)[0].total).toMatchObject({ pasien: { kind: "count", value: 1 } });
    for (const p of [FIN, DOC, FO, CS, MK]) expect(await why(as(p, (db) => treatmentStops(db, PER())))).toBe("ERR_FORBIDDEN");
    expect(await why(as(MGR2, (db) => treatmentStops(db, { ...PER(), branchId: A.b1 })))).toBe("ERR_NOT_FOUND");
    expect(await as(BOWN, (db) => treatmentStops(db, PER()))).toEqual([]);
  });
});

describe("K12: the clinic's own cancellations beside the figure (rulebook 20)", () => {
  it("clinic and doctor cancellations leave the count and the total at any time before the start; who declared them is shown; a double click cancels once", async () => {
    const base = (await as(OWN, (db) => kpi(db, { kpi: "k12", ...PER() }))).extra as K12Extra;
    expect(base).toMatchObject({ booked: 0, failed: 0, clinic_cause: 0, doctor_decision: 0, since: "2026-12-24" });
    const [stay, late, soon, early, second] = [await appointment(A, 5, A.b1, DOC, facialV), await appointment(A, 6, A.b1, DOC, facialV), await appointment(A, 7, A.b1, DOC, facialV),
      await appointment(A, 50, A.b1, DOC, facialV), await appointment(A, 8, A.b2, DOC, facialV)];
    // the patient's own late cancellation, as a row from before this definition: no stored cause
    await seedRaw(["appointments"], async () => { await h.admin.query(`update appointments set state = 'cancelled', state_reason = 'Pasien berhalangan', state_changed_at = now(), state_changed_by = $2 where id = $1`, [late, FO.staffId]); });
    const k = key();
    await as(MGR, (db) => cancelByClinicShown(db, k, soon, "Alat rusak", "none"));
    expect((await as(MGR, (db) => cancelByClinicShown(db, k, soon, "Alat rusak", "none"))).replayed).toBe(true);
    expect(await why(as(MGR, (db) => cancelByClinicShown(db, key(), soon, "Alat rusak", "none", "doctor")))).toMatch(/^ERR_/); // cancelled once, the cause stays
    await as(MGR, (db) => cancelByClinicShown(db, key(), early, "Digeser dokter", "none", "doctor"));
    await as(MGR2, (db) => cancelByClinicShown(db, key(), second, "Dokter sakit", "none"));
    const r = await as(OWN, (db) => kpi(db, { kpi: "k12", ...PER(), detail: true }));
    expect(r.extra).toMatchObject({ booked: 2, failed: 1, clinic_cause: 2, doctor_decision: 1 });
    expect(r.by_dim).toEqual({ booked: 2, late_cancel: 1, clinic_cause: 2, doctor_decision: 1 });
    expect(r.rows!.filter((x) => x.dim === "booked").map((x) => x.source_id).sort()).toEqual([stay, late].sort());
    const rows = await as(OWN, (db) => clinicCancellations(db, PER()));
    expect(rows.map((x) => [x.branch_id, x.cause, x.name, x.n])).toEqual([[A.b1, "clinic", "Manajer Lima", 1], [A.b1, "doctor", "Manajer Lima", 1], [A.b2, "clinic", "Manajer Enam", 1]]);
    expect(cancelTable(rows, () => "Cabang")[0].rows[1]).toEqual({ cabang: "Cabang", sebab: "Keputusan dokter", staf: "Manajer Lima", jumlah: { kind: "count", value: 1 } });
    // refusals: the reader and the command
    for (const p of [DOC, FO, CS, MK, PH]) expect(await why(as(p, (db) => clinicCancellations(db, PER())))).toBe("ERR_FORBIDDEN");
    expect(await why(as(MGR2, (db) => clinicCancellations(db, { ...PER(), branchId: A.b1 })))).toBe("ERR_NOT_FOUND");
    expect(await as(BOWN, (db) => clinicCancellations(db, PER()))).toEqual([]);
    expect(await why(as(FO, (db) => cancelByClinicShown(db, key(), stay, "Uji peran", "none", "doctor")))).toBe("ERR_FORBIDDEN");
    expect(await why(as(BOWN, (db) => cancelByClinicShown(db, key(), stay, "Uji klinik", "none", "doctor")))).toBe("ERR_NOT_FOUND");
    expect((await as(MGR, (db) => why(cancelByClinicShown(db, key(), stay, "Uji sebab", "none", "lain" as never))))).toBe("ERR_INVALID_INPUT");
  });
  it("Laporan Operasional says the first day of the definition, the same day as the database, and is fixed", async () => {
    const page = await as(OWN, (db) => reportIn(db, "operasional", "owner", { dari: localDay(-1), sampai: localDay() }));
    const own = page.kind === "ok" ? page.props.kpis.filter((x) => x.id === "K12") : [];
    expect(own.map((x) => x.label)).toEqual([undefined, "Dibatalkan klinik"]);
    expect(own[1].basis).toMatch(/kendala klinik, .* keputusan dokter\. Tidak masuk angka tidak datang sejak 24 Des 2026$/);
    for (const id of ["K4", "K12"] as const) {
      expect((await h.admin.query(`select kpi_definition_since($1)::text d`, [id.toLowerCase()])).rows[0].d).toBe(BY_ID.get(id)!.since);
      expect([BY_ID.get(id)!.version, BY_ID.get(id)!.markers.map((m) => m.kind)]).toEqual([2, []]);
    }
  });
});

describe("K4: a debt keeps the age of its bill (rulebook 102)", () => {
  it("a bill of 43 days that became a receivable today stands in 31-60; as of a day before the definition it keeps the old rule", async () => {
    await seedRaw(["visits", "invoices", "invoice_lines", "receivables", "receivable_lines"], async () => {
      const q = async (sql: string, args: unknown[]) => (await h.admin.query(sql, args)).rows[0].id as string;
      const old = `now() - interval '43 days'`;
      const pid = await patient(B);
      const item = await q(`insert into catalog_items (tenant_id, kind, code, created_by) values ($1, 'service', 'TJ-LAMA', $2) returning id`, [B.tenantId, BOWN.staffId]);
      const ver = await q(`insert into catalog_versions (tenant_id, item_id, version, state, name, tax_category, tax_basis, normal_price, reason, created_by, created_as)
        values ($1, $2, 1, 'active', 'Layanan', 'exempt_medical', 'Jasa medis', 500000, 'Layanan baru', $3, 'owner') returning id`, [B.tenantId, item, BOWN.staffId]);
      const v = await q(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at, closed_at, closed_by) values ($1, $2, $3, 'walk_in', $4, ${old}, ${old}, $4) returning id`, [B.tenantId, B.b1, pid, BOWN.staffId]);
      const i = await q(`insert into invoices (tenant_id, branch_id, sold_branch_id, patient_id, visit_id, number, state, is_pkp_at_issue, issued_at, issued_by, issued_as, command_key, created_by, created_as)
        values ($1, $2, $2, $3, $4, 'TJ-K4', 'issued', false, ${old}, $5, 'fo_cashier', $6, $5, 'fo_cashier') returning id`, [B.tenantId, B.b1, pid, v, BOWN.staffId, key()]);
      const l = await q(`insert into invoice_lines (tenant_id, branch_id, invoice_id, item_id, catalog_version_id, quantity, unit_price, line_total, receivable_amount, tax_category, tax_basis, vat_base, vat_amount)
        values ($1, $2, $3, $4, $5, 1, 500000, 500000, 500000, 'exempt_medical', 'Jasa medis', 500000, 0) returning id`, [B.tenantId, B.b1, i, item, ver]);
      const r = await q(`insert into receivables (tenant_id, branch_id, patient_id, visit_id, amount, command_key, created_by, created_as) values ($1, $2, $3, $4, 500000, $5, $6, 'fo_cashier') returning id`, [B.tenantId, B.b1, pid, v, key(), BOWN.staffId]);
      await h.admin.query(`insert into receivable_lines (tenant_id, branch_id, receivable_id, invoice_line_id, amount) values ($1, $2, $3, $4, 500000)`, [B.tenantId, B.b1, r, l]);
    });
    const today = await as(BOWN, (db) => kpi(db, { kpi: "k4", from: localDay(), to: localDay() }));
    if (localDay() >= "2026-12-24") expect([today.total, today.by_dim, today.extra]).toEqual([500_000, { "31-60": 500_000 }, { undated_cancellations: 0, complete: true, since: "2026-12-24" }]);
    const later = await as(BOWN, (db) => kpi(db, { kpi: "k4", from: localDay(20), to: localDay(20) }));
    expect(later.by_dim).toEqual({ "61-90": 500_000 });
  });
});

describe("Atribusi: names instead of a part of an id", () => {
  it("the assignee's name for marketing and the owner; a lead without one stays Belum ditugaskan; no other staff are named", async () => {
    const { leadId } = await as(CS, (db) => createLead(db, key(), { branchId: A.b1, source: "instagram", contactName: "Calon Rahasia", contactPhone: `+62812${String(10_000_000 + ++n)}` }));
    await seedRaw(["leads"], async () => { await h.admin.query(`update leads set assignee_staff_id = $2, assigned_at = now() where id = $1`, [leadId, CS.staffId]); });
    await h.admin.query(`insert into leads (tenant_id, branch_id, source, stage, created_by, created_as, command_key) values ($1, $2, 'phone', 'new', $3, 'central_cs', $4)`, [A.tenantId, A.b1, CS.staffId, key()]);
    const w = { from: localDay(-1), to: localDay(), branchId: null };
    for (const p of [MK, OWN]) {
      const d = await as(p, (db) => loadAtribusiIn(db, w));
      expect(d.byAssignee.map((x) => x.label).sort()).toEqual(["Belum ditugaskan", "CS Dua Belas"]);
      expect(JSON.stringify(d.byAssignee.map((x) => x.label))).not.toMatch(/Petugas [0-9A-F]{8}/);
    }
    expect(await as(MK, (db) => leadAssignees(db, w))).toEqual({ [CS.staffId]: "CS Dua Belas" });
    expect(await as(BOWN, (db) => leadAssignees(db, w))).toEqual({});
    for (const p of [DOC, NUR, PH, FO]) expect(await why(as(p, (db) => leadAssignees(db, w)))).toBe("ERR_FORBIDDEN");
    expect(await why(as(MGR2, (db) => leadAssignees(db, { ...w, branchId: A.b1 })))).toBe("ERR_NOT_FOUND");
  });
});

describe("Aktivitas mencurigakan (rulebook 46)", () => {
  let all: Unusual;
  it("lists voids, refunds and clinic-caused exceptions with who asked and who approved, largest first, and never a patient", async () => {
    // a void of 800,000 the manager approved
    const sale = async (item: string, price: number, pay: "cash" | "edc" | null) => {
      const { invoiceId } = await as(FO, async (db) => openKasirInvoice(db, key(), { patientId: await patient(A) }));
      await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: 1 }]));
      if (pay) await as(FO, (db) => receivePayment(db, key(), invoiceId, [(pay === "cash" ? { method: "cash", amount: price, cashTendered: price }
        : { method: "edc", amount: price, details: { card_type: "debit", bank: "BCA", trace: "123456", approval_code: "A1B2C3" } }) as never]));
      return { invoiceId, line: (await h.admin.query(`select id from invoice_lines where invoice_id = $1`, [invoiceId])).rows[0].id as string };
    };
    const bad = await sale(peel, 800_000, null);
    const { approvalId } = await as(FO, (db) => requestVoid(db, key(), bad.invoiceId, "Salah tindakan, atas nama pasien"));
    await as(MGR, (db) => decideApproval(db, approvalId, true));
    // paid by card, given back in cash: only a refund from before 0249 can be that, so the row is written back to one
    const back = await sale(facial, 500_000, "edc");
    const r = await as(FO, (db) => requestRefund(db, key(), back.line, { amount: 500_000, reason: "Pasien batal tindakan", destination: "cash" }));
    if (r.approval_id) await as(OWN, (db) => decideApproval(db, r.approval_id!, true));
    if ((await h.admin.query(`select state from refunds where id = $1`, [r.refund_id])).rows[0].state !== "paid") await as(FO, (db) => payRefund(db, key(), r.refund_id, "transfer", { bank: "BCA", reference: "RF-46" }));
    await h.admin.query(`alter table refunds disable trigger refunds_guard`);
    try {
      await h.admin.query(`update refunds set cause = null, kind = null, paid_cash = null, paid_method = 'cash', paid_details = null where id = $1`, [r.refund_id]);
    } finally {
      await h.admin.query(`alter table refunds enable always trigger refunds_guard`);
    }
    all = await as(OWN, (db) => unusual(db, PER()));
    const [v, f] = [all.rows.find((x) => x.kind === "void")!, all.rows.find((x) => x.kind === "refund")!];
    expect(v).toMatchObject({ amount: 800_000, by: { name: "FO Sepuluh", role: "fo_cashier" }, ok: { name: "Manajer Lima", role: "manager" }, reason: "Salah tindakan, atas nama pasien", subject: "invoice", subject_id: bad.invoiceId });
    expect(f).toMatchObject({ amount: 500_000, marks: ["other_method"], by: { name: "FO Sepuluh" }, subject: "refund", subject_id: r.refund_id });
    expect(all.rows.every((x) => (UNUSUAL_KINDS as readonly string[]).includes(x.kind))).toBe(true);
    const amounts = all.rows.map((x) => x.amount ?? -1);
    expect(amounts).toEqual([...amounts].sort((a, b) => b - a));
    expect(JSON.stringify(all)).not.toMatch(/Pasien Rahasia|RM-\d|Kondisi rahasia|Alasan klinis/);
  });
  it("the auditor sees every kind whatever the filter and no free-text reason of a refund or a void; the owner filters", async () => {
    const mine = await as(OWN, (db) => unusual(db, { ...PER(), kinds: ["void"] }));
    expect([...new Set(mine.rows.map((x) => x.kind))]).toEqual(["void"]);
    expect(mine.counts).toEqual(all.counts); // the filter hides rows, never the counts of the others
    const aud = await as(AUD, (db) => unusual(db, { ...PER(), kinds: ["void"] }));
    expect(aud.rows.map((x) => x.id)).toEqual(all.rows.map((x) => x.id));
    expect(aud.rows.filter((x) => ["void", "refund"].includes(x.kind)).map((x) => x.reason)).toEqual(aud.rows.filter((x) => ["void", "refund"].includes(x.kind)).map(() => null));
  });
  it("30 days per person: what each one asked for and approved, a small cash difference included there and not in the list", async () => {
    const before = all.people.find((p) => p.side === "by" && p.staff_id === FO.staffId)!;
    expect(before).toMatchObject({ name: "FO Sepuluh", n: 2, amount: 1_300_000 });
    expect(all.people.find((p) => p.side === "ok" && p.staff_id === MGR.staffId)).toMatchObject({ n: 1, amount: 800_000 });
    // two shifts of FO at branch 1, short by 5,000 (within SET-13) and by 60,000; the manager approved both
    await seedRaw(["cash_shifts", "cash_shift_counts", "approvals"], async () => {
      for (const [short, i] of [[5_000, 1], [60_000, 2]] as const) {
        const shift = (await h.admin.query(`insert into cash_shifts (tenant_id, branch_id, cashier_id, cashier_role, state, opening_float, auto_opened, open_key, opened_by, opened_as, opened_at, closed_at, settled_at)
          values ($1, $2, $3, 'fo_cashier', 'closed', 100000, false, $4, $3, 'fo_cashier', now() - interval '9 hours', now(), now()) returning id`, [A.tenantId, A.b1, FO.staffId, key()])).rows[0].id;
        const ap = (await h.admin.query(`insert into approvals (tenant_id, branch_id, type, subject_kind, subject_id, request_reason, state, requested_by, requested_as, decided_by, decided_as, decided_at)
          values ($1, $2, 'cash_shift_variance', 'cash_shift', $3, 'Uang kembalian keliru', 'approved', $4, 'fo_cashier', $5, 'manager', now()) returning id`, [A.tenantId, A.b1, shift, FO.staffId, MGR.staffId])).rows[0].id;
        await h.admin.query(`insert into cash_shift_counts (id, tenant_id, branch_id, shift_id, seq, counted_cash, expected_cash, reason, threshold, approval_id, command_key, counted_by, counted_as)
          values (gen_random_uuid(), $1, $2, $3, 1, $4, 500000, 'Uang kembalian keliru', 10000, $5, $6, $7, 'fo_cashier')`, [A.tenantId, A.b1, shift, 500_000 - short, ap, `hitung-${i}-${key()}`, FO.staffId]);
      }
    });
    const after = await as(OWN, (db) => unusual(db, PER()));
    expect(after.rows.filter((x) => x.kind === "cash_difference").map((x) => [x.amount, x.marks, x.subject])).toEqual([[60_000, ["short"], "shift"]]);
    expect(after.people.find((p) => p.side === "by" && p.staff_id === FO.staffId)).toMatchObject({ n: 4, amount: 1_365_000 });
    expect(after.people.find((p) => p.side === "ok" && p.staff_id === MGR.staffId)).toMatchObject({ n: 3, amount: 865_000 });
    expect(after.people_from).toBe(localDay(3 - 29));
  });
  it("a manual discount with its reason and mark, a payout of the balance, a write-off, a free treatment, a deposit given back because of the doctor and a visit left unbilled", async () => {
    // the real writer: a discount FO asks for and the owner approves
    const { invoiceId } = await as(FO, async (db) => openKasirInvoice(db, key(), { patientId: await patient(A) }));
    await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: facial, quantity: 1, discount: 300_000, why: { reason: "setia" } }]));
    const ask = (await h.admin.query(`select id from approvals where tenant_id = $1 and type = 'manual_discount' and state = 'pending'`, [A.tenantId])).rows;
    for (const x of ask) await as(OWN, (db) => decideApproval(db, x.id, true));
    const free = await as(FO, async (db) => openKasirInvoice(db, key(), { patientId: await patient(A) }));
    await as(FO, (db) => issueKasirInvoice(db, key(), free.invoiceId, [{ itemId: peel, quantity: 1 }]));
    const q = async (sql: string, args: unknown[]) => (await h.admin.query(sql, args)).rows[0]?.id as string;
    let unbilled = "";
    await seedRaw(["invoice_lines", "balance_accounts", "balance_entries", "receivables", "write_offs", "approvals", "appointments", "booking_deposits", "receipts", "visits", "examinations", "care_plans", "plan_items", "treatment_executions"], async () => {
      await h.admin.query(`update invoice_lines set line_total = 0, vat_base = 0, vat_amount = 0, unit_price = 0 where invoice_id = $1`, [free.invoiceId]);
      const pid = await patient(A);
      const acct = await q(`insert into balance_accounts (tenant_id, patient_id) values ($1, $2) returning id`, [A.tenantId, pid]);
      await q(`insert into balance_entries (tenant_id, account_id, branch_id, kind, amount, balance_after, source_kind, source_id, reason, command_key, created_by, created_as)
        values ($1, $2, $3, 'cash_refund', -70000, 0, 'balance_payout', $4, 'Pasien pindah kota', $5, $6, 'finance') returning id`, [A.tenantId, acct, A.b1, key(), key(), FIN.staffId]);
      const v = await q(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at, closed_at, closed_by) values ($1, $2, $3, 'walk_in', $4, now(), now(), $4) returning id`, [A.tenantId, A.b1, pid, FO.staffId]);
      const rv = await q(`insert into receivables (tenant_id, branch_id, patient_id, visit_id, amount, command_key, created_by, created_as) values ($1, $2, $3, $4, 90000, $5, $6, 'fo_cashier') returning id`, [A.tenantId, A.b1, pid, v, key(), FO.staffId]);
      const ap = await q(`insert into approvals (tenant_id, branch_id, type, subject_kind, subject_id, request_reason, state, requested_by, requested_as, decided_by, decided_as, decided_at)
        values ($1, $2, 'write_off', 'receivable', $3, 'Tidak tertagih', 'approved', $4, 'finance', $5, 'owner', now()) returning id`, [A.tenantId, A.b1, rv, FIN.staffId, OWN.staffId]);
      await q(`insert into write_offs (tenant_id, branch_id, receivable_id, amount, reason, approval_id, owner_self, requested_by, approved_by, command_key) values ($1, $2, $3, 90000, 'Pasien tidak bisa dihubungi', $4, false, $5, $6, $7) returning id`,
        [A.tenantId, A.b1, rv, ap, FIN.staffId, OWN.staffId, key()]);
      const appt = await q(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as, state_reason, state_changed_at, state_changed_by, cancel_cause)
        values ($1, $2, $3, $4, $5, now() + interval '9 days', now() + interval '9 days 30 minutes', 'cancelled', 'phone', $5, 'fo_cashier', 'Dokter menunda', now(), $6, 'doctor') returning id`, [A.tenantId, A.b1, pid, facialV, DOC.staffId, MGR.staffId]);
      const rc = await q(`insert into receipts (tenant_id, branch_id, number, total, body, paper, command_key, issued_by, issued_as) values ($1, $2, 'TJ-DP', 100000, 'Kuitansi DP', '80mm', $3, $4, 'fo_cashier') returning id`, [A.tenantId, A.b1, key(), FO.staffId]);
      await q(`insert into booking_deposits (tenant_id, branch_id, appointment_id, patient_id, catalog_version_id, receipt_id, method, amount, tax_category, is_pkp_at_receipt, vat_base, vat_amount, cutoff_hours, state, decision_code, decided_by, decided_as, decided_at, command_key, received_by, received_as)
        values ($1, $2, $3, $4, $5, $6, 'cash', 100000, 'exempt_medical', false, 100000, 0, 24, 'moved_to_balance', 'clinic_cancel', $7, 'manager', now(), $8, $9, 'fo_cashier') returning id`,
        [A.tenantId, A.b1, appt, pid, facialV, rc, MGR.staffId, key(), FO.staffId]);
      // a treatment of yesterday nobody billed, its visit still open
      const old = await patient(A);
      unbilled = await q(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, now() - interval '1 day') returning id`, [A.tenantId, A.b1, old, FO.staffId]);
      const ex = await q(`insert into examinations (tenant_id, branch_id, visit_id, patient_id, author_id) values ($1, $2, $3, $4, $5) returning id`, [A.tenantId, A.b1, unbilled, old, DOC.staffId]);
      const cp = await q(`insert into care_plans (tenant_id, branch_id, patient_id, title, condition, created_exam_id, created_by) values ($1, $2, $3, 'Program', 'Kondisi rahasia', $4, $5) returning id`, [A.tenantId, A.b1, old, ex, DOC.staffId]);
      const pi = await q(`insert into plan_items (tenant_id, branch_id, plan_id, examination_id, stage, catalog_version_id, qty) values ($1, $2, $3, $4, 1, $5, 1) returning id`, [A.tenantId, A.b1, cp, ex, facialV]);
      await q(`insert into treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, performer_staff_id, identity_confirmed, state, stage, started_at, started_by, started_as, start_command_key, finished_at, finished_by, finished_as, finish_command_key, outcome)
        values ($1, $2, $3, $4, $5, true, 'finished', 'recovery', now() - interval '1 day', $5, 'doctor', $6, now() - interval '23 hours', $5, 'doctor', $7, 'completed') returning id`, [A.tenantId, A.b1, unbilled, pi, DOC.staffId, key(), key()]);
    });
    const { rows } = await as(OWN, (db) => unusual(db, PER()));
    const one = (kind: string) => { const x = rows.filter((r) => r.kind === kind); expect([kind, x.length]).toEqual([kind, 1]); return x[0]; };
    expect(one("manual_discount")).toMatchObject({ amount: 300_000, by: { name: "FO Sepuluh" }, ok: { name: "Pemilik Satu" }, marks: ["half"], subject: "invoice", subject_id: invoiceId });
    expect(one("free_treatment")).toMatchObject({ amount: 800_000, subject_id: free.invoiceId });
    expect(one("balance_payout")).toMatchObject({ amount: 70_000, by: { name: "Keuangan Dua" }, reason: "Pasien pindah kota" });
    expect(one("write_off")).toMatchObject({ amount: 90_000, by: { name: "Keuangan Dua" }, ok: { name: "Pemilik Satu" }, reason: "Pasien tidak bisa dihubungi" });
    expect(one("deposit_exception")).toMatchObject({ amount: 100_000, marks: ["doctor"], by: { name: "Manajer Lima" } });
    expect(one("unbilled_visit")).toMatchObject({ id: unbilled, amount: null, subject: "visit", subject_id: unbilled });
    expect(rows.at(-1)!.amount).toBeNull(); // an unknown value stands last
  });
  it("only the owner and the auditor; another clinic's branch is not found and clinic B's list is its own", async () => {
    for (const p of [FIN, MGR, FH, DOC, NUR, PH, FO, CS, MK]) expect(await why(as(p, (db) => unusual(db, PER())))).toBe("ERR_FORBIDDEN");
    expect(await why(as(BAUD, (db) => unusual(db, { ...PER(), branchId: A.b1 })))).toBe("ERR_NOT_FOUND");
    expect((await as(BAUD, (db) => unusual(db, PER()))).rows.filter((r) => r.kind !== "session_no_booking")).toEqual([]); // B's own walk-in with a package (0550)
    expect((await as(BAUD, (db) => unusual(db, PER()))).rows.every((r) => ![A.b1, A.b2].includes(r.branch_id))).toBe(true);
    expect((await as(OWN, (db) => unusual(db, { ...PER(), branchId: A.b2 }))).rows.filter((r) => r.kind !== "session_no_booking")).toEqual([]); // the walk-in of the other branch with a package (0550)
  });
});

describe("proof of figures that needed no change (rulebook 101, 107)", () => {
  it("K2: a session swapped for a cheaper treatment counts what remains after the part moved to the balance", async () => {
    const light = await as(OWN, (db) => publish(db, { kind: "service", code: "TJ-RINGAN" }, {
      name: "Facial Ringan", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 250_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: "Templat ringan.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    } as never, "Layanan baru"));
    if (light.approvalId) await as(FH, (db) => decideApproval(db, light.approvalId!, true));
    const s = (await h.admin.query(`select s.id, s.package_id, p.patient_id from package_sessions s join packages p on p.id = s.package_id where p.tenant_id = $1 and s.state = 'available' order by s.seq limit 1`, [A.tenantId])).rows[0];
    const { substitutionId } = await as(FO, (db) => requestSubstitution(db, key(), s.id, light.itemId, "Kulit lebih sensitif"));
    await as(DOC, (db) => decideSubstitution(db, key(), substitutionId, true, null));
    const w = { ...PER(), branchId: A.b1 };
    const session = async () => Number((await as(OWN, (db) => kpi(db, { kpi: "k2", ...w }))).by_dim.session ?? 0);
    const before = await session();
    await treat(light.itemId, light.versionId, 0, { session: s.package_id, sessionItem: light.itemId, pid: s.patient_id });
    expect(await session() - before).toBe(250_000);
  });
  it("K1 and K23: money given back by bank transfer lowers the money received as much as cash does", async () => {
    const back = async (method: "cash" | "transfer") => {
      const { invoiceId } = await as(FO, async (db) => openKasirInvoice(db, key(), { patientId: await patient(A) }));
      await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: facial, quantity: 1 }]));
      await as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 500_000, cashTendered: 500_000 }]));
      const line = (await h.admin.query(`select id from invoice_lines where invoice_id = $1`, [invoiceId])).rows[0].id as string;
      const r = await as(FO, (db) => requestRefund(db, key(), line, { amount: 500_000, reason: "Pasien batal tindakan", destination: "cash" }));
      // the total of K1, and the money column of K23 over every shift with the row without one
      const received = async () => {
        const rows = (await as(OWN, (db) => read.k23(db, { from: localDay(-1), to: localDay() }))).rows;
        return [Number((await as(OWN, (db) => kpi(db, { kpi: "k1", ...PER() }))).total), rows.reduce((s, x) => s + (x.k1.kind === "money" ? x.k1.rupiah : Number.NaN), 0)];
      };
      const before = await received();
      if (r.approval_id) await as(OWN, (db) => decideApproval(db, r.approval_id!, true));
      if ((await h.admin.query(`select state from refunds where id = $1`, [r.refund_id])).rows[0].state !== "paid") await as(method === "cash" ? FO : MGR, (db) => payRefund(db, key(), r.refund_id, method, method === "transfer" ? { bank: "BCA", reference: `RF-${++n}` } : undefined));
      return (await received()).map((x, i) => x - before[i]);
    };
    expect([await back("cash"), await back("transfer")]).toEqual([[-500_000, -500_000], [-500_000, -500_000]]);
  });
});
