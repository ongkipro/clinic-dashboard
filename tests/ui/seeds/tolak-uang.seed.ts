// Seed of tests/ui/tolak-uang.spec.ts (pnpm ui:run; not part of pnpm test; synthetic data only): the states in which 0634, 0641 and 0642 refuse. The world of the
// waiting-refund tests, whose staff get a password and an address here so that they can sign in.
import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { createAuth } from "../../../src/auth/server";
import { AUTH_GROUP_ROLE } from "../../../src/db/rls/context";
import { openAppPool } from "../../../src/db/rls/pool";
import { setKekRingForTests } from "../../../src/lib/keys/runtime";
import { publish } from "../../../src/modules/catalog/catalog";
import { flagComplaint } from "../../../src/modules/clinical/complaints/complaints";
import { openExam } from "../../../src/modules/clinical/exam/exam";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { createDepot, transferBetweenDepots } from "../../../src/modules/inventory/depots/depots";
import { saveItem } from "../../../src/modules/inventory/stock";
import { roleSource } from "../../../src/modules/org/identity";
import { addPrescriptionItem, createPrescription, prepareDispensing, signPrescription } from "../../../src/modules/pharmacy/pharmacy";
import { releaseMedicine } from "../../../src/modules/pharmacy/product-bill";
import { receiveFromSupplier, saveSupplier } from "../../../src/modules/purchasing/suppliers/suppliers";
import { markFreeCare } from "../../../src/modules/treatment/free-care";
import { ask, finish, give, patientWith, refundWorld, sql, start, stop, UNIT, w } from "../../cashier/refund-world";
import { dayAt, key, type P } from "../../packages/package-world";
import { handOver } from "../../support/hand-over";
import { stepUpForTests } from "../../support/step-up";
import { PASSWORD } from "./_clinic";

refundWorld();

it("seeds the refusals of money", { timeout: 300_000 }, async () => {
  w.close = async () => { await w.worker.end(); await w.app.end(); await w.owner.end(); }; // the database stays for the browser; ui-run.sh drops it
  setKekRingForTests(undefined); // from here the run's own key, which the server has too
  const complain = async (pid: string, by = w.FO) => (await w.as(by, (db) => flagComplaint(db, key(), { patientId: pid, kind: "klinis", source: "staff_flag", triage: "kuning", summary: "Keluhan sintetis" }))).taskId as string;
  const invoiceOf = async (line: string) => (await sql(`select invoice_id from invoice_lines where id = $1`, [line]))[0].invoice_id as string;

  // three given at 500.000 and one left at 400.000: 300.000 back on the first line is money of the other line (refund_other_line)
  const other = await patientWith(4, [[3, 300_000], [1, 200_000]]);
  for (const i of [0, 1, 2]) await give(other, i);
  // asked while the session was under way, given since: the approval is refused (refund_other_line)
  const late = await patientWith(4, [[1, 500_000], [1, 0]]);
  const e = await start(late, 0);
  await ask(late.lines[0], 100_000);
  await finish(late, e);
  // stopped by the clinic, two prices: not moved to the balance (move_by_refund)
  const stopped = await patientWith(4, [[1, 500_000], [1, 0]]);
  await stop(await start(stopped, 0));
  // all of it asked back: the room does not start it (refund_pending)
  const pending = await patientWith(1, [[1, 0]]);
  await ask(pending.lines[0], UNIT);
  // nothing asked yet: two pages of the same request, one after the other (more than what is left)
  const twice = await patientWith(1, [[1, 0]]);
  // chosen, billed and paid here: not free as well (already_billed)
  const billed = await patientWith(1, [[1, 0]], true);
  await complain(billed.pid);
  // marked free on the visit of the other branch: not here too (nothing_left)
  const visit = async () => { const pid = await w.patient(w.A, w.A.b1); return { pid, ...(await w.visitWith(pid, w.A.b1, [w.facialV])) }; };
  const free = await visit();
  const at2 = { ...w.DOC, branch: w.A.b2 };
  const v2 = await w.visit(free.pid, w.A.b2);
  const { examId } = await w.as(at2, (db) => openExam(db, key(), v2));
  await w.as(at2, (db) => signRecord(db, key(), examId, stepUpForTests()));
  const complaintId = await complain(free.pid, w.FO2);
  await w.as(at2, (db) => markFreeCare(db, key(), v2, free.items[0], { complaintId }));
  await complain(free.pid);

  // a prescribed cream, twice on one visit (medicine_unclear when billed by hand), and once handed over before the bill (Produk Belum Ditagih)
  const cream = await w.as(w.OWN, (db) => publish(db, { kind: "product", code: "TU-CRM" }, { name: "Krim Resep Uji", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 95_000 } as never, "Produk"));
  const { itemId: stock } = await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: cream.itemId, unit: "tube", storage: "ruang", highValue: false, active: true }));
  const buyer = await w.person(w.A, "purchasing");
  const { depotId: pharmacy } = await w.as(w.PH, (db) => createDepot(db, key(), { branchId: null, name: "Apotek Utama", kind: "apotek" }));
  const { supplierId } = await w.as(buyer, (db) => saveSupplier(db, key(), null, { name: "PT Pemasok Uji" }));
  const { receiptId } = await w.as(buyer, (db) => receiveFromSupplier(db, key(), w.A.b1, { supplierId, itemId: stock, batchNo: "TU-1", expiry: dayAt(300), quantity: "20", unitCost: 10_000, reason: "penerimaan" }));
  const [{ batch, depot }] = await sql(`select (select batch_id from supplier_receipts where id = $1) batch, (select id from depots where branch_id = $2 and is_default) depot`, [receiptId, w.A.b1]);
  await w.as(w.PH, (db) => transferBetweenDepots(db, key(), { fromDepotId: depot, toDepotId: pharmacy, lines: [{ batchId: batch, quantity: "20" }] }));
  const prescribed = async (n: number) => {
    const s = await visit();
    const { prescriptionId } = await w.as(w.DOC, (db) => createPrescription(db, key(), s.v, {}));
    for (let i = 0; i < n; i++) await w.as(w.DOC, (db) => addPrescriptionItem(db, key(), prescriptionId, { catalogVersionId: cream.versionId, quantity: "1", externalUse: true, signa: "Oles tipis malam" }));
    await w.as(w.DOC, (db) => signPrescription(db, key(), prescriptionId, stepUpForTests()));
    return { ...s, dispensings: (await sql(`select id from dispensings where visit_id = $1 order by queued_at, id`, [s.v])).map((r) => r.id as string) };
  };
  const unclear = await prescribed(2);
  const handed = await prescribed(1);
  await w.as(w.PH, (db) => releaseMedicine(db, key(), handed.dispensings[0], { kind: "safety", reason: "Reaksi alergi" }));
  await w.as(w.PH, (db) => prepareDispensing(db, key(), handed.dispensings[0]));
  await w.as(w.PH, (db) => handOver(db, key(), handed.dispensings[0], { checks: { identity: true, validity: true, dose: true, allergy: true, clarification: true, label: true, counselling: true } }));

  // one real password, given to every person who signs in
  const doc1 = await w.person(w.A, "doctor", w.A.b1);
  const authUrl = w.h.urlAs(await w.h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = w.h.urlAs(await w.h.createLoginRole("", ["clinic_app"]));
  const authPool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const { id } = await createAuth({ pool: authPool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(w.app) }).createStaffAccount({ email: "sandi@klinik-sintetis.test", name: "Sandi", password: PASSWORD });
  const people: Record<string, { email: string }> = {};
  for (const [k, p] of Object.entries({ own: w.OWN, fo: w.FO, fin: w.FIN, doc: doc1 } as Record<string, P>)) {
    people[k] = { email: `${k}.tolak@klinik-sintetis.test` };
    await sql(`update auth_user set email = $2, email_verified = true, two_factor_enabled = false where id = $1`, [p.acc, people[k].email]);
    await sql(`insert into auth_account (user_id, account_id, provider_id, password) select $1::uuid, $1::uuid::text, provider_id, password from auth_account where user_id = $2`, [p.acc, id]);
  }
  await authPool.end();
  expect(Object.keys(people)).toHaveLength(4);
  writeFileSync(`${process.env.UI_OUT!}/seed.json`, JSON.stringify({ password: PASSWORD, people, tenantId: w.A.tenantId, authUrl, appUrl, db: w.h.dbName,
    other: await invoiceOf(other.lines[0]), late: late.pid, stopped: stopped.pid, pending: pending.v, twice: await invoiceOf(twice.lines[0]), billed: billed.v, free: free.v, unclear: unclear.v }));
});
