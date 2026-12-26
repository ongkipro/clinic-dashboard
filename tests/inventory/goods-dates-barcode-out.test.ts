// 0388 (g-goods): how long a registration number holds, the barcode of an item, and goods that broke or that the clinic used itself. Wrong role, wrong branch, another
// clinic and a double click on every new command and reader. Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { kasirCounterItems } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import { runStockAlertScan } from "../../src/modules/inventory/alerts/alerts";
import { listProfiles, setPharmacyRules, setProfile } from "../../src/modules/inventory/groups";
import { outOptions, type OutReason, takeOut } from "../../src/modules/inventory/outs";
import { itemCodes, registrationDates, setEndedStop } from "../../src/modules/inventory/registration";
import { type ItemInput, holdBatch, receiveStock, saveItem, stockCard } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { receiveFromSupplier, saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { runOutboxBatch } from "../../src/workers/outbox";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";

let h: Harness; let app: pg.Pool; let owner: pg.Pool; let worker: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "finance", "admin_pusat", "purchasing", "auditor"];
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Barang Keluar', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("GD1"), b2: await br("GD2") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`goods${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Barang ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const wide = WIDE.includes(role);
  if (!wide) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: wide ? undefined : branch };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const key = () => crypto.randomUUID();
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? ""}:${e.message}`));
const code = async (x: Promise<unknown>) => (await why(x)).split(":")[0];
const day = (d: number) => new Date(Date.now() + d * 86_400_000 + 7 * 3_600_000).toISOString().slice(0, 10);

let A: T; let B: T; let OWN: P; let PH: P; let PHB2: P; let PUR: P; let MGR: P; let FO: P; let NUR: P; let BPH: P; let BOWN: P; let SUP: string; let G1: string;
type Item = { cat: string; id: string; batch: string };
let cream: Item; let cotton: Item; let drug: Item; let gold: Item; let uncosted: Item;
const base = (i: Partial<ItemInput> = {}): ItemInput => ({ unit: "pcs", storage: "ruang", highValue: false, active: true, ...i });
const save = (p: P, it: Item, i: Partial<ItemInput>) => as(p, (db) => saveItem(db, key(), it.id, base(i)));
async function item(kind: "product" | "material", c: string, i: Partial<ItemInput>, cost: number | null): Promise<Item> {
  const v = await as(OWN, (db) => publish(db, { kind, code: c }, { name: `Barang ${c}`, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 100_000 } as never, "Uji"));
  const id = (await as(PH, (db) => saveItem(db, key(), null, base({ catalogItemId: v.itemId, ...i })))).itemId;
  if (cost === null) return { cat: v.itemId, id, batch: (await as(PH, (db) => receiveStock(db, key(), null, { itemId: id, batchNo: `${c}-1`, expiry: day(300), quantity: "50", reason: "stok_awal" }))).batchId };
  const got = await as(PUR, (db) => receiveFromSupplier(db, key(), A.b1, { supplierId: SUP, itemId: id, batchNo: `${c}-1`, expiry: day(300), quantity: "50", unitCost: cost, reason: "penerimaan" }));
  return { cat: v.itemId, id, batch: (await h.admin.query(`select batch_id from supplier_receipts where id = $1`, [got.receiptId])).rows[0].batch_id as string };
}
const held = async (b: string) => Number((await h.admin.query(`select quantity from stock_batches where id = $1`, [b])).rows[0].quantity);

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  worker = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); PH = await person(A, "pharmacist"); PHB2 = await person(A, "pharmacist", A.b2); PUR = await person(A, "purchasing"); MGR = await person(A, "manager");
  FO = await person(A, "fo_cashier"); NUR = await person(A, "nurse"); BPH = await person(B, "pharmacist"); BOWN = await person(B, "owner");
  SUP = (await as(PUR, (db) => saveSupplier(db, key(), null, { name: "PT Pemasok Barang" }))).supplierId;
  G1 = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [A.b1])).rows[0].id;
  cream = await item("product", "GD-CRM", { registrationNo: "NA18240100001" }, 10_000);
  cotton = await item("material", "GD-KPS", {}, 500);
  drug = await item("product", "GD-OBT", { registrationNo: "DKL1234567890A1" }, 10_000);
  gold = await item("product", "GD-MHL", { registrationNo: "NA18240100009", highValue: true }, 10_000);
  uncosted = await item("material", "GD-AWL", {}, null);
}, 300_000);
afterAll(async () => { await app?.end(); await worker?.end(); await owner?.end(); await h?.close(); });

describe("how long a registration number holds", () => {
  const number = { registrationNo: "NA18240100001" };
  const row = async () => (await as(PH, (db) => listProfiles(db))).rows.find((r) => r.item_id === cream.id)!;

  it("the dates are kept, stay when left out, go with a number that is taken away or changed, and refuse nonsense", async () => {
    await save(PUR, cream, { ...number, registrationUntil: day(60), registrationCheckedOn: day(0) });
    expect(await row()).toMatchObject({ registration_until: day(60), registration_checked_on: day(0), registration_days: 60, incomplete: "group" });
    await save(PUR, cream, number);
    expect((await row()).registration_until).toBe(day(60));
    await save(PH, cream, { registrationNo: "NA18240100002" });
    expect(await row()).toMatchObject({ registration_until: null, registration_checked_on: null });
    for (const x of [{ registrationUntil: "kapan" }, { registrationUntil: "2199-01-01" }, { registrationCheckedOn: day(1) }]) expect(await why(save(PH, cream, { ...number, ...x }))).toBe("ERR_INVALID_INPUT:registration_date");
    await save(PH, cream, { registrationNo: null, registrationUntil: day(5) });
    expect((await row()).registration_until).toBeNull();
    await save(PH, cream, { ...number, registrationUntil: day(60) });
  });
  it("Peringatan Stok lists what ends within 90 days, with the stock of the branch, for the stock readers of this clinic", async () => {
    expect(await as(PH, (db) => registrationDates(db, null))).toMatchObject([{ item_id: cream.id, until: day(60), days_left: 60, quantity: 50 }]);
    expect(await as(OWN, (db) => registrationDates(db, A.b2))).toMatchObject([{ item_id: cream.id, quantity: 0 }]);
    expect(await as(BOWN, (db) => registrationDates(db, null))).toEqual([]);
    expect(await code(as(BOWN, (db) => registrationDates(db, A.b1)))).toBe("ERR_NOT_FOUND");
    for (const p of [FO, NUR]) expect(await code(as(p, (db) => registrationDates(db, null)))).toBe("ERR_FORBIDDEN");
    expect((await as(BPH, (db) => itemCodes(db))).until).toEqual({});
  });
  it("tells once at 90 days, once at 30, once after the end, where the item lies; a new date settles the old notices", async () => {
    const told = async () => (await h.admin.query(`select recipient_role r, branch_id b, settled_at is not null s from notifications where type = 'stock_registration' and subject_id = $1 order by created_at, recipient_role`, [cream.id])).rows;
    const at = (d: number) => `${day(d)}T03:00:00Z`;
    for (const d of [-40, -40, -31]) await runStockAlertScan(worker, at(d));
    expect(await told()).toEqual([]); // more than 90 days before
    await runStockAlertScan(worker, at(-10)); await runStockAlertScan(worker, at(0));
    expect(await told()).toEqual([{ r: "pharmacist", b: A.b1, s: false }, { r: "purchasing", b: A.b1, s: false }]);
    await runStockAlertScan(worker, at(31)); await runStockAlertScan(worker, at(60));
    expect(await told()).toHaveLength(4);
    await runStockAlertScan(worker, at(61)); await runStockAlertScan(worker, at(90));
    expect(await told()).toHaveLength(6);
    await save(PH, cream, { ...number, registrationUntil: day(900) });
    expect((await told()).every((x) => x.s)).toBe(true);
    expect(await why(as(OWN, (db) => db.query(`select stock_registration_scan_tenant($1)`, [A.tenantId])))).toContain("raw:42501");
  });
  it("an ended number only warns; stopping the sale is the pharmacist's own choice, off at first, and starts with the pharmacy rules", async () => {
    const seen = async () => (await as(FO, (db) => kasirCounterItems(db, A.b1, "GD-CRM"))).map((x) => x.ended);
    await save(PH, cream, { ...number, registrationUntil: day(0) });
    expect(await seen()).toEqual([null]); // the last day still counts
    await save(PH, cream, { ...number, registrationUntil: day(-1) });
    await as(PH, (db) => setProfile(db, key(), cream.id, { group: "cosmetic" }));
    await as(PH, (db) => setPharmacyRules(db, key(), day(0)));
    expect(await seen()).toEqual([day(-1)]);
    expect((await as(OWN, (db) => listProfiles(db))).ended_stop).toBeNull();
    for (const p of [OWN, PUR, MGR, FO]) expect(await code(as(p, (db) => setEndedStop(db, key(), true))), p.role).toBe("ERR_FORBIDDEN");
    const k = key();
    const first = await as(PH, (db) => setEndedStop(db, k, true));
    expect(await as(PH, (db) => setEndedStop(db, k, true))).toEqual({ id: first.id, replayed: true });
    expect(await why(as(PHB2, (db) => setEndedStop(db, key(), true)))).toBe("ERR_VERSION_CONFLICT:choice_same");
    expect(await seen()).toEqual([]);
    expect((await row()).incomplete).toBe("ended");
    expect((await as(BPH, (db) => listProfiles(db))).ended_stop).toBeNull();
    expect(await why(save(PUR, cream, { ...number, registrationUntil: day(500) }))).toBe("ERR_FORBIDDEN:pharmacist_date");
    await save(PUR, cream, { ...number, registrationUntil: day(-1) }); // the same date is no change
    await as(PH, (db) => setEndedStop(db, key(), false));
    expect(await seen()).toEqual([day(-1)]);
    expect(await code(h.admin.query(`delete from registration_end_choices where tenant_id = $1`, [A.tenantId]))).toBe("raw");
  });
});

describe("the barcode of an item", () => {
  it("is found whole at the counter, unique in the clinic, changeable, and may be the same in another clinic", async () => {
    const number = { registrationNo: "NA18240100001" };
    await save(PUR, cream, { ...number, barcode: " 8991234567890 " });
    const find = async (q: string) => (await as(FO, (db) => kasirCounterItems(db, A.b1, q))).map((x) => [x.item_id, x.barcode]);
    expect(await find("8991234567890")).toEqual([[cream.cat, "8991234567890"]]);
    expect(await find("899123456789")).toEqual([]); // a part of it is another product
    expect((await as(PH, (db) => itemCodes(db))).barcode).toEqual({ [cream.id]: "8991234567890" });
    expect((await as(BPH, (db) => itemCodes(db))).barcode).toEqual({});
    expect(await why(save(PH, cotton, { barcode: "8991234567890" }))).toBe("ERR_INVALID_INPUT:barcode_used");
    const v = await as(OWN, (db) => publish(db, { kind: "material", code: "GD-BRU" }, { name: "Barang Baru", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Uji"));
    expect(await why(as(PH, (db) => saveItem(db, key(), null, base({ catalogItemId: v.itemId, barcode: "8991234567890" }))))).toBe("ERR_INVALID_INPUT:barcode_used");
    for (const barcode of ["123", "89 91", "a".repeat(49)]) expect(await why(save(PH, cotton, { barcode })), barcode).toBe("ERR_INVALID_INPUT:barcode");
    await save(PH, cream, number); // left out: unchanged
    expect(await find("8991234567890")).toHaveLength(1);
    await save(PH, cream, { ...number, barcode: "gd-abc" });
    expect(await find("GD-ABC")).toEqual([[cream.cat, "GD-ABC"]]);
    await save(PH, cream, { ...number, barcode: null });
    await save(PH, cotton, { barcode: "8991234567890" });
    const w = await as(BOWN, (db) => publish(db, { kind: "material", code: "GD-KPS" }, { name: "Kapas", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Uji"));
    expect(await code(as(BPH, (db) => saveItem(db, key(), null, base({ catalogItemId: w.itemId, barcode: "8991234567890" }))))).toBe("ok");
  });
});

describe("goods that broke or that the clinic used itself", () => {
  const out = (it: Item, quantity = "1", reason: OutReason = "broken", note: string | null = null) => ({ batchId: it.batch, depotId: G1, quantity, reason, note });

  it("leave the shelf once, with the reason on the stock card and one entry in the books", async () => {
    const before = await held(cream.batch);
    const k = key();
    const a = await as(PH, (db) => takeOut(db, k, out(cream, "2", "broken", "Jatuh di gudang")));
    expect(await as(PH, (db) => takeOut(db, k, out(cream, "2", "broken", "Jatuh di gudang")))).toEqual({ outId: a.outId, replayed: true });
    await as(PH, (db) => takeOut(db, key(), out(cotton, "3", "clinic_use")));
    expect([await held(cream.batch), await held(cotton.batch)]).toEqual([before - 2, 47]);
    expect((await as(PH, (db) => stockCard(db, cream.id, null)))[0]).toMatchObject({ kind: "waste", quantity: -2, reason: "Rusak atau pecah: Jatuh di gudang", source_kind: "stock_out" });
    expect((await as(PH, (db) => stockCard(db, cotton.id, null)))[0].reason).toBe("Dipakai klinik");
    for (let i = 0; i < 30; i++) {
      const [r] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "goods", limit: 200, leaseSeconds: 5 });
      expect(r.failed).toBe(0);
      if (r.done + r.skipped === 0) break;
    }
    const lines = (await h.admin.query(`select a.key k, l.debit::int d, l.credit::int c from journal_entries e join journal_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id
      where e.source_kind = 'stock_out' and e.source_id = $1 order by a.key`, [a.outId])).rows;
    expect(lines).toEqual([{ k: "inventory", d: 0, c: 20_000 }, { k: "waste_expense", d: 20_000, c: 0 }]);
    expect(await code(h.admin.query(`delete from stock_outs where id = $1`, [a.outId]))).toBe("raw");
  });
  it("only by the pharmacist of the branch; medicine, high value, held goods, unknown value and amounts over the limit take another way", async () => {
    for (const p of [OWN, PUR, MGR, FO, NUR]) expect(await code(as(p, (db) => takeOut(db, key(), out(cream)))), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [PHB2, BPH]) expect(await code(as(p, (db) => takeOut(db, key(), out(cream))))).toBe("ERR_NOT_FOUND");
    for (const it of [drug, gold]) expect(await why(as(PH, (db) => takeOut(db, key(), out(it))))).toBe("ERR_INVALID_INPUT:out_not_allowed");
    expect(await why(as(PH, (db) => takeOut(db, key(), out(uncosted))))).toBe("ERR_INVALID_INPUT:out_uncosted");
    for (const q of ["0", "-1", "1001", "0.00001"]) expect(await code(as(PH, (db) => takeOut(db, key(), out(cream, q)))), q).toBe("ERR_INVALID_INPUT");
    expect(await code(as(PH, (db) => takeOut(db, key(), out(cream, "1", "lost" as OutReason))))).toBe("ERR_INVALID_INPUT");
    expect(await code(as(PH, (db) => takeOut(db, key(), out(cream, "49"))))).toBe("ERR_STOCK_INSUFFICIENT");
    const dear = await item("product", "GD-MHX", { registrationNo: "NA18240100011" }, 5_000_000);
    expect(await why(as(PH, (db) => takeOut(db, key(), out(dear, "10"))))).toBe("ERR_INVALID_INPUT:out_value");
    await as(PH, (db) => holdBatch(db, key(), cotton.batch, "quarantined", "Kemasan basah"));
    expect(await code(as(PH, (db) => takeOut(db, key(), out(cotton))))).toBe("ERR_STOCK_UNFIT");
  });
  it("two at once cannot take the same last units", async () => {
    const x = await item("material", "GD-DUA", {}, 100);
    expect((await Promise.all([1, 2].map(() => code(as(PH, (db) => takeOut(db, key(), out(x, "30"))))))).sort()).toEqual(["ERR_STOCK_INSUFFICIENT", "ok"]);
  });
  it("the form gets the fit batches of the own branch; nobody else gets a form", async () => {
    expect(await as(PH, (db) => outOptions(db, cream.id))).toMatchObject({ allowed: true, batches: [{ batch_id: cream.batch, depot_id: G1, held: 48 }] });
    expect(await as(PH, (db) => outOptions(db, drug.id))).toMatchObject({ allowed: false });
    expect(await as(PH, (db) => outOptions(db, cotton.id))).toMatchObject({ allowed: true, batches: [] }); // held
    expect((await as(PHB2, (db) => outOptions(db, cream.id)))!.batches).toEqual([]);
    for (const p of [OWN, MGR]) expect(await as(p, (db) => outOptions(db, cream.id))).toBeNull();
    expect(await code(as(BPH, (db) => outOptions(db, cream.id)))).toBe("ERR_NOT_FOUND");
    expect(await code(as(FO, (db) => outOptions(db, cream.id)))).toBe("ERR_FORBIDDEN");
  });
});
