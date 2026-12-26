// Shared fixture of the P18 package tests (last day, extension, restore, wrong session): one clinic with branches in the three Indonesian
// time zones, its staff, two services and the steps to sell, pay, reserve and treat. Same shape as packages.test.ts. Synthetic data (MIG-2).
import pg from "pg";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../src/modules/clinical/exam/exam";
import { signRecord, type StepUp } from "../../src/modules/clinical/records/records";
import { issueMaterials, requestMaterials } from "../../src/modules/inventory/materials/materials";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { reserveSession, setPackageContents } from "../../src/modules/packages/packages";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { createHarness, testPool } from "../rls/harness";
import { png } from "../support/png";
import { stepUpForTests } from "../support/step-up";

export type T = { tenantId: string; b1: string; b2: string; b3: string };
export type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];
export const key = () => crypto.randomUUID();
export const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? ""}:${e.message}`));
export const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
// A calendar day of a zone, some days from today: "2026-12-23".
export const dayAt = (days = 0, tz = "Asia/Jakarta") => new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-CA", { timeZone: tz });
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** `clock`: runs on the empty database before anything is written (a suite that moves the clock installs it there). */
export async function packageWorld(clock?: (owner: pg.Pool) => Promise<void>) {
  process.env.DEPLOY_ENV = "local";
  let n = 0;
  const STEP: StepUp = stepUpForTests();
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
  const h = await createHarness();
  const login = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const app = await openAppPool({ connectionString: login, max: 6 });
  const worker = await openAppPool({ connectionString: login, max: 2 });
  const owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  await clock?.(owner);

  async function tenant(): Promise<T> {
    const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Paket Sintetis', 'emkm')`, [tenantId]);
    const br = async (c: string, tz: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, $3) returning id`, [tenantId, c, tz])).rows[0].id as string;
    return { tenantId, b1: await br("PK1", "Asia/Jakarta"), b2: await br("PK2", "Asia/Makassar"), b3: await br("PK3", "Asia/Jayapura") };
  }
  async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
    const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`p18${++n}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf ${n}` });
    const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
    if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
    return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
  }
  const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
    withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
  async function patient(t: T, branch: string, name = "Pasien Paket"): Promise<string> {
    const id = crypto.randomUUID().replace(/-/g, "");
    return (await h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                             marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $5, '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
               (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`,
      [t.tenantId, branch, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), name])).rows[0].id as string;
  }
  async function credential(t: T, p: P, branch: string, fh: P, own: P) {
    for (const [kind, b] of [["str", null], ["sip", branch]] as const) {
      const id = (await h.admin.query(
        `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
         values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`,
        [t.tenantId, p.staffId, kind, `NO-${++n}`, b, b ? "2099-12-31" : null, own.staffId])).rows[0].id as string;
      await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, fh.staffId]);
    }
  }
  const A = await tenant();
  const B = await tenant();
  const OWN = await person(A, "owner");
  const FIN = await person(A, "finance");
  const AU = await person(A, "auditor");
  const FH = await person(A, "facility_head", A.b1, A.b2);
  const DOC = await person(A, "doctor", A.b1, A.b2);
  const NUR = await person(A, "nurse", A.b1);
  const PH = await person(A, "pharmacist", A.b1);
  const BC = await person(A, "bc", A.b1);
  const FO = await person(A, "fo_cashier", A.b1);
  const FO2 = await person(A, "fo_cashier", A.b2);
  const FO3 = await person(A, "fo_cashier", A.b3);
  const MGR = await person(A, "manager", A.b1);
  const MGR2 = await person(A, "manager", A.b2);
  const BOWN = await person(B, "owner");
  const BMGR = await person(B, "manager", B.b1);
  await credential(A, DOC, A.b1, FH, OWN);
  await credential(A, DOC, A.b2, FH, OWN);
  const svc = async (c: string, name: string, price: number, category = "facial") => {
    const v = await as(OWN, (db) => publish(db, { kind: "service", code: c }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: price, category, prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: `Templat persetujuan ${name}.`, delegation: "Dokter", aftercare_text: "Perawatan",
      eligibility: [{ role: "doctor", mode: "performs" }, ...(category === "filler" ? [] : [{ role: "nurse", mode: "performs" }])], // a filler is the doctor's
    } as never, "Layanan baru"));
    if (v.approvalId) await as(FH, (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
    return v;
  };
  const { itemId: facial, versionId: facialV } = await svc("PK-FAC", "Facial Paket", 600_000);
  const { itemId: laser, versionId: laserV } = await svc("PK-LAS", "Laser Paket", 1_200_000);

  async function packageItem(c: string, price: number, rows: { serviceItemId: string; count: number }[], days?: number) {
    const v = await as(OWN, (db) => publish(db, { kind: "package", code: c }, {
      name: `Paket ${c}`, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: price, installments_allowed: true, ...(days ? { validity_days: days } : {}),
    } as never, "Paket baru"));
    await as(OWN, (db) => setPackageContents(db, key(), v.versionId, rows));
    return v.itemId;
  }
  async function sell(fo: P, pid: string, item: string, pay?: number) {
    const { invoiceId } = await as(fo, (db) => openKasirInvoice(db, key(), { patientId: pid }));
    await as(fo, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: 1 }]));
    if (pay) await as(fo, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: pay, cashTendered: pay }]));
    const pkg = (await h.admin.query(`select id from packages where invoice_id = $1`, [invoiceId])).rows[0].id as string;
    return { invoiceId, pkg };
  }
  // A plain open visit (no exam): enough to reserve a session on.
  async function visit(pid: string, branch: string, checkedIn = "now()") {
    await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by, payment = case when payment in ('in_progress','blocked') then 'done' else payment end,
                           dispensing = case when dispensing in ('in_progress','blocked') then 'done' else dispensing end,
                           treatment = case when treatment in ('in_progress','blocked') then 'done' else treatment end
                         where tenant_id = $1 and branch_id = $2 and patient_id = $3 and closed_at is null`, [A.tenantId, branch, pid]);
    return (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, ${checkedIn}) returning id`,
      [A.tenantId, branch, pid, FO.staffId])).rows[0].id as string;
  }
  // An open visit with a signed exam, a plan of these service versions and consent.
  async function visitWith(pid: string, branch: string, versions: string[], qty = 1) {
    const doc = { ...DOC, branch };
    const v = await visit(pid, branch);
    const { examId } = await as(doc, (db) => openExam(db, key(), v));
    const { planId } = await as(doc, (db) => createPlan(db, key(), examId, "Program Paket", "Kondisi uji"));
    const items: string[] = [];
    for (const ver of versions) items.push((await as(doc, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: ver, qty }))).itemId);
    await as(doc, (db) => signRecord(db, key(), examId, STEP));
    const t = await as(doc, (db) => consentText(db, v, planId));
    await as(doc, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
    return { v, items };
  }
  // Reserve and perform one session of a package; returns the execution and the session.
  // With m: the materials handed to the room first, all used at the finish.
  async function perform(pid: string, pkg: string, fo = FO, by = DOC, m?: { itemId: string; quantity: string; roomDepotId: string; fromDepotId: string }) {
    const branch = fo.branch!;
    const { v, items } = await visitWith(pid, branch, [facialV]);
    const { sessionId } = await as(fo, (db) => reserveSession(db, key(), pkg, v));
    const who = { ...by, branch };
    let materialRequestId: string | undefined;
    if (m) {
      materialRequestId = (await as(who, (db) => requestMaterials(db, key(), { visitId: v, roomDepotId: m.roomDepotId, planItemId: items[0], lines: [{ itemId: m.itemId, quantity: m.quantity }] }))).requestId;
      await as(PH, (db) => issueMaterials(db, key(), materialRequestId!, { fromDepotId: m.fromDepotId }));
    }
    const e = await as(who, (db) => startTreatment(db, key(), v, { planItemId: items[0], performerId: by.staffId, identityConfirmed: true, ...(materialRequestId ? { materialRequestId } : {}) }));
    await as(who, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed", ...(m && materialRequestId ? { materials: { [materialRequestId]: [{ itemId: m.itemId, quantity: m.quantity }] } } : {}) }));
    return { visit: v, executionId: e.executionId, sessionId };
  }
  // The stored end of a package set by hand to a local clock time of its branch (the guard is off for this statement only).
  async function setEnd(pkg: string, local: string) {
    await h.admin.query(`alter table packages disable trigger packages_guard`);
    await h.admin.query(`update packages p set validity_end = $2::timestamp at time zone b.timezone from branches b where b.id = p.sold_branch_id and p.id = $1`, [pkg, local]);
    await h.admin.query(`alter table packages enable always trigger packages_guard`);
  }
  // The sale moved back in time (sale date and end), for rules that count from the sale.
  async function backdate(pkg: string, days: number) {
    await h.admin.query(`alter table packages disable trigger packages_guard`);
    await h.admin.query(`update packages set created_at = created_at - make_interval(days => $2), validity_end = validity_end - make_interval(days => $2) where id = $1`, [pkg, days]);
    await h.admin.query(`alter table packages enable always trigger packages_guard`);
  }
  const balance = async (pid: string) => Number((await h.admin.query(`select coalesce((select balance from balance_accounts where patient_id = $1), 0) b`, [pid])).rows[0].b);
  const pkgRow = async (pkg: string) => (await h.admin.query(`select p.*, (p.validity_end at time zone b.timezone)::date::text as last_day from packages p join branches b on b.id = p.sold_branch_id where p.id = $1`, [pkg])).rows[0];
  const sessions = async (pkg: string) => (await h.admin.query(`select id, seq, state, allocated_value::int v, service_item_id from package_sessions where package_id = $1 order by seq`, [pkg])).rows as
    { id: string; seq: number; state: string; v: number; service_item_id: string }[];
  const close = async () => {
    setKekRingForTests(undefined);
    await app.end();
    await worker.end();
    await owner.end();
    await h.close();
  };
  return { h, app, worker, owner, tenant, person, as, patient, packageItem, sell, visit, visitWith, perform, setEnd, backdate, balance, pkgRow, sessions, close,
    A, B, OWN, FIN, AU, FH, DOC, NUR, PH, BC, FO, FO2, FO3, MGR, MGR2, BOWN, BMGR, facial, facialV, laser, laserV, svc };
}
export type PackageWorld = Awaited<ReturnType<typeof packageWorld>>;
