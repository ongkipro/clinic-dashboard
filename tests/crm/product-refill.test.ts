// Daftar Isi Ulang (0374): a handed cosmetic that is about to run out becomes a task of Tindak Lanjut, under the conditions of the message (0246):
// days of supply, no prescription item or medicine, not returned, not bought again, promotion allowed. Synthetic data (MIG-2); no network (DEC-082).
import pg from "pg";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { publish } from "../../src/modules/catalog/catalog";
import { followupList, followupPhone, refillDue, updateFollowup } from "../../src/modules/crm/followups/followups";
import { runRefillScan } from "../../src/modules/crm/followups/scan";
import { saveItem } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { grantConsent, publishConsentText, withdrawConsent } from "../../src/modules/patients/consents/consents";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";
const m = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => m.rc, appPool: async () => m.pool }));
const { RefillLine } = await import("../../src/app/(app)/kasir/refill-line");
// the line of the visit bill as a person of this role sees it
async function line(p: P, patient: string) {
  m.pool = app;
  m.rc = { kind: "ok", active: { context: await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }) } };
  return renderToStaticMarkup(await RefillLine({ patient }));
}
let h: Harness;
let app: pg.Pool;
let worker: pg.Pool;
let owner: pg.Pool;
let n = 0;
let seq = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "auditor", "purchasing", "marketing", "central_cs"];

async function tenant(name: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const br = async (c: string, nm: string) =>
    (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $3, 'Asia/Jakarta', 'Jl. Uji') returning id`, [tenantId, c, nm])).rows[0].id as string;
  return { tenantId, b1: await br("AU1", "Kemang"), b2: await br("AU2", "Bintaro") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`au${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf AU ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const key = () => crypto.randomUUID();
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
async function paused<R>(tables: string[], fn: () => Promise<R>) {
  for (const t of tables) await h.admin.query(`alter table ${t} disable trigger ${t}_guard`);
  try {
    return await fn();
  } finally {
    for (const t of tables) await h.admin.query(`alter table ${t} enable always trigger ${t}_guard`);
  }
}
async function patient(t: T, name: string, birth = "1990-06-15") {
  const id = (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation,
       education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, $3, 'female', 'newborn_via_guardian', 'Fixture sintetis',
       'islam', 'Karyawan', 's1', 'kawin', $4, (select id from staff where tenant_id = $1 limit 1), 'fo_cashier') returning id`, [t.tenantId, name, birth, t.b1])).rows[0].id as string;
  await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [t.tenantId, id, `+62856${String(10000000 + ++seq)}`]);
  return id;
}
const day = (add: number) => new Date(Date.now() + add * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const ago = (d: number) => new Date(Date.now() - d * 86_400_000);
let A: T; let B: T;
let OWN: P; let CS: P; let BC: P; let BC2: P; let MGR: P; let MKT: P; let FO: P; let PH: P; let BCS: P; let BFO: P;
let cream: string; let drug: string; let text: string;
const stockId = async (item: string) => (await h.admin.query(`select id from stock_items where tenant_id = $1 and catalog_item_id = $2`, [A.tenantId, item])).rows[0].id as string;
const consent = (pt: string) => as(FO, (db) => grantConsent(db, key(), { patientId: pt, purpose: "marketing_wa", textId: text, channel: "in_person" }));
const go = async (name: string) => { const pt = await patient(A, name); await consent(pt); return pt; };
// a past handover at the counter, without its invoice: the guards of that flow are not under test. `state` prepared: it is handed later.
async function handed(pt: string, item: string, at: Date, o: { prescribed?: boolean; branch?: string; state?: "prepared" } = {}) {
  const si = await stockId(item);
  const branch = o.branch ?? A.b1;
  const depot = (await h.admin.query(`select id from depots where tenant_id = $1 and branch_id = $2 and is_default`, [A.tenantId, branch])).rows[0].id as string;
  const c = h.admin;
  await c.query("set session_replication_role = replica");
  try {
    const r = await paused(["dispensings"], async () => (await c.query(`insert into dispensings (tenant_id, branch_id, visit_id, patient_id, invoice_line_id, prescription_item_id, stock_item_id, quantity, state, prepared_at, prepared_by, prepare_key, depot_id)
      values ($1, $2, $3, $4, $5, $6, $7, 1, 'prepared', $8, $9, $10, $11) returning id`, [A.tenantId, branch, o.prescribed ? key() : null, pt, o.prescribed ? null : key(), o.prescribed ? key() : null, si, at, PH.staffId, `pk-${key()}`, depot])).rows[0].id as string);
    if (o.state !== "prepared") await hand(r, at);
    return r;
  } finally {
    await h.admin.query("set session_replication_role = origin");
  }
}
const hand = (id: string, at: Date) => h.admin.query(`update dispensings set state = 'handed', handed_at = $2, handed_by = $3, hand_key = $4, checks = '{}'::jsonb where id = $1`, [id, at, PH.staffId, `hk-${key()}`]);
const tasks = async (pt: string) => (await h.admin.query(`select source_id, state, outcome, role_queue, assignee_staff_id, due_on::text as due_on from followups where rule_code = 'product_refill' and patient_id = $1 order by created_at, id`, [pt])).rows;
const mine = async (p: P, pt: string) => (await as(p, (db) => followupList(db, "open", "all", "product_refill"))).followups.filter((f) => f.patient_id === pt);

beforeAll(async () => {
  h = await createHarness();
  const login = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  app = await openAppPool({ connectionString: login, max: 6 });
  worker = await openAppPool({ connectionString: login, max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant("PT Klinik Isi Ulang Sintetis"); B = await tenant("PT Klinik Lain Isi Ulang");
  OWN = await person(A, "owner"); CS = await person(A, "central_cs"); BC = await person(A, "bc"); BC2 = await person(A, "bc"); MGR = await person(A, "manager"); MKT = await person(A, "marketing");
  FO = await person(A, "fo_cashier"); PH = await person(A, "pharmacist"); BCS = await person(B, "central_cs"); BFO = await person(B, "fo_cashier");
  const product = async (code: string, name: string, registrationNo: string) => {
    const item = (await as(OWN, (db) => publish(db, { kind: "product", code }, { name, tax_category: "non_object", tax_basis: "Barang", normal_price: 150_000 } as never, "Produk"))).itemId;
    await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: item, unit: "tube", storage: "ruang", highValue: false, active: true, registrationNo } as never));
    return item;
  };
  cream = await product("IU-CRM", "Krim Pelembap", "NA18200100123"); drug = await product("IU-OBT", "Salep Bebas", "DTL1234567890A1");
  // set long ago: the value in force on the day of handover counts
  await h.admin.query(`insert into stock_refill_days (tenant_id, item_id, days, command_key, by, "as", at) values ($1, $2, 30, $3, $4, 'pharmacist', now() - interval '200 days')`, [A.tenantId, await stockId(cream), key(), PH.staffId]);
  text = (await as(OWN, (db) => publishConsentText(db, { purpose: "marketing_wa", body: "Saya setuju menerima promosi klinik." }))).id;
}, 300_000);
afterAll(async () => {
  await app?.end();
  await worker?.end();
  await owner?.end();
  await h?.close();
});

describe("Daftar Isi Ulang (0374)", () => {
  it("a cosmetic about to run out is one task for the BC, with product and dates; a second scan makes no second row, also after it is closed", async () => {
    const pt = await go("Pasien Krim");
    const d = await handed(pt, cream, ago(26));
    await runRefillScan(worker); await runRefillScan(worker);
    expect(await tasks(pt)).toEqual([expect.objectContaining({ source_id: d, state: "open", role_queue: "bc", due_on: day(0) })]);
    for (const p of [BC, CS, MGR, OWN]) expect((await mine(p, pt))[0]).toMatchObject({ refill: { product: "Krim Pelembap", handed_on: day(-26), ends_on: day(4) }, promo_blocked: false });
    const id = (await mine(BC, pt))[0].id;
    expect(await as(BC, (db) => followupPhone(db, id))).toMatch(/^\+62856/);
    await as(BC, (db) => updateFollowup(db, key(), id, { action: "done", outcome: "dihubungi" }));
    await runRefillScan(worker);
    expect(await tasks(pt)).toEqual([expect.objectContaining({ state: "done", outcome: "dihubungi" })]);
  });

  it("not too early, not long after the end, never without consent, for a medicine or a prescription item", async () => {
    const [early, late, no, med, rx] = [await go("Pasien Awal"), await go("Pasien Lama"), await patient(A, "Pasien Tanpa Izin"), await go("Pasien Salep"), await go("Pasien Resep")];
    await handed(early, cream, ago(20)); await handed(late, cream, ago(61)); await handed(no, cream, ago(26)); await handed(med, drug, ago(26)); await handed(rx, cream, ago(26), { prescribed: true });
    await runRefillScan(worker);
    for (const pt of [early, late, no, med, rx]) expect(await tasks(pt)).toEqual([]);
    await runRefillScan(worker, day(5)); // 25 days after the handover: 30 days less the 5 of SET-19
    expect(await tasks(early)).toHaveLength(1);
  });

  it("bought again closes the task at once, and the later purchase has its own; another product does not", async () => {
    const pt = await go("Pasien Beli Lagi");
    const first = await handed(pt, cream, ago(26));
    await runRefillScan(worker);
    const salep = await handed(pt, drug, ago(0), { state: "prepared" });
    await hand(salep, new Date());
    expect((await tasks(pt))[0]).toMatchObject({ source_id: first, state: "open" });
    const second = await handed(pt, cream, ago(0), { state: "prepared" });
    await hand(second, new Date());
    expect(await tasks(pt)).toEqual([expect.objectContaining({ source_id: first, state: "dismissed", outcome: "diganti" })]);
    await runRefillScan(worker, day(26));
    expect((await tasks(pt)).map((t) => [t.source_id, t.state])).toEqual([[first, "dismissed"], [second, "open"]]);
  });

  it("a message made for the handover stops the task: none is made, and an open one is closed", async () => {
    const pt = await go("Pasien Dapat Pesan"); const other = await go("Pasien Pesan Dulu");
    const [d, e] = [await handed(pt, cream, ago(26)), await handed(other, cream, ago(26))];
    const message = async (src: string, p: string) => {
      await h.admin.query("set session_replication_role = replica");
      await h.admin.query(`insert into automation_occurrences (tenant_id, branch_id, scenario, source_kind, source_id, patient_id, offset_days, original_planned_for, planned_for, state, outbound_id)
        values ($1, $2, 'isi_ulang', 'dispensing', $3, $4, 5, current_date, current_date, 'queued', $5)`, [A.tenantId, A.b1, src, p, key()]);
      await h.admin.query("set session_replication_role = origin");
    };
    await message(e, other);
    await runRefillScan(worker);
    expect([(await tasks(pt))[0].state, await tasks(other)]).toEqual(["open", []]);
    await message(d, pt);
    await runRefillScan(worker);
    expect((await tasks(pt))[0]).toMatchObject({ state: "dismissed", outcome: "diganti" });
  });

  it("consent withdrawn: the number is refused, the counter reads nothing, and the next scan closes the task", async () => {
    const pt = await go("Pasien Cabut Izin");
    await handed(pt, cream, ago(26));
    await runRefillScan(worker);
    expect(await as(FO, (db) => refillDue(db, pt))).toEqual([{ product: "Krim Pelembap", ends_on: day(4) }]);
    expect(await line(FO, pt)).toContain("Hampir habis: Krim Pelembap (perkiraan ");
    expect([await line(BC, pt), await line(BFO, pt)]).toEqual(["", ""]);
    const id = (await mine(BC, pt))[0].id;
    const consentId = (await h.admin.query(`select id from consents where patient_id = $1`, [pt])).rows[0].id as string;
    await as(FO, (db) => withdrawConsent(db, key(), { consentId, channel: "in_person", reason: "Pasien tidak mau dihubungi lagi" }));
    expect(await why(as(BC, (db) => followupPhone(db, id)))).toBe("ERR_FORBIDDEN:promo_blocked");
    expect((await mine(BC, pt))[0].promo_blocked).toBe(true);
    expect(await as(FO, (db) => refillDue(db, pt))).toEqual([]);
    await runRefillScan(worker);
    expect((await tasks(pt))[0]).toMatchObject({ state: "dismissed", outcome: "diganti" });
  });

  it("a returned product ends the task at once; an item that turns out to be a medicine ends it too", async () => {
    const [back, wrong] = [await go("Pasien Retur"), await go("Pasien Salah Golongan")];
    const d = await handed(back, cream, ago(26));
    const serum = (await as(OWN, (db) => publish(db, { kind: "product", code: "IU-SRM" }, { name: "Serum Uji", tax_category: "non_object", tax_basis: "Barang", normal_price: 150_000 } as never, "Produk"))).itemId;
    await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: serum, unit: "botol", storage: "ruang", highValue: false, active: true, registrationNo: "NA18200100999" } as never));
    const si = await stockId(serum);
    await h.admin.query(`insert into stock_refill_days (tenant_id, item_id, days, command_key, by, "as", at) values ($1, $2, 30, $3, $4, 'pharmacist', now() - interval '200 days')`, [A.tenantId, si, key(), PH.staffId]);
    await handed(wrong, serum, ago(26));
    await runRefillScan(worker);
    expect([(await tasks(back))[0].state, (await tasks(wrong))[0].state]).toEqual(["open", "open"]);
    // only the paid state and the returned quantity of the refund matter here; its money rules have their own tests. Rolled back at the end.
    await h.admin.query("begin");
    try {
      await h.admin.query("set local session_replication_role = replica");
      await h.admin.query("alter table refunds disable trigger user");
      await h.admin.query("alter table refunds enable always trigger refunds_refill_done");
      await h.admin.query("alter table refunds drop constraint refunds_check");
      await h.admin.query(`insert into refunds (tenant_id, branch_id, patient_id, invoice_line_id, amount, destination, state, delivered, returned_quantity, reason, requested_by, requested_as, command_key)
        select tenant_id, branch_id, patient_id, invoice_line_id, 1000, 'balance', 'paid', true, 1, 'Retur sintetis', $2, 'manager', $3 from dispensings where id = $1`, [d, MGR.staffId, key()]);
      expect(await tasks(back)).toEqual([expect.objectContaining({ state: "dismissed", outcome: "diganti" })]);
    } finally {
      await h.admin.query("rollback");
    }
    const id = (await mine(BC, wrong))[0].id;
    await paused(["stock_items"], () => h.admin.query(`update stock_items set registration_no = 'DTL1234567890A1' where id = $1`, [si]));
    expect(await why(as(BC, (db) => followupPhone(db, id)))).toBe("ERR_VERSION_CONFLICT:followup_closed");
    expect(await as(FO, (db) => refillDue(db, wrong))).toEqual([]);
    await runRefillScan(worker);
    expect((await tasks(wrong))[0]).toMatchObject({ state: "dismissed", outcome: "diganti" });
  });

  it("a branch without a BC leaves the task to central CS", async () => {
    const pt = await go("Pasien Bintaro");
    await handed(pt, cream, ago(26), { branch: A.b2 });
    await runRefillScan(worker);
    expect((await tasks(pt))[0]).toMatchObject({ role_queue: "cs", assignee_staff_id: null });
    expect(await mine(BC2, pt)).toEqual([]);
    expect(await mine(CS, pt)).toHaveLength(1);
  });

  it("another clinic sees nothing, marketing neither, and no signed-in person starts the scan", async () => {
    const pt = await go("Pasien Rahasia");
    await handed(pt, cream, ago(26));
    await runRefillScan(worker);
    const id = (await mine(BC, pt))[0].id;
    expect([await mine(BCS, pt), await mine(MKT, pt), await as(BFO, (db) => refillDue(db, pt))]).toEqual([[], [], []]);
    expect(await why(as(BCS, (db) => updateFollowup(db, key(), id, { action: "done", outcome: "dihubungi" })))).toBe("ERR_NOT_FOUND:follow-up not found");
    expect(await why(as(BC, (db) => refillDue(db, pt)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(CS, (db) => db.query(`select product_refill_scan_tenant($1)`, [A.tenantId])))).toBe("raw:42501");
  });
});
