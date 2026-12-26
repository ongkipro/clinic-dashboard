// Biaya Operasional & Kas Kecil data (UX-22 ▸ Biaya; T-084). The database decides who reads (owner, finance and the auditor
// tenant-wide; a manager at the active branch; no Admin Pusat or purchasing: DEC-097) and never returns the receipt bytes here.
import "server-only";
import { cache } from "react";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { type ExpenseFunding, type ExpenseList, listExpenses, readExpense, unpostedExpenses } from "../../../../modules/expenses/expenses";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const READERS = new Set(["owner", "finance", "auditor", "manager"]);
export type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "not-found" } | { kind: "bad-period" };
export type Supplier = { id: string; name: string; active: boolean };
export type Filters = { from: string; to: string; branch: string | null; category: string | null; funding: ExpenseFunding | null };

export const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
// The period of the list: dari/sampai when both are valid dates (at most 366 days, from ≤ to), else this month (WIB).
export function filters(sp: Record<string, string | string[] | undefined>): Filters {
  const s = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const t = today();
  let from = DAY.test(s("dari")) ? s("dari") : `${t.slice(0, 8)}01`;
  let to = DAY.test(s("sampai")) ? s("sampai") : t;
  if (to < from || (Date.parse(to) - Date.parse(from)) / 86_400_000 > 366) [from, to] = [`${t.slice(0, 8)}01`, t];
  const f = s("dana");
  return {
    from, to, branch: UUID.test(s("cabang")) ? s("cabang") : null, category: UUID.test(s("kategori")) ? s("kategori") : null,
    funding: (["petty_cash", "cash", "bank", "unpaid"] as const).find((x) => x === f) ?? null,
  };
}

async function frame<T>(fn: (db: Db, role: string, header: string | null) => Promise<T>): Promise<NotOk | ({ kind: "ok"; ctx: RenderedContext; role: string } & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if (c.actingRole === "manager" && !c.activeBranchId) return { kind: "no-branch" };
  try {
    return await withTenantContext(await appPool(), c, async (db) => ({ kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, ...(await fn(db, c.actingRole, c.activeBranchId ?? null)) }));
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden", role: c.actingRole };
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { kind: "not-found" };
    if (e instanceof CommandError && e.code === "ERR_INVALID_INPUT") return { kind: "bad-period" };
    throw e;
  }
}
// Suppliers for "Belum Dibayar" (the purchasing supplier list; recorders only — an auditor never sees the form).
async function suppliers(db: Db, role: string): Promise<Supplier[]> {
  if (!["owner", "finance", "manager"].includes(role)) return [];
  const rows = (await db.query(`select supplier_list() as r`)).rows[0].r as Supplier[];
  return rows.filter((s) => s.active).map((s) => ({ id: s.id, name: s.name, active: s.active }));
}
/** What each category adds up to, the largest first; a cancelled expense counts nowhere. Together they are the total, and per branch and month the figures of Laba per Cabang. */
export type CategorySum = { id: string; name: string; amount: number };
export type ExpenseWithSums = ExpenseList & { sums: CategorySum[] };
export function categorySums(rows: ExpenseList["rows"]): CategorySum[] {
  const per = new Map<string, CategorySum>();
  for (const r of rows) if (r.state === "recorded") per.set(r.category.id, { ...r.category, amount: (per.get(r.category.id)?.amount ?? 0) + Number(r.amount) });
  return [...per.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, "id"));
}
// Cached by the five values: the list and the page beside it (@daftar) ask for the same rows in one request.
const list = cache((from: string, to: string, branch: string | null, category: string | null, funding: ExpenseFunding | null) =>
  frame(async (db, role, header) => {
    const o = { branchId: role === "manager" ? null : branch ?? header, from, to, categoryId: category, funding };
    const all = await listExpenses(db, { ...o, categoryId: null }); // every category, for the sums that are the filter
    const d: ExpenseWithSums = { ...all, sums: categorySums(all.rows), rows: category ? all.rows.filter((r) => r.category.id === category) : all.rows };
    return { d, suppliers: await suppliers(db, role), unposted: await unpostedExpenses(db, o) };
  }));
export const loadBiaya = (f: Filters) => list(f.from, f.to, f.branch, f.category, f.funding);
// One expense by its id alone: a link without its date, or with a wrong one, still opens it.
export async function loadExpense(id: string) {
  return UUID.test(id) ? frame((db) => readExpense(db, id)) : { kind: "not-found" as const };
}
