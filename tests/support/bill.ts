// HYG-AUDIT-114 (0188): a treatment starts only when the visit's bill covers it. Fixtures that are about something else bill and pay the
// planned services at the cashier through the real commands: one line per service, quantity as planned, in cash.
import type pg from "pg";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";

type Run = <R>(fn: (db: pg.PoolClient) => Promise<R>) => Promise<R>; // as the branch's FO/cashier
export async function billAndPay(admin: pg.Client | pg.Pool, fo: Run, visitId: string, planItemIds: string[], pay = true): Promise<string> {
  const key = () => crypto.randomUUID();
  const { patient_id } = (await admin.query(`select patient_id from visits where id = $1`, [visitId])).rows[0];
  const lines = (await admin.query(
    `select cv.item_id, sum(t.qty)::int q from plan_items t join catalog_versions cv on cv.id = t.catalog_version_id where t.id = any($1) group by 1 order by 1`, [planItemIds])).rows;
  const { invoiceId } = await fo((db) => openKasirInvoice(db, key(), { patientId: patient_id, visitId }));
  await fo((db) => issueKasirInvoice(db, key(), invoiceId, lines.map((l) => ({ itemId: l.item_id as string, quantity: l.q as number }))));
  const amount = Number((await admin.query(`select sum(line_total) t from invoice_lines where invoice_id = $1`, [invoiceId])).rows[0].t);
  if (pay && amount > 0) await fo((db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount, cashTendered: amount }]));
  return invoiceId;
}
