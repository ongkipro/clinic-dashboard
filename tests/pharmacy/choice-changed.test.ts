// CF-4 "Ubah Pilihan" (0615): between Diskusi Pilihan and the bill the patient changes her mind. A chosen treatment is taken back and taken again, more items of the
// plan come onto the same choice, a stale cashier page bills nothing that was taken back, and once the bill is out the choice stands. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueKasirInvoice, kasirVisitLines, openKasirInvoice } from "../../src/modules/cashier/kasir/kasir";
import { refusalParts, refuseTreatment } from "../../src/modules/clinical/consent/refusal";
import { refusalText } from "../../src/modules/clinical/consent/refusal-text";
import { planOptions, removePlanItem } from "../../src/modules/clinical/exam/exam";
import { chooseItemAgain, madeChoice, withdrawItem } from "../../src/modules/pharmacy/choices";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { png } from "../clinical/media-world";
import { key, type P, roomWorld, why, type World } from "../treatment/room-world";

let w: World;
beforeAll(async () => { w = await roomWorld(); }, 180_000);
afterAll(async () => { await w?.close(); });
const choose = (p: P, visit: string, ids: string[], more?: true) => w.as(p, (db) => confirmSelection(db, key(), visit, { items: ids.map((planItemId) => ({ planItemId })), more }));
const made = (p: P, visit: string) => w.as(p, (db) => madeChoice(db, visit));
const states = async (visit: string) => (await made(w.BC, visit)).items.map((i) => i.state).sort(); // the list is by id, and two of one press have no fixed order
const chosenOf = async (visit: string, planItem: string) => (await made(w.BC, visit)).items.find((i) => i.plan_item_id === planItem)!;
const itemOf = async (version: string) => (await w.h.admin.query(`select item_id from catalog_versions where id = $1`, [version])).rows[0].item_id as string;
const bill = async (visit: string, versions: string[]) => {
  const lines = await Array.fromAsync(versions, async (v) => ({ itemId: await itemOf(v), quantity: 1 }));
  return w.as(w.FO, async (db) => { const { invoiceId } = await openKasirInvoice(db, key(), { patientId: (await db.query(`select patient_id from visits where id = $1`, [visit])).rows[0].patient_id, visitId: visit }); return issueKasirInvoice(db, key(), invoiceId, lines); });
};
const step = async (visit: string, col: string) => (await w.h.admin.query(`select ${col} as s from visits where id = $1`, [visit])).rows[0].s as string;

describe("the choice is changed before the bill", () => {
  it("taken back: off the cashier's list, still of the plan, not billed from a stale page; taken again: billed once", async () => {
    const a = await w.ready([w.facial, w.laser], { bill: false });
    await choose(w.BC, a.visit, a.items);
    const [facial, laser] = [await chosenOf(a.visit, a.items[0]), await chosenOf(a.visit, a.items[1])];
    expect([facial.plan_item_id, laser.plan_item_id, facial.state, (await made(w.BC, a.visit)).fixed]).toEqual([a.items[0], a.items[1], "chosen", null]);
    const k = key();
    const first = await w.as(w.BC, (db) => withdrawItem(db, k, a.visit, laser.id));
    expect(await w.as(w.BC, (db) => withdrawItem(db, k, a.visit, laser.id))).toEqual({ ...first, replayed: true }); // the double press
    expect(await why(w.as(w.FO, (db) => withdrawItem(db, key(), a.visit, laser.id)))).toBe("ERR_VERSION_CONFLICT:choice_withdrawn");
    expect(await states(a.visit)).toEqual(["chosen", "withdrawn"]);
    expect((await w.as(w.FO, (db) => kasirVisitLines(db, a.visit))).lines.map((l) => l.dropped).sort()).toEqual([false, true]);
    expect((await w.as(w.BC, (db) => planOptions(db, a.visit))).plans.flatMap((p) => p.items).map((i) => i.id).sort()).toEqual([...a.items].sort());
    expect(await why(bill(a.visit, [w.facial, w.laser]))).toBe("ERR_VERSION_CONFLICT:choice_withdrawn");
    expect(await why(w.start(w.NUR, a.visit, a.items[1]))).not.toBe("ok");
    await w.as(w.FO, (db) => chooseItemAgain(db, key(), a.visit, laser.id));
    expect(await why(w.as(w.FO, (db) => chooseItemAgain(db, key(), a.visit, laser.id)))).toBe("ERR_VERSION_CONFLICT:choice_not_withdrawn");
    await bill(a.visit, [w.facial, w.laser]);
    expect((await made(w.BC, a.visit)).fixed).toBe("choice_billed");
    for (const act of [withdrawItem, chooseItemAgain]) expect(await why(w.as(w.BC, (db) => act(db, key(), a.visit, facial.id)))).toBe("ERR_VERSION_CONFLICT:choice_billed");
    expect((await w.h.admin.query(`select ended_as from selection_withdrawals where selection_item_id = $1`, [laser.id])).rows).toEqual([{ ended_as: "fo_cashier" }]);
  });

  it("every treatment taken back: nothing to bill and nothing to prepare; the next visit sells it as new", async () => {
    const a = await w.ready([w.facial], { bill: false });
    await choose(w.BC, a.visit, a.items);
    await w.as(w.BC, async (db) => withdrawItem(db, key(), a.visit, (await madeChoice(db, a.visit)).items[0].id));
    expect(await step(a.visit, "preparation")).toBe("not_needed");
    await w.closeVisit(a.visit);
    const b = await w.ready([], { pid: a.pid, bill: false, sign: false });
    await choose(w.BC, b.visit, a.items);
    expect((await made(w.BC, b.visit)).items.map((i) => [i.plan_item_id, i.state])).toEqual([[a.items[0], "chosen"]]);
  });

  it("more of the plan comes onto the same choice, once, and not after the bill", async () => {
    const a = await w.ready([w.facial, w.laser, w.toxin], { bill: false });
    expect(await why(choose(w.BC, a.visit, [a.items[0]], true))).toBe("ERR_VERSION_CONFLICT:nothing_chosen");
    await choose(w.BC, a.visit, [a.items[0]]);
    expect(await why(choose(w.BC, a.visit, [a.items[1]]))).toBe("ERR_VERSION_CONFLICT:the selection of this visit is confirmed");
    await choose(w.FO, a.visit, [a.items[1]], true);
    expect(await why(choose(w.BC, a.visit, [a.items[1]], true))).toMatch(/^ERR_INVALID_INPUT/);
    const rows = (await w.h.admin.query(`select count(distinct s.id)::int as choices, count(i.id)::int as items, min(s.closing_bc_staff_id::text) as bc from selections s join selection_items i on i.selection_id = s.id where s.visit_id = $1`, [a.visit])).rows[0];
    expect(rows).toEqual({ choices: 1, items: 2, bc: w.BC.staffId });
    await bill(a.visit, [w.facial, w.laser]);
    expect(await why(choose(w.BC, a.visit, [a.items[2]], true))).toBe("ERR_VERSION_CONFLICT:choice_billed");
  });

  it("other role, a doctor of a visit a BC accompanies, other branch, other clinic; a withdrawal is never deleted or rewritten", async () => {
    const a = await w.ready([w.facial], { bill: false });
    await choose(w.DOC, a.visit, a.items); // no BC accompanies: the examining doctor sent it and may change it
    const id = (await made(w.DOC, a.visit)).items[0].id;
    for (const p of [w.NUR, w.TH, w.PH, w.MGR]) {
      expect(await why(made(p, a.visit)), p.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(w.as(p, (db) => withdrawItem(db, key(), a.visit, id))), p.role).toMatch(/^ERR_FORBIDDEN/);
    }
    for (const p of [w.DOC2, w.FO2, w.BDOC]) {
      expect(await why(made(p, a.visit)), p.role).toMatch(/^ERR_NOT_FOUND/);
      expect(await why(w.as(p, (db) => withdrawItem(db, key(), a.visit, id))), p.role).toMatch(/^ERR_(NOT_FOUND|FORBIDDEN)/);
    }
    await w.as(w.DOC, (db) => withdrawItem(db, key(), a.visit, id));
    await expect(w.h.admin.query(`delete from selection_withdrawals where selection_item_id = $1`, [id])).rejects.toThrow(/never deleted/);
    await expect(w.h.admin.query(`update selection_withdrawals set withdrawn_as = 'bc' where selection_item_id = $1`, [id])).rejects.toThrow(/ends once/);
    await expect(w.h.admin.query(`truncate selection_withdrawals`)).rejects.toThrow();
  });
});

describe("chosen again meets what a new choice meets (outside review 023 of 25 December)", () => {
  it("a treatment the patient refused in writing meanwhile is not billed again", async () => {
    const a = await w.ready([w.facial, w.laser], { bill: false });
    await choose(w.BC, a.visit, a.items);
    const laser = (await chosenOf(a.visit, a.items[1])).id;
    await w.as(w.BC, (db) => withdrawItem(db, key(), a.visit, laser));
    const reason = "Ingin mempertimbangkan dulu";
    const parts = await w.as(w.DOC, (db) => refusalParts(db, a.visit, a.planId));
    await w.as(w.DOC, (db) => refuseTreatment(db, key(), { visitId: a.visit, planId: a.planId, items: [a.items[1]], reason, signer: "patient", shown: refusalText(parts, [a.items[1]], reason), signature: png(640, 240, 40) }));
    expect(await why(w.as(w.BC, (db) => chooseItemAgain(db, key(), a.visit, laser)))).toBe("ERR_VERSION_CONFLICT:item_refused");
    expect(await states(a.visit)).toEqual(["chosen", "withdrawn"]);
  });
  it("a treatment the doctor took off the plan meanwhile is not billed again", async () => {
    const a = await w.ready([w.facial, w.laser], { bill: false, sign: false });
    await choose(w.BC, a.visit, a.items);
    const laser = (await chosenOf(a.visit, a.items[1])).id;
    await w.as(w.BC, (db) => withdrawItem(db, key(), a.visit, laser));
    await w.as(w.DOC, (db) => removePlanItem(db, key(), a.examId, a.items[1]));
    expect(await why(w.as(w.BC, (db) => chooseItemAgain(db, key(), a.visit, laser)))).toBe("ERR_VERSION_CONFLICT:item_not_in_plan");
  });
});

describe("the target of a BC: plans fully chosen", () => {
  it("a second purchase that was taken back leaves the plan with who sold it first (outside review 006 of 25 December)", async () => {
    const now = async () => (await w.h.admin.query(`select clock_timestamp() t`)).rows[0].t as Date;
    const plans = async (from: Date, to: Date) => (await w.h.admin.query(`select target_plans_selected($1, $2, $3, $4) n`, [w.A.tenantId, w.BC.staffId, from, to])).rows[0].n as number;
    const from = await now();
    const a = await w.ready([w.facial], { bill: false });
    await choose(w.BC, a.visit, a.items);
    const between = await now();
    expect(await plans(from, between)).toBe(1);
    await w.closeVisit(a.visit);
    const b = await w.ready([], { pid: a.pid, bill: false, sign: false });
    await w.as(w.BC, (db) => confirmSelection(db, key(), b.visit, { items: [{ planItemId: a.items[0], again: true }] }));
    expect([await plans(from, between), await plans(between, await now())]).toEqual([0, 1]); // the last purchase decides
    await w.as(w.BC, async (db) => withdrawItem(db, key(), b.visit, (await madeChoice(db, b.visit)).items[0].id));
    expect([await plans(from, between), await plans(between, await now())]).toEqual([1, 0]);
  });
});
