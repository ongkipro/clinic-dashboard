// What the consent says of the money of a plan line, "package" or its price (0638, consent_item_cost): the patient signs it, so "package" stands only when every time was given on a
// session or is certainly held by one. The six findings of the second review (REVIEW-0638.md), through the real commands. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { flagComplaint } from "../../src/modules/clinical/complaints/complaints";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../src/modules/clinical/exam/exam";
import { signRecord } from "../../src/modules/clinical/records/records";
import { createRequest, decideRequest } from "../../src/modules/clinical/requests/requests";
import { interruptedToBalance, reserveSession } from "../../src/modules/packages/packages";
import { answerReversal, decideReversal, requestReversal } from "../../src/modules/packages/reversal";
import { choosePackage } from "../../src/modules/pharmacy/choices";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { markFreeCare, withdrawFreeCare } from "../../src/modules/treatment/free-care";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { closeVisit } from "../../src/modules/visits/visits";
import { png } from "../support/png";
import { stepUpForTests } from "../support/step-up";
import { dayAt, key, type PackageWorld, packageWorld, why } from "./package-world";

const PRICE = 1_200_000, STEP = stepUpForTests();
let w: PackageWorld;
let n = 0;
beforeAll(async () => { w = await packageWorld(); }, 300_000);
afterAll(() => w?.close());

const consent = async (v: string, planId: string) => {
  const t = await w.as(w.DOC, (db) => consentText(db, v, planId));
  await w.as(w.DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
};
/** A patient with a package of `sessions` (none: 0) and a signed plan with one laser line for each number of `qty`, a stage apart. */
const patientOf = async (sessions: number, ...qty: number[]) => {
  const pid = await w.patient(w.A, w.A.b1, "Pasien Kata Persetujuan");
  const pkg = sessions ? (await w.sell(w.FO, pid, await w.packageItem(`CW${++n}`, sessions * PRICE, [{ serviceItemId: w.laser, count: sessions }]), sessions * PRICE)).pkg : "";
  const v = await w.visit(pid, w.A.b1);
  const { examId } = await w.as(w.DOC, (db) => openExam(db, key(), v));
  const { planId } = await w.as(w.DOC, (db) => createPlan(db, key(), examId, "Program Laser", "Kondisi uji"));
  const lines: string[] = [];
  for (const [i, q] of qty.entries()) lines.push((await w.as(w.DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: i + 1, catalog_version_id: w.laserV, qty: q }))).itemId);
  await w.as(w.DOC, (db) => signRecord(db, key(), examId, STEP));
  await consent(v, planId);
  return { pid, pkg, v, planId, lines };
};
const nextVisit = async (pid: string) => {
  const v = await w.visit(pid, w.A.b1);
  const { examId } = await w.as(w.DOC, (db) => openExam(db, key(), v));
  await w.as(w.DOC, (db) => signRecord(db, key(), examId, STEP));
  return v;
};
const reserve = async (pkg: string, v: string) => (await w.as(w.FO, (db) => reserveSession(db, key(), pkg, v))).sessionId;
const choose = (v: string, line: string) => w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: line, quantity: "1" }] }));
const start = async (v: string, line: string) => (await w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: line, performerId: w.DOC.staffId, identityConfirmed: true }))).executionId;
const give = async (v: string, line: string) => { const e = await start(v, line); await w.as(w.DOC, (db) => finishTreatment(db, key(), e, { outcome: "completed" })); return e; };
const close = (v: string) => w.as(w.FO, (db) => closeVisit(db, key(), v));
const billed = async (pid: string, v: string, quantity: number, planItemId?: string) => {
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { visitId: v, patientId: pid }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.laser, quantity, ...(planItemId ? { planItemId } : {}) }]));
  return invoiceId;
};
const pay = async (invoiceId: string, amount: number) => w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount, cashTendered: amount }]));
/** The doctor agrees to `qty` of a laser in the place of `target`, or added to the visit. */
const agreed = async (v: string, planId: string, qty: number, target?: string) => {
  const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), v, { kind: target ? "plan_change" : "addition", planId, catalogVersionId: w.laserV, stage: target ? 2 : 1, qty, reason: "Diubah dokter", ...(target ? { targetItemId: target } : {}) }));
  const d = await w.as(w.DOC, (db) => decideRequest(db, key(), requestId, true, null));
  if (d.state !== "approved") throw new Error("not approved");
  return d.item_id as string;
};
// the price list is read only inside a clinic's context, so "unknown" here is "the price"
const said = async (...lines: string[]) => {
  const rows = (await w.h.admin.query(`select t.id, case c.basis when 'unknown' then 'price' else c.basis end b from plan_items t, consent_item_cost(t.tenant_id, $2, t) c where t.id = any($1)`, [lines, w.A.b1])).rows;
  return lines.map((l) => rows.find((r) => r.id === l)!.b as string);
};

describe("the second review of 0638", () => {
  it.each([1, 3])("1: a line of %i whose last session was taken back after the treatment is not the package's any more", async (qty) => {
    const s = await patientOf(qty, qty);
    let v = s.v, session = "";
    for (let k = 0; k < qty; k++) {
      if (k) v = await nextVisit(s.pid);
      session = await reserve(s.pkg, v);
      await give(v, s.lines[0]);
      await close(v);
    }
    expect(await said(...s.lines)).toEqual(["package"]);
    const { reversalId } = await w.as(w.FO, (db) => requestReversal(db, key(), session, "Sesi tercatat pada pasien yang salah"));
    await w.as(w.DOC, (db) => answerReversal(db, key(), reversalId, true, "Saya tidak merawat pasien ini", []));
    await w.as(w.OWN, (db) => decideReversal(db, key(), reversalId, true, null));
    expect(await said(...s.lines)).toEqual(["price"]);
  });

  it("2: a package is chosen only from a package line of the plan, never on a line of a treatment", async () => {
    const s = await patientOf(2, 3);
    expect(await why(w.as(w.BC, (db) => choosePackage(db, key(), s.v, s.lines[0])))).toBe("ERR_INVALID_INPUT:not_a_package");
    expect(await said(...s.lines)).toEqual(["price"]);
  });

  it("3: the last time of a later line, with a session set aside for it, is held; the line before it is not", async () => {
    const s = await patientOf(2, 1, 2);
    await choose(s.v, s.lines[1]);
    await reserve(s.pkg, s.v);
    await give(s.v, s.lines[1]);
    await close(s.v);
    const v = await nextVisit(s.pid);
    await choose(v, s.lines[1]);
    await reserve(s.pkg, v);
    expect(await said(...s.lines)).toEqual(["price", "package"]);
    await give(v, s.lines[1]);
    expect(await said(...s.lines)).toEqual(["price", "package"]);
  });

  it("4: paid in part at Kasir and no session, or a session too few: the price, before and after the treatment", async () => {
    for (const sessions of [0, 2]) {
      const s = await patientOf(sessions, 3);
      await choose(s.v, s.lines[0]);
      await pay(await billed(s.pid, s.v, 1), PRICE);
      expect(await said(...s.lines)).toEqual(["price"]);
      await give(s.v, s.lines[0]);
      expect(await said(...s.lines)).toEqual(["price"]);
    }
    // a bill names the plan line only for an addition of the visit, and then the whole of it
    const s = await patientOf(0, 1);
    expect(await why(billed(s.pid, s.v, 1, s.lines[0]))).toMatch(/^ERR_/);
    await choose(s.v, s.lines[0]);
    await pay(await billed(s.pid, s.v, 1), PRICE);
    await give(s.v, s.lines[0]);
    const added = await agreed(s.v, s.planId, 3);
    expect(await why(billed(s.pid, s.v, 1, added))).toMatch(/^ERR_/);
    await billed(s.pid, s.v, 3, added);
    expect(await said(added)).toEqual(["billed"]);
    // the function behind the words says it too: no session, not in a package
    expect((await w.h.admin.query(`select consent_item_in_package(t) y from plan_items t where id = $1`, [added])).rows[0].y).toBe(false);
  });

  it("5: the doctor changes a line of which one time was given: what was given counts, and how it was paid", async () => {
    const all = async (sessions: number, atKasir: boolean) => {
      const s = await patientOf(sessions, 3);
      if (atKasir) { await choose(s.v, s.lines[0]); await pay(await billed(s.pid, s.v, 1), PRICE); } else await reserve(s.pkg, s.v);
      await give(s.v, s.lines[0]);
      await close(s.v);
      let v = await nextVisit(s.pid);
      const line = await agreed(v, s.planId, 3, s.lines[0]);
      await consent(v, s.planId);
      const out = await said(line);
      for (const k of [2, 3]) {
        if (k === 3) v = await nextVisit(s.pid);
        await reserve(s.pkg, v);
        await give(v, line);
        await close(v);
        out.push(...await said(line));
      }
      return out;
    };
    expect(await all(3, false)).toEqual(["package", "package", "package"]);
    expect(await all(3, true)).toEqual(["price", "price", "price"]); // the first time was paid at Kasir
  });

  it("6: a session a later line is using now is not counted against an earlier line that has its own", async () => {
    const s = await patientOf(2, 1, 2);
    await choose(s.v, s.lines[1]);
    await reserve(s.pkg, s.v);
    await start(s.v, s.lines[1]);
    expect(await said(...s.lines)).toEqual(["package", "price"]);
  });
});

describe("the third review of 0638", () => {
  // what the consent says and asks, in the clinic's context: the price list is read there only
  const asked = async (line: string) => {
    const c = w.h.admin;
    try {
      await c.query("begin");
      await c.query(`select set_config('app.tenant_id', $1, true), set_config('app.staff_id', $2, true)`, [w.A.tenantId, w.DOC.staffId]);
      const [r] = (await c.query(`select c.basis, c.cost::int from plan_items t, consent_item_cost(t.tenant_id, $2, t) c where t.id = $1`, [line, w.A.b1])).rows;
      return [r.basis, r.cost] as [string, number];
    } finally { await c.query("rollback"); }
  };
  const plan = async (v: string, qty: number) => {
    const { examId } = await w.as(w.DOC, (db) => openExam(db, key(), v));
    const { planId } = await w.as(w.DOC, (db) => createPlan(db, key(), examId, "Program Kedua", "Kondisi uji"));
    return { examId, planId, line: (await w.as(w.DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: w.laserV, qty }))).itemId };
  };
  const free = async (pid: string, v: string, line: string) => {
    const { taskId } = await w.as(w.FO, (db) => flagComplaint(db, key(), { patientId: pid, kind: "klinis", source: "staff_flag", triage: "kuning", summary: "Keluhan sintetis" }));
    await w.as(w.DOC, (db) => markFreeCare(db, key(), v, line, { complaintId: taskId }));
  };

  it("1: one session and a line of the service in each of two care plans: it is promised to one of them", async () => {
    const s = await patientOf(1, 1);
    expect(await said(...s.lines)).toEqual(["package"]);
    const b = await plan(await w.visit(s.pid, w.A.b1), 1);
    expect(await said(s.lines[0], b.line)).toEqual(["package", "price"]);
    // a line written later, in the older plan and an earlier stage, does not take it from the one that was told so
    const v = await w.visit(s.pid, w.A.b1);
    const { examId } = await w.as(w.DOC, (db) => openExam(db, key(), v));
    const late = (await w.as(w.DOC, (db) => addPlanItem(db, key(), examId, s.planId, { stage: 1, catalog_version_id: w.laserV, qty: 1 }))).itemId;
    expect(await said(s.lines[0], b.line, late)).toEqual(["package", "price", "price"]);
  });

  it("2: a free time that was given is counted once: the line after it is not told that its session is there", async () => {
    const s = await patientOf(1, 2, 1);
    await free(s.pid, s.v, s.lines[0]);
    await start(s.v, s.lines[0]);
    expect(await said(s.lines[1])).toEqual(["price"]); // one free, one on the session: nothing left for the next line
    expect(await said(...s.lines)).toEqual(["price", "price"]);
  });

  it("3: a session set aside before the package ended still pays on that visit; of a cancelled package it does not", async () => {
    const s = await patientOf(1, 1);
    await choose(s.v, s.lines[0]);
    await reserve(s.pkg, s.v);
    await w.h.admin.query(`alter table visits disable trigger visits_guard`);
    await w.h.admin.query(`update visits set checked_in_at = checked_in_at - interval '3 days' where id = $1`, [s.v]);
    await w.h.admin.query(`alter table visits enable always trigger visits_guard`);
    await w.setEnd(s.pkg, `${dayAt(-1)} 23:59:59`);
    await w.worker.query(`select * from package_expiry_scan_tenant($1, null, 100)`, [w.A.tenantId]);
    expect([(await w.pkgRow(s.pkg)).state, ...await said(...s.lines)]).toEqual(["active", "package"]);
    expect(await why(give(s.v, s.lines[0]))).toBe("ok");
    const c = await patientOf(1, 1);
    await choose(c.v, c.lines[0]);
    await reserve(c.pkg, c.v);
    await w.as(w.OWN, (db) => db.query(`select package_cancel($1, 'Pasien batal')`, [c.pkg]));
    expect(await said(...c.lines)).toEqual(["price"]);
  });

  it("4: one free treatment of a line of three costs the two others; of a line of one, nothing; stopped by the clinic, the price again", async () => {
    const s = await patientOf(0, 3);
    expect(await asked(s.lines[0])).toEqual(["price", 3 * PRICE]);
    await free(s.pid, s.v, s.lines[0]);
    expect(await asked(s.lines[0])).toEqual(["price", 2 * PRICE]);
    await give(s.v, s.lines[0]);
    expect(await asked(s.lines[0])).toEqual(["price", 2 * PRICE]);
    await close(s.v);
    expect(await asked(s.lines[0])).toEqual(["price", 2 * PRICE]);
    // a line that is free in part is never "package", also with sessions for the others
    const p = await patientOf(2, 3);
    await free(p.pid, p.v, p.lines[0]);
    expect(await asked(p.lines[0])).toEqual(["price", 2 * PRICE]);
    const o = await patientOf(0, 1);
    await free(o.pid, o.v, o.lines[0]);
    expect(await asked(o.lines[0])).toEqual(["free", 0]);
    await w.as(w.DOC, (db) => withdrawFreeCare(db, key(), o.v, o.lines[0]));
    expect(await asked(o.lines[0])).toEqual(["price", PRICE]);
    await free(o.pid, o.v, o.lines[0]);
    const e = await start(o.v, o.lines[0]);
    expect(await asked(o.lines[0])).toEqual(["free", 0]);
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e, { outcome: "clinic_stop", reason: "Alat rusak" }));
    expect(await asked(o.lines[0])).toEqual(["price", PRICE]);
  });

  it("5: a line without a stage is refused by the table", async () => {
    const [c] = (await w.h.admin.query(`select is_nullable n from information_schema.columns where table_schema = 'public' and table_name = 'plan_items' and column_name = 'stage'`)).rows;
    expect(c.n).toBe("NO");
  });

  // the closing review
  it("a free mark that is not used yet does not make a line the package's: one session or none, and one time given on a session", async () => {
    const held = async (line: string) => (await w.h.admin.query(`select consent_item_in_package(t) y from plan_items t where id = $1`, [line])).rows[0].y;
    const a = await patientOf(1, 2);
    await free(a.pid, a.v, a.lines[0]);
    expect(await asked(a.lines[0])).toEqual(["price", PRICE]);
    const b = await patientOf(1, 2);
    await reserve(b.pkg, b.v);
    await give(b.v, b.lines[0]);
    await close(b.v);
    await free(b.pid, await nextVisit(b.pid), b.lines[0]);
    expect(await asked(b.lines[0])).toEqual(["price", PRICE]);
    const c = await patientOf(0, 1);
    await free(c.pid, c.v, c.lines[0]);
    expect([await held(c.lines[0]), await asked(c.lines[0])]).toEqual([false, ["free", 0]]);
  });

  it("every plan that is not closed is active, from its first moment: its lines are in the demand before the record is signed", async () => {
    const [{ d }] = (await w.h.admin.query(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'care_plans_state_check'`)).rows;
    expect([...d.matchAll(/'(\w+)'::text/g)].map((m: string[]) => m[1]).slice(0, 3)).toEqual(["active", "completed", "stopped"]);
    const pid = await w.patient(w.A, w.A.b1, "Pasien Dua Rencana");
    await w.sell(w.FO, pid, await w.packageItem(`CW${++n}`, PRICE, [{ serviceItemId: w.laser, count: 1 }]), PRICE);
    const v = await w.visit(pid, w.A.b1);
    const a = await plan(v, 1), b = await plan(v, 1); // nothing signed yet
    expect((await w.h.admin.query(`select distinct state from care_plans where id = any($1)`, [[a.planId, b.planId]])).rows).toEqual([{ state: "active" }]);
    expect(await said(a.line, b.line)).toEqual(["package", "price"]);
  });

  it("a line started on a visit is not changed there; changed on a visit at another branch, and marked free on the first one: the mark counts", async () => {
    const s = await patientOf(0, 1);
    await choose(s.v, s.lines[0]);
    await pay(await billed(s.pid, s.v, 1), PRICE);
    const e = await start(s.v, s.lines[0]);
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e, { outcome: "clinic_stop", reason: "Alat rusak" }));
    await w.as(w.FO, (db) => interruptedToBalance(db, key(), e));
    expect(await why(agreed(s.v, s.planId, 1, s.lines[0]))).toBe("ERR_VERSION_CONFLICT:item_started");
    const doc = { ...w.DOC, branch: w.A.b2 }, v2 = await w.visit(s.pid, w.A.b2);
    const { examId } = await w.as(doc, (db) => openExam(db, key(), v2));
    await w.as(doc, (db) => signRecord(db, key(), examId, STEP));
    const nurse = await w.person(w.A, "nurse", w.A.b2);
    const { requestId } = await w.as(nurse, (db) => createRequest(db, key(), v2, { kind: "plan_change", planId: s.planId, catalogVersionId: w.laserV, stage: 2, qty: 1, targetItemId: s.lines[0], reason: "Diubah dokter" }));
    const d = await w.as(doc, (db) => decideRequest(db, key(), requestId, true, null));
    if (d.state !== "approved") throw new Error("not approved");
    await free(s.pid, s.v, d.item_id);
    expect(await asked(d.item_id)).toEqual(["free", 0]);
  });

  // the check of 0638-5
  it("an addition that is on a bill reads as billed, not as the package's; the only session is said once, for the later line", async () => {
    const s = await patientOf(0, 1);
    await choose(s.v, s.lines[0]);
    await pay(await billed(s.pid, s.v, 1), PRICE);
    await give(s.v, s.lines[0]);
    await w.sell(w.FO, s.pid, await w.packageItem(`CW${++n}`, PRICE, [{ serviceItemId: w.laser, count: 1 }]), PRICE);
    const one = await agreed(s.v, s.planId, 1);
    expect(await said(one)).toEqual(["package"]);
    const invoice = await billed(s.pid, s.v, 1, one);
    const two = await agreed(s.v, s.planId, 1);
    expect(await said(one, two)).toEqual(["billed", "package"]);
    await pay(invoice, PRICE);
    expect(await said(one, two)).toEqual(["billed", "package"]);
    expect(await asked(one)).toEqual(["billed", PRICE]);
  });

  /** Marks the line free at the other branch, where the patient has a visit open too. */
  const freeElsewhere = async (pid: string, line: string) => {
    const v2 = await w.visit(pid, w.A.b2);
    const { taskId } = await w.as(w.FO2, (db) => flagComplaint(db, key(), { patientId: pid, kind: "klinis", source: "staff_flag", triage: "kuning", summary: "Keluhan sintetis" }));
    const mark = () => w.as({ ...w.DOC, branch: w.A.b2 }, (db) => markFreeCare(db, key(), v2, line, { complaintId: taskId }));
    return { v2, mark };
  };
  const paidAndGiven = async (s: { pid: string; v: string; lines: string[] }) => {
    await choose(s.v, s.lines[0]);
    await pay(await billed(s.pid, s.v, 1), PRICE);
    await give(s.v, s.lines[0]);
  };
  const NONE_LEFT = "ERR_VERSION_CONFLICT:nothing_left";

  it("a free mark needs a time that is still to be given: not after it was given at another branch", async () => {
    const s = await patientOf(0, 1);
    await paidAndGiven(s);
    const { mark } = await freeElsewhere(s.pid, s.lines[0]);
    expect(await why(mark())).toBe(NONE_LEFT);
    expect(await asked(s.lines[0])).toEqual(["price", PRICE]);
    // of two, one is left: it may be free, once
    const two = await patientOf(0, 2);
    await paidAndGiven(two);
    const other = await freeElsewhere(two.pid, two.lines[0]);
    await other.mark();
    expect(await asked(two.lines[0])).toEqual(["price", PRICE]);
    await close(two.v);
    await nextVisit(two.pid).then(async (v) => expect(await why(free(two.pid, v, two.lines[0]))).toBe(NONE_LEFT));
  });

  it("not marked on a second open visit either, until the first mark is taken back", async () => {
    const s = await patientOf(0, 1);
    const { v2, mark } = await freeElsewhere(s.pid, s.lines[0]);
    await mark();
    expect(await asked(s.lines[0])).toEqual(["free", 0]);
    expect(await why(free(s.pid, s.v, s.lines[0]))).toBe(NONE_LEFT);
    await w.as({ ...w.DOC, branch: w.A.b2 }, (db) => withdrawFreeCare(db, key(), v2, s.lines[0]));
    await free(s.pid, s.v, s.lines[0]);
    expect(await asked(s.lines[0])).toEqual(["free", 0]);
  });

  it("stopped by the clinic, the time is still to be given: it may be free elsewhere", async () => {
    const s = await patientOf(0, 1);
    await choose(s.v, s.lines[0]);
    await pay(await billed(s.pid, s.v, 1), PRICE);
    const e = await start(s.v, s.lines[0]);
    const { mark } = await freeElsewhere(s.pid, s.lines[0]);
    expect(await why(mark())).toBe(NONE_LEFT); // under way
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e, { outcome: "clinic_stop", reason: "Alat rusak" }));
    await w.as(w.FO, (db) => interruptedToBalance(db, key(), e));
    await mark();
    expect(await asked(s.lines[0])).toEqual(["free", 0]);
  });

  it("a bill and a free mark never stand together on an addition, whichever comes first and at whichever branch", async () => {
    for (const elsewhere of [false, true]) for (const billFirst of [true, false]) {
      const s = await patientOf(0, 1);
      const line = await agreed(s.v, s.planId, 1);
      const mark = elsewhere ? (await freeElsewhere(s.pid, line)).mark : () => free(s.pid, s.v, line);
      const at = [elsewhere, billFirst];
      if (billFirst) {
        await billed(s.pid, s.v, 1, line);
        expect([at, await why(mark())]).toEqual([at, "ERR_VERSION_CONFLICT:already_billed"]);
        expect(await said(line)).toEqual(["billed"]);
      } else {
        await mark();
        expect([at, await why(billed(s.pid, s.v, 1, line))]).toEqual([at, "ERR_VERSION_CONFLICT:free_care"]);
        expect(await said(line)).toEqual(["free"]);
      }
    }
  });

  it("chosen and billed on one visit and not given: not marked free on another, open or later, until the money went back", async () => {
    for (const later of [false, true]) {
      const s = await patientOf(0, 1);
      await choose(s.v, s.lines[0]);
      const invoice = await billed(s.pid, s.v, 1);
      await pay(invoice, PRICE);
      const mark = later ? await nextVisit(s.pid).then((v) => () => free(s.pid, v, s.lines[0])) : (await freeElsewhere(s.pid, s.lines[0])).mark;
      expect([later, await why(mark())]).toEqual([later, "ERR_VERSION_CONFLICT:already_billed"]);
      expect(await asked(s.lines[0])).toEqual(["price", PRICE]);
      const bill = (await w.h.admin.query(`select id from invoice_lines where invoice_id = $1`, [invoice])).rows[0].id as string;
      await w.as(w.OWN, (db) => requestRefund(db, key(), bill, { amount: PRICE, reason: "Tidak jadi" }));
      await mark();
      expect(await asked(s.lines[0])).toEqual(["free", 0]);
    }
    // a paid unit of another line of the same service does not stop it
    const t = await patientOf(0, 1, 1);
    await choose(t.v, t.lines[0]);
    await pay(await billed(t.pid, t.v, 1), PRICE);
    await (await freeElsewhere(t.pid, t.lines[1])).mark();
    expect(await said(t.lines[0], t.lines[1])).toEqual(["price", "free"]);
  });

  it("marked first and then given as paid at the other branch: the consent says the price, not free", async () => {
    const s = await patientOf(0, 1);
    const { mark } = await freeElsewhere(s.pid, s.lines[0]);
    await mark();
    await paidAndGiven(s);
    expect(await asked(s.lines[0])).toEqual(["price", PRICE]);
  });

  it("the line changed at the other branch after it was done as paid: the new line cannot be marked free", async () => {
    const s = await patientOf(0, 1);
    await choose(s.v, s.lines[0]);
    await pay(await billed(s.pid, s.v, 1), PRICE);
    await give(s.v, s.lines[0]);
    const doc = { ...w.DOC, branch: w.A.b2 }, v2 = await w.visit(s.pid, w.A.b2);
    const { examId } = await w.as(doc, (db) => openExam(db, key(), v2));
    await w.as(doc, (db) => signRecord(db, key(), examId, STEP));
    const nurse = await w.person(w.A, "nurse", w.A.b2);
    const { requestId } = await w.as(nurse, (db) => createRequest(db, key(), v2, { kind: "plan_change", planId: s.planId, catalogVersionId: w.laserV, stage: 2, qty: 1, targetItemId: s.lines[0], reason: "Diubah dokter" }));
    const d = await w.as(doc, (db) => decideRequest(db, key(), requestId, true, null));
    if (d.state !== "approved") throw new Error("not approved");
    expect(await why(free(s.pid, s.v, d.item_id))).toBe(NONE_LEFT);
    expect(await asked(d.item_id)).toEqual(["price", PRICE]);
  });
});
