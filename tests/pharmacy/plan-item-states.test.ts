// CW-2: a second visit does not sell what the patient has already paid. plan_item_states (0455) says per plan item what was chosen, paid, given and is left;
// plan_options hands it to the choice forms and selection_confirm refuses more than the rest unless the line is an explicit repeat. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { issueKasirInvoice, kasirVisitLines, openKasirInvoice, receivePayment, requestVoid } from "../../src/modules/cashier/kasir/kasir";
import { requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, examSheet, openExam, planOptions } from "../../src/modules/clinical/exam/exam";
import type { ItemState } from "../../src/modules/clinical/exam/plan-state";
import { signRecord } from "../../src/modules/clinical/records/records";
import { mergePatients } from "../../src/modules/patients/merge/merge";
import { reserveSession } from "../../src/modules/packages/packages";
import { confirmSelection, type SelectionItem } from "../../src/modules/pharmacy/pharmacy";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";
import { png } from "../support/png";
import { stepUpForTests } from "../support/step-up";

let w: PackageWorld;
let pack: string;
beforeAll(async () => {
  w = await packageWorld();
  pack = await w.packageItem("PIS", 1_200_000, [{ serviceItemId: w.facial, count: 2 }]);
}, 300_000);
afterAll(() => w?.close());

const FACIAL = 600_000;
const LASER = 1_200_000;
type Line = { version: string; qty?: number; stage?: number };
const db = (sql: string, args: unknown[]) => w.h.admin.query(sql, args);
// The first visit: signed examination, plan and consent.
async function first(pid: string, lines: Line[], branch = w.A.b1) {
  const doc: P = { ...w.DOC, branch };
  const v = await w.visit(pid, branch);
  const { examId } = await w.as(doc, (c) => openExam(c, key(), v));
  const { planId } = await w.as(doc, (c) => createPlan(c, key(), examId, "Program Uji", "Kondisi uji"));
  const items: string[] = [];
  for (const l of lines) items.push((await w.as(doc, (c) => addPlanItem(c, key(), examId, planId, { stage: l.stage ?? 1, catalog_version_id: l.version, qty: l.qty ?? 1 }))).itemId);
  await w.as(doc, (c) => signRecord(c, key(), examId, stepUpForTests()));
  const t = await w.as(doc, (c) => consentText(c, v, planId));
  await w.as(doc, (c) => captureConsent(c, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
  return { v, items };
}
// A later visit: the same patient comes back; the doctor signs a new examination and leaves the plan as it is.
async function again(pid: string, branch = w.A.b1, keepOpen = false) {
  const doc: P = { ...w.DOC, branch };
  const v = keepOpen
    ? (await db(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [w.A.tenantId, branch, pid, w.FO.staffId])).rows[0].id as string
    : await w.visit(pid, branch);
  const { examId } = await w.as(doc, (c) => openExam(c, key(), v));
  await w.as(doc, (c) => signRecord(c, key(), examId, stepUpForTests()));
  return v;
}
const choose = (v: string, items: SelectionItem[], by = w.BC, k = key()) => w.as(by, (c) => confirmSelection(c, k, v, { items }));
async function bill(pid: string, v: string, lines: { itemId: string; quantity: number }[], pay: number, fo = w.FO) {
  const { invoiceId } = await w.as(fo, (c) => openKasirInvoice(c, key(), { visitId: v, patientId: pid }));
  await w.as(fo, (c) => issueKasirInvoice(c, key(), invoiceId, lines));
  if (pay) await w.as(fo, (c) => receivePayment(c, key(), invoiceId, [{ method: "cash", amount: pay, cashTendered: pay }]));
  return invoiceId;
}
const treat = async (v: string, item: string, branch = w.A.b1) => {
  const by: P = { ...w.DOC, branch };
  const { executionId } = await w.as(by, (c) => startTreatment(c, key(), v, { planItemId: item, performerId: by.staffId, identityConfirmed: true }));
  await w.as(by, (c) => finishTreatment(c, key(), executionId, { outcome: "completed" }));
};
const states = async (v: string, by = w.BC) => new Map((await w.as(by, (c) => planOptions(c, v))).plans.flatMap((p) => p.items).map((i) => [i.id, i.state]));
const units = (s: ItemState | undefined) => (s ? [s.done, s.paid, s.chosen, s.rest] : null);
const newPatient = () => w.patient(w.A, w.A.b1, "Pasien Rencana");
const TAKEN = "ERR_VERSION_CONFLICT:item_bought";

describe("the second visit", () => {
  it("a paid treatment is not sold again: it can be given today, only the rest is chosen, and Kasir gets no second bill for it", async () => {
    const pid = await newPatient();
    const a = await first(pid, [{ version: w.facialV }, { version: w.laserV, stage: 2 }]);
    expect((await states(a.v)).get(a.items[0])).toBeUndefined(); // nothing yet: the plan is offered as written
    await choose(a.v, [{ planItemId: a.items[0] }]);
    await bill(pid, a.v, [{ itemId: w.facial, quantity: 1 }], FACIAL);
    const v = await again(pid);
    const s = await states(v);
    expect(units(s.get(a.items[0]))).toEqual([0, 1, 0, 0]);
    expect(s.get(a.items[0])!.ready).toBe(true);
    expect(units(s.get(a.items[1]))).toEqual([0, 0, 0, 1]);
    // the doctor's sheet says the same
    const sheet = await w.as(w.DOC, (c) => examSheet(c, v));
    expect(units(sheet.plans[0].items.find((i) => i.id === a.items[0])!.state)).toEqual([0, 1, 0, 0]);
    expect(sheet).not.toHaveProperty("plan_states");
    expect(await why(choose(v, a.items.map((planItemId) => ({ planItemId }))))).toBe(TAKEN);
    expect((await db(`select count(*)::int n from selections where visit_id = $1`, [v])).rows[0].n).toBe(0); // refused whole
    await choose(v, [{ planItemId: a.items[1] }]);
    expect((await w.as(w.FO, (c) => kasirVisitLines(c, v))).lines.map((l) => l.name)).toEqual(["Laser Paket"]);
    await treat(v, a.items[0]); // the payment of the first visit
    const third = await again(pid);
    expect(units((await states(third)).get(a.items[0]))).toEqual([1, 0, 0, 0]);
  });

  it("Beli Lagi sells a finished item once more, and only when the line says so", async () => {
    const pid = await newPatient();
    const a = await first(pid, [{ version: w.facialV }]);
    await choose(a.v, [{ planItemId: a.items[0] }]);
    await bill(pid, a.v, [{ itemId: w.facial, quantity: 1 }], FACIAL);
    await treat(a.v, a.items[0]);
    const v = await again(pid);
    expect(await why(choose(v, [{ planItemId: a.items[0], quantity: "1" }]))).toBe(TAKEN);
    const k = key();
    const one = await choose(v, [{ planItemId: a.items[0], quantity: "1", again: true }], w.BC, k);
    expect((await choose(v, [{ planItemId: a.items[0], quantity: "1", again: true }], w.BC, k)).selectionId).toBe(one.selectionId); // double press: one choice
    expect(await why(choose(v, [{ planItemId: a.items[0], quantity: "1", again: true }]))).toBe("ERR_VERSION_CONFLICT:the selection of this visit is confirmed");
    expect((await w.as(w.FO, (c) => kasirVisitLines(c, v))).lines).toHaveLength(1);
    await bill(pid, v, [{ itemId: w.facial, quantity: 1 }], FACIAL);
    await treat(v, a.items[0]);
  });

  it("three sessions taken one by one: 3, 2, 1, 0", async () => {
    const pid = await newPatient();
    const a = await first(pid, [{ version: w.facialV, qty: 3 }]);
    let v = a.v;
    for (const left of [2, 1, 0]) {
      await choose(v, [{ planItemId: a.items[0], quantity: "1" }]);
      await bill(pid, v, [{ itemId: w.facial, quantity: 1 }], FACIAL);
      await treat(v, a.items[0]);
      v = await again(pid);
      expect(units((await states(v)).get(a.items[0]))).toEqual([3 - left, 0, 0, left]);
      if (left > 0) expect(await why(choose(v, [{ planItemId: a.items[0], quantity: String(left + 1) }]))).toBe(TAKEN);
    }
    expect(await why(choose(v, [{ planItemId: a.items[0], quantity: "1" }]))).toBe(TAKEN);
  });

  it("without a typed quantity the rest is taken, not the whole plan again", async () => {
    const pid = await newPatient();
    const a = await first(pid, [{ version: w.facialV, qty: 3 }]);
    await choose(a.v, [{ planItemId: a.items[0], quantity: "1" }]);
    await bill(pid, a.v, [{ itemId: w.facial, quantity: 1 }], FACIAL);
    const v = await again(pid);
    await choose(v, [{ planItemId: a.items[0] }]);
    expect(Number((await db(`select quantity from selection_items where visit_id = $1`, [v])).rows[0].quantity)).toBe(2);
  });
});

describe("money that came back frees the item again", () => {
  it("a void bill and a visit that ended without a bill", async () => {
    const pid = await newPatient();
    const a = await first(pid, [{ version: w.facialV }]);
    await choose(a.v, [{ planItemId: a.items[0] }]);
    const inv = await bill(pid, a.v, [{ itemId: w.facial, quantity: 1 }], 0);
    const open = await again(pid, w.A.b2, true);
    expect(units((await states(open, w.FO2)).get(a.items[0]))).toEqual([0, 0, 1, 0]); // billed, not paid
    const { approvalId } = await w.as(w.FO, (c) => requestVoid(c, key(), inv, "Salah input item"));
    await w.as(w.MGR, (c) => decideApproval(c, approvalId, true));
    const v = await again(pid); // closes the first visit
    expect(units((await states(v)).get(a.items[0]))).toEqual([0, 0, 0, 1]);
    await choose(v, [{ planItemId: a.items[0] }]);
  });

  it("a refund of a treatment that was not given; one that was given stays given", async () => {
    const pid = await newPatient();
    const a = await first(pid, [{ version: w.facialV }, { version: w.laserV }]);
    await choose(a.v, a.items.map((planItemId) => ({ planItemId })));
    const inv = await bill(pid, a.v, [{ itemId: w.facial, quantity: 1 }, { itemId: w.laser, quantity: 1 }], FACIAL + LASER);
    await treat(a.v, a.items[1]);
    const line = (await db(`select id from invoice_lines where invoice_id = $1 and item_id = $2`, [inv, w.facial])).rows[0].id as string;
    await w.as(w.FO, (c) => requestRefund(c, key(), line, { amount: FACIAL, destination: "balance", reason: "Pasien tidak jadi" } as never));
    const v = await again(pid);
    const s = await states(v);
    expect(units(s.get(a.items[0]))).toEqual([0, 0, 0, 1]);
    expect(units(s.get(a.items[1]))).toEqual([1, 0, 0, 0]);
    await choose(v, [{ planItemId: a.items[0] }]);
  });
});

describe("the same patient elsewhere", () => {
  it("paid under a double record: the surviving patient does not pay again", async () => {
    const surv = await w.patient(w.A, w.A.b1, "Pasien Utama");
    const dup = await w.patient(w.A, w.A.b1, "Pasien Ganda");
    const a = await first(dup, [{ version: w.facialV }]);
    await choose(a.v, [{ planItemId: a.items[0] }]);
    await bill(dup, a.v, [{ itemId: w.facial, quantity: 1 }], FACIAL);
    const RO = await w.person(w.A, "records_officer");
    await db(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [a.v]);
    await w.as(RO, (c) => mergePatients(c, key(), surv, dup, "Rekam ganda pasien yang sama"));
    const v = await again(surv);
    expect(units((await states(v)).get(a.items[0]))).toEqual([0, 1, 0, 0]);
    expect(await why(choose(v, [{ planItemId: a.items[0] }]))).toBe(TAKEN);
  });

  it("paid at one branch, seen at the other", async () => {
    const pid = await newPatient();
    const a = await first(pid, [{ version: w.facialV }]);
    await choose(a.v, [{ planItemId: a.items[0] }]);
    await bill(pid, a.v, [{ itemId: w.facial, quantity: 1 }], FACIAL);
    const v = await again(pid, w.A.b2);
    const s = (await states(v, w.FO2)).get(a.items[0])!;
    expect([units(s), s.ready]).toEqual([[0, 1, 0, 0], true]);
    expect(await why(choose(v, [{ planItemId: a.items[0] }], w.FO2))).toBe(TAKEN);
    await treat(v, a.items[0], w.A.b2);
  });

  it("two visits open at once: whoever confirms second sees the first, also when both press together", async () => {
    const pid = await newPatient();
    const a = await first(pid, [{ version: w.facialV }]);
    const v = await again(pid, w.A.b2, true);
    const both = await Promise.all([why(choose(a.v, [{ planItemId: a.items[0] }])), why(choose(v, [{ planItemId: a.items[0] }], w.FO2))]);
    expect(both.sort()).toEqual([TAKEN, "ok"]);
  });

  it("another clinic reads nothing", async () => {
    const pid = await newPatient();
    const a = await first(pid, [{ version: w.facialV }]);
    expect(await why(w.as(w.BMGR, (c) => planOptions(c, a.v)))).toMatch(/^ERR_NOT_FOUND/);
    expect((await db(`select plan_item_states($1, $2) r`, [w.B.tenantId, a.v])).rows[0].r).toEqual({});
  });
});

describe("packages", () => {
  it("a treatment paid by a session counts as given; free sessions are said, and a package bought from the plan is bought", async () => {
    const pid = await newPatient();
    const packV = (await db(`select id from catalog_versions where item_id = $1 and state = 'active'`, [pack])).rows[0].id as string;
    const a = await first(pid, [{ version: packV }, { version: w.facialV }, { version: w.facialV, stage: 2 }]);
    const { pkg } = await w.sell(w.FO, pid, pack, 1_200_000);
    await w.as(w.FO, (c) => reserveSession(c, key(), pkg, a.v));
    await choose(a.v, [{ planItemId: a.items[1] }]);
    await treat(a.v, a.items[1]);
    const v = await again(pid);
    const s = await states(v);
    expect(units(s.get(a.items[0]))).toEqual([1, 0, 0, 0]);
    expect(units(s.get(a.items[1]))).toEqual([1, 0, 0, 0]);
    expect(units(s.get(a.items[2]))).toEqual([0, 0, 0, 1]);
    expect(s.get(a.items[2])!.sessions).toBe(1);
  });
});
