// Laba per Cabang data (PF-4). The database decides who reads (branch_profit: owner, finance, auditor).
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { localDate } from "../../../../modules/tax/policy";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { branchProfit, clinicWide, missing, monthsOf, type Profit, type ProfitRow, statement, unmarked } from "../../../../modules/reporting/profit";
import { MONTH } from "../../staf/kehadiran/labels";

export const TITLE = "Laba per Cabang";
export const PATH = "/laporan/laba-cabang";
export const READERS = ["owner", "finance", "auditor"] as const;
export type Q = Record<string, string | string[] | undefined>;
export type Asked = { month: string; year: boolean; branch: string | null };
const word = (q: Q, k: string) => (typeof q[k] === "string" ? (q[k] as string) : "");

/** Never a month that has not begun: an address with one shows this month. */
export function asked(q: Q, today = localDate(new Date(), "Asia/Jakarta")): Asked {
  const now = today.slice(0, 7), m = word(q, "bulan");
  return { month: MONTH.test(m) && m <= now ? m : now, year: word(q, "tampil") === "tahun", branch: word(q, "cabang") || null };
}
export const address = (a: Partial<Asked>, path = PATH) => {
  const s = new URLSearchParams({ ...(a.month && { bulan: a.month }), ...(a.year && { tampil: "tahun" }), ...(a.year && a.branch && { cabang: a.branch }) });
  return s.size ? `${path}?${s}` : path;
};
export async function loadProfit(a: Asked) {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !(READERS as readonly string[]).includes(c.actingRole)) return { kind: "forbidden" as const, role: c?.actingRole };
  const p = await withTenantContext(await appPool(), c, (db) => branchProfit(db, a.month));
  if (a.branch && !p.branches.some((b) => b.id === a.branch)) return { kind: "not-found" as const };
  return { kind: "ok" as const, role: c.actingRole, p };
}

const ALL = "semua", CLINIC = "klinik";
/** One month: a column per branch that has anything in it, the costs of the whole clinic, the total. A clinic of one branch has that branch and the clinic's costs. */
export function monthTable(p: Profit, month: string) {
  const rows = p.rows.filter((r) => r.month === month);
  const own = p.branches.map((b) => ({ id: b.id, label: b.name, rows: rows.filter((r) => r.branch === b.id && !clinicWide(r)) })).filter((c) => c.rows.length > 0);
  const wide = rows.filter(clinicWide);
  const columns = [...own, ...(wide.length ? [{ id: CLINIC, label: "Seluruh klinik", rows: wide }] : [])];
  if (columns.length > 1) columns.push({ id: ALL, label: "Total", rows });
  return { columns, lines: statement(columns), gaps: own.map((c) => ({ branch: c, kinds: missing(c.rows) })).filter((g) => g.kinds.length > 0), unmarked: unmarked(rows), before: before(p, month) };
}
/** Twelve months of one branch, without the costs of the whole clinic, or of the clinic with them. */
export function yearTable(p: Profit, branch: string | null) {
  const mine = (r: ProfitRow) => (branch === null ? true : r.branch === branch && !clinicWide(r));
  const columns = monthsOf(p).map((m) => ({ id: m, label: m, rows: p.rows.filter((r) => r.month === m && mine(r)) }));
  // rows of the clinic's own costs that this branch paid: said in words, never counted in the branch
  const paidHere = branch === null ? 0 : p.rows.filter((r) => r.branch === branch && r.kind === "clinic").reduce((n, r) => n + r.amount, 0);
  return { columns, lines: statement(columns), paidHere, empty: columns.every((c) => c.rows.length === 0) };
}
const before = (p: Profit, month: string) => {
  const months = monthsOf(p), last = months[months.indexOf(month) - 1];
  return last ? p.rows.filter((r) => r.month === last) : [];
};
