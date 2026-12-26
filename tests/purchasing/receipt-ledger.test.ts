// b-stock-2 (N09): the ledger of Koreksi Penerimaan (0234 and the migration after it) and of an invoice above its receipts. A reversed receipt
// gives back inventory and GRNI, once, also when the correction is consumed first or twice; an invoice Rp100.000 above the receipts posts the
// difference and balances; GL inventory stays equal to the stock valuation. Synthetic data on a local database (MIG-2).
import type pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { publish } from "../../src/modules/catalog/catalog";
import { saveItem } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { recordInvoice } from "../../src/modules/purchasing/payables/payables";
import { reverseReceipt, submitReceipt } from "../../src/modules/purchasing/rules/rules";
import { saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { runOutboxBatch } from "../../src/workers/outbox";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { wibDay as day } from "../support/dates";

process.env.DEPLOY_ENV = "local";
let h: Harness; let app: pg.Pool; let worker: pg.Pool; let owner: pg.Pool; let n = 0;
let t: string; let branch: string; let item: string; let supplier: string;
const acc = new Map<Role, string>();
const key = () => crypto.randomUUID();
const as = async <R>(role: Role, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, acc.get(role)!, { tenantId: t, actingRole: role, activeBranchId: role === "pharmacist" ? branch : undefined }), fn);
beforeAll(async () => {
  h = await createHarness();
  const url = async () => h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  app = await openAppPool({ connectionString: await url(), max: 4 });
  worker = await openAppPool({ connectionString: await url(), max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Jurnal Sintetis', 'emkm')`, [t]);
  branch = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'J1', 'J1', 'Asia/Jakarta') returning id`, [t])).rows[0].id;
  for (const role of ["owner", "purchasing", "pharmacist"] as Role[]) {
    const a = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`jrn${++n}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(owner, { tenantId: t, accountId: a, displayName: `Staf ${role}` });
    const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
    if (role === "pharmacist") await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: branch });
    acc.set(role, a);
  }
  const cat = (await as("owner", (db) => publish(db, { kind: "material", code: "JR-1" }, { name: "Kasa Uji", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
  item = (await as("pharmacist", (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "btl", storage: "ruang", highValue: false, active: true } as never))).itemId;
  supplier = (await as("purchasing", (db) => saveSupplier(db, key(), null, { name: "PT Umum Uji" }))).supplierId;
}, 300_000);
afterAll(async () => { await app?.end(); await worker?.end(); await owner?.end(); await h?.close(); });

async function drain() {
  for (let i = 0; i < 20; i++) {
    const [r] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "bstock2", limit: 200, leaseSeconds: 5 });
    expect(r.failed).toBe(0);
    if (r.done + r.skipped === 0) return;
  }
}
const journal = async (k: string) => (await h.admin.query(`select a.key, l.debit::int d, l.credit::int c from journal_entries e join journal_lines l on l.entry_id = e.id
  join ledger_accounts a on a.id = l.account_id where e.posting_key = $1 order by a.key`, [k])).rows.map((x) => [x.key, x.d, x.c]);
const balance = async (account: string) => Number((await h.admin.query(`select coalesce(sum(l.debit - l.credit), 0) s from journal_lines l join ledger_accounts a on a.id = l.account_id
  where a.tenant_id = $1 and a.key = $2`, [t, account])).rows[0].s);
const stockValue = async () => Number((await h.admin.query(`select coalesce(sum(value), 0) v from stock_costs where tenant_id = $1`, [t])).rows[0].v);
const receive = (quantity: string, unitCost: number) => as("purchasing", (db) => submitReceipt(db, key(), branch, { supplierId: supplier, lines: [{ itemId: item, batchNo: `J${++n}`, expiry: day(400), quantity, unitCost }] })).then((r) => r.receiptId!);

it("a corrected receipt gives back inventory and the debt, once; also when both are consumed late", async () => {
  await receive("10", 5_000);
  await drain();
  const wrong = await receive("3", 7_000);
  await drain();
  expect(await balance("grni")).toBe(-71_000);
  await as("purchasing", (db) => reverseReceipt(db, key(), wrong, "Salah jumlah"));
  await drain();
  expect(await journal(`goods_receipt_reversed:${wrong}`)).toEqual([["grni", 21_000, 0], ["inventory", 0, 21_000]]);
  expect([await balance("grni"), await balance("inventory"), await stockValue()]).toEqual([-50_000, 50_000, 50_000]);
  // the correction alone posts the receipt first, and a second delivery of either event posts nothing more
  const late = await receive("2", 9_000);
  await as("purchasing", (db) => reverseReceipt(db, key(), late, "Salah barang"));
  const events = (await h.admin.query(`select id, type from domain_events where aggregate_id = $1 order by type desc`, [late])).rows as { id: string; type: string }[];
  const post = (id: string) => as("owner", (db) => db.query(`select ledger_post_event($1)`, [id]));
  for (const type of ["GoodsReceiptReversed", "GoodsReceived", "GoodsReceiptReversed"]) await post(events.find((e) => e.type === type)!.id);
  await drain();
  expect((await h.admin.query(`select count(*)::int c from journal_entries where source_id = $1`, [late])).rows[0].c).toBe(2);
  expect([await balance("grni"), await balance("inventory"), await stockValue()]).toEqual([-50_000, 50_000, 50_000]);
});

it("an invoice Rp100.000 above its receipt posts the difference and balances", async () => {
  const r = await receive("4", 100_000);
  const line = (await h.admin.query(`select id from supplier_receipts where source_id = $1`, [r])).rows[0].id as string;
  const { invoiceId } = await as("purchasing", (db) => recordInvoice(db, key(), branch, { supplierId: supplier, number: "J-1", invoiceDate: day(0), lines: [{ receiptId: line, amount: 500_000 }] }));
  await drain();
  expect(await journal(`supplier_invoice:${invoiceId}`)).toEqual([["accounts_payable", 0, 500_000], ["grni", 400_000, 0], ["purchase_price_variance", 100_000, 0]]);
  expect([await balance("grni"), await balance("inventory")]).toEqual([-50_000, await stockValue()]);
});

it("a correction after its month was closed posts into the next open month and leaves the closed one alone", async () => {
  const wrong = await receive("2", 3_000);
  await drain();
  const month = day(0).slice(0, 7);
  const before = [await balance("grni"), await balance("inventory")];
  const inMonth = async () => (await h.admin.query(`select count(*)::int c from journal_entries where tenant_id = $1 and period = $2`, [t, month])).rows[0].c as number;
  const closed = await inMonth();
  await h.admin.query(`insert into ledger_periods (tenant_id, period, locked_by, command_key) select $1, $2, s.id, 'lock-' || gen_random_uuid() from staff s where s.tenant_id = $1 limit 1`, [t, month]);
  await as("purchasing", (db) => reverseReceipt(db, key(), wrong, "Baru ketahuan"));
  await drain();
  const e = (await h.admin.query(`select period, original_period from journal_entries where posting_key = $1`, [`goods_receipt_reversed:${wrong}`])).rows[0];
  expect(e.original_period).toBe(month);
  expect(e.period > month).toBe(true);
  expect(await inMonth()).toBe(closed);
  expect([await balance("grni") - before[0], await balance("inventory") - before[1]]).toEqual([6_000, -6_000]);
});
