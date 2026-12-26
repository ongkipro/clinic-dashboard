// 0634: four rules keep the rare situations of a refund away (REVIEW-batch-1225-g "0634, seventh form"): one refund of a service on a visit waits at a time (A), its bills are received first
// (B), no new bill of it while something of the old ones is left (C), and a refund leaves a treatment under way its money (D). Through the real commands, two at the same time and rows of
// before. Beside it: waiting-refund-prices (the outside answers, lines at different prices), waiting-refund-walk and -walk-course (random walks), waiting-refund-vat. Synthetic data (MIG-2).
import { describe, expect, it } from "vitest";
import { cancelApproval, decideApproval } from "../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { withdrawRefund } from "../../src/modules/cashier/refunds/refunds";
import { interruptedToBalance, reserveSession } from "../../src/modules/packages/packages";
import { flagComplaint, resolveComplaint, takeComplaint } from "../../src/modules/clinical/complaints/complaints";
import { startTreatment } from "../../src/modules/treatment/treatment";
import { changeSetting } from "../../src/modules/settings/settings";
import { key } from "../packages/package-world";
import { BLOCKER_LABEL } from "../../src/app/(app)/ruang/labels";
import { before0634 } from "../support/before-0634";
import { ask, type Asked, books, type Case, cash, complaint, decide, drain, finish, gate, give, notDone, oneLeft, patientWith, pay, recon, refundRow, refundWorld, secondBill, sql, start, stop, tx, UNIT, units, voided, w, why } from "./refund-world";

refundWorld();

describe("the rules, through the real commands", () => {
  it("A: one refund waits at a time; refused, withdrawn by who asked it, or paid, the next one may be asked", async () => {
    const c = await patientWith(3, [[2, 0], [1, 0]]);
    let r = await ask(c.lines[0], UNIT);
    for (const line of c.lines) for (const to of ["cash", "balance"] as const) expect(await why(ask(line, UNIT, w.FO, to))).toBe("refund_first"); // on the other line of the service too
    await decide(r, false);
    r = await ask(c.lines[1], UNIT);
    await w.as(w.FO, (db) => cancelApproval(db, r.approval_id!)); // the one who asked takes it back before anybody decided
    expect((await refundRow(r.refund_id)).state).toBe("failed");
    r = await ask(c.lines[0], UNIT); await decide(r, true);
    expect(await why(ask(c.lines[0], UNIT))).toBe("refund_first");
    await w.as(w.FO, (db) => withdrawRefund(db, key(), r.refund_id));
    r = await ask(c.lines[0], UNIT); await decide(r, true); await pay(r);
    expect(await why(ask(c.lines[1], UNIT, w.FO, "balance"))).toBe("ok");
    expect((await books(c)).held).toBe(UNIT);
  });

  it("A: another service, or the same one on another visit, has its own turn", async () => {
    const c = await patientWith(1, [[1, 0]]); const d = await patientWith(1, [[1, 0]]);
    await ask(c.lines[0], UNIT);
    expect(await why(ask(d.lines[0], UNIT))).toBe("ok");
  });

  it.each(["goodwill", "harm"] as const)("B: %s on the unit given waits for the open bill to be paid or voided; both are always possible, and the books hold", async (kind) => {
    for (const then of ["paid", "void"] as const) {
      const c = await oneLeft(); const bill = await secondBill(c);
      let complaintId: string | undefined;
      if (kind === "harm") {
        const { taskId } = await w.as(w.FO, (db) => flagComplaint(db, key(), { patientId: c.pid, kind: "klinis", source: "staff_flag", triage: "kuning", summary: "Keluhan sintetis" }));
        await w.as(w.FH, (db) => takeComplaint(db, key(), taskId)); await w.as(w.FH, (db) => resolveComplaint(db, key(), taskId, "edukasi", "Sudah dinilai")); complaintId = taskId;
      }
      const give300 = () => w.as(w.MGR, (db) => requestRefund(db, key(), c.lines[0], { amount: 300_000, destination: "balance", reason: "Kecewa", complaintId })) as unknown as Promise<Asked>;
      expect(await why(give300())).toBe("refund_bill_open");
      if (then === "paid") { await cash(bill, 200_000); expect(await why(give300())).toBe("refund_bill_open"); await cash(bill, UNIT - 200_000); } else await voided(bill);
      const r = await give300();
      expect(r).toMatchObject({ state: "requested", kind });
      await decide(r, true);
      const b = await books(c, `${kind} ${then}`);
      expect([then, b.held + b.earned - b.back]).toEqual([then, then === "paid" ? 2 * UNIT - 300_000 : UNIT - 300_000]);
      expect([then, await gate(c, 1)]).toEqual([then, then === "paid" ? "started" : "refunded"]); // half her unit is still hers
      await drain(); expect([then, await recon()]).toEqual([then, "bersih"]);
    }
  });

  it("C: no second bill while a refund waits, a unit is left, or a treatment is under way; after that there is", async () => {
    const issue = async (c: Case) => why(secondBill(c));
    const c = await patientWith(4, [[2, 0], [1, 0]]);
    await ask(c.lines[1], UNIT, w.FO, "balance"); // one line went back in full; two units left
    expect(await issue(c)).toBe("rebill_units_left");
    await give(c, 0);
    const e = await start(c, 1);
    expect(await issue(c)).toBe("rebill_units_left"); // under way
    await finish(c, e);
    const r = await ask(c.lines[0], 300_000);
    expect(await issue(c)).toBe("rebill_refund_first");
    await decide(r, false);
    expect(await issue(c)).toBe("ok");
    expect(await gate(c, 2)).toBe("payment_unpaid");
    await cash((await sql(`select invoice_id from invoice_lines where id = $1`, [c.lines[2]]))[0].invoice_id);
    await give(c, 2);
    expect(await books(c)).toMatchObject({ held: 0, earned: 3 * UNIT });
  });

  it("D: while a treatment is under way only what it leaves is refunded; it is finished or stopped as ever", async () => {
    for (const end of ["finish", "stop"] as const) {
      const c = await patientWith(3, [[3, 0]]);
      const e = await start(c, 0);
      for (const amount of [3 * UNIT, 2 * UNIT + 1]) expect(await why(ask(c.lines[0], amount))).toBe("refund_under_way");
      const r = await ask(c.lines[0], 2 * UNIT);
      expect(r).toMatchObject({ kind: "undelivered" });
      expect(await gate(c, 1)).toBe("refund_pending");
      if (end === "finish") await finish(c, e); else await stop(e);
      await decide(r, true); await pay(r);
      expect(await refundRow(r.refund_id)).toMatchObject({ state: "paid", delivered: false });
      expect(await books(c)).toMatchObject({ held: end === "finish" ? 0 : UNIT, back: 0 });
      if (end === "stop") { expect(await why(w.as(w.OWN, (db) => interruptedToBalance(db, key(), e)))).toBe("move_by_refund"); expect((await ask(c.lines[0], UNIT, w.FO, "balance")).state).toBe("paid"); expect((await books(c)).held).toBe(0); } // after a refund: by a refund
    }
  });

  it("five sessions paid and one asked back: four start, the fifth waits for the decision; refused, it starts too", async () => {
    const c = await patientWith(5, [[5, 0]]);
    const r = await ask(c.lines[0], UNIT);
    for (const i of [0, 1, 2, 3]) await give(c, i, i % 2 ? c.v2 : c.v);
    expect(await gate(c, 4)).toBe("refund_pending");
    await decide(r, false);
    expect(await gate(c, 4)).toBe("started");
  });

  it("after a goodwill refund too: one of five asked back, four start", async () => {
    const c = await patientWith(5, [[5, 0]]);
    const g = await ask(c.lines[0], 120_000); await decide(g, true); await pay(g);
    const r = await ask(c.lines[0], UNIT); expect(r.kind).toBe("undelivered");
    for (const i of [0, 1, 2, 3]) await give(c, i);
    expect(await gate(c, 4)).toBe("refund_pending");
    await decide(r, true); await pay(r);
    expect(await books(c)).toMatchObject({ held: 0, refunded: UNIT + 120_000 });
    expect(await gate(c, 4)).toBe("refunded");
  });

  it("a part of a price that waits holds no treatment, of whatever size; paid after it, it comes out of what was earned", async () => {
    for (const [amount, bill] of [[50_000, [1, 0]], [UNIT - 100, [1, 0]], [300_000, [2, 0]], [900_000, [2, 0]]] as [number, [number, number]][]) {
      const c = await patientWith(2, [bill]); const r = await ask(c.lines[0], amount);
      expect(r.kind).toBe("goodwill");
      const whole = Math.floor(amount / UNIT);
      expect([amount, await units(c)]).toEqual([amount, { free: bill[0] - whole, kept: bill[0] }]);
      for (let i = 0; i < bill[0] - whole; i++) await give(c, i);
      await decide(r, true); await pay(r);
      const b = await books(c);
      expect([amount, b.held, b.earned - b.back]).toEqual([amount, 0, bill[0] * UNIT - amount]);
      if (whole) expect(await gate(c, 1)).toBe("refunded");
    }
  });

  // [units bought, given before, asked, may start while it waits, held after it is paid]: money asked back without a complaint is that of units not given first, as the desk's form says ("belum diberikan")
  it.each([[2, 1, UNIT, 0, 0], [5, 1, UNIT, 3, 3 * UNIT], [1, 0, UNIT, 0, 0], [5, 1, UNIT + 100_000, 3, 2_300_000 - UNIT]] as const)(
    "without a complaint: of %i units with %i given, %i asked back leaves %i to start, waiting and paid", async (n, given, amount, free, held) => {
      const c = await patientWith(Math.max(2, n), [[n, 0]]); for (let k = 0; k < given; k++) await give(c, k);
      const r = await ask(c.lines[0], amount);
      expect([r.kind, (await units(c)).free]).toEqual([amount === UNIT ? "undelivered" : "goodwill", free]);
      if (!free) expect(await gate(c, given)).toBe("refund_pending");
      await decide(r, true); await pay(r);
      expect([(await units(c)).free, (await books(c)).held]).toEqual([free, held]);
    });

  // after a complaint about a treatment given the money is for that one: every session she still has stays hers
  it.each([[2, 1, UNIT, 1, UNIT], [5, 1, UNIT, 4, 4 * UNIT], [5, 2, 900_000, 3, 3 * UNIT], [2, 1, 300_000, 1, UNIT], [1, 0, UNIT, 0, 0], [2, 1, 900_000, 1, 300_000], [2, 1, 2 * UNIT, 0, 0]] as const)(
    "after a complaint: of %i units with %i given, %i asked back leaves %i to start, waiting and paid", async (n, given, amount, free, held) => {
      for (const two of n > 1 ? [false, true] : [false]) for (const how of ["cash", "balance"] as const) {
        const c = await patientWith(Math.max(2, n), two ? [[1, 0], [n - 1, 0]] : [[n, 0]]); for (let k = 0; k < given; k++) await give(c, k);
        if (two && amount > UNIT) continue; // more than that line cost
        const r = await ask(c.lines[0], amount, w.FO, how, await complaint(c)); const at = [n, given, amount, two, how];
        expect([at, r.kind, r.state, await units(c)]).toEqual([at, "harm", "requested", { free, kept: n - given }]);
        if (free === 0) expect(await gate(c, given)).toBe("refund_pending");
        await decide(r, true); if (how === "cash") await pay(r);
        expect([at, (await units(c)).free, await books(c)]).toMatchObject([at, free, { held, refunded: amount, back: Math.min(amount, given * UNIT) }]);
        for (let k = given; k < given + free; k++) await give(c, k);
        expect([at, await books(c)]).toMatchObject([at, { held: 0, refunded: amount }]);
        await drain(); expect([at, await recon()]).toEqual([at, "bersih"]);
      }
    }, 120_000);

  it("after a complaint, asked, approved and paid while the next session runs or was given meanwhile; the owner's own refund to the balance too", async () => {
    for (const when of ["running", "meanwhile", "owner"] as const) {
      const c = await patientWith(2, [[2, 0]]); const id = await complaint(c); await give(c, 0);
      let e = when === "running" ? await start(c, 1) : "";
      const r = await ask(c.lines[0], UNIT, when === "owner" ? w.OWN : w.FO, when === "owner" ? "balance" : "cash", id);
      if (!e) e = await start(c, 1);
      if (when === "meanwhile") { await finish(c, e); e = ""; }
      if (when !== "owner") { await decide(r, true); await pay(r); }
      if (e) await finish(c, e);
      expect([when, await refundRow(r.refund_id), await books(c)]).toMatchObject([when, { state: "paid", delivered: true, unused: 0 }, { held: 0, earned: 2 * UNIT, back: UNIT }]);
    }
  });

  it("a refund of today says once how much came from money held; a bill made later on the visit changes nothing about its day", async () => {
    const day = async () => (await sql(`select coalesce(sum(amount), 0)::int s from refunds_unsplit($1, current_date - 2, current_date + 2)`, [w.A.tenantId]))[0].s;
    const c = await patientWith(3, [[1, 0], [1, 0]]); const t0 = await day();
    await give(c, 0); await ask(c.lines[0], 300_000, w.OWN, "balance", await complaint(c)); await ask(c.lines[1], UNIT, w.FO, "balance");
    const rows = async () => sql(`select id, amount::int, delivered, unused_amount::int from refunds where invoice_line_id = any($1) order by paid_at, id`, [c.lines.slice(0, 2)]);
    const was = await rows(); expect(was.every((x) => !x.delivered || x.unused_amount !== null)).toBe(true);
    await cash(await secondBill(c));
    expect([await day(), await rows()]).toEqual([t0, was]);
    // without its part written down a paid refund of something given is only a row of before 0633: the database writes it at every payment
    expect((await sql(`select tgenabled e from pg_trigger where tgname = 'refunds_unused'`))[0].e).toBe("A");
  });

  it("a part of a price asked before a treatment started is approved and paid while it runs", async () => {
    for (const bill of [1, 2]) {
      const c = await patientWith(2, [[bill, 0]]); const r = await ask(c.lines[0], 100_000);
      const e = await start(c, 0); await decide(r, true); await pay(r); await finish(c, e);
      const b = await books(c);
      expect([bill, b.held + b.earned - b.back, b.held]).toEqual([bill, bill * UNIT - 100_000, (bill - 1) * (UNIT - 50_000)]); // the price left is shared by the units left
    }
  });

  it("two at the same moment: of two refunds, or of a refund and a bill, one is refused", async () => {
    for (const pair of ["ask ask", "ask bill", "bill ask"]) {
      const c = await oneLeft(); const bill = pair === "ask ask" ? "" : (await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: c.pid, visitId: c.v }))).invoiceId;
      const run = async (what: string, hold: () => Promise<void>) => tx(w.FO, async (db) => {
        if (what === "ask") await requestRefund(db, key(), c.lines[0], { amount: 300_000, destination: "cash", reason: "Kecewa" }); else await issueKasirInvoice(db, key(), bill, [{ itemId: w.facial, quantity: 1 }]);
        await hold(); });
      let ready = () => {}; const inside = new Promise<void>((r) => { ready = r; });
      const [x, y] = pair.split(" ");
      const a = why(run(x, async () => { ready(); await new Promise((r) => setTimeout(r, 250)); }));
      await Promise.race([inside, a]);
      const b = why(run(y, async () => {}));
      expect([pair, await a, await b]).toEqual([pair, "ok", pair === "ask ask" ? "refund_first" : pair === "ask bill" ? "rebill_refund_first" : "refund_bill_open"]);
    }
  });

  it("asked back and started in the same moment, on the visit of the bill or on a later one: one of the two is refused", async () => {
    for (const later of [false, true]) for (const first of ["refund", "start"] as const) {
      const c = await patientWith(1, [[1, 0]]);
      const at = later ? c.v2 : c.v;
      const doc = later ? { ...w.DOC, branch: w.A.b2 } : w.DOC;
      const run = { refund: (hold: () => Promise<void>) => tx(w.FO, async (db) => { await requestRefund(db, key(), c.lines[0], { amount: UNIT, destination: "balance", reason: "Batal" }); await hold(); }),
        start: (hold: () => Promise<void>) => tx(doc, async (db) => { await startTreatment(db, key(), at, { planItemId: c.items[0], performerId: w.DOC.staffId, identityConfirmed: true }); await hold(); }) };
      let ready = () => {}; const inside = new Promise<void>((r) => { ready = r; });
      const a = run[first](async () => { ready(); await new Promise((r) => setTimeout(r, 250)); }).then(() => "ok", (e) => e.message as string);
      await Promise.race([inside, a]);
      const b = run[first === "refund" ? "start" : "refund"](async () => {}).then(() => "ok", (e) => e.message as string);
      const got = [await a, await b];
      const r = (await sql(`select state, delivered from refunds where invoice_line_id = $1`, [c.lines[0]]))[0];
      const s = (await sql(`select id from treatment_executions where plan_item_id = $1`, [c.items[0]]))[0];
      expect({ later, first, got, both: !!r && !!s, one: !!r || !!s }).toEqual({ later, first, got, both: false, one: true });
      if (s) await finish(c, s.id, at);
      await books(c, `${later} ${first}`);
    }
  });

  it("the unit readers answer inside the commands of the clinic's own role, and that role cannot ask them itself", async () => {
    const c = await patientWith(2, [[2, 0]]);
    await give(c, 0);
    await ask(c.lines[0], 2 * UNIT);
    expect(await gate(c, 1)).toBe("refund_pending"); // the application's role, a refund of something given waits
    for (const q of [`line_units_left($1, array[$2::uuid], 1, now(), true)`, `line_units_counted($1, array[$2::uuid], 1, now(), 1, null, 0)`, `treatment_line_units_at($1, array[$2::uuid], 1, now())`])
      await expect(w.as(w.FO, (db) => db.query(`select ${q}`, [w.A.tenantId, c.lines[0]]))).rejects.toThrow(/permission denied/);
  });
});

describe("units and money of one service on one visit", () => {
  it("lines of one service at different prices: money is asked back on the line that has the units; then what was given can go back too", async () => {
    const c = await patientWith(3, [[1, 0], [2, 1_000_000]]); // 600.000, and two of 100.000
    await give(c, 0);
    expect(await why(ask(c.lines[0], 300_000))).toBe("refund_other_line"); // which of the cheap ones would go?
    const r = await ask(c.lines[1], 200_000);
    expect([await gate(c, 1), await gate(c, 1, c.v2)]).toEqual(["refund_pending", "refund_pending"]);
    await decide(r, true); await pay(r);
    expect([await gate(c, 1), await units(c), await notDone(c)]).toEqual(["refunded", { free: 0, kept: 0 }, []]); // nor does a page still promise them
    const q = await ask(c.lines[0], 100_000); await decide(q, true); await pay(q);
    expect([await refundRow(q.refund_id), await books(c)]).toMatchObject([{ state: "paid", delivered: true, unused: 0 }, { held: 0, refunded: 300_000 }]);
  });

  it("lines of one service at different prices: one of the two cheap ones back, waiting and paid", async () => {
    const c = await patientWith(4, [[1, 0], [2, 1_000_000]]);
    await give(c, 0);
    const r = await ask(c.lines[1], 100_000);
    expect([await units(c), await notDone(c)]).toEqual([{ free: 0, kept: 2 }, [2]]);
    await decide(r, true); await pay(r);
    expect([await units(c), await notDone(c)]).toEqual([{ free: 1, kept: 1 }, [1]]);
    await give(c, 1);
    expect(await gate(c, 2)).toBe("refunded");
    expect(await books(c)).toMatchObject({ held: 0, earned: UNIT + 100_000 });
  });

  it("both bought, one given and the money of the other one back: the visit owes nothing more, so a session of her package is reserved and given", async () => {
    const c = await patientWith(2, [[1, 0], [1, 0]], true); // both chosen and billed
    await give(c, 0);
    const { pkg } = await w.sell(w.FO, c.pid, await w.packageItem("WR-PKG", 1_200_000, [{ serviceItemId: w.facial, count: 2 }]), 1_200_000);
    const r = await ask(c.lines[0], UNIT); await decide(r, true); await pay(r); // on the line of the one given: the other one goes
    expect([(await sql(`select visit_service_billed($1, $2, $3) b`, [w.A.tenantId, c.v, w.facial]))[0].b, await units(c), await gate(c, 1)]).toEqual([false, { free: 0, kept: 0 }, "refunded"]);
    await w.as(w.FO, (db) => reserveSession(db, key(), pkg, c.v));
    expect(await gate(c, 1)).toBe("started");
    expect((await w.sessions(pkg)).filter((s) => s.state === "available").length).toBe(1);
    await books(c);
  });

  it("the unit of a waiting refund was given meanwhile, at different prices: declined, asked on the other line, and the room says so", async () => {
    const c = await patientWith(4, [[1, 500_000], [1, 0]]); // one of 100.000, one of 600.000
    const e = await start(c, 0); const r = await ask(c.lines[0], 100_000); await finish(c, e); expect(await why(decide(r, true))).toBe("refund_other_line"); await decide(r, false); // under way when it was asked
    expect([await units(c), (await books(c)).held]).toEqual([{ free: 1, kept: 1 }, 600_000]);
    expect(BLOCKER_LABEL.refunded).toMatch(/sisa uang.*front office.*Ajukan Refund/);
    const back = await ask(c.lines[1], 600_000, w.OWN, "balance"); expect(await gate(c, 1)).toBe("refunded");
    expect(await refundRow(back.refund_id)).toMatchObject({ state: "paid", delivered: false });
    expect((await books(c)).held).toBe(0);
  });

  it("an unpaid line takes no refund, so a reader that asks for the paid lines only never misses one", async () => {
    const c = await patientWith(2, [[1, 0], [1, 0]]);
    await give(c, 0);
    await ask(c.lines[1], UNIT, w.FO, "balance");
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: c.pid, visitId: c.v }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }]));
    const l = (await sql(`select id from invoice_lines where invoice_id = $1`, [invoiceId]))[0].id;
    await expect(ask(l, 1)).rejects.toMatchObject({ code: "ERR_VERSION_CONFLICT" });
    expect(await gate(c, 1)).toBe("payment_unpaid");
  });

  it("no money, no unit: the count by money at its edges", async () => {
    const c = await patientWith(3, [[3, 0]]);
    const by = async (taken: number, held: number) => (await sql(`select (line_units_counted($1, $2, $3, 'infinity', $4, null, 0)).units::float n`, [w.A.tenantId, c.lines, taken, held]))[0].n;
    expect([await by(0, 3 * UNIT), await by(0, 2 * UNIT + 100), await by(0, 2 * UNIT), await by(0, 1), await by(0, 0), await by(0, -1)]).toEqual([3, 3, 2, 0, 0, 0]);
    expect(await by(3, 0)).toBe(0);
    // half a unit is hers whatever the number and the price; a rest below Rp100, or a tenth of a cheap price, is what rounding leaves
    const paid = async (n: number, worth: number, held: number) => (await sql(`select units_paid($1, $2, $3)::int n`, [n, worth, held]))[0].n;
    expect([await paid(100, 10_000, 9_950), await paid(200, 10_000, 9_999), await paid(10, 1_000_000, 900_100), await paid(10, 1_000_000, 900_005), await paid(3, 100_000, 66_667), await paid(3, 100_000, 1), await paid(5, 166_667, 66_668)]).toEqual([100, 200, 10, 9, 2, 0, 2]);
  });

  it("bought again on the same visit after its money went back: an older refund of the given one is not read as holding the new money", async () => {
    const c = await patientWith(2, [[1, 0], [1, 0]]);
    await give(c, 0);
    await ask(c.lines[1], UNIT, w.FO, "balance");
    const r = await ask(c.lines[0], 100_000, w.OWN, "balance");
    expect(await refundRow(r.refund_id)).toMatchObject({ state: "paid", delivered: true, unused: 0 });
    const guards = async (on: string) => w.h.admin.query(`alter table refunds ${on} trigger refunds_unused; alter table refunds ${on} trigger refunds_guard`);
    await guards("disable");
    try { await sql(`update refunds set unused_amount = null, unused_vat = null where id = $1`, [r.refund_id]); } finally { await guards("enable always"); } // paid before 0633
    const stuck = async () => (await sql(`select coalesce(sum(amount), 0)::int s from refunds_unsplit($1, current_date - 2, current_date + 2)`, [w.A.tenantId]))[0].s;
    expect(await stuck()).toBe(0);
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: c.pid, visitId: c.v }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }]));
    await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: UNIT, cashTendered: UNIT }]));
    expect((await sql(`select gross_left::int g from line_group_state($1, $2, null, null, 'infinity')`, [w.A.tenantId, c.lines[0]]))[0].g).toBe(UNIT); // one group with the new line
    expect(await stuck()).toBe(0);
    expect(await gate(c, 1)).toBe("started");
  });

  it("answer 1: paying a refund that waits changes no count, one rupiah beside a unit; at different prices none starts before it", async () => {
    const cases: [[number, number][], number, number, number?][] = [[[[2, 1_000_000], [1, 200_000]], 1, 400_000, 2], [[[3, 1_500_000]], 0, 199_998], [[[3, 1_500_000]], 0, 100_000], [[[3, 1_500_000]], 0, 99_998], [[[3, 1_500_000]], 0, 100_001], [[[1, 0], [2, 1_000_000]], 0, 300_000, 3]];
    for (const [bill, line, amount, after] of cases) { // after: at different prices none starts while it waits
      const c = await patientWith(3, bill); const r = await ask(c.lines[line], amount);
      const before = (await units(c)).free; await decide(r, true); await pay(r);
      const now = await units(c);
      expect([amount, before, now.free, now.kept]).toEqual(after ? [amount, 0, after, after] : [amount, before, before, before]);
      await books(c);
    }
  });

  it("answer 5: half as much again as the unit left, approved by the owner, is paid with the part the owner saw", async () => {
    const c = await patientWith(4, [[4, 0]]); for (const i of [0, 1, 2]) await give(c, i);
    const r = await ask(c.lines[0], 900_000); await decide(r, true);
    expect([await why(ask(c.lines[0], UNIT)), await gate(c, 3)]).toEqual(["refund_first", "refund_pending"]);
    await pay(r);
    expect(await refundRow(r.refund_id)).toMatchObject({ state: "paid", delivered: true, unused: UNIT });
    expect(await books(c)).toMatchObject({ held: 0, back: 300_000 });
  });
});

describe("goodwill and the manager's limit", () => {
  // the limit of the manager is that of SET-12: 10%, at most 500.000; SET-11 lets a manager decide refunds in money
  const managers = async (run: () => Promise<void>) => { await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-11", branchId: null, value: "owner_manager", reason: "Uji persetujuan" }));
    try { await run(); } finally { await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-11", branchId: null, restore: true, reason: "Kembali ke bawaan" })); } };
  const byManager = (r: Asked) => w.as(w.MGR, (db) => decideApproval(db, r.approval_id!, true, "Setuju"));
  const kind = async (r: Asked) => (await sql(`select state, kind, delivered from refunds where id = $1`, [r.refund_id]))[0];

  it("half a unit counts when three units go back: the manager cannot pay that alone", async () => {
    const c = await patientWith(5, [[5, 0]]); await give(c, 0);
    expect(await kind(await ask(c.lines[0], UNIT / 2, w.MGR, "balance"))).toEqual({ state: "paid", kind: "goodwill", delivered: false }); // 10% of the bill
    expect(await kind(await ask(c.lines[0], 3 * UNIT, w.MGR, "balance"))).toMatchObject({ state: "requested", kind: "undelivered" }); // half a unit on the two that stay is 25%
  });

  it("at the edge of the limit, before and after units went back, on lines of one and of several units", async () => {
    // [units, given first, units back first, goodwill in tenths of the price of what stays, over?]
    for (const [n, given, back] of [[1, 0, 0], [1, 1, 0], [3, 1, 1], [4, 2, 0], [5, 3, 2]]) for (const over of [0, 1]) {
      const c = await patientWith(n, [[n, 0]]); for (let i = 0; i < given; i++) await give(c, i);
      if (back) expect((await ask(c.lines[0], back * UNIT, w.FO, "balance")).state).toBe("paid");
      const amount = Math.min(500_000, (n - back) * UNIT / 10) + over;
      expect([n, given, back, over, (await kind(await ask(c.lines[0], amount, w.MGR, "balance")))]).toMatchObject([n, given, back, over, { state: over ? "requested" : "paid", kind: "goodwill" }]);
      await books(c);
    }
  });

  it("goodwill and units back in both orders: never more given away without the owner than the limit on what stays", async () => {
    for (const goodwill of [60_000, 120_000, 180_000, 240_000]) for (const back of [1, 2, 3]) {
      const c = await patientWith(4, [[4, 0]]); await give(c, 0);
      expect((await ask(c.lines[0], goodwill, w.MGR, "balance")).state).toBe("paid"); // at most 10% of 2.400.000
      const r = await ask(c.lines[0], back * UNIT, w.MGR, "balance"); const stays = (4 - back) * UNIT; // three: more than the money that is left for them
      expect([goodwill, back, r.kind, r.state]).toEqual([goodwill, back, back === 3 ? "goodwill" : "undelivered", back === 3 || goodwill > stays / 10 ? "requested" : "paid"]);
    }
  });

  it("a manager approves in money what is within the limit; a unit given while the request waited makes it goodwill, and then the owner's", async () => {
    await managers(async () => {
      const c = await patientWith(3, [[3, 0]]); await give(c, 0);
      let r = await ask(c.lines[0], 200_000); await expect(byManager(r)).rejects.toThrow(/ERR_FORBIDDEN/); await decide(r, false);
      r = await ask(c.lines[0], 180_000); await byManager(r); await pay(r);
      r = await ask(c.lines[0], UNIT); await expect(byManager(r)).rejects.toThrow(/ERR_FORBIDDEN/); await decide(r, false); // 180.000 on the two that stay is 15%
      const d = await patientWith(1, [[1, 0]]); const e = await start(d, 0);
      const old = await before0634(w.h.admin, () => ask(d.lines[0], UNIT)); await finish(d, e); // only a row of before: now the ask, or the start, is refused
      await expect(byManager(old)).rejects.toThrow(/ERR_FORBIDDEN/);
    });
  });

  it("goodwill that waits is not outgrown by the treatments given meanwhile", async () => {
    await managers(async () => {
      const c = await patientWith(4, [[4, 0]]);
      const r = await ask(c.lines[0], 240_000); for (const i of [0, 1, 2, 3]) await give(c, i);
      await byManager(r); await pay(r);
      expect(await books(c)).toMatchObject({ held: 0, earned: 4 * UNIT, back: 240_000 });
      expect(await why(ask(c.lines[0], 1, w.MGR, "balance"))).toBe("ok"); // it waits for the owner
      expect((await sql(`select state from refunds where invoice_line_id = $1 and amount = 1`, [c.lines[0]]))[0].state).toBe("requested");
    });
  });

  it("one price: less than one rupiah apart for a unit (0646)", async () => {
    const c = await patientWith(2, [[1, 0], [1, 0]]); const db = w.h.admin;
    await db.query("begin");
    try {
      await db.query("alter table invoice_lines disable trigger user, drop constraint invoice_lines_amounts_check, drop constraint invoice_lines_tax_check");
      for (const [one, two, same] of [
        [[100_000, 3], [100_000, 3], true], [[100_000, 3], [33_333, 1], true], [[100_000, 3], [33_334, 1], true], [[100_000, 3], [100_002, 3], true],
        [[100_000, 3], [100_003, 3], false], [[100_000, 3], [100_004, 3], false], [[100_000, 1], [100_001, 1], false], [[0, 1], [100_000, 1], false],
        [[0, 1], [1, 2], false], [[0, 1], [0, 3], true], [[1, 3], [4, 3], false], [[1, 3], [3, 3], true],
      ] as const) {
        for (const [i, [total, quantity]] of [one, two].entries()) await db.query("update invoice_lines set line_total = $2, quantity = $3 where id = $1", [c.lines[i], total, quantity]);
        expect([one, two, (await db.query("select line_group_one_price($1, $2) o", [w.A.tenantId, c.lines])).rows[0].o]).toEqual([one, two, same]);
      }
    } finally { await db.query("rollback"); }
  });

  it("the clinic's own role asks none of the helpers of 0634", async () => {
    const own = (await sql(`select oid::regprocedure::text f, has_function_privilege('clinic_app', oid, 'execute') app, coalesce((select bool_or(a.grantee = 0) from aclexplode(proacl) a), proacl is null) everyone
      from pg_proc where pronamespace = 'public'::regnamespace and proname = any($1)`, [["units_paid", "line_group_one_price", "line_units_counted", "line_group_unpaid", "line_group_take", "line_group_busy", "line_group_vat", "refunds_alone", "balance_moves_alone", "invoice_lines_rebill",
        "line_group_state", "line_units_left", "treatment_line_units_at", "goodwill_outgrown", "refund_settle"]]));
    expect(own.length).toBe(15);
    expect(own.filter((x) => x.everyone || x.app)).toEqual([]);
  });
});
