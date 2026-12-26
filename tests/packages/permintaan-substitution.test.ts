// HYG-AUDIT-22 (button sweep P1, Tukar Sesi; 19 §2.7, BILL-11): the doctor's decision on Permintaan, through the real
// loader (loadList) and server action (decideSubstitutionAction) against a real database; only the request layer is
// replaced (requestContext, appPool). Synthetic data (MIG-2).
// - The doctor and facility head of the branch see Kasir's pending swap on Menunggu; another tenant's doctor sees none.
// - Setujui on a cheaper swap credits the difference to the patient's balance once; the same key replays; a fresh key
//   after the decision is refused with a visible message; an unknown outcome keeps the form's key (n unchanged).
// - The requesting role (FO) and another tenant's doctor are refused and change nothing; Tolak needs a reason.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import type { ActingContext } from "../../src/modules/org/identity";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));

const { APP_GROUP_ROLE, withTenantContext } = await import("../../src/db/rls/context");
const { openAppPool } = await import("../../src/db/rls/pool");
const { decideApproval } = await import("../../src/modules/approvals/approvals");
const { publish } = await import("../../src/modules/catalog/catalog");
const { issueKasirInvoice, openKasirInvoice, receivePayment } = await import("../../src/modules/cashier/kasir/kasir");
const { requestSubstitution, setPackageContents } = await import("../../src/modules/packages/packages");
const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const { renderedContext } = await import("../../src/modules/org/context/context");
const { createHarness, testPool } = await import("../rls/harness");
const permintaan = await import("../../src/app/(app)/permintaan/actions");
const data = await import("../../src/app/(app)/permintaan/data");

process.env.DEPLOY_ENV = "local";

type T = { tenantId: string; b1: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
let h: Awaited<ReturnType<typeof createHarness>>;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
let A: T; let B: T;
let OWN: P; let FH: P; let DOC: P; let FO: P; let BC: P; let BDOC: P;
let pkgItem: string; let cheaper: string;
const key = () => crypto.randomUUID();

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Tukar Sesi Sintetis', 'emkm')`, [tenantId]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'TS1', 'TS1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1 };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`tss${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Tukar ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const wide = role === "owner";
  if (!wide) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.b1 });
  return { acc, staffId, tenantId: t.tenantId, role, branch: wide ? undefined : t.b1 };
}
const ctxOf = async (p: P): Promise<ActingContext> => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await ctxOf(p), fn);
const actAs = async (p: P) => { io.rc = { kind: "ok", active: { context: await ctxOf(p) } }; };
async function form(p: P, fields: Record<string, string>) {
  await actAs(p);
  const c = renderedContext(await ctxOf(p));
  const f = new FormData();
  f.append("ctx_t", c.t); f.append("ctx_r", c.r); f.append("ctx_b", c.b);
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
}
const SERVICE = { tax_category: "exempt_medical", tax_basis: "Jasa medis", category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10, indications: "Indikasi",
  consent_template: "Templat.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }], material_formula: [] };
// A patient of A with a fully paid package of two 100.000 sessions, and Kasir's pending swap of its first session to the cheaper service.
async function pendingSwap(name: string) {
  const id = crypto.randomUUID().replace(/-/g, "");
  const pid = (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $5, '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`,
    [A.tenantId, A.b1, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), name])).rows[0].id as string;
  const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: pkgItem, quantity: 1 }]));
  await as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 200_000, cashTendered: 200_000 }]));
  const session = (await h.admin.query(`select s.id from package_sessions s join packages p on p.id = s.package_id where p.invoice_id = $1 order by s.seq limit 1`, [invoiceId])).rows[0].id as string;
  const { substitutionId } = await as(FO, (db) => requestSubstitution(db, key(), session, cheaper, "Kulit lebih sensitif"));
  return { pid, substitutionId };
}
const balance = async (pid: string) => Number((await h.admin.query(`select coalesce((select balance from balance_accounts where patient_id = $1), 0) b`, [pid])).rows[0].b);
const state = async (id: string) => (await h.admin.query(`select state from package_substitutions where id = $1`, [id])).rows[0].state as string;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.pool = app;
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head"); DOC = await person(A, "doctor"); FO = await person(A, "fo_cashier"); BC = await person(A, "bc");
  BDOC = await person(B, "doctor");
  const svc = await as(OWN, (db) => publish(db, { kind: "service", code: "TS-FAC" }, { ...SERVICE, name: "Facial Tukar", normal_price: 100_000 } as never, "Baru"));
  if (svc.approvalId) await as(FH, (db) => decideApproval(db, svc.approvalId!, true));
  const peel = await as(OWN, (db) => publish(db, { kind: "service", code: "TS-PEEL" }, { ...SERVICE, name: "Peeling Tukar", normal_price: 60_000 } as never, "Baru"));
  if (peel.approvalId) await as(FH, (db) => decideApproval(db, peel.approvalId!, true));
  cheaper = peel.itemId;
  const pk = await as(OWN, (db) => publish(db, { kind: "package", code: "TS-PKT" }, { name: "Paket Tukar", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 200_000 } as never, "Baru"));
  await as(OWN, (db) => setPackageContents(db, key(), pk.versionId, [{ serviceItemId: svc.itemId, count: 2 }]));
  pkgItem = pk.itemId;
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("Permintaan › Tukar Sesi Paket (doctor's decision)", () => {
  it("the doctor and facility head list Kasir's swap on Menunggu; a BC lists none; another tenant's doctor sees none", async () => {
    const s = await pendingSwap("Pasien Tukar Daftar");
    for (const p of [DOC, FH]) {
      await actAs(p);
      const d = await data.loadList("pending");
      expect(d.kind).toBe("ok");
      const row = d.kind === "ok" ? d.substitutions.find((x) => x.id === s.substitutionId) : undefined;
      expect(row, p.role).toMatchObject({ seq: 1, old_service: "Facial Tukar", new_service: "Peeling Tukar", old_value: 100_000, new_price: 60_000, difference: -40_000,
        reason: "Kulit lebih sensitif", requested_as: "fo_cashier", own: false });
    }
    await actAs(DOC);
    const decided = await data.loadList("decided");
    expect(decided.kind === "ok" && decided.substitutions).toEqual([]);
    await actAs(BC);
    const bc = await data.loadList("pending");
    expect(bc.kind === "ok" && bc.substitutions).toEqual([]);
    await actAs(BDOC);
    const other = await data.loadList("pending");
    expect(other.kind === "ok" && other.substitutions).toEqual([]);
  });

  it("Setujui credits a cheaper difference once; the same key replays; a fresh key is refused with a message; an unknown outcome keeps the key", async () => {
    const s = await pendingSwap("Pasien Tukar Setujui");
    const k = key();
    // Unknown outcome (the database cannot be reached): n is kept so the form keeps its key and a retry replays.
    io.pool = { connect: async () => { throw new Error("connection lost"); } };
    const lost = await permintaan.decideSubstitutionAction({ n: 5 }, await form(DOC, { key: k, substitution: s.substitutionId, decision: "approve" }));
    io.pool = app;
    expect(lost).toMatchObject({ n: 5, error: expect.any(String) });
    expect(await state(s.substitutionId)).toBe("pending");
    const r = await permintaan.decideSubstitutionAction({ n: 5 }, await form(DOC, { key: k, substitution: s.substitutionId, decision: "approve" }));
    expect(r).toMatchObject({ ok: "Tukar sesi disetujui.", n: 6 });
    expect(await state(s.substitutionId)).toBe("approved");
    expect(await balance(s.pid)).toBe(40_000);
    const again = await permintaan.decideSubstitutionAction({ n: 6 }, await form(DOC, { key: k, substitution: s.substitutionId, decision: "approve" }));
    expect(again).toMatchObject({ ok: "Tukar sesi disetujui.", n: 7 });
    expect(await balance(s.pid)).toBe(40_000);
    const fresh = await permintaan.decideSubstitutionAction({ n: 7 }, await form(FH, { key: key(), substitution: s.substitutionId, decision: "decline", reason: "Tidak sesuai" }));
    expect(fresh).toMatchObject({ error: "Permintaan ini sudah diputuskan atau sesinya berubah. Muat ulang halaman.", n: 8 });
    expect(await balance(s.pid)).toBe(40_000);
    await actAs(DOC);
    const d = await data.loadList("pending");
    expect(d.kind === "ok" && d.substitutions.some((x) => x.id === s.substitutionId)).toBe(false);
  });

  it("Tolak needs a reason; the requesting role and another tenant's doctor are refused and change nothing", async () => {
    const s = await pendingSwap("Pasien Tukar Tolak");
    expect(await permintaan.decideSubstitutionAction({}, await form(DOC, { key: key(), substitution: s.substitutionId, decision: "decline", reason: "x" })))
      .toMatchObject({ error: "Tulis alasan penolakan (3 sampai 500 huruf)." });
    expect(await permintaan.decideSubstitutionAction({}, await form(FO, { key: key(), substitution: s.substitutionId, decision: "approve" })))
      .toMatchObject({ error: expect.stringContaining("Peran Anda tidak dapat") });
    expect(await permintaan.decideSubstitutionAction({}, await form(BDOC, { key: key(), substitution: s.substitutionId, decision: "approve" })))
      .toMatchObject({ error: expect.stringContaining("tidak ditemukan") });
    expect(await state(s.substitutionId)).toBe("pending");
    expect(await balance(s.pid)).toBe(0);
    const r = await permintaan.decideSubstitutionAction({}, await form(DOC, { key: key(), substitution: s.substitutionId, decision: "decline", reason: "Kontraindikasi kulit" }));
    expect(r).toMatchObject({ ok: "Tukar sesi ditolak." });
    expect(await state(s.substitutionId)).toBe("declined");
    expect(await balance(s.pid)).toBe(0);
  });
});
