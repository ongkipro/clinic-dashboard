// 0634: what the outside reviews of 26 December asked, most of it one service at different prices on one visit: which line pays a refund, what may start while it waits, what moves to Saldo,
// and that all money held finds its way back. The rules themselves: waiting-refund.test.ts. Synthetic data (MIG-2).
import { describe, expect, it } from "vitest";
import { cancelApproval } from "../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice } from "../../src/modules/cashier/kasir/kasir";
import { withdrawRefund } from "../../src/modules/cashier/refunds/refunds";
import { interruptedToBalance } from "../../src/modules/packages/packages";
import { key } from "../packages/package-world";
import { ask, type Asked, books, type Case, cash, complaint, decide, drain, finish, gate, give, patientWith, pay, recon, refundRow, refundWorld, secondBill, sql, start, stop, tx, UNIT, units, voided, w, why } from "./refund-world";

refundWorld();

describe("the outside answers of 26 December on 0634", () => {
  const priced = (n: number, unit: number) => [n, n * (UNIT - unit)] as [number, number];
  const now = async (c: Case) => { const u = await units(c); return [u.free, u.kept, (await books(c)).held]; };

  it("1-1: a refund on the first line does not hide that the free units after it are used", async () => {
    const c = await patientWith(4, [priced(2, 100_000), priced(2, 0), priced(1, 200_000), priced(1, 200_000)]);
    await ask(c.lines[0], 200_000, w.FO, "balance"); await give(c, 0); await give(c, 1);
    const r = await ask(c.lines[2], 199_000, w.OWN, "balance"); expect(r.state).toBe("paid");
    const x = await now(c); await ask(c.lines[3], 1_000);
    expect([x[1], (await units(c)).free <= Math.ceil((x[2] - 1_000) / 200_000)]).toEqual([1, true]);
  });

  it("1-2: money back on what was given, beside a free unit and a dearer line: once paid, the free one is still hers", async () => {
    for (const gift of [true, false]) {
      const c = await patientWith(4, [priced(3, 100_000), ...(gift ? [priced(1, 0)] : []), priced(1, 200_000)]); for (const i of [0, 1, 2]) await give(c, i);
      const dear = c.lines.at(-1)!; expect(await why(ask(c.lines[0], 300_000))).toBe("refund_other_line");
      for (const [line, amount] of [[dear, 200_000], [c.lines[0], 100_000]] as const) {
        const r = await ask(line, amount); const was = (await units(c)).free; await decide(r, true); await pay(r);
        expect([gift, was, await now(c)]).toEqual([gift, 0, [gift ? 1 : 0, gift ? 1 : 0, 0]]);
      }
    }
  });

  it.each(["give", "refund", "move"] as const)("2-1: a price that does not divide leaves no rupiah: %s", async (end) => {
    for (const discount of [1_300_000, 1_300_001, 1_333_333]) {
      const total = 3 * UNIT - discount; const c = await patientWith(3, [[3, discount]]); await give(c, 0); await give(c, 1);
      if (end === "give") await give(c, 2);
      if (end === "refund") await ask(c.lines[0], (await books(c)).held, w.OWN, "balance");
      if (end === "move") { const e = await start(c, 2); await stop(e); await w.as(w.OWN, (db) => interruptedToBalance(db, key(), e)); }
      const b = await books(c, `${end} ${discount}`);
      expect([end, discount, b.held, b.earned + b.refunded + b.moved]).toEqual([end, discount, 0, total]);
      await drain(); expect([end, discount, await recon()]).toEqual([end, discount, "bersih"]);
    }
  });

  it("2-5: a bill whose transaction began before the refund and the treatment it waited for changes nothing about them", async () => {
    const c = await patientWith(3, [[1, 0], [1, 0]]); const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: c.pid, visitId: c.v }));
    let go = () => {}; const wait = new Promise<void>((r) => { go = r; }); let began = () => {}; const open = new Promise<void>((r) => { began = r; });
    const late = tx(w.FO, async (db) => { await db.query("select now()"); began(); await wait; await issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }]); });
    await open;
    await ask(c.lines[1], UNIT, w.FO, "balance"); await ask(c.lines[0], 300_000, w.OWN, "balance"); await give(c, 0);
    const earned = (await books(c)).earned; go(); await late;
    c.lines.push((await sql(`select id from invoice_lines where invoice_id = $1`, [invoiceId]))[0].id); await cash(invoiceId);
    expect(await books(c)).toMatchObject({ earned, held: UNIT });
  });

  it("3-1, 3-2: nothing goes back or to the balance above the money held", async () => {
    const c = await patientWith(2, [[1, 0]]); const e = await start(c, 0); await stop(e); await give(c, 1); // the stopped one's money paid the next
    expect(await why(w.as(w.OWN, (db) => interruptedToBalance(db, key(), e)))).toBe("not_movable");
    await ask(c.lines[0], UNIT, w.OWN, "balance"); expect(await why(ask(c.lines[0], 1))).toBe("refund_above_paid");
    expect(await books(c)).toMatchObject({ held: 0, refunded: UNIT, back: UNIT });
    const d = await patientWith(2, [[1, 0]]); const x = await start(d, 0); await stop(x); await ask(d.lines[0], UNIT, w.OWN, "balance");
    expect(await why(w.as(w.OWN, (db) => interruptedToBalance(db, key(), x)))).toBe("not_movable");
  });

  it("3-3, 3-4: beside a refund that takes the money of the next unit too, that unit does not start", async () => {
    const c = await patientWith(2, [[2, 0]]); await give(c, 0); const r = await ask(c.lines[0], 2 * UNIT);
    expect([r.kind, await gate(c, 1)]).toEqual(["goodwill", "refund_pending"]);
    await decide(r, true); expect(await gate(c, 1)).toBe("refund_pending"); await pay(r);
    expect([await gate(c, 1), await now(c)]).toEqual(["refunded", [0, 0, 0]]);
  });

  // the closing answers: lines of one service at different prices, and a treatment of several units
  it("a treatment under way keeps its unit, not only its money: the cheap line it runs on is not refunded", async () => {
    const c = await patientWith(3, [priced(2, 100_000), priced(1, 500_000)]); const a = await start(c, 0), b = await start(c, 1);
    expect(await why(ask(c.lines[0], 200_000, w.FO, "balance"))).toBe("refund_under_way");
    expect(await why(ask(c.lines[1], 500_000, w.FO, "balance"))).toBe("ok"); // the one that is free
    await finish(c, a); await finish(c, b); expect([await now(c), (await books(c)).earned]).toEqual([[0, 0, 0], 200_000]);
  });

  it("goodwill on a dear unit takes no unit of a cheap line; a complaint takes the units of its own line", async () => {
    const c = await patientWith(6, [priced(1, 600_000), priced(5, 60_000)]); const g = await ask(c.lines[0], 300_000); await decide(g, true); await pay(g);
    expect([g.kind, await now(c)]).toEqual(["goodwill", [6, 6, 600_000]]);
    const d = await patientWith(6, [priced(5, 100_000), priced(1, 600_000)]); await give(d, 0);
    const h = await ask(d.lines[0], 500_000, w.FO, "cash", await complaint(d)); const was = (await units(d)).free; await decide(h, true); await pay(h);
    expect([h.kind, was, await now(d)]).toEqual(["harm", 0, [1, 1, 600_000]]);
  });

  it("units used up on a line: the money of dearer or free ones beside it is not asked there", async () => {
    for (const [bill, amount] of [[[priced(3, 100_000), priced(1, 300_000)], 300_000], [[priced(2, 100_000), priced(2, 200_000)], 200_000], [[priced(2, 100_000), priced(1, 0), priced(1, 200_000)], 200_000], [[priced(2, 100_000), priced(1, 0), priced(1, 100_000)], 100_000]] as [[number, number][], number][]) {
      const c = await patientWith(6, bill); await give(c, 0); await give(c, 1); const was = await now(c);
      expect(await why(ask(c.lines[0], amount))).toBe("refund_other_line");
      const r = await ask(c.lines.at(-1)!, amount); await decide(r, true); await pay(r); const x = await now(c);
      expect([amount, x[2], x[0] >= 1 || was[0] === 1]).toEqual([amount, (was[2] as number) - amount, true]);
    }
    const f = await patientWith(2, [priced(1, 0), priced(1, 100_000)]); expect(await why(ask(f.lines[0], 100_000))).toBe("refund_above_paid");
    expect((await sql(`select units_paid(1, 0, -100000)::int n`))[0].n).toBe(1); // no division by a price of nothing
  });

  it("a stopped treatment beside a bill that is not paid yet, and the last unit of a price that does not divide beside an older line", async () => {
    const d = await patientWith(4, [[1, 0], [1, 0]]); const x = await start(d, 0); await stop(x); await give(d, 1); await ask(d.lines[1], UNIT, w.FO, "balance"); await secondBill(d); // the new bill brought no money yet
    expect(await why(w.as(w.OWN, (db) => interruptedToBalance(db, key(), x)))).toBe("refund_bill_open");
    const l = await patientWith(4, [[1, UNIT - 333_333], [3, 800_000]]); for (const i of [0, 1, 2]) await give(l, i); // 333.333, and 1.000.000 for three: one price
    const y = await start(l, 3); await stop(y);
    expect([(await w.as(w.OWN, (db) => interruptedToBalance(db, key(), y))).amount, (await now(l))[2]]).toEqual([333_334, 0]);
    expect(await sql(`select moved_to_balance::int m from invoice_lines where id = any($1) order by created_at, id`, [l.lines])).toEqual([{ m: 0 }, { m: 333_334 }]);
  });

  // 0634i-3: a stopped treatment moves only in the plain case; each refusal has a way out: all that is held goes back, and what was not touched can be given
  const move = (e: string) => why(w.as(w.OWN, (db) => interruptedToBalance(db, key(), e)));
  const allBack = async (c: Case) => { // as the desk would: on each line what it still has
    for (let round = 0; round < 3; round++) for (const l of c.lines) {
      const held = (await books(c)).held; const [x] = await sql(`select (kasir_line_paid(tenant_id, id) - moved_to_balance)::int room, (line_units_counted(tenant_id, $2::uuid[], (select units_taken from line_group_state(tenant_id, id, null, null, 'infinity')), 'infinity', null, id, 0)).own::int own from invoice_lines where id = $1`, [l, c.lines]);
      for (const a of [Math.min(held, x.room), Math.min(held, x.room, x.own)]) if (a > 0 && (await why(ask(l, a, w.OWN, "balance"))) === "ok") break;
    }
    return books(c);
  };
  it.each([["another price, dearer after", [[1, 500_000], [1, 0]], 0, 0], ["another price, cheaper after", [[1, 0], [1, 500_000]], 0, 0], ["Rp1 apart", [[1, 500_000], [1, 499_999]], 1, 0], ["a free one beside it", [[1, UNIT], [1, 0]], 1, 0],
    ["goodwill on its line, dearer after", [[1, 500_000], [1, 400_000]], 0, 30_000], ["goodwill, one price", [[2, 0]], 0, 30_000], ["a unit back before", [[3, 0]], 0, UNIT]] as [string, [number, number][], number, number][])(
    "a stopped treatment is not moved, a refund gives all of it back: %s", async (_n, bill, given, before) => {
      const c = await patientWith(4, bill); for (let i = 0; i < given; i++) await give(c, i);
      if (before) expect((await ask(c.lines[0], before, w.OWN, "balance")).state).toBe("paid");
      const e = await start(c, given); await stop(e); expect(await move(e)).toBe("move_by_refund");
      const b = await books(c); expect(b.held).toBeGreaterThan(0);
      expect(await allBack(c)).toMatchObject({ held: 0, moved: 0, earned: b.earned, refunded: b.refunded + b.held });
      await drain(); expect(await recon()).toBe("bersih");
    });

  it("only the money of the stopped one goes back by a refund on its line; the other one, dearer or cheaper, is still given", async () => {
    for (const [mine, other] of [[100_000, 200_000], [200_000, 100_000]]) {
      const c = await patientWith(3, [priced(1, mine), priced(1, other)]); const e = await start(c, 0); await stop(e);
      expect(await move(e)).toBe("move_by_refund"); expect((await ask(c.lines[0], mine, w.FO, "balance")).state).toBe("paid");
      await give(c, 1); expect(await books(c)).toMatchObject({ held: 0, earned: other, refunded: mine }); expect(await move(e)).toBe("not_movable"); // nothing left to move twice
    }
  });

  it("a refund that waits, or a bill not paid, is said first; decided or paid, the money moves or goes back", async () => {
    for (const end of ["withdrawn", "paid"] as const) {
      const c = await patientWith(3, [[2, 0]]); const r = await ask(c.lines[0], 30_000); const e = await start(c, 0); await stop(e); expect(await move(e)).toBe("refund_first");
      if (end === "withdrawn") { await w.as(w.FO, (db) => cancelApproval(db, r.approval_id!)); expect(await move(e)).toBe("ok"); expect(await books(c)).toMatchObject({ held: UNIT, moved: UNIT }); }
      else { await decide(r, true); await pay(r); expect(await move(e)).toBe("move_by_refund"); expect(await allBack(c)).toMatchObject({ held: 0, moved: 0 }); }
    }
    for (const end of ["paid", "void"] as const) {
      const d = await patientWith(4, [[1, 0], [1, 0]]); const x = await start(d, 0); await stop(x); await give(d, 1); await ask(d.lines[1], UNIT, w.FO, "balance"); const bill = await secondBill(d); expect(await move(x)).toBe("refund_bill_open");
      if (end === "paid") { await cash(bill); expect(await move(x)).toBe("move_by_refund"); expect((await ask(d.lines[2], UNIT, w.FO, "balance")).state).toBe("paid"); } else { await voided(bill); d.lines.pop(); expect(await move(x)).toBe("not_movable"); } // void: her money was given and paid back already
      expect((await books(d)).held).toBe(0);
    }
  });

  it("a stopped filler of two, billed on two lines: not to the balance in one go, which left a unit's money behind; a refund on each line gives all of it back", async () => {
    const filler = await w.svc("WR-FIL", "Filler Uji", UNIT, "filler");
    const bought = async (bill: number[]) => {
      const pid = await w.patient(w.A, w.A.b1); const { v, items } = await w.visitWith(pid, w.A.b1, [filler.versionId, filler.versionId], 2);
      const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
      await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, bill.map((quantity) => ({ itemId: filler.itemId, quantity })))); await cash(invoiceId, bill.reduce((a, b) => a + b) * UNIT);
      const c: Case = { pid, v, v2: v, items, lines: (await sql(`select id from invoice_lines where invoice_id = $1 order by created_at, id`, [invoiceId])).map((x) => x.id) };
      const e = await start(c, 0); await stop(e); return { c, e };
    };
    const { c, e } = await bought([1, 1]);
    expect(await why(w.as(w.OWN, (db) => interruptedToBalance(db, key(), e)))).toBe("move_by_refund");
    for (const l of c.lines) await ask(l, UNIT, w.FO, "balance");
    expect(await books(c)).toMatchObject({ held: 0, refunded: 2 * UNIT, moved: 0 });
    const f = await bought([3]); await start(f.c, 1).then((x) => finish(f.c, x)); // two of the three given by the other one: one is left, not two
    expect(await why(w.as(w.OWN, (db) => interruptedToBalance(db, key(), f.e)))).toBe("move_by_refund");
    expect((await ask(f.c.lines[0], UNIT, w.FO, "balance")).state).toBe("paid"); expect(await books(f.c)).toMatchObject({ held: 0, refunded: UNIT, moved: 0 });
    for (const bill of [[2], [2, 1], [1, 2]]) { const x = await bought(bill); expect([bill, (await w.as(w.OWN, (db) => interruptedToBalance(db, key(), x.e))).amount]).toEqual([bill, 2 * UNIT]); }
  });

  // 0634i-1, 0634i-2: lines at different prices
  it("while a refund waits on lines at different prices no treatment starts; decided, what it left starts", async () => {
    for (const amount of [600_000, 450_000, 60_000]) for (const end of ["paid", "withdrawn"] as const) {
      const c = await patientWith(3, [priced(1, 600_000), priced(1, 300_000)]); const r = await ask(c.lines[0], amount);
      expect([amount, r.kind, await gate(c, 0), await gate(c, 0, c.v2)]).toEqual([amount, amount === 600_000 ? "undelivered" : "goodwill", "refund_pending", "refund_pending"]);
      await decide(r, true); expect(await gate(c, 0)).toBe("refund_pending");
      if (end === "paid") await pay(r); else await w.as(w.FO, (db) => withdrawRefund(db, key(), r.refund_id));
      await give(c, 0); if (end === "withdrawn" || amount !== 600_000) await give(c, 1);
      expect([amount, end, await gate(c, 2), (await books(c)).held]).toEqual([amount, end, end === "paid" && amount === 600_000 ? "refunded" : "payment_unpaid", 0]);
    }
    for (const line of [0, 1]) { // money for what was given waits too
      const d = await patientWith(3, [priced(1, 600_000), priced(1, 300_000)]); await give(d, 0); const h = await ask(d.lines[line], 100_000, w.FO, "cash", await complaint(d));
      expect([await refundRow(h.refund_id), await gate(d, 1)]).toMatchObject([{ delivered: true }, "refund_pending"]); await decide(h, true); await pay(h); await give(d, 1); expect((await books(d)).held).toBe(0);
    }
  });

  it("a treatment under way when the refund is asked at different prices: approved and paid beside it, or after it was finished or stopped, the money is there", async () => {
    for (const [first, second] of [[600_000, 300_000], [300_000, 600_000]]) for (const before of ["ask", "approve", "pay", "stop"] as const) {
      const c = await patientWith(3, [priced(1, first), priced(1, second)]); const e = await start(c, 0); const at = [first, before];
      if (first > second) expect([at, await why(ask(c.lines[0], first))]).toEqual([at, "refund_under_way"]); // the other one is cheaper than what runs
      const r = await ask(c.lines[1], second); expect([at, await gate(c, 1)]).toEqual([at, "refund_pending"]);
      if (before === "approve") await finish(c, e); if (before === "stop") await stop(e);
      await decide(r, true); if (before === "pay") await finish(c, e);
      await pay(r); if (before === "ask") await finish(c, e); if (before === "stop") await give(c, 1);
      expect([at, await books(c), await refundRow(r.refund_id)]).toMatchObject([at, { held: 0, earned: first, back: 0 }, { delivered: false }]);
    }
  });

  it("one price: a treatment starts beside goodwill of more than a unit, and what was given meanwhile is paid as given", async () => {
    const c = await patientWith(3, [[2, 0]]); const r = await ask(c.lines[0], 900_000); await give(c, 0); expect(await gate(c, 1)).toBe("refund_pending");
    await decide(r, true); await pay(r); expect(await books(c)).toMatchObject({ held: 0, refunded: 900_000 });
  });

  it("a stopped treatment is not moved beside another one under way after goodwill on the dearer line", async () => {
    const c = await patientWith(3, [priced(1, 300_000), priced(1, 600_000)]); const r = await ask(c.lines[1], 150_000); await decide(r, true); await pay(r);
    const x = await start(c, 0); await stop(x); const y = await start(c, 1); expect(await move(x)).toBe("move_by_refund"); await finish(c, y);
    expect(await move(x)).toBe("move_by_refund"); expect(await allBack(c)).toMatchObject({ held: 0, moved: 0 }); await drain(); expect(await recon()).toBe("bersih");
  });

  it("goodwill smaller than a unit is money of that line that is gone: a second refund there does not reach the money of the other line", async () => {
    for (const [bill, once, twice] of [[[[3, 1_600_000], priced(1, 300_000)], 66_567, 133_334], [[priced(2, 200_000), priced(1, 199_900)], 199_900, 200_000]] as [[number, number][], number, number][]) {
      const c = await patientWith(5, bill); await give(c, 0); let r = await ask(c.lines[0], once); await decide(r, true); await pay(r);
      expect([once, await why(ask(c.lines[0], twice))]).toEqual([once, "refund_other_line"]);
      const own = (await sql(`select (line_units_counted($1, $2, 1, 'infinity', null, $3, 0)).own::int o`, [w.A.tenantId, c.lines, c.lines[0]]))[0].o; expect([once, own > 0 && own < twice]).toEqual([once, true]);
      r = await ask(c.lines[0], own); await decide(r, true); await pay(r);
      expect([once, await gate(c, 1)]).toEqual([once, "started"]); // the other line's one is still hers
    }
  });

  it("a refund never points at a line on which nothing is left to ask: the money held goes back on the older line", async () => {
    for (const parts of [[100_000, 100_000], [200_000]]) {
      const c = await patientWith(3, [priced(1, 100_000), priced(1, 200_000)]); await give(c, 0); const about = await complaint(c);
      const h = await ask(c.lines[1], parts[0], w.OWN, "balance", about); if (h.state !== "paid") { await decide(h, true); }
      for (const a of parts.slice(1)) expect((await ask(c.lines[1], a, w.OWN, "balance")).state).toBe("paid");
      const held = (await books(c)).held; expect([parts, held, await why(ask(c.lines[1], 1)), (await ask(c.lines[0], held, w.OWN, "balance")).state]).toEqual([parts, 100_000, "refund_above_paid", "paid"]);
      expect(await books(c)).toMatchObject({ held: 0, refunded: 300_000 });
    }
  });

  // 0634j-2: nothing stays held without a way out
  it("a line whose money went back in cash is not pointed at: what is left goes back on the other line", async () => {
    for (const to of ["cash", "balance"] as const) {
      const c = await patientWith(4, [priced(1, 100_000), priced(2, 200_000)]); await give(c, 0); await give(c, 1);
      const paidBack = async (line: number, amount: number, about?: string) => { const r = await ask(c.lines[line], amount, w.FO, to, about); if (r.state !== "paid") { await decide(r, true); if ((await refundRow(r.refund_id)).state === "approved") await pay(r); } };
      await paidBack(1, 300_000, await complaint(c)); await paidBack(1, 100_000);
      expect([to, (await books(c)).held, await why(ask(c.lines[1], 1)), await why(ask(c.lines[0], 100_000, w.OWN, "balance"))]).toEqual([to, 100_000, "refund_above_paid", "ok"]);
      expect((await books(c)).held).toBe(0);
    }
  });

  it.each([["approve", 0], ["approve", 1], ["pay", 0], ["pay", 1], ["approve to Saldo", 0]] as const)( // to Saldo not the second bill: two whole units are paid at once, nothing waits
    "goodwill asked while its line's treatment ran, at different prices: once that is done it is refused with the other line named, declined or withdrawn, and asked there (%s, bill %i)", async (when, which) => {
      const [bill, runs, amount] = ([[[priced(1, 600_000), priced(3, 200_000)], 1, 350_000], [[priced(2, 100_000), priced(2, 500_000)], 2, 200_000]] as [[number, number][], number, number][])[which];
      const c = await patientWith(6, bill); const run = [await start(c, 0)]; if (runs > 1) run.push(await start(c, 1));
      const r = await ask(c.lines[0], amount, w.FO, when === "approve to Saldo" ? "balance" : "cash");
      if (when === "pay") await decide(r, true);
      for (const e of run) await finish(c, e);
      expect([when, amount, await why(when === "pay" ? pay(r) : decide(r, true))]).toEqual([when, amount, "refund_other_line"]);
      if (when === "pay") await w.as(w.FO, (db) => withdrawRefund(db, key(), r.refund_id)); else await decide(r, false);
      const held = (await books(c)).held; expect([await units(c), (await ask(c.lines[1], amount, w.OWN, "balance")).state]).toEqual([{ free: bill[1][0], kept: bill[1][0] }, "paid"]);
      expect((await books(c)).held).toBe(held - amount); expect((await allBack(c)).held).toBe(0);
    });

  it("4-1: a refund that was rejected or withdrawn counts nowhere: goodwill on the unit that stays still asks the owner, and refused goodwill does not", async () => {
    for (const off of ["reject", "withdraw"] as const) {
      const drop = (r: Asked) => (off === "reject" ? decide(r, false) : w.as(w.FO, (db) => cancelApproval(db, r.approval_id!)));
      const c = await patientWith(2, [[2, 0]]); await give(c, 0); expect((await ask(c.lines[0], 100_000, w.MGR, "balance")).state).toBe("paid");
      await drop(await ask(c.lines[0], UNIT)); expect([off, (await ask(c.lines[0], UNIT, w.MGR, "balance")).state]).toEqual([off, "requested"]); // 100.000 on the one that stays: above 10%
      const d = await patientWith(2, [[2, 0]]); await give(d, 0); await drop(await ask(d.lines[0], 300_000));
      expect([off, await units(d), (await ask(d.lines[0], UNIT, w.MGR, "balance")).state]).toEqual([off, { free: 1, kept: 1 }, "paid"]);
    }
  });

  it("4-2: goodwill on two lines of one service: each part is measured on its own line, so no sum passes the limit unseen", async () => {
    const c = await patientWith(2, [[1, 0], [1, 0]]); await give(c, 0);
    expect((await ask(c.lines[0], 60_001, w.MGR, "balance")).state).toBe("requested"); // more than 10% of this line, though less of both
    for (const both of [false, true]) { // goodwill on the line that stays, or on both, then the other line goes back
      const d = await patientWith(2, [[1, 0], [1, 0]]); await give(d, 0);
      for (const l of both ? d.lines : [d.lines[0]]) expect((await ask(l, 60_000, w.MGR, "balance")).state).toBe("paid");
      const r = await ask(d.lines[1], both ? UNIT - 60_000 : UNIT, w.MGR, "balance"); expect([both, r.state]).toEqual([both, "requested"]); await decide(r, true); // the part came out of the money of the unit not given: the owner looks
      const b = await books(d); expect([both, UNIT - (b.paid - b.refunded)]).toEqual([both, 60_000]); // the one she had cost her 540.000: 10%
    }
  });
});
