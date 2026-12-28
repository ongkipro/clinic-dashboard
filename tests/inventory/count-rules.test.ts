// P16 (RULES-BUILD; rulebook STOCK-07, 08, 11 to 13, 18, 19, 27, 30; migration 0217): the marks 'toksin' and 'nilai tinggi', what makes a count
// wait, reasons per line, stock found while counting, the investigation report, what is due, opening stock, disposal papers, an opened vial
// and a second patient, and cold returns. Every command refuses the wrong role, branch and clinic and replays a double click.
// Synthetic data on a local database (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { approvalSubject } from "../../src/modules/approvals/inbox";
import { publish } from "../../src/modules/catalog/catalog";
import { receiveCosted } from "../../src/modules/inventory/costing/costing";
import { addFoundBatch, countDue, countReport, type CountLine, type FoundBatch, noteCountLine, saveCountLines, unmarkedCostly } from "../../src/modules/inventory/counts/counts";
import { createDepot, openVialIn } from "../../src/modules/inventory/depots/depots";
import { consumeMaterials, decideReturn, issueMaterials, proposeReturn, requestMaterials } from "../../src/modules/inventory/materials/materials";
import { openingTotals } from "../../src/modules/inventory/opening/opening";
import { packPriceToUnit, packToUnits } from "../../src/modules/inventory/pack";
import { disposalReport, saveDisposalPapers } from "../../src/modules/inventory/papers/papers";
import { cancelCount, disposeBatch, getCount, getItem, holdBatch, type ItemInput, listCounts, listItems, receiveStock, recordCount, saveItem, startCount, submitCount } from "../../src/modules/inventory/stock";
import { giveVialReason, vialNotice } from "../../src/modules/inventory/vials/vials";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { list as notifications } from "../../src/modules/notifications/notifications";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { wibDay } from "../support/dates";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];

async function tenant(state = "live"): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Bahan Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("M1"), b2: await br("M2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`sisa${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Bahan ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const key = () => crypto.randomUUID();
const day = wibDay; // HYG-018: the Asia/Jakarta calendar date (the branch-local day the writers compare with)
const gudang = async (branch: string) => (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [branch])).rows[0].id as string;
async function invariant() {
  const bad = await h.admin.query(
    `select b.id from stock_batches b
       left join lateral (select coalesce(sum(x.quantity), 0) s from batch_holdings x where x.batch_id = b.id) hs on true
      where b.quantity <> hs.s
     union all
     select hh.id from batch_holdings hh
       left join lateral (select m.depot_balance_after d from stock_movements m where m.batch_id = hh.batch_id and m.depot_id = hh.depot_id order by m.seq desc limit 1) m on true
      where hh.quantity <> coalesce(m.d, 0)`);
  expect(bad.rows).toEqual([]);
}
async function patient(t: T, branch: string): Promise<string> {
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Bahan', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam',
             'Karyawan', 's1', 'kawin', $2, (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`, [t.tenantId, branch])).rows[0].id as string;
}
async function visit(t: T, branch = t.b1): Promise<string> {
  const pid = await patient(t, branch);
  return (await h.admin.query(
    `insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', (select s.id from staff s where s.tenant_id = $1 limit 1)) returning id`,
    [t.tenantId, branch, pid])).rows[0].id as string;
}

const reason = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e as { reason?: string }).reason ?? `raw:${e.code ?? e.message}`);

let A: T; let B: T;
let OWN: P; let MGR: P; let MGR2: P; let PH: P; let PH2: P; let PHB2: P; let DOC: P; let NUR: P; let PU: P; let FIN: P; let BPH: P; let BMGR: P; let BDOC: P; let BOWN: P;
let G1: string; let ROOM: string;

const newItem = async (code_: string, name: string, extra: Partial<ItemInput> = {}, who: P = PH) => {
  const { itemId } = await as(OWN, (db) => publish(db, { kind: "material", code: code_ }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"));
  return (await as(who, (db) => saveItem(db, key(), null, { catalogItemId: itemId, unit: "pcs", storage: "ruang", highValue: false, active: true, ...extra }))).itemId;
};
const receive = (itemId: string, batchNo: string, quantity: string, expiry = day(300)) =>
  as(PH, (db) => receiveStock(db, key(), null, { itemId, batchNo, expiry, quantity, reason: "stok_awal" })).then((r) => r.batchId);
const approvalOf = async (countId: string) => (await h.admin.query(`select approval_id from stock_counts where id = $1`, [countId])).rows[0].approval_id as string;
/** A count of one item with one batch: counted as given, with a reason when it differs, and submitted. */
async function counted(item: string, qty: string, blind = false, who: P = PH) {
  const { countId } = await as(who, (db) => startCount(db, key(), blind, [item]));
  const line = (await as(who, (db) => getCount(db, countId))).lines[0].id;
  await as(who, (db) => recordCount(db, key(), countId, line, qty));
  if (!blind) await as(who, (db) => noteCountLine(db, key(), countId, line, "Selisih uji"));
  const { state } = await as(who, (db) => submitCount(db, key(), countId, "Hitung uji"));
  return { countId, line, state };
}

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 8 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner"); PU = await person(A, "purchasing"); FIN = await person(A, "finance");
  MGR = await person(A, "manager", A.b1); MGR2 = await person(A, "manager", A.b1); PH = await person(A, "pharmacist", A.b1); PH2 = await person(A, "pharmacist", A.b1);
  PHB2 = await person(A, "pharmacist", A.b2); DOC = await person(A, "doctor", A.b1); NUR = await person(A, "nurse", A.b1);
  BPH = await person(B, "pharmacist", B.b1); BMGR = await person(B, "manager", B.b1); BDOC = await person(B, "doctor", B.b1); BOWN = await person(B, "owner");
  G1 = await gudang(A.b1);
  ROOM = (await as(PH, (db) => createDepot(db, key(), { branchId: null, name: "Ruang Tindakan 1", kind: "ruang" }))).depotId;
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("marks and packs on the item", () => {
  it("removing 'toksin' or 'nilai tinggi' needs a reason, is kept and tells the branch managers; older callers change nothing", async () => {
    const it1 = await newItem("PK-TOX", "Toksin Uji", { unit: "U", vialSize: "100", openedUseHours: 24, openedUseSource: "Leaflet uji halaman 2", storage: "dingin", highValue: true, toxin: true });
    const body: ItemInput = { unit: "U", vialSize: "100", openedUseHours: 24, storage: "dingin", highValue: true, active: true };
    await as(PH, (db) => saveItem(db, key(), it1, body)); // no toxin key: unchanged
    expect((await as(PH, (db) => getItem(db, it1, null))).toxin).toBe(true);
    expect(await reason(as(PH, (db) => saveItem(db, key(), it1, { ...body, toxin: false })))).toBe("mark_reason");
    expect(await reason(as(PH, (db) => saveItem(db, key(), it1, { ...body, highValue: false })))).toBe("mark_reason");
    const k = key();
    const off = { ...body, toxin: false, markReason: "Salah tanda sejak awal" };
    await as(PH, (db) => saveItem(db, k, it1, off));
    await as(PH, (db) => saveItem(db, k, it1, off)); // double click
    const d = await as(PH, (db) => getItem(db, it1, null));
    expect([d.toxin, d.high_value]).toEqual([false, true]);
    expect(d.marks.filter((m) => m.mark === "toxin").map((m) => [m.active, m.reason])).toEqual([[false, "Salah tanda sejak awal"], [true, null]]);
    const told = (await h.admin.query(`select branch_id from notifications where type = 'stock_mark_removed' and subject_id = $1`, [it1])).rows.map((r) => r.branch_id);
    expect(told.sort()).toEqual([A.b1, A.b2].sort());
    expect((await as(MGR, (db) => notifications(db, { open: true, limit: 50 }))).some((x) => x.subjectId === it1)).toBe(true);
    expect(await code(h.admin.query(`delete from stock_item_marks where item_id = $1`, [it1]))).toBe("raw:42501");
    expect(await code(as(PH, (db) => db.query(`select 1 from stock_item_marks`)))).toBe("raw:42501");
    expect(await code(as(MGR, (db) => saveItem(db, key(), it1, off)))).toBe("ERR_FORBIDDEN");
    expect(await code(as(BPH, (db) => saveItem(db, key(), it1, off)))).toBe("ERR_NOT_FOUND");
  });

  it("a pack: both fields or neither; two boxes of 100 are 200 pieces; an item without a pack stays as it was", async () => {
    const it1 = await newItem("PK-BOX", "Sarung Tangan", { purchaseUnit: "box", packSize: "100" }, PU);
    const row = (await as(PU, (db) => listItems(db, A.b1))).find((x) => x.id === it1)!;
    expect([row.purchase_unit, row.pack_size, row.unit]).toEqual(["box", 100, "pcs"]);
    expect(packToUnits("2", row.pack_size!)).toBe("200");
    expect([packToUnits("1.5", 100), packToUnits("0.5", 25), packToUnits("3", "0.0001"), packToUnits("x", 100), packToUnits("0.0001", "0.5")]).toEqual(["150", "12.5", "0.0003", null, null]);
    expect([packPriceToUnit(50_000, 100), packPriceToUnit(100, 3), packPriceToUnit(1_000, "2.5")]).toEqual([500, null, 400]);
    expect([packPriceToUnit(1_000, "-0.5"), packPriceToUnit(100, "0.00001"), packPriceToUnit(100_000, "10,5"), packPriceToUnit(100, 0), packPriceToUnit(900_719_925_474_099, "0.0001")], "no pack size, or no exact price").toEqual([null, null, null, null, null]);
    expect(packToUnits("2", "0")).toBeNull();
    const base: ItemInput = { unit: "pcs", storage: "ruang", highValue: false, active: true };
    expect(await code(as(PU, (db) => saveItem(db, key(), it1, { ...base, purchaseUnit: "box", packSize: null })))).toBe("ERR_INVALID_INPUT");
    await as(PU, (db) => saveItem(db, key(), it1, { ...base, purchaseUnit: null, packSize: null }));
    expect((await as(PU, (db) => getItem(db, it1, A.b1)))).toMatchObject({ purchase_unit: null, pack_size: null });
  });

  it("costly items without a mark: from Rp500.000 per unit of sale; the pharmacist and the owner only", async () => {
    const dear = await newItem("PK-DEAR", "Filler Mahal"); const cheap = await newItem("PK-CHEAP", "Kasa Murah");
    for (const [i, c] of [[dear, 750_000], [cheap, 499_999]] as const) await as(PH, (db) => receiveCosted(db, key(), null, { itemId: i, batchNo: "C-1", expiry: day(300), quantity: "2", reason: "stok_awal", unitCost: c }));
    for (const p of [PH, OWN]) {
      const ids = (await as(p, (db) => unmarkedCostly(db))).items.map((x) => x.item_id);
      expect([ids.includes(dear), ids.includes(cheap)]).toEqual([true, false]);
    }
    for (const p of [MGR, PU, NUR]) expect(await code(as(p, (db) => unmarkedCostly(db)))).toBe("ERR_FORBIDDEN");
    expect((await as(BPH, (db) => unmarkedCostly(db))).items).toEqual([]);
    await as(PH, (db) => saveItem(db, key(), dear, { unit: "pcs", storage: "ruang", highValue: true, active: true }));
    expect((await as(PH, (db) => unmarkedCostly(db))).items.map((x) => x.item_id)).not.toContain(dear);
  });
});

describe("what makes a count wait (STOCK-13)", () => {
  it("1 of 60 fillers missing needs approval; the same shortage of an unmarked item does not; a surplus within the limit applies", async () => {
    const filler = await newItem("CT-FIL", "Filler HA", { highValue: true });
    const tox = await newItem("CT-TOX", "Toksin A", { toxin: true });
    const gauze = await newItem("CT-KAS", "Kasa");
    for (const i of [filler, tox, gauze]) await receive(i, "F-1", "60");
    const f = await counted(filler, "59");
    const t = await counted(tox, "59.9999");
    expect([f.state, t.state, (await counted(gauze, "59")).state]).toEqual(["pending_approval", "pending_approval", "applied"]);
    expect((await as(MGR, (db) => getCount(db, f.countId))).wait_codes).toEqual(["high_value"]);
    expect((await as(MGR, (db) => getCount(db, t.countId))).wait_codes).toEqual(["toxin"]);
    await as(MGR, async (db) => decideApproval(db, await approvalOf(f.countId), true));
    const toner = await newItem("CT-TNR", "Toner", { highValue: true });
    await receive(toner, "F-1", "100");
    expect((await counted(toner, "101")).state).toBe("applied"); // a surplus is no shortage
  });

  it("twice 1,5 % of one product in a calendar month waits the second time", async () => {
    const it1 = await newItem("CT-BLN", "Serum Bulanan");
    await receive(it1, "B-1", "1000");
    expect((await counted(it1, "985")).state).toBe("applied");
    const two = await counted(it1, "971");
    expect(two.state).toBe("pending_approval");
    expect((await as(MGR, (db) => getCount(db, two.countId))).wait_codes).toEqual(["month"]);
  });

  it("whoever counted never approves, also when someone else submitted; another manager may", async () => {
    const it1 = await newItem("CT-WHO", "Benang");
    await receive(it1, "W-1", "10");
    const { countId } = await as(PH, (db) => startCount(db, key(), false, [it1]));
    const line = (await as(PH, (db) => getCount(db, countId))).lines[0].id;
    await as(MGR, (db) => recordCount(db, key(), countId, line, "5"));
    await as(PH, (db) => noteCountLine(db, key(), countId, line, "Rusak di lemari"));
    await as(PH, (db) => submitCount(db, key(), countId, "Hitung bersama"));
    const ap = await approvalOf(countId);
    expect(await code(as(MGR, (db) => decideApproval(db, ap, true)))).toBe("ERR_FORBIDDEN");
    expect((await as(PH, (db) => getCount(db, countId))).state).toBe("pending_approval");
    expect(await as(MGR2, (db) => decideApproval(db, ap, true))).toBe("approved");
  });

  it("a blind count stays blind until the decision, for whoever started, counted or submitted it and every pharmacist; also after a cancellation", async () => {
    const it1 = await newItem("CT-BUTA", "Ampul Buta");
    await receive(it1, "BT-1", "50");
    const hidden = { hidden: true, wait_codes: null, lines: [{ system_qty: null, difference: null, counted_qty: 40 }] };
    const one = await counted(it1, "40", true);
    expect(one.state).toBe("pending_approval");
    for (const p of [PH, PH2]) expect(await as(p, (db) => getCount(db, one.countId))).toMatchObject(hidden);
    expect(await as(MGR, (db) => getCount(db, one.countId))).toMatchObject({ hidden: false, wait_codes: ["line", "month"], lines: [{ system_qty: 50, difference: -10 }] });
    expect(await as(PH, async (db) => approvalSubject(db, await approvalOf(one.countId)))).toMatchObject({ hidden: true, lines: [] });
    expect(await code(as(PH, (db) => countReport(db, one.countId)))).toBe("ERR_VERSION_CONFLICT");
    expect(await code(as(PH, (db) => noteCountLine(db, key(), one.countId, one.line, "Pecah")))).toBe("ERR_VERSION_CONFLICT");
    await as(OWN, async (db) => decideApproval(db, await approvalOf(one.countId), false, "Hitung ulang"));
    expect(await as(PH, (db) => getCount(db, one.countId))).toMatchObject({ hidden: false, state: "rejected", lines: [{ system_qty: 50, difference: -10 }] });
    await as(PH, (db) => noteCountLine(db, key(), one.countId, one.line, "Pecah saat dibuka")); // the reason follows the decision
    expect((await as(PH, (db) => countReport(db, one.countId))).lines).toMatchObject([{ note: "Pecah saat dibuka" }]);
    // the manager who counted blind does not see it either
    const two = await counted(it1, "41", true, MGR);
    expect(await as(MGR, (db) => getCount(db, two.countId))).toMatchObject({ hidden: true, lines: [{ system_qty: null, difference: null }] });
    await as(MGR, (db) => cancelCount(db, key(), two.countId));
    expect(await as(MGR, (db) => getCount(db, two.countId))).toMatchObject({ state: "cancelled", hidden: true, lines: [{ system_qty: null }] });
  });
});

describe("reasons per line, found stock and the report", () => {
  it("a reason per line: refused when too short, for another role, branch or clinic; a double click writes one", async () => {
    const it1 = await newItem("RP-KAS", "Kapas Steril");
    await receive(it1, "R-1", "20");
    const { countId } = await as(PH, (db) => startCount(db, key(), false, [it1]));
    const line = (await as(PH, (db) => getCount(db, countId))).lines[0].id;
    const note = (p: P, text = "Pecah", k = key()) => as(p, (db) => noteCountLine(db, k, countId, line, text));
    expect(await code(note(PH, "x"))).toBe("ERR_INVALID_INPUT");
    for (const p of [NUR, OWN, PU, DOC]) expect(await code(note(p)), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [PHB2, BPH, BMGR]) expect(await code(note(p)), p.role).toBe("ERR_NOT_FOUND");
    const k = key();
    expect([(await note(PH, "Pecah", k)).replayed, (await note(PH, "Pecah", k)).replayed]).toEqual([false, true]);
    expect((await h.admin.query(`select count(*)::int c from stock_count_line_notes where line_id = $1`, [line])).rows[0].c).toBe(1);
    expect(await code(h.admin.query(`update stock_count_line_notes set note = 'lain' where line_id = $1`, [line]))).toBe("raw:42501");
    expect((await as(PH, (db) => getCount(db, countId))).lines[0]).toMatchObject({ depot: expect.any(String), note: "Pecah" });
  });

  it("stock found while counting is a new batch that always waits; without a known source it is held, and only a pharmacist adds it", async () => {
    const it1 = await newItem("RP-FND", "Krim Temuan");
    await receive(it1, "OLD-1", "100");
    const { countId } = await as(MGR, (db) => startCount(db, key(), false, [it1]));
    const f = (x: Partial<FoundBatch> = {}): FoundBatch => ({ itemId: it1, batchNo: "NEW-1", expiry: day(90), depotId: null, counted: "2", note: "Di laci kedua", sourceKnown: true, ...x });
    const add = (p: P, x: FoundBatch, k = key()) => as(p, (db) => addFoundBatch(db, k, countId, x));
    expect(await code(add(MGR, f({ expiry: "" })))).toBe("ERR_INVALID_INPUT");
    expect(await code(add(MGR, f({ counted: "0" })))).toBe("ERR_INVALID_INPUT");
    expect(await code(add(MGR, f({ note: "" })))).toBe("ERR_INVALID_INPUT");
    expect(await code(add(MGR, f({ sourceKnown: false })))).toBe("ERR_INVALID_INPUT");
    expect(await code(add(MGR, f({ batchNo: "OLD-1", expiry: day(300) })))).toBe("ERR_VERSION_CONFLICT"); // already on the list
    for (const p of [NUR, OWN, PU]) expect(await code(add(p, f())), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [PHB2, BPH]) expect(await code(add(p, f())), p.role).toBe("ERR_NOT_FOUND");
    const k = key();
    const one = await add(MGR, f(), k);
    expect(await add(MGR, f(), k)).toEqual({ lineId: one.lineId, replayed: true });
    await add(PH, f({ batchNo: "NEW-2", sourceKnown: false }));
    expect((await h.admin.query(`select batch_no, state, quantity::int q from stock_batches where item_id = $1 and batch_no like 'NEW-%' order by 1`, [it1])).rows)
      .toEqual([{ batch_no: "NEW-1", state: "active", q: 0 }, { batch_no: "NEW-2", state: "quarantined", q: 0 }]);
    const old = (await as(MGR, (db) => getCount(db, countId))).lines.find((l) => l.batch_no === "OLD-1")!.id;
    await as(MGR, (db) => recordCount(db, key(), countId, old, "100"));
    expect((await as(MGR, (db) => submitCount(db, key(), countId, "Ada temuan"))).state).toBe("pending_approval");
    expect((await as(OWN, (db) => getCount(db, countId))).wait_codes).toEqual(["found", "month"]); // 4 found beside 100
    await as(OWN, async (db) => decideApproval(db, await approvalOf(countId), true));
    expect((await h.admin.query(`select batch_no, state, quantity::int q from stock_batches where item_id = $1 and batch_no like 'NEW-%' order by 1`, [it1])).rows)
      .toEqual([{ batch_no: "NEW-1", state: "active", q: 2 }, { batch_no: "NEW-2", state: "quarantined", q: 2 }]);
  });

  it("the report: who counted, the lines that differ with their reasons, and the shortages of three months per product; other branches and clinics read nothing", async () => {
    const it1 = await newItem("RP-LAP", "Masker Laporan");
    await receive(it1, "L-1", "1000");
    await counted(it1, "990");
    const two = await counted(it1, "900");
    await as(MGR, async (db) => decideApproval(db, await approvalOf(two.countId), true));
    const r = await as(PH, (db) => countReport(db, two.countId));
    const phName = (await h.admin.query(`select display_name from staff where id = $1`, [PH.staffId])).rows[0].display_name;
    expect(r).toMatchObject({ state: "applied", wait_codes: ["line", "month"], counted_by: [phName], lines_total: 1, lines: [{ system_qty: 990, counted_qty: 900, difference: -90, note: "Selisih uji" }] });
    expect(r.shortages.find((x) => x.item_id === it1)).toMatchObject({ quantity: 100, counts: 2 });
    expect(await code(as(NUR, (db) => countReport(db, two.countId)))).toBe("ERR_FORBIDDEN");
    for (const p of [PHB2, BPH, BOWN]) expect(await code(as(p, (db) => countReport(db, two.countId))), p.role).toBe("ERR_NOT_FOUND");
  });

  it("due to be counted: a toxin daily, high value weekly, the rest monthly (SET-27); nothing on the day it came in; a count clears it", async () => {
    const tox = await newItem("DU-TOX", "Toksin Harian", { toxin: true }); const hv = await newItem("DU-HV", "Filler Mingguan", { highValue: true }); const rest = await newItem("DU-LN", "Kasa Bulanan");
    for (const i of [tox, hv, rest]) await receive(i, "D-1", "10");
    const due = async () => Object.fromEntries((await as(PH, (db) => countDue(db, null))).items.filter((x) => [tox, hv, rest].includes(x.item_id)).map((x) => [x.item_id, [x.why, x.every, x.days_late]]));
    expect(await due()).toEqual({});
    await h.admin.query(`alter table stock_batches disable trigger stock_batches_guard`);
    await h.admin.query(`update stock_batches set received_at = received_at - interval '8 days' where item_id = any($1)`, [[tox, hv, rest]]);
    await h.admin.query(`alter table stock_batches enable always trigger stock_batches_guard`);
    expect(await due()).toEqual({ [tox]: ["toxin", "harian", 7], [hv]: ["high_value", "mingguan", 1] });
    const { countId } = await as(PH, (db) => startCount(db, key(), false, [tox]));
    await as(PH, (db) => getCount(db, countId).then((c) => recordCount(db, key(), countId, c.lines[0].id, "10")));
    await as(PH, (db) => submitCount(db, key(), countId, "Hitung harian"));
    expect(Object.keys(await due())).toEqual([hv]);
    expect(await code(as(NUR, (db) => countDue(db, null)))).toBe("ERR_FORBIDDEN");
    expect(await code(as(MGR, (db) => countDue(db, A.b2)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BOWN, (db) => countDue(db, A.b1)))).toBe("ERR_NOT_FOUND");
  });
});

describe("opening stock (STOCK-30)", () => {
  const open = (p: P, itemId: string, batchNo: string, branch: string | null = null) =>
    as(p, (db) => receiveCosted(db, key(), branch, { itemId, batchNo, expiry: day(300), quantity: "10", reason: "stok_awal", unitCost: 1_000 }));
  it("a second batch on day 1 is allowed, after the item moved it is refused, and the branch closes 30 days after its first entry", async () => {
    const it1 = await newItem("OP-1", "Gel Awal"); const it2 = await newItem("OP-2", "Gel Kedua");
    await open(PH, it1, "A-1");
    await open(PH, it1, "A-2");
    const b = (await h.admin.query(`select id from stock_batches where item_id = $1 and batch_no = 'A-1'`, [it1])).rows[0].id;
    await h.admin.query(`select stock_move_depot($1, $2, $3, 'adjust', -1, null, 'test', gen_random_uuid(), $4, 'pharmacist', null)`, [A.tenantId, b, G1, PH.staffId]);
    expect(await reason(open(PH, it1, "A-3"))).toBe("opening_item_moved");
    await open(PH, it2, "A-1"); // another product is still open
    await h.admin.query(`alter table stock_movements disable trigger stock_movements_guard`);
    await h.admin.query(`update stock_movements set created_at = created_at - interval '31 days' where id = (select min(id::text)::uuid from stock_movements where branch_id = $1 and reason = 'stok_awal' and source_kind = 'stock_receipt')`, [A.b1]);
    await h.admin.query(`alter table stock_movements enable always trigger stock_movements_guard`);
    expect(await reason(open(PH, it2, "A-2"))).toBe("opening_closed");
    await open(PHB2, it2, "A-1"); // the other branch has its own 30 days
    await h.admin.query(`alter table stock_movements disable trigger stock_movements_guard`);
    await h.admin.query(`update stock_movements set created_at = created_at + interval '31 days' where id = (select min(id::text)::uuid from stock_movements where branch_id = $1 and reason = 'stok_awal' and source_kind = 'stock_receipt')`, [A.b1]);
    await h.admin.query(`alter table stock_movements enable always trigger stock_movements_guard`);
  });

  it("the total per branch: the owner and finance only, their own clinic only", async () => {
    const mine = await as(OWN, (db) => openingTotals(db));
    expect(mine.map((x) => x.branch_id).sort()).toEqual([A.b1, A.b2].sort());
    expect(mine.find((x) => x.branch_id === A.b2)).toMatchObject({ items: 1, batches: 1, value: 10_000, uncosted: 0, closed: false });
    expect(await as(FIN, (db) => openingTotals(db))).toEqual(mine);
    for (const p of [PH, MGR, PU, NUR]) expect(await code(as(p, (db) => openingTotals(db))), p.role).toBe("ERR_FORBIDDEN");
    expect(await as(BOWN, (db) => openingTotals(db))).toEqual([]);
  });
});

describe("disposal papers (STOCK-18, STOCK-19)", () => {
  it("a high-value batch needs the owner; the papers follow the disposal; a correction is a new entry; the report prints it", async () => {
    const it1 = await newItem("DP-FIL", "Filler Musnah", { highValue: true });
    const b = await receive(it1, "DP-1", "5");
    await as(PH, (db) => holdBatch(db, key(), b, "quarantined", "Segel rusak"));
    const d = await as(PH, (db) => disposeBatch(db, key(), { batchId: b, quantity: "5", witnessId: NUR.staffId, reason: "Segel rusak" }));
    expect([d.state, d.level]).toEqual(["pending_approval", "second"]);
    const papers = (p: P, x: Partial<{ packagingDestroyed: boolean; handlerName: string | null; handoverNo: string | null }> = {}, k = key()) =>
      as(p, (db) => saveDisposalPapers(db, k, d.id, { packagingDestroyed: true, handlerName: "PT Limbah Medis", handoverNo: "ST-01", ...x }));
    expect(await code(papers(PH))).toBe("ERR_VERSION_CONFLICT"); // not carried out yet
    const ap = (await h.admin.query(`select approval_id from stock_disposals where id = $1`, [d.id])).rows[0].approval_id as string;
    await as(OWN, (db) => decideApproval(db, ap, true));
    expect(await code(papers(PH, { handoverNo: null }))).toBe("ERR_INVALID_INPUT");
    const k = key();
    expect([(await papers(PH, {}, k)).replayed, (await papers(PH, {}, k)).replayed]).toEqual([false, true]);
    await papers(PH, { handoverNo: "ST-02" });
    for (const p of [MGR, NUR, OWN]) expect(await code(papers(p)), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [PHB2, BPH]) expect(await code(papers(p)), p.role).toBe("ERR_NOT_FOUND");
    const r = await as(MGR, (db) => disposalReport(db, d.id));
    expect(r).toMatchObject({ state: "posted", batch_no: "DP-1", quantity: 5, papers: { packaging_destroyed: true, handover_no: "ST-02" }, can_write: false });
    expect([r.witness, r.approved_by].every(Boolean)).toBe(true);
    expect((await h.admin.query(`select count(*)::int c from stock_disposal_papers where disposal_id = $1`, [d.id])).rows[0].c).toBe(2);
    for (const p of [PHB2, BPH, BOWN]) expect(await code(as(p, (db) => disposalReport(db, d.id))), p.role).toBe("ERR_NOT_FOUND");
    expect(await code(as(NUR, (db) => disposalReport(db, d.id)))).toBe("ERR_FORBIDDEN");
  });
});

describe("an opened vial and a second patient (STOCK-07); cold returns (STOCK-27)", () => {
  async function issued(v: string, itemId: string, quantity: string) {
    const { requestId } = await as(NUR, (db) => requestMaterials(db, key(), { visitId: v, roomDepotId: ROOM, lines: [{ itemId, quantity }] }));
    await as(PH, (db) => issueMaterials(db, key(), requestId, { fromDepotId: G1 }));
    return requestId;
  }
  /** One patient had 40 of the opened vial; a second patient's request is issued. */
  async function shared(code_: string, use: "one" | "many" | "tool") {
    const item = await newItem(code_, `Vial ${use}`, { unit: "U", vialSize: "100", openedUseHours: 24, patientUse: use });
    const b = await receive(item, "V-1", "200");
    const r1 = await issued(await visit(A), item, "100");
    const { vialId } = await as(PH, (db) => openVialIn(db, key(), b, ROOM));
    await as(NUR, (db) => consumeMaterials(db, key(), r1, [{ itemId: item, quantity: "40" }]));
    const v2 = await visit(A);
    const r2 = await issued(v2, item, "100");
    const use2 = () => as(NUR, (db) => consumeMaterials(db, key(), r2, [{ itemId: item, quantity: "30" }]));
    return { item, vialId, r2, v2, use2 };
  }
  it("one patient: warned, refused, and allowed after the doctor's reason; the notice never names the first patient", async () => {
    const x = await shared("VL-ONE", "one");
    const n1 = await as(NUR, (db) => vialNotice(db, x.v2));
    expect(n1).toMatchObject([{ request_id: x.r2, vial_id: x.vialId, patient_use: "one", reason_given: false, can_reason: false }]);
    expect(JSON.stringify(n1)).not.toMatch(/Pasien|patient_id|RM-/);
    expect(await reason(x.use2())).toBe("vial_second_patient");
    const give = (p: P, text = "Dosis kecil, spuit baru", k = key()) => as(p, (db) => giveVialReason(db, k, x.r2, x.vialId, text));
    for (const p of [NUR, PH, MGR]) expect(await code(give(p)), p.role).toBe("ERR_FORBIDDEN");
    expect(await code(give(BDOC))).toBe("ERR_NOT_FOUND");
    expect(await code(give(DOC, "x"))).toBe("ERR_INVALID_INPUT");
    const k = key();
    expect([(await give(DOC, undefined, k)).replayed, (await give(DOC, undefined, k)).replayed]).toEqual([false, true]);
    expect((await as(DOC, (db) => vialNotice(db, x.v2)))[0]).toMatchObject({ reason_given: true, can_reason: false });
    await x.use2();
    expect(await code(as(BDOC, (db) => vialNotice(db, x.v2)))).toBe("ERR_NOT_FOUND");
  });
  it("a tool is never shared, not even with a reason; a vial for several patients is", async () => {
    const t = await shared("VL-TOOL", "tool");
    expect(await reason(t.use2())).toBe("tool_second_patient");
    expect(await reason(as(DOC, (db) => giveVialReason(db, key(), t.r2, t.vialId, "Alasan apa pun")))).toBe("tool_second_patient");
    const m = await shared("VL-MANY", "many");
    expect(await as(NUR, (db) => vialNotice(db, m.v2))).toEqual([]);
    await m.use2();
  });
  it("a cold material returns to stock only when it stayed cold; without that it is discarded", async () => {
    const item = await newItem("CD-1", "Serum Dingin", { storage: "dingin" });
    await receive(item, "CD-1", "20");
    const back = async () => {
      const r = await issued(await visit(A), item, "2");
      return (await as(NUR, (db) => proposeReturn(db, key(), r, { condition: "unopened", lines: [{ itemId: item, quantity: "2" }] }))).returnId;
    };
    const one = await back();
    expect(await reason(as(PH, (db) => decideReturn(db, key(), one, "usable", G1)))).toBe("cold_unconfirmed");
    await as(PH, (db) => decideReturn(db, key(), one, "usable", G1, true));
    expect((await h.admin.query(`select cold_confirmed from material_returns where id = $1`, [one])).rows[0].cold_confirmed).toBe(true);
    const two = await back();
    await as(PH, (db) => decideReturn(db, key(), two, "waste", null));
  });
});

// The review of b-stock-1 (migration 0230): what the first build let through.
describe("review: who sees and decides a blind count", () => {
  it("in Persetujuan too: whoever counted a line reads no system quantity and decides nothing; the requester reads it once decided", async () => {
    const it1 = await newItem("RV-APR", "Serum Persetujuan");
    await receive(it1, "AP-1", "80");
    const { countId } = await as(PH, (db) => startCount(db, key(), true, [it1]));
    const line = (await as(PH, (db) => getCount(db, countId))).lines[0].id;
    await as(MGR, (db) => recordCount(db, key(), countId, line, "60"));
    await as(PH, (db) => submitCount(db, key(), countId, "Hitung berdua"));
    const ap = await approvalOf(countId);
    const subject = (p: P) => as(p, (db) => approvalSubject(db, ap));
    for (const p of [MGR, PH]) {
      const s = await subject(p);
      expect(s, p.role).toMatchObject({ kind: "stock_count", blind: true, hidden: true, total: 1, lines: [] });
      expect(JSON.stringify(s), p.role).not.toMatch(/system_qty|counted_qty|value/);
    }
    expect(await subject(MGR)).toMatchObject({ counter: true });
    for (const p of [MGR2, OWN]) expect(await subject(p), p.role).toMatchObject({ hidden: false, counter: false, lines: [{ system_qty: 80, counted_qty: 60 }] });
    // a refusal by the counter would open the system quantity for a second try: neither answer is theirs
    for (const yes of [true, false]) expect(await code(as(MGR, (db) => decideApproval(db, ap, yes, "Hitung ulang")))).toBe("ERR_FORBIDDEN");
    expect((await as(PH, (db) => listCounts(db, null))).find((c) => c.id === countId)).toMatchObject({ hidden: true, exceeds: null });
    expect((await as(MGR2, (db) => listCounts(db, null))).find((c) => c.id === countId)).toMatchObject({ hidden: false, exceeds: true });
    expect(await as(MGR2, (db) => decideApproval(db, ap, true))).toBe("approved");
    for (const p of [MGR, PH]) expect(await subject(p), p.role).toMatchObject({ hidden: false, lines: [{ system_qty: 80, counted_qty: 60 }] });
  });

  it("a second person who corrects a line does not take the first counter off it", async () => {
    const it1 = await newItem("RV-TWO", "Benang Dua Orang");
    await receive(it1, "TW-1", "10");
    const { countId } = await as(PH, (db) => startCount(db, key(), true, [it1]));
    const line = (await as(PH, (db) => getCount(db, countId))).lines[0].id;
    await as(MGR, (db) => recordCount(db, key(), countId, line, "4"));
    await as(PH, (db) => recordCount(db, key(), countId, line, "5"));
    await as(PH, (db) => submitCount(db, key(), countId, "Hitung dua kali"));
    expect(await as(MGR, (db) => getCount(db, countId))).toMatchObject({ hidden: true, lines: [{ system_qty: null }] });
    expect(await code(as(MGR, async (db) => decideApproval(db, await approvalOf(countId), true)))).toBe("ERR_FORBIDDEN");
    await as(OWN, async (db) => decideApproval(db, await approvalOf(countId), true));
    const names = (await h.admin.query(`select display_name from staff where id = any($1) order by 1`, [[MGR.staffId, PH.staffId]])).rows.map((r) => r.display_name);
    expect((await as(OWN, (db) => countReport(db, countId))).counted_by.sort()).toEqual(names.sort());
  });

  it("a count from before 0217 that still waits: no counter and no cause are known, the requester stays blind and another person decides", async () => {
    const it1 = await newItem("RV-OLD", "Kasa Lama");
    await receive(it1, "LM-1", "30");
    const old = await counted(it1, "20", true);
    await h.admin.query(`alter table stock_count_lines disable trigger stock_count_lines_guard`);
    await h.admin.query(`alter table stock_counts disable trigger stock_counts_guard`);
    await h.admin.query(`update stock_count_lines set counted_by = null, counters = '{}' where count_id = $1`, [old.countId]);
    await h.admin.query(`update stock_counts set wait_codes = null where id = $1`, [old.countId]);
    await h.admin.query(`alter table stock_count_lines enable always trigger stock_count_lines_guard`);
    await h.admin.query(`alter table stock_counts enable always trigger stock_counts_guard`);
    expect(await as(PH, (db) => getCount(db, old.countId))).toMatchObject({ hidden: true, lines: [{ system_qty: null }] });
    expect(await as(MGR, (db) => getCount(db, old.countId))).toMatchObject({ hidden: false, wait_codes: null });
    expect(await as(MGR, async (db) => decideApproval(db, await approvalOf(old.countId), true))).toBe("approved");
    expect((await as(PH, (db) => countReport(db, old.countId))).counted_by).toEqual([]);
  });
});

describe("review: two at once, stale answers and odd values", () => {
  it("the same submit twice at once is one request; two people at once: the second is told the count was submitted", async () => {
    const it1 = await newItem("RV-DBL", "Kapas Ganda");
    await receive(it1, "GD-1", "40");
    const open = async () => {
      const { countId } = await as(PH, (db) => startCount(db, key(), true, [it1]));
      const line = (await as(PH, (db) => getCount(db, countId))).lines[0].id;
      await as(PH, (db) => recordCount(db, key(), countId, line, "10"));
      return countId;
    };
    const waiting = async (id: string) => (await h.admin.query(`select count(*)::int n from approvals where subject_id = $1`, [id])).rows[0].n;
    const one = await open(); const k = key();
    const same = await Promise.all([1, 2].map(() => as(PH, (db) => submitCount(db, k, one, "Dua ketukan"))));
    expect(same.map((x) => x.state)).toEqual(["pending_approval", "pending_approval"]);
    expect(same.filter((x) => x.replayed)).toHaveLength(1);
    expect(await waiting(one)).toBe(1);
    await as(PH, (db) => cancelCount(db, key(), one));
    const two = await open();
    expect((await Promise.all([PH, PH2].map((p) => code(as(p, (db) => submitCount(db, key(), two, "Dua orang")))))).sort()).toEqual(["ERR_VERSION_CONFLICT", "ok"]);
    expect(await waiting(two)).toBe(1);
    // two approvers at once: the stock changes once
    const asked = await approvalOf(two); // read once, before the race: the two approvers have a connection each, h.admin is one
    const both = await Promise.all([MGR, OWN].map((p) => code(as(p, (db) => decideApproval(db, asked, true)))));
    expect(both.sort()).toEqual(["ERR_VERSION_CONFLICT", "ok"]);
    expect((await h.admin.query(`select quantity::int q from stock_batches where item_id = $1`, [it1])).rows).toEqual([{ q: 10 }]);
  });

  it("zero is a count; a negative, a fifth decimal and an amount beyond the limit are refused and change nothing", async () => {
    const it1 = await newItem("RV-ZER", "Jarum Nol");
    await receive(it1, "NL-1", "5");
    const { countId } = await as(PH, (db) => startCount(db, key(), true, [it1]));
    const line = (await as(PH, (db) => getCount(db, countId))).lines[0].id;
    for (const q of ["-1", "1.00001", "1000000001", "NaN", "Infinity"])
      expect(await code(as(PH, (db) => db.query(`select stock_count_record($1, $2, $3::numeric)`, [countId, line, q]))), q).toBe("raw:22023");
    expect((await as(PH, (db) => getCount(db, countId))).lines[0].counted_qty).toBeNull();
    await as(PH, (db) => recordCount(db, key(), countId, line, "0"));
    expect((await as(PH, (db) => submitCount(db, key(), countId, "Rak kosong"))).state).toBe("pending_approval");
    await as(MGR, async (db) => decideApproval(db, await approvalOf(countId), true));
    expect((await h.admin.query(`select quantity::int q from stock_batches where item_id = $1`, [it1])).rows).toEqual([{ q: 0 }]);
  });

  it("found stock with an expiry that is no calendar date is refused by the database itself", async () => {
    const it1 = await newItem("RV-INF", "Krim Tanpa Batas");
    await receive(it1, "IF-1", "5");
    const { countId } = await as(PH, (db) => startCount(db, key(), true, [it1]));
    for (const expiry of ["infinity", "-infinity", "2026-02-30", "besok"])
      expect(await code(as(PH, (db) => addFoundBatch(db, key(), countId, { itemId: it1, batchNo: "IF-2", expiry, depotId: null, counted: "1", note: "Di laci", sourceKnown: true }))), expiry).toBe("ERR_INVALID_INPUT");
    expect((await h.admin.query(`select count(*)::int n from stock_batches where item_id = $1`, [it1])).rows[0].n).toBe(1);
  });

  it("a reason sent while a mark is added follows the same rule as when one is removed", async () => {
    const it1 = await newItem("RV-MRK", "Filler Tanda");
    const save = (markReason: string | null, highValue: boolean) => as(PH, (db) => saveItem(db, key(), it1, { unit: "pcs", storage: "ruang", highValue, active: true, markReason }));
    for (const why of ["x", "y".repeat(301)]) expect(await reason(save(why, true))).toBe("mark_reason");
    expect((await as(PH, (db) => getItem(db, it1, null))).marks).toEqual([]);
    await save("Harga naik", true);
    expect((await as(PH, (db) => getItem(db, it1, null))).marks).toMatchObject([{ mark: "high_value", active: true, reason: "Harga naik" }]);
  });

  it("an approval refused because the stock moved says so (its reason reaches the screen)", async () => {
    const it1 = await newItem("RV-MOV", "Kasa Bergerak");
    await receive(it1, "MV-1", "50");
    const c = await counted(it1, "10");
    await receive(it1, "MV-1", "5");
    expect(await reason(as(MGR, async (db) => decideApproval(db, await approvalOf(c.countId), true)))).toBe("stock moved since the count started");
    expect((await as(MGR, (db) => getCount(db, c.countId))).state).toBe("pending_approval");
  });
});

describe("many lines of a count saved at once (saveCountLines)", () => {
  // The way it was: every line its own commands. The set way must leave the same rows behind, in the same order.
  const oneByOne = async (db: pg.ClientBase, k: string, count: string, lines: CountLine[]) => {
    for (const l of lines) {
      if (l.counted !== undefined) await recordCount(db, `${k}:${l.lineId}`, count, l.lineId, l.counted);
      if (l.note !== undefined) await noteCountLine(db, `${k}:${l.lineId}:note`, count, l.lineId, l.note);
    }
  };
  let count: string; let ids: string[];
  const left = async (db: pg.ClientBase, k: string) => ({
    lines: (await db.query(`select id, counted_qty::text, counted_by, counters, counted_at is not null as at from stock_count_lines where count_id = $1 order by id`, [count])).rows,
    notes: (await db.query(`select line_id, note, by, "as" from stock_count_line_notes where count_id = $1 order by id`, [count])).rows,
    audit: (await db.query(`select to_jsonb(a) - '{id,seq,at,correlation_id,prev_hash,hash}'::text[] as r from audit_events a where a.tenant_id = $1 and a.object_id::text = $2 order by a.seq`, [A.tenantId, count])).rows,
    keys: (await db.query(`select r.command, r.key, r.fingerprint, r.staff_id, r.status, r.error_code, r.completed_at is not null as done,
        case when r.command = 'stock_count_line_note' then (select to_jsonb(x.line_id::text || x.note) from stock_count_line_notes x where to_jsonb(x.id::text) = r.result) else r.result end as result
      from idempotency_records r where r.key like $1 || '%' order by r.key`, [k])).rows,
  });
  // As the owner of the database (it reads every row) in the pharmacist's context, and taken back.
  const tried = async (fn: typeof oneByOne, k: string, lines: CountLine[]) => {
    let seen: Awaited<ReturnType<typeof left>> | undefined;
    await withTenantContext(owner, await resolveContext(app, PH.acc, { tenantId: PH.tenantId, actingRole: PH.role, activeBranchId: PH.branch }), async (db) => {
      await fn(db, k, count, lines);
      seen = await left(db, k);
      throw new Error("taken back");
    }).catch((e: Error) => { if (e.message !== "taken back") throw e; });
    return seen!;
  };
  beforeAll(async () => {
    const items: string[] = [];
    for (let i = 0; i < 4; i++) { items.push(await newItem(`SET-${i}`, `Barang Sekaligus ${i}`)); await receive(items[i], `SQ-${i}`, "10"); }
    count = (await as(PH, (db) => startCount(db, key(), false, items))).countId;
    ids = (await as(PH, (db) => getCount(db, count))).lines.map((l) => l.id);
  });

  it("leaves the same counts, reasons, audit rows and command records as line by line", async () => {
    const k = key();
    const lines: CountLine[] = [{ lineId: ids[2], counted: "9.5", note: "Pecah satu" }, { lineId: ids[0], counted: "10" }, { lineId: ids[3], note: "  Rak bawah  " }, { lineId: ids[1], counted: "0", note: "Hilang semua" }];
    const [old, now] = [await tried(oneByOne, k, lines), await tried(saveCountLines, k, lines)];
    expect(old.keys).toHaveLength(6);
    expect(old.notes.map((x) => x.line_id)).toEqual([ids[2], ids[3], ids[1]]);
    expect(old.audit).toHaveLength(4); // the start and three reasons
    expect(now).toEqual(old);
  });

  it("a second sending writes nothing twice, takes a line added since, and refuses another number under the same key", async () => {
    const k = key();
    const first: CountLine[] = [{ lineId: ids[0], counted: "9", note: "Kurang satu" }, { lineId: ids[1], counted: "8", note: "Kurang dua" }];
    const save = (lines: CountLine[], p = PH) => as(p, (db) => saveCountLines(db, k, count, lines));
    const notes = async () => (await h.admin.query(`select count(*)::int c from stock_count_line_notes where count_id = $1`, [count])).rows[0].c;
    await save(first);
    await save(first);
    expect(await notes()).toBe(2);
    await save([...first, { lineId: ids[2], counted: "7" }]);
    expect(await notes()).toBe(2);
    expect(await code(save([{ ...first[0], counted: "5" }, first[1]]))).toBe("ERR_IDEMPOTENCY_CONFLICT");
    expect(await code(save(first, PH2))).toBe("ERR_IDEMPOTENCY_CONFLICT");
    const got = new Map((await as(PH, (db) => getCount(db, count))).lines.map((l) => [l.id, l.counted_qty]));
    expect(ids.slice(0, 3).map((x) => Number(got.get(x)))).toEqual([9, 8, 7]);
  });

  it("one refused line refuses all, with the answer line by line gives; another branch, clinic and role are refused", async () => {
    const lines: CountLine[] = [{ lineId: ids[3], counted: "6" }, { lineId: key(), counted: "1" }];
    const answer = (fn: typeof oneByOne, p: P, l = lines) => as(p, (db) => fn(db, key(), count, l)).then(() => "ok", (e) => `${e.constructor.name} ${e.code} ${e.reason}`);
    for (const [p, l] of [[PH, lines], [PHB2, lines], [BPH, lines], [NUR, lines], [PH, [{ lineId: ids[3], counted: "6" }, { lineId: ids[2], note: "x" }]]] as [P, CountLine[]][]) {
      const old = await answer(oneByOne, p, l);
      expect(old).toMatch(/ERR_/);
      expect(await answer(saveCountLines, p, l)).toBe(old);
    }
    expect((await as(PH, (db) => getCount(db, count))).lines.find((l) => l.id === ids[3])!.counted_qty).toBeNull();
    await as(PH, (db) => submitCount(db, key(), count, "Hitung uji").catch(() => cancelCount(db, key(), count)));
  });
});

it("after everything above every batch still equals the sum of its holdings and its last movement", invariant);
