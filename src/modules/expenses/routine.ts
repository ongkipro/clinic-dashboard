// Biaya Rutin and Uang Keluar 30 Hari (migration 0372). A routine cost says what comes back every month; it books nothing. A person confirms one month with the amount
// that was paid and expense_record books it as every other expense; one month counts once. Uang Keluar 30 Hari adds what is already known to go out: open routine
// months, open supplier invoices, approved and unpaid commission. It forecasts no income and works out no wage.
import type pg from "pg";
import type { Json } from "../../lib/command";
import { call, command, expenseArgs, type ExpenseInput } from "./expenses";

export type RoutineInput = { categoryId: string; name: string; amount: number; day: number; lastMonth?: string | null } & ({ firstMonth: string } | { id: string; version: number });
export async function saveRoutine(db: pg.ClientBase, key: string, branchId: string | null, r: RoutineInput) {
  const p: Record<string, Json> = { category_id: r.categoryId, name: r.name, amount: r.amount, day: r.day };
  if (r.lastMonth) p.last_month = r.lastMonth;
  if ("id" in r) Object.assign(p, { id: r.id, version: r.version });
  else p.first_month = r.firstMonth;
  const out = await command<string>(db, "routine_cost_save", key, { branch_id: branchId, cost: p }, `select routine_cost_save($1, $2, $3::jsonb) as r`, [key, branchId, JSON.stringify(p)]);
  return { costId: out.result, replayed: out.replayed };
}
export async function confirmRoutine(db: pg.ClientBase, key: string, branchId: string | null, costId: string, month: string, e: Omit<ExpenseInput, "categoryId">) {
  const { p, bytes } = expenseArgs(e);
  const out = await command<string>(db, "routine_cost_confirm", key, { branch_id: branchId, cost_id: costId, month, expense: p },
    `select routine_cost_confirm($1, $2, $3, $4, $5::jsonb, $6) as r`, [key, branchId, costId, month, JSON.stringify(p), bytes]);
  return { expenseId: out.result, replayed: out.replayed };
}
export async function skipRoutine(db: pg.ClientBase, key: string, branchId: string | null, costId: string, month: string, reason: string) {
  await command<string>(db, "routine_cost_skip", key, { branch_id: branchId, cost_id: costId, month, reason }, `select routine_cost_skip($1, $2, $3, $4, $5) as r`, [key, branchId, costId, month, reason]);
}

type Named = { id: string; name: string };
export type RoutineMonth = { month: string; due_on: string };
export type RoutineDone = { month: string; expense_id?: string; amount?: number; reversed?: boolean; skip_reason?: string; at: string; by?: string; as: string };
export type RoutineCost = {
  id: string; branch: Named; category: Named; name: string; amount: number; day: number; first_month: string; last_month: string | null; version: number; today: string;
  open: RoutineMonth[]; done: RoutineDone[];
};
export type RoutineList = { role: string; branch_id: string | null; can_write: boolean; today: string; categories: Named[]; branches: Named[]; costs: RoutineCost[] };
export const routineCosts = (db: pg.ClientBase, branchId: string | null) =>
  call(async () => (await db.query(`select routine_costs_list($1) as r`, [branchId])).rows[0].r as RoutineList);

const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
export type Ready = { cost: RoutineCost; month: string; due_on: string; late: number }; // late: days since the due day; 0 = today, below 0 = still to come
/** The months a person can settle now: from seven days before the due day (routine_month_take asks the same), the oldest first. */
export function ready(l: RoutineList): Ready[] {
  return l.costs.flatMap((cost) => cost.open.map((m) => ({ cost, ...m, late: days(m.due_on, cost.today) }))).filter((r) => r.late >= -7).sort((a, b) => b.late - a.late || a.cost.name.localeCompare(b.cost.name));
}
/** The months within 30 days that cannot be booked yet, the nearest first: Uang Keluar 30 Hari counts them, so they can already be marked without a cost. */
export function upcoming(l: RoutineList): Ready[] {
  return l.costs.flatMap((cost) => cost.open.map((m) => ({ cost, ...m, late: days(m.due_on, cost.today) }))).filter((r) => r.late < -7).sort((a, b) => b.late - a.late || a.cost.name.localeCompare(b.cost.name));
}
/** Has the cost come to its end, with nothing left to settle? A cost stopped before its first month never begins. */
export const ended = (c: RoutineCost) => c.last_month !== null && (c.last_month < c.today.slice(0, 7) || c.last_month < c.first_month) && c.open.length === 0;

export type CashOut = {
  role: string; branch_id: string | null; today: string; until: string;
  routine: { id: string; name: string; branch: string; month: string; due_on: string; amount: number }[];
  invoices: { id: string; name: string; number: string; branch: string; due_on: string; amount: number }[];
  commission: { id: string; period: string; due_on: string | null; amount: number }[] | null; // clinic-wide only
  bank: { accounts: number; typed: number; balance: number | null; oldest: string | null; newest: string | null } | null; // clinic-wide only
};
export const cashOut = (db: pg.ClientBase, branchId: string | null) =>
  call(async () => (await db.query(`select cash_out_read($1) as r`, [branchId])).rows[0].r as CashOut);

export type OutKind = "routine" | "invoice" | "commission";
export type OutRow = { key: string; kind: OutKind; id: string; name: string; detail: string; due_on: string | null; amount: number };
export type OutGroup = { key: string; from: string | null; to: string | null; total: number; rows: OutRow[] };
const plus = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);
/** What goes out, in the order it is due: what is late, each week from today (the last one ends on day 30), what has no date yet. Groups late and undated only with rows. */
export function weeks(c: CashOut): { groups: OutGroup[]; total: number; byKind: Record<OutKind, number> } {
  const rows: OutRow[] = [
    ...c.routine.map((r) => ({ key: `r-${r.id}-${r.month}`, kind: "routine" as const, id: r.id, name: r.name, detail: r.branch, due_on: r.due_on, amount: r.amount })),
    ...c.invoices.map((r) => ({ key: `i-${r.id}`, kind: "invoice" as const, id: r.id, name: r.name, detail: `${r.number} · ${r.branch}`, due_on: r.due_on, amount: r.amount })),
    ...(c.commission ?? []).map((r) => ({ key: `c-${r.id}`, kind: "commission" as const, id: r.id, name: "Komisi", detail: r.period, due_on: r.due_on, amount: Number(r.amount) })),
  ].sort((a, b) => (a.due_on ?? "9").localeCompare(b.due_on ?? "9") || a.name.localeCompare(b.name));
  const sum = (xs: OutRow[]) => xs.reduce((t, r) => t + r.amount, 0);
  const group = (key: string, from: string | null, to: string | null, has: (r: OutRow) => boolean) => { const x = rows.filter(has); return { key, from, to, total: sum(x), rows: x }; };
  const inWeek = [0, 7, 14, 21, 28].map((n) => {
    const from = plus(c.today, n); const to = n === 28 ? c.until : plus(c.today, n + 6);
    return group(`w${n / 7 + 1}`, from, to, (r) => r.due_on !== null && r.due_on >= from && r.due_on <= to);
  });
  const late = group("late", null, null, (r) => r.due_on !== null && r.due_on < c.today);
  const undated = group("undated", null, null, (r) => r.due_on === null);
  return {
    groups: [...(late.rows.length ? [late] : []), ...inWeek, ...(undated.rows.length ? [undated] : [])], total: sum(rows),
    byKind: { routine: sum(rows.filter((r) => r.kind === "routine")), invoice: sum(rows.filter((r) => r.kind === "invoice")), commission: sum(rows.filter((r) => r.kind === "commission")) },
  };
}
