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
const { addPrescriptionItem, cancelDispensing, createPrescription, getPrescription, signPrescription } = await import("../../src/modules/pharmacy/pharmacy");
const { releaseMedicine } = await import("../../src/modules/pharmacy/product-bill");
const { createHarness, testPool } = await import("../rls/harness");
const a = await import("../../src/app/(app)/pemeriksaan/actions");
const { loadSheet } = await import("../../src/app/(app)/pemeriksaan/data");

process.env.DEPLOY_ENV = "local";

type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch: string };
let h: Awaited<ReturnType<typeof createHarness>>;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
let A: T; let B: T;
let DOC: P; let DOC2: P; let NUR: P; let BDOC: P; let PH: P; let DOCB2: P; let FH: P;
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
  return a.addRxItemAction({}, await form(p, { visit: v, rx, version: serum, qty: "2", dose: "1 pump", freq: `2 × sehari ${SIGNA_MARK}`, ...extra }));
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
  const OWN = await person(A, "owner");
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
    expect(await add(DOC, v, rx, { kfa: "93001234", external: "1" })).toMatchObject({ ok: "Obat ditambahkan ke resep." });
    expect(await add(DOC, v, rx, { version: toner, qty: "0,5" })).toMatchObject({ ok: "Obat ditambahkan ke resep." });
    const items = await liveItems(rx);
    expect(items).toEqual([
      { catalog_version_id: serum, q: 2, signa: `1 pump, 2 × sehari ${SIGNA_MARK}`, kfa_code: "93001234", external_use: true },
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
    const fi = await form(DOC, { visit: v, rx: r.id, version: toner, qty: "1", dose: "1 tetes", freq: `malam ${SIGNA_MARK}` });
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
    const f = await form(DOC, { visit: v, rx, version: serum, qty: "3", dose: "2 tetes", freq: "pagi", kfa: "93001234", external: "1" });
    io.loseAnswer = true;
    expect(await a.addRxItemAction({}, f)).toMatchObject({ retry: true, values: { version: serum, qty: "3", dose: "2 tetes", freq: "pagi", kfa: "93001234", external: "1" } });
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
    expect(await why(as(DOC2, (db) => addPrescriptionItem(db, crypto.randomUUID(), legacy, { catalogVersionId: toner, quantity: "1", signa: "1x sehari" })))).toBe(EXAMINER_ONLY);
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
