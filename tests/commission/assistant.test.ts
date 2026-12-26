// Question 66 (0347, RULEBOOK 64): the assistant's commission. Off without a rule; a fixed amount only, on top of the performer's; paid once the treatment is
// finished and fully paid; the refund rules of the performer; a session of a package; the correction of a wrongly named assistant with its refusals and a
// double press; the simulator; what a leaving assistant can still earn. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { createRule, decideRuleVersion, simulateRule } from "../../src/modules/commission/commission";
import { cautions } from "../../src/modules/commission/cautions";
import { FIXED_ONLY } from "../../src/modules/commission/kinds";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { finishTreatment, roomList, startTreatment } from "../../src/modules/treatment/treatment";
import { correctRecordAssistant, correctRecordPerformer, performerChoices } from "../../src/modules/treatment/performer";
import { savePoints } from "../../src/modules/treatment/points";
import { keepNote, visitRecord } from "../../src/modules/treatment/record";
import { stepUpForTests } from "../support/step-up";
import { code, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";

let w: PackageWorld;
let DOC2: P; let NUR3: P; let NUR2: P; let BDOC: P;
const STEP = stepUpForTests();
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const earned = async (e: string) => {
  const rows = await sql(`select c.staff_id, c.contribution_type t, (select coalesce(sum(e.amount), 0) from commission_entitlements e where e.contribution_id = c.id)
    + (select coalesce(sum(a.amount), 0) from commission_adjustments a join commission_entitlements e on e.id = a.entitlement_id where e.contribution_id = c.id) net from commission_contributions c where c.source_id = $1`, [e]);
  const who = { [w.DOC.staffId]: "P", [w.NUR.staffId]: "N", [NUR3.staffId]: "N3", [DOC2.staffId]: "P2" } as Record<string, string>;
  return Object.fromEntries(rows.map((r) => [`${r.t}:${who[r.staff_id]}`, Number(r.net)]));
};
async function bill() {
  const pid = await w.patient(w.A, w.A.b1, "Pasien Asisten");
  const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
  await w.as(w.FO, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: items[0] }], closingBcId: null, guidingBcId: null }));
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }]));
  await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "transfer", amount: 600_000, details: { bank: "BCA", reference: "TRF-66" } }]));
  return { v, item: items[0], invoiceId, line: (await sql(`select id from invoice_lines where invoice_id = $1`, [invoiceId]))[0].id as string };
}
const treat = async (s: { v: string; item: string }, assistant: P | null, between = async () => {}) => {
  const { executionId } = await w.as(w.DOC, (db) => startTreatment(db, key(), s.v, { planItemId: s.item, performerId: w.DOC.staffId, assistantId: assistant?.staffId ?? null, identityConfirmed: true }));
  await between();
  await w.as(w.DOC, (db) => finishTreatment(db, key(), executionId, { outcome: "completed" }));
  return executionId;
};
const fix = (e: string, by: P, to: P | null, reason = "Salah pilih nama", k = key()) => w.as(by, (db) => correctRecordAssistant(db, k, e, to?.staffId ?? null, reason, STEP));
const rule = async (contributionType: "performer" | "assistant", amount: number) => {
  const r = await w.as(w.FIN, (db) => createRule(db, key(), { kind: "fixed", fixedAmount: amount, contributionType, name: `Aturan ${contributionType}` }));
  await w.as(w.OWN, (db) => decideRuleVersion(db, key(), r.versionId, "activate"));
};
let before: { v: string; item: string; invoiceId: string; line: string };

beforeAll(async () => {
  w = await packageWorld();
  DOC2 = await w.person(w.A, "doctor", w.A.b1); NUR3 = await w.person(w.A, "nurse", w.A.b1); NUR2 = await w.person(w.A, "nurse", w.A.b2); BDOC = await w.person(w.B, "doctor", w.B.b1);
  await rule("performer", 50_000);
}, 300_000);
afterAll(() => w?.close());

describe("the assistant's commission (66)", () => {
  it("without a rule nothing is written, and a bill from before the rule stays without it", async () => {
    before = await bill();
    const e = await treat(before, w.NUR);
    expect(await earned(e)).toEqual({ "performer:P": 50_000 });
    // a percentage is refused by the server, and the form does not offer it
    expect(await why(w.as(w.FIN, (db) => createRule(db, key(), { kind: "percent", basisPoints: 500, contributionType: "assistant", name: "Persen asisten" })))).toBe("ERR_INVALID_INPUT:kind_not_paid");
    expect(FIXED_ONLY("assistant")).toBe(true);
    expect(cautions({ type: "assistant", kind: "fixed", role: "nurse" }, { clinical_staff: [w.NUR.staffId], medicine_items: [] })).toEqual([]);
    await rule("assistant", 15_000);
    await fix(e, w.DOC, NUR3);
    expect(await earned(e)).toEqual({ "performer:P": 50_000 });
  });
  it("a fixed amount on top of the performer's, once finished and fully paid; the simulator says the same", async () => {
    const s = await bill();
    // a part of the price still open when the treatment ends (the room starts paid work only, so the price is moved by hand)
    const price = async (n: number) => { for (const x of ["disable", "enable"]) { await sql(`alter table invoice_lines ${x} trigger user`); if (x === "disable") await sql(`update invoice_lines set unit_price = $2, line_total = $2, vat_base = $2 where id = $1`, [s.line, n]); } };
    const e = await treat(s, w.NUR, () => price(900_000));
    expect(Object.values(await earned(e)).every((x) => x === 0)).toBe(true);
    const may = await sql(`select may_earn from staff_open_instalments($1, $2) where invoice_id = $3`, [w.A.tenantId, w.NUR.staffId, s.invoiceId]);
    expect(may.map((r) => Number(r.may_earn))).toEqual([15_000]);
    await price(600_000);
    await sql(`select commission_accrue_execution($1, $2)`, [w.A.tenantId, e]);
    expect(await earned(e)).toEqual({ "performer:P": 50_000, "assistant:N": 15_000 });
    const sim = await w.as(w.FIN, (db) => simulateRule(db, { itemId: w.facial, price: 600_000, performerId: w.DOC.staffId, assistantId: w.NUR.staffId }));
    expect(sim.contributions.map((c) => [c.type, c.amount])).toEqual([["performer", 50_000], ["assistant", 15_000]]);
    expect(await earned(await treat(await bill(), null))).toEqual({ "performer:P": 50_000 });
  });
  it("money back for the treatment takes both amounts back", async () => {
    const s = await bill();
    const e = await treat(s, w.NUR);
    await w.as(w.OWN, (db) => requestRefund(db, key(), s.line, { amount: 595_000, reason: "Hampir semua dikembalikan" }));
    const now = await earned(e);
    expect(now["assistant:N"]).toBe(5_000); // never more than what the clinic kept
    expect(now["performer:P"]).toBe(5_000);
  });
  it("a session of a package pays the assistant too, and its correction moves it", async () => {
    const item = await w.packageItem("AS-P2", 1_200_000, [{ serviceItemId: w.facial, count: 2 }]);
    const pid = await w.patient(w.A, w.A.b1, "Pasien Paket Asisten");
    const s = await w.sell(w.FO, pid, item, 1_200_000);
    const { executionId: e } = await w.perform(pid, s.pkg);
    expect(await earned(e)).toEqual({ "performer:P": 50_000 });
    await fix(e, w.DOC, w.NUR, "Lupa dicatat");
    expect(await earned(e)).toEqual({ "performer:P": 50_000, "assistant:N": 15_000 });
  });
});

describe("repairs of the outside review (0390)", () => {
  it("the record names the assistant as the performer: until the performer's commission moves, another entry changes nothing", async () => {
    const s = await bill();
    const e = await treat(s, w.NUR);
    const paid = { "performer:P": 50_000, "assistant:N": 15_000 };
    expect(await earned(e)).toEqual(paid);
    await w.as(w.DOC, (db) => correctRecordPerformer(db, key(), e, w.NUR.staffId, "Perawat yang mengerjakan", STEP));
    await sql(`select commission_accrue_execution($1, $2)`, [w.A.tenantId, e]);
    expect(await earned(e)).toEqual(paid);
  });
  it("the simulator pays one person once", async () => {
    const sim = await w.as(w.FIN, (db) => simulateRule(db, { itemId: w.facial, price: 600_000, performerId: w.NUR.staffId, assistantId: w.NUR.staffId }));
    expect(sim.contributions.map((c) => [c.type, c.amount])).toEqual([["performer", 50_000]]);
  });
});

describe("a wrongly named assistant", () => {
  it("before the note is signed: the corrected assistant writes the note and the points and has the visit under Tugas saya, the wrong name no longer (second look at outside review 032)", async () => {
    const s = await bill();
    const e = await treat(s, w.NUR);
    const may = async (p: P) => (await w.as(p, (db) => visitRecord(db, s.v))).items[0].may;
    const mine = async (p: P) => (await w.as(p, (db) => roomList(db))).visits.find((x) => x.visit_id === s.v)?.mine;
    const spot = [{ template: "face_front" as const, x: 500, y: 500, label: "Dahi", dose_micro: 1_000_000, dose_unit: "unit" as const }];
    expect([await may(w.NUR), await may(NUR3), await mine(w.NUR), await mine(NUR3)]).toEqual(["write", null, true, false]);
    await fix(e, w.DOC, NUR3);
    expect([await may(w.NUR), await may(NUR3), await mine(w.NUR), await mine(NUR3)]).toEqual([null, "write", false, true]);
    expect((await w.as(NUR3, (db) => keepNote(db, key(), e, "Dibantu dari awal, kulit tenang"))).signed).toBe(false);
    expect((await w.as(NUR3, (db) => savePoints(db, key(), e, spot, 0))).version).toBe(1);
    expect(await why(w.as(w.NUR, (db) => keepNote(db, key(), e, "Bukan asistennya")))).toBe("ERR_FORBIDDEN:not_your_treatment");
    expect(await why(w.as(w.NUR, (db) => savePoints(db, key(), e, [], 1)))).toBe("ERR_FORBIDDEN:not_your_treatment");
  });
  it("is corrected by the performer with a signature; the commission follows with its own entry; a second press does nothing", async () => {
    const e = await treat(before = await bill(), w.NUR);
    expect(await why(fix(e, w.NUR, NUR3))).toBe("ERR_FORBIDDEN:performer_only");
    expect(await why(fix(e, DOC2, NUR3))).toBe("ERR_FORBIDDEN:performer_only");
    expect(await code(fix(e, w.FO, NUR3))).toBe("ERR_FORBIDDEN");
    expect(await code(fix(e, BDOC, BDOC))).toBe("ERR_NOT_FOUND"); // another clinic
    expect(await why(fix(e, w.DOC, w.NUR))).toBe("ERR_INVALID_INPUT:same_assistant");
    expect(await why(fix(e, w.DOC, w.DOC))).toBe("ERR_INVALID_INPUT:assistant");
    expect(await why(fix(e, w.DOC, NUR2))).toBe("ERR_INVALID_INPUT:assistant"); // works at another branch only
    expect(await code(fix(e, w.DOC, NUR3, "x"))).toBe("ERR_INVALID_INPUT");
    expect((await w.as(w.DOC, (db) => performerChoices(db, before.v))).assistants).toEqual({ [e]: w.NUR.staffId });
    const k = key();
    await fix(e, w.DOC, NUR3, "Salah pilih nama", k);
    await fix(e, w.DOC, NUR3, "Salah pilih nama", k);
    expect((await sql(`select count(*)::int n from treatment_assistant_corrections where execution_id = $1`, [e]))[0].n).toBe(1);
    expect(await earned(e)).toEqual({ "performer:P": 50_000, "assistant:N": 0, "assistant:N3": 15_000 });
    const r = (await w.as(w.DOC, (db) => visitRecord(db, before.v))).items[0];
    expect(r.assistant_change).toMatchObject({ reason: "Salah pilih nama" });
    expect(r.assistant).not.toBe(r.assistant_change!.from);
    // nobody assisted, then the first name again
    await fix(e, w.DOC, null, "Tidak ada yang membantu");
    expect(await earned(e)).toEqual({ "performer:P": 50_000, "assistant:N": 0, "assistant:N3": 0 });
    expect((await w.as(w.DOC, (db) => visitRecord(db, before.v))).items[0].assistant).toBeNull();
    await fix(e, w.DOC, w.NUR, "Ternyata dibantu");
    expect(await earned(e)).toEqual({ "performer:P": 50_000, "assistant:N": 15_000, "assistant:N3": 0 });
    // the first name in the record and the corrections cannot be rewritten
    expect((await sql(`select assisting_staff_id a from treatment_executions where id = $1`, [e]))[0].a).toBe(w.NUR.staffId);
    expect(await code(sql(`update treatment_assistant_corrections set reason = 'lain' where execution_id = $1`, [e]))).not.toBe("ok");
  });
});
