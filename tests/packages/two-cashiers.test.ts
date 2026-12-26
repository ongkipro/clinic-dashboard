// Two people at the front desk do the same thing at the same moment. 0360: they sell the package the patient chose: one bill stands, the second sale is
// refused until the first is paid (also in part). And they record the same part payment from two open pages: one is kept. Synthetic data only.
import { afterAll, beforeAll, expect, it } from "vitest";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { reserveSession } from "../../src/modules/packages/packages";
import { arrivalFacts } from "../../src/modules/visits/visits";
import { key, type PackageWorld, packageWorld, why } from "./package-world";

let w: PackageWorld;
let item: string, other: string;
beforeAll(async () => {
  w = await packageWorld();
  item = await w.packageItem("TWIN-A", 3_000_000, [{ serviceItemId: w.facial, count: 5 }]);
  other = await w.packageItem("TWIN-B", 1_200_000, [{ serviceItemId: w.facial, count: 2 }]);
}, 300_000);
afterAll(() => w?.close());

// open + issue in one transaction, as Terbitkan Tagihan Paket does
const sale = (fo: PackageWorld["FO"], pid: string, it: string) => w.as(fo, async (db) => {
  const { invoiceId } = await openKasirInvoice(db, key(), { patientId: pid });
  await issueKasirInvoice(db, key(), invoiceId, [{ itemId: it, quantity: 1 }]);
  return invoiceId;
});
const count = async (pid: string) => (await w.h.admin.query(
  `select (select count(*)::int from packages where patient_id = $1) p, (select count(*)::int from invoices where patient_id = $1) i`, [pid])).rows[0];

it("two sales at the same moment leave one package and one bill", async () => {
  const pid = await w.patient(w.A, w.A.b1);
  const r = await Promise.allSettled([sale(w.FO, pid, item), sale(w.FO, pid, item)]);
  expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(await why(Promise.reject((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason))).toBe("ERR_VERSION_CONFLICT:package_unpaid_twin");
  expect(await count(pid)).toEqual({ p: 1, i: 1 });
});

it("another branch is refused too; another package, another patient and a sale after a first payment go through", async () => {
  const pid = await w.patient(w.A, w.A.b1);
  const first = await sale(w.FO, pid, item);
  expect(await why(sale(w.FO2, pid, item))).toBe("ERR_VERSION_CONFLICT:package_unpaid_twin");
  await sale(w.FO, pid, other);
  await sale(w.FO, await w.patient(w.A, w.A.b1), item);
  await w.as(w.FO, (db) => receivePayment(db, key(), first, [{ method: "cash", amount: 1_500_000, cashTendered: 1_500_000 }]));
  await sale(w.FO, pid, item);
  expect((await count(pid)).p).toBe(3);
});

it("the same part payment from two open pages is recorded once; the second page has to be read again", async () => {
  const pid = await w.patient(w.A, w.A.b1);
  const bill = await sale(w.FO, pid, item);
  const pay = (k: string, seen?: number) => w.as(w.FO, (db) => receivePayment(db, k, bill, [{ method: "edc", amount: 1_000_000 }], seen));
  const paid = async () => Number((await w.h.admin.query(`select coalesce(sum(amount), 0)::int s from payments where invoice_id = $1`, [bill])).rows[0].s);
  const k = key();
  const r = await Promise.allSettled([pay(k, 3_000_000), pay(key(), 3_000_000)]);
  expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(await why(Promise.reject((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason))).toBe("ERR_VERSION_CONFLICT:bill_moved");
  expect(await paid()).toBe(1_000_000);
  const next = key();
  await pay(next, 2_000_000); // the page read again
  await pay(next, 2_000_000); // a resend of a known payment is the same payment
  expect(await pay(next, 1_000_000)).toMatchObject({ replayed: true, paid: 1_000_000 }); // resent after the page was read again: it shows what is left now
  expect(await paid()).toBe(2_000_000);
});

it("Pesan Sesi for one visit from two open pages takes one session; another one is taken after the page was read again", async () => {
  const pid = await w.patient(w.A, w.A.b1);
  const { pkg } = await w.sell(w.FO, pid, item, 3_000_000);
  const v = await w.visit(pid, w.A.b1);
  const take = (k: string, seen: number) => w.as(w.FO, (db) => reserveSession(db, k, pkg, v, w.facial, seen));
  const held = async () => (await w.h.admin.query(`select count(*)::int n from package_sessions where package_id = $1 and state = 'reserved'`, [pkg])).rows[0].n;
  const k = key();
  await take(k, 0);
  expect(await why(take(key(), 0))).toBe("ERR_VERSION_CONFLICT:session_moved");
  await take(k, 0); // a resend of the first
  expect(await held()).toBe(1);
  await take(key(), 1);
  expect(await held()).toBe(2);
});

it("the badge Paket aktif of Hari Ini and Antrean waits for the first payment (0373)", async () => {
  const pid = await w.patient(w.A, w.A.b1);
  const inv = await sale(w.FO, pid, item);
  const v = await w.visit(pid, w.A.b1);
  const badge = async () => (await w.as(w.FO, (db) => arrivalFacts(db, w.A.b1))).visits[v]?.package;
  expect(await badge()).toBeNull();
  await w.as(w.FO, (db) => receivePayment(db, key(), inv, [{ method: "cash", amount: 1_500_000, cashTendered: 1_500_000 }]));
  expect(await badge()).toBe("active");
});
