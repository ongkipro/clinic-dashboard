// 0601: a plan goes on over several visits. What was done on an earlier visit leaves the room of the next one; what is left of it, chosen again or to be
// repeated for a complaint stays, and the visit where it was done keeps it.
import { afterAll, beforeAll, expect, it } from "vitest";
import { getTreatment, roomList, treatmentWaits } from "../../src/modules/treatment/treatment";
import { billAndPay } from "../support/bill";
import { key, roomWorld, why, type World } from "./room-world";

let w: World;
beforeAll(async () => { w = await roomWorld(); }, 300_000);
afterAll(async () => { await w?.close(); });
const ids = async (visit: string) => (await w.as(w.NUR, (db) => getTreatment(db, visit))).items.map((i) => i.plan_item_id);
const next = async (pid: string) => (await w.h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [w.A.tenantId, w.A.b1, pid, w.FO.staffId])).rows[0].id as string;

it("the next visit shows what is still to be done, not what was done", async () => {
  const one = await w.ready([w.facial, w.laser]);
  await w.finish(w.TH, await w.start(w.TH, one.visit, one.items[0]));
  expect((await ids(one.visit)).sort()).toEqual([...one.items].sort()); // the visit itself keeps its record
  await w.closeVisit(one.visit);
  const two = await next(one.pid);
  expect(await ids(two)).toEqual([one.items[1]]);
  const row = (await w.as(w.NUR, (db) => roomList(db))).visits.find((v) => v.visit_id === two)!;
  expect(row.items.map((i) => i.plan_item_id)).toEqual([one.items[1]]);
  expect(await why(w.start(w.TH, two, one.items[0]))).toMatch(/^ERR_START_BLOCKED/);
});

it("a visit whose plan is done to the end does not stand in the room", async () => {
  const one = await w.ready([w.facial]);
  await w.finish(w.TH, await w.start(w.TH, one.visit, one.items[0]));
  await w.closeVisit(one.visit);
  const two = await next(one.pid);
  expect((await w.as(w.NUR, (db) => roomList(db))).visits.some((v) => v.visit_id === two)).toBe(false);
  expect((await w.as(w.NUR, (db) => treatmentWaits(db))).get(two) ?? []).toEqual([]);
  // the doctor reports a complaint: the same treatment may be repeated free of charge, so it is there again
  await w.h.admin.query(`insert into complaint_tasks (tenant_id, branch_id, patient_id, kind, source, triage, summary, due_at, flagged_by, flagged_as) values ($1, $2, $3, 'klinis', 'staff_flag', 'kuning', 'Kemerahan', now() + interval '1 day', $4, 'doctor')`, [w.A.tenantId, w.A.b1, one.pid, w.DOC.staffId]);
  expect(await ids(two)).toEqual(one.items);
});

it("one of two sessions done: the item stays", async () => {
  const one = await w.ready([{ version: w.facial, qty: 2 }], { bill: false });
  await w.as(w.DOC, (db) => db.query(`select selection_confirm($1, $2, $3::jsonb)`, [key(), one.visit, JSON.stringify({ items: [{ plan_item_id: one.items[0], quantity: 1 }] })]));
  await billAndPay(w.h.admin, (fn) => w.as(w.FO, fn), one.visit, one.items);
  await w.finish(w.TH, await w.start(w.TH, one.visit, one.items[0]));
  await w.closeVisit(one.visit);
  const two = await next(one.pid);
  expect(await ids(two)).toEqual(one.items);
});

it("a new item of the same service is paid: only that one stands in the room, not the one done before", async () => {
  const one = await w.ready([w.facial]);
  await w.finish(w.TH, await w.start(w.TH, one.visit, one.items[0]));
  await w.closeVisit(one.visit);
  const two = await w.ready([{ version: w.facial, note: "Hindari bekas luka dagu" }], { pid: one.pid });
  expect(await ids(two.visit)).toEqual(two.items);
  expect(await why(w.start(w.TH, two.visit, two.items[0]))).toBe("ok");
});

// 0624: the bill is paid and one of two treatments was taken. What the patient left out never speaks for the visit while a taken one still waits.
it("a treatment that was not taken stands behind the taken ones in what the visit waits for", async () => {
  const one = await w.ready([w.laser, w.facial], { bill: false });
  await w.as(w.DOC, (db) => db.query(`select selection_confirm($1, $2, $3::jsonb)`, [key(), one.visit, JSON.stringify({ items: [{ plan_item_id: one.items[1], quantity: 1 }] })]));
  await billAndPay(w.h.admin, (fn) => w.as(w.FO, fn), one.visit, [one.items[1]]);
  const waits = async () => (await w.as(w.NUR, (db) => treatmentWaits(db))).get(one.visit);
  expect(await waits()).toEqual([]);
  await w.finish(w.TH, await w.start(w.TH, one.visit, one.items[1]));
  expect(await waits()).toEqual(["payment_unpaid"]); // only what was not taken is left: the list reads it as "tidak dipilih"
  const row = (await w.as(w.NUR, (db) => roomList(db))).visits.find((v) => v.visit_id === one.visit)!;
  expect([row.steps.selection, row.steps.payment]).toEqual(["done", "done"]);
});
