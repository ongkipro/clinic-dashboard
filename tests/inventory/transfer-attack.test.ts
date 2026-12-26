// Attacks on 0247 (P15) and the repairs of 0251: goods found after the depot was closed, one costly unit or many small losses that one manager writes off
// alone, a held batch at the sender, two people at once, a request taken back, a closed month, a transfer from before 0247, and dates near midnight.
// Synthetic data on a local database (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { cancelApproval, decideApproval } from "../../src/modules/approvals/approvals";
import { publish } from "../../src/modules/catalog/catalog";
import { cancelTransfer, createDepot, sendToBranch, transferBetweenDepots, updateDepot } from "../../src/modules/inventory/depots/depots";
import { holdBatch, saveItem } from "../../src/modules/inventory/stock";
import { branchDays, decideDifference, moveLoss, noteRequest, openTransfers, receiveChecked, releaseDamaged, transferCase, type TransferCheck } from "../../src/modules/inventory/transfers/transfers";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { receiveFromSupplier, saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { runOutboxBatch } from "../../src/workers/outbox";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { wibDay } from "../support/dates";

process.env.DEPLOY_ENV = "local";

let h: Harness; let app: pg.Pool; let owner: pg.Pool; let worker: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Serangan Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("K1"), b2: await br("K2") };
}
async function person(t: T, role: Role, branch?: string): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`kra${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Serangan ${n}` });
  const at = TENANT_WIDE.includes(role) ? undefined : branch ?? t.b1;
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (at) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: at });
  return { acc, staffId, tenantId: t.tenantId, role, branch: at };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? [e.code, (e as { reason?: string }).reason].filter(Boolean).join(": ") : `raw:${e.code ?? e.message}`));
const key = () => crypto.randomUUID();
const one = async (sql: string, a: unknown[] = []) => (await h.admin.query(sql, a)).rows[0];
const PNG = { name: "paket.png", content: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("foto sintetis")]) };

let A: T;
let OWN: P; let MGR: P; let MGR1: P; let PH: P; let PHB: P; let PU: P;
let SUP: string;

const bought = async (itemId: string, batchNo: string, quantity: string, unitCost: number) => {
  const { receiptId } = await as(PH, (db) => receiveFromSupplier(db, key(), null, { supplierId: SUP, itemId, batchNo, expiry: wibDay(400), quantity, unitCost, reason: "penerimaan" }));
  return (await one(`select batch_id from supplier_receipts where id = $1`, [receiptId])).batch_id as string;
};
const gudang = async (b: string) => (await one(`select id from depots where branch_id = $1 and is_default`, [b])).id as string;
const send = async (batchId: string, quantity: string, by = PH) =>
  (await as(by, async (db) => sendToBranch(db, key(), { fromDepotId: await gudang(A.b1), toBranchId: A.b2, lines: [{ batchId, quantity }] }))).transferId;
const lineOf = async (transfer: string) => (await one(`select id from depot_transfer_lines where transfer_id = $1`, [transfer])).id as string;
const check = async (transfer: string, good: string, damaged = "0", x: Partial<TransferCheck> = {}): Promise<TransferCheck> =>
  ({ depotId: null, checked: true, temperature: "4.5", reason: "Kardus penyok saat datang", photo: PNG, lines: [{ lineId: await lineOf(transfer), good, damaged }], ...x });
const receive = async (transfer: string, good: string, damaged = "0", by = PHB, x: Partial<TransferCheck> = {}) => {
  const c = await check(transfer, good, damaged, x);
  return as(by, (db) => receiveChecked(db, key(), transfer, c));
};
const diff = async (transfer: string, kind = "missing") => (await one(`select id from depot_transfer_differences where transfer_id = $1 and kind = $2`, [transfer, kind]))?.id as string;
const decide = (p: P, difference: string, d: Partial<Parameters<typeof decideDifference>[3]>, k = key()) => as(p, (db) => decideDifference(db, k, difference, { reason: "Sudah dicek ke kurir", ...d }));
const qtyOf = async (batch: string) => Number((await one(`select quantity from stock_batches where id = $1`, [batch])).quantity);
const atB2 = async (batch: string) => (await one(`select b.id, b.quantity::float q, b.state from stock_batches s join stock_batches b on b.tenant_id = s.tenant_id and b.item_id = s.item_id and b.batch_no = s.batch_no and b.expiry = s.expiry and b.branch_id = $2 where s.id = $1`, [batch, A.b2])) as { id: string; q: number; state: string } | undefined;
/** A batch of 10 at 1.000 each, 6 of them sent. */
let serial = 0;
const shipped = async (o: { item: string; cost?: number; sent?: string; by?: P }) => {
  const batch = await bought(o.item, `KA-${++serial}`, "10", o.cost ?? 1_000);
  return { batch, transfer: await send(batch, o.sent ?? "6", o.by) };
};
const drain = async () => {
  for (let i = 0; i < 30; i++) {
    const [r] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "p15", limit: 200, leaseSeconds: 5 });
    if (r.done + r.skipped + r.failed === 0) return;
  }
};
const journal = async (k: string) => (await h.admin.query(`select a.key, b.code, l.debit::bigint d, l.credit::bigint c from journal_entries e join journal_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id
    left join branches b on b.id = l.branch_id where e.posting_key = $1 order by a.key, b.code, l.debit desc`, [k])).rows.map((x) => [x.key, x.code, Number(x.d), Number(x.c)]);
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  worker = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  OWN = await person(A, "owner"); MGR = await person(A, "manager", A.b1); MGR1 = await person(A, "manager", A.b1);
  PH = await person(A, "pharmacist", A.b1); PHB = await person(A, "pharmacist", A.b2); PU = await person(A, "purchasing");
  SUP = (await as(PU, (db) => saveSupplier(db, key(), null, { name: "PT Pemasok Serangan" }))).supplierId;
}, 300_000);
afterAll(async () => {
  await worker?.end(); await app?.end(); await owner?.end(); await h?.close();
});

/** A new item, so that its average cost is the price of this batch. */
const fresh = async (x: { highValue?: boolean; toxin?: boolean; vialSize?: string; openedUseHours?: number } = {}) => {
  const code = `KRA-${++serial}`;
  const cat = (await as(OWN, (db) => publish(db, { kind: "product", code }, { name: `Barang Serangan ${serial}`, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
  return (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "pcs", storage: "ruang", highValue: false, active: true, ...x }))).itemId;
};
const depotAt = async (p: P, name: string) => (await as(p, (db) => createDepot(db, key(), { branchId: p.branch ?? null, name, kind: "apotek" }))).depotId;
const close = (p: P, id: string, name: string) => as(p, (db) => updateDepot(db, key(), id, { name, active: false }));
const inClosed = async () => (await one(`select count(*)::int c from batch_holdings h join depots d on d.id = h.depot_id where not d.active and h.quantity > 0 and h.tenant_id = $1`, [A.tenantId])).c;

describe("goods that come back after the depot was closed", () => {
  it("found, proven good or sent back, they go to the main depot of the branch, never into a closed one", async () => {
    const batch = await bought(await fresh(), `KA-${++serial}`, "10", 1_000);
    const side = await depotAt(PH, "Rak Samping");
    const there = await depotAt(PHB, "Rak Tujuan");
    await as(PH, async (db) => transferBetweenDepots(db, key(), { fromDepotId: await gudang(A.b1), toDepotId: side, lines: [{ batchId: batch, quantity: "8" }] }));
    const out = (q: string) => as(PH, (db) => sendToBranch(db, key(), { fromDepotId: side, toBranchId: A.b2, lines: [{ batchId: batch, quantity: q }] }));
    const [t1, t2] = [(await out("5")).transferId, (await out("3")).transferId];
    await receive(t1, "0", "2", PHB, { depotId: there });
    await close(PH, side, "Rak Samping"); await close(PHB, there, "Rak Tujuan");
    await decide(MGR, await diff(t1), { foundFrom: "1", foundTo: "2" });
    await as(PHB, async (db) => releaseDamaged(db, key(), await diff(t1, "damaged"), { quantity: "1", reason: "Hanya kardusnya penyok", file: PNG }));
    await as(PH, (db) => cancelTransfer(db, key(), t2));
    expect(await inClosed()).toBe(0);
    expect([await qtyOf(batch), (await atB2(batch))!.q]).toEqual([6, 3]);
  });
});

describe("a loss one manager may not write off alone", () => {
  it("toxin, high value and vials always wait for a second person, whatever they cost", async () => {
    for (const x of [{ highValue: true }, { toxin: true }, { vialSize: "5", openedUseHours: 24 }]) {
      const { transfer } = await shipped({ item: await fresh(x), cost: 900 });
      await receive(transfer, "5");
      expect([x, await decide(MGR, await diff(transfer), { lost: "1" }).then((r) => [r.level, r.state])]).toEqual([x, ["second", "pending_approval"]]);
    }
  });
  it("the month counts too: small losses of several transfers together reach the monthly limit of SET-43", async () => {
    const T2 = await tenant();
    const keep = A; A = T2;
    const old = { OWN, MGR, PH, PHB, PU, SUP };
    try {
      OWN = await person(A, "owner"); MGR = await person(A, "manager", A.b1); PH = await person(A, "pharmacist", A.b1); PHB = await person(A, "pharmacist", A.b2); PU = await person(A, "purchasing");
      SUP = (await as(PU, (db) => saveSupplier(db, key(), null, { name: "PT Pemasok Bulan" }))).supplierId;
      const levels: string[] = [];
      for (let i = 0; i < 6; i++) {
        const { transfer } = await shipped({ item: await fresh(), cost: 900_000 });
        await receive(transfer, "5");
        levels.push((await decide(MGR, await diff(transfer), { lost: "1" })).level);
      }
      expect(levels).toEqual(["none", "none", "none", "none", "none", "second"]); // 4.500.000 so far, 5.400.000 with this one
    } finally { A = keep; ({ OWN, MGR, PH, PHB, PU, SUP } = old); }
  }, 60_000);
});

describe("answers and moments that go wrong", () => {
  it("damaged goods cannot be freed while the sender holds the batch, and the refusal says so in its own words", async () => {
    const { batch, transfer } = await shipped({ item: await fresh() });
    await receive(transfer, "4", "2");
    await as(PH, (db) => holdBatch(db, key(), batch, "temperature_excursion", "Kulkas mati semalam"));
    expect(await why(as(PHB, async (db) => releaseDamaged(db, key(), await diff(transfer, "damaged"), { quantity: "1", reason: "Masih baik", file: PNG })))).toBe("ERR_STOCK_UNFIT: release_source_held");
  });
  it("two people at once: one receipt, one decision, never more than was open", async () => {
    const { batch, transfer } = await shipped({ item: await fresh() });
    const c = await check(transfer, "4");
    const got = await Promise.all([why(as(PHB, (db) => receiveChecked(db, key(), transfer, c))), why(as(PU, (db) => receiveChecked(db, key(), transfer, c))), why(as(PH, (db) => cancelTransfer(db, key(), transfer)))]);
    expect(got.filter((x) => x === "ok")).toHaveLength(1);
    if ((await one(`select state from depot_transfers where id = $1`, [transfer])).state === "cancelled") return; // the sender was first
    const f = await diff(transfer);
    const all = await Promise.all([why(decide(MGR, f, { foundFrom: "2" })), why(decide(MGR1, f, { lost: "2" })), why(decide(OWN, f, { foundTo: "2" }))]);
    expect(all.filter((x) => x === "ok")).toHaveLength(1);
    expect(await qtyOf(batch) + (await atB2(batch))!.q + Number((await one(`select sum(lost)::float l from depot_transfer_decisions where transfer_id = $1`, [transfer])).l)).toBe(10);
  });
  it("a request taken back opens the difference again, and its loss never reaches the stock or the books", async () => {
    const { transfer } = await shipped({ item: await fresh(), cost: 600_000 });
    await receive(transfer, "4");
    const f = await diff(transfer);
    const r = await decide(MGR, f, { lost: "2" });
    const ap = (await one(`select approval_id a from depot_transfer_decisions where id = $1`, [r.id])).a as string;
    await as(MGR, (db) => cancelApproval(db, ap));
    expect(await why(as(MGR1, (db) => decideApproval(db, ap, true)))).not.toBe("ok");
    expect((await as(MGR, (db) => transferCase(db, transfer))).differences[0]).toMatchObject({ open: 2, waiting: false });
    await drain();
    expect(await journal(`stock_transfer_decided:${r.id}`)).toEqual([]);
    expect((await decide(MGR, f, { foundFrom: "2" })).state).toBe("posted");
  });
  it("very large and split amounts keep every rupiah", async () => {
    const { transfer } = await shipped({ item: await fresh(), cost: 1_000_000_000, sent: "7" });
    await receive(transfer, "0.3333", "2.1111");
    const parts = [];
    for (const lost of ["0.0001", "1.9999", "1.0001"]) parts.push(await decide(OWN, await diff(transfer), { lost, foundFrom: "0.3333" }));
    expect(parts.every((x) => x.level === "owner" && x.state === "posted")).toBe(true);
    const v = await one(`select (select -sum(mv.value) from stock_movements m join stock_movement_values mv on mv.movement_id = m.id where m.source_id = $1 and m.leg = 'out')::text sent,
        ((select sum(mv.value) from stock_movements m join stock_movement_values mv on mv.movement_id = m.id where m.source_id = $1 and m.leg = 'in') + (select sum(value) from depot_transfer_differences where transfer_id = $1))::text got,
        (select sum(found_from_value + found_to_value + lost_value) from depot_transfer_decisions where transfer_id = $1)::text decided,
        (select value from depot_transfer_differences where transfer_id = $1 and kind = 'missing')::text missing, (select sum(found_from + found_to + lost) from depot_transfer_decisions where transfer_id = $1)::text n`, [transfer]);
    expect(v.got).toBe(v.sent);
    expect(Number(v.n)).toBeCloseTo(4, 4);
    expect(BigInt(v.decided) <= BigInt(v.missing)).toBe(true);
  });
  it("a closed month stays closed: the journals of a late decision land in the open period and keep their own day", async () => {
    const T3 = await tenant();
    const keep = A; const old = { OWN, MGR, PH, PHB, PU, SUP };
    A = T3;
    try {
      OWN = await person(A, "owner"); MGR = await person(A, "manager", A.b1); PH = await person(A, "pharmacist", A.b1); PHB = await person(A, "pharmacist", A.b2); PU = await person(A, "purchasing");
      SUP = (await as(PU, (db) => saveSupplier(db, key(), null, { name: "PT Pemasok Tutup" }))).supplierId;
      const { transfer } = await shipped({ item: await fresh(), cost: 10_000 });
      await receive(transfer, "4");
      await drain();
      const month = wibDay(0).slice(0, 7);
      await h.admin.query(`insert into ledger_periods (tenant_id, period, locked_by, command_key) values ($1, $2, $3, $4)`, [A.tenantId, month, OWN.staffId, `lock-${key()}`]);
      const r = await decide(MGR, await diff(transfer), { lost: "2" });
      const m = await as(OWN, (db) => moveLoss(db, key(), r.id, "to", "Salah simpan di tujuan"));
      await drain(); await drain();
      for (const k of [`stock_transfer_decided:${r.id}`, `stock_transfer_loss_moved:${m.moveId}`]) {
        const e = await one(`select period, original_period, business_date::text d from journal_entries where posting_key = $1`, [k]);
        expect([k, e.period > month, e.original_period, e.d]).toEqual([k, true, month, wibDay(0)]);
      }
    } finally { A = keep; ({ OWN, MGR, PH, PHB, PU, SUP } = old); }
  }, 60_000);
  it("a transfer received before 0247 has no receipt: it opens, shows nothing to decide, and posts nothing new", async () => {
    const { transfer } = await shipped({ item: await fresh() });
    await receive(transfer, "6", "0", PHB, { reason: null, photo: null });
    // as the old command left it
    await h.admin.query(`alter table depot_transfer_receipts disable trigger depot_transfer_receipts_guard`);
    await h.admin.query(`delete from depot_transfer_receipts where transfer_id = $1`, [transfer]);
    await h.admin.query(`alter table depot_transfer_receipts enable always trigger depot_transfer_receipts_guard`);
    for (const p of [OWN, MGR, PH, PHB, PU]) expect(await as(p, (db) => transferCase(db, transfer))).toMatchObject({ state: "received", receipt: null, differences: [] });
    expect((await as(MGR, (db) => openTransfers(db, null))).some((x) => x.id === transfer)).toBe(false);
    await drain();
    expect(await journal(`stock_transfer_short:${transfer}`)).toEqual([]);
  });
  it("the date the request form proposes is one the branch that asks may write", async () => {
    // Far zones, so that the days of the two branches differ at every hour (in the clinic: a sender in WIT and a receiver in WIB, between 22.00 and midnight WIB).
    const { transfer } = await shipped({ item: await fresh() });
    await h.admin.query(`alter table branches drop constraint branches_timezone_check`);
    try {
      await h.admin.query(`update branches set timezone = case id when $1 then 'Pacific/Kiritimati' else 'Etc/GMT+12' end where id = any($2)`, [A.b1, [A.b1, A.b2]]);
      const days = await as(PH, (db) => branchDays(db));
      expect(days[A.b2] < days[A.b1]).toBe(true);
      expect(await why(as(PH, (db) => noteRequest(db, key(), transfer, { shortage: "urgent", requestNo: "SP-2", requestedOn: days[A.b2], pharmacistName: "Apoteker Tujuan" })))).toBe("ok");
    } finally {
      await h.admin.query(`update branches set timezone = 'Asia/Jakarta' where id = any($1)`, [[A.b1, A.b2]]);
      await h.admin.query(`alter table branches add constraint branches_timezone_check check (timezone in ('Asia/Jakarta','Asia/Makassar','Asia/Jayapura'))`);
    }
  });
  it("just after midnight in the east the request of today is not a request of tomorrow", async () => {
    const { transfer } = await shipped({ item: await fresh() });
    // The branch that sends is always a day ahead or equal: put it where the date is latest, the branch that asks where it is earliest.
    await h.admin.query(`update branches set timezone = 'Asia/Jayapura' where id = $1`, [A.b1]);
    try {
      const at = await one(`select (clock_timestamp() at time zone 'Asia/Jakarta')::date::text west`);
      const note = (on: string) => why(as(PH, (db) => noteRequest(db, key(), transfer, { shortage: "urgent", requestNo: "SP-1", requestedOn: on, pharmacistName: "Apoteker Tujuan" })));
      // the day of the branch that asks counts: from 22.00 to midnight in the west the date in the east is tomorrow there
      expect(await note(at.west)).toBe("ok");
      expect(await note(new Date(Date.parse(`${at.west}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10))).toBe("ERR_INVALID_INPUT: transfer_request_date");
    } finally { await h.admin.query(`update branches set timezone = 'Asia/Jakarta' where id = $1`, [A.b1]); }
  });
});
