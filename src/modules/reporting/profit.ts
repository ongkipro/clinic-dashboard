// Laba per Cabang (PF-4, 0526): the journal of twelve months, laid out as what came in, what went out with it, and what stayed. Every column is the ledger to the
// rupiah; nothing is divided over the branches. A cost of the whole clinic (its category says so, or its booking has no branch) stands apart.
import type pg from "pg";
import { call } from "../accounting/subledgers/subledgers";

export type ProfitKind = "treatment" | "product" | "other_income" | "materials" | "goods" | "commission" | "pay" | "salary" | "rent" | "category" | "clinic" | "account";
export type ProfitRow = { month: string; branch: string | null; kind: ProfitKind; name: string | null; amount: number };
export type Profit = { from: string; to: string; starts_on: string | null; closed: string[]; meanings: ("salary" | "rent" | "clinic")[]; branches: { id: string; name: string }[]; rows: ProfitRow[] };
export const branchProfit = (db: pg.ClientBase, to: string) => call(async () => (await db.query(`select branch_profit($1) as r`, [to])).rows[0].r as Profit);

export const clinicWide = (r: ProfitRow) => r.branch === null || r.kind === "clinic";
/** The months of the report, the oldest first. */
export const monthsOf = (p: Pick<Profit, "to">) => {
  const [y, m] = p.to.split("-").map(Number);
  return Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(y, m - 12 + i, 1)).toISOString().slice(0, 7));
};

export type Line = { id: string; label: string; look: "head" | "line" | "sum"; values: number[] };
/** A column takes the rows it is given; `whole` keeps the costs of the whole clinic as lines of their own (a total), else the caller has left them out. */
export type Column = { id: string; rows: ProfitRow[] };
const INCOME: [ProfitKind, string][] = [["treatment", "Tindakan"], ["product", "Produk"], ["other_income", "Pendapatan lain"]];
const DIRECT: [ProfitKind, string][] = [["materials", "Bahan"], ["goods", "Harga beli produk"], ["commission", "Komisi"], ["pay", "Uang duduk dan bonus"]];
const FIXED: [ProfitKind, string][] = [["salary", "Gaji"], ["rent", "Sewa"]];

export function statement(columns: Column[]): Line[] {
  const sum = (pick: (r: ProfitRow) => boolean) => columns.map((c) => c.rows.reduce((n, r) => (pick(r) ? n + r.amount : n), 0));
  const kinds = (l: [ProfitKind, string][], always = false) => l.map(([k, label]): Line => ({ id: k, label, look: "line", values: sum((r) => r.kind === k) })).filter((x) => always || x.values.some(Boolean));
  const minus = (a: number[], b: number[]) => a.map((x, i) => x - b[i]);
  const income = new Set<ProfitKind>(INCOME.map(([k]) => k)), direct = new Set<ProfitKind>(DIRECT.map(([k]) => k));
  const named = (kind: ProfitKind) => [...new Set(columns.flatMap((c) => c.rows.filter((r) => r.kind === kind).map((r) => r.name ?? "")))].sort((a, b) => a.localeCompare(b, "id"))
    .map((name): Line => ({ id: `${kind}:${name}`, label: name, look: "line", values: sum((r) => r.kind === kind && (r.name ?? "") === name) }));
  const came = sum((r) => income.has(r.kind)), went = sum((r) => direct.has(r.kind)), rest = sum((r) => !income.has(r.kind) && !direct.has(r.kind));
  return [
    ...kinds(INCOME), { id: "income", label: "Total pendapatan", look: "sum", values: came },
    ...kinds(DIRECT), { id: "margin", label: "Sisa setelah bahan dan komisi", look: "sum", values: minus(came, went) },
    ...kinds(FIXED, true), ...named("category"), ...named("clinic"), ...named("account"), { id: "costs", label: "Total biaya tetap dan lain-lain", look: "sum", values: rest },
    { id: "profit", label: "Laba", look: "head", values: minus(minus(came, went), rest) },
  ];
}
export const profitOf = (rows: ProfitRow[]) => statement([{ id: "x", rows }]).at(-1)!.values[0];
/** Costs that are salary or rent by their name while their category says nothing: counted in the result, only not on their own line. Renting a machine is not rent. */
const BY_NAME = { salary: /\b(gaji|upah|payroll|thr)\b/i, rent: /^(?!.*\b(alat|mesin|laser|kendaraan|mobil)\b).*\b(sewa|kontrakan)\b/i };
export const unmarked = (rows: ProfitRow[]) => (["salary", "rent"] as const).flatMap((kind) => (rows.some((r) => r.kind === kind) ? []
  : [...new Set(rows.filter((r) => (r.kind === "category" || r.kind === "clinic") && r.amount > 0 && BY_NAME[kind].test(r.name ?? "")).map((r) => r.name!))].map((name) => ({ kind, name }))));
/** Gaji and Sewa that nobody recorded in a month in which the branch worked: its result looks better than it is. */
export const missing = (rows: ProfitRow[]) => (rows.some((r) => r.kind === "treatment" || r.kind === "product") ? (["salary", "rent"] as const).filter((k) => !rows.some((r) => r.kind === k) && !unmarked(rows).some((u) => u.kind === k)) : []);
