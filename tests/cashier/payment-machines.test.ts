// MF-7 (0538) EDC machines and QRIS stickers: a payment can name its machine, the shift compares it with the slip, and a payout clears one machine. No amount moves by any of it,
// and a branch without machines works as before. Synthetic data (MIG-2); no bank is called.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { settlementDesk } from "../../src/modules/accounting/cash/bank";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { recordGatewaySettlement } from "../../src/modules/accounting/subledgers/subledgers";
import { issueKasirInvoice, openKasirInvoice, receivePayment, type Tender } from "../../src/modules/cashier/kasir/kasir";
import { addMachine, chooseMachines, dayMachines, openDays, paymentMachines, payoutMachines, saveSlips, setMachine, shiftMachines } from "../../src/modules/cashier/machines/machines";
import { feeIsOdd, machineOf, openGroups, seqOf } from "../../src/modules/cashier/machines/model";
import { slipState } from "../../src/modules/cashier/shifts/recap-text";
import { getShift, myShift, submitShiftCount } from "../../src/modules/cashier/shifts/shifts";
import { runOutboxBatch } from "../../src/workers/outbox";
import { dayAt, key, type P, packageWorld, why } from "../packages/package-world";

let w: Awaited<ReturnType<typeof packageWorld>>;
let bca: string, mandiri: string, qris: string, shift: string;
let n = 0;
const edc = (amount: number): Tender => ({ method: "edc", amount, details: { card_type: "Debit", bank: "BCA" } });
const scan = (amount: number): Tender => ({ method: "qris_manual", amount, details: { reference: `RRN${Date.now()}${++n}` } });
const cash = (amount: number): Tender => ({ method: "cash", amount, cashTendered: amount });
const machine = (over: Partial<Parameters<typeof addMachine>[2]> = {}) => ({ kind: "edc" as const, branchId: w.A.b1, name: "EDC BCA", bank: "BCA", usualDays: 1, feePercent: 0.7, ...over });
const add = (m: Parameters<typeof addMachine>[2], by = w.FIN, k = key()) => w.as(by, (db) => addMachine(db, k, m));
/** A paid bill of 600.000 with the machine of each tender; "" names none. */
async function paid(tenders: Tender[], machines: string[] = [], by: P = w.FO) {
  const pid = await w.patient(w.A, w.A.b1);
  const { invoiceId } = await w.as(by, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  await w.as(by, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }]));
  return w.as(by, async (db) => {
    const r = await receivePayment(db, key(), invoiceId, tenders);
    await chooseMachines(db, r.receipt_id, seqOf(tenders).map((seq, i) => ({ seq, machine: machines[i] ?? "" })));
    return r.receipt_id;
  });
}
const now = (by = w.FO, id = shift) => w.as(by, (db) => shiftMachines(db, id));
const slips = (rows: { machineId: string; total: number; reason?: string }[], by = w.FO, k = key(), id = shift) => w.as(by, (db) => saveSlips(db, k, id, rows.map((r) => ({ reason: "", ...r }))));
const q = async (sql: string, args: unknown[]) => (await w.h.admin.query(sql, args)).rows;
beforeAll(async () => { w = await packageWorld(); }, 300_000);
afterAll(() => w?.close());

describe("the machines of a branch", () => {
  it("without any, a shift asks nothing", async () => {
    await paid([edc(600_000)]);
    shift = (await w.as(w.FO, (db) => myShift(db, null)))!.id;
    expect(await now()).toMatchObject({ machines: [], unnamed: [] });
    expect(await w.as(w.OWN, (db) => dayMachines(db, w.A.b1, dayAt()))).toEqual([]);
    expect(await w.as(w.FIN, (db) => openDays(db, w.A.b1))).toMatchObject([{ method: "edc", machine_id: null, amount: 600_000, late: false }]);
  });
  it("finance, owner and the branch manager keep them; pressed twice is one; a name once per branch", async () => {
    const k = key();
    bca = await add(machine(), w.FIN, k);
    expect(await add(machine(), w.FIN, k)).toBe(bca);
    expect(await why(add(machine({ name: " edc  bca " })))).toBe("ERR_VERSION_CONFLICT:machine_exists");
    mandiri = await add(machine({ name: "EDC Mandiri", bank: "Mandiri" }), w.MGR);
    qris = await add(machine({ kind: "qris", name: "QRIS depan", bank: null, usualDays: null, feePercent: null }), w.OWN);
    for (const p of [w.FO, w.AU, w.NUR]) expect(await why(add(machine({ name: "Lain" }), p))).toContain("ERR_FORBIDDEN");
    expect(await why(add(machine({ name: "Lain", branchId: w.A.b2 }), w.MGR))).toContain("ERR_NOT_FOUND");
    expect(await why(add(machine({ kind: "paylater", branchId: null, bank: null, name: "Kredivo" }), w.MGR))).toContain("ERR_FORBIDDEN");
    expect(await why(add(machine({ kind: "paylater", branchId: null, bank: null, name: "Bukan Penyedia" })))).toBe("ERR_NOT_FOUND:provider not found");
    for (const bad of [{ name: "x" }, { usualDays: 91 }, { usualDays: -1 }, { feePercent: 51 }, { feePercent: 0.123 }, { branchId: null }]) expect(await why(add(machine({ name: "Lain", ...bad }))), JSON.stringify(bad)).toContain("ERR_INVALID_INPUT");
    expect((await w.as(w.FO, (db) => paymentMachines(db))).map((m) => m.name)).toEqual(["EDC BCA", "EDC Mandiri", "QRIS depan"]);
  });
  it("another clinic sees, changes and names none of them", async () => {
    expect(await w.as(w.BOWN, (db) => paymentMachines(db))).toEqual([]);
    expect(await why(w.as(w.BOWN, (db) => setMachine(db, bca, { active: false })))).toContain("ERR_NOT_FOUND");
    expect(await why(w.as(w.BOWN, (db) => shiftMachines(db, shift)))).toContain("ERR_NOT_FOUND");
    expect(await why(slips([{ machineId: bca, total: 0 }], w.BOWN))).toContain("ERR_");
    expect(await why(w.as(w.BOWN, (db) => addMachine(db, key(), machine())))).toContain("ERR_NOT_FOUND");
    for (const t of ["payment_machines", "payment_machine_uses", "shift_machine_slips", "gateway_settlement_machines"]) expect((await w.as(w.BOWN, (db) => db.query(`select 1 from ${t}`))).rows, t).toEqual([]);
  });
});

describe("a payment names its machine", () => {
  it("each tender of a split bill has its own; the payment taken before the machines is asked for", async () => {
    await paid([edc(400_000), cash(50_000), scan(150_000)], [bca, "", qris]);
    const d = await now();
    expect(d.machines.map((m) => [m.name, m.payments, Number(m.amount), m.slip])).toEqual([["EDC BCA", 1, 400_000, null], ["EDC Mandiri", 0, 0, null], ["QRIS depan", 1, 150_000, null]]);
    expect(d.unnamed).toMatchObject([{ method: "edc", amount: 600_000 }]);
    const u = d.unnamed[0];
    await w.as(w.FO, (db) => chooseMachines(db, u.receipt_id, [{ seq: u.seq, machine: mandiri }]));
    await w.as(w.FO, (db) => chooseMachines(db, u.receipt_id, [{ seq: u.seq, machine: mandiri }])); // pressed twice
    expect(await q(`select count(*)::int as n from payment_machine_uses u join payments p on p.id = u.payment_id where p.receipt_id = $1`, [u.receipt_id])).toEqual([{ n: 1 }]);
    expect((await now()).unnamed).toEqual([]);
  });
  it("a QRIS sticker takes no card, another branch's or a switched-off machine nothing; the whole payment stays away then", async () => {
    const before = await q(`select count(*)::int as n from payments`, []);
    expect(await why(paid([edc(600_000)], [qris]))).toBe("ERR_NOT_FOUND:machine not found");
    const far = await add(machine({ name: "EDC cabang dua", branchId: w.A.b2 }));
    expect(await why(paid([edc(600_000)], [far]))).toBe("ERR_NOT_FOUND:machine not found");
    await w.as(w.MGR, (db) => setMachine(db, mandiri, { active: false }));
    expect(await why(paid([edc(600_000)], [mandiri]))).toBe("ERR_NOT_FOUND:machine not found");
    expect(await q(`select count(*)::int as n from payments`, [])).toEqual(before);
    expect((await now()).machines.map((m) => m.name)).toContain("EDC Mandiri"); // it still has money of this shift
    await w.as(w.MGR, (db) => setMachine(db, mandiri, { active: true }));
    const [p] = await q(`select receipt_id, seq from payments where method = 'cash' order by received_at desc limit 1`, []);
    expect(await why(w.as(w.FO, (db) => chooseMachines(db, p.receipt_id, [{ seq: p.seq, machine: bca }])))).toContain("machine not found");
    expect(await why(w.as(w.FO3, (db) => chooseMachines(db, p.receipt_id, [{ seq: p.seq, machine: bca }])))).toContain("ERR_");
  });
});

describe("the slips at the end of a shift", () => {
  it("a slip that differs needs its reason, one that fits none; nothing about the money changes", async () => {
    const money = await w.as(w.FO, (db) => getShift(db, shift));
    expect(await why(slips([{ machineId: bca, total: 390_000 }]))).toBe("ERR_INVALID_INPUT:slip_reason");
    const k = key(), rows = [{ machineId: bca, total: 390_000, reason: "Satu transaksi batal di mesin" }, { machineId: qris, total: 150_000 }];
    expect(await slips(rows, w.FO, k)).toBe(2);
    expect(await slips(rows, w.FO, k)).toBe(2); // pressed twice
    expect(await q(`select count(*)::int as n from shift_machine_slips where shift_id = $1`, [shift])).toEqual([{ n: 2 }]);
    const d = await now();
    expect(d.machines.find((m) => m.id === bca)?.slip).toMatchObject({ total: 390_000, expected: 400_000, reason: "Satu transaksi batal di mesin" });
    expect(d.machines.find((m) => m.id === mandiri)?.slip).toBeNull();
    expect((await w.as(w.FO, (db) => getShift(db, shift))).expected).toEqual(money.expected);
    expect(await why(slips([{ machineId: bca, total: 1 }], w.FO3))).toContain("ERR_");
    expect(await why(slips([{ machineId: bca, total: 400_000 }], w.FIN))).toContain("ERR_FORBIDDEN");
  });
  it("Rekap Harian says it per machine; the shift closes without the missing slip; afterwards only the manager names a machine", async () => {
    const day = await w.as(w.MGR, (db) => dayMachines(db, w.A.b1, dayAt()));
    expect(day.map((m) => [m.name, Number(m.amount), slipState(m)])).toEqual([["EDC BCA", 400_000, "selisih −Rp10.000"], ["EDC Mandiri", 600_000, "slip belum diisi"], ["QRIS depan", 150_000, "cocok"]]);
    await w.as(w.FO, (db) => submitShiftCount(db, key(), shift, { countedCash: 50_000 }));
    expect((await w.as(w.MGR, (db) => getShift(db, shift))).shift.state).toBe("closed");
    const [p] = await q(`select receipt_id, seq from payments where method = 'edc' and shift_id = $1 order by received_at limit 1`, [shift]);
    expect(await why(w.as(w.FO, (db) => chooseMachines(db, p.receipt_id, [{ seq: p.seq, machine: bca }])))).toBe("ERR_FORBIDDEN:not your open shift");
    await w.as(w.MGR, (db) => chooseMachines(db, p.receipt_id, [{ seq: p.seq, machine: mandiri }]));
    expect(await slips([{ machineId: mandiri, total: 600_000 }], w.MGR)).toBe(1);
  });
  it("neither a slip nor the machine of a payment can be changed or removed afterwards", async () => {
    for (const t of ["payment_machine_uses", "shift_machine_slips"]) {
      await expect(w.h.admin.query(`delete from ${t}`)).rejects.toThrow();
      await expect(w.h.admin.query(`truncate ${t}`)).rejects.toThrow();
    }
    await expect(w.h.admin.query(`update payment_machines set name = 'Lain' where id = $1`, [bca])).rejects.toThrow(/keeps its name/);
  });
});

describe("what a machine still has to pay out", () => {
  const rec = (gross: number, over: Partial<Parameters<typeof recordGatewaySettlement>[2]> = {}, by = w.FIN, k = key()) => w.as(by, (db) =>
    recordGatewaySettlement(db, k, { branchId: w.A.b1, method: "edc", settledOn: dayAt(), gross, received: gross - 3_000, reference: `CAIR-${Date.now()}-${++n}`, machineId: bca, ...over }));
  const open = async () => Object.fromEntries(openGroups(await w.as(w.FIN, (db) => openDays(db, w.A.b1))).map((g) => [g.machine_id ?? "-", g.amount]));
  it("a payout of one machine clears that one and never more than it has; pressed twice is one payout", async () => {
    for (let i = 0; i < 20; i++) { const [x] = await runOutboxBatch(w.worker, [ledgerPostingConsumer], { worker: "mch", limit: 200, leaseSeconds: 5 }); if (x.done + x.skipped + x.failed === 0) break; }
    expect(await open()).toEqual({ [bca]: 400_000, [mandiri]: 600_000, [qris]: 150_000 });
    expect(await why(rec(400_001))).toBe("ERR_VERSION_CONFLICT:machine_above_open");
    expect(await why(rec(100_000, { machineId: qris }))).toContain("machine not found");
    expect(await why(rec(100_000, {}, w.FO))).toContain("ERR_FORBIDDEN");
    const k = key(), same = { reference: "CAIR-SAMA-1" };
    const { id } = await rec(300_000, same, w.FIN, k);
    expect((await rec(300_000, same, w.FIN, k)).id).toBe(id);
    expect(await open()).toEqual({ [bca]: 100_000, [mandiri]: 600_000, [qris]: 150_000 });
    expect(await w.as(w.FIN, (db) => payoutMachines(db, [id]))).toEqual(new Map([[id, bca]]));
    await rec(200_000, { machineId: null }); // one payout for several machines: the oldest money first
    const left = await open();
    expect(Object.values(left).reduce((a, b) => a + b, 0)).toBe(650_000);
    expect((await w.as(w.FIN, (db) => settlementDesk(db, { from: dayAt(-1), to: dayAt(), branchId: w.A.b1 }))).open.find((o) => o.method === "edc")?.amount).toBe(500_000);
  });
  it("money older than the usual days of its machine is late; without usual days it never is", async () => {
    expect((await w.as(w.FIN, (db) => openDays(db, null))).some((d) => d.late)).toBe(false);
    await w.h.admin.query(`alter table payments disable trigger user`);
    await w.h.admin.query(`update payments set received_at = received_at - interval '3 days' where shift_id = $1`, [shift]);
    await w.h.admin.query(`alter table payments enable trigger user`);
    const days = await w.as(w.OWN, (db) => openDays(db, w.A.b1));
    expect(days.filter((d) => d.machine_id === mandiri || d.machine_id === bca).every((d) => d.late && d.age === 3)).toBe(true);
    expect(days.find((d) => d.machine_id === qris)).toMatchObject({ late: false, age: 3 });
    expect(await why(w.as(w.MGR, (db) => openDays(db, w.A.b1)))).toContain("ERR_FORBIDDEN");
  });
});

it("the words and sums beside it", () => {
  expect([feeIsOdd(1_000_000, 7_000, 0.7), feeIsOdd(1_000_000, 8_000, 0.7), feeIsOdd(1_000_000, 20_000, 0.7), feeIsOdd(1_000_000, 20_000, null), feeIsOdd(100_000, 1_500, 0.7)]).toEqual([false, false, true, false, false]);
  expect(seqOf([{ method: "cash" }, { method: "voucher" }, { method: "edc" }])).toEqual([2, 1, 3]);
  const f = new FormData(); f.set("d:1:machine", "-"); f.set("machine", bca);
  expect([machineOf(f, "edc", "d:1:"), machineOf(f, "edc"), machineOf(f, "cash")]).toEqual(["", bca, ""]);
});
