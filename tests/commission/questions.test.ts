// MF-4 (0511): Komisi Saya says of every finished treatment whether it is commission yet, or why not; a question goes to finance or the manager and gets one answer both see.
// It moves no money and holds nobody's payment. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { answerQuestion, askQuestion, createRule, decideRuleVersion, listQuestions, myCommission, myTreatments } from "../../src/modules/commission/commission";
import { releaseAddition } from "../../src/modules/cashier/additions/additions";
import { convertToReceivable } from "../../src/modules/cashier/receivables/receivables";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { createRequest, decideRequest } from "../../src/modules/clinical/requests/requests";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { correctRecordPerformer } from "../../src/modules/treatment/performer";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { png } from "../support/png";
import { stepUpForTests } from "../support/step-up";
import { dayAt, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";

let w: PackageWorld;
let DOC2: P;
const M = dayAt().slice(0, 7);
const TRF = { bank: "BCA", reference: "TRF-Q" };
beforeAll(async () => {
  w = await packageWorld();
  DOC2 = await w.person(w.A, "doctor", w.A.b1);
  const r = await w.as(w.FIN, (db) => createRule(db, key(), { kind: "fixed", fixedAmount: 50_000, contributionType: "performer", role: "doctor", catalogItemId: w.facial, name: "Dokter facial" }));
  await w.as(w.OWN, (db) => decideRuleVersion(db, key(), r.versionId, "activate"));
}, 240_000);
afterAll(() => w?.close());

const mine = (p: P) => w.as(p, (db) => myTreatments(db, M));
const treat = async (s: { v: string; item: string }, by = w.DOC) => {
  const { executionId } = await w.as(by, (db) => startTreatment(db, key(), s.v, { planItemId: s.item, performerId: by.staffId, identityConfirmed: true }));
  await w.as(by, (db) => finishTreatment(db, key(), executionId, { outcome: "completed" }));
  return executionId;
};
const chosen = async (version = w.facialV) => {
  const { v, items } = await w.visitWith(await w.patient(w.A, w.A.b1, "Pasien Rahasia Komisi"), w.A.b1, [version]);
  await w.as(w.FO, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: items[0] }], closingBcId: null, guidingBcId: null }));
  return { v, item: items[0] };
};
const bill = async (v: string, item: string, planItemId?: string) => {
  const pid = (await w.h.admin.query(`select patient_id p from visits where id = $1`, [v])).rows[0].p as string;
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: 1, ...(planItemId ? { planItemId } : {}) }]));
  return invoiceId;
};
// The nurse proposes one more facial in the room, the doctor and the patient agree, the desk lets it start before it is paid.
const addition = async () => {
  const s = await chosen();
  await pay(await bill(s.v, w.facial), 600_000);
  await treat(s);
  const planId = (await w.h.admin.query(`select plan_id p from plan_items where id = $1`, [s.item])).rows[0].p as string;
  const { requestId } = await w.as(w.NUR, (db) => createRequest(db, key(), s.v, { kind: "addition", planId, catalogVersionId: w.facialV, stage: 1, qty: 1, reason: "Area tambahan" }));
  const item = ((await w.as(w.DOC, (db) => decideRequest(db, key(), requestId, true, null))) as { item_id: string }).item_id;
  const t = await w.as(w.DOC, (db) => consentText(db, s.v, planId));
  await w.as(w.DOC, (db) => captureConsent(db, key(), { visitId: s.v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
  await w.as(w.FO, (db) => releaseAddition(db, key(), item, w.FO.staffId));
  return treat({ v: s.v, item });
};
const pay = (invoice: string, amount: number) => w.as(w.FO, (db) => receivePayment(db, key(), invoice, [{ method: "transfer", amount, details: TRF }]));
const stand = async (id: string, p = w.DOC) => (await mine(p)).treatments.find((t) => t.id === id);
let paid: string; let unpaid: string;

describe("every finished treatment stands in one of two lists", () => {
  it("part of the bill paid: waits; all of it paid: counted with its amount", async () => {
    unpaid = await addition(); // released to be paid later: the only way a treatment runs before its money
    expect(await stand(unpaid)).toMatchObject({ counted: false, why: "unbilled" });
    const { v, item } = (await w.h.admin.query(`select visit_id v, plan_item_id item from treatment_executions where id = $1`, [unpaid])).rows[0];
    const inv = await bill(v, w.facial, item);
    await w.as(w.FO, (db) => convertToReceivable(db, key(), v));
    expect(await stand(unpaid)).toMatchObject({ counted: false, why: "unpaid", part: "performer", invoice: expect.any(String), id: unpaid });
    expect(inv).toBeTruthy();
    const s2 = await chosen();
    await pay(await bill(s2.v, w.facial), 600_000);
    paid = await treat(s2);
    expect(await stand(paid)).toMatchObject({ counted: true, amount: 50_000, month: M });
  });
  it("a treatment without a rule and a package session say so", async () => {
    const s = await chosen(w.laserV);
    await pay(await bill(s.v, w.laser), 1_200_000);
    expect(await stand(await treat(s))).toMatchObject({ counted: false, why: "no_rule" });
    const item = await w.packageItem("QST", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, item, 1_000_000);
    const { executionId } = await w.perform(pid, pkg);
    expect(await stand(executionId)).toMatchObject({ counted: true, amount: 50_000 });
  });
  it("counts every treatment of the person once, names no patient and shows nothing of others", async () => {
    const all = await mine(w.DOC);
    const n = Number((await w.h.admin.query(`select count(*) n from treatment_executions where performer_staff_id = $1 and state = 'finished' and counted`, [w.DOC.staffId])).rows[0].n);
    expect(all.treatments).toHaveLength(n);
    expect(new Set(all.treatments.map((t) => t.id)).size).toBe(n);
    expect(JSON.stringify(all)).not.toContain("Pasien");
    expect((await mine(DOC2)).treatments).toEqual([]);
    expect((await mine(w.BOWN)).treatments).toEqual([]);
    const counted = all.treatments.filter((t) => t.counted).reduce((s, t) => s + (t.counted ? Number(t.amount) : 0), 0);
    expect(counted).toBe((await w.as(w.DOC, (db) => myCommission(db, M))).rows.reduce((s, r) => s + Number(r.amount), 0));
  });
  it("after the record names somebody else: that person reads it waits for Koreksi Pelaksana", async () => {
    await w.as(w.DOC, (db) => correctRecordPerformer(db, key(), paid, DOC2.staffId, "Salah pilih nama", stepUpForTests()));
    expect(await stand(paid, DOC2)).toMatchObject({ counted: false, why: "moving" });
    expect(await stand(paid)).toMatchObject({ counted: true });
  });
});

describe("Tanyakan", () => {
  const ask = (p: P, q: Omit<Parameters<typeof askQuestion>[2], "month">, k = key()) => w.as(p, (db) => askQuestion(db, k, { month: M, ...q }));
  let id: string;
  it("pressed twice is one question; the same treatment is not asked again while it waits", async () => {
    const k = key();
    id = (await ask(w.DOC, { body: "Kapan ini masuk?", executionId: unpaid }, k)).questionId;
    expect((await ask(w.DOC, { body: "Kapan ini masuk?", executionId: unpaid }, k)).questionId).toBe(id);
    expect(await why(ask(w.DOC, { body: "Tanya lagi", executionId: unpaid }))).toBe("ERR_VERSION_CONFLICT:already_asked");
  });
  it("only about one's own treatment or line; empty text refused", async () => {
    expect(await why(ask(DOC2, { body: "Punya orang", executionId: unpaid }))).toContain("ERR_NOT_FOUND");
    const line = (await w.as(w.DOC, (db) => myCommission(db, M))).rows[0].id;
    expect(await why(ask(DOC2, { body: "Punya orang", entitlementId: line }))).toContain("ERR_NOT_FOUND");
    expect(await why(ask(w.BOWN, { body: "Klinik lain", executionId: unpaid }))).toContain("ERR_NOT_FOUND");
    expect(await why(ask(w.DOC, { body: "  " }))).toContain("ERR_INVALID_INPUT");
    expect((await ask(w.DOC, { body: "Jumlahnya kurang", entitlementId: line })).questionId).toBeTruthy();
  });
  it("finance and the manager of the branch read it, others do not; nobody answers the own question", async () => {
    const seen = async (p: P) => (await w.as(p, (db) => listQuestions(db))).rows.map((q) => q.id);
    expect(await seen(w.FIN)).toContain(id);
    expect(await seen(w.MGR)).toContain(id);
    expect(await seen(w.MGR2)).not.toContain(id);
    expect(await seen(w.BOWN)).toEqual([]);
    expect(await why(seen(w.FO))).toContain("ERR_FORBIDDEN");
    const own = (await ask(w.MGR, { body: "Komisi saya sendiri" })).questionId;
    expect(await why(w.as(w.MGR, (db) => answerQuestion(db, own, "Sudah benar")))).toBe("ERR_FORBIDDEN:own_question");
    expect(await why(w.as(w.MGR2, (db) => answerQuestion(db, id, "Sudah benar")))).toContain("ERR_NOT_FOUND");
    expect(await why(w.as(w.AU, (db) => answerQuestion(db, id, "Sudah benar")))).toContain("ERR_FORBIDDEN");
  });
  it("one answer, sent twice stays one, another is refused; the asker reads it and hears of it once", async () => {
    const say = (p: P, t: string) => why(w.as(p, (db) => answerQuestion(db, id, t)));
    expect(await say(w.FIN, "Masuk setelah tagihannya lunas")).toBe("ok");
    expect(await say(w.FIN, "Masuk setelah tagihannya lunas")).toBe("ok");
    expect(await say(w.MGR, "Jawaban lain")).toBe("ERR_VERSION_CONFLICT:already_answered");
    expect((await mine(w.DOC)).questions.find((q) => q.id === id)).toMatchObject({ state: "answered", answer: "Masuk setelah tagihannya lunas" });
    expect((await w.h.admin.query(`select count(*)::int n from notifications where type = 'commission_answered' and subject_id = $1`, [id])).rows[0].n).toBe(1);
    expect(await w.h.admin.query(`update commission_questions set answer = 'lain' where id = $1`, [id]).then(() => "ok", (e) => e.code)).toBe("42501");
  });
});
