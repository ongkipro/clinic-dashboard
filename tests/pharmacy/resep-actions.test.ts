// HYG-AUDIT-8 (D-06, PR-18, 19:91): the Resep panel's server actions on the exam sheet, through the action path against
// a real database. Only the request layer is replaced: requestContext returns a resolved context, appPool the test app
// pool, and the auth factory's stepUp / freshStepUp answer with the HYG-026 test proof for one known code. The module
// commands, RLS, the SECURITY DEFINER writers and verifyStepUp run for real. Covers: draft → add → remove → sign with
// the TOTP step-up and the locked result; refusal without a step-up; refusal for a non-doctor and for a doctor who is
// not the prescriber; refusal for another tenant; refusal to add to or remove from a signed prescription; one key
// replayed after an unknown outcome writes once (create, add, sign); no clinical text in logs. Review F3: another branch
// of the same tenant; the sheet reader (loadSheet → visitPrescriptions) per role, branch and tenant with `mine`. W4 fix A
// (0154): only the examining doctor creates, adds to or signs a Resep (F1); a closed visit's draft is frozen (F2).
// The step-up proofs here are the HYG-026 test seam (stepUpForTests): the session and account binding of verifyStepUp is
// shared with signRecord and proven in tests/auth/step-up.test.ts, not here. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import type { ActingContext } from "../../src/modules/org/identity";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { stepUpForTests } from "../support/step-up";

const GOOD = "246810"; // the one code the stubbed factory accepts
const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown, fresh: false, loseAnswer: false }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {} }) }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));
vi.mock("../../src/auth/instance", () => ({
  getAuth: async () => ({
    stepUp: async (_h: Headers, code: string) => (code === GOOD ? stepUpForTests() : null),
    freshStepUp: async () => (io.fresh ? stepUpForTests() : null),
  }),
}));
// The real transaction; `loseAnswer` drops the answer after the commit (a lost connection after COMMIT).
vi.mock("../../src/db/rls/context", async (orig) => {
  const real = await orig<typeof import("../../src/db/rls/context")>();
  return {
    ...real,
    withTenantContext: async (...args: Parameters<typeof real.withTenantContext>) => {
      const r = await real.withTenantContext(...args);
      if (io.loseAnswer) {
        io.loseAnswer = false;
        throw new Error("connection terminated");
      }
      return r;
    },
  };
});

const { APP_GROUP_ROLE, withTenantContext } = await import("../../src/db/rls/context");
const { openAppPool } = await import("../../src/db/rls/pool");
const { publish } = await import("../../src/modules/catalog/catalog");
const { openExam } = await import("../../src/modules/clinical/exam/exam");
const { saveItem } = await import("../../src/modules/inventory/stock");
const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const { renderedContext, STALE_CONTEXT } = await import("../../src/modules/org/context/context");
const { addPrescriptionItem, cancelDispensing, CHECKS, createPrescription, getPrescription, prepareDispensing, printLabel, signPrescription } = await import("../../src/modules/pharmacy/pharmacy");
const { handOver } = await import("../support/hand-over");
const { releaseMedicine } = await import("../../src/modules/pharmacy/product-bill");
const { createHarness, testPool } = await import("../rls/harness");
const a = await import("../../src/app/(app)/pemeriksaan/actions");
const { loadSheet } = await import("../../src/app/(app)/pemeriksaan/data");
const rxa = await import("../../src/app/(app)/apotek/rx-actions");
const { handOverAction, handOverCosmeticAction, prepareAction } = await import("../../src/app/(app)/apotek/actions");
const { issueKasirInvoice, openKasirInvoice, receivePayment } = await import("../../src/modules/cashier/kasir/kasir");
const { setProfile } = await import("../../src/modules/inventory/groups");
const { receiveCosted } = await import("../../src/modules/inventory/costing/costing");
const { setCosmeticHandover } = await import("../../src/modules/pharmacy/cosmetics");

process.env.DEPLOY_ENV = "local";

type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch: string };
let h: Awaited<ReturnType<typeof createHarness>>;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
let A: T; let B: T;
let DOC: P; let DOC2: P; let NUR: P; let BDOC: P; let PH: P; let DOCB2: P; let FH: P; let OWN: P;
let serum: string; let toner: string;
const SIGNA_MARK = "Rahasia-signa-uji"; // must never reach a log line

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Resep Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("R1"), b2: await br("R2") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`rsp${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Resep ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (role !== "owner") await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch };
}
const ctxOf = async (p: P): Promise<ActingContext> => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.role === "owner" ? undefined : p.branch });
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await ctxOf(p), fn);
async function acting(p: P) {
  const context = await ctxOf(p);
  io.rc = { kind: "ok", active: { context, roles: [context.actingRole] } };
  return context;
}
// A form as the sheet renders it for `p` (the rendered context, a key), plus the action's own fields.
async function form(p: P, fields: Record<string, string>): Promise<FormData> {
  const c = renderedContext(await ctxOf(p));
  const f = new FormData();
  f.append("ctx_t", c.t); f.append("ctx_r", c.r); f.append("ctx_b", c.b);
  f.append("key", crypto.randomUUID());
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
}
async function visit(t: T, by: P): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, "");
  const pid = (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Resep', '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
             $5, 'fo_cashier') returning id`,
    [t.tenantId, t.b1, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), by.staffId])).rows[0].id as string;
  return (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [t.tenantId, t.b1, pid, by.staffId])).rows[0].id as string;
}
const rxOf = async (v: string) => (await h.admin.query(`select id, state, prescriber_staff_id from prescriptions where visit_id = $1 order by created_at, id`, [v])).rows;
const liveItems = async (rx: string) => (await h.admin.query(`select catalog_version_id, quantity::float q, signa, kfa_code, external_use from prescription_items where prescription_id = $1 and removed_at is null order by added_at, id`, [rx])).rows;

// A visit with the doctor's open examination and an empty draft created through the action.
async function draft(by: P = DOC) {
  const v = await visit(A, by);
  await as(by, (db) => openExam(db, crypto.randomUUID(), v));
  await acting(by);
  expect(await a.createRxAction({}, await form(by, { visit: v }))).toMatchObject({ ok: "Draf resep dibuat." });
  const [r] = await rxOf(v);
  return { v, rx: r.id as string };
}
const add = async (p: P, v: string, rx: string, extra: Record<string, string> = {}) => {
  await acting(p);
  return a.addRxItemAction({}, await form(p, { visit: v, rx, version: serum, qty: "2", dose: "1 pump", freq: `2 × sehari ${SIGNA_MARK}`, use: "minum", ...extra }));
};
const sign = async (p: P, v: string, rx: string, code = GOOD) => {
  await acting(p);
  return a.signRxAction({}, await form(p, { visit: v, rx, totp_code: code }));
};

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.pool = app;
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner");
  DOC = await person(A, "doctor"); DOC2 = await person(A, "doctor"); NUR = await person(A, "nurse"); PH = await person(A, "pharmacist");
  BDOC = await person(B, "doctor"); DOCB2 = await person(A, "doctor", A.b2); FH = await person(A, "facility_head");
  const prod = async (code: string, name: string) => {
    const v = await as(OWN, (db) => publish(db, { kind: "product", code }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 150_000 } as never, "Produk"));
    await as(PH, (db) => saveItem(db, crypto.randomUUID(), null, { catalogItemId: v.itemId, unit: "btl", storage: "ruang", highValue: false, active: true }));
    return v.versionId;
  };
  serum = await prod("RS-SRM", "Serum Resep");
  toner = await prod("RS-TNR", "Toner Resep");
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});
beforeEach(() => {
  io.fresh = false;
  io.loseAnswer = false;
});

describe("Resep actions (D-06)", () => {
  // GAP-07 round 4: the prescription quantity follows the app's one rule ("." thousands, "," decimal); "2.5" is refused.
  // GAP-07 round 5: a dose on the map (and on a plan item) follows the same rule: "2,5" is 2.5, "2.5" is refused with the hint and
  // the typed fields come back so the form keeps them.
  it("dose entry: 2,5 accepted (2.500.000 micro), 2.5 refused with the hint; the refusal returns the typed fields", async () => {
    const v = await visit(A, DOC);
    await as(DOC, (db) => openExam(db, crypto.randomUUID(), v));
    const exam = (await h.admin.query(`select id from examinations where visit_id = $1`, [v])).rows[0].id as string;
    await acting(DOC);
    const mark = (dose: string) => form(DOC, { visit: v, exam, template: "face_front", layer: "tindakan", x: "500", y: "400", label: "Titik toksin dahi", dose, dose_unit: "unit" });
    expect(await a.markAction({}, await mark("2,5"))).toMatchObject({ ok: "Titik tersimpan." });
    expect((await h.admin.query(`select dose_micro::bigint d from face_map_marks where examination_id = $1`, [exam])).rows.map((r) => Number(r.d))).toEqual([2_500_000]);
    const refused = await a.markAction({}, await mark("2.5"));
    expect(refused.error).toMatch(/titik pemisah ribuan, koma desimal/);
    expect(refused.values).toMatchObject({ label: "Titik toksin dahi", dose: "2.5", x: "500", y: "400", layer: "tindakan" });
    expect((await h.admin.query(`select count(*)::int c from face_map_marks where examination_id = $1`, [exam])).rows[0].c).toBe(1);
  });

  it("asks whether it is applied or swallowed: no answer writes nothing and gives the typed fields back (0557)", async () => {
    const { v, rx } = await draft();
    expect(await add(DOC, v, rx, { use: "" })).toMatchObject({ error: expect.stringContaining("dioles atau diminum"), values: { version: serum, qty: "2", dose: "1 pump" } });
    expect(await liveItems(rx)).toEqual([]);
    await add(DOC, v, rx);
    const id = (await h.admin.query(`select id from prescription_items where prescription_id = $1 and removed_at is null`, [rx])).rows[0].id as string;
    expect(await a.rxUseAction({}, await form(DOC, { visit: v, rx, item: id, use: "" }))).toMatchObject({ error: expect.stringContaining("dioles atau diminum") });
    expect(await a.rxUseAction({}, await form(DOC, { visit: v, rx, item: id, use: "luar" }))).toMatchObject({ ok: "Dicatat: dioles." });
    expect((await liveItems(rx)).map((i) => i.external_use)).toEqual([true]);
  });

  it("quantity: 1.000 = 1000 and 1,5 = 1.5; a dotted decimal is refused and adds nothing", async () => {
    const { v, rx } = await draft();
    expect(await add(DOC, v, rx, { qty: "1.000" })).toMatchObject({ ok: "Obat ditambahkan ke resep." });
    expect(await add(DOC, v, rx, { version: toner, qty: "1,5" })).toMatchObject({ ok: "Obat ditambahkan ke resep." });
    expect((await liveItems(rx)).map((i) => i.q)).toEqual([1000, 1.5]);
    expect((await add(DOC, v, rx, { qty: "2.5" })).error).toBeTruthy();
    expect((await liveItems(rx)).length).toBe(2);
  });

  it("drafts, adds, removes and signs with the TOTP step-up; the signed prescription is locked and queued", async () => {
    const { v, rx } = await draft();
    // The code is no longer a field of the form (AU-clinical-16): one that is posted anyway is not stored.
    expect(await add(DOC, v, rx, { kfa: "93001234", use: "luar" })).toMatchObject({ ok: "Obat ditambahkan ke resep." });
    expect(await add(DOC, v, rx, { version: toner, qty: "0,5" })).toMatchObject({ ok: "Obat ditambahkan ke resep." });
    const items = await liveItems(rx);
    expect(items).toEqual([
      { catalog_version_id: serum, q: 2, signa: `1 pump, 2 × sehari ${SIGNA_MARK}`, kfa_code: null, external_use: true },
      { catalog_version_id: toner, q: 0.5, signa: `1 pump, 2 × sehari ${SIGNA_MARK}`, kfa_code: null, external_use: false },
    ]);
    const tonerLine = (await h.admin.query(`select id from prescription_items where prescription_id = $1 and catalog_version_id = $2`, [rx, toner])).rows[0].id as string;
    await acting(DOC);
    expect(await a.removeRxItemAction({}, await form(DOC, { visit: v, rx, item: tonerLine }))).toMatchObject({ ok: "Obat dihapus dari resep." });
    expect(await sign(DOC, v, rx)).toMatchObject({ ok: "Resep ditandatangani dan terkunci." });
    const got = await as(DOC, (db) => getPrescription(db, rx));
    expect(got.state).toBe("signed");
    expect(got.valid_until).not.toBeNull();
    expect(got.items.map((i) => [i.item.name, Number(i.quantity), i.dispensing?.state])).toEqual([["Serum Resep", 2, "queued"]]);
    // A fresh step-up (no code within 5 minutes) signs too.
    const second = await draft();
    await add(DOC, second.v, second.rx);
    io.fresh = true;
    expect(await sign(DOC, second.v, second.rx, "")).toMatchObject({ ok: "Resep ditandatangani dan terkunci." });
  });

  it("refuses to sign without a step-up: no code and no fresh step-up, a malformed code, a code the factory refuses", async () => {
    const { v, rx } = await draft();
    await add(DOC, v, rx);
    for (const c of ["", "12ab56", "000000"]) {
      expect(await sign(DOC, v, rx, c), `code "${c}"`).toMatchObject({ error: "Masukkan kode autentikator 6 digit yang masih berlaku." });
    }
    expect((await rxOf(v))[0].state).toBe("draft");
  });

  it("refuses a non-doctor (nurse) and a doctor who is not the prescriber", async () => {
    const { v, rx } = await draft();
    await add(DOC, v, rx);
    await acting(NUR);
    expect(await a.createRxAction({}, await form(NUR, { visit: v }))).toMatchObject({ error: expect.stringMatching(/^Hanya dokter/) });
    expect(await add(NUR, v, rx)).toMatchObject({ error: expect.any(String) });
    expect(await sign(NUR, v, rx)).toMatchObject({ error: expect.any(String) });
    expect(await add(DOC2, v, rx)).toMatchObject({ error: "Hanya dokter penulis resep yang mengubah atau menandatangani resep ini." });
    expect(await sign(DOC2, v, rx)).toMatchObject({ error: "Hanya dokter penulis resep yang mengubah atau menandatangani resep ini." });
    expect(await rxOf(v)).toHaveLength(1);
    expect((await rxOf(v))[0].state).toBe("draft");
    expect(await liveItems(rx)).toHaveLength(1);
  });

  it("refuses another tenant: B's doctor cannot draft on A's visit, nor add to, remove from or sign A's prescription", async () => {
    const { v, rx } = await draft();
    await add(DOC, v, rx);
    const line = (await h.admin.query(`select id from prescription_items where prescription_id = $1`, [rx])).rows[0].id as string;
    await acting(BDOC);
    expect(await a.createRxAction({}, await form(BDOC, { visit: v }))).toMatchObject({ error: "Data tidak ditemukan di cabang ini. Muat ulang halaman." });
    expect(await add(BDOC, v, rx)).toMatchObject({ error: "Data tidak ditemukan di cabang ini. Muat ulang halaman." });
    await acting(BDOC);
    expect(await a.removeRxItemAction({}, await form(BDOC, { visit: v, rx, item: line }))).toMatchObject({ error: "Data tidak ditemukan di cabang ini. Muat ulang halaman." });
    expect(await sign(BDOC, v, rx)).toMatchObject({ error: "Data tidak ditemukan di cabang ini. Muat ulang halaman." });
    // A form rendered for tenant A posted while B is active: refused before the database.
    await acting(BDOC);
    expect(await a.signRxAction({}, await form(DOC, { visit: v, rx, totp_code: GOOD }))).toMatchObject({ error: STALE_CONTEXT });
    expect(await rxOf(v)).toHaveLength(1);
    expect((await rxOf(v))[0].state).toBe("draft");
    expect(await liveItems(rx)).toHaveLength(1);
    // B sees no prescription of A through the table read the sheet uses.
    expect((await as(BDOC, (db) => db.query(`select id from prescriptions where visit_id = $1`, [v]))).rows).toEqual([]);
  });

  it("refuses to add to or remove from a signed prescription, and to sign it twice", async () => {
    const { v, rx } = await draft();
    await add(DOC, v, rx);
    expect(await sign(DOC, v, rx)).toMatchObject({ ok: expect.any(String) });
    const line = (await h.admin.query(`select id from prescription_items where prescription_id = $1`, [rx])).rows[0].id as string;
    expect(await add(DOC, v, rx, { version: toner })).toMatchObject({ error: "Resep sudah ditandatangani dan terkunci." });
    await acting(DOC);
    expect(await a.removeRxItemAction({}, await form(DOC, { visit: v, rx, item: line }))).toMatchObject({ error: "Resep sudah ditandatangani dan terkunci." });
    expect(await sign(DOC, v, rx)).toMatchObject({ error: "Resep sudah ditandatangani dan terkunci." });
    expect(await liveItems(rx)).toHaveLength(1);
    expect((await h.admin.query(`select count(*)::int c from dispensings d join prescription_items i on i.id = d.prescription_item_id where i.prescription_id = $1`, [rx])).rows[0].c).toBe(1);
  });

  it("an unknown outcome keeps the key: the retry replays and writes once; no clinical text is logged", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const v = await visit(A, DOC);
    await as(DOC, (db) => openExam(db, crypto.randomUUID(), v));
    await acting(DOC);
    const f = await form(DOC, { visit: v });
    io.loseAnswer = true;
    const lost = await a.createRxAction({ n: 3 }, f);
    expect(lost).toMatchObject({ retry: true, n: 3, error: expect.stringMatching(/^Perubahan belum pasti tersimpan/) });
    expect(await rxOf(v)).toHaveLength(1); // the first attempt did commit
    expect(await a.createRxAction(lost, f)).toMatchObject({ ok: "Draf resep dibuat.", n: 4 });
    expect(await rxOf(v)).toHaveLength(1); // replayed, not a second draft
    const [r] = await rxOf(v);
    const g = await add(DOC, v, r.id);
    expect(g.ok).toBeTruthy();
    const fi = await form(DOC, { visit: v, rx: r.id, version: toner, qty: "1", dose: "1 tetes", freq: `malam ${SIGNA_MARK}`, use: "minum" });
    io.loseAnswer = true;
    expect(await a.addRxItemAction({}, fi)).toMatchObject({ retry: true });
    expect(await a.addRxItemAction({}, fi)).toMatchObject({ ok: "Obat ditambahkan ke resep." });
    expect(await liveItems(r.id)).toHaveLength(2);
    expect(JSON.stringify(errors.mock.calls)).not.toContain(SIGNA_MARK);
    errors.mockRestore();
  });
  it("refuses a doctor of another branch of the same tenant (not found), and a lost sign answer replays once", async () => {
    const { v, rx } = await draft();
    await add(DOC, v, rx);
    const line = (await h.admin.query(`select id from prescription_items where prescription_id = $1`, [rx])).rows[0].id as string;
    const NF = "Data tidak ditemukan di cabang ini. Muat ulang halaman.";
    await acting(DOCB2);
    expect(await a.createRxAction({}, await form(DOCB2, { visit: v }))).toMatchObject({ error: NF });
    expect(await add(DOCB2, v, rx)).toMatchObject({ error: NF });
    await acting(DOCB2);
    expect(await a.removeRxItemAction({}, await form(DOCB2, { visit: v, rx, item: line }))).toMatchObject({ error: NF });
    expect(await sign(DOCB2, v, rx)).toMatchObject({ error: NF });
    expect((await rxOf(v))[0].state).toBe("draft");
    // Sign: the answer is lost after COMMIT; the same form (same key) resent replays, one dispensing only.
    await acting(DOC);
    const f = await form(DOC, { visit: v, rx, totp_code: GOOD });
    io.loseAnswer = true;
    const lost = await a.signRxAction({ n: 1 }, f);
    expect(lost).toMatchObject({ retry: true, n: 1 });
    expect(await a.signRxAction(lost, f)).toMatchObject({ ok: "Resep ditandatangani dan terkunci.", n: 2 });
    expect((await rxOf(v))[0].state).toBe("signed");
    expect((await h.admin.query(`select count(*)::int c from dispensings d join prescription_items i on i.id = d.prescription_item_id where i.prescription_id = $1`, [rx])).rows[0].c).toBe(1);
  });

  it("an unknown outcome on add returns the submitted fields, so the retry form keeps them (F4)", async () => {
    const { v, rx } = await draft();
    await acting(DOC);
    const f = await form(DOC, { visit: v, rx, version: serum, qty: "3", dose: "2 tetes", freq: "pagi", use: "luar" });
    io.loseAnswer = true;
    expect(await a.addRxItemAction({}, f)).toMatchObject({ retry: true, values: { version: serum, qty: "3", dose: "2 tetes", freq: "pagi", use: "luar" } });
    expect((await a.addRxItemAction({}, f)).values).toBeUndefined();
    expect(await liveItems(rx)).toHaveLength(1);
  });

  it("F1 (0154): only the examining doctor prescribes; another doctor of the branch, or a visit with no examination, is refused", async () => {
    // The database refusal reason, through the module commands the actions call (review W4-fixA L3: a precise assertion).
    const why = (x: Promise<unknown>) => x.then(() => "ok", (e: { code?: string; reason?: string }) => `${e.code}:${e.reason ?? ""}`);
    const EXAMINER_ONLY = "ERR_FORBIDDEN:only the examining doctor prescribes";
    const { v, rx } = await draft(); // the examining doctor drafts (draft() asserts it)
    expect(await why(as(DOC2, (db) => createPrescription(db, crypto.randomUUID(), v)))).toBe(EXAMINER_ONLY);
    await acting(DOC2);
    expect((await a.createRxAction({}, await form(DOC2, { visit: v }))).ok).toBeUndefined();
    expect((await rxOf(v)).map((r) => r.prescriber_staff_id)).toEqual([DOC.staffId]);
    // A visit nobody examined yet: not even the doctor who will examine it prescribes.
    const bare = await visit(A, DOC);
    expect(await why(as(DOC, (db) => createPrescription(db, crypto.randomUUID(), bare)))).toBe(EXAMINER_ONLY);
    expect(await rxOf(bare)).toEqual([]);
    // A draft another doctor opened before 0154 (written directly here, with one live line so only the examiner rule can
    // refuse the sign): that doctor can neither add to nor sign it.
    const legacy = (await h.admin.query(
      `insert into prescriptions (tenant_id, branch_id, visit_id, patient_id, prescriber_staff_id, is_acute, command_key)
       select tenant_id, branch_id, id, patient_id, $2, false, $3 from visits where id = $1 returning id`, [v, DOC2.staffId, `legacy-${crypto.randomUUID()}`])).rows[0].id as string;
    await h.admin.query(
      `insert into prescription_items (tenant_id, branch_id, visit_id, prescription_id, catalog_version_id, stock_item_id, signa, quantity, external_use)
       select p.tenant_id, p.branch_id, p.visit_id, p.id, cv.id, si.id, '1x sehari', 1, false
         from prescriptions p join catalog_versions cv on cv.id = $2 join stock_items si on si.tenant_id = cv.tenant_id and si.catalog_item_id = cv.item_id and si.active
        where p.id = $1`, [legacy, serum]);
    expect(await liveItems(legacy)).toHaveLength(1);
    expect(await why(as(DOC2, (db) => addPrescriptionItem(db, crypto.randomUUID(), legacy, { catalogVersionId: toner, quantity: "1", externalUse: false, signa: "1x sehari" })))).toBe(EXAMINER_ONLY);
    expect(await why(as(DOC2, (db) => signPrescription(db, crypto.randomUUID(), legacy, stepUpForTests())))).toBe(EXAMINER_ONLY);
    expect((await h.admin.query(`select state from prescriptions where id = $1`, [legacy])).rows[0].state).toBe("draft");
    expect(await liveItems(legacy)).toHaveLength(1);
    // The examining doctor adds to and signs the own draft.
    expect(await add(DOC, v, rx)).toMatchObject({ ok: "Obat ditambahkan ke resep." });
    expect(await why(as(DOC, (db) => signPrescription(db, crypto.randomUUID(), rx, stepUpForTests())))).toBe("ok");
    expect((await h.admin.query(`select state from prescriptions where id = $1`, [rx])).rows[0].state).toBe("signed");
  });

  it("F2 (0154): a draft of a closed visit can no longer be added to or removed from", async () => {
    const { v, rx } = await draft();
    await add(DOC, v, rx);
    const line = (await h.admin.query(`select id from prescription_items where prescription_id = $1`, [rx])).rows[0].id as string;
    await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v]);
    const CLOSED = "Kunjungan sudah selesai; resep tidak dapat ditulis atau ditandatangani.";
    expect(await add(DOC, v, rx, { version: toner })).toMatchObject({ error: CLOSED });
    await acting(DOC);
    expect(await a.removeRxItemAction({}, await form(DOC, { visit: v, rx, item: line }))).toMatchObject({ error: CLOSED });
    expect(await sign(DOC, v, rx)).toMatchObject({ error: CLOSED });
    expect(await liveItems(rx)).toHaveLength(1);
  });

  it("the sheet reader: the prescriber sees mine, another branch doctor sees mine=false, other roles, branches and tenants see none", async () => {
    const { v, rx } = await draft();
    await add(DOC, v, rx);
    const sheetAs = async (p: P) => { await acting(p); return loadSheet(v); };
    const own = await sheetAs(DOC);
    expect(own.kind === "ok" && own.prescriptions?.map((r) => [r.id, r.mine, r.items.length])).toEqual([[rx, true, 1]]);
    const other = await sheetAs(DOC2);
    expect(other.kind === "ok" && other.prescriptions?.map((r) => [r.id, r.mine])).toEqual([[rx, false]]);
    const fh = await sheetAs(FH); // a clinical reader, not a doctor: no Resep data is loaded
    expect(fh.kind === "ok" ? fh.prescriptions : "not-ok").toBeNull();
    expect((await sheetAs(NUR)).kind).toBe("forbidden");
    expect((await sheetAs(DOCB2)).kind).toBe("not-found");
    expect((await sheetAs(BDOC)).kind).toBe("not-found");
  });

  it("a medicine that may already go out before it is paid is named on the sheet (P03), so its button is not offered again", async () => {
    const { v, rx } = await draft();
    await add(DOC, v, rx);
    await sign(DOC, v, rx);
    const d = (await h.admin.query(`select d.id from dispensings d join prescription_items i on i.id = d.prescription_item_id where i.prescription_id = $1`, [rx])).rows[0].id as string;
    const released = async (p: P) => { await acting(p); const s = await loadSheet(v); return s.kind === "ok" ? s.prescriptions?.find((r) => r.id === rx)?.released : s.kind; };
    expect(await released(DOC)).toEqual([]);
    await as(DOC, (db) => releaseMedicine(db, crypto.randomUUID(), d, { kind: "safety", reason: "Reaksi alergi" }));
    expect([await released(DOC), await released(DOC2)]).toEqual([[d], [d]]);
  });

  it("a medicine the pharmacist stopped names the reason on the doctor's sheet; another branch and another clinic read nothing", async () => {
    const { v, rx } = await draft();
    await add(DOC, v, rx);
    await sign(DOC, v, rx);
    const d = (await h.admin.query(`select d.id from dispensings d join prescription_items i on i.id = d.prescription_item_id where i.prescription_id = $1`, [rx])).rows[0].id as string;
    const stopped = async (p: P) => { await acting(p); const s = await loadSheet(v); return s.kind === "ok" ? s.prescriptions?.find((r) => r.id === rx)?.stopped : s.kind; };
    expect(await stopped(DOC)).toEqual({});
    await as(PH, (db) => cancelDispensing(db, crypto.randomUUID(), d, "Alergi klindamisin"));
    expect([await stopped(DOC), await stopped(DOC2)]).toEqual([{ [d]: "Alergi klindamisin" }, { [d]: "Alergi klindamisin" }]);
    expect([await stopped(DOCB2), await stopped(BDOC)]).toEqual(["not-found", "not-found"]);
  });
});

// GW-2: the forms of Apotek and of the doctor's sheet no other test sends. Each is pressed twice with the key of one page: one row, no second one.
describe("the rarely used pharmacy forms store once", () => {
  type State = { ok?: string; error?: string };
  type Goods = { item: string; version: string; stock: string; batch: string; depot: string };
  const day = (d: number) => new Date(Date.now() + 7 * 3_600_000 + d * 86_400_000).toISOString().slice(0, 10);
  const count = async (sql: string, args: unknown[]) => Number((await h.admin.query(sql, args)).rows[0].c);
  const post = async (p: P, action: (s: never, f: FormData) => Promise<State>, fields: Record<string, string>) => { const f = await form(p, fields); await acting(p); return action({} as never, f); };
  async function twice(p: P, action: (s: never, f: FormData) => Promise<State>, fields: Record<string, string>, ok: RegExp, rows: () => Promise<number>) {
    const before = await rows();
    const f = await form(p, fields);
    await acting(p);
    for (let i = 0; i < 2; i++) expect((await action({} as never, f)).ok).toMatch(ok);
    expect(await rows()).toBe(before + 1);
  }
  const goods = async (code: string, name: string, group?: "cosmetic" | "compounded", registrationNo?: string): Promise<Goods> => {
    const v = await as(OWN, (db) => publish(db, { kind: "product", code }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 50_000 } as never, "Produk"));
    const stock = (await as(PH, (db) => saveItem(db, crypto.randomUUID(), null, { catalogItemId: v.itemId, unit: "btl", storage: "ruang", highValue: false, active: true, registrationNo: registrationNo ?? null }))).itemId;
    if (group) await as(PH, (db) => setProfile(db, crypto.randomUUID(), stock, { group }));
    if (group === "compounded") return { item: v.itemId, version: v.versionId, stock, batch: "", depot: "" };
    await as(PH, (db) => receiveCosted(db, crypto.randomUUID(), null, { itemId: stock, batchNo: `${code}-1`, expiry: day(300), quantity: "100", reason: "stok_awal", unitCost: 1_000 }));
    const b = (await h.admin.query(`select b.id, x.depot_id from stock_batches b join batch_holdings x on x.batch_id = b.id where b.item_id = $1`, [stock])).rows[0];
    return { item: v.itemId, version: v.versionId, stock, batch: b.id, depot: b.depot_id };
  };
  let cream: Goods; let mix: Goods; let sun: Goods;
  const signed = async (g: Goods, more: object = {}) => {
    const { v, rx } = await draft();
    const { itemId } = await as(DOC, (db) => addPrescriptionItem(db, crypto.randomUUID(), rx, { catalogVersionId: g.version, quantity: "2", externalUse: false, signa: "Oles malam", ...more }));
    await sign(DOC, v, rx);
    const d = (await h.admin.query(`select id from dispensings where prescription_item_id = $1`, [itemId])).rows[0].id as string;
    return { v, rx, item: itemId, d };
  };
  const release = (d: string) => as(DOC, (db) => releaseMedicine(db, crypto.randomUUID(), d, { kind: "safety", reason: "Uji formulir" }));
  const ALL = Object.fromEntries(CHECKS.map((c) => [c, true])) as Record<(typeof CHECKS)[number], boolean>;
  const handed = async (more: object = {}) => {
    const x = await signed(cream, more);
    await release(x.d);
    await as(PH, (db) => prepareDispensing(db, crypto.randomUUID(), x.d));
    await as(PH, (db) => handOver(db, crypto.randomUUID(), x.d, { checks: ALL }));
    return x;
  };
  let BPH: P; let FO: P; let PHB2: P;
  beforeAll(async () => {
    setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
    BPH = await person(B, "pharmacist"); FO = await person(A, "fo_cashier"); PHB2 = await person(A, "pharmacist", A.b2);
    const sipa = (await h.admin.query(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
      values ($1, $2, 'sipa', 'SIPA-RSP', 'Uji', 'apoteker', $3, '2024-01-01', '2099-12-31', $4) returning id`, [A.tenantId, PH.staffId, A.b1, OWN.staffId])).rows[0].id;
    await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [sipa, FH.staffId]);
    cream = await goods("RS-CRM", "Krim Resep"); mix = await goods("RS-RCK", "Racikan Resep", "compounded"); sun = await goods("RS-SUN", "Tabir Surya Resep", "cosmetic", "NA18210100031");
  });
  afterAll(() => setKekRingForTests(undefined));

  it("Serahkan Produk: a paid cosmetic goes out once, with all four checks", async () => {
    await as(PH, (db) => setCosmeticHandover(db, crypto.randomUUID(), true));
    const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, crypto.randomUUID(), { patientId: null, counter: true }));
    const b = await as(FO, (db) => issueKasirInvoice(db, crypto.randomUUID(), invoiceId, [{ itemId: sun.item, quantity: 1 }]));
    await as(FO, (db) => receivePayment(db, crypto.randomUUID(), b.invoice_id, [{ method: "cash", amount: 50_000, cashTendered: 50_000 }]));
    const d = (await h.admin.query(`select d.id from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1`, [b.invoice_id])).rows[0].id as string;
    const f = { dispensing: d, "c:identity": "on", "c:allergy": "on", "c:label": "on", "c:counselling": "on" };
    const out = () => count(`select count(*) c from stock_movements where batch_id = $1 and quantity < 0`, [sun.batch]);
    expect((await post(FO, handOverCosmeticAction, { ...f, "c:allergy": "" })).error).toMatch(/^Centang semua cek dulu/);
    for (const p of [NUR, PHB2, BPH]) expect((await post(p, handOverCosmeticAction, f)).error, p.role).toBeTruthy();
    expect(await out()).toBe(0);
    await twice(FO, handOverCosmeticAction, f, /^Diserahkan kepada pasien/, out);
    expect(Number((await h.admin.query(`select quantity q from stock_batches where id = $1`, [sun.batch])).rows[0].q)).toBe(99);
  });

  it("Siapkan and Serahkan say the amount once when it came from one batch (NH-28)", async () => {
    const x = await signed(cream);
    await release(x.d);
    const from = "Krim Resep · 2 btl, batch [^·]+, kedaluwarsa [^·]+\\.";
    expect((await post(PH, prepareAction, { dispensing: x.d, depot: "" })).ok).toMatch(new RegExp(`^Disiapkan, menunggu diserahkan: ${from} Stok berkurang saat diserahkan\\.$`));
    await as(PH, (db) => printLabel(db, crypto.randomUUID(), x.d)); // the hand-over asks for the printed label first
    expect((await post(PH, handOverAction, { dispensing: x.d, ...Object.fromEntries(Object.keys(ALL).map((c) => [`c:${c}`, "on"])) }))).toMatchObject({ ok: expect.stringMatching(new RegExp(`^Diserahkan kepada pasien: ${from}$`)) });
  });

  it("Salinan Resep, Resep Berlanjut and its cancellation", async () => {
    const x = await handed({ repeats: 1, supplyDays: 10 });
    const copies = () => count(`select count(*) c from prescription_copies where prescription_id = $1`, [x.rx]);
    expect((await post(PH, rxa.copyAction, { dispensing: x.d, purpose: "" })).error).toBeTruthy();
    for (const p of [FO, PHB2, BPH]) expect((await post(p, rxa.copyAction, { dispensing: x.d, purpose: "arsip" })).error, p.role).toBeTruthy();
    expect(await copies()).toBe(0);
    await twice(PH, rxa.copyAction, { dispensing: x.d, purpose: "arsip" }, /^Tercatat sebagai salinan/, copies);

    const ask = { item: x.item, quantity: "2", allergy: "tidak", pregnancy: "tidak", side_effects: "tidak", early_reason: "Persiapan perjalanan" };
    const waiting = () => count(`select count(*) c from prescription_pickups where prescription_item_id = $1`, [x.item]);
    expect((await post(PH, rxa.pickupAction, { ...ask, pregnancy: "" })).error).toBe("Tanyakan dan jawab ketiga pertanyaan.");
    for (const p of [FO, PHB2, BPH]) expect((await post(p, rxa.pickupAction, ask)).error, p.role).toBeTruthy();
    await twice(PH, rxa.pickupAction, ask, /^Diminta\./, waiting);

    const pickup = (await h.admin.query(`select id from prescription_pickups where prescription_item_id = $1`, [x.item])).rows[0].id as string;
    const cancelled = () => count(`select count(*) c from prescription_pickups where id = $1 and state = 'cancelled'`, [pickup]);
    for (const p of [DOC, PHB2, BPH]) expect((await post(p, rxa.cancelPickupAction, { pickup, reason: "Coba lintas" })).error, p.role).toBeTruthy();
    expect(await cancelled()).toBe(0);
    await twice(PH, rxa.cancelPickupAction, { pickup, reason: "Pasien tidak jadi" }, /^Permintaan dibatalkan/, cancelled);
  });

  it("Buat Racikan: one compounding, the ingredient leaves the stock once", async () => {
    const x = await signed(mix);
    await release(x.d);
    const f = { dispensing: x.d, use_by: day(20), storage: "ruang", form: "kering", "batch:0": `${cream.batch}:${cream.depot}`, "qty:0": "1,5", "batch:1": "lain", "name:1": "Vaselin", "unit:1": "g", "qty:1": "10" };
    const made = () => count(`select count(*) c from medicine_compoundings where dispensing_id = $1`, [x.d]);
    const left = async () => Number((await h.admin.query(`select quantity q from stock_batches where id = $1`, [cream.batch])).rows[0].q);
    const before = await left();
    expect((await post(PH, rxa.compoundAction, { ...f, "qty:1": "" })).error).toBe("Isi jumlah bahan ke-2.");
    for (const p of [FO, PHB2, BPH]) expect((await post(p, rxa.compoundAction, f)).error, p.role).toBeTruthy();
    expect([await made(), await left()]).toEqual([0, before]);
    await twice(PH, rxa.compoundAction, f, /^Racikan tercatat/, made);
    expect(await left()).toBe(before - 1.5);
  });

  it("bought at another pharmacy: the doctor who wrote it notes it once and what waited is closed", async () => {
    const x = await signed(cream);
    const f = { visit: x.v, dispensing: x.d };
    const copies = () => count(`select count(*) c from prescription_copies where prescription_id = $1 and purpose = 'beli_lain'`, [x.rx]);
    for (const p of [DOC2, DOCB2, BDOC, NUR]) expect((await post(p, a.rxElsewhereAction, f)).error, p.role).toBeTruthy();
    expect(await copies()).toBe(0);
    await twice(DOC, a.rxElsewhereAction, f, /^Tercatat: dibeli di apotek lain/, copies);
    expect((await h.admin.query(`select state from dispensings where id = $1`, [x.d])).rows[0].state).toBe("cancelled");
  });
});
