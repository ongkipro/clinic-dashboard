// The second look at the money repairs (REVIEW-e-money-check.md of the working notes): which paid unit a changed treatment uses, and when a top-up can still be corrected.
// Every test failed on the bodies before that migration. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cancelPayment, correctMethod } from "../../src/modules/cashier/corrections/corrections";
import { issueKasirInvoice, type KasirLine, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { refundDetail } from "../../src/modules/cashier/refunds/refunds";
import { publish } from "../../src/modules/catalog/catalog";
import { createRequest, decideRequest } from "../../src/modules/clinical/requests/requests";
import { interruptedToBalance, reserveSession, topUpBalance } from "../../src/modules/packages/packages";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { flagComplaint } from "../../src/modules/clinical/complaints/complaints";
import { markFreeCare } from "../../src/modules/treatment/free-care";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { addPlatform } from "../../src/modules/promo/platforms";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { png } from "../support/png";
import { changeSetting } from "../../src/modules/settings/settings";
import { key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";

let w: PackageWorld;
let laserPack: string; let facialPack: string;
let peel: { version: string; item: string };
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const cash = (amount: number) => ({ method: "cash" as const, amount, cashTendered: amount });
async function bill(pid: string, ls: KasirLine[], tenders: object[], v?: string) {
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), v ? { patientId: pid, visitId: v } : { patientId: pid }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, ls));
  if (tenders.length) await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, tenders as never));
  const lines = await sql(`select id from invoice_lines where invoice_id = $1 order by created_at, id`, [invoiceId]);
  const payments = await sql(`select id, receipt_id from payments where invoice_id = $1 order by seq`, [invoiceId]);
  return { invoiceId, line: lines[0].id as string, payment: payments[0]?.id as string };
}
const correct = (by: P, payment: string, method: "cash" | "qris_manual" | "transfer", details?: Record<string, string>) =>
  w.as(by, (db) => correctMethod(db, key(), payment, { method, details, reason: "Salah tekan metode" }));
const accept = async (requestId: string) => {
  const r = await w.as(w.DOC, (db) => decideRequest(db, key(), requestId, true, null));
  if (r.state !== "approved") throw new Error("not approved");
  return r.item_id;
};
const change = async (v: string, target: string, version: string) => {
  const planId = (await sql(`select plan_id from plan_items where id = $1`, [target]))[0].plan_id as string;
  const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), v, { kind: "substitution", planId, catalogVersionId: version, stage: 2, qty: 1, reason: "Diganti dokter", targetItemId: target }));
  return accept(requestId);
};

beforeAll(async () => {
  w = await packageWorld();
  laserPack = await w.packageItem("EM-LAS", 1_200_000, [{ serviceItemId: w.laser, count: 1 }]);
  facialPack = await w.packageItem("EM-FAC", 600_000, [{ serviceItemId: w.facial, count: 1 }]);
  const service = async (code: string, name: string) => {
    const p = await w.as(w.OWN, (db) => publish(db, { kind: "service", code }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", prep_min: 0, treatment_min: 30, buffer_min: 0,
      indications: "Indikasi", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "performs" }],
    } as never, "Layanan baru"));
    if (p.approvalId) await w.as(w.FH, (db) => db.query("select approval_decide($1, true, null)", [p.approvalId]));
    return { version: p.versionId, item: p.itemId };
  };
  peel = await service("EM-PEEL", "Peeling");
  await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-6", branchId: null, value: 150_000, reason: "Biaya konsultasi" }));
}, 300_000);
afterAll(() => w?.close());

const give = async (v: string, id: string) => {
  const planId = (await sql(`select plan_id from plan_items where id = $1`, [id]))[0].plan_id as string;
  const t = await w.as(w.DOC, (db) => consentText(db, v, planId));
  await w.as(w.DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
  const e = await w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: id, performerId: w.DOC.staffId, identityConfirmed: true }));
  await w.as(w.DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
};

let peelPack: string;
beforeAll(async () => { peelPack = await w.packageItem("EM-PEE", 500_000, [{ serviceItemId: peel.item, count: 1 }]); });
const visit = async (versions: string[], packs: string[] = []) => {
  const pid = await w.patient(w.A, w.A.b1); const own: Record<string, string> = {};
  for (const p of packs) own[p] = (await w.sell(w.FO, pid, p, p === laserPack ? 1_200_000 : p === peelPack ? 500_000 : 600_000)).pkg;
  const { v, items } = await w.visitWith(pid, w.A.b1, versions);
  await w.as(w.BC, (db) => confirmSelection(db, key(), v, { items: items.map((planItemId) => ({ planItemId })) }));
  return { pid, v, items, reserve: (p: string) => w.as(w.FO, (db) => reserveSession(db, key(), own[p], v)) };
};
const covered = async (v: string) => (await sql(`select package_execution_covered(tenant_id, id) c from treatment_executions where visit_id = $1 order by started_at`, [v])).map((x) => x.c);
const state = async (line: string) => (await sql(`select units_left::int, units_taken::int, gross_left::int from line_group_state($1, $2, null, null, 'infinity')`, [w.A.tenantId, line]))[0];

describe("a changed treatment that was given on a paid unit", () => {
  // the ids of one confirmation are in no order, so once is not enough
  it.each([0, 1, 0, 1])("a session of its new service reserved afterwards does not set that unit free: the other one takes its own session (changed: %s)", async (no) => {
    const { pid, v, items, reserve } = await visit([w.facialV, w.facialV], [facialPack, laserPack]);
    const changed = await change(v, items[no], w.laserV);
    await reserve(facialPack);
    const b = await bill(pid, [{ itemId: w.facial, quantity: 1 }], [cash(600_000)], v);
    await give(v, changed);
    await reserve(laserPack);
    await give(v, items[1 - no]);
    expect(await covered(v)).toEqual([false, true]);
    expect(await state(b.line)).toMatchObject({ units_taken: 1, units_left: 0 });
  });
  it.each([0, 1, 0, 1])("two changed, one session: starting on the session binds it, and the third one is the last on the bill (first: %s)", async (first) => {
    const { pid, v, items, reserve } = await visit([w.laserV, w.laserV, w.laserV], [peelPack, facialPack]);
    await reserve(peelPack);
    const c = [await change(v, items[0], peel.version), await change(v, items[1], peel.version)];
    const b = await bill(pid, [{ itemId: w.laser, quantity: 2 }], [cash(2_400_000)], v);
    await reserve(facialPack);
    for (const id of [c[first], c[1 - first], items[2]]) await give(v, id);
    expect((await covered(v)).filter(Boolean)).toHaveLength(1);
    expect(await state(b.line)).toMatchObject({ units_taken: 2, units_left: 0 });
  });
});

describe("a treatment changed after it was paid delivers the line it was paid with", () => {
  const paid = async () => {
    const { pid, v, items } = await visit([w.facialV]);
    const b = await bill(pid, [{ itemId: w.facial, quantity: 1 }], [cash(600_000)], v);
    return { pid, v, b, changed: await change(v, items[0], w.laserV) };
  };
  const start = async (v: string, id: string) => {
    const planId = (await sql(`select plan_id from plan_items where id = $1`, [id]))[0].plan_id as string;
    const t = await w.as(w.DOC, (db) => consentText(db, v, planId));
    await w.as(w.DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
    return (await w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: id, performerId: w.DOC.staffId, identityConfirmed: true }))).executionId;
  };
  it("given: the money is revenue, and asking it back is a refund of something delivered, which waits for approval", async () => {
    const { v, b, changed } = await paid();
    await give(v, changed);
    expect(await state(b.line)).toEqual({ units_left: 0, units_taken: 1, gross_left: 0 });
    expect(await sql(`select -amount::int amount, line_id from subledger_performance($1) where source_id = (select id from treatment_executions where visit_id = $2)`, [w.A.tenantId, v])).toEqual([{ amount: 600_000, line_id: b.line }]);
    const r = await w.as(w.FO, (db) => requestRefund(db, key(), b.line, { amount: 600_000, destination: "balance", reason: "Pasien batal", cause: "patient" } as never));
    expect((await sql(`select delivered, state from refunds where id = $1`, [r.refund_id]))[0]).toEqual({ delivered: true, state: "requested" });
  });
  it("being given: the payment behind it is not cancelled", async () => {
    const { v, b, changed } = await paid();
    await start(v, changed);
    const receipt = (await sql(`select receipt_id from payments where id = $1`, [b.payment]))[0].receipt_id as string;
    expect(await why(w.as(w.FO, (db) => cancelPayment(db, key(), receipt, "Pasien memilih kartu")))).toBe("ERR_VERSION_CONFLICT:treatment_started");
  });
  it("stopped by the clinic: its money can go to the balance", async () => {
    const { pid, v, b, changed } = await paid();
    const e = await start(v, changed);
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e, { outcome: "clinic_stop", reason: "Alat rusak" } as never));
    expect((await w.as(w.FO, (db) => interruptedToBalance(db, key(), e))).amount).toBe(600_000);
    expect([await w.balance(pid), (await state(b.line)).gross_left]).toEqual([600_000, 0]);
  });
  it("stopped by the clinic, paid with a paylater: the balance knows that this money goes back to the paylater, not out as cash", async () => {
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-14", branchId: null, value: { metode: ["tunai", "qris", "edc", "transfer", "saldo", "paylater"], provider: "mock", link_jam: 24 }, reason: "Uji paylater" }));
    const { pid, v, items } = await visit([w.facialV]);
    await bill(pid, [{ itemId: w.facial, quantity: 1 }], [{ method: "paylater", amount: 600_000, details: { provider: "Kredivo", reference: "KRD-EMC-1" } }], v);
    const e = await start(v, await change(v, items[0], w.laserV));
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e, { outcome: "clinic_stop", reason: "Alat rusak" } as never));
    await w.as(w.FO, (db) => interruptedToBalance(db, key(), e));
    expect((await sql(`select balance_paylater_left($1, $2)::int n`, [w.A.tenantId, pid]))[0].n).toBe(600_000);
  });
  it("a paylater that paid something she kept, and a voucher whose treatment was stopped: the balance goes back through the platform", async () => {
    await w.as(w.OWN, (db) => addPlatform(db, key(), "Traveloka"));
    const { pid, v, items } = await visit([w.facialV]);
    await bill(pid, [{ itemId: w.laser, quantity: 1 }], [{ method: "paylater", amount: 1_200_000, details: { provider: "Kredivo", reference: "KRD-EMC-2" } }]);
    await bill(pid, [{ itemId: w.facial, quantity: 1 }], [{ method: "voucher", amount: 600_000, details: { provider: "Traveloka", reference: "TVL-EMC-2" } }], v);
    const e = await start(v, items[0]);
    await w.as(w.DOC, (db) => finishTreatment(db, key(), e, { outcome: "clinic_stop", reason: "Alat rusak" } as never));
    await w.as(w.FO, (db) => interruptedToBalance(db, key(), e));
    const [x] = await sql(`select balance_paylater_left($1, $2)::int n, provider_method($1, null, $2) way`, [w.A.tenantId, pid]);
    expect(x).toEqual({ n: 600_000, way: "voucher" });
  });
  it("an addition with a line of its own, changed and given: that line is delivered, not one of the same new service beside it", async () => {
    const { pid, v, items } = await visit([w.laserV]);
    const chosen = await bill(pid, [{ itemId: w.laser, quantity: 1 }], [cash(1_200_000)], v);
    const planId = (await sql(`select plan_id from plan_items where id = $1`, [items[0]]))[0].plan_id as string;
    const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), v, { kind: "addition", planId, catalogVersionId: peel.version, stage: 1, qty: 1, reason: "Pasien ingin sekalian" }));
    const added = await accept(requestId);
    const own = await bill(pid, [{ itemId: peel.item, quantity: 1, planItemId: added } as never], [cash(500_000)], v);
    await give(v, await change(v, added, w.laserV));
    expect([(await state(own.line)).units_left, (await state(chosen.line)).units_left]).toEqual([0, 1]);
    await give(v, items[0]);
    expect((await state(chosen.line)).units_left).toBe(0);
    // who did it earns from the line that was delivered, each treatment from its own
    const earns = await sql(`select commission_execution_line(e.tenant_id, e.id) as line from treatment_executions e where e.visit_id = $1 order by e.started_at`, [v]);
    expect(earns.map((x) => x.line)).toEqual([own.line, chosen.line]);
  });
});

describe("how a top-up was paid, beside a refund that takes nothing of it", () => {
  const topUp = async (pid: string, amount: number) => {
    await w.as(w.FO, (db) => topUpBalance(db, key(), pid, null, cash(amount) as never));
    return (await sql(`select id from payments where patient_id = $1 and method = 'cash' order by received_at desc limit 1`, [pid]))[0].id as string;
  };
  const back = (line: string, cause: string) => w.as(w.FO, (db) => requestRefund(db, key(), line, { amount: 600_000, destination: "cash", reason: "Tidak jadi", cause, patientAgreed: true } as never));
  it("the patient's own choice, half paid from the balance: only the cash half leaves, the top-up is still corrected", async () => {
    const pid = await w.patient(w.A, w.A.b1); const t = await topUp(pid, 300_000);
    const b = await bill(pid, [{ itemId: w.facial, quantity: 1 }], [{ method: "balance", amount: 300_000 }, cash(300_000)]);
    const r = await back(b.line, "patient");
    expect((await w.as(w.MGR, (db) => refundDetail(db, r.refund_id))).money).toBe(300_000);
    expect(await why(correct(w.FO, t, "transfer", { bank: "BCA" }))).toBe("ok");
  });
  it("a top-up made after the item was paid is corrected, and the refund does not wait for it; the one before it is not", async () => {
    const pid = await w.patient(w.A, w.A.b1); const first = await topUp(pid, 600_000);
    const b = await bill(pid, [{ itemId: w.facial, quantity: 1 }], [{ method: "balance", amount: 600_000 }]);
    const later = await topUp(pid, 300_000);
    const between = await topUp(pid, 100_000);
    await correct(w.FO, later, "transfer", { bank: "BCA" });
    expect(await why(back(b.line, "clinic"))).toBe("ok");
    expect(await why(correct(w.FO, between, "transfer", { bank: "BCA" }))).toBe("ok");
    expect(await why(correct(w.FO, first, "transfer", { bank: "BCA" }))).toBe("ERR_VERSION_CONFLICT:refunded");
    expect(await why(correct(w.FO, await topUp(pid, 200_000), "transfer", { bank: "BCA" }))).toBe("ok");
  });
});

describe("a free treatment takes no unit of the bill (outside review 013 of 25 December)", () => {
  // changed from a peeling to a laser, then marked free: the bill holds the laser and the peeling of the two others
  it.each([[0, 1, 2], [0, 2, 1], [1, 0, 2]])("given in the order %s, %s, %s: each paid treatment delivers its own line", async (...order) => {
    const { pid, v, items } = await visit([peel.version, w.laserV, peel.version]);
    const free = await change(v, items[0], w.laserV);
    const { taskId } = await w.as(w.DOC, (db) => flagComplaint(db, key(), { patientId: pid, kind: "klinis", source: "staff_flag", triage: "kuning", summary: "Keluhan uji" }));
    await w.as(w.DOC, (db) => markFreeCare(db, key(), v, free, { complaintId: taskId }));
    const b = await bill(pid, [{ itemId: w.laser, quantity: 1 }, { itemId: peel.item, quantity: 1 }], [cash(1_700_000)], v);
    const ids = [free, items[1], items[2]];
    for (const n of order) await give(v, ids[n]);
    const units = await sql(`select plan_item_id, unit_service_id from treatment_executions where visit_id = $1`, [v]);
    expect(ids.map((id) => units.find((u) => u.plan_item_id === id)!.unit_service_id)).toEqual([null, w.laser, peel.item]);
    const lines = await sql(`select id from invoice_lines where invoice_id = $1`, [b.invoiceId]);
    for (const l of lines) expect(await state(l.id)).toMatchObject({ units_taken: 1, units_left: 0 });
  });
  it("billed first, then changed: it cannot be marked free while its unit is on the bill", async () => {
    const { pid, v, items } = await visit([peel.version, w.laserV, peel.version]);
    await bill(pid, [{ itemId: w.laser, quantity: 1 }, { itemId: peel.item, quantity: 2 }], [cash(2_200_000)], v);
    const changed = await change(v, items[0], w.laserV);
    const { taskId } = await w.as(w.DOC, (db) => flagComplaint(db, key(), { patientId: pid, kind: "klinis", source: "staff_flag", triage: "kuning", summary: "Keluhan uji" }));
    expect(await why(w.as(w.DOC, (db) => markFreeCare(db, key(), v, changed, { complaintId: taskId })))).toMatch(/^ERR_VERSION_CONFLICT/);
  });
});

describe("the sales target of a BC (outside review 006 of 25 December)", () => {
  it("one treatment stopped by the clinic takes its money off once, also when the bill holds two lines of that service", async () => {
    const { pid, v, items } = await visit([w.laserV, w.laserV]);
    const from = (await sql(`select clock_timestamp() t`))[0].t as Date;
    const b = await bill(pid, [{ itemId: w.laser, quantity: 1 }, { itemId: w.laser, quantity: 1 }], [cash(2_400_000)], v);
    expect((await sql(`select count(*)::int n from invoice_lines where invoice_id = $1`, [b.invoiceId]))[0].n).toBe(2);
    const value = async () => (await sql(`select target_closing_value($1, $2, $3, clock_timestamp())::int n`, [w.A.tenantId, w.BC.staffId, from]))[0].n;
    expect(await value()).toBe(2_400_000);
    const planId = (await sql(`select plan_id from plan_items where id = $1`, [items[0]]))[0].plan_id as string;
    const t = await w.as(w.DOC, (db) => consentText(db, v, planId));
    await w.as(w.DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
    const { executionId } = await w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: items[0], performerId: w.DOC.staffId, identityConfirmed: true }));
    await w.as(w.DOC, (db) => finishTreatment(db, key(), executionId, { outcome: "clinic_stop", reason: "Alat rusak" } as never));
    expect((await w.as(w.FO, (db) => interruptedToBalance(db, key(), executionId))).amount).toBe(1_200_000);
    expect(await value()).toBe(1_200_000);
  });
});
