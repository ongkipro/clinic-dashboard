// RULES-BUILD P24 on the real database (migration 0214): who sees what, and how much of it.
// ACCESS-05 sessions left for nurse and therapist (an open visit of their branch only, no rupiah, one status); ACCESS-08 the vendor log for the
// auditor, read only; ACCESS-29 60 photos a minute and 5 exports in 5 minutes; ACCESS-01 the records officer role apart from the desk roles, and
// the monthly look of the facility head at who opened a record. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { accessSample, recordAccessCheck } from "../../src/modules/audit/access-check";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import { exportAllowance } from "../../src/modules/export/allowance";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { assignRole as assignRoleAs, decideRoleRequest } from "../../src/modules/org/roles/roles";
import { acceptInvite, acceptWithNewAccount, invite, lookupInvite } from "../../src/modules/org/staff/staff";
import { reserveSession, setPackageContents } from "../../src/modules/packages/packages";
import { sessionsLeft } from "../../src/modules/packages/sessions-left";
import { vendorDualIdentities } from "../../src/modules/vendor/staff/staff";
import { decideScope, sessionLog, sessionsForOwner } from "../../src/modules/vendor/support/scope";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "marketing", "central_cs", "purchasing", "auditor"];
const key = () => crypto.randomUUID();
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? ""}:${e.message}`));

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Akses Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("AK1"), b2: await br("AK2") };
}
async function person(t: T, role: Role, branch = t.b1, name = `Staf Akses ${n + 1}`): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`ak${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: name });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const wide = TENANT_WIDE.includes(role);
  if (!wide) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: wide ? undefined : branch };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
async function patient(t: T, name = "Pasien Akses", branch = t.b1): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, "");
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $5, '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`,
    [t.tenantId, branch, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), name])).rows[0].id as string;
}
const visit = async (t: T, pid: string, branch = t.b1, at: string | null = null) => (await h.admin.query(
  `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', (select s.id from staff s where s.tenant_id = $1 limit 1), coalesce($4::timestamptz, now())) returning id`,
  [t.tenantId, branch, pid, at])).rows[0].id as string;
const close = (v: string) => h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v]);

let A: T; let B: T;
let OWN: P; let AP: P; let AUD: P; let FIN: P; let FH: P; let FHB2: P; let DOC: P; let NUR: P; let THE: P; let NURB2: P; let FO: P; let BNUR: P; let BFH: P; let BAUD: P;
let pkgItem: string;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 8 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); AP = await person(A, "admin_pusat"); AUD = await person(A, "auditor"); FIN = await person(A, "finance");
  FH = await person(A, "facility_head"); FHB2 = await person(A, "facility_head", A.b2); DOC = await person(A, "doctor", A.b1, "dr. Larasati Sintetis, M.Biomed");
  NUR = await person(A, "nurse"); THE = await person(A, "therapist"); NURB2 = await person(A, "nurse", A.b2); FO = await person(A, "fo_cashier");
  await person(B, "owner"); BNUR = await person(B, "nurse"); BFH = await person(B, "facility_head"); BAUD = await person(B, "auditor");
  const svc = await as(OWN, (db) => publish(db, { kind: "service", code: "AKF" }, {
    name: "Facial", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 200_000, category: "facial", treatment_min: 30, indications: "-", consent_template: "Templat.", delegation: "-", aftercare_text: "-",
    eligibility: [{ role: "doctor", mode: "performs" }] } as never, "Baru"));
  if (svc.approvalId) await as(FH, (db) => decideApproval(db, svc.approvalId!, true));
  const pk = await as(OWN, (db) => publish(db, { kind: "package", code: "AKP" }, { name: "Paket Facial 5x", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 1_000_000, installments_allowed: true, validity_days: 90 } as never, "Baru"));
  await as(OWN, (db) => setPackageContents(db, key(), pk.versionId, [{ serviceItemId: svc.itemId, count: 5 }]));
  pkgItem = pk.itemId;
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

async function sell(pid: string, paid: number): Promise<{ pk: string; pay: (amount: number) => Promise<unknown> }> {
  const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: pkgItem, quantity: 1 }]));
  const pay = (amount: number) => as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount, cashTendered: amount }]));
  await pay(paid);
  return { pk: (await h.admin.query(`select id from packages where invoice_id = $1`, [invoiceId])).rows[0].id as string, pay };
}

describe("ACCESS-05: sessions left for nurse and therapist", () => {
  it("both read name, sessions, reserved, expiry and one status, and no rupiah; a part-paid package says tanya kasir", async () => {
    const pid = await patient(A, "Pasien Cicil"); const v = await visit(A, pid);
    const { pk, pay } = await sell(pid, 400_000); // two of five sessions are paid
    for (const who of [NUR, THE, DOC]) {
      const [p] = (await as(who, (db) => sessionsLeft(db, [pid]))).get(pid)!;
      expect(p).toMatchObject({ name: "Paket Facial 5x", left: 5, reserved: 0, status: "ready" });
      expect(Object.keys(p).sort()).toEqual(["expired", "id", "left", "name", "reserved", "shared", "status", "valid_until"]);
    }
    const st = async () => (await as(THE, (db) => sessionsLeft(db, [pid]))).get(pid)![0];
    await as(FO, (db) => reserveSession(db, key(), pk, v));
    expect(await st()).toMatchObject({ left: 4, reserved: 1, status: "ready" });
    await as(FO, (db) => reserveSession(db, key(), pk, v));
    expect(await st()).toMatchObject({ left: 3, reserved: 2, status: "ask_cashier" });
    // the status and the cashier's own refusal say the same
    expect(await code(as(FO, (db) => reserveSession(db, key(), pk, v)))).toBe("ERR_SESSION_NOT_UNLOCKED");
    await pay(600_000);
    expect(await st()).toMatchObject({ left: 3, status: "ready" });
  });
  it("only while the visit is open and at their own branch; another clinic sees nothing; the doctor keeps the list of before", async () => {
    const pid = await patient(A, "Pasien Selesai"); const v = await visit(A, pid); await sell(pid, 1_000_000);
    expect((await as(NURB2, (db) => sessionsLeft(db, [pid]))).size).toBe(0);
    expect((await as(BNUR, (db) => sessionsLeft(db, [pid]))).size).toBe(0);
    expect((await as(NUR, (db) => sessionsLeft(db, [pid]))).size).toBe(1);
    await close(v);
    expect((await as(NUR, (db) => sessionsLeft(db, [pid]))).size).toBe(0);
    expect((await as(THE, (db) => sessionsLeft(db, [pid]))).size).toBe(0);
    expect((await as(DOC, (db) => sessionsLeft(db, [pid]))).size).toBe(1);
  });
});

describe("ACCESS-08: the auditor reads the vendor log", () => {
  it("sessions, their log and dual identities; the row read is not named to the auditor; nothing can be decided; other roles and clinics are refused", async () => {
    const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('Petugas', 'petugas.ak@vendor-sintetis.test', true) returning id`)).rows[0].id as string;
    const op = (await h.admin.query(`insert into vendor_staff (account_id, display_name, state) values ($1, 'Petugas AK', 'active') returning id`, [acc])).rows[0].id as string;
    const s = (await h.admin.query(`insert into support_sessions (tenant_id, opened_by, purpose, scope, minutes, state, requested_at)
      values ($1, $2, 'Periksa jadwal', array['public.staff'], 30, 'pending_approval', now()) returning id`, [A.tenantId, op])).rows[0].id as string;
    const row = crypto.randomUUID();
    await h.admin.query(`insert into support_session_reads (session_id, table_name, row_id, first_read_at) values ($1, 'public.staff', $2, now())`, [s, row]);
    const reads = async (p: P) => (await as(p, (db) => sessionLog(db, s))).events.filter((e) => e.kind === "read");
    for (const p of [OWN, AP]) expect(await reads(p)).toMatchObject([{ object_kind: "public.staff", id: row }]);
    expect((await as(AUD, (db) => sessionsForOwner(db))).map((x) => x.id)).toEqual([s]);
    const [seen] = await reads(AUD);
    expect(seen).toMatchObject({ object_kind: "public.staff" });
    expect(JSON.stringify(seen)).not.toContain(row);
    expect(await as(AUD, vendorDualIdentities)).toEqual([]);
    expect(await code(as(AUD, (db) => decideScope(db, s, true)))).not.toBe("ok");
    expect((await h.admin.query(`select state from support_sessions where id = $1`, [s])).rows[0].state).toBe("pending_approval");
    for (const p of [FH, FIN, FO, NUR]) expect([p.role, await code(as(p, (db) => sessionsForOwner(db)))]).toEqual([p.role, expect.stringMatching(/42501|ERR_FORBIDDEN/)]);
    expect(await as(BAUD, (db) => sessionsForOwner(db))).toEqual([]);
    expect(await code(as(BAUD, (db) => sessionLog(db, s)))).toMatch(/P0002|ERR_NOT_FOUND/);
  });
});

describe("ACCESS-29: 5 exports in 5 minutes", () => {
  const logged = (db: pg.PoolClient, kind = "report") => db.query(`select audit_append('export', $1, null, 'success', 'report_export_penjualan')`, [kind]);
  const download = (p: P) => as(p, async (db) => { await exportAllowance(db); await logged(db); });
  it("the sixth is refused, also when six are pressed at once; the colleague and the other clinic are not held up; single documents do not count", async () => {
    await as(FIN, async (db) => { for (let i = 0; i < 7; i++) await logged(db, "record_copy_request"); });
    const all = await Promise.all(Array.from({ length: 6 }, () => code(download(FIN))));
    expect(all.filter((x) => x === "ok")).toHaveLength(5);
    expect(all.filter((x) => x === "ERR_RATE_LIMITED")).toHaveLength(1);
    expect(await code(download(FIN))).toBe("ERR_RATE_LIMITED");
    expect(await code(download(OWN))).toBe("ok");
    expect(await code(download(BAUD))).toBe("ok");
  });
});

describe("ACCESS-01: the records officer is not also BC, front office or CS", () => {
  const roles = async (s: string) => (await h.admin.query(`select role from staff_roles where staff_id = $1 order by role`, [s])).rows.map((r) => r.role);
  it("refused on the role, on the request, on its approval and on the invitation, both ways round; other pairs stay possible", async () => {
    const bc = await person(A, "bc"); const cs = await person(A, "central_cs"); const ro = await person(A, "records_officer"); const doc = await person(A, "doctor");
    for (const [p, r] of [[FO, "records_officer"], [bc, "records_officer"], [cs, "records_officer"], [ro, "bc"], [ro, "fo_cashier"], [ro, "central_cs"]] as [P, Role][]) {
      const before = await roles(p.staffId);
      expect([p.role, r, await code(as(OWN, (db) => assignRoleAs(db, p.staffId, r)))]).toEqual([p.role, r, expect.stringMatching(/P0422.*ERR_ROLE_CONFLICT/)]);
      expect(await roles(p.staffId)).toEqual(before);
    }
    expect(await code(as(AP, (db) => assignRoleAs(db, bc.staffId, "records_officer")))).toMatch(/ERR_ROLE_CONFLICT/);
    // asked while it was allowed, decided after the person became a BC
    const asked = await as(AP, (db) => assignRoleAs(db, doc.staffId, "records_officer"));
    expect(asked.state).toBe("pending");
    await as(OWN, (db) => assignRoleAs(db, doc.staffId, "bc"));
    const id = (await h.admin.query(`select id from role_requests where staff_id = $1`, [doc.staffId])).rows[0].id as string;
    expect(await code(as(OWN, (db) => decideRoleRequest(db, id, true)))).toMatch(/ERR_ROLE_CONFLICT/);
    expect(await code(as(OWN, (db) => decideRoleRequest(db, id, false)))).toBe("ok"); // it can still be turned down
    expect(await roles(doc.staffId)).toEqual(["bc", "doctor"]);
    const inv = (roleList: Role[]) => code(as(OWN, (db) => invite(db, { email: `u${++n}@klinik-sintetis.test`, name: "Undangan", roles: roleList, branchIds: [A.b1] })));
    expect(await inv(["records_officer", "fo_cashier"])).toBe("ERR_ROLE_CONFLICT");
    expect(await inv(["records_officer", "nurse"])).toBe("ok");
  });
  it("an invitation from before the rule with both roles is refused with its own reason, and leaves no account and no membership", async () => {
    const email = `lama${++n}@klinik-sintetis.test`;
    const { token, invitationId } = await as(OWN, (db) => invite(db, { email, name: "Undangan Lama", roles: ["records_officer", "nurse"], branchIds: [A.b1] }));
    await h.admin.query(`alter table staff_invitations disable trigger user`);
    await h.admin.query(`update staff_invitations set roles = '{records_officer,fo_cashier}' where id = $1`, [invitationId]);
    await h.admin.query(`alter table staff_invitations enable trigger user`);
    expect(await lookupInvite(app, token)).toMatchObject({ email });
    const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [email])).rows[0].id as string;
    expect(await code(acceptInvite(app, token, acc))).toBe("ERR_ROLE_CONFLICT");
    const gone: string[] = [];
    const maker = { createStaffAccount: async () => ({ id: acc }), discardNewAccount: async (id: string) => void gone.push(id) };
    expect(await code(acceptWithNewAccount(app, maker, token, "x"))).toBe("ERR_ROLE_CONFLICT");
    expect(gone).toEqual([acc]);
    expect((await h.admin.query(`select 1 from staff_roles r join staff s on s.id = r.staff_id where s.tenant_id = $1 and s.display_name = 'Undangan Lama'`, [A.tenantId])).rows).toEqual([]);
    expect((await h.admin.query(`select state from staff_invitations where id = $1`, [invitationId])).rows).toEqual([{ state: "pending" }]);
  });
  it("who held both before keeps them, and can still get another role", async () => {
    const p = await person(A, "bc");
    await h.admin.query(`alter table staff_roles disable trigger staff_roles_conflict`);
    await assignRole(h.admin, { tenantId: A.tenantId, staffId: p.staffId, role: "records_officer" });
    await h.admin.query(`alter table staff_roles enable trigger staff_roles_conflict`);
    expect(await code(as(OWN, (db) => assignRoleAs(db, p.staffId, "doctor")))).toBe("ok");
    expect(await roles(p.staffId)).toEqual(["bc", "doctor", "records_officer"]);
  });
});

describe("ACCESS-01: the monthly look at who opened a record", () => {
  const month = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 7); };
  const thisMonth = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }).slice(0, 7);
  // An opening as the log keeps it, in the past month: written by the real writer, then its time set back (the row is otherwise immutable).
  async function opened(p: P, v: string, day: number, reason = "exam_viewed") {
    await as(p, (db) => db.query(`select audit_append('clinical_read', 'examination', $1, 'success', $2)`, [v, reason]));
    await h.admin.query(`alter table audit_events disable trigger user`);
    await h.admin.query(`update audit_events set at = $2 where object_id = $1 and at > now() - interval '1 minute'`, [v, `${month()}-${String(day).padStart(2, "0")}T03:00:00Z`]);
    await h.admin.query(`alter table audit_events enable trigger user`);
  }
  let staffPatient: string;
  beforeAll(async () => {
    staffPatient = await patient(A, "Larasati  Sintetis");
    for (let i = 0; i < 25; i++) {
      const pid = await patient(A, `Pasien Contoh ${i}`);
      await opened(DOC, await visit(A, pid, A.b1, `${month()}-10T02:00:00Z`), i < 20 ? 10 : 12);
    }
    await opened(DOC, await visit(A, staffPatient, A.b1, `${month()}-03T02:00:00Z`), 5, "record_viewed");
    await opened(FH, await visit(A, await patient(A, "Pasien Dibuka PJ"), A.b1, `${month()}-03T02:00:00Z`), 5);
    const other = await person(A, "doctor", A.b2);
    await opened(other, await visit(A, await patient(A, "Pasien Cabang Dua", A.b2), A.b2, `${month()}-03T02:00:00Z`), 5);
  }, 120_000);

  it("every opening of a patient with a staff member's name, and twenty of the rest; always the same twenty; own openings and other branches stay out", async () => {
    const a = await as(FH, (db) => accessSample(db, month()));
    expect([a.openings, a.rows.length, a.checks]).toEqual([26, 21, []]);
    expect(a.rows.filter((r) => r.staff_record)).toMatchObject([{ patient_id: staffPatient, reason_code: "record_viewed", staff_name: "dr. Larasati Sintetis, M.Biomed", present: false }]);
    const rest = a.rows.filter((r) => !r.staff_record); // 20 of 25; the patient was here on the 10th
    expect(rest.map((r) => r.present)).toEqual(rest.map((r) => r.at.slice(8, 10) === "10"));
    expect(rest.some((r) => r.present)).toBe(true);
    expect(JSON.stringify(a)).not.toMatch(/Dibuka PJ|Cabang Dua/);
    expect(await as(FH, (db) => accessSample(db, month()))).toEqual(a);
    expect((await as(FHB2, (db) => accessSample(db, month()))).rows.map((r) => r.patient_name)).toEqual(["Pasien Cabang Dua"]);
    expect(await as(BFH, (db) => accessSample(db, month()))).toEqual({ openings: 0, rows: [], checks: [] });
  });
  it("'sudah diperiksa' is kept with its note and the rows shown; a double press is one check; it is never changed", async () => {
    const k = key();
    const [x, y] = await Promise.all([1, 2].map(() => as(FH, (db) => recordAccessCheck(db, k, { month: month(), note: " Semua sesuai jadwal. " }))));
    expect(x.id).toBe(y.id);
    const a = await as(FH, (db) => accessSample(db, month()));
    expect(a.checks).toMatchObject([{ note: "Semua sesuai jadwal.", rows: 21 }]);
    expect((await as(FHB2, (db) => accessSample(db, month()))).checks).toEqual([]);
    expect((await as(BFH, (db) => accessSample(db, month()))).checks).toEqual([]); // another clinic
    expect((await h.admin.query(`select seqs, openings from record_access_checks where id = $1`, [x.id])).rows[0]).toMatchObject({ openings: 26, seqs: a.rows.map((r) => String(r.seq)).sort((p, q) => Number(p) - Number(q)) });
    for (const sql of [`update record_access_checks set note = 'x'`, `delete from record_access_checks`, `truncate record_access_checks`]) await expect(h.admin.query(sql)).rejects.toMatchObject({ code: "42501" });
    expect(await code(as(FH, (db) => db.query(`select 1 from record_access_checks`)))).toMatch(/42501/);
  });
  it("the facility head only, a finished month only", async () => {
    for (const p of [OWN, AP, AUD, DOC, FO, NUR]) {
      expect([p.role, await code(as(p, (db) => accessSample(db, month())))]).toEqual([p.role, "ERR_FORBIDDEN"]);
      expect([p.role, await code(as(p, (db) => recordAccessCheck(db, key(), { month: month(), note: "" })))]).toEqual([p.role, "ERR_FORBIDDEN"]);
    }
    for (const m of [thisMonth(), "2020-01", "x", "2026-13"]) expect([m, await code(as(FH, (db) => accessSample(db, m)))]).toEqual([m, "ERR_INVALID_INPUT"]);
    expect(await code(as(FH, (db) => recordAccessCheck(db, key(), { month: month(), note: "a".repeat(501) })))).toBe("ERR_INVALID_INPUT");
  });
});
