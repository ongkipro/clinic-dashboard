// 0247 (P15; rulebook LEDGER-10, STOCK-14, STOCK-17): a transfer received short or damaged. Only good units enter the receiver; the rest stays an
// open difference of the sender with its value, decided by its manager or the owner, never by who sent or received; the limits of SET-43 count over
// the whole transfer; journals follow the stock value per branch; damaged goods are destroyed or proven good at the receiver; a held batch is
// released only with a file; the written request is a warning. Synthetic data on a local database (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadAttention } from "../../src/app/(app)/ringkasan/owner/attention";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { cancelApproval, decideApproval } from "../../src/modules/approvals/approvals";
import { inboxDetail, listInbox } from "../../src/modules/approvals/inbox";
import { publish } from "../../src/modules/catalog/catalog";
import { runStockAlertScan } from "../../src/modules/inventory/alerts/alerts";
import { receiveTransfer, sendToBranch } from "../../src/modules/inventory/depots/depots";
import { holdBatch, saveItem } from "../../src/modules/inventory/stock";
import {
  decideDifference, disposeDamaged, moveLoss, noteRequest, openTransfers, receiveChecked, releaseBatch, releaseDamaged, transferCase, type TransferCheck, transferFile,
} from "../../src/modules/inventory/transfers/transfers";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { unusual } from "../../src/modules/reporting/review/review";
import { addSpecialItem } from "../../src/modules/pharmacy/pharmacy";
import { receiveFromSupplier, saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { runOutboxBatch } from "../../src/workers/outbox";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { shownSubject } from "../support/approval-subject";
import { wibDay } from "../support/dates";

process.env.DEPLOY_ENV = "local";

let h: Harness; let app: pg.Pool; let owner: pg.Pool; let worker: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Kiriman Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("K1"), b2: await br("K2") };
}
async function addRole(p: P, role: Role, branch?: string): Promise<P> {
  const rid = await assignRole(h.admin, { tenantId: p.tenantId, staffId: p.staffId, role });
  if (branch) await assignBranch(h.admin, { tenantId: p.tenantId, staffRoleId: rid, branchId: branch });
  return { ...p, role, branch };
}
async function person(t: T, role: Role, branch?: string): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`krm${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Kiriman ${n}` });
  return addRole({ acc, staffId, tenantId: t.tenantId, role }, role, TENANT_WIDE.includes(role) ? undefined : branch ?? t.b1);
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? [e.code, (e as { reason?: string }).reason].filter(Boolean).join(": ") : `raw:${e.code ?? e.message}`));
const key = () => crypto.randomUUID();
const one = async (sql: string, a: unknown[] = []) => (await h.admin.query(sql, a)).rows[0];
const PNG = { name: "paket.png", content: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("foto sintetis")]) };

let A: T; let B: T;
let OWN: P; let MGR: P; let MGR1: P; let MGR2: P; let PH: P; let PHB: P; let PHB2: P; let PU: P; let NUR: P; let AU: P; let DOC: P; let BOWN: P; let BPH: P; let BMGR: P;
let gauze: string; let serum: string; let special: string; let SUP: string;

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
const shipped = async (o: { item?: string; cost?: number; sent?: string; by?: P } = {}) => {
  const batch = await bought(o.item ?? gauze, `KR-${++serial}`, "10", o.cost ?? 1_000);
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
const books = async () => (await h.admin.query(`select b.code,
      (select coalesce(sum(value), 0) from stock_costs c where c.branch_id = b.id)::bigint as stock,
      (select coalesce(sum(l.debit - l.credit), 0) from journal_lines l join ledger_accounts a on a.id = l.account_id where a.key = 'inventory' and l.branch_id = b.id)::bigint as ledger,
      (select coalesce(sum(f.value), 0) - coalesce((select sum(d.found_from_value + d.found_to_value + d.lost_value) from depot_transfer_decisions d where d.branch_id = b.id and d.state = 'posted'), 0)
         from depot_transfer_differences f where f.branch_id = b.id)::bigint as open
    from branches b where b.tenant_id = $1 order by b.code`, [A.tenantId])).rows.map((x) => ({ code: x.code, stock: Number(x.stock), ledger: Number(x.ledger), open: Number(x.open) }));

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  worker = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); MGR = await person(A, "manager", A.b1); MGR1 = await person(A, "manager", A.b1); MGR2 = await person(A, "manager", A.b2);
  PH = await person(A, "pharmacist", A.b1); PHB = await person(A, "pharmacist", A.b2); PHB2 = await person(A, "pharmacist", A.b2); PU = await person(A, "purchasing");
  NUR = await person(A, "nurse", A.b2); AU = await person(A, "auditor"); DOC = await person(A, "doctor", A.b1);
  BOWN = await person(B, "owner"); BPH = await person(B, "pharmacist", B.b1); BMGR = await person(B, "manager", B.b1);
  const pub = async (c: string, name: string) =>
    (await as(OWN, (db) => publish(db, { kind: "product", code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
  const item = async (cat: string, storage: "ruang" | "dingin", registrationNo?: string) =>
    (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "pcs", storage, highValue: false, active: true, registrationNo }))).itemId;
  gauze = await item(await pub("KRM-KAS", "Kasa Kiriman"), "ruang");
  serum = await item(await pub("KRM-SER", "Serum Dingin"), "dingin", "DKL1234567890A1");
  const sp = await pub("KRM-KHU", "Barang Khusus");
  special = await item(sp, "ruang");
  SUP = (await as(PU, (db) => saveSupplier(db, key(), null, { name: "PT Pemasok Kiriman" }))).supplierId;
  specialCatalog = sp;
}, 300_000);
let specialCatalog = "";
afterAll(async () => {
  await worker?.end(); await app?.end(); await owner?.end(); await h?.close();
});

/** A new item, so that its average cost is the price of this batch. */
const fresh = async () => {
  const code = `KRM-${++serial}`;
  const cat = (await as(OWN, (db) => publish(db, { kind: "product", code }, { name: `Kasa Kiriman ${serial}`, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"))).itemId;
  return (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId;
};

describe("receive by count", () => {
  it("only good units enter the receiver, damaged and missing stay an open difference of the sender with their value; a second press changes nothing", async () => {
    const { batch, transfer } = await shipped();
    const c = await check(transfer, "3", "1");
    const k = key();
    const r = await as(PHB, (db) => receiveChecked(db, k, transfer, c));
    expect([r.short, r.replayed]).toEqual([true, false]);
    expect((await as(PHB, (db) => receiveChecked(db, k, transfer, c))).replayed).toBe(true);
    expect(await why(as(PHB, (db) => receiveChecked(db, key(), transfer, c)))).toBe("ERR_VERSION_CONFLICT: transfer received");
    expect([await qtyOf(batch), (await atB2(batch))!.q]).toEqual([4, 3]);
    const rows = (await h.admin.query(`select kind, quantity::float q, value::int v, branch_id from depot_transfer_differences where transfer_id = $1 order by kind`, [transfer])).rows;
    expect(rows).toEqual([{ kind: "damaged", q: 1, v: 1_000, branch_id: A.b1 }, { kind: "missing", q: 2, v: 2_000, branch_id: A.b1 }]);
    const d = await as(MGR, (db) => transferCase(db, transfer));
    expect([d.receipt!.temperature, d.receipt!.reason, d.can_decide, d.differences.map((x) => [x.kind, x.open, x.value])]).toEqual([4.5, "Kardus penyok saat datang", true, [["damaged", 1, 1_000], ["missing", 2, 2_000]]]);
    expect((await h.admin.query(`select type, recipient_role, branch_id from notifications where subject_id = $1`, [transfer])).rows).toEqual([{ type: "transfer_difference", recipient_role: "manager", branch_id: A.b1 }]);
    expect((await as(MGR, (db) => openTransfers(db, null))).find((x) => x.id === transfer)).toMatchObject({ open: 2, late: false, waiting: 0 });
  });

  it("values split to the rupiah: three units of 1.000 in total make 333 and 334, never 999", async () => {
    const batch = await bought(gauze, `KR-${++serial}`, "3", 0);
    await h.admin.query(`select 1`);
    const transfer = await send(batch, "3");
    await receive(transfer, "1", "1");
    const v = await one(`select sum(mv.value) filter (where m.leg = 'out')::int o, sum(mv.value) filter (where m.leg = 'in')::int i, (select sum(value) from depot_transfer_differences where transfer_id = $1)::int d
                           from stock_movements m join stock_movement_values mv on mv.movement_id = m.id where m.source_id = $1`, [transfer]);
    expect(v.i + v.d).toBe(-v.o);
    expect((await one(`select stock_value_part(1, 3, 1000, 0)::text r`)).r).toBe("(333,0)");
    expect((await one(`select stock_value_part(1, 1, 334, 0)::text r`)).r).toBe("(334,0)");
    expect((await one(`select stock_value_part(3, 4, 1000, 2)::text r`)).r).toBe("(1000,1)"); // the units with a known cost first
  });

  it("asks what the rule asks: every batch once, the label check, the temperature of cold goods, a reason and a photo; more than sent waits for the sender", async () => {
    const { batch, transfer } = await shipped({ item: serum });
    const line = await lineOf(transfer);
    const tries: [Partial<TransferCheck>, string][] = [
      [{ checked: false }, "ERR_INVALID_INPUT: labels_unchecked"], [{ temperature: null }, "ERR_INVALID_INPUT: arrival_temperature"], [{ temperature: "99" }, "ERR_INVALID_INPUT: arrival_temperature"],
      [{ reason: null }, "ERR_INVALID_INPUT: difference_reason"], [{ photo: null }, "ERR_INVALID_INPUT: difference_photo"], [{ photo: { name: "a.png", content: Buffer.from("bukan gambar") } }, "ERR_INVALID_INPUT: file_type"],
      [{ lines: [] }, "ERR_INVALID_INPUT: transfer_lines"], [{ lines: [{ lineId: line, good: "3", damaged: "0" }, { lineId: line, good: "3", damaged: "0" }] }, "ERR_INVALID_INPUT: transfer_lines"],
      [{ lines: [{ lineId: line, good: "6", damaged: "1" }] }, "ERR_INVALID_INPUT: more_than_sent"], [{ lines: [{ lineId: line, good: "7", damaged: "0" }] }, "ERR_INVALID_INPUT: more_than_sent"],
      [{ lines: [{ lineId: line, good: "-1", damaged: "0" }] }, "ERR_INVALID_INPUT: quantity"],
    ];
    for (const [x, want] of tries) expect([want, await why(receive(transfer, "5", "0", PHB, x))]).toEqual([want, want]);
    expect([await qtyOf(batch), await atB2(batch)]).toEqual([4, undefined]);
    await receive(transfer, "6", "0", PU, { reason: null, photo: null });
    expect([(await atB2(batch))!.q, (await one(`select count(*)::int c from depot_transfer_differences where transfer_id = $1`, [transfer])).c]).toEqual([6, 0]);
    expect((await one(`select reason, due_on from depot_transfer_receipts where transfer_id = $1`, [transfer]))).toEqual({ reason: null, due_on: null });
  });

  it("nothing arrived good: no stock moves; the old command still means everything arrived good", async () => {
    const lost = await shipped();
    await receive(lost.transfer, "0", "6");
    expect((await atB2(lost.batch))!.q).toBe(0);
    const old = await shipped();
    await as(PHB, (db) => receiveTransfer(db, key(), old.transfer, null));
    expect((await atB2(old.batch))!.q).toBe(6);
    expect((await one(`select labels_checked from depot_transfer_receipts where transfer_id = $1`, [old.transfer])).labels_checked).toBe(false);
  });

  it("a batch held at the sender is not received, short or whole", async () => {
    const { batch, transfer } = await shipped();
    await as(PH, (db) => holdBatch(db, key(), batch, "quarantined", "Ditahan saat jalan"));
    expect(await why(receive(transfer, "3"))).toBe("ERR_STOCK_UNFIT: source_held");
  });

  it("wrong role, wrong branch and another clinic are refused", async () => {
    const { transfer } = await shipped();
    for (const p of [OWN, MGR, MGR2, AU, DOC, NUR]) expect(await why(receive(transfer, "3", "0", p))).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [PH, BPH]) expect(await why(receive(transfer, "3", "0", p))).toBe("ERR_NOT_FOUND: transfer not found");
    for (const p of [BOWN, BPH, BMGR]) expect(await why(as(p, (db) => transferCase(db, transfer)))).toBe("ERR_NOT_FOUND: transfer not found");
    expect(await why(as(DOC, (db) => transferCase(db, transfer)))).toMatch(/^ERR_FORBIDDEN/);
  });
});

describe("decide a difference", () => {
  it("who sent and who received cannot decide, not even as manager or owner; the receiving branch's manager and the pharmacist cannot either", async () => {
    const both = await person(A, "pharmacist", A.b1);
    const sent = await shipped({ by: both });
    await receive(sent.transfer, "4");
    const f = await diff(sent.transfer);
    expect(await why(decide(await addRole(both, "manager", A.b1), f, { lost: "2" }))).toBe("ERR_FORBIDDEN: transfer_involved");
    expect(await why(decide(await addRole(both, "owner"), f, { lost: "2" }))).toBe("ERR_FORBIDDEN: transfer_involved");
    const got = await person(A, "pharmacist", A.b2);
    const other = await shipped();
    await receive(other.transfer, "4", "0", got);
    const g = await diff(other.transfer);
    expect(await why(decide(await addRole(got, "manager", A.b1), g, { foundFrom: "2" }))).toBe("ERR_FORBIDDEN: transfer_involved");
    expect(await why(decide(MGR2, g, { lost: "2" }))).toBe("ERR_NOT_FOUND: difference not found");
    for (const p of [PH, PHB, PU, AU, DOC]) expect(await why(decide(p, g, { lost: "2" }))).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [BOWN, BMGR]) expect(await why(decide(p, g, { lost: "2" }))).toBe("ERR_NOT_FOUND: difference not found");
  });

  it("found goods come back under the same transfer: at the sender into the batch they left, at the receiver into the batch they were sent to", async () => {
    const { batch, transfer } = await shipped();
    await receive(transfer, "2");
    const f = await diff(transfer);
    const k = key();
    const r = await decide(MGR, f, { foundFrom: "1", foundTo: "2" }, k);
    expect([r.state, r.level]).toEqual(["posted", "none"]);
    expect((await decide(MGR, f, { foundFrom: "1", foundTo: "2" }, k)).replayed).toBe(true);
    expect([await qtyOf(batch), (await atB2(batch))!.q]).toEqual([5, 4]);
    expect(await why(decide(MGR, f, { foundFrom: "2" }))).toBe("ERR_VERSION_CONFLICT: more_than_open");
    expect((await decide(MGR, f, { lost: "1" })).state).toBe("posted");
    expect(await why(decide(MGR, f, { lost: "1" }))).toBe("ERR_VERSION_CONFLICT: more_than_open");
    expect((await as(MGR, (db) => openTransfers(db, null))).some((x) => x.id === transfer)).toBe(false);
    const moves = (await h.admin.query(`select kind, leg, source_kind, quantity::float q from stock_movements where source_id = $1 order by quantity`, [r.id])).rows;
    expect(moves).toEqual([{ kind: "transfer_in", leg: "in", source_kind: "transfer_decision", q: 1 }, { kind: "transfer_in", leg: "in", source_kind: "transfer_decision", q: 2 }]);
  });

  it("a held batch stays held: found goods join it at the sender, and never reach the receiver as usable stock", async () => {
    const { batch, transfer } = await shipped();
    await receive(transfer, "3");
    const f = await diff(transfer);
    await as(PH, (db) => holdBatch(db, key(), batch, "recalled", "Ditarik pabrik"));
    expect(await why(decide(MGR, f, { foundTo: "1" }))).toBe("ERR_STOCK_UNFIT: found_source_held");
    await decide(MGR, f, { foundFrom: "3" });
    expect(await one(`select state, quantity::int q from stock_batches where id = $1`, [batch])).toEqual({ state: "recalled", q: 7 });
    const at = await shipped();
    await receive(at.transfer, "3");
    const b2 = (await atB2(at.batch))!.id;
    await as(PHB, (db) => holdBatch(db, key(), b2, "quarantined", "Diperiksa dulu"));
    await decide(MGR, await diff(at.transfer), { foundTo: "1" });
    expect(await atB2(at.batch)).toMatchObject({ q: 4, state: "quarantined" });
  });

  it("from Rp1.000.000 another manager or the owner approves, from Rp10.000.000 only the owner; a refusal opens it again", async () => {
    const mid = await shipped({ item: await fresh(), cost: 500_000 });
    await receive(mid.transfer, "3");
    const f = await diff(mid.transfer);
    const asked = await decide(MGR, f, { lost: "3" });
    expect([asked.state, asked.level]).toEqual(["pending_approval", "second"]);
    expect(await why(decide(MGR1, f, { lost: "3" }))).toBe("ERR_VERSION_CONFLICT: decision_waiting");
    const ap = async (id: string) => (await one(`select approval_id from depot_transfer_decisions where id = $1`, [id])).approval_id as string;
    const a1 = await ap(asked.id);
    expect((await one(`select amount_rupiah::int a from approvals where id = $1`, [a1])).a).toBe(1_500_000);
    expect(await as(MGR1, async (db) => (await listInbox(db, "manager")).rows.some((x) => x.id === a1))).toBe(true);
    expect((await as(MGR1, (db) => inboxDetail(db, { staffId: MGR1.staffId, role: "manager" }, a1)))?.blocked).toBeNull();
    expect(await why(as(MGR, (db) => decideApproval(db, a1, true)))).not.toBe("ok");
    await as(MGR1, (db) => decideApproval(db, a1, false, "Cari lagi di gudang"));
    expect((await as(MGR, (db) => transferCase(db, mid.transfer))).differences[0]).toMatchObject({ open: 3, waiting: false });
    const again = await decide(MGR, f, { lost: "3" });
    await as(MGR1, async (db) => decideApproval(db, await ap(again.id), true));
    expect((await one(`select state, closed_at is not null c from depot_transfer_decisions where id = $1`, [again.id]))).toEqual({ state: "posted", c: true });

    const big = await shipped({ item: await fresh(), cost: 5_000_000 });
    await receive(big.transfer, "3");
    const b = await decide(MGR, await diff(big.transfer), { lost: "3" });
    expect(b.level).toBe("owner");
    const a2 = await ap(b.id);
    expect(await as(MGR1, async (db) => (await listInbox(db, "manager")).rows.some((x) => x.id === a2))).toBe(false);
    expect(await why(as(MGR1, (db) => decideApproval(db, a2, true)))).not.toBe("ok");
    expect(await as(MGR1, (db) => inboxDetail(db, { staffId: MGR1.staffId, role: "manager" }, a2))).toMatchObject({ blocked: "not-approver", approverRoles: ["owner"] });
    const shown = await as(OWN, (db) => shownSubject(db, "owner", a2));
    expect(JSON.stringify(shown)).toContain("Kasa Kiriman");
    await as(OWN, (db) => decideApproval(db, a2, true));
    expect((await one(`select state from depot_transfer_decisions where id = $1`, [b.id])).state).toBe("posted");
  });

  it("attack: a loss cut into small decisions is counted as one, and who sent it cannot approve it", async () => {
    const both = await person(A, "pharmacist", A.b1);
    const { transfer } = await shipped({ item: await fresh(), cost: 400_000, by: both });
    await receive(transfer, "2", "1");
    const cut = await decide(MGR, await diff(transfer), { lost: "1" });
    expect(cut.level).toBe("second"); // 400.000 alone is below the limit, the whole difference is 1.600.000
    const sender = await addRole(both, "manager", A.b1);
    const ap = (await one(`select approval_id from depot_transfer_decisions where id = $1`, [cut.id])).approval_id;
    expect(await as(sender, async (db) => (await listInbox(db, "manager")).rows.some((x) => x.id === ap))).toBe(false);
    expect(await why(as(sender, (db) => decideApproval(db, ap, true)))).toBe("ERR_FORBIDDEN: transfer_involved");
    // the page says what stops them: another manager may still decide, so it is not "the owner decides this kind"
    expect((await as(sender, (db) => inboxDetail(db, { staffId: sender.staffId, role: "manager" }, ap)))?.blocked).toBe("own-transfer");
    expect((await one(`select state from approvals where id = $1`, [ap])).state).toBe("pending");
  });

  it("a special-list item goes to the owner and the pharmacist whatever its value; the owner decides alone", async () => {
    const { transfer } = await shipped({ item: special, cost: 100 });
    await as(PH, (db) => addSpecialItem(db, key(), specialCatalog, "Daftar khusus uji"));
    await receive(transfer, "5");
    expect((await h.admin.query(`select type, recipient_role from notifications where subject_id = $1 order by 1, 2`, [transfer])).rows.map((x) => `${x.type}:${x.recipient_role}`))
      .toEqual(["transfer_difference:manager", "transfer_difference_special:owner", "transfer_difference_special:pharmacist"]);
    const r = await decide(OWN, await diff(transfer), { lost: "1" });
    expect([r.level, r.state]).toEqual(["owner", "posted"]);
  });

  it("three working days, then the owner is told once; a decided difference is not told", async () => {
    expect((await one(`select working_day_after('2027-01-07', 3)::text a, working_day_after('2027-01-09', 3)::text b, working_day_after('2027-01-04', 3)::text c`))).toEqual({ a: "2027-01-12", b: "2027-01-13", c: "2027-01-07" });
    const { transfer } = await shipped();
    await receive(transfer, "5");
    const late = async () => (await one(`select count(*)::int c from notifications where subject_id = $1 and type = 'transfer_difference_late' and recipient_role = 'owner'`, [transfer])).c;
    await runStockAlertScan(worker);
    expect(await late()).toBe(0);
    const later = new Date(Date.now() + 8 * 86_400_000).toISOString();
    await runStockAlertScan(worker, later);
    await runStockAlertScan(worker, later);
    expect(await late()).toBe(1);
    expect(await why(as(OWN, (db) => db.query(`select transfer_difference_scan_tenant($1)`, [A.tenantId])))).toBe("raw:42501");
    const done = await shipped();
    await receive(done.transfer, "5");
    await decide(MGR, await diff(done.transfer), { lost: "1" });
    await runStockAlertScan(worker, later);
    expect((await one(`select count(*)::int c from notifications where subject_id = $1 and type = 'transfer_difference_late'`, [done.transfer])).c).toBe(0);
  });
});

describe("journals", () => {
  it("the difference goes back to the sender, the loss is its expense, only the owner moves it; the ledger equals the stock value plus what is open", async () => {
    await drain();
    const before = await books();
    const { transfer } = await shipped({ cost: 10_000 });
    await receive(transfer, "2", "1");
    const at = async () => Number((await one(`select sum(value)::bigint v from depot_transfer_differences where transfer_id = $1`, [transfer])).v);
    const total = await at();
    await drain();
    expect(await journal(`stock_transfer_short:${transfer}`)).toEqual([["inventory", "K1", total, 0], ["inventory", "K2", 0, total]]);
    const r = await decide(OWN, await diff(transfer), { foundFrom: "1", foundTo: "1", lost: "1" });
    const d = await one(`select found_to_value::int t, lost_value::int l from depot_transfer_decisions where id = $1`, [r.id]);
    await drain(); await drain();
    expect(await journal(`stock_transfer_decided:${r.id}`)).toEqual([["inventory", "K1", 0, d.t + d.l], ["inventory", "K2", d.t, 0], ["waste_expense", "K1", d.l, 0]]);
    for (const p of [MGR, MGR2, PH, PU, AU]) expect(await why(as(p, (db) => moveLoss(db, key(), r.id, "to", "Salah simpan di tujuan")))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(BOWN, (db) => moveLoss(db, key(), r.id, "to", "Salah simpan di tujuan")))).toBe("ERR_NOT_FOUND: decision not found");
    expect(await why(as(OWN, (db) => moveLoss(db, key(), r.id, "from", "Sudah di sini")))).toBe("ERR_VERSION_CONFLICT: loss_already_there");
    const k = key();
    const m = await as(OWN, (db) => moveLoss(db, k, r.id, "to", "Salah simpan di tujuan"));
    expect((await as(OWN, (db) => moveLoss(db, k, r.id, "to", "Salah simpan di tujuan"))).replayed).toBe(true);
    await drain();
    expect(await journal(`stock_transfer_loss_moved:${m.moveId}`)).toEqual([["waste_expense", "K1", 0, d.l], ["waste_expense", "K2", d.l, 0]]);
    expect((await as(OWN, (db) => transferCase(db, transfer))).differences.flatMap((x) => x.decisions).find((x) => x.id === r.id)!.bearer).toBe("to");
    const after = await books();
    for (const [i, x] of after.entries()) expect([x.code, x.ledger - before[i].ledger]).toEqual([x.code, x.stock + x.open - before[i].stock - before[i].open]);
  });

  it("nobody changes or deletes what was recorded", async () => {
    for (const t of ["depot_transfer_receipts", "depot_transfer_differences", "depot_transfer_decisions", "depot_transfer_loss_moves", "depot_transfer_papers"]) {
      expect(await why(h.admin.query(`delete from ${t}`)), t).toBe("raw:42501");
      expect(await why(h.admin.query(`update ${t} set transfer_id = transfer_id`)), t).toBe("raw:42501");
      expect(await why(as(OWN, (db) => db.query(`select * from ${t}`))), t).toBe("raw:42501");
    }
  });
});

describe("damaged goods at the receiver", () => {
  it("are no loss to declare found; its pharmacist proves them good with a file, or destroys them with a witness after the loss is decided", async () => {
    const { batch, transfer } = await shipped();
    await receive(transfer, "3", "3");
    const f = await diff(transfer, "damaged");
    expect(await why(decide(MGR, f, { foundFrom: "1" }))).toBe("ERR_INVALID_INPUT: damaged_not_found");
    const ok = { quantity: "1", reason: "Hanya kardusnya penyok", file: PNG };
    expect(await why(as(PHB2, (db) => releaseDamaged(db, key(), f, { ...ok, file: null })))).toBe("ERR_INVALID_INPUT: release_evidence");
    for (const p of [OWN, MGR2, PU]) expect(await why(as(p, (db) => releaseDamaged(db, key(), f, ok)))).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [PH, BPH]) expect(await why(as(p, (db) => releaseDamaged(db, key(), f, ok)))).toBe("ERR_NOT_FOUND: difference not found");
    const k = key();
    await as(PHB2, (db) => releaseDamaged(db, k, f, ok));
    expect((await as(PHB2, (db) => releaseDamaged(db, k, f, ok))).replayed).toBe(true);
    expect((await atB2(batch))!.q).toBe(4);
    const r = await decide(OWN, f, { lost: "2" }); // this month's losses passed the monthly limit above, so the manager alone would wait (0251)
    const dispose = (p: P, witnessId: string, key_ = key(), x = {}) => as(p, (db) => disposeDamaged(db, key_, r.id, { witnessId, packagingDestroyed: true, ...x }));
    expect(await why(dispose(PHB, PHB.staffId))).toBe("ERR_INVALID_INPUT: witness");
    expect(await why(dispose(PHB, DOC.staffId))).toBe("ERR_INVALID_INPUT: witness"); // works at the other branch
    expect(await why(dispose(PHB, NUR.staffId, key(), { handler: "PT Limbah" }))).toBe("ERR_INVALID_INPUT: handover");
    expect(await why(dispose(PH, NUR.staffId))).toBe("ERR_NOT_FOUND: decision not found");
    expect(await why(dispose(MGR2, NUR.staffId))).toMatch(/^ERR_FORBIDDEN/);
    expect((await as(PHB, (db) => openTransfers(db, null))).find((x) => x.id === transfer)).toMatchObject({ open: 0, to_destroy: 1 });
    const kd = key();
    await dispose(PHB, NUR.staffId, kd);
    expect((await dispose(PHB, NUR.staffId, kd)).replayed).toBe(true);
    expect(await why(dispose(PHB, NUR.staffId))).toBe("ERR_VERSION_CONFLICT: already_disposed");
    expect((await as(PHB, (db) => openTransfers(db, null))).some((x) => x.id === transfer)).toBe(false);
    expect((await atB2(batch))!.q).toBe(4);
  });
});

describe("the written request and the files", () => {
  it("a transfer with medicine works without the request and shows that it is missing; the newest record counts", async () => {
    const { transfer } = await shipped({ item: serum });
    const c = await as(PH, (db) => transferCase(db, transfer));
    expect([c.medicine.length, c.cold, c.request]).toEqual([1, true, null]);
    const q = { shortage: "urgent" as const, requestNo: "SP-01/2027", requestedOn: wibDay(0), pharmacistName: "Apoteker Tujuan" };
    expect(await why(as(PH, (db) => noteRequest(db, key(), transfer, { ...q, requestNo: "" })))).toBe("ERR_INVALID_INPUT: transfer_request");
    expect(await why(as(PH, (db) => noteRequest(db, key(), transfer, { ...q, requestedOn: wibDay(3) })))).toBe("ERR_INVALID_INPUT: transfer_request_date");
    for (const p of [OWN, MGR, DOC]) expect(await why(as(p, (db) => noteRequest(db, key(), transfer, q)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(BPH, (db) => noteRequest(db, key(), transfer, q)))).toBe("ERR_NOT_FOUND: transfer not found");
    const k = key();
    await as(PH, (db) => noteRequest(db, k, transfer, q));
    expect((await as(PH, (db) => noteRequest(db, k, transfer, q))).replayed).toBe(true);
    await as(PHB, (db) => noteRequest(db, key(), transfer, { ...q, requestNo: "SP-02/2027", file: PNG }));
    const after = await as(PHB, (db) => transferCase(db, transfer));
    expect([after.request!.request_no, after.papers.map((p) => p.purpose)]).toEqual(["SP-02/2027", ["request"]]);
  });

  it("a file is read by who reads the transfer, and each download is in the audit log", async () => {
    const { transfer } = await shipped();
    await receive(transfer, "5");
    const id = (await as(MGR, (db) => transferCase(db, transfer))).papers[0].id;
    for (const p of [OWN, MGR, MGR2, PH, PHB, AU]) expect((await as(p, (db) => transferFile(db, "transfer", id))).content.equals(PNG.content)).toBe(true);
    for (const p of [BOWN, BPH]) expect(await why(as(p, (db) => transferFile(db, "transfer", id)))).toBe("ERR_NOT_FOUND: file not found");
    expect(await why(as(DOC, (db) => transferFile(db, "transfer", id)))).toMatch(/^ERR_FORBIDDEN/);
    expect((await one(`select count(*)::int c from audit_events where object_id = $1 and reason_code = 'stock_paper_downloaded'`, [transfer])).c).toBe(6);
  });

  it("a held batch is released only with a reason and a file (STOCK-14)", async () => {
    const batch = await bought(gauze, `KR-${++serial}`, "4", 1_000);
    await as(PH, (db) => holdBatch(db, key(), batch, "temperature_excursion", "Kulkas mati semalam"));
    expect(await why(as(PH, (db) => holdBatch(db, key(), batch, "active", "Aman dipakai")))).toBe("ERR_INVALID_INPUT: release_evidence");
    expect(await why(as(PH, (db) => releaseBatch(db, key(), batch, "Aman dipakai", null)))).toBe("ERR_INVALID_INPUT: release_evidence");
    expect(await why(as(PH, (db) => releaseBatch(db, key(), batch, "", PNG)))).toBe("ERR_INVALID_INPUT: state or reason");
    for (const p of [OWN, MGR, PU]) expect(await why(as(p, (db) => releaseBatch(db, key(), batch, "Aman dipakai", PNG)))).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [PHB, BPH]) expect(await why(as(p, (db) => releaseBatch(db, key(), batch, "Aman dipakai", PNG)))).toBe("ERR_NOT_FOUND: batch not found");
    const k = key();
    await as(PH, (db) => releaseBatch(db, k, batch, "Suhu tercatat aman", PNG));
    expect((await as(PH, (db) => releaseBatch(db, k, batch, "Suhu tercatat aman", PNG))).replayed).toBe(true);
    expect((await one(`select state from stock_batches where id = $1`, [batch])).state).toBe("active");
    const id = (await one(`select id from stock_batch_release_papers where batch_id = $1`, [batch])).id;
    expect((await as(AU, (db) => transferFile(db, "release", id))).fileName).toBe("paket.png");
    expect(await why(as(PHB, (db) => transferFile(db, "release", id)))).toBe("ERR_NOT_FOUND: file not found");
  });
});

describe("the Owner's home (c-base-2)", () => {
  it("counts every unsettled transfer of the clinic once, opens the only one, and hides nothing it could not read", async () => {
    const item = async (p: P, branches: string[]) => (await as(p, (db) => loadAttention(db, "owner", branches, null))).find((x) => x.key === "selisih_transfer");
    const listed = async () => new Set([...await as(OWN, (db) => openTransfers(db, A.b1)), ...await as(OWN, (db) => openTransfers(db, A.b2))].map((x) => x.id)).size;
    const before = await listed();
    const { transfer } = await shipped();
    await receive(transfer, "4", "1");
    expect(await listed()).toBe(before + 1);
    expect(await item(OWN, [A.b1, A.b2])).toEqual({ key: "selisih_transfer", count: before + 1, href: before === 0 ? `/pembelian/transfer/${transfer}` : "/pembelian/transfer" });
    expect(await item(BOWN, [B.b1])).toEqual({ key: "selisih_transfer", count: 0, href: "/pembelian/transfer" });
    for (const branches of [[A.b1, B.b1], []]) expect(await item(OWN, branches)).toMatchObject({ state: "unavailable" });
  });
});

// Last: what the manager records here counts towards the limit of the day.
describe("nobody else is left to decide", () => {
  it("the request page tells an owner who sent the goods why they may not decide, not that a manager decides instead", async () => {
    const me = await person(A, "pharmacist", A.b1);
    const boss = await addRole(me, "owner");
    const t = await shipped({ by: me, item: await fresh(), cost: 1_000_000 });
    await receive(t.transfer, "4");
    const asked = await decide(MGR, await diff(t.transfer), { lost: "2" });
    const id = (await one(`select approval_id from depot_transfer_decisions where id = $1`, [asked.id])).approval_id as string;
    expect((await as(boss, (db) => inboxDetail(db, { staffId: me.staffId, role: "owner" }, id)))?.blocked).toBe("own-transfer");
    expect((await as(OWN, (db) => inboxDetail(db, { staffId: OWN.staffId, role: "owner" }, id)))?.blocked).toBeNull();
    await as(OWN, (db) => decideApproval(db, id, true));
    await h.admin.query(`update memberships set effective_to = now() where id = (select membership_id from staff where id = $1)`, [me.staffId]);
  });
  it("the owner who sent it (N3): another owner decides, else the sending branch's manager records and the owner approves, else alone with a reason and a mark", async () => {
    const me = await person(A, "pharmacist", A.b1);
    const boss = await addRole(me, "owner");
    const put = async (cost = 1_000) => { const t = await shipped({ by: me, item: await fresh(), cost }); await receive(t.transfer, "4"); return { ...t, f: await diff(t.transfer) }; };
    const free = async (p: P[], on: boolean) => { for (const x of p) await h.admin.query(`update memberships set effective_to = ${on ? "null" : "now()"} where id = (select membership_id from staff where id = $1)`, [x.staffId]); };
    const says = async (t: string) => { const c = await as(boss, (db) => transferCase(db, t)); return [c.can_decide, c.alone, c.decided_by]; };
    const a = await put();
    const big = await put(6_000_000); // above the limit only an owner approves: the one who sent it, because no other is left
    expect(await says(a.transfer)).toEqual([false, false, "owner"]);
    const mgrs = (await h.admin.query(`select distinct r.staff_id from staff_roles r join staff_branches b on b.staff_role_id = r.id where r.tenant_id = $1 and r.role = 'manager' and b.branch_id = $2`, [A.tenantId, A.b1])).rows.map((x) => ({ staffId: x.staff_id }) as P);
    const owners = (await h.admin.query(`select distinct staff_id from staff_roles where tenant_id = $1 and role = 'owner' and staff_id <> $2`, [A.tenantId, me.staffId])).rows.map((x) => ({ staffId: x.staff_id }) as P);
    try {
      await free(owners, false);
      expect(await says(a.transfer)).toEqual([false, false, "manager"]);
      expect(await why(decide(boss, a.f, { lost: "2" }))).toBe("ERR_FORBIDDEN: transfer_manager_first");
      const asked = await decide(MGR, big.f, { lost: "2" });
      expect(asked.level).toBe("owner");
      await as(boss, async (db) => decideApproval(db, (await one(`select approval_id a from depot_transfer_decisions where id = $1`, [asked.id])).a, true));
      expect((await one(`select state from depot_transfer_decisions where id = $1`, [asked.id])).state).toBe("posted");
      await free(mgrs, false);
      expect(await says(a.transfer)).toEqual([true, true, null]);
      expect(await why(decide(boss, a.f, { lost: "2", reason: "pendek" }))).toBe("ERR_INVALID_INPUT: alone_reason");
      const k = key();
      expect((await decide(boss, a.f, { lost: "2", reason: "Kurir tidak bisa menunjukkan bukti" }, k)).state).toBe("posted");
      expect((await decide(boss, a.f, { lost: "2", reason: "Kurir tidak bisa menunjukkan bukti" }, k)).replayed).toBe(true);
      const rows = (await as(boss, (db) => unusual(db, { from: wibDay(-1), to: wibDay(0), branchId: null }))).rows.filter((r) => r.kind === "own_decision");
      expect(rows.map((r) => r.subject_id).sort()).toEqual([a.transfer, big.transfer].sort());
      expect(rows.every((r) => r.marks.includes("transfer"))).toBe(true);
    } finally { await free([...owners, ...mgrs], true); }
  });
  it("another owner who also manages the sending branch put it forward as manager: the owner who sent it cannot answer, the other takes it back and decides as owner", async () => {
    const sender = await person(A, "pharmacist", A.b1);
    const boss = await addRole(sender, "owner");
    const second = await person(A, "manager", A.b1);
    const secondOwner = await addRole(second, "owner");
    const t = await shipped({ by: sender, item: await fresh(), cost: 6_000_000 }); await receive(t.transfer, "4");
    const f = await diff(t.transfer);
    const asked = await decide(second, f, { lost: "2" });
    const ap = (await one(`select approval_id a from depot_transfer_decisions where id = $1`, [asked.id])).a;
    expect(await why(as(boss, (db) => decideApproval(db, ap, true)))).toBe("ERR_FORBIDDEN: transfer_involved");
    expect(await why(as(secondOwner, (db) => decideApproval(db, ap, true)))).toMatch(/^ERR_APPROVER_IS_REQUESTER/);
    await as(secondOwner, (db) => cancelApproval(db, ap));
    expect((await decide(secondOwner, f, { lost: "2" })).state).toBe("posted");
  });
});
