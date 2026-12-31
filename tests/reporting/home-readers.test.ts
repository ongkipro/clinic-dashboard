// Rank 15 readers (UX4C-09, UX4C-18, RES3B-12): the figures the manager's and the CS's home still called unavailable. Every number is
// compared with the page it links to, read through that page's own loader for the same person, so "each shown number equals its list" is
// proved against the page and not against a second query. Real PostgreSQL, synthetic data.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";

const gate = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }) })); // the remembered drawer (0677)
vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => gate.rc, appPool: async () => gate.pool }));

import { loadAppointments } from "../../src/app/(app)/jadwal/daftar/data";
import { filterReservations } from "../../src/app/(app)/jadwal/daftar/model";
import { loadJadwal } from "../../src/app/(app)/jadwal-staf/data";
import { loadQueue } from "../../src/app/(app)/kasir/data";
import { loadShift, loadShifts } from "../../src/app/(app)/kasir/tutup/data";
import { loadList } from "../../src/app/(app)/keluhan/data";
import { loadPiutang } from "../../src/app/(app)/piutang/data";
import { openRequestsAt, readBranchToday } from "../../src/app/(app)/ringkasan/cabang/today";
import { readCsSummary } from "../../src/app/(app)/ringkasan/cs/reader";
import { loadFollowups, loadLeads } from "../../src/app/(app)/lead/data";
import { recordSurvey } from "../../src/modules/crm/surveys/surveys";
import { updateFollowup } from "../../src/modules/crm/followups/followups";
import { createLead, setLeadStage } from "../../src/modules/crm/leads/leads";
import { loadAttention } from "../../src/app/(app)/ringkasan/owner/attention";
import { readCsOpenWork } from "../../src/app/(app)/ringkasan/cs/open-work";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { releaseAddition } from "../../src/modules/cashier/additions/additions";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { convertToReceivable } from "../../src/modules/cashier/receivables/receivables";
import { getShift, openShift, submitShiftCount } from "../../src/modules/cashier/shifts/shifts";
import { publish } from "../../src/modules/catalog/catalog";
import { flagComplaint, resolveComplaint, takeComplaint } from "../../src/modules/clinical/complaints/complaints";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../src/modules/clinical/exam/exam";
import { signRecord } from "../../src/modules/clinical/records/records";
import { createRequest, decideRequest } from "../../src/modules/clinical/requests/requests";
import { setHours } from "../../src/modules/org/branches/branches";
import { activeContext } from "../../src/modules/org/context/context";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { confirmAttendance } from "../../src/modules/scheduling/appointments/appointments";
import { addLeave, cancelLeave, decideLeaveRequest, sendLeaveRequest, setWeek } from "../../src/modules/scheduling/rosters/rosters";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { stepUpForTests } from "../support/step-up";
import { png } from "../support/png";

process.env.DEPLOY_ENV = "local";
let h: Harness; let app: pg.Pool; let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string; b3: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string; name: string };
const WIDE = ["owner", "finance", "admin_pusat", "central_cs"];
const key = () => crypto.randomUUID();
const STEP = stepUpForTests();

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Beranda Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string, tz = "Asia/Jakarta") => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, $3) returning id`, [tenantId, c, tz])).rows[0].id as string;
  return { tenantId, b1: await br("HB1"), b2: await br("HB2"), b3: await br("HB3", "Asia/Jayapura") };
}
async function person(t: T, role: Role, name: string, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`home${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: name });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch, name };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
// Opens a page's loader as this person, the way a request would.
async function page<R>(p: P, load: () => Promise<R>): Promise<Extract<R, { kind: "ok" }>> {
  gate.pool = app;
  gate.rc = { kind: "ok", accountId: p.acc, sessionId: "s", selection: {}, active: await activeContext(app, p.acc, { tenantId: p.tenantId, role: p.role, branchId: p.branch ?? null }) };
  const d = (await load()) as { kind: string };
  expect(d.kind).toBe("ok");
  return d as never;
}
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const day = (plus = 0, timeZone = "Asia/Jakarta") => new Date(Date.now() + plus * 86_400_000).toLocaleDateString("en-CA", { timeZone });
const monday = (d: string) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
async function patient(t: T, name: string): Promise<string> {
  const x = crypto.randomUUID().replace(/-/g, "");
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $3, '1990-01-01', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`, [t.tenantId, t.b1, name, `v1.1.${x}.${x}.${x}`, (x + x).slice(0, 43)])).rows[0].id as string;
}
async function book(t: T, branch: string, plus: number, state: string, by: P, version: string, at?: Date) {
  const s = at ?? new Date(`${day(plus)}T10:00:00+07:00`);
  s.setUTCMinutes(s.getUTCMinutes() + ++n); // never the same start twice
  const { id } = (await h.admin.query(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
     values ($1, $2, $3, $4, $5, $6, $7, 'booked', 'phone', $5, 'fo_cashier') returning id`, [t.tenantId, branch, await patient(t, "Pasien Janji"), version, by.staffId, s, new Date(s.getTime() + 30 * 60_000)])).rows[0];
  if (state === "confirmed") await as(by.role === "doctor" ? FO : by, (db) => confirmAttendance(db, key(), id));
}

let A: T; let B: T;
let OWN: P; let FH: P; let MGR: P; let MGR2: P; let MGR3: P; let DOC: P; let NUR: P; let BC: P; let FO: P; let FOA: P; let FOB: P; let CS: P; let CS2: P; let BMGR: P; let BCS: P;
let facial: string; let facialV: string; let filler: string; let fillerV: string;

const agree = async (v: string, planId: string) => {
  const t = await as(DOC, (db) => consentText(db, v, planId));
  await as(DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
};
async function visit(pay: false | "edc" | "cash") {
  const pid = await patient(A, "Pasien Kunjungan");
  const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [A.tenantId, A.b1, pid, FO.staffId])).rows[0].id as string;
  const { examId } = await as(DOC, (db) => openExam(db, key(), v));
  const { planId } = await as(DOC, (db) => createPlan(db, key(), examId, "Program", "Kondisi rahasia pasien"));
  const { itemId } = await as(DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: facialV, qty: 1 }));
  await as(DOC, (db) => signRecord(db, key(), examId, STEP));
  await agree(v, planId);
  await as(BC, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: itemId }] }));
  const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
  await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: facial, quantity: 1 }]));
  if (pay) await as(FO, (db) => receivePayment(db, key(), invoiceId, [(pay === "cash" ? { method: "cash", amount: 500_000, cashTendered: 500_000 }
    : { method: "edc", amount: 500_000, details: { card_type: "debit", bank: "BCA", trace: "123456", approval_code: "A1B2C3" } }) as never]));
  return { pid, v, planId };
}
async function addition(s: Awaited<ReturnType<typeof visit>>) {
  const { requestId } = await as(NUR, (db) => createRequest(db, key(), s.v, { kind: "addition", planId: s.planId, catalogVersionId: fillerV, stage: 1, qty: 1, reason: "Alasan klinis rahasia" }));
  const d = await as(DOC, (db) => decideRequest(db, key(), requestId, true, null));
  await agree(s.v, s.planId);
  return { requestId, itemId: (d as { item_id: string }).item_id };
}

beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner", "Pemilik"); FH = await person(A, "facility_head", "Penanggung Jawab"); MGR = await person(A, "manager", "Manajer Satu"); MGR2 = await person(A, "manager", "Manajer Dua", A.b2); MGR3 = await person(A, "manager", "Manajer Tiga", A.b3);
  DOC = await person(A, "doctor", "Dokter Ayu"); NUR = await person(A, "nurse", "Perawat Bima"); BC = await person(A, "bc", "BC Citra");
  FO = await person(A, "fo_cashier", "FO Dewi"); FOA = await person(A, "fo_cashier", "FO Eka"); FOB = await person(A, "fo_cashier", "FO Cabang Dua", A.b2);
  CS = await person(A, "central_cs", "CS Fitri"); CS2 = await person(A, "central_cs", "CS Gita");
  BMGR = await person(B, "manager", "Manajer Klinik B"); BCS = await person(B, "central_cs", "CS Klinik B");
  for (const [kind, b] of [["str", null], ["sip", A.b1]] as const) {
    const id = (await h.admin.query(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`, [A.tenantId, DOC.staffId, kind, `NO-${++n}`, b, b ? "2099-12-31" : null, OWN.staffId])).rows[0].id as string;
    await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, FH.staffId]);
  }
  const svc = async (c: string, name: string, price: number) => {
    const v = await as(OWN, (db) => publish(db, { kind: "service", code: c }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: price, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: `Templat ${name}.`, delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "performs" }],
    } as never, "Layanan baru"));
    if (v.approvalId) await as(FH, (db) => decideApproval(db, v.approvalId!, true));
    return v;
  };
  ({ itemId: facial, versionId: facialV } = await svc("HM-FAC", "Facial Dasar", 500_000));
  ({ itemId: filler, versionId: fillerV } = await svc("HM-FIL", "Filler Tambahan", 400_000));
}, 300_000);
afterAll(async () => { setKekRingForTests(undefined); await owner?.end(); await app?.end(); await h?.close(); });

const empty = (branch: string, today = day(), tz = "Asia/Jakarta") => ({ today, tz, staff: { present: [], absent: [], href: `/jadwal-staf?cabang=${branch}` },
  cash: { open: [], waiting: { n: 0, href: "/kasir/tutup?status=pending_approval" }, recount: { n: 0, href: "/kasir/tutup?status=recount" }, last: null, href: "/kasir/tutup" },
  overdueComplaints: { n: 0, href: "/keluhan?tab=layanan&lewat=1" }, openBills: { n: 0, href: "/kasir/terbuka" }, unbilledAdditions: { n: 0, href: "/kasir" }, openReceivables: { n: 0, href: "/piutang" },
  unconfirmed: { n: 0, href: `/jadwal/daftar?cabang=${branch}&hari=7&status=dibuat` } });
describe("the manager's home: each number equals the page it opens", () => {
  it("an empty branch: real zeros and empty lists, never missing parts", async () => {
    expect(await as(MGR2, (db) => readBranchToday(db, A.b2))).toEqual(empty(A.b2));
  });
  it("staff today = today's column of Jadwal Staf, without the people on leave; no leave kind or reason", async () => {
    const all = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "07:00", closes: "22:00" }));
    for (const b of [A.b1, A.b2]) await as(OWN, (db) => setHours(db, b, all));
    const today = day();
    const work = (p: P, starts: string, ends: string) => ({ staffId: p.staffId, date: today, starts, ends, kind: "work" as const });
    await as(MGR, (db) => setWeek(db, A.b1, monday(today), [DOC, NUR, BC, FO].map((p) => p.staffId), [
      work(DOC, "13:00", "17:00"), work(DOC, "09:00", "12:00"), work(NUR, "08:00", "16:00"), { ...work(NUR, "12:00", "13:00"), kind: "break" }, work(BC, "08:00", "16:00")]));
    await as(OWN, (db) => setWeek(db, A.b2, monday(today), [FOB.staffId], [work(FOB, "08:00", "16:00")]));
    await as(MGR, (db) => addLeave(db, { branchId: A.b1, staffId: BC.staffId, kind: "sick", from: today, to: today, reason: "Alasan sakit rahasia" }));
    const off = await as(MGR, (db) => addLeave(db, { branchId: A.b1, staffId: NUR.staffId, kind: "sick", from: today, to: today, reason: "Salah catat" }));
    await as(MGR, (db) => cancelLeave(db, off, "Salah orang")); // cancelled: present again
    await as(MGR, (db) => addLeave(db, { branchId: A.b1, staffId: FO.staffId, kind: "leave", from: today, to: today, reason: "Cuti tahunan" })); // not rostered today: neither present nor absent
    const d = await as(MGR, (db) => readBranchToday(db, A.b1));
    expect(d.staff.present.map((s) => [s.name, s.roles, s.hours])).toEqual([
      ["Perawat Bima", ["nurse"], [{ starts: "08:00", ends: "16:00" }]], ["Dokter Ayu", ["doctor"], [{ starts: "09:00", ends: "12:00" }, { starts: "13:00", ends: "17:00" }]]]);
    expect(d.staff.absent.map((s) => s.name)).toEqual(["BC Citra"]);
    expect(JSON.stringify(d)).not.toMatch(/sakit|sick/i);
    const list = await page(MGR, () => loadJadwal({ cabang: A.b1 }));
    const rostered = new Set(list.shifts.filter((s) => s.date === list.today && s.kind === "work").map((s) => s.staffId));
    expect([...d.staff.present, ...d.staff.absent].map((s) => s.staffId).sort()).toEqual([...rostered].sort());
    expect(d.staff.absent.map((s) => s.staffId)).toEqual(list.leave.filter((l) => !l.cancelledAt && l.from <= today && l.to >= today && rostered.has(l.staffId)).map((l) => l.staffId));
  });
  it("cash = Tutup Kasir: open shifts with their start, shifts waiting, the last settled variance; never the expected cash of an open shift", async () => {
    const first = await as(FOA, (db) => openShift(db, key(), { openingFloat: 300_000 }));
    const { countId } = await as(FOA, (db) => submitShiftCount(db, key(), first.shiftId, { countedCash: 290_000, reason: "Kurang kembalian" }));
    expect(countId).toBeTruthy();
    const cash = async () => (await as(MGR, (db) => readBranchToday(db, A.b1))).cash;
    const waits = async (l: { n: number; href: string }) => {
      const list = await page(MGR, () => loadShifts({ state: new URL(l.href, "http://x").searchParams.get("status")! }));
      expect(list.l.rows, l.href).toHaveLength(l.n);
    };
    const decide = async (ok: boolean) => {
      const approval = (await as(MGR, (db) => getShift(db, first.shiftId))).counts.at(-1)!.approval!;
      await as(MGR, (db) => decideApproval(db, approval.id, ok, ok ? undefined : "Hitung ulang uang kecil"));
    };
    let c = await cash();
    expect(c).toMatchObject({ open: [], waiting: { n: 1 }, recount: { n: 0 }, last: null });
    await waits(c.waiting); await waits(c.recount);
    await decide(false);
    c = await cash();
    expect(c).toMatchObject({ waiting: { n: 0 }, recount: { n: 1 }, last: null });
    await waits(c.waiting); await waits(c.recount);
    await as(FOA, (db) => submitShiftCount(db, key(), first.shiftId, { countedCash: 290_000, reason: "Tetap kurang" }));
    await decide(true);
    const second = await as(FO, (db) => openShift(db, key(), { openingFloat: 250_000 }));
    const d = await cash();
    expect(d.open).toEqual([{ id: second.shiftId, cashier: "FO Dewi", openedAt: expect.any(String), openingFloat: 250_000 }]);
    expect([d.waiting.n, d.recount.n]).toEqual([0, 0]);
    expect(d.last).toMatchObject({ id: first.shiftId, cashier: "FO Eka", variance: -10_000 });
    expect(JSON.stringify(d)).not.toMatch(/expected|counted/);
    const list = await page(MGR, () => loadShifts({}));
    expect(d.open.map((s) => s.id)).toEqual(list.l.rows.filter((r) => r.state === "open").map((r) => r.id));
    expect((await page(MGR, () => loadShift(first.shiftId))).d.counts.at(-1)!.variance).toBe(d.last!.variance);
  });
  it("overdue complaints = the service rows of Keluhan marked Lewat target; clinical ones are not the manager's", async () => {
    const pid = await patient(A, "Pasien Keluhan");
    const flag = (kind: "layanan" | "klinis") => as(FO, (db) => flagComplaint(db, key(), { patientId: pid, kind, source: "staff_flag", summary: "Isi keluhan rahasia", ...(kind === "layanan" ? { category: "waktu_tunggu" } : { triage: "hijau" }) } as never));
    const late = [(await flag("layanan")).taskId, (await flag("layanan")).taskId, (await flag("klinis")).taskId, (await flag("layanan")).taskId];
    await flag("layanan");
    await h.admin.query(`update complaint_tasks set due_at = created_at + interval '1 millisecond' where id = any($1)`, [late]);
    expect((await as(MGR, (db) => readBranchToday(db, A.b1))).overdueComplaints!.n).toBe(3);
    await as(MGR, (db) => takeComplaint(db, key(), late[3]));
    await as(MGR, (db) => resolveComplaint(db, key(), late[3], "penjelasan", "Penjelasan antrean diberikan"));
    const d = await as(MGR, (db) => readBranchToday(db, A.b1));
    expect(d.overdueComplaints!.n).toBe(2); // resolved late is no longer overdue
    const list = await page(MGR, () => loadList(null));
    expect(list.list.tasks.filter((t) => t.kind === "layanan" && t.overdue)).toHaveLength(d.overdueComplaints!.n);
    expect(JSON.stringify(d)).not.toContain("rahasia");
  });
  it("open bills, unbilled additions and open receivables = Tagihan Terbuka, Tindakan tambahan and Piutang", async () => {
    await visit(false); // one bill not paid
    await addition(await visit("edc")); // one visit with an approved addition not billed
    const s = await visit("cash"); // one delivered addition, unpaid, turned into a receivable
    const { itemId } = await addition(s);
    await as(FO, (db) => releaseAddition(db, key(), itemId, FO.staffId));
    const { executionId } = await as(DOC, (db) => startTreatment(db, key(), s.v, { planItemId: itemId, performerId: DOC.staffId, identityConfirmed: true }));
    await as(DOC, (db) => finishTreatment(db, key(), executionId, { outcome: "completed" }));
    const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: s.pid, visitId: s.v }));
    await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: filler, quantity: 1, planItemId: itemId }]));
    expect((await as(MGR, (db) => readBranchToday(db, A.b1))).openBills.n).toBe(2);
    await as(FO, (db) => convertToReceivable(db, key(), s.v));
    const d = await as(MGR, (db) => readBranchToday(db, A.b1));
    expect([d.openBills.n, d.unbilledAdditions.n, d.openReceivables.n]).toEqual([1, 1, 1]);
    expect(d.cash.open.map((x) => x.openingFloat)).toEqual([250_000]); // the drawer took Rp500.000 since: the home does not say so (blind count)
    const kasir = await page(MGR, () => loadQueue());
    expect([kasir.q.open.length, kasir.additions.length]).toEqual([d.openBills.n, d.unbilledAdditions.n]);
    const owed = await page(MGR, () => loadPiutang());
    expect(owed.d.receivables.filter((r) => r.state === "open")).toHaveLength(d.openReceivables.n);
    // Rekonsiliasi names these documents by their number (recon_documents, AU-money-27); another clinic gets nothing, a manager is refused
    const bill = (await h.admin.query(`select number from invoices where visit_id = $1 and state = 'issued' order by issued_at`, [s.v])).rows.map((r) => r.number as string);
    const refs = [{ kind: "treatment_execution", id: executionId }, { kind: "receivable", id: owed.d.receivables[0].id }];
    const named = (p: P, r: unknown = refs) => as(p, async (db) => (await db.query(`select recon_documents($1::jsonb) r`, [JSON.stringify(r)])).rows[0].r as { kind: string; document: { kind: string; number: string | null } }[]);
    const seen = await named(OWN);
    expect(seen.map((x) => x.kind)).toContain("receivable");
    for (const x of seen) if (x.document.number) expect(bill).toContain(x.document.number);
    expect(await named(await person(B, "owner", "Pemilik Klinik B"))).toEqual([]);
    await expect(named(MGR)).rejects.toThrow(/ERR_FORBIDDEN/);
    await expect(named(OWN, { kind: "refund" })).rejects.toThrow(/ERR_INVALID_INPUT/);
  });
  it("unconfirmed reservations = Daftar Reservasi › Terjadwal for the next 7 days", async () => {
    // today at 10:00 (past or not) and the 7th day count; the 8th day does not
    for (const [plus, state] of [[0, "booked"], [1, "booked"], [6, "booked"], [2, "confirmed"], [7, "booked"], [9, "booked"]] as const) await book(A, A.b1, plus, state, DOC, facialV);
    await book(A, A.b2, 1, "booked", FOB, facialV);
    const d = await as(MGR, (db) => readBranchToday(db, A.b1));
    expect(d.unconfirmed.n).toBe(3);
    const q = Object.fromEntries(new URL(d.unconfirmed.href, "http://x").searchParams);
    const list = await page(MGR, () => loadAppointments(q));
    expect(filterReservations(list.cal.appointments, q.status as never)).toHaveLength(d.unconfirmed.n);
  });
  it("leave requests, late leads and low scores: each number equals the list it opens, a done one is gone, the other branch and clinic are not counted (AU-money-6, 7)", async () => {
    const at = (p: P, b: string) => as(p, (db) => openRequestsAt(db, b));
    expect(await at(MGR, A.b1)).toMatchObject({ leave: { n: 0 }, lateLeads: { n: 0 }, chats: { n: 0 }, lowScores: { n: 0 } });
    const ask = await as(NUR, (db) => sendLeaveRequest(db, { branchId: A.b1, kind: "leave", from: day(20), to: day(21), note: "Acara keluarga" }));
    await as(FOB, (db) => sendLeaveRequest(db, { branchId: A.b2, kind: "leave", from: day(20), to: day(21) }));
    const lead = async (p: P, b: string, name: string, late = true) => {
      const { leadId } = await as(p, (db) => createLead(db, key(), { source: "phone", contactName: name, branchId: b }));
      if (late) { await h.admin.query(`alter table leads disable trigger user`); await h.admin.query(`update leads set created_at = now() - interval '3 hours' where id = $1`, [leadId]); await h.admin.query(`alter table leads enable trigger user`); }
      return leadId;
    };
    const one = await lead(CS, A.b1, "Lewat Satu"); await lead(CS, A.b1, "Lewat Dua"); await lead(CS, A.b1, "Baru Saja", false); await lead(CS, A.b2, "Lewat Cabang Dua"); await lead(BCS, B.b1, "Lewat Klinik Lain");
    const low = async (branch: string, by: P, score: 2 | 5) => {
      const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [A.tenantId, branch, await patient(A, "Pasien Skor"), by.staffId])).rows[0].id as string;
      await h.admin.query(`alter table visits disable trigger visits_guard`);
      await h.admin.query(`update visits set closed_at = now(), closed_by = $2 where id = $1`, [v, by.staffId]);
      await h.admin.query(`alter table visits enable trigger visits_guard`);
      await as(CS, (db) => recordSurvey(db, key(), { visitId: v, score }));
    };
    await low(A.b1, FO, 2); await low(A.b1, FO, 5); await low(A.b2, FOB, 2);
    const d = await at(MGR, A.b1);
    expect([d.leave!.n, d.lateLeads!.n, d.lowScores!.n]).toEqual([1, 2, 1]);
    // the lists behind the links, opened as the same person
    const q = (href: string) => Object.fromEntries(new URL(href, "http://x").searchParams);
    expect([q(d.lateLeads!.href).tahap, q(d.lowScores!.href).segmen, q(d.lowScores!.href).alasan]).toEqual(["late", "tindak-lanjut", "survey_low"]);
    expect((await page(MGR, () => loadLeads("late", "all", 1))).d.leads.map((l) => l.contact_name).sort()).toEqual(["Lewat Dua", "Lewat Satu"]);
    const scores = (await page(MGR, () => loadFollowups("open", "all", "survey_low"))).d.followups;
    expect(scores).toHaveLength(1);
    // CS: the whole clinic, then one branch; the owner reads the same two numbers
    const cs = (branchId: string | null) => as(CS, (db) => readCsSummary(db, { from: `${day().slice(0, 8)}01`, to: day(), today: day(), label: "Bulan ini", branchId }));
    const [all, two] = [await cs(null), await cs(A.b2)];
    expect([all.lowSurveys.count, two.lowSurveys.count]).toEqual([{ state: "value", n: 2 }, { state: "value", n: 1 }]);
    expect((await page(CS, () => loadFollowups("open", "all", "survey_low"))).d.followups).toHaveLength(2);
    expect(two.lowSurveys.href).toBe(`/lead?segmen=tindak-lanjut&alasan=survey_low&cabang=${A.b2}`);
    const own = Object.fromEntries((await as(OWN, (db) => loadAttention(db, "owner", [A.b1, A.b2], null))).map((a) => [a.key, a]));
    expect([own.lead_sla, own.survei_rendah]).toMatchObject([{ count: 3, href: "/lead?tahap=late" }, { count: 2 }]);
    // done: the lines are gone
    await as(MGR, (db) => decideLeaveRequest(db, ask, false, "Sudah penuh"));
    await as(CS, (db) => setLeadStage(db, key(), one, { to: "contacted" }));
    await as(MGR, (db) => updateFollowup(db, key(), scores[0].id, { action: "done", outcome: "dihubungi" } as never));
    const after = await at(MGR, A.b1);
    expect([after.leave!.n, after.lateLeads!.n, after.lowScores!.n]).toEqual([0, 1, 0]);
    expect((await at(MGR2, A.b2)).lateLeads!.n).toBe(1);
    expect(await at(BMGR, B.b1)).toMatchObject({ leave: { n: 0 }, lateLeads: { n: 1 }, lowScores: { n: 0 } });
    expect(await at(FO, A.b1)).not.toHaveProperty("lowScores"); // a role the readers refuse: the part is left out, not zero
  });
  it("a branch in Papua counts by its own day, not by WIB or UTC", async () => {
    const at = (plus: number, time: string) => new Date(`${day(plus, "Asia/Jayapura")}T${time}:00+09:00`);
    for (const t of [at(-1, "23:00"), at(0, "00:30"), at(6, "23:00"), at(7, "00:30")]) await book(A, A.b3, 0, "booked", NUR, facialV, t);
    const d = await as(MGR3, (db) => readBranchToday(db, A.b3));
    expect(d).toEqual({ ...empty(A.b3, day(0, "Asia/Jayapura"), "Asia/Jayapura"), unconfirmed: { n: 2, href: `/jadwal/daftar?cabang=${A.b3}&hari=7&status=dibuat` } });
    const list = await page(MGR3, () => loadAppointments({ cabang: A.b3, hari: "7" }));
    expect(filterReservations(list.cal.appointments, "dibuat")).toHaveLength(2);
    expect((await page(MGR3, () => loadJadwal({ cabang: A.b3 }))).week).toBe(monday(d.today)); // the roster link opens this week
  });
  it("only the manager of the branch reads it; the other branch and the other clinic keep their own numbers", async () => {
    const wide = [await person(A, "finance", "Finance Satu"), await person(A, "admin_pusat", "Admin Pusat")];
    for (const p of [OWN, FH, DOC, NUR, BC, FO, CS, ...wide]) expect(await code(as(p, (db) => readBranchToday(db, A.b1))), p.role).toBe("ERR_FORBIDDEN");
    const two = await as(MGR2, (db) => readBranchToday(db, A.b2));
    expect(two).toEqual({ ...empty(A.b2), staff: { ...empty(A.b2).staff, present: [{ staffId: FOB.staffId, name: "FO Cabang Dua", roles: ["fo_cashier"], hours: [{ starts: "08:00", ends: "16:00" }] }] },
      unconfirmed: { ...empty(A.b2).unconfirmed, n: 1 } });
    expect(await as(BMGR, (db) => readBranchToday(db, B.b1))).toEqual(empty(B.b1));
  });
  it("answers while a cashier holds the clinic's staff_access lock, so an open home never holds up a payment (DEC-220)", async () => {
    const c = await owner.connect();
    try {
      await c.query("begin");
      await c.query(`select pg_advisory_xact_lock(hashtextextended('staff_access:' || $1, 0))`, [A.tenantId]);
      const fast = <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => as(p, async (db) => { await db.query("set local lock_timeout = '1s'"); return fn(db); });
      expect((await fast(MGR, (db) => readBranchToday(db, A.b1))).openBills.n).toBe(1);
      expect(Object.keys(await fast(CS, (db) => readCsOpenWork(db)))).toEqual(["unconfirmed", "reportedOverdue"]);
    } finally { await c.query("rollback"); c.release(); }
  });
  it("another branch or another clinic is not found", async () => {
    expect(await code(as(BMGR, (db) => readBranchToday(db, A.b1)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(MGR, (db) => readBranchToday(db, A.b2)))).toBe("ERR_NOT_FOUND");
  });
});

describe("the CS home", () => {
  it("unconfirmed reservations per branch equal each branch's list, and the total is their sum", async () => {
    const d = await as(CS, (db) => readCsOpenWork(db));
    expect(d.unconfirmed).toMatchObject({ n: 6, branches: [{ id: A.b1, name: "HB1", n: 3 }, { id: A.b2, name: "HB2", n: 1 }, { id: A.b3, name: "HB3", n: 2 }] });
    for (const b of d.unconfirmed!.branches) {
      const q = Object.fromEntries(new URL(b.href, "http://x").searchParams);
      const list = await page(CS, () => loadAppointments(q));
      expect(filterReservations(list.cal.appointments, q.status as never), b.name).toHaveLength(b.n);
    }
  });
  it("complaints: only what this person reported, equal to Laporan Saya; a colleague and another clinic see none of it", async () => {
    const pid = await patient(A, "Pasien CS");
    const report = () => as(CS, (db) => flagComplaint(db, key(), { patientId: pid, kind: "layanan", source: "staff_flag", summary: "Laporan CS", category: "waktu_tunggu", branchId: A.b2 } as never));
    const late = [(await report()).taskId, (await report()).taskId]; await report();
    await h.admin.query(`update complaint_tasks set due_at = created_at + interval '1 millisecond' where id = any($1)`, [late]);
    await as(MGR2, (db) => takeComplaint(db, key(), late[1]));
    await as(MGR2, (db) => resolveComplaint(db, key(), late[1], "penjelasan", "Penjelasan antrean diberikan"));
    const d = await as(CS, (db) => readCsOpenWork(db));
    expect(d.reportedOverdue).toEqual({ n: 1, href: "/keluhan?lewat=1" });
    const list = await page(CS, () => loadList(null));
    expect(list.list.tasks.filter((t) => t.overdue)).toHaveLength(d.reportedOverdue!.n);
    expect((await as(CS2, (db) => readCsOpenWork(db))).reportedOverdue).toEqual({ n: 0, href: "/keluhan?lewat=1" });
    expect(await as(BCS, (db) => readCsOpenWork(db))).toMatchObject({ unconfirmed: { n: 0 }, reportedOverdue: { n: 0 } });
  });
  it("a role the readers refuse gets the part left out, never a zero", async () => {
    const fin = await person(A, "finance", "Finance");
    expect(await as(fin, (db) => readCsOpenWork(db))).toEqual({});
    for (const p of [FO, NUR, MGR]) expect(await as(p, (db) => readCsOpenWork(db)).catch((e) => e.code), p.role).not.toHaveProperty("reportedOverdue");
  });
});
