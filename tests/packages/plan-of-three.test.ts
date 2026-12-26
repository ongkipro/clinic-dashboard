// A doctor's plan line "3 kali" and a package of three sessions: one session per visit, on three visits (P18). Synthetic data only.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ChoiceRow } from "../../src/app/(app)/pendampingan/choice-rows";
import { selectionQuestion } from "../../src/app/(app)/pendampingan/forms";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { readRecon } from "../../src/modules/accounting/recon/report";
import { issueKasirInvoice, kasirVisitLines, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam, type Plan, planOptions } from "../../src/modules/clinical/exam/exam";
import { offeredNow } from "../../src/modules/clinical/exam/plan-state";
import { chosenTotal } from "../../src/modules/clinical/plans/words";
import { signRecord } from "../../src/modules/clinical/records/records";
import { createRequest, decideRequest } from "../../src/modules/clinical/requests/requests";
import { reserveSession } from "../../src/modules/packages/packages";
import { madeChoice, withdrawItem } from "../../src/modules/pharmacy/choices";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { finishTreatment, getTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { closeVisit } from "../../src/modules/visits/visits";
import { runOutboxBatch } from "../../src/workers/outbox";
import { png } from "../support/png";
import { stepUpForTests } from "../support/step-up";
import { dayAt, key, type PackageWorld, packageWorld, why } from "./package-world";

vi.mock("server-only", () => ({})); // the form imports its actions

let w: PackageWorld;
let item: string;
const STEP = stepUpForTests();
beforeAll(async () => {
  w = await packageWorld();
  item = await w.packageItem("P3X", 3_600_000, [{ serviceItemId: w.laser, count: 3 }]);
}, 300_000);
afterAll(() => w?.close());

const consent = async (v: string, planId: string) => {
  const t = await w.as(w.DOC, (db) => consentText(db, v, planId));
  await w.as(w.DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
};
/** A signed examination on an open visit; the first one makes the plan of `qty` and takes the consent for it. */
const seen = async (pid: string, qty?: number, then?: number) => {
  const v = await w.visit(pid, w.A.b1);
  const { examId } = await w.as(w.DOC, (db) => openExam(db, key(), v));
  if (!qty) { await w.as(w.DOC, (db) => signRecord(db, key(), examId, STEP)); return { v, line: "", planId: "", second: "" }; }
  const { planId } = await w.as(w.DOC, (db) => createPlan(db, key(), examId, "Program Laser", "Kondisi uji"));
  const { itemId } = await w.as(w.DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: w.laserV, qty }));
  const second = then ? (await w.as(w.DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 2, catalog_version_id: w.laserV, qty: then }))).itemId : "";
  await w.as(w.DOC, (db) => signRecord(db, key(), examId, STEP));
  await consent(v, planId);
  return { v, line: itemId, planId, second };
};
const bought = async () => { const pid = await w.patient(w.A, w.A.b1, "Pasien Tiga"); return { pid, ...(await w.sell(w.FO, pid, item, 3_600_000)) }; };
const reserve = (pkg: string, v: string) => w.as(w.FO, (db) => reserveSession(db, key(), pkg, v));
const start = (v: string, line: string) => w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: line, performerId: w.DOC.staffId, identityConfirmed: true }));
const choose = (v: string, line: string, quantity?: string) => w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: line, ...(quantity ? { quantity } : {}) }] }));
const state = async (v: string, line: string) => (await w.h.admin.query(`select plan_item_states($1, $2) -> $3 s`, [w.A.tenantId, v, line])).rows[0].s;
const states = async (pkg: string) => (await w.sessions(pkg)).map((s) => s.state).join(",");

const finish = async (v: string, outcome: "completed" | "clinic_stop" = "completed") => {
  const e = (await w.h.admin.query(`select id from treatment_executions where visit_id = $1 and state <> 'finished'`, [v])).rows[0].id;
  await w.as(w.DOC, (db) => finishTreatment(db, key(), e, { outcome, reason: outcome === "completed" ? null : "Alat rusak" }));
};
const close = (v: string) => why(w.as(w.FO, (db) => closeVisit(db, key(), v)));
const room = async (v: string, line: string) => (await w.as(w.DOC, (db) => getTreatment(db, v))).items.find((x) => x.plan_item_id === line);
const covering = async (v: string, line: string) => (await w.h.admin.query(`select (package_covering_session($1, $2, $3)).id s`, [w.A.tenantId, v, line])).rows[0].s;
// what the consent says about the money of a line; the price list is read only inside a clinic's context, so "unknown" here is "the price"
const basis = async (line: string) => (await w.h.admin.query(`select case c.basis when 'unknown' then 'price' else c.basis end b from plan_items t, consent_item_cost(t.tenant_id, $2, t) c where t.id = $1`, [line, w.A.b1])).rows[0].b;
const timesLeft = async (line: string) => (await w.h.admin.query(`select (plan_item_times_left(t)).times::int n from plan_items t where id = $1`, [line])).rows[0].n;
const inPackage = async (line: string) => (await w.h.admin.query(`select consent_item_in_package(t) y from plan_items t where id = $1`, [line])).rows[0].y;
const REFUSED = "ERR_START_BLOCKED:payment_unpaid";

describe("a plan line of three and a package of three", () => {
  for (const chosen of [false, true])
    it(`three visits, one session each, and not a fourth: ${chosen ? "the BC sends 1 of it to the cashier" : "the cashier sets the session aside, no choice recorded"}`, async () => {
      const s = await bought();
      const first = await seen(s.pid, 3);
      const { line } = first;
      for (const n of [1, 2, 3]) {
        const { v } = n === 1 ? first : await seen(s.pid);
        if (chosen) await choose(v, line, "1");
        expect(await why(start(v, line))).toBe(REFUSED); // no session set aside yet
        const { sessionId } = await reserve(s.pkg, v);
        expect((await room(v, line))?.blockers).toEqual([]);
        if (chosen) {
          const bill = await w.as(w.FO, (db) => kasirVisitLines(db, v));
          expect(bill.lines.map((l) => [l.quantity, l.session])).toEqual([[1, true]]); // nothing to bill
        }
        expect(await why(start(v, line))).toBe("ok");
        expect(await why(start(v, line))).toMatch(/^ERR_VERSION_CONFLICT/); // once per visit
        await finish(v);
        expect((await w.sessions(s.pkg)).find((x) => x.id === sessionId)?.state).toBe("redeemed");
        expect(await states(s.pkg)).toBe(["redeemed,available,available", "redeemed,redeemed,available", "redeemed,redeemed,redeemed"][n - 1]);
        expect(await state(v, line)).toMatchObject({ done: n, paid: 0, chosen: 0, rest: 3 - n });
        expect(await close(v)).toBe("ok");
      }
      const { v } = await seen(s.pid);
      expect(await why(reserve(s.pkg, v))).toBe("ERR_SESSION_NOT_UNLOCKED:no_session");
      expect(await why(start(v, line))).toBe(REFUSED);
      expect((await w.h.admin.query(`select count(*)::int n from invoices where patient_id = $1`, [s.pid])).rows[0].n).toBe(1); // the package's own
    });

  it("two sessions set aside on one visit: one is taken, the other goes back at the close", async () => {
    const s = await bought();
    const { v, line } = await seen(s.pid, 3);
    await reserve(s.pkg, v);
    await reserve(s.pkg, v);
    expect(await why(start(v, line))).toBe("ok");
    await finish(v);
    expect(await state(v, line)).toMatchObject({ done: 1, rest: 2 });
    expect(await close(v)).toBe("ok");
    expect(await states(s.pkg)).toBe("redeemed,available,available");
  });

  it("stopped by the clinic: the session goes back and nothing of the line is given", async () => {
    const s = await bought();
    const { v, line } = await seen(s.pid, 3);
    await reserve(s.pkg, v);
    await start(v, line);
    await finish(v, "clinic_stop");
    expect(await states(s.pkg)).toBe("available,available,available");
    expect(await state(v, line)).toMatchObject({ done: 0, rest: 3 });
    expect(await close(v)).toBe("ok");
    const next = await seen(s.pid);
    await reserve(s.pkg, next.v);
    expect(await why(start(next.v, line))).toBe("ok");
  });

  it("three chosen for ONE visit: a session pays one time, so it does not start; taken off and added once by the doctor, it does", async () => {
    const s = await bought();
    const { v, line, planId } = await seen(s.pid, 3);
    await choose(v, line, "3");
    await reserve(s.pkg, v);
    expect(await covering(v, line)).toBeNull();
    expect(await why(start(v, line))).toBe(REFUSED);
    const [i] = (await w.as(w.FO, (db) => madeChoice(db, v))).items;
    await w.as(w.FO, (db) => withdrawItem(db, key(), v, i.id));
    const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), v, { kind: "addition", planId, catalogVersionId: w.laserV, stage: 1, qty: 1, reason: "Hari ini satu kali memakai paket" }));
    const d = await w.as(w.DOC, (db) => decideRequest(db, key(), requestId, true, null));
    if (d.state !== "approved") throw new Error("not approved");
    await consent(v, planId);
    expect(await why(start(v, d.item_id))).toBe("ok");
    await finish(v);
    expect(await states(s.pkg)).toBe("redeemed,available,available");
  });

  it("an addition of three for today is not paid by one session", async () => {
    const s = await bought();
    const { v, planId } = await seen(s.pid, 1);
    const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), v, { kind: "addition", planId, catalogVersionId: w.laserV, stage: 1, qty: 3, reason: "Tiga area hari ini" }));
    const d = await w.as(w.DOC, (db) => decideRequest(db, key(), requestId, true, null));
    if (d.state !== "approved") throw new Error("not approved");
    await reserve(s.pkg, v);
    expect(await covering(v, d.item_id)).toBeNull();
  });

  it("two of three in the package: the third time is paid at the cashier", async () => {
    const two = await w.packageItem("P2X", 2_400_000, [{ serviceItemId: w.laser, count: 2 }]);
    const pid = await w.patient(w.A, w.A.b1, "Pasien Dua");
    const { pkg } = await w.sell(w.FO, pid, two, 2_400_000);
    const first = await seen(pid, 3);
    for (const n of [1, 2]) {
      const { v } = n === 1 ? first : await seen(pid);
      await reserve(pkg, v);
      await start(v, first.line);
      await finish(v);
      await close(v);
    }
    const { v } = await seen(pid);
    await choose(v, first.line); // nothing typed: the rest of the plan, one
    expect(await why(start(v, first.line))).toBe(REFUSED);
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { visitId: v, patientId: pid }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.laser, quantity: 1 }]));
    await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 1_200_000, cashTendered: 1_200_000 }]));
    expect(await why(start(v, first.line))).toBe("ok");
    await finish(v);
    expect(await state(v, first.line)).toMatchObject({ done: 3, rest: 0 });
  });

  it("the consent names the package when it holds a session for each time left, else the price of the line", async () => {
    const s = await bought();
    const { v, line } = await seen(s.pid, 3);
    expect(await basis(line)).toBe("package");
    await reserve(s.pkg, v);
    expect(await basis(line)).toBe("package");
    await start(v, line);
    await finish(v);
    expect(await basis(line)).toBe("package");
    const four = await bought();
    const more = await seen(four.pid, 4);
    expect(await basis(more.line)).toBe("price");
    await choose(more.v, more.line, "1");
    await reserve(four.pkg, more.v);
    expect(await basis(more.line)).toBe("price");
    expect(await why(start(more.v, more.line))).toBe("ok"); // the consent signed at that price stands
  });

  // REVIEW-0638.md, finding 1: a stopped treatment gave its session back, so its time is still to be given
  it("the consent of a line of three with two sessions: a stop of the clinic does not take a time off, chosen or not", async () => {
    for (const chosen of [false, true]) {
      const pid = await w.patient(w.A, w.A.b1, "Pasien Berhenti");
      const { pkg } = await w.sell(w.FO, pid, await w.packageItem(`P2S${chosen ? "C" : "N"}`, 2_400_000, [{ serviceItemId: w.laser, count: 2 }]), 2_400_000);
      const { v, line } = await seen(pid, 3);
      if (chosen) await choose(v, line, "1");
      await reserve(pkg, v);
      expect([await timesLeft(line), await basis(line)]).toEqual([3, "price"]);
      await start(v, line);
      expect([await timesLeft(line), await basis(line)]).toEqual([2, "price"]);
      await finish(v, "clinic_stop");
      expect(await states(pkg)).toBe("available,available");
      expect([await timesLeft(line), await basis(line)]).toEqual([3, "price"]);
    }
  });

  it("two lines of one service, no choice: the first one stopped still needs its three sessions before the second", async () => {
    const s = await bought();
    const { v, line, second } = await seen(s.pid, 3, 1);
    await reserve(s.pkg, v);
    await start(v, line);
    await finish(v, "clinic_stop");
    expect(await states(s.pkg)).toBe("available,available,available");
    expect([await timesLeft(line), await basis(line), await inPackage(second)]).toEqual([3, "package", false]);
  });

  // finding 2: what the consent says of a line whose every time was given on a session
  it("the consent says package before, between and after all three visits; with two of three held it never does", async () => {
    const said = async (count: number, paidFirst = false) => {
      const pid = await w.patient(w.A, w.A.b1, "Pasien Persetujuan");
      const { pkg } = await w.sell(w.FO, pid, await w.packageItem(`P${count}K${paidFirst ? "B" : "A"}`, count * 1_200_000, [{ serviceItemId: w.laser, count }]), count * 1_200_000);
      const first = await seen(pid, 3);
      const out = [await basis(first.line)];
      for (let n = 1; n <= 3; n++) {
        const { v } = n === 1 ? first : await seen(pid);
        if (paidFirst ? n > 1 : n <= count) await reserve(pkg, v);
        else {
          await choose(v, first.line, "1");
          const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { visitId: v, patientId: pid }));
          await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.laser, quantity: 1 }]));
          await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 1_200_000, cashTendered: 1_200_000 }]));
        }
        await start(v, first.line);
        out.push(await basis(first.line));
        await finish(v);
        out.push(await basis(first.line));
        await close(v);
      }
      return out;
    };
    expect(await said(3)).toEqual(Array(7).fill("package"));
    expect(await said(2)).toEqual(Array(7).fill("price"));
    expect(await said(2, true)).toEqual(Array(7).fill("price")); // the first time paid at the cashier, the two others on sessions
  });

  it("the books: three sessions of one line post what three lines of one post", async () => {
    const posted = async (pid: string) => (await w.h.admin.query(
      `select a.key, sum(l.credit - l.debit)::int v from journal_lines l join journal_entries e on e.id = l.entry_id join ledger_accounts a on a.id = l.account_id
         where e.source_id in (select x.id from package_sessions x join packages p on p.id = x.package_id where p.patient_id = $1
                               union select x.id from treatment_executions x join visits v on v.id = x.visit_id where v.patient_id = $1) group by 1 order by 1`, [pid])).rows;
    const [one, three] = [await bought(), await bought()];
    const line = await seen(three.pid, 3);
    for (const n of [1, 2, 3]) {
      const a = n === 1 ? line : await seen(three.pid);
      await reserve(three.pkg, a.v);
      await start(a.v, line.line);
      await finish(a.v);
      const b = await seen(one.pid, 1);
      await reserve(one.pkg, b.v);
      await start(b.v, b.line);
      await finish(b.v);
    }
    for (let i = 0; i < 30; i++) {
      const [x] = await runOutboxBatch(w.worker, [ledgerPostingConsumer], { worker: "p3x", limit: 200, leaseSeconds: 5 });
      if (x.done + x.skipped + x.failed === 0) break;
    }
    const books = await posted(three.pid);
    expect(books.find((x) => x.key === "revenue_treatment")?.v).toBe(3_600_000);
    expect(books).toEqual(await posted(one.pid));
    const today = { from: dayAt(0), to: dayAt(0, "Asia/Jayapura") };
    expect((await w.as(w.FIN, (db) => readRecon(db, today))).items).toEqual([]);
  });
});

describe("the choice form", () => {
  it("the row of a line of three says it: 1 when a package can pay, the rest without one", () => {
    const html = (sessions: number, session = false) => renderToStaticMarkup(createElement(ChoiceRow, { plan: "Program", note: "", ticked: true, session, item: { ...row(3, sessions), id: "a", name: "Laser", stage: 1 } as never }));
    for (const x of [html(2), html(0, true)]) expect([/value="1"[^>]*name="qty_a"|name="qty_a"[^>]*value="1"/.test(x), x.includes("Pilih 1 untuk memakai sesi paket. Lebih dari 1 dibayar penuh di Kasir.")]).toEqual([true, true]);
    expect([/value="3"[^>]*name="qty_a"|name="qty_a"[^>]*value="3"/.test(html(0)), html(0).includes("sesi paket")]).toEqual([true, false]);
  });
  const row = (qty: number, sessions = 0, rest = qty) => ({ kind: "service", qty, state: { done: qty - rest, paid: 0, chosen: 0, rest, ready: false, sessions } });
  it("starts with one time when a package session can pay it, else with the rest of the line", () => {
    expect([offeredNow(row(3, 2)), offeredNow(row(3), true), offeredNow(row(3)), offeredNow(row(3, 0, 2)), offeredNow(row(3, 0, 0))]).toEqual([1, 1, 3, 2, 1]);
    expect(offeredNow({ ...row(3, 2), kind: "product" })).toBe(3);
  });
  it("one time on the session costs nothing, more than one is billed whole", () => {
    const f = (q: string) => { const d = new FormData(); d.append("item", "a"); d.set("qty_a", q); return d; };
    const rows = [{ id: "a", qty: 1, unit_price: 0, full_price: 1_200_000 }];
    expect(chosenTotal(rows, f("1"))?.covered).toBe(1_200_000);
    expect([chosenTotal(rows, f("1"))?.total, chosenTotal(rows, f(""))?.total, chosenTotal(rows, f("3"))?.total]).toEqual([0, 0, 3_600_000]);
  });

  // what the form counts, from the answer of the server (plan_item_states) as SelectionForm reads it
  const tick = (qty: Record<string, string>) => { const d = new FormData(); for (const [id, q] of Object.entries(qty)) { d.append("item", id); d.set(`qty_${id}`, q); } return d; };
  const counted = (plans: Plan[]) => plans.flatMap((p) => p.items).map((i) => ({ ...i, qty: offeredNow(i), free: i.state?.sessions ?? 0 }));
  const estimate = async (v: string, qty: Record<string, string>) => chosenTotal(counted((await w.as(w.BC, (db) => planOptions(db, v))).plans), tick(qty));
  it("the estimate leaves out what a free session pays; without a package, or with one that ended, the price stands", async () => {
    const s = await bought();
    const { v, line } = await seen(s.pid, 3);
    expect(await estimate(v, { [line]: "1" })).toEqual({ n: 1, total: 0, covered: 1_200_000 });
    await w.setEnd(s.pkg, dayAt(-1));
    expect(await estimate(v, { [line]: "1" })).toEqual({ n: 1, total: 1_200_000, covered: 0 });
    const none = await seen(await w.patient(w.A, w.A.b1, "Pasien Tanpa Paket"), 3);
    expect(await estimate(none.v, { [none.line]: "1" })).toEqual({ n: 1, total: 1_200_000, covered: 0 });
  });
  it("two sessions and a line of three: the visits of the sessions cost nothing, only the third is estimated; three on ONE visit are what Kasir bills, all of them", async () => {
    const two = await w.packageItem("P2E", 2_400_000, [{ serviceItemId: w.laser, count: 2 }]);
    const pid = await w.patient(w.A, w.A.b1, "Pasien Perkiraan");
    const { pkg } = await w.sell(w.FO, pid, two, 2_400_000);
    const first = await seen(pid, 3);
    const all = await estimate(first.v, { [first.line]: "3" });
    const seenBy = [];
    for (const n of [1, 2, 3]) {
      const { v } = n === 1 ? first : await seen(pid);
      seenBy.push((await estimate(v, { [first.line]: "1" }))?.total);
      if (n === 3) break;
      await reserve(pkg, v);
      await start(v, first.line);
      await finish(v);
      await close(v);
    }
    expect(seenBy).toEqual([0, 0, 1_200_000]);
    // the server: the same choice of three on one visit, with two free sessions
    const other = await w.patient(w.A, w.A.b1, "Pasien Tiga Sekaligus");
    await w.sell(w.FO, other, two, 2_400_000);
    const o = await seen(other, 3);
    await choose(o.v, o.line, "3");
    const { lines } = await w.as(w.FO, (db) => kasirVisitLines(db, o.v));
    expect([all?.total, all?.covered, lines.map((l) => [l.quantity, l.session])]).toEqual([3_600_000, 0, [[3, false]]]);
  });
  it("one session and two ticked lines of the service: it pays one of them, whichever is ticked, and the question names the same sum", () => {
    const rows = ["a", "b"].map((id) => ({ id, item_id: "laser", qty: 1, unit_price: 1_200_000, free: 1 }));
    expect([chosenTotal(rows, tick({ a: "1", b: "1" })), chosenTotal(rows, tick({ b: "1" }))]).toEqual([{ n: 2, total: 1_200_000, covered: 1_200_000 }, { n: 1, total: 0, covered: 1_200_000 }]);
    expect(selectionQuestion(rows, tick({ a: "1", b: "1" }))).toContain("2 item senilai perkiraan Rp1.200.000 di luar sesi paket");
  });
});
