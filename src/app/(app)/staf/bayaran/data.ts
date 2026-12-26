// Rekap Bayaran (PF-2, 0500): what the month, one person, the rates and the slips read, in the active context. The database decides who reads (pay_reader, pay_slip).
import "server-only";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { UUID } from "../../../../lib/form";
import { getSlip, type Slip, taxSheet } from "../../../../modules/commission/commission";
import { listBranches } from "../../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { payMonth, payPerson, payRates, paySlip, type PaySlip } from "../../../../modules/pay/pay";
import { lastMonth, thisMonth } from "../../komisi/data";
import { MONTH, READERS } from "./labels";

export type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "not-found" };
async function frame<T>(readers: ReadonlySet<string> | null, fn: (db: Db) => Promise<T>): Promise<NotOk | ({ kind: "ok"; ctx: RenderedContext } & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || (readers && !readers.has(c.actingRole))) return { kind: "forbidden", role: c?.actingRole };
  try {
    return await withTenantContext(await appPool(), c, async (db) => ({ kind: "ok" as const, ctx: renderedContext(c), ...(await fn(db)) }));
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden", role: c.actingRole };
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_INVALID_INPUT")) return { kind: "not-found" };
    throw e;
  }
}
/** The month asked for, else the last one that is over: that is the one to pay. */
export const monthOf = (q?: string) => (q && MONTH.test(q) && q <= thisMonth() ? q : lastMonth());
export { thisMonth };

export const loadPay = (month: string) => frame(READERS, async (db) => ({ d: await payMonth(db, month), people: (await payRates(db)).people.map((p) => ({ id: p.staff_id, name: p.staff })), branches: (await listBranches(db)).map((b) => ({ id: b.id, name: b.name })) }));
export const loadPayPerson = async (month: string, staff: string) => (UUID.test(staff) ? frame(READERS, async (db) => ({ d: await payPerson(db, month, staff) })) : { kind: "not-found" as const });
export const loadRates = () => frame(READERS, async (db) => ({ d: await payRates(db) }));
export const loadPayTax = (month: string) => frame(READERS, async (db) => {
  const d = await payMonth(db, month);
  return { d, t: d.batch && d.tax_on ? await taxSheet(db, d.batch.id) : null };
});
export type FullSlip = { s: PaySlip; c: Slip | null };
/** One slip: the sheet, and what its commission is made of (null: no commission in it, or its batch was paid on its own). */
async function full(db: Db, sheet: string, staff?: string): Promise<FullSlip> {
  const s = await paySlip(db, sheet, staff);
  return { s, c: s.batch_id && !s.batch_apart && (s.sums.earned !== 0 || s.sums.commission !== 0) ? await getSlip(db, s.batch_id, staff) : null };
}
export const loadPaySlip = async (sheet: string, staff: string) => (UUID.test(sheet) && UUID.test(staff) ? frame(READERS, async (db) => ({ x: await full(db, sheet, staff) })) : { kind: "not-found" as const });
export const loadMyPaySlip = async (sheet: string) => (UUID.test(sheet) ? frame(null, async (db) => ({ x: await full(db, sheet) })) : { kind: "not-found" as const });
