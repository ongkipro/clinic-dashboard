// Rekap Bayaran (PR-23, 0500): uang duduk per attended shift, typed bonuses and deductions beside the approved commission batch of the month, in one sheet that
// finance submits, the owner approves (Persetujuan) and finance pays with one press. The database counts and decides who reads; runs inside withTenantContext,
// writes through runCommand with the caller's key.
import type pg from "pg";
import { CommandError, type Json } from "../../lib/command";
import { refusals } from "../refusals";

const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT"]);
export class PayError extends CommandError {}
const { call, command } = refusals(PayError, KNOWN);

export type SheetState = "draft" | "pending_approval" | "approved" | "paid";
export type Basis = "plus" | "higher";
export const ITEM_KINDS = ["bonus", "addition", "deduction", "tax"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export type Block = "period_open" | "earlier_sheet_open" | "commission_open" | "commission_not_approved";

/** earned: commission of the month after what was taken back in it; commission: what its batch pays (after old debt); withheld: tax of the batch, known once it is paid. */
export type Sums = {
  staff_id: string; shifts: number; seat: number; seat_paid: number; correction: number; bonus: number; addition: number; deduction: number; tax: number;
  earned: number; commission: number; withheld: number; total: number; typed: boolean; waits: boolean;
};
export type PayPerson = Sums & { staff: string; roles: string[]; basis: Basis | null; rate: number | null; left: boolean };
export type PayMonth = {
  role: string; period: string; first_day: string; last_day: string; id: string | null; state: SheetState; approval_id: string | null; submitted_at: string | null; submitted_by: string | null; submitted_by_me: boolean;
  paid_on: string | null; paid_method: "cash" | "transfer" | null; sent_back: string | null; batch: { id: string; state: SheetState; apart: boolean; net: number } | null;
  blocks: Block[]; tax_on: boolean | null; screens: boolean; rates: boolean; seen: string; people: PayPerson[]; branches: { branch_id: string; branch: string; seat: number; items: number; cost: number }[];
};
export const payMonth = (db: pg.ClientBase, period: string) => call(async () => (await db.query(`select pay_month($1) as r`, [period])).rows[0].r as PayMonth);

export type PayShift = { for_period: string; branch: string; timezone: string; date: string; starts: string; shifts: number; amount: number };
export type PayItem = { id: string; kind: ItemKind; amount: number; reason: string; branch: string; by: string; at: string };
export type PayDetail = {
  staff_id: string; staff: string; roles: string[]; period: string; first_day: string; last_day: string; basis: Basis | null; rate: number | null; sums: Sums | null;
  shifts: PayShift[]; corrections: { period: string; paid: number }[]; items: PayItem[]; sheet_id: string | null; state: SheetState; batch_id: string | null; batch_apart: boolean;
  paid_on: string | null; paid_method: "cash" | "transfer" | null;
};
export type PayPersonPage = PayDetail & { role: string; home: string | null; branches: { id: string; name: string }[] };
export const payPerson = (db: pg.ClientBase, period: string, staffId: string) => call(async () => (await db.query(`select pay_person($1, $2) as r`, [period, staffId])).rows[0].r as PayPersonPage);
export type PaySlip = PayDetail & { sums: Sums; clinic: string; printed_by: string; printed_at: string; timezone: string };
/** The slip of a paid sheet: the caller's own, or anybody's for Owner, finance and auditor. */
export const paySlip = (db: pg.ClientBase, sheetId: string, staffId?: string) => call(async () => (await db.query(`select pay_slip($1, $2) as r`, [sheetId, staffId ?? null])).rows[0].r as PaySlip);
export type MyPay = { sheet_id: string; period: string; paid_on: string; seat: number; commission: number; apart: boolean; other: number; total: number };
export const myPay = (db: pg.ClientBase) => call(async () => (await db.query(`select pay_mine() as r`)).rows[0].r as MyPay[]);
/** The sheet a commission batch goes with, once submitted; for a person who is no reader only when it is paid. */
export const sheetOfBatch = (db: pg.ClientBase, batchId: string) => call(async () => (await db.query(`select pay_sheet_of($1) as r`, [batchId])).rows[0].r as { id: string; period: string; state: SheetState; apart: boolean } | null);

export type RatePerson = { staff_id: string; staff: string; roles: string[]; branches: string[]; amount: number; basis: Basis; history: { amount: number; basis: Basis; from: string; by: string; at: string }[] };
export const payRates = (db: pg.ClientBase) => call(async () => (await db.query(`select pay_rates_list() as r`)).rows[0].r as { role: string; today: string; people: RatePerson[] });

export async function setRate(db: pg.ClientBase, key: string, r: { staffIds: string[]; amount: number; basis: Basis; from: string }) {
  return (await command<number>(db, "pay.rate_set", key, { staff: r.staffIds, amount: r.amount, basis: r.basis, from: r.from }, `select pay_rate_set($1::uuid[], $2, $3, $4) as r`, [r.staffIds, r.amount, r.basis, r.from])).result;
}
export async function addItem(db: pg.ClientBase, key: string, i: { period: string; staffId: string; branchId: string; kind: ItemKind; amount: number; reason: string }) {
  return (await command<string>(db, "pay.item_add", key, { period: i.period, staff: i.staffId, branch: i.branchId, kind: i.kind, amount: i.amount, reason: i.reason }, `select pay_item_add($1, $2, $3, $4, $5, $6) as r`,
    [i.period, i.staffId, i.branchId, i.kind, i.amount, i.reason])).result;
}
export const voidItem = (db: pg.ClientBase, key: string, itemId: string) => command<null>(db, "pay.item_void", key, { item: itemId }, `select pay_item_void($1) as r`, [itemId]);
/** Ajukan ke Owner. seen: PayMonth.seen of the page; when a figure changed meanwhile it is refused (amounts_changed). */
export const sendSheet = (db: pg.ClientBase, key: string, period: string, seen: string) => command<string>(db, "pay.sheet_send", key, { period, seen }, `select pay_sheet_send($1, $2) as r`, [period, seen]);
/** The sheet and its commission batch at once. taxes and bases as markBatchPaid, only while tax is recorded with a commission payment. */
export async function paySheet(db: pg.ClientBase, key: string, sheetId: string, method: "cash" | "transfer", taxes?: Record<string, number>, bases?: Record<string, number>) {
  const body: Record<string, Json> = { sheet: sheetId, method, ...(taxes ? { taxes } : {}), ...(bases ? { bases } : {}) };
  await command<null>(db, "pay.sheet_pay", key, body, `select pay_sheet_pay($1, $2, $3::jsonb, $4::jsonb) as r`, [sheetId, method, taxes ? JSON.stringify(taxes) : null, bases ? JSON.stringify(bases) : null]);
}
