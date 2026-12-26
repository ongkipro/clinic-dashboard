// 0634: a random walk of the commands of a visit with refunds. The books are checked after each step, and it must always find a way out. Two files run it, so that two shards can:
// waiting-refund-walk.test.ts and waiting-refund-walk-course.test.ts. Synthetic data (MIG-2).
import { appendFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cancelApproval, decideApproval } from "../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { withdrawRefund } from "../../src/modules/cashier/refunds/refunds";
import { interruptedToBalance } from "../../src/modules/packages/packages";
import { blockersOf, finishTreatment } from "../../src/modules/treatment/treatment";
import { changeSetting } from "../../src/modules/settings/settings";
import { CommandError } from "../../src/lib/command";
import { key, type P } from "../packages/package-world";
import { ask, type Asked, atOther, books, cash, complaint, decide, drain, finish, gate, patientWith, pay, refundRow, secondBill, sql, start, UNIT, units, voided, w, why } from "./refund-world";

export const refundWalk = (name: string, course: boolean) => describe(`a random walk: ${name}`, () => {
  // mulberry32: the same walk each time; one seed is one patient. WR_SEEDS="1-400" runs others (REVIEW-batch-1225-g says which were run)
  const dice = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const [from, to] = (process.env.WR_SEEDS ?? "").split("-").map(Number);
  const seeds = to ? Array.from({ length: to - from + 1 }, (_, i) => from + i) : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 129, 220, 334]; // 129: a course moved to Saldo and bought again; 220: approved beside a treatment that was let start; 334: money of a stopped treatment against a bill not paid yet
  const did: Record<string, number> = {};
  beforeAll(async () => { await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-11", branchId: null, value: "owner_manager", reason: "Uji persetujuan" })); });
  afterAll(async () => { await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-11", branchId: null, restore: true, reason: "Kembali ke bawaan" })); });

  it.each(seeds)("the commands in any order: the books hold after each step, and all that is paid can be given or paid back at the end (seed %i)", async (seed) => {
    const rnd = dice(seed); const n = (k: number) => Math.floor(rnd() * k); const one = <T>(a: T[]) => a[n(a.length)];
    const count = (k: string, by = 1) => { did[k] = (did[k] ?? 0) + by; };
    const plain = n(2) === 0; // one price: then what the clinic gave away can be counted from outside
    const luck = dice(seed + 1_000_000); // a draw of its own, so the seeds named above keep their walk (220 and 334 have no complaint and no gift)
    const bills = Array.from({ length: 1 + n(3) }, () => [1 + n(3), plain ? 0 : one([0, 60_000, 333_333, 500_000])] as [number, number]);
    const free0 = !plain && seed % 3 !== 1 && luck() < 0.4 ? 1 + Math.floor(luck() * 2) : 0; // free units beside the paid ones, before or after them
    if (free0) { bills.splice(luck() < 0.5 ? 0 : bills.length, 0, [free0, free0 * UNIT]); count("free of charge"); }
    const c = await patientWith(6, bills, false, course);
    const used = new Set<string>(); // of a course: the visits that gave their one time
    const open: { e: string; at: string }[] = []; const stopped: string[] = []; const log: string[] = [];
    let harmed = "", moved = false;
    let wait: Asked | null = null, ready: Asked | null = null, bill = "", owed = 0, next = 0, owner = false;
    const mine = (e: unknown, reasons: string[]) => e instanceof CommandError && (reasons.includes(e.code) || reasons.includes((e as { reason?: string }).reason ?? ""));
    const room = async (line: string) => (await sql(`select (kasir_line_paid(tenant_id, id) - moved_to_balance - refund_reserved(tenant_id, id))::int room, ceil(line_total / quantity)::int unit from invoice_lines where id = $1`, [line]))[0] as { room: number; unit: number };
    let was = await units(c); let again = false, held0 = false; // a second bill may be made: a line went back in full
    const steps = 6 + n(34);
    for (let k = 0; k < steps; k++) {
      const can = [next < 6 && ["start", "start", "start"], open.length && ["finish", "finish", "stop"], stopped.length && ["move"], ["ask", "ask", "part"], wait && ["yes", "yes", "yes", "yes", "no", "withdraw"], ready && ["pay", "pay", "pay", "pay", "withdraw"],
        !bill && again && ["bill", "bill"], bill && ["some", "settle", "settle", "void"]].filter(Boolean).flat() as string[];
      const todo = one(can); // what the desk could press; the rules say which of it is refused
      let ok = false, paid = false, refused = "";
      try {
        if (todo === "start" && next < c.items.length) {
          let at = one([c.v, c.v2]);
          if (course && used.has(at)) { // the next visit, at the other branch; a visit is not closed while its treatment is under way
            if (open.some((x) => x.at === c.v2)) continue;
            if (used.has(c.v2)) c.v2 = await atOther(c.pid);
            at = c.v2;
          }
          log.push(`start ${next}${at === c.v ? "" : " later"}`);
          open.push({ e: await start(c, next, at), at }); next++; used.add(at); ok = true;
          if (course) expect((await sql(`select units from treatment_executions where id = $1`, [open.at(-1)!.e]))[0].units).toBe(1);
        } else if ((todo === "finish" || todo === "stop") && open.length) { // never refused
          const x = open.splice(n(open.length), 1)[0]; log.push(todo);
          if (todo === "stop") { await w.as(x.at === c.v ? w.DOC : { ...w.DOC, branch: w.A.b2 }, (db) => finishTreatment(db, key(), x.e, { outcome: "clinic_stop", reason: "Alat rusak" } as never)); stopped.push(x.e); }
          else await finish(c, x.e, x.at);
          ok = true;
        } else if (todo === "move" && stopped.length) {
          const i = n(stopped.length); log.push("move");
          await w.as(w.OWN, (db) => interruptedToBalance(db, key(), stopped[i])); stopped.splice(i, 1); ok = true; if (course) { next--; moved = true; } // a course: that time may be bought and given again; the front desk of one branch does not see the other
        } else if (todo === "ask" || todo === "part") { // part: goodwill of a part of a unit, small enough for a manager now and then
          const line = one(c.lines); const l = await room(line);
          const amount = Math.min(l.room, todo === "part" ? one([20_000, 60_000, 120_000, Math.round(l.unit / 2)]) : one([l.room, l.unit, 1 + n(Math.max(1, l.room)), l.unit + 60_000, l.unit * 2 + 7]));
          if (amount > 0) { const by = one([w.FO, w.FO, w.MGR]); const how = one(["cash", "cash", "balance"] as const); log.push(`${todo} ${c.lines.indexOf(line)} ${amount} ${how} ${by.role}`);
            const harm = seed % 3 !== 1 && luck() < 0.35; if (harm) { harmed ||= await complaint(c); log.push("for a complaint"); }
            const before = harm ? await books(c, "", false) : null;
            const r = await ask(line, amount, by, how, harm ? harmed : undefined); ok = true;
            if (before) { count("harm"); if (!plain && line === c.lines.at(-1) && line !== c.lines[0]) count("harm on the newer line"); expect([log.join(), r.kind]).toEqual([log.join(), "harm"]); if (amount <= before.earned - before.back) { count("harm within what was given"); expect([log.join(), (await units(c)).kept]).toEqual([log.join(), was.kept]); if (plain) expect([log.join(), await units(c)]).toEqual([log.join(), was]); } } expect(wait ?? ready, "one waits at a time").toBeNull(); expect([bill, log.join()]).toEqual(["", log.join()]);
            if (r.state === "requested") { wait = r; (r as Asked & { by: P }).by = by; } else paid = true; }
        } else if ((todo === "yes" || todo === "no") && wait) {
          const by = one([w.OWN, w.MGR]); log.push(`${todo} ${by.role}`);
          const r: Asked = wait; await w.as(by, (db) => decideApproval(db, r.approval_id!, todo === "yes", todo === "yes" ? "Setuju" : "Tidak perlu")); wait = null; ok = true;
          if (todo === "yes") { owner ||= by === w.OWN; const s = (await refundRow(r.refund_id)).state; paid = s === "paid"; if (s === "approved") ready = r; }
        } else if (todo === "withdraw" && (wait || ready)) { // never refused
          log.push("withdraw");
          if (wait) { const r = wait as Asked & { by: P }; await w.as(r.by, (db) => cancelApproval(db, r.approval_id!)); wait = null; } else { const r = ready!; await w.as(w.FO, (db) => withdrawRefund(db, key(), r.refund_id)); ready = null; }
          ok = true;
        } else if (todo === "pay" && ready) { // refused only when its unit was given meanwhile, at different prices
          log.push("pay"); await pay(ready);
          if (ready.kind === "undelivered") { // it is what was approved: its money was not given meanwhile, but for goodwill given before, which made every unit worth less
            const x = (await sql(`select r.amount::int - coalesce(r.unused_amount, r.amount)::int short, (select coalesce(sum(o.amount), 0) from refunds o where o.invoice_line_id = any($2) and o.state = 'paid' and o.kind = 'goodwill')::int gone from refunds r where r.id = $1`, [ready.refund_id, c.lines]))[0];
            expect([log.join(), x.short <= x.gone, plain || x.short === 0]).toEqual([log.join(), true, true]); if (x.short) count("short by goodwill given before");
          }
          ready = null; ok = true; paid = true;
        } else if (todo === "bill") {
          log.push("bill"); bill = await secondBill(c); owed = UNIT; ok = true;
          expect([log.join(), was.kept, open.length, wait ?? ready]).toEqual([log.join(), 0, 0, null]);
        } else if ((todo === "settle" || todo === "some" && owed === UNIT) && bill) { // never refused
          const amount = todo === "some" ? 1 + n(UNIT - 1) : owed; log.push(`${todo} ${amount}`); await cash(bill, amount); owed -= amount; if (!owed) bill = ""; ok = true;
        } else if (todo === "void" && bill && owed === UNIT) { // never refused
          log.push("void"); await voided(bill); bill = ""; owed = 0; c.lines.pop(); ok = true;
        }
      } catch (e) {
        const known = todo === "start" ? blockersOf(e).length > 0 : todo === "move" ? mine(e, ["not_movable", "refund_first", "refund_bill_open", "refund_under_way", "move_by_refund"]) : todo === "ask" || todo === "part" ? mine(e, ["refund_first", "refund_bill_open", "refund_under_way", "refund_other_line", "line_unpaid"])
          : todo === "bill" ? mine(e, ["rebill_refund_first", "rebill_units_left"]) : todo === "yes" ? mine(e, ["ERR_FORBIDDEN", "ERR_APPROVER_IS_REQUESTER", "refund_under_way", "refund_other_line"]) : todo === "no" ? mine(e, ["ERR_FORBIDDEN", "ERR_APPROVER_IS_REQUESTER"]) : todo === "pay" ? mine(e, ["refund_other_line"]) : false;
        if (!known) throw new Error(`seed ${seed}: ${log.join(", ")}`, { cause: e });
        refused = blockersOf(e).join() || (e as { reason?: string }).reason || (e as CommandError).code; log.push(`refused ${refused}`); count(refused);
        // each refusal says what is there
        if (refused === "refund_first" || refused === "rebill_refund_first" || refused === "refund_pending") expect([log.join(), !!(wait ?? ready)]).toEqual([log.join(), true]);
        if (refused === "refund_bill_open") expect([log.join(), !!bill]).toEqual([log.join(), true]);
        if (refused === "refund_under_way") expect([log.join(), open.length > 0]).toEqual([log.join(), true]);
        if ((todo === "yes" || todo === "pay") && refused === "refund_other_line") { count("its unit was given while it waited"); expect([log.join(), plain]).toEqual([log.join(), false]); }
        if (todo === "yes" && refused === "refund_under_way") throw new Error(`seed ${seed}: an ask of today is always decidable: ${log.join(", ")}`);
      }
      if (!ok) continue;
      count(todo);
      const at = `seed ${seed}: ${log.join(", ")}`;
      const b = await books(c, at, k % 3 === 2); // liability = money held, so zero when none is; no more revenue taken back than was earned
      expect([at, (await sql(`select line_group_busy($1, $2)::int b`, [w.A.tenantId, c.lines[0]]))[0].b]).toEqual([at, open.length]); // what is under way, in units
      const free = await units(c); const w8 = wait ?? ready; const claimed = w8?.kind === "undelivered" ? (await refundRow(w8.refund_id)).amount : w8?.kind === "harm" ? (await sql(`select (refund_unused(r)).amount::int a from refunds r where id = $1`, [w8.refund_id]))[0].a : 0;
      // the units that may start, with those under way, are paid by the money held that no refund of units waits for (0188: the last one may be paid in part)
      const price = (await sql(`select min(line_total::float / quantity) p from invoice_lines l join invoices i on i.id = l.invoice_id where l.id = any($1) and i.state = 'issued' and l.line_total > 0`, [c.lines]))[0].p;
      expect([at, b.held >= 0, free.kept >= 0]).toEqual([at, true, true]);
      if (free.free > free0) expect((free.free - free0 + open.length - 1) * price, `${at}: ${JSON.stringify({ ...free, open: open.length, price, held: b.held, claimed })}`).toBeLessThan(b.held - claimed + 10);
      // what may start while a refund waits may start after it is paid; at different prices nothing starts while it waits (held0)
      if (todo === "pay") { expect([at, was, free, free.free >= was.free, free.kept <= was.kept, !plain || free.free === was.free]).toEqual([at, was, free, true, true, true]); count("same units after the payment", free.free === was.free ? 1 : 0); }
      else if (paid) expect(free.free, at).toBeLessThanOrEqual(Math.max(0, held0 ? was.kept : was.free));
      if (w8) { const one = (await sql(`select line_group_one_price($1, $2) o`, [w.A.tenantId, c.lines]))[0].o; held0 = !one; if (!one) { expect([at, free.free <= 0]).toEqual([at, true]); count("none starts at different prices"); } } else held0 = false;
      if (!w8) expect(free.kept, at).toBe(free.free);
      if (!b.refunded && !open.length && free.kept === 0 && !bill) expect([at, b.held]).toEqual([at, 0]); // no refund: what was given or moved took all of it
      was = free; again = (await sql(`select visit_rebill_units($1, $2, $3) n`, [w.A.tenantId, c.v, w.facial]))[0].n > 0;
      // what was given away without the owner, counted from outside: the price of the units she got or still has, less the money that stays, is no more than the manager's 10%
      if (plain && !owner && !w8 && !open.length && !bill) {
        count("limit"); const x = (await sql(`select coalesce(sum(l.line_total), 0)::int billed from invoice_lines l join invoices i on i.id = l.invoice_id where l.id = any($1) and i.state = 'issued'`, [c.lines]))[0];
        const kept = (b.given + free.kept) * UNIT; const money = x.billed - b.refunded - b.moved;
        expect(kept - money, `${at}: kept ${kept} for ${money}`).toBeLessThanOrEqual(kept / 10 + 1);
      }
    }
    // nobody is stuck: whatever stands here, everyone finishes what is open, and all that is paid is given, or goes back
    const end = `seed ${seed}: ${log.join(", ")}`;
    if (bill) { if (owed === UNIT && n(2)) { await voided(bill); c.lines.pop(); } else await cash(bill, owed); }
    for (const x of open) await finish(c, x.e, x.at);
    const other = (said: string) => { expect([end, plain ? "ok" : said, ["ok", "refund_other_line"].includes(said)]).toEqual([end, said, true]); return said !== "ok"; }; // then it is declined
    if (wait) { const r: Asked = wait; if (n(2) || other(await why(decide(r, true)))) await decide(r, false); else if ((await refundRow(r.refund_id)).state === "approved") ready = r; }
    if (ready) { const r: Asked = ready; if (n(2) || other(await why(pay(r)))) await w.as(w.FO, (db) => withdrawRefund(db, key(), r.refund_id)); }
    // the rule itself: as long as money is held some start or some refund is accepted, in any order, until nothing is left (at different prices at most Rp100)
    const giving = seed % 2 === 0; const m = (k: number) => Math.floor(luck() * k);
    if (!plain && m(2)) { // first the room of one line goes to a complaint about what was given: the money held has to find its way over the others
      const line = c.lines[m(c.lines.length)]; const b = await books(c, end); const amount = Math.min((await room(line)).room, b.earned - b.back);
      if (amount > 0) { log.push(`emptied: complaint ${c.lines.indexOf(line)} ${amount}`); expect([log.join(), await why(ask(line, amount, w.OWN, "balance", harmed ||= await complaint(c))), (await books(c)).held]).toEqual([log.join(), "ok", b.held]); count("a line emptied for a complaint first"); }
    }
    let held = (await books(c, end)).held;
    for (let step = 0; held > 0; step++) {
      expect([log.join(), step < 60]).toEqual([log.join(), true]);
      const left = (await units(c)).kept; let done = false;
      if (left > 0 && next < c.items.length && (plain ? giving : m(3) > 0 === giving)) {
        const at = course ? (c.v2 = await atOther(c.pid)) : c.v; log.push("emptied: start");
        expect([log.join(), await gate(c, next, at)]).toEqual([log.join(), "started"]); await finish(c, (await sql(`select id from treatment_executions where plan_item_id = $1 and state <> 'finished'`, [c.items[next]]))[0].id, at); next++; count("given at the end"); done = true;
      }
      const from = m(c.lines.length);
      for (const line of [...c.lines.slice(from), ...c.lines.slice(0, from)]) { // at different prices a line whose units are used waits for the others: refused there, first what a line still has for its units
        if (done) break;
        const full = Math.min(held, (await room(line)).room); if (full <= 0) continue;
        const own = Math.min(full, (await sql(`select (line_units_counted($1, $2, (select units_taken from line_group_state($1, $3, null, null, 'infinity')), 'infinity', null, $3, 0)).own::int o`, [w.A.tenantId, c.lines, line]))[0].o);
        for (const amount of [...(!plain && m(3) === 0 ? [1 + m(full)] : []), full, own]) {
          if (amount <= 0) continue;
          const said = await why(ask(line, amount, w.OWN, "balance")); expect([log.join(), ["ok", "refund_other_line"].includes(said)]).toEqual([log.join(), true]);
          if (said === "ok") { log.push(`emptied: ask ${c.lines.indexOf(line)} ${amount}`); count("paid back at the end"); done = true; break; }
        }
      }
      if (!done && !plain && held <= 100) { count("at most Rp100 left"); break; }
      expect([log.join(), held, done]).toEqual([log.join(), held, true]); // else the money is stuck
      held = (await books(c, log.join())).held;
    }
    expect([log.join(), (await books(c, end)).held <= (plain ? 0 : 100), (await units(c)).kept <= free0]).toEqual([log.join(), true, true]); // only what was free of charge may still wait
    if (moved && next < c.items.length) { // times that were stopped, their price on Saldo: the rest of the line is bought again on one later visit, and all of it is given, one a visit
      const quantity = c.items.length - next; let at = await atOther(c.pid);
      const { invoiceId } = await w.as(w.FO2, (db) => openKasirInvoice(db, key(), { patientId: c.pid, visitId: at }));
      await w.as(w.FO2, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity }]));
      await w.as(w.FO2, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: quantity * UNIT, cashTendered: quantity * UNIT }]));
      for (let k = 1; k <= quantity; k++) {
        if (k > 1) at = await atOther(c.pid);
        expect([end, k, quantity, await gate(c, next, at)]).toEqual([end, k, quantity, "started"]);
        await finish(c, (await sql(`select id from treatment_executions where plan_item_id = $1 and state <> 'finished'`, [c.items[next]]))[0].id, at); next++;
      }
      count("bought again after a stop to the balance");
    }
  }, 60_000); // measured 0.2 to 2.8 s each in this file; WR_SEEDS puts 80 and more patients in one clinic, and then the books of a step take ten times as long

  it("the walks did walk, and journal and sub-ledger agree after them", async () => {
    if (process.env.WR_OUT) appendFileSync(process.env.WR_OUT, `${JSON.stringify({ course, ...did })}
`);
    const always = ["start", "finish", "ask", "part", "yes", "no", "pay", "refund_first", "limit", "given at the end", "paid back at the end"];
    for (const x of seeds.length < 300 ? always : [...always, "stop", "move", "withdraw", "bill", "some", "settle", "void", "refund_pending", "refund_bill_open", "refund_under_way", "refund_other_line", "move_by_refund", "rebill_refund_first", "rebill_units_left", "harm", "harm within what was given", "harm on the newer line", "none starts at different prices", "its unit was given while it waited", "a line emptied for a complaint first", "free of charge"]) expect([x, (did[x] ?? 0) > 0]).toEqual([x, true]);
    if (course) expect(did["bought again after a stop to the balance"] ?? 0).toBeGreaterThan(0);
    await drain();
    const both = await sql(`select coalesce(j.b, s.b) b, coalesce(j.a, 0) - coalesce(s.a, 0) diff from (select l.branch_id b, sum(l.credit - l.debit)::int a from journal_lines l join ledger_accounts a on a.id = l.account_id where a.tenant_id = $1 and a.key = 'liability_paid_not_delivered' group by 1) j
      full join (select branch_id b, sum(amount)::int a from subledger_movements($1, array['paid_not_delivered']) where day is not null group by 1) s on s.b = j.b`, [w.A.tenantId]);
    expect(both.every((x) => Number(x.diff) === 0)).toBe(true);
  }, 60_000);
});
