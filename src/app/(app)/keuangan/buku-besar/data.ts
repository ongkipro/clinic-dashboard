// Jurnal & Buku Besar data (UX-22 ▸ Buku Besar; T-105). The database decides who reads (owner, finance, auditor) and what they see; every
// view carries the books' status (a preview until the owner starts the books: 0261).
import "server-only";
import type pg from "pg";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { accountLedger, type AccountLedger, type Entry, handoverExceptions, type HandoverExceptions, isCalendarDate, journal, type Journal, journalEntry, type LedgerBehind, ledgerBehind, type LedgerStatus, report, type Report } from "../../../../modules/accounting/ledger/ledger";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const READERS = new Set(["owner", "finance", "auditor"]);
export type Filters = { from: string; to: string; branch: string | null };
export type Search = Record<string, string | string[] | undefined>;
export const SIZE = 50; // lines on one page
export const pageOfSearch = (sp: Search) => (typeof sp.hal === "string" && /^[1-9]\d{0,5}$/.test(sp.hal) ? Number(sp.hal) : 1); // too high is the last page (0559)
export type NotOk = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "bad-period" } | { kind: "not-found" };

export const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
export function filters(sp: Record<string, string | string[] | undefined>): Filters {
  const s = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const t = today();
  let from = isCalendarDate(s("dari")) ? s("dari") : `${t.slice(0, 8)}01`;
  let to = isCalendarDate(s("sampai")) ? s("sampai") : t;
  if (to < from || (Date.parse(to) - Date.parse(from)) / 86_400_000 > 366) [from, to] = [`${t.slice(0, 8)}01`, t];
  return { from, to, branch: UUID.test(s("cabang")) ? s("cabang") : null };
}

type Reader = { role: string; ctx: RenderedContext };
// The frame of every page here: who reads, and what a refusal of the database becomes.
async function read<T extends object>(fn: (db: pg.PoolClient, activeBranch: string | null) => Promise<T>): Promise<NotOk | ({ kind: "ok" } & Reader & T)> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  try {
    return await withTenantContext(await appPool(), c, async (db) => ({ kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, ...(await fn(db, c.activeBranchId ?? null)) }));
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden", role: c.actingRole };
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { kind: "not-found" };
    if (e instanceof CommandError && e.code === "ERR_INVALID_INPUT") return { kind: "bad-period" };
    throw e;
  }
}
const branchList = async (db: pg.PoolClient) => (await db.query<{ id: string; name: string }>(`select id, name from branches order by code`)).rows;
export type AccountPage = { l: AccountLedger; branches: { id: string; name: string }[] };
export const loadAccount = (account: string, f: Filters, page: number) => read<AccountPage>(async (db, active) => ({
  l: await accountLedger(db, { account, from: f.from, to: f.to, branchId: f.branch ?? active, page, size: SIZE }), branches: await branchList(db),
}));
export type EntryPage = { status: LedgerStatus; entry: Entry; branches: { id: string; name: string }[] };
export const loadEntry = (id: string) => (UUID.test(id)
  ? read<EntryPage>(async (db) => ({ ...(await journalEntry(db, id)), branches: await branchList(db) }))
  : Promise.resolve({ kind: "not-found" as const }));

export type BooksPage = { behind: LedgerBehind | null; r: Report; j: Journal; hx: HandoverExceptions; branches: { id: string; name: string }[] };
export const loadBukuBesar = (f: Filters, list: { page: number; manual: boolean } = { page: 1, manual: false }) => read<BooksPage>(async (db, active) => {
  const period = { from: f.from, to: f.to, branchId: f.branch ?? active }; // the header's branch until the page picks another
  return { r: await report(db, period), j: await journal(db, { ...period, ...list, size: SIZE }), hx: await handoverExceptions(db, period), behind: await ledgerBehind(db, f.to), branches: await branchList(db) };
});
