// MF-5 (0517) Program Member: a deposit that stays Saldo opens a period with a percent on treatments; one price cut per line; Saldo paid out ends it. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueKasirInvoice, kasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { payRefund } from "../../src/modules/cashier/receivables/receivables";
import { requestPayout } from "../../src/modules/cashier/refunds/refunds";
import { runMemberScan } from "../../src/modules/crm/followups/scan";
import { patientBalance } from "../../src/modules/balance/balance";
import { createLevel, endLevel, joinMember, memberLevels, patientMember } from "../../src/modules/promo/members";
import { promoOffers } from "../../src/modules/promo/offers";
import { listPromoCodes, setPromoCode, versionPromoCode } from "../../src/modules/promo/promo";
import { dayAt, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";

let w: PackageWorld;
let gold: string; let silver: string; let MK: P;
const TRF = (reference: string) => ({ bank: "BCA", reference });
let n = 0;
const join = (pid: string, level: string, amount: number, by = w.FO, k = key()) => w.as(by, (db) => joinMember(db, k, pid, w.A.b1, level, { method: "transfer", amount, details: TRF(`TRF-MB-${++n}`) }));
const state = (pid: string, by = w.FO) => w.as(by, (db) => patientMember(db, pid));
const saldo = async (pid: string) => Number(((await w.as(w.FO, (db) => patientBalance(db, pid))) as { balance: number }).balance);
const issue = async (pid: string, lines: Parameters<typeof issueKasirInvoice>[3]) => {
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, lines));
  return invoiceId;
};
const code = async (pid: string) => (await w.as(w.FO, (db) => promoOffers(db, w.A.b1, pid))).find((o) => o.member);
beforeAll(async () => {
  w = await packageWorld();
  MK = await w.person(w.A, "marketing");
}, 240_000);
afterAll(() => w?.close());

describe("levels", () => {
  it("off until the owner makes one; only the owner; pressed twice is one; terms that make no sense are refused", async () => {
    expect((await state(await w.patient(w.A, w.A.b1))).levels).toEqual([]);
    const l = { name: "Gold", deposit: 5_000_000, percent: 10, days: 365, itemIds: [] };
    for (const p of [MK, w.FO, w.FIN]) expect(await why(w.as(p, (db) => createLevel(db, key(), l)))).toContain("ERR_FORBIDDEN");
    const k = key();
    gold = await w.as(w.OWN, (db) => createLevel(db, k, l));
    expect(await w.as(w.OWN, (db) => createLevel(db, k, l))).toBe(gold);
    expect(await why(w.as(w.OWN, (db) => createLevel(db, key(), { ...l, name: " gold " })))).toBe("ERR_VERSION_CONFLICT:member_level_name");
    for (const bad of [{ percent: 0 }, { percent: 100 }, { days: 0 }, { deposit: 0 }, { name: "G" }]) expect(await why(w.as(w.OWN, (db) => createLevel(db, key(), { ...l, name: "Lain", ...bad })))).toContain("ERR_INVALID_INPUT");
    silver = await w.as(w.OWN, (db) => createLevel(db, key(), { name: "Silver", deposit: 1_000_000, percent: 5, days: 30, itemIds: [w.laser] }));
    expect(await why(w.as(w.BOWN, (db) => createLevel(db, key(), { ...l, itemIds: [w.laser] })))).toContain("ERR_NOT_FOUND"); // a treatment of another clinic
    expect((await w.as(MK, (db) => memberLevels(db))).map((x) => [x.name, x.deposit, x.percent, x.days, x.members])).toEqual([["Silver", 1_000_000, 5, 30, 0], ["Gold", 5_000_000, 10, 365, 0]]);
    expect(await w.as(w.BOWN, (db) => memberLevels(db))).toEqual([]);
  });
  it("its code is no promo code of the marketing page and cannot be changed there", async () => {
    expect((await w.as(MK, (db) => listPromoCodes(db))).filter((c) => c.code.startsWith("MEMBER-"))).toEqual([]);
    const id = (await w.h.admin.query(`select promo_id from member_levels where id = $1`, [gold])).rows[0].promo_id as string;
    expect(await why(w.as(MK, (db) => setPromoCode(db, key(), id, { active: false })))).toContain("ERR_NOT_FOUND");
    expect(await why(w.as(MK, (db) => versionPromoCode(db, key(), id, { validFrom: dayAt(), validTo: dayAt(5), discountKind: "percent", discountValue: 90, itemIds: [w.facial] })))).toContain("ERR_NOT_FOUND");
    expect(await w.h.admin.query(`update member_levels set deposit = 1 where id = $1`, [gold]).then(() => "ok", (e) => e.code)).toBe("42501");
  });
});

describe("Jadi Member", () => {
  let pid: string;
  it("the deposit becomes Saldo, opens the period, gives a receipt; twice pressed is taken once", async () => {
    pid = await w.patient(w.A, w.A.b1);
    expect(await why(join(pid, gold, 4_999_999))).toBe("ERR_INVALID_INPUT:member_deposit");
    const k = key(), t = { method: "transfer" as const, amount: 5_000_000, details: TRF("TRF-MB-SAME") };
    const go = () => w.as(w.FO, (db) => joinMember(db, k, pid, w.A.b1, gold, t));
    const a = await go();
    expect(await go()).toEqual({ ...a, replayed: true });
    expect(a).toMatchObject({ starts_on: dayAt(), ends_on: dayAt(364) });
    expect(await saldo(pid)).toBe(5_000_000);
    expect((await w.h.admin.query(`select body from receipts where id = $1`, [a.receipt_id])).rows[0].body).toContain("Deposit Member Gold  Rp5.000.000");
    expect((await state(pid)).periods).toMatchObject([{ name: "Gold", percent: 10, state: "now", deposit: 5_000_000 }]);
    expect(await why(state(pid, w.BOWN))).toContain("ERR_NOT_FOUND");
    expect(await why(join(pid, gold, 5_000_000, w.BOWN))).toContain("ERR_NOT_FOUND");
    expect(await why(join(pid, gold, 5_000_000, w.BC))).toContain("ERR_FORBIDDEN");
  });
  it("Kasir offers the percent on treatments; one price cut per line; nobody else gets it", async () => {
    const o = (await code(pid))!;
    expect(o).toMatchObject({ member: "Gold", discount_kind: "percent", discount_value: 10, valid_to: dayAt(364), refusal: null });
    expect(o.item_ids).toEqual(expect.arrayContaining([w.facial, w.laser]));
    const inv = await issue(pid, [{ itemId: w.facial, quantity: 1, promoCode: o.code }, { itemId: w.laser, quantity: 1 }]);
    const v = (await w.as(w.FO, (db) => kasirInvoice(db, inv))) as unknown as { outstanding: number };
    expect(Number(v.outstanding)).toBe(540_000 + 1_200_000);
    await w.as(w.FO, (db) => receivePayment(db, key(), inv, [{ method: "balance", amount: 1_740_000 }]));
    expect(await saldo(pid)).toBe(3_260_000);
    expect((await state(pid)).periods[0].state).toBe("now"); // using Saldo is what it is for
    expect(await why(issue(pid, [{ itemId: w.facial, quantity: 1, promoCode: o.code, discount: 10_000 }]))).toMatch(/promo_and_discount|ERR_INVALID_INPUT/);
    const other = await w.patient(w.A, w.A.b1);
    expect(await code(other)).toBeUndefined();
    expect(await why(issue(other, [{ itemId: w.facial, quantity: 1, promoCode: o.code }]))).toBe("ERR_VERSION_CONFLICT:promo_member");
    expect((await w.as(w.OWN, (db) => memberLevels(db))).find((x) => x.id === gold)).toMatchObject({ members: 1, joined: 1, discount: 60_000 });
  });
  it("the same level again continues after the last day, once; another level ends it today; a named treatment only", async () => {
    const r = await join(pid, gold, 5_000_000);
    expect(r).toMatchObject({ starts_on: dayAt(365), ends_on: dayAt(729) });
    expect(await why(join(pid, gold, 5_000_000))).toBe("ERR_VERSION_CONFLICT:member_already_renewed");
    await join(pid, silver, 1_500_000);
    const p = (await state(pid)).periods;
    expect(p.filter((x) => x.state === "now").map((x) => x.name)).toEqual(["Silver"]);
    expect(p.filter((x) => x.ended_cause === "replaced")).toHaveLength(2);
    const o = (await code(pid))!;
    expect(o.item_ids).toEqual([w.laser]);
    expect(await why(issue(pid, [{ itemId: w.facial, quantity: 1, promoCode: o.code }]))).toBe("ERR_VERSION_CONFLICT:promo_item");
  });
  it("Tindak Lanjut 14 days before the end, once; closed when the patient renews", async () => {
    const q = await w.patient(w.A, w.A.b1);
    await join(q, silver, 1_000_000);
    const tasks = async () => (await w.h.admin.query(`select state, outcome from followups where rule_code = 'member_end' and patient_id = $1`, [q])).rows;
    await w.worker.query(`select member_scan_tenant($1, $2::date)`, [w.A.tenantId, dayAt(14)]);
    await runMemberScan(w.worker, dayAt(14));
    expect(await tasks()).toEqual([]);
    await runMemberScan(w.worker, dayAt(15)); await runMemberScan(w.worker, dayAt(16));
    expect(await tasks()).toEqual([{ state: "open", outcome: null }]);
    await join(q, silver, 1_000_000);
    await runMemberScan(w.worker, dayAt(16));
    expect(await tasks()).toEqual([{ state: "dismissed", outcome: "diganti" }]);
  });
  it("Saldo paid out ends the membership; the discounts already given stay", async () => {
    const q = await w.patient(w.A, w.A.b1);
    await join(q, silver, 1_000_000);
    const inv = await issue(q, [{ itemId: w.laser, quantity: 1, promoCode: (await code(q))!.code }]);
    const out = await w.as(w.FO, (db) => requestPayout(db, key(), q, null, { amount: 400_000, cause: "patient", reason: "Pasien pindah kota" }));
    expect((await state(q)).periods[0].state).toBe("now"); // asked is not paid
    await w.as(w.OWN, (db) => decideApproval(db, out.approval_id, true));
    await w.as(w.FO, (db) => payRefund(db, key(), out.refund_id, "transfer", TRF("TRF-MB-KELUAR")));
    expect((await state(q)).periods[0]).toMatchObject({ state: "ended", ended_cause: "cash_out" });
    expect(await code(q)).toBeUndefined();
    expect(Number(((await w.as(w.FO, (db) => kasirInvoice(db, inv))) as unknown as { outstanding: number }).outstanding)).toBe(1_140_000);
  });
  it("a closed level takes nobody new and keeps its members", async () => {
    const q = await w.patient(w.A, w.A.b1);
    await join(q, silver, 1_000_000);
    expect(await why(w.as(MK, (db) => endLevel(db, silver)))).toContain("ERR_FORBIDDEN");
    await w.as(w.OWN, (db) => endLevel(db, silver)); await w.as(w.OWN, (db) => endLevel(db, silver));
    expect(await why(join(await w.patient(w.A, w.A.b1), silver, 1_000_000))).toBe("ERR_VERSION_CONFLICT:member_level_ended");
    expect((await code(q))?.member).toBe("Silver");
    expect(await w.as(w.OWN, (db) => createLevel(db, key(), { name: "Silver", deposit: 2_000_000, percent: 7, days: 60, itemIds: [] }))).toBeTruthy(); // the name is free again
  });
});
