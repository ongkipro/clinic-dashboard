// N01 of GAPS-NEXT and the rest of RULES-BUILD P04 (0215): a reserved package session is not billed a second time (screen, queue and direct command), "Terima DP" only
// where DP is on, the receipt of a part payment, the consultation fee with what it still waits for (0224), a package of the plan handed to the cashier, "Pasien
// Tidak Membeli" with its reason, and a part payment that withdraws a waiting write-off (receivables.test.ts). Wrong role, wrong branch, another clinic and a
// double click on every new command and reader. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { billPrint } from "../../src/app/(app)/kasir/bill-print";
import { packageUses } from "../../src/app/(app)/kasir/package-use";
import { nextOf, saleVisitNext, visitNext } from "../../src/app/(app)/kasir/visit-next";
import { chargeConsultationFee } from "../../src/modules/cashier/consultation/consultation";
import { kasirAdditionQueue, visitAdditions } from "../../src/modules/cashier/additions/additions";
import { getReceipt, issueKasirInvoice, kasirPatientSaleOptions, kasirQueue, kasirVisitLines, openKasirInvoice, receivePayment, requestVoid } from "../../src/modules/cashier/kasir/kasir";
import { unbilledVisits } from "../../src/modules/cashier/shifts/shifts";
import { publish } from "../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../src/modules/clinical/exam/exam";
import { signRecord, type StepUp } from "../../src/modules/clinical/records/records";
import { createRequest, decideRequest } from "../../src/modules/clinical/requests/requests";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { packageServices } from "../../src/modules/packages/contents";
import { patientPackages, releaseSession, reserveSession, setPackageContents } from "../../src/modules/packages/packages";
import { choosePackage, recordNoPurchase, unchoosePackage, visitChoices, waitingForChoice, withdrawNoPurchase } from "../../src/modules/pharmacy/choices";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { changeSetting } from "../../src/modules/settings/settings";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { closeVisit } from "../../src/modules/visits/visits";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { stepUpForTests } from "../support/step-up";
import { png } from "../support/png";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];
const STEP: StepUp = stepUpForTests();

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Jalur Kasir', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("PK1"), b2: await br("PK2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`jalur${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Jalur ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const key = () => crypto.randomUUID();
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? ""}:${e.message}`));
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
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

let A: T; let B: T;
let OWN: P; let FH: P; let DOC: P; let NUR: P; let BC: P; let BC2: P; let FO: P; let FOB2: P; let MGR: P; let FIN: P; let AU: P; let PH: P; let BFO: P; let BBC: P;
let facial: string; let facialV: string; let laser: string; let laserV: string; let consult: string; let pack: string; let packV: string;

// A visit seen by the doctor: the plan's items (service or package versions), signed unless `sign: false`, with the consent for services.
async function seen(versions: string[], o: { pid?: string; sign?: boolean; consent?: boolean; qty?: number[] } = {}) {
  const pid = o.pid ?? (await patient(A, A.b1, "Pasien Jalur"));
  const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [A.tenantId, A.b1, pid, FO.staffId])).rows[0].id as string;
  const { examId } = await as(DOC, (db) => openExam(db, key(), v));
  const { planId } = await as(DOC, (db) => createPlan(db, key(), examId, "Program Jalur", "Kondisi rahasia"));
  const items: string[] = [];
  for (const [i, ver] of versions.entries()) items.push((await as(DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: ver, qty: o.qty?.[i] ?? 1 }))).itemId);
  if (o.sign !== false) await as(DOC, (db) => signRecord(db, key(), examId, STEP));
  if (o.consent !== false && o.sign !== false && versions.length) {
    const t = await as(DOC, (db) => consentText(db, v, planId));
    await as(DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
  }
  return { pid, v, planId, items };
}
const choose = (v: string, items: string[]) => as(BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
const pay = (invoiceId: string, amount: number) => as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount, cashTendered: amount }]));
async function draft(pid: string, v: string | null) {
  return (await as(FO, (db) => openKasirInvoice(db, key(), v ? { patientId: pid, visitId: v } : { patientId: pid }))).invoiceId;
}
const issue = (invoiceId: string, lines: Parameters<typeof issueKasirInvoice>[3], who = FO) => as(who, (db) => issueKasirInvoice(db, key(), invoiceId, lines));
// A paid package of the patient.
async function owned(pid: string) {
  const invoiceId = await draft(pid, null);
  await issue(invoiceId, [{ itemId: pack, quantity: 1 }]);
  await pay(invoiceId, 1_000_000);
  return (await h.admin.query(`select id from packages where invoice_id = $1`, [invoiceId])).rows[0].id as string;
}
const ready = async (v: string) => (await as(FO, (db) => kasirQueue(db))).ready.some((r) => r.visit_id === v);
const session = async (pkg: string) => (await h.admin.query(`select state from package_sessions where package_id = $1 order by seq`, [pkg])).rows.map((r) => r.state as string);
const selection = async (v: string) => (await h.admin.query(`select selection s from visits where id = $1`, [v])).rows[0].s as string;
const set = (k: string, value: unknown) => as(OWN, (db) => changeSetting(db, { key: k, branchId: null, value, reason: "Uji jalur kasir" } as never));

beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head"); DOC = await person(A, "doctor"); NUR = await person(A, "nurse");
  BC = await person(A, "bc"); BC2 = await person(A, "bc", A.b2); FO = await person(A, "fo_cashier"); FOB2 = await person(A, "fo_cashier", A.b2);
  MGR = await person(A, "manager"); FIN = await person(A, "finance"); AU = await person(A, "auditor"); PH = await person(A, "pharmacist");
  BFO = await person(B, "fo_cashier"); BBC = await person(B, "bc");
  await credential(A, DOC, A.b1, FH, OWN);
  const svc = async (c: string, name: string, price: number, category = "facial") => {
    const v = await as(OWN, (db) => publish(db, { kind: "service", code: c }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: price, category, prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: `Templat persetujuan ${name}.`, delegation: "Dokter", aftercare_text: "Perawatan",
      eligibility: [{ role: "doctor", mode: "performs" }], booking_dp_enabled: true, booking_dp_amount: 100_000,
    } as never, "Layanan baru"));
    if (v.approvalId) await as(FH, (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
    return v;
  };
  ({ itemId: facial, versionId: facialV } = await svc("JK-FAC", "Facial Jalur", 540_000));
  ({ itemId: laser, versionId: laserV } = await svc("JK-LAS", "Laser Jalur", 900_000));
  consult = (await svc("JK-KON", "Konsultasi Jalur", 150_000, "consultation")).itemId;
  const p = await as(OWN, (db) => publish(db, { kind: "package", code: "JK-PKT" }, { name: "Paket Jalur", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 1_000_000, installments_allowed: true } as never, "Paket baru"));
  await as(OWN, (db) => setPackageContents(db, key(), p.versionId, [{ serviceItemId: facial, count: 2 }]));
  pack = p.itemId; packV = p.versionId;
}, 300_000);
afterAll(async () => {
  setKekRingForTests(undefined);
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("a reserved package session is not billed again (N01.1, PR-20, B-15)", () => {
  it("the covered facial shows as paid by the session, leaves the queue, is refused as a line, and the session is redeemed once", async () => {
    const pid = await patient(A, A.b1, "Pasien Sesi");
    const pkg = await owned(pid);
    const { v, items } = await seen([facialV], { pid });
    await choose(v, items);
    expect((await as(FO, (db) => kasirVisitLines(db, v))).lines.map((l) => l.session)).toEqual([false]); // no reservation: as before
    expect(await ready(v)).toBe(true);
    const { sessionId } = await as(FO, (db) => reserveSession(db, key(), pkg, v));
    expect((await as(FO, (db) => kasirVisitLines(db, v))).lines).toMatchObject([{ item_id: facial, session: true }]);
    expect(await ready(v)).toBe(false);
    const inv = await draft(pid, v);
    for (const who of [FO, MGR, OWN]) expect(await why(issue(inv, [{ itemId: facial, quantity: 1 }], who)), who.role).toBe("ERR_VERSION_CONFLICT:session_reserved");
    expect((await h.admin.query(`select count(*)::int c from invoice_lines where invoice_id = $1`, [inv])).rows[0].c).toBe(0);
    // Released: the patient pays, as the message says.
    await as(FO, (db) => releaseSession(db, key(), sessionId));
    expect(await ready(v)).toBe(true);
    await as(FO, (db) => reserveSession(db, key(), pkg, v));
    const e = await as(DOC, (db) => startTreatment(db, key(), v, { planItemId: items[0], performerId: DOC.staffId, identityConfirmed: true }));
    expect((await as(FO, (db) => kasirVisitLines(db, v))).lines[0].session).toBe(true);
    await as(DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
    expect(await session(pkg)).toEqual(["redeemed", "available"]);
    expect((await as(FO, (db) => kasirVisitLines(db, v))).lines[0].session).toBe(true);
    expect(await why(issue(inv, [{ itemId: facial, quantity: 1 }]))).toBe("ERR_VERSION_CONFLICT:session_reserved");
    expect(await why(as(FO, (db) => closeVisit(db, key(), v)))).toBe("ok");
    expect((await h.admin.query(`select count(*)::int c from invoices where visit_id = $1 and state = 'issued'`, [v])).rows[0].c).toBe(0);
  });

  it("the bill of a visit points to the package first: one chosen and not sold is sold, then its session is reserved; the package bill leads back to the visit", async () => {
    const { pid, v, items } = await seen([facialV, laserV, packV]);
    const uses = async (who = FO) => {
      const l = (await as(who, (db) => kasirVisitLines(db, v))).lines.filter((x) => x.kind === "service" && !x.session);
      const chosen = ((await as(who, (db) => kasirQueue(db))).packages ?? []).filter((x) => x.visit_id === v);
      const holds = await as(who, (db) => packageServices(db, chosen.map((x) => x.item_id)));
      return packageUses(v, A.b1, l, await as(who, (db) => patientPackages(db, pid)), chosen.map((x) => ({ name: x.name!, services: holds[x.item_id] ?? [], href: "/jual" })));
    };
    await choose(v, [items[0], items[1]]);
    expect(await uses()).toEqual([]); // no package chosen, none owned: billed as always
    await as(BC, (db) => choosePackage(db, key(), v, items[2]));
    expect(await uses()).toEqual([{ kind: "sell", service: facial, name: "Facial Jalur", package: "Paket Jalur", href: "/jual" }]); // the laser is not in it
    const inv = await draft(pid, null);
    await issue(inv, [{ itemId: pack, quantity: 1 }]);
    await pay(inv, 500_000); // opens one session of two
    const [u] = await uses();
    expect(u).toMatchObject({ kind: "reserve", need: 0, visit: { id: v } });
    const next = (who: P, branch = A.b1) => as(who, (db) => saleVisitNext(db, who.role, pid, branch)).catch(() => null);
    expect(await next(FO)).toMatchObject({ id: v, step: "choice", reserved: false });
    for (const who of [PH, BFO]) expect(await next(who), who.role).toBeNull();
    expect(await next(FOB2, A.b2)).toBeNull();
    await as(FO, (db) => reserveSession(db, key(), (u as { pkg: string }).pkg, v, u.service));
    expect(await uses()).toEqual([]);
    expect(await next(FO)).toMatchObject({ reserved: true });
    expect(await as(BC, (db) => packageServices(db, [pack]))).toEqual({ [pack]: [facial] }); // the consultant's form reads the same
    expect(await as(BFO, (db) => packageServices(db, [pack]))).toEqual({});
  });
  it("a package whose next session is not paid yet names what is missing; a visit of another day reserves nothing", () => {
    const mine = { can_reserve: true, shared_packages: [], visits: [{ id: "v", checked_in_at: "" }],
      patient: { id: "pt" }, packages: [{ id: "p", name: "Paket", state: "active", reserved: 1, next_need: 250_000, invoice_id: "i", sold_branch: { id: "b", name: "B" }, sessions: [{ state: "available", service_item_id: "s" }] }] } as unknown as Parameters<typeof packageUses>[3];
    const line = [{ item_id: "s", name: "Facial" }, { item_id: "s", name: "Facial" }];
    expect(packageUses("v", "b", line, mine, [])).toEqual([{ kind: "reserve", service: "s", name: "Facial", package: "Paket", pkg: "p", reserved: 1, visit: { id: "v", checked_in_at: "" }, need: 250_000, pay: "/kasir/i" }]);
    expect(packageUses("w", "b", line, mine, [])).toEqual([]);
    // chosen three times for today: a session pays one time only, so none is offered (0638); a line of one beside it is still offered
    expect(packageUses("v", "b", [{ ...line[0], quantity: 3 }], mine, [])).toEqual([{ kind: "times", service: "s", name: "Facial", package: "Paket", times: 3 }]);
    expect(packageUses("v", "b", [{ ...line[0], quantity: 1 }, { ...line[0], quantity: 3 }], mine, [])).toMatchObject([{ kind: "reserve" }]);
    expect(packageUses("v", "other", line, mine, [])).toMatchObject([{ pay: "/kasir/paket-saldo/pt#cabang-lain" }]); // MW-11: sold at another branch
    expect(packageUses("v", "b", line, { ...mine!, can_reserve: false }, [])).toEqual([]);
  });

  it("two facials and one session: one is billed, not two; another service beside it is billed as always", async () => {
    const pid = await patient(A, A.b1, "Pasien Dua");
    const pkg = await owned(pid);
    const { v, items } = await seen([facialV, facialV, laserV], { pid });
    await choose(v, items);
    await as(FO, (db) => reserveSession(db, key(), pkg, v));
    expect((await as(FO, (db) => kasirVisitLines(db, v))).lines.map((l) => [l.item_id === facial, l.session]).sort()).toEqual([[false, false], [true, false], [true, true]]);
    expect(await ready(v)).toBe(true);
    const inv = await draft(pid, v);
    expect(await why(issue(inv, [{ itemId: facial, quantity: 2 }, { itemId: laser, quantity: 1 }]))).toBe("ERR_VERSION_CONFLICT:session_reserved");
    expect(await why(issue(inv, [{ itemId: facial, quantity: 1 }, { itemId: facial, quantity: 1 }]))).toBe("ERR_VERSION_CONFLICT:session_reserved");
    expect((await issue(inv, [{ itemId: facial, quantity: 1 }, { itemId: laser, quantity: 1 }])).total).toBe(1_440_000);
    await pay(inv, 1_440_000);
    for (const it of items) {
      const e = await as(DOC, (db) => startTreatment(db, key(), v, { planItemId: it, performerId: DOC.staffId, identityConfirmed: true }));
      await as(DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
    }
    expect(await session(pkg)).toEqual(["redeemed", "available"]);
    expect(await why(as(FO, (db) => closeVisit(db, key(), v)))).toBe("ok");
  });

  it("two facials and one session, nothing else: the queue and the shift's list both keep the visit (per unit, not per service)", async () => {
    const pid = await patient(A, A.b1, "Pasien Hitung");
    const pkg = await owned(pid);
    const { v, items } = await seen([facialV, facialV], { pid });
    await choose(v, items);
    const listed = async () => {
      const id = (await h.admin.query(`select id from cash_shifts where tenant_id = $1 and cashier_id = $2 and state <> 'closed'`, [A.tenantId, FO.staffId])).rows[0].id as string;
      return (await as(FO, (db) => unbilledVisits(db, id))).find((r) => r.visit_id === v)?.why;
    };
    await as(FO, (db) => reserveSession(db, key(), pkg, v));
    expect([await ready(v), await listed()]).toEqual([true, "selection"]);
    await as(FO, (db) => reserveSession(db, key(), pkg, v));
    expect([await ready(v), await listed()]).toEqual([false, undefined]);
  });

  it("two units of one plan item are not covered by one session (the start check does not take it either): billed whole", async () => {
    const pid = await patient(A, A.b1, "Pasien Unit");
    const pkg = await owned(pid);
    const { v, items } = await seen([facialV], { pid, qty: [2] });
    await choose(v, items);
    await as(FO, (db) => reserveSession(db, key(), pkg, v));
    expect((await as(FO, (db) => kasirVisitLines(db, v))).lines.map((l) => [l.quantity, l.session])).toEqual([[2, false]]);
    expect((await issue(await draft(pid, v), [{ itemId: facial, quantity: 2 }])).total).toBe(1_080_000);
  });

  it("before the choice is confirmed the service of a free reserved session is not billed; an approved addition it pays is not billed or queued", async () => {
    const pid = await patient(A, A.b1, "Pasien Tambah");
    const pkg = await owned(pid);
    const { v, planId, items } = await seen([laserV], { pid });
    await choose(v, items);
    const { requestId } = await as(NUR, (db) => createRequest(db, key(), v, { kind: "addition", planId, catalogVersionId: facialV, stage: 1, qty: 1, reason: "Pasien ingin sekalian" }));
    const d = await as(DOC, (db) => decideRequest(db, key(), requestId, true, null));
    if (d.state !== "approved") throw new Error("not approved");
    const queued = async () => (await as(FO, (db) => kasirAdditionQueue(db, A.b1))).some((r) => r.visit_id === v);
    expect(await queued()).toBe(true);
    await as(FO, (db) => reserveSession(db, key(), pkg, v));
    expect(await queued()).toBe(false);
    expect((await as(FO, (db) => visitAdditions(db, v))).additions.map((a) => a.session)).toEqual([true]);
    expect(await why(issue(await draft(pid, v), [{ itemId: facial, quantity: 1, planItemId: d.item_id }]))).toBe("ERR_VERSION_CONFLICT:session_reserved");
    expect((await issue(await draft(pid, v), [{ itemId: laser, quantity: 1 }])).total).toBe(900_000); // the chosen laser as always

    const p2 = await patient(A, A.b1, "Pasien Belum Pilih");
    const pkg2 = await owned(p2);
    const s2 = await seen([facialV], { pid: p2 });
    await as(FO, (db) => reserveSession(db, key(), pkg2, s2.v));
    expect(await why(issue(await draft(p2, s2.v), [{ itemId: facial, quantity: 1 }]))).toBe("ERR_VERSION_CONFLICT:session_reserved");
  });

  it("reserving and billing at the same moment: exactly one of the two wins", async () => {
    const pid = await patient(A, A.b1, "Pasien Bersamaan");
    const pkg = await owned(pid);
    const { v, items } = await seen([facialV], { pid });
    await choose(v, items);
    const inv = await draft(pid, v);
    const [r, i] = await Promise.all([why(as(MGR, (db) => reserveSession(db, key(), pkg, v))), why(issue(inv, [{ itemId: facial, quantity: 1 }]))]);
    expect([["ok", "ERR_VERSION_CONFLICT:session_reserved"], ["ERR_VERSION_CONFLICT:service_billed", "ok"]]).toContainEqual([r, i]);
  });

  it("no session for a service the bill already holds (paid or not); after a void, or for a second unit without a bill, it can be reserved", async () => {
    const pid = await patient(A, A.b1, "Pasien Lunas");
    const pkg = await owned(pid);
    const take = (v: string, who = FO, from = pkg) => why(as(who, (db) => reserveSession(db, key(), from, v)));
    const a = await seen([facialV, facialV], { pid });
    await choose(a.v, a.items);
    const inv = await draft(pid, a.v);
    await issue(inv, [{ itemId: facial, quantity: 1 }]);
    expect(await take(a.v)).toBe("ok"); // two chosen, one billed: the other by session
    expect(await take(a.v)).toBe("ERR_VERSION_CONFLICT:service_billed");
    const p2 = await patient(A, A.b1, "Pasien Void");
    const pkg2 = await owned(p2);
    const b = await seen([facialV], { pid: p2 });
    await choose(b.v, b.items);
    const whole = await draft(p2, b.v);
    await issue(whole, [{ itemId: facial, quantity: 1 }]);
    for (const who of [FO, MGR]) expect(await take(b.v, who, pkg2), who.role).toBe("ERR_VERSION_CONFLICT:service_billed");
    const ap = await as(FO, (db) => requestVoid(db, key(), whole, "Pasien memakai paket"));
    await as(MGR, (db) => db.query(`select approval_decide($1, true, null)`, [ap.approvalId]));
    expect(await take(b.v, FO, pkg2)).toBe("ok");
    expect([await session(pkg), await session(pkg2)]).toEqual([["reserved", "available"], ["reserved", "available"]]);
  });
});

describe("Terima DP only where it can succeed (N01.2)", () => {
  it("SET-10 off: no DP row; on: the row is back", async () => {
    const pid = await patient(A, A.b1, "Pasien DP");
    // Only the row matters here (deposits.test.ts books with its room and staff): the booking guard is off for this one insert.
    await h.admin.query(`alter table appointments disable trigger appointments_guard`);
    try {
      await h.admin.query(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
        select $1, $2, $3, $4, $5, t, t + interval '50 min', 'booked', 'phone', $6, 'fo_cashier' from (select date_trunc('hour', now()) + interval '3 days' as t) x`,
        [A.tenantId, A.b1, pid, facialV, DOC.staffId, FO.staffId]);
    } finally {
      await h.admin.query(`alter table appointments enable always trigger appointments_guard`);
    }
    const due = async () => (await as(FO, (db) => kasirPatientSaleOptions(db, A.b1, pid))).dp_due.map((d) => d.amount);
    await set("SET-10", { dp_booking: false, batas_ubah: 24 });
    expect(await due()).toEqual([]);
    await set("SET-10", { dp_booking: true, batas_ubah: 24 });
    expect(await due()).toEqual([100_000]);
    await set("SET-10", { dp_booking: false, batas_ubah: 24 });
  });
});

describe("the receipt of a part payment (N01.4)", () => {
  it("Rp200.000 then Rp340.000: the second says Rp200.000 before and Rp0 left; the first stays as printed; a full payment has neither line", async () => {
    const { pid, v, items } = await seen([facialV]);
    await choose(v, items);
    const inv = await draft(pid, v);
    await issue(inv, [{ itemId: facial, quantity: 1 }]);
    const r1 = await pay(inv, 200_000);
    const first = (await as(FO, (db) => getReceipt(db, r1.receipt_id))).body;
    expect(first).toMatch(/Sudah dibayar sebelumnya Rp0\nDibayar sekarang Rp200\.000\nTunai Rp200\.000\nSisa tagihan Rp340\.000$/);
    const r2 = await pay(inv, 340_000);
    expect((await as(FO, (db) => getReceipt(db, r2.receipt_id))).body).toMatch(/Sudah dibayar sebelumnya Rp200\.000\nDibayar sekarang Rp340\.000\nTunai Rp340\.000\nSisa tagihan Rp0$/);
    expect((await as(FO, (db) => getReceipt(db, r1.receipt_id))).body).toBe(first);
    const s = await seen([facialV]);
    await choose(s.v, s.items);
    const whole = await draft(s.pid, s.v);
    await issue(whole, [{ itemId: facial, quantity: 1 }]);
    expect((await as(FO, (db) => getReceipt(db, r2.receipt_id))).body).toContain("Total tagihan Rp540.000");
    const r3 = await pay(whole, 540_000);
    expect((await as(FO, (db) => getReceipt(db, r3.receipt_id))).body).not.toMatch(/Sudah dibayar|Sisa tagihan/);
  });
});

describe("Tagih Konsultasi after the signature (N01.6)", () => {
  const waits = async (v: string) => (await as(FO, (db) => kasirQueue(db))).consultation_due.find((r) => r.visit_id === v)?.waits;
  it("due once signed; before that the row says it waits for the doctor, because closing asks for the fee either way; charging gives a bill to open", async () => {
    await set("SET-6", 150_000);
    const s = await seen([], { sign: false });
    expect(await waits(s.v)).toBe("unsigned");
    expect(await why(as(FO, (db) => closeVisit(db, key(), s.v)))).toBe("ERR_VERSION_CONFLICT:consultation_fee_due");
    const early = await as(FO, (db) => chargeConsultationFee(db, key(), s.v)); // the patient goes home before the doctor signs
    await pay(early.invoice_id, 150_000);
    expect(await why(as(FO, (db) => closeVisit(db, key(), s.v)))).toBe("ok");
    const t = await seen([]);
    expect(await waits(t.v)).toBeNull();
    const r = await as(FO, (db) => chargeConsultationFee(db, key(), t.v));
    expect(await waits(t.v)).toBeUndefined();
    expect((await as(FO, (db) => kasirQueue(db))).open.map((x) => x.id)).toContain(r.invoice_id);
    void consult;
  });

  it("beside a chosen package or an unbilled choice the row says what comes first; the fee billed first leaves the choice ready to bill", async () => {
    await set("SET-6", 150_000);
    const p = await seen([packV], { consent: false });
    await as(BC, (db) => choosePackage(db, key(), p.v, p.items[0]));
    expect(await waits(p.v)).toBe("package");
    const sale = await as(FO, (db) => visitNext(db, "fo_cashier", p.v, A.b1)); // the bill, the receipt and the visit's page say it, with Jual Paket filled in
    expect(sale?.step).toBe("package");
    expect(sale?.sale).toMatch(new RegExp(`^/kasir/paket-saldo/${sale!.patientId}\\?paket=[0-9a-f-]{36}&bc=${BC.staffId}#jual$`));
    const { pid, v, items } = await seen([facialV]);
    await as(BC, (db) => recordNoPurchase(db, key(), v, "price"));
    const fee = await as(FO, (db) => chargeConsultationFee(db, key(), v));
    await pay(fee.invoice_id, 150_000);
    expect(await ready(v)).toBe(false);
    await as(BC, (db) => withdrawNoPurchase(db, key(), v)); // the patient buys after all
    await choose(v, items);
    expect(await ready(v)).toBe(true);
    expect((await as(FO, (db) => kasirVisitLines(db, v))).issued).toBeNull();
    const shift = (await h.admin.query(`select id from cash_shifts where tenant_id = $1 and cashier_id = $2 and state <> 'closed'`, [A.tenantId, FO.staffId])).rows[0].id as string;
    expect((await as(FO, (db) => unbilledVisits(db, shift))).find((r) => r.visit_id === v)?.why).toBe("selection"); // the shift's own list says it too
    expect((await as(FO, (db) => visitNext(db, "fo_cashier", v, A.b1)))?.step).toBe("choice");
    const inv = await draft(pid, v);
    await issue(inv, [{ itemId: facial, quantity: 1 }]);
    expect(await ready(v)).toBe(false);
    expect((await as(FO, (db) => kasirVisitLines(db, v))).issued).toMatchObject({ id: inv, total: 540_000 });
    expect((await as(AU, (db) => kasirVisitLines(db, v))).issued?.patient?.name ?? null).toBeNull();
    await pay(inv, 540_000);
    expect((await as(FO, (db) => visitNext(db, "fo_cashier", v, A.b1)))?.step).toBe("treatment");
    const w = await seen([facialV]);
    await choose(w.v, w.items);
    expect(await waits(w.v)).toBe("bill");
  });
});

describe("a package of the plan reaches the cashier (N01.5)", () => {
  it("chosen by the BC: a row for the cashier with package and BC; gone once sold; not taken back after the sale", async () => {
    const { pid, v, items } = await seen([packV, facialV]);
    const k = key();
    const a = await as(BC, (db) => choosePackage(db, k, v, items[0]));
    expect((await as(BC, (db) => choosePackage(db, k, v, items[0]))).id).toBe(a.id); // a double click
    expect(await why(as(BC, (db) => choosePackage(db, key(), v, items[0])))).toBe("ERR_VERSION_CONFLICT:package_already_chosen");
    expect(await why(as(BC, (db) => choosePackage(db, key(), v, items[1])))).toBe("ERR_INVALID_INPUT:not_a_package");
    const row = async (who = FO) => (await as(who, (db) => kasirQueue(db))).packages.find((r) => r.visit_id === v);
    expect(await row()).toMatchObject({ item_id: pack, name: "Paket Jalur", bc_id: BC.staffId, patient: { id: pid } });
    expect(await row(FOB2)).toBeUndefined();
    expect((await row(AU))?.patient?.name ?? null).not.toBe("Pasien Jalur"); // the auditor reads masked
    expect((await as(BC, (db) => visitChoices(db, v))).packages).toEqual([{ plan_item_id: items[0], name: "Paket Jalur", sold: false }]);
    await as(BC, (db) => unchoosePackage(db, key(), v, items[0]));
    expect(await row()).toBeUndefined();
    await as(BC, (db) => choosePackage(db, key(), v, items[0]));
    await owned(pid);
    expect(await row()).toBeUndefined();
    expect((await as(BC, (db) => visitChoices(db, v))).packages[0].sold).toBe(true);
    expect(await why(as(BC, (db) => unchoosePackage(db, key(), v, items[0])))).toBe("ERR_VERSION_CONFLICT:package_sold");
  });
});

describe("a chosen package sold at another branch", () => {
  it("is sold: it leaves the queue, so no second one is sold", async () => {
    const { pid, v, items } = await seen([packV], { consent: false });
    await as(BC, (db) => choosePackage(db, key(), v, items[0]));
    const row = async () => (await as(FO, (db) => kasirQueue(db))).packages.some((r) => r.visit_id === v);
    expect(await row()).toBe(true);
    const there = (await as(FOB2, (db) => openKasirInvoice(db, key(), { patientId: pid }))).invoiceId;
    await issue(there, [{ itemId: pack, quantity: 1 }], FOB2);
    expect(await row()).toBe(false);
  });
});

describe("Pasien Tidak Membeli (17:120, 17:341)", () => {
  it("records the reason once, moves the visit on to the consultation fee, and can be taken back; a confirmed choice takes it back too", async () => {
    await set("SET-6", 150_000);
    const { v, items } = await seen([facialV, packV]);
    const k = key();
    const a = await as(BC, (db) => recordNoPurchase(db, k, v, "price"));
    expect((await as(BC, (db) => recordNoPurchase(db, k, v, "price"))).id).toBe(a.id); // a double click
    expect(await why(as(BC, (db) => recordNoPurchase(db, key(), v, "time")))).toBe("ERR_VERSION_CONFLICT:no_purchase_recorded");
    expect(await selection(v)).toBe("not_needed");
    expect((await as(BC, (db) => visitChoices(db, v))).no_purchase).toMatchObject({ reason: "price" });
    expect((await as(FO, (db) => kasirQueue(db))).consultation_due.map((r) => r.visit_id)).toContain(v);
    expect(await why(as(BC, (db) => choosePackage(db, key(), v, items[1])))).toBe("ERR_VERSION_CONFLICT:no_purchase_recorded");
    await as(BC, (db) => withdrawNoPurchase(db, key(), v));
    expect(await selection(v)).toBe("not_started");
    expect(await why(as(BC, (db) => withdrawNoPurchase(db, key(), v)))).toBe("ERR_NOT_FOUND:record not found");
    await as(BC, (db) => recordNoPurchase(db, key(), v, "thinking"));
    await choose(v, [items[0]]);
    expect(await selection(v)).toBe("done");
    expect((await as(BC, (db) => visitChoices(db, v))).no_purchase).toBeNull();
    expect((await h.admin.query(`select reason, withdrawn_at is not null w from visit_no_purchases where visit_id = $1 order by recorded_at`, [v])).rows).toEqual([{ reason: "price", w: true }, { reason: "thinking", w: true }]);
    expect(await why(as(BC, (db) => recordNoPurchase(db, key(), v, "price")))).toBe("ERR_VERSION_CONFLICT:selection_confirmed");
  });

  it("refused before the doctor is done, beside a chosen package, with an unknown reason, and on a closed visit; history is never deleted or changed", async () => {
    const early = await seen([facialV], { sign: false });
    expect(await why(as(BC, (db) => recordNoPurchase(db, key(), early.v, "price")))).toBe("ERR_VERSION_CONFLICT:doctor_not_done");
    const { v, items } = await seen([packV], { consent: false });
    expect(await why(as(BC, (db) => recordNoPurchase(db, key(), v, "sakit jantung" as never)))).toBe("ERR_INVALID_INPUT:no_purchase_reason");
    await as(BC, (db) => choosePackage(db, key(), v, items[0]));
    expect(await why(as(BC, (db) => recordNoPurchase(db, key(), v, "price")))).toBe("ERR_VERSION_CONFLICT:package_chosen");
    for (const q of ["delete from visit_package_choices where visit_id = $1", "update visit_package_choices set item_id = plan_item_id where visit_id = $1"])
      await expect(h.admin.query(q, [v])).rejects.toThrow(/never deleted|keeps what was chosen/);
    await as(BC, (db) => unchoosePackage(db, key(), v, items[0]));
    await as(BC, (db) => recordNoPurchase(db, key(), v, "not_said"));
    await set("SET-6", 150_000);
    const c = await as(FO, (db) => chargeConsultationFee(db, key(), v));
    await pay(c.invoice_id, 150_000);
    expect(await why(as(FO, (db) => closeVisit(db, key(), v)))).toBe("ok");
    expect(await why(as(BC, (db) => withdrawNoPurchase(db, key(), v)))).toBe("ERR_VERSION_CONFLICT:visit_closed");
  });
});

describe("who may not (every new command and reader)", () => {
  it("who still waits for Diskusi Pilihan: a plan with something open; not after the package is taken, not after no purchase; nobody of another branch or clinic", async () => {
    const pack = await seen([packV], { consent: false }), both = await seen([packV, facialV], { consent: false });
    const rows = [pack, both].map((x) => ({ id: x.v, closed: false, doctor: "done" })) as unknown as Parameters<typeof waitingForChoice>[2];
    const waits = async (who = BC) => (await as(who, (db) => waitingForChoice(db, who.branch!, rows))).map((x) => x.id);
    expect(await waits()).toEqual([pack.v, both.v]);
    // Hari Ini asks the same for the front desk, which does not offer Tutup Kunjungan then; a plan of packages only is left to its own reader
    const desk = async (who = FO) => (await as(who, (db) => waitingForChoice(db, BC.branch!, rows, async () => true))).map((x) => x.id);
    expect(await desk()).toEqual([both.v]);
    expect(await desk(BFO).catch(() => [])).toEqual([]);
    for (const who of [BC2, BBC]) expect(await as(who, (db) => waitingForChoice(db, BC.branch!, rows)).catch(() => [])).toEqual([]);
    await as(BC, (db) => choosePackage(db, key(), pack.v, pack.items[0]));
    await as(BC, (db) => choosePackage(db, key(), both.v, both.items[0]));
    expect(await waits()).toEqual([both.v]); // its facial is still open
    await as(BC, (db) => unchoosePackage(db, key(), both.v, both.items[0]));
    await as(BC, (db) => recordNoPurchase(db, key(), both.v, "price"));
    expect(await waits()).toEqual([]);
    expect(await desk()).toEqual([]);
  });

  it("another role, another branch and another clinic are refused, and read nothing", async () => {
    const { v, items } = await seen([packV], { consent: false });
    const calls: [string, (db: pg.PoolClient) => Promise<unknown>][] = [
      ["choose", (db) => choosePackage(db, key(), v, items[0])], ["unchoose", (db) => unchoosePackage(db, key(), v, items[0])],
      ["no purchase", (db) => recordNoPurchase(db, key(), v, "price")], ["withdraw", (db) => withdrawNoPurchase(db, key(), v)], ["read", (db) => visitChoices(db, v)],
    ];
    for (const [name, fn] of calls) {
      for (const who of [FO, MGR, OWN, FIN, AU, DOC, NUR, PH]) expect(await code(as(who, fn)), `${name} ${who.role}`).toBe("ERR_FORBIDDEN");
      expect(await code(as(BC2, fn)), `${name} other branch`).toBe("ERR_NOT_FOUND");
      expect(await code(as(BBC, fn)), `${name} other clinic`).toBe("ERR_NOT_FOUND");
    }
    await as(BC, (db) => choosePackage(db, key(), v, items[0]));
    const w = await seen([packV], { consent: false });
    await as(BC, (db) => recordNoPurchase(db, key(), w.v, "price"));
    const rows = (who: P) => as(who, async (db) => [(await db.query(`select id from visit_package_choices where visit_id = $1`, [v])).rowCount, (await db.query(`select id from visit_no_purchases where visit_id = $1`, [w.v])).rowCount]);
    expect(await rows(BC)).toEqual([1, 1]);
    for (const who of [BC2, FOB2, BBC, BFO, DOC, PH]) expect(await rows(who), who.role).toEqual([0, 0]);
    expect(await code(as(BFO, (db) => kasirVisitLines(db, v)))).toBe("ERR_NOT_FOUND");
    await expect(as(BC, (db) => db.query(`insert into visit_no_purchases (tenant_id, branch_id, visit_id, patient_id, reason, command_key, recorded_by, recorded_as) values ($1,$2,$3,$3,'price','12345678',$4,'bc')`,
      [A.tenantId, A.b1, v, BC.staffId]))).rejects.toThrow(/permission denied/);
  });
});

describe("one path from the bill to Tutup Kunjungan (GAPS-NEXT section 7)", () => {
  const next = (v: string, who = FO) => as(who, (db) => visitNext(db, who.role, v, A.b1));
  it("nextOf: closed, an addition to bill, what blocks, a paid treatment, then close", () => {
    const v = { closedAt: null, payment: "done", dispensing: "not_needed", treatment: "not_started" } as unknown as Parameters<typeof nextOf>[0];
    const add = { counted: false, invoice_line_id: null, paid: false, session: false };
    expect(nextOf({ ...v, closedAt: new Date() }, 1, []).step).toBe("closed");
    expect(nextOf(v, 1, [add]).step).toBe("bill");
    expect(nextOf(v, 1, [add], true).step).toBe("choice");
    expect(nextOf(v, 1, [], false, true, true).step).toBe("package"); // sold while the patient is still at the desk
    expect(nextOf(v, 0, [{ ...add, session: true }]).step).toBe("treatment"); // paid by a session: done, not billed
    expect(nextOf(v, 1, []).step).toBe("treatment");
    expect(nextOf(v, 0, []).step).toBe("close"); // products only
    expect(nextOf({ ...v, treatment: "done" }, 1, []).step).toBe("close");
  });

  it("unpaid, paid, treated, closed: each step is named; roles without Hari Ini get none; another branch and clinic get none", async () => {
    const { pid, v, items } = await seen([facialV]);
    await choose(v, items);
    const inv = await draft(pid, v);
    await issue(inv, [{ itemId: facial, quantity: 1 }]);
    expect(await next(v)).toMatchObject({ step: "blocked", blocker: "unpaid_bill", patientId: pid });
    await pay(inv, 540_000);
    expect(await next(v)).toMatchObject({ step: "treatment" });
    const e = await as(DOC, (db) => startTreatment(db, key(), v, { planItemId: items[0], performerId: DOC.staffId, identityConfirmed: true }));
    expect((await next(v))?.step).toBe("treatment");
    await as(DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
    for (const who of [FO, MGR, OWN]) expect((await next(v, who))?.step, who.role).toBe("close");
    for (const who of [FIN, AU]) expect(await next(v, who), who.role).toBeNull();
    expect(await as(FOB2, (db) => visitNext(db, "fo_cashier", v, A.b2))).toBeNull();
    expect(await as(BFO, (db) => visitNext(db, "fo_cashier", v, B.b1))).toBeNull();
    const k = key();
    await as(FO, (db) => closeVisit(db, k, v));
    await as(FO, (db) => closeVisit(db, k, v)); // a double click
    expect((await next(v))?.step ?? "closed").toBe("closed");
  });

  it("Cetak Tagihan: an unpaid bill with its amounts and one audit row per opening; none once paid; refused for other roles, branch and clinic", async () => {
    const { pid, v, items } = await seen([facialV]);
    await choose(v, items);
    const inv = await draft(pid, v);
    const print = (who: P) => as(who, (db) => billPrint(db, inv, who.staffId));
    const rows = async () => (await h.admin.query(`select count(*)::int c from audit_events where object_id = $1 and reason_code = 'bill_print_opened'`, [inv])).rows[0].c as number;
    expect((await print(FO)).open).toBe(false); // a draft is not a bill yet
    await issue(inv, [{ itemId: facial, quantity: 1 }]);
    await pay(inv, 200_000);
    expect(await print(FO)).toMatchObject({ open: true, clinic: "PT Jalur Kasir", inv: { outstanding: 340_000 } });
    expect(await rows()).toBe(1);
    expect((await print(AU)).inv.patient?.name ?? null).not.toBe("Pasien Jalur"); // the auditor prints masked
    expect(await rows()).toBe(2);
    for (const who of [BC, DOC, NUR, PH]) expect(await code(print(who)), who.role).toBe("ERR_FORBIDDEN");
    for (const who of [FOB2, BFO]) expect(await code(print(who))).toBe("ERR_NOT_FOUND");
    expect(await rows()).toBe(2);
    await pay(inv, 340_000);
    expect((await print(FO)).open).toBe(false);
    expect(await rows()).toBe(2);
  });
});
