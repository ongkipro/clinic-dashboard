// The bill of a request for products (0656, DEC-377), through the action of Jual Cepat on a real database: one sale and one row between request and bill, written
// together; a second bill only after the desk saw the first; the request itself is finished by the answer alone (DEC-375). Synthetic data (MIG-2).
import { AsyncLocalStorage } from "node:async_hooks";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Each press carries its own context, so two people can press at the same moment.
const io = { ctx: new AsyncLocalStorage<unknown>(), pool: null as unknown };
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("../../src/modules/org/context/store", () => ({ CONTEXT_COOKIE: "clinic_context", requestContext: async () => ({ kind: "ok", active: { context: io.ctx.getStore() } }), appPool: async () => io.pool }));

import { issueAction, type KasirFormState } from "../../src/app/(app)/kasir/actions";
import { payState } from "../../src/app/(app)/kasir/labels";
import { BILL, shownBills } from "../../src/app/(app)/jadwal/permintaan-pasien/labels";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { publish } from "../../src/modules/catalog/catalog";
import { issueKasirInvoice, kasirInvoice, openKasirInvoice, receivePayment, requestVoid } from "../../src/modules/cashier/kasir/kasir";
import { requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { takeOffLine } from "../../src/modules/cashier/refunds/refunds";
import { answerRequest, linkRequestBill, pageRequests, requestBills } from "../../src/modules/crm/patient-page/links";
import { freeStock } from "../../src/modules/inventory/free";
import { receiveStock, saveItem } from "../../src/modules/inventory/stock";
import { SENT_BEFORE } from "../../src/lib/refusal-text";
import { resolveContext } from "../../src/modules/org/identity";
import { mergePatients } from "../../src/modules/patients/merge/merge";
import { code, dayAt, key, type P, packageWorld, type PackageWorld, why } from "../packages/package-world";

let w: PackageWorld, CS: P, RO: P, FOB: P, cream: string, rare: string, n = 0;
const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;
const PRICE = 150_000;

async function product(c: string, name: string, stock: boolean) {
  const item = (await w.as(w.OWN, (db) => publish(db, { kind: "product", code: c }, { name, tax_category: "non_object", tax_basis: "Barang", normal_price: PRICE } as never, "Produk"))).itemId;
  const s = await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: item, unit: "tube", storage: "ruang", highValue: false, active: true, registrationNo: "NA18200100123" } as never)) as { itemId: string };
  if (stock) await w.as(w.PH, (db) => receiveStock(db, key(), null, { itemId: s.itemId, batchNo: `B-${c}`, expiry: dayAt(300), quantity: "90", reason: "stok_awal" }));
  return item;
}
/** A patient with an open request at branch 1 (how it is sent: products-again.test.ts). */
async function asked(item = cream, of?: string) {
  const patient = of ?? await w.patient(w.A, w.A.b1, `Pasien Tagihan ${++n}`);
  const id = (await q(`insert into patient_page_requests (tenant_id, branch_id, patient_id, kind, items, command_key) values ($1, $2, $3, 'produk', $4, $5) returning id`,
    [w.A.tenantId, w.A.b1, patient, JSON.stringify([{ item_id: item, code: "RB", name: "Krim", quantity: 1 }]), key()]))[0].id as string;
  return { id, patient, item };
}
type Asked = Awaited<ReturnType<typeof asked>>;
/** One press of Terbitkan Tagihan: the bill it opened, or the answer of the form. */
async function press(r: Asked, over: Record<string, string> = {}, by = w.FO): Promise<string | KasirFormState> {
  const ctx = await resolveContext(w.app, by.acc, { tenantId: by.tenantId, actingRole: by.role, activeBranchId: by.branch });
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: by.tenantId, ctx_r: by.role, ctx_b: by.branch ?? "", key: key(), "item:0": r.item, "qty:0": "1", patient: r.patient, request: r.id, ...over })) if (v || k === "ctx_b") f.set(k, v);
  return io.ctx.run(ctx, () => issueAction({}, f)).catch((e: Error) => { const m = /^redirect \/kasir\/(.+)$/.exec(e.message); if (!m) throw e; return m[1]; });
}
const bill = async (r: Asked, over: Record<string, string> = {}, by = w.FO) => { const x = await press(r, over, by); if (typeof x !== "string") throw new Error(JSON.stringify(x)); return x; };
/** A press that is refused or asked about. Whatever the answer is, nothing of the sale stays. */
const said = async (r: Asked, over: Record<string, string> = {}, by = w.FO) => {
  const before = await stored();
  const x = await press(r, over, by);
  if (typeof x === "string") throw new Error(`a bill was made: ${x}`);
  expect(await stored()).toEqual(before);
  return x;
};
const bills = (r: Asked, by = w.FO) => w.as(by, (db) => requestBills(db, [r.id]));
const counts = async () => (await q(`select (select count(*) from invoices)::int i, (select count(*) from patient_page_request_bills)::int l, (select count(*) from dispensings)::int d`))[0];
/** Everything a sale writes: bills, their lines, the rows at the requests, what is to be handed over, the stock itself and what of it is still free. */
const stored = async () => ({
  ...(await counts()),
  ...(await q(`select (select count(*) from invoice_lines)::int lines, (select count(*) from dispensing_lines)::int handed, (select count(*) from stock_movements)::int moves, (select count(*) from stock_waits)::int waits,
    (select md5(coalesce(string_agg(to_jsonb(b)::text, ',' order by to_jsonb(b)::text), '')) from batch_holdings b) holdings`))[0],
  free: await w.as(w.FO, (db) => freeStock(db, w.A.b1, [cream, rare])),
});
/** What `run` added to all of that. The same as one plain sale: nothing of a refused one beside it stayed. */
const added = async (run: () => Promise<unknown>) => {
  const flat = async () => { const { holdings, free, ...n } = await stored(); void holdings; return { ...n, cream: Number(free[cream]?.free ?? 0) } as Record<string, number>; };
  const a = await flat(); await run(); const b = await flat();
  return Object.fromEntries(Object.keys(b).map((k) => [k, b[k] - a[k]]));
};
/** A counter bill that is issued but stands at no request yet. */
const sale = (patient: string | null, by = w.FO) => w.as(by, async (db) => {
  const { invoiceId } = await openKasirInvoice(db, key(), { counter: true, patientId: patient });
  await issueKasirInvoice(db, key(), invoiceId, [{ itemId: cream, quantity: 1 }]);
  return invoiceId;
});
const link = (request: string, invoice: string, seen: string | null = null, by = w.FO) => why(w.as(by, (db) => linkRequestBill(db, key(), request, invoice, seen)));
/** The presses start behind the clinic's lock and are let go together, so their transactions really overlap. */
async function together<R>(...presses: (() => Promise<R>)[]): Promise<R[]> {
  const gate = await w.owner.connect();
  try {
    await gate.query("begin");
    await gate.query("select pg_advisory_xact_lock(hashtextextended('staff_access:' || $1::text, 0))", [w.A.tenantId]);
    const out = Promise.all(presses.map((x) => x()));
    out.catch(() => undefined);
    await expect.poll(async () => (await q(`select count(*)::int n from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`))[0].n, { timeout: 15_000 }).toBe(presses.length);
    await gate.query("commit");
    return await out;
  } finally {
    await gate.query("rollback").catch(() => undefined);
    gate.release();
  }
}
const voided = async (id: string) => { const { approvalId } = await w.as(w.FO, (db) => requestVoid(db, key(), id, "Salah input item")); await w.as(w.MGR, (db) => decideApproval(db, approvalId, true)); };
const pay = (id: string, amount: number) => w.as(w.FO, (db) => receivePayment(db, key(), id, [{ method: "cash", amount, cashTendered: amount }]));

beforeAll(async () => {
  w = await packageWorld();
  io.pool = w.app;
  CS = await w.person(w.A, "central_cs"); RO = await w.person(w.A, "records_officer");
  FOB = await w.person(w.A, "fo_cashier");
  cream = await product("RB-CRM", "Krim Pelembap", true); rare = await product("RB-HBS", "Serum Habis", false);
}, 300_000);
afterAll(() => w?.close());

describe("the bill of a request", () => {
  it("stands at the request with its state, and the request still waits for its answer", async () => {
    const r = await asked(), before = (await q(`select to_jsonb(x) j from patient_page_requests x where id = $1`, [r.id]))[0].j;
    expect(await bills(r)).toEqual([]);
    const id = await bill(r);
    expect(await bills(r)).toEqual([{ request_id: r.id, id, number: expect.stringMatching(/^INV-/), state: "unpaid", live: true }]);
    await pay(id, PRICE);
    expect(await bills(r)).toMatchObject([{ id, state: "paid", live: true }]);
    expect((await q(`select to_jsonb(x) j from patient_page_requests x where id = $1`, [r.id]))[0].j).toEqual(before);
    expect((await w.as(w.FO, (db) => pageRequests(db))).some((x) => x.id === r.id)).toBe(true);
    await w.as(w.FO, (db) => answerRequest(db, key(), r.id, "Sudah kami siapkan."));
    expect(await bills(r)).toMatchObject([{ id, state: "paid" }]);
  });
  it("the bill offers the answer while the patient waits, to the desk of its request only, and no longer after it", async () => {
    const { AskedBill } = await import("../../src/app/(app)/jadwal/permintaan-pasien/asked");
    const r = await asked(), other = await asked(), id = await bill(r), second = await bill(r, { seen: id }), plain = await bill(other, { request: "" });
    const at = async (invoice: string, by = w.FO) => {
      const ctx = await resolveContext(w.app, by.acc, { tenantId: by.tenantId, actingRole: by.role, activeBranchId: by.branch });
      const out = await io.ctx.run(ctx, () => AskedBill({ ctx: { r: by.role } as never, invoice }));
      return ((out ?? []) as { key: string | null }[]).map((x) => x.key);
    };
    expect([await at(id), await at(second), await at(plain), await at(id, w.FIN)]).toEqual([[r.id], [r.id], [], []]);
    await w.as(w.FO, (db) => answerRequest(db, key(), r.id, "Sudah kami siapkan."));
    expect(await at(id)).toEqual([]);
  });
  it("a sale without a request leaves no row; a request already answered can still be billed", async () => {
    const r = await asked(), before = await counts();
    await bill(r, { request: "" });
    expect(await counts()).toMatchObject({ i: before.i + 1, l: before.l });
    await w.as(w.FO, (db) => answerRequest(db, key(), r.id, "Silakan datang."));
    const id = await bill(r);
    expect(await bills(r)).toMatchObject([{ id, state: "unpaid" }]);
  });
  it("the same press again, one after another or at once, is one sale and one row", async () => {
    const one = await added(async () => bill(await asked())), r = await asked(), k = key();
    expect(await added(async () => {
      const [a, b] = await Promise.all([bill(r, { key: k }), bill(r, { key: k })]);
      expect(a).toBe(b);
      expect(await bill(r, { key: k })).toBe(a);
    })).toEqual(one);
    expect(one).toMatchObject({ i: 1, l: 1, d: 1, lines: 1, cream: 0 }); // goods leave the free stock when they are paid
  });
  it("two people at once: one bill, and the other is told; nothing of the refused sale stays", async () => {
    const one = await added(async () => bill(await asked())), r = await asked();
    expect(await added(async () => {
      const out = await together(() => press(r), () => press(r, {}, FOB));
      const made = out.filter((x) => typeof x === "string"), told = out.filter((x) => typeof x !== "string");
      expect([made.length, told.length]).toEqual([1, 1]);
      expect(told[0]).toMatchObject({ n: 1, billed: { bill: { id: made[0], state: "unpaid" }, later: "" } });
      expect((told[0] as KasirFormState).error).toBeUndefined();
    })).toEqual(one);
  });
  it("two people who both saw the first bill: one second bill, and the other is told of that one", async () => {
    const one = await added(async () => bill(await asked())), r = await asked(), first = await bill(r);
    expect(await added(async () => {
      const out = await together(() => press(r, { seen: first }), () => press(r, { seen: first }, FOB));
      const made = out.filter((x) => typeof x === "string"), told = out.filter((x) => typeof x !== "string");
      expect([made.length, told.length]).toEqual([1, 1]);
      expect(told[0]).toMatchObject({ billed: { bill: { id: made[0] } } });
      expect((await bills(r)).map((b) => b.id)).toEqual([made[0], first]);
    })).toEqual(one);
  });
  it("the press that made the second bill, sent again, finds that bill; its key does not serve another request", async () => {
    const r = await asked(), first = await bill(r), k = key();
    const second = await bill(r, { key: k, seen: first }), before = await stored();
    expect(second).not.toBe(first);
    expect(await bill(r, { key: k, seen: first })).toBe(second);
    expect(await stored()).toEqual(before);
    const twin = await asked(cream, r.patient); // the same patient and product: only the request differs
    expect((await said(twin, { key: k, seen: first })).error).toBe(SENT_BEFORE);
    expect(await bills(twin)).toEqual([]);
  });
  it("the first bill still counts after the second one was cancelled", async () => {
    const r = await asked(), first = await bill(r), second = await bill(r, { seen: first });
    await voided(second);
    expect((await bills(r)).map((b) => [b.id, b.live])).toEqual([[second, false], [first, true]]);
    expect((await said(r)).billed?.bill.id).toBe(first);
    expect((await said(r, { seen: second })).billed?.bill.id).toBe(first);
    await bill(r, { seen: first });
  });
  it("a bill paid in part, one that waits for a refund and one refunded in part are in force too", async () => {
    const r = await asked(), id = await bill(r);
    await pay(id, 50_000);
    expect((await said(r)).billed?.bill).toMatchObject({ id, state: "part" });
    await pay(id, 100_000);
    const line = (await q(`select id from invoice_lines where invoice_id = $1`, [id]))[0].id as string;
    const { approval_id } = await w.as(w.FO, (db) => requestRefund(db, key(), line, { amount: 50_000, reason: "Tidak jadi diambil", destination: "balance", cause: "patient", patientAgreed: true }));
    expect(approval_id).toBeTruthy(); // still only asked
    expect((await said(r)).billed?.bill).toMatchObject({ id, state: "paid" });
    await w.as(w.OWN, (db) => decideApproval(db, approval_id!, true, "Setuju"));
    expect((await said(r)).billed?.bill).toMatchObject({ id, state: "paid" });
  });
  it("a second bill beside an open or paid one only after the desk saw that one", async () => {
    const r = await asked(), first = await bill(r);
    expect((await said(r)).billed?.bill.id).toBe(first);
    await pay(first, PRICE);
    expect((await said(r)).billed?.bill).toMatchObject({ id: first, state: "paid" });
    const second = await bill(r, { seen: first });
    // who saw only the first is told of the second
    expect((await said(r, { seen: first })).billed?.bill.id).toBe(second);
    expect((await said(r, { seen: key() })).billed?.bill.id).toBe(second);
    expect(shownBills(await bills(r), r.id).map((b) => b.id)).toEqual([second, first]);
  });
  it("a cancelled bill is shown as cancelled and a new one needs no question", async () => {
    const r = await asked(), first = await bill(r);
    const { approvalId } = await w.as(w.FO, (db) => requestVoid(db, key(), first, "Salah input item"));
    expect(await bills(r)).toMatchObject([{ state: "cancel_asked", live: true }]);
    expect((await said(r)).billed?.bill.id).toBe(first);
    await w.as(w.MGR, (db) => decideApproval(db, approvalId, true));
    expect(shownBills(await bills(r), r.id)).toMatchObject([{ id: first, state: "cancelled", live: false }]);
    const second = await bill(r);
    expect((await bills(r)).map((b) => [b.id, b.state])).toEqual([[second, "unpaid"], [first, "cancelled"]]);
    expect(shownBills(await bills(r), r.id).map((b) => b.id)).toEqual([second]);
    await voided(second);
    expect(shownBills(await bills(r), r.id).map((b) => b.id)).toEqual([second]); // the newest one that ended
  });
  it("the words are those of the cashier's own list; money given back whole ends the bill", async () => {
    const r = await asked(), id = await bill(r);
    const both = async () => { const i = await w.as(w.FO, (db) => kasirInvoice(db, id)); return [BILL[(await bills(r))[0].state].label, payState(i).label]; };
    for (const amount of [0, 50_000, 100_000]) { if (amount) await pay(id, amount); const [mine, theirs] = await both(); expect(mine).toBe(theirs); }
    expect((await bills(r))[0].state).toBe("paid");
    const line = (await q(`select id from invoice_lines where invoice_id = $1`, [id]))[0].id as string;
    const back = (amount: number) => w.as(w.FO, (db) => requestRefund(db, key(), line, { amount, reason: "Tidak jadi diambil", destination: "balance", cause: "patient", patientAgreed: true }));
    const part = await back(50_000);
    expect(await bills(r)).toMatchObject([{ state: "paid", live: true }]); // only asked
    await w.as(w.OWN, (db) => decideApproval(db, part.approval_id!, true, "Setuju"));
    expect(await bills(r)).toMatchObject([{ state: "paid", live: true }]); // a part went back
    const rest = await back(100_000);
    if (rest.approval_id) await w.as(w.OWN, (db) => decideApproval(db, rest.approval_id!, true, "Setuju"));
    expect(await bills(r)).toMatchObject([{ state: "refunded", live: false }]);
    await bill(r);
  });
  it("items taken off a bill with a payment: the rest counts, and a bill without any item left is over", async () => {
    const r = await asked(), id = await bill(r, { "item:1": rare, "qty:1": "1", later: "1" });
    await pay(id, 50_000);
    const lines = (await q(`select l.id from invoice_lines l where l.invoice_id = $1 order by l.item_id = $2 desc`, [id, rare])).map((x) => x.id as string);
    const off = (line: string) => w.as(w.FO, (db) => takeOffLine(db, key(), line, { quantity: 1, cause: "patient", reason: "Pasien batal satu produk" }));
    const same = async () => { const i = await w.as(w.FO, (db) => kasirInvoice(db, id)), [b] = await bills(r); expect(BILL[b.state].label).toBe(payState(i).label); return b; };
    await off(lines[0]);
    expect(await same()).toMatchObject({ live: true });
    expect((await said(r)).billed?.bill.id).toBe(id); // still in force for the sale as well
    await off(lines[1]);
    expect(await same()).toMatchObject({ state: "emptied", live: false });
    await bill(r);
  });
  it("goods that are not there are asked about once, also when the bill in force is asked about after them", async () => {
    const r = await asked(rare);
    expect((await said(r)).short).toHaveLength(1);
    const first = await bill(r, { later: "1" });
    const told = await said(r, { later: "1" });
    expect(told.billed).toMatchObject({ bill: { id: first }, later: `${rare}:1` });
    expect((await said(r, { seen: first, later: told.billed!.later, "qty:0": "2" })).short).toHaveLength(1); // another number is another question
    await bill(r, { seen: first, later: told.billed!.later });
  });
});

describe("a list of requests", () => {
  it("each row shows its own bills, a live one before a newer one that ended; the manager bills as the desk does", async () => {
    const a = await asked(), b = await asked(), none = await asked(), first = await bill(a), second = await bill(a, { seen: first }), other = await bill(b, {}, w.MGR);
    await voided(second);
    const all = await w.as(w.FO, (db) => requestBills(db, [a.id, b.id, none.id]));
    expect([a, b, none].map((r) => shownBills(all, r.id).map((x) => x.id))).toEqual([[first], [other], []]);
  });
});

describe("what is refused leaves no sale", () => {
  it("another patient or none, another branch, another clinic, another kind of request, a role that does not sell for patients", async () => {
    const r = await asked(), other = await asked(), before = await counts();
    const question = (await q(`insert into patient_page_requests (tenant_id, branch_id, patient_id, kind, note, command_key) values ($1, $2, $3, 'tanya', 'Boleh berenang?', $4) returning id`, [w.A.tenantId, w.A.b1, r.patient, key()]))[0].id as string;
    const GONE = /tidak ditemukan di cabang ini/;
    expect((await said(r, { patient: other.patient })).error).toMatch(/bukan pasien yang meminta/);
    expect((await said(r, { patient: "" })).error).toMatch(/bukan pasien yang meminta/);
    expect((await said(r, { later: "1" }, w.FO2)).error).toMatch(GONE);
    expect((await said(r, { request: question })).error).toMatch(GONE);
    expect((await said(r, { request: key() })).error).toMatch(GONE);
    expect((await said(r, { request: "bukan-id" })).error).toBeTruthy();
    expect(await code(w.as(w.BMGR, (db) => linkRequestBill(db, key(), r.id, key(), null)))).toBe("ERR_NOT_FOUND");
    for (const by of [w.FIN, w.OWN]) expect((await said(r, { branch: w.A.b1 }, by)).error).toMatch(/tidak memiliki akses/);
    expect(await counts()).toEqual(before);
    for (const by of [CS, w.DOC, w.BC, w.PH, w.AU]) expect(await code(w.as(by, (db) => linkRequestBill(db, key(), r.id, key(), null)))).toBe("ERR_FORBIDDEN");
  });
  it("a bill of another request, a draft and a bill that is no counter sale", async () => {
    const r = await asked(), id = await bill(r), twin = (await q(`insert into patient_page_requests (tenant_id, branch_id, patient_id, kind, items, command_key) select tenant_id, branch_id, patient_id, kind, items, $2 from patient_page_requests where id = $1 returning id`, [r.id, key()]))[0].id as string;
    expect(await link(twin, id)).toBe("ERR_VERSION_CONFLICT:request_other");
    const open = async (counter: boolean) => (await w.as(w.FO, (db) => openKasirInvoice(db, key(), { counter, patientId: r.patient }))).invoiceId;
    expect(await link(twin, await open(true))).toBe("ERR_INVALID_INPUT:request_counter_only");
    const plain = await open(false);
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), plain, [{ itemId: w.facial, quantity: 1 }]));
    expect(await link(twin, plain)).toBe("ERR_INVALID_INPUT:request_counter_only");
  });
  it("the database refuses by itself, whatever the action checked: real issued bills, put to the request directly", async () => {
    const r = await asked(), other = await asked(), mine = await sale(r.patient);
    const question = (await q(`insert into patient_page_requests (tenant_id, branch_id, patient_id, kind, note, command_key) values ($1, $2, $3, 'tanya', 'Buka jam berapa?', $4) returning id`, [w.A.tenantId, w.A.b1, r.patient, key()]))[0].id as string;
    const theirs = await sale(other.patient), nobody = await sale(null), elsewhere = await sale(r.patient, w.FO2);
    const before = await stored();
    expect(await link(r.id, theirs)).toBe("ERR_INVALID_INPUT:request_patient");
    expect(await link(r.id, nobody)).toBe("ERR_INVALID_INPUT:request_patient");
    expect(await link(question, mine)).toBe("ERR_NOT_FOUND:product request not found");
    // the same patient at two branches: from either side
    expect(await link(r.id, elsewhere)).toBe("ERR_NOT_FOUND:invoice not found");
    for (const by of [w.FO2, w.MGR2]) expect(await link(r.id, elsewhere, null, by)).toBe("ERR_NOT_FOUND:product request not found");
    for (const by of [w.FIN, w.OWN, RO, CS]) expect(await link(r.id, mine, null, by)).toMatch(/^ERR_FORBIDDEN:/);
    expect(await stored()).toEqual(before);
    expect(await link(r.id, mine)).toBe("ok"); // nothing but the reasons above stood in the way
    const next = await sale(r.patient), linked = await stored();
    for (const seen of [null, key(), next]) expect(await link(r.id, next, seen)).toBe("ERR_VERSION_CONFLICT:request_billed");
    expect(await stored()).toEqual(linked);
    expect(await link(r.id, next, mine)).toBe("ok");
    expect(await link(r.id, await sale(r.patient), mine)).toBe("ERR_VERSION_CONFLICT:request_billed"); // stale: `next` is newer
  });
  it("request on one duplicate, bill on another, both merged into a third record", async () => {
    const r = await asked(), twin = await w.patient(w.A, w.A.b1, `Pasien Ganda ${++n}`), kept = await w.patient(w.A, w.A.b1, `Pasien Tetap ${++n}`), id = await sale(twin);
    expect(await link(r.id, id)).toBe("ERR_INVALID_INPUT:request_patient"); // not merged yet
    for (const gone of [r.patient, twin]) await w.as(RO, (db) => mergePatients(db, key(), kept, gone, "Pasien yang sama, terdaftar tiga kali"));
    expect(await q(`select (select patient_id from patient_page_requests where id = $1) asked, (select patient_id from invoices where id = $2) billed`, [r.id, id])).toEqual([{ asked: r.patient, billed: twin }]);
    expect(await link(r.id, id)).toBe("ok");
    expect(await bills(r)).toMatchObject([{ id }]);
  });
  it("a merged record is the same person", async () => {
    const r = await asked(), kept = await w.patient(w.A, w.A.b1, `Pasien Tetap ${++n}`);
    await w.as(RO, (db) => mergePatients(db, key(), kept, r.patient, "Pasien yang sama, terdaftar dua kali"));
    const id = await bill(r, { patient: kept });
    expect(await bills(r)).toMatchObject([{ id }]);
  });
});

describe("who reads it", () => {
  it("the desk and the manager of the branch with the way to the bill, Central CS its state only; no other branch, clinic or role", async () => {
    const r = await asked(), id = await bill(r);
    expect(await bills(r, w.MGR)).toMatchObject([{ id }]);
    expect(await bills(r, CS)).toMatchObject([{ id: null, number: expect.stringMatching(/^INV-/), state: "unpaid" }]);
    for (const by of [w.FO2, w.MGR2, w.BMGR]) expect(await bills(r, by)).toEqual([]);
    for (const by of [w.DOC, w.BC, w.FIN, w.OWN, w.AU, w.PH, RO]) expect(await code(bills(r, by))).toBe("ERR_FORBIDDEN");
  });
  it("the row never changes and is never deleted", async () => {
    const r = await asked();
    await bill(r);
    for (const sql of ["update patient_page_request_bills set created_at = now()", "delete from patient_page_request_bills", "truncate patient_page_request_bills"]) await expect(q(sql)).rejects.toMatchObject({ code: "42501" });
    // the app itself has no right on the table: not to read, forge, change or remove a row
    const free = await sale(r.patient);
    for (const sql of ["select * from patient_page_request_bills", "update patient_page_request_bills set created_at = now()", "delete from patient_page_request_bills",
      `insert into patient_page_request_bills (tenant_id, branch_id, request_id, invoice_id, linked_by, linked_as) values ('${w.A.tenantId}', '${w.A.b1}', '${r.id}', '${free}', '${w.FO.staffId}', 'fo_cashier')`])
      await expect(w.as(w.FO, (db) => db.query(sql)), sql).rejects.toMatchObject({ code: "42501", message: "permission denied for table patient_page_request_bills" });
  });
});
