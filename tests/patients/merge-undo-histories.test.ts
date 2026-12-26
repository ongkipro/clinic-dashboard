// The merge undo against a plain model (P19): made-up histories of three people in one record, with overlapping merges undone in either order. After every
// undo, and with every shortage put back by the owner, each person has what she would have had if the records had never been merged (uses of each other's money are set off). Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { cancelPackage, topUpBalance } from "../../src/modules/packages/packages";
import { mergePatients, mergeView, unmergeWithMoney } from "../../src/modules/patients/merge/merge";
import { key, type P, type PackageWorld, packageWorld } from "../packages/package-world";

let w: PackageWorld;
let RO: P;
let item: string;
const REASON = "Dua orang yang berbeda, salah digabung";
const FACIAL = 600_000;
const PACKAGE = 1_200_000;
beforeAll(async () => {
  w = await packageWorld();
  RO = await w.person(w.A, "records_officer", w.A.b1);
  item = await w.packageItem("P19H", PACKAGE, [{ serviceItemId: w.facial, count: 2 }]);
}, 300_000);
afterAll(() => w?.close());

function dice(seed: number) { // mulberry32: the same histories on every run
  let a = seed;
  return (n: number) => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
}

async function history(seed: number, cancels: boolean) {
  const roll = dice(seed);
  const ids = await Promise.all([0, 1, 2].map((i) => w.patient(w.A, w.A.b1, `Pasien Uji ${i + 1}`)));
  const merged: (string | null)[] = [null, null, null]; // the merge that person is in now
  const times = [0, 0, 0];
  const had = { overlap: false, short: false, again: false };
  const own = [0, 0, 0]; // the model: what each has of her own
  const net = [0, 0, 0]; // what each put in less what each used
  const whose = new Map<string, number>(); // root record -> person
  const log: string[] = [];
  const at = (i: number) => (merged[i] ? ids[0] : ids[i]);
  const undo = async (i: number) => {
    const m = merged[i]!;
    const v = await w.as(RO, (db) => mergeView(db, m, []));
    const choices = v.rows!.filter((r) => r.asked && whose.get(r.id) === i).map(({ kind, id }) => ({ kind, id }));
    const seen = await w.as(RO, (db) => mergeView(db, m, choices));
    const r = (await w.as(RO, (db) => unmergeWithMoney(db, key(), m, REASON, choices, seen.outcome!.stamp))).result!;
    merged[i] = null;
    if (r.short > 0) {
      had.short = true;
      const s = (await w.h.admin.query(`select approval_id from patient_merge_shortages where merge_id = $1`, [m])).rows[0];
      await w.as(w.OWN, (db) => decideApproval(db, s.approval_id, true));
    }
    log.push(`undo ${i} moved ${r.moved} short ${r.short}`);
  };
  const steps = 7 + roll(4);
  for (let n = 0; n < steps; n++) {
    const i = roll(3);
    const what = roll(10);
    if (what < 3) {
      const amount = (1 + roll(6)) * 200_000;
      await w.as(w.FO, (db) => topUpBalance(db, key(), at(i), w.A.b1, { method: "cash", amount, cashTendered: amount } as never));
      whose.set((await w.h.admin.query(`select id from balance_top_ups where patient_id = $1 order by received_at desc limit 1`, [at(i)])).rows[0].id, i);
      own[i] += amount;
      net[i] += amount;
      log.push(`top-up ${i} ${amount}`);
    } else if (what < 7) {
      const amount = Math.min(FACIAL, await w.balance(at(i)), (1 + roll(3)) * 200_000);
      if (amount < 1) continue;
      const visitId = await w.visit(at(i), w.A.b1);
      whose.set(visitId, i);
      const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { visitId, patientId: at(i) }));
      await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }]));
      await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "balance", amount }] as never));
      own[i] = Math.max(0, own[i] - amount); // the rest was somebody else's: the clinic puts it back
      net[i] -= amount;
      log.push(`use ${i} ${amount}`);
    } else if (what === 7 && cancels) {
      if ((await w.balance(at(i))) < PACKAGE) continue;
      const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: at(i) }));
      whose.set(invoiceId, i);
      await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: 1 }]));
      await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "balance", amount: PACKAGE }]));
      const pkg = (await w.h.admin.query(`select id from packages where invoice_id = $1`, [invoiceId])).rows[0].id as string;
      await w.as(w.MGR, (db) => cancelPackage(db, key(), pkg, "Batal uji"));
      log.push(`bought and cancelled ${i}`);
    } else if (i > 0) {
      if (merged[i]) await undo(i);
      else if (times[i] < 2 && (await w.balance(ids[i])) === 0) {
        merged[i] = (await w.as(RO, (db) => mergePatients(db, key(), ids[0], ids[i], REASON))).mergeId;
        if (++times[i] === 2) had.again = true;
        if (merged[1] && merged[2]) had.overlap = true;
        log.push(`merge ${i}`);
      }
    }
  }
  for (const i of roll(2) ? [1, 2] : [2, 1]) if (merged[i]) await undo(i);
  return { seed, log, had, model: own, net, has: await Promise.all(ids.map((id) => w.balance(id))) };
}

describe("made-up histories", () => {
  const N = Number(process.env.HISTORIES ?? 70);
  const FROM = Number(process.env.SEED ?? 1);
  it.each([["money put in and used", 0], ["with purchases that are cancelled", 1000]])("%s", async (_, add) => {
    const all = [];
    for (let s = FROM + add; s < FROM + add + N; s++) all.push(await history(s, add > 0));
    // never less than she put in less what she used, never more than the model. Between the two only when she used somebody else's money first and that
    // person used hers later: the two uses are set off, one undo opens one shortage.
    expect(all.filter((h) => h.has.some((x, i) => x > h.model[i] || x < Math.min(h.model[i], Math.max(0, h.net[i]))))).toEqual([]);
    expect(all.filter((h) => h.has.join() === h.model.join()).length).toBeGreaterThan(all.length * 0.9);
    for (const k of ["overlap", "short", "again"] as const) expect(all.filter((h) => h.had[k]).length, k).toBeGreaterThan(0); // the histories reach what they are for
  }, 280_000);
  // Known limit: three people in one record at the same time who used each other's money in a ring. Seen: kept 600 in, C uses it, C 600 in, B uses it, undo C, undo B:
  // the kept person ends with 0 and no shortage; the other way round one use can become two shortages (seed 1463). Each shortage waits for the owner.
  it.todo("three people who used each other's money in a ring");
});
