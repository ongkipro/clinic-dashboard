// Accounting step 2 (PR-26, A-01, A-02; T-105, migration 0123): the general ledger readers and the finance commands. Statements are generic
// by account class and NOT SAK-labelled (Panel 2 G2); every view carries the books' status — a preview until the owner started them
// (0261, start/start.ts: from the first day of a month, with a signed opening entry); journal export is refused unless the posting map version is signed AND the books
// are activated (fail-closed). Amounts are integer rupiah.
import type pg from "pg";
import { CommandError, runCommand, type Json } from "../../../lib/command";
import { logFailure } from "../../../lib/log";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import type { HANDOVER_CAUSES } from "../postings/schema";
import { csvCell } from "../subledgers/subledgers";
import { refusals } from "../../refusals";

export class LedgerError extends CommandError {}
const KNOWN = new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_PERIOD_LOCKED", "ERR_GATE_CLOSED", "ERR_IDEMPOTENCY_CONFLICT", "ERR_NOT_AVAILABLE", "ERR_POSTING_INCOMPLETE"]);
export const { call } = refusals(LedgerError, KNOWN);

export const ACCOUNT_CLASSES = ["asset", "liability", "equity", "revenue", "expense"] as const;
export type AccountClass = (typeof ACCOUNT_CLASSES)[number];
export type LedgerStatus = { state: "preview" | "active"; map_version: string; map_signed: boolean; activated: boolean; starts_on?: string | null; locked_periods: string[] };
export type TbRow = { key: string; label: string; class: AccountClass; opening: number; debit: number; credit: number; closing: number };
export type Report = {
  status: LedgerStatus; from: string; to: string; official?: boolean; branch_id: string | null; trial_balance: TbRow[];
  income: { key: string; label: string; class: AccountClass; amount: number }[]; net_income: number;
  balance_sheet: { key: string; label: string; class: AccountClass; amount: number }[]; retained: number;
  cash_flow: Partial<Record<AccountClass, number>>; balanced: boolean;
};
export type JournalLine = { account: string; label: string; branch_id: string | null; debit: number; credit: number };
export type Entry = {
  id: string; kind: "auto" | "manual" | "reversal"; event: string; business_date: string; period: string; original_period: string;
  map_version: string | null; memo: string | null; posted_at: string; official?: boolean; reverses_entry_id: string | null; lines: JournalLine[];
  // 0559: who wrote it, its counter entry, the document behind it, and whether finance may still turn it back
  booked_on: string; posted_by: string | null; opening: boolean; reversed_by: string | null; reversed_on: string | null; reversible: boolean; document: LedgerDocument | null;
};
// What an entry comes from (ledger_document): a number and the record to open; id null = a number without a page of its own. No patient name.
export type LedgerDocument = {
  kind: "receipt" | "invoice" | "refund" | "receivable" | "expense" | "goods_receipt" | "supplier_invoice" | "transfer" | "stock_count" | "payout_batch" | "shift" | "settlement" | "cash_move";
  id: string | null; number: string | null;
};
export type Account = { key: string; label: string; class: AccountClass };
export type Journal = { status: LedgerStatus; total: number; page: number; pages: number; entries: Entry[]; accounts: Account[] };
export type AccountRow = {
  id: string; entry_id: string; day: string; business_date: string; kind: Entry["kind"]; event: string; memo: string | null; branch_id: string | null;
  debit: number; credit: number; balance: number; reverses_entry_id: string | null; document: LedgerDocument | null;
};
export type AccountLedger = {
  status: LedgerStatus; official: boolean; from: string; to: string; branch_id: string | null; account: Account;
  opening: number; debit: number; credit: number; closing: number; total: number; page: number; pages: number; rows: AccountRow[]; accounts: Account[];
};

const num = (v: unknown) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new RangeError("unsafe integer money amount");
  return n;
};
const normalizeReport = (r: Report): Report => ({
  ...r,
  trial_balance: r.trial_balance.map((x) => ({ ...x, opening: num(x.opening), debit: num(x.debit), credit: num(x.credit), closing: num(x.closing) })),
  income: r.income.map((x) => ({ ...x, amount: num(x.amount) })),
  balance_sheet: r.balance_sheet.map((x) => ({ ...x, amount: num(x.amount) })),
  net_income: num(r.net_income), retained: num(r.retained),
  cash_flow: Object.fromEntries(Object.entries(r.cash_flow).map(([k, v]) => [k, num(v)])),
});

export const isCalendarDate = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || s.startsWith("0000")) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

export async function report(db: pg.ClientBase, o: { from: string; to: string; branchId?: string | null }): Promise<Report> {
  if (!isCalendarDate(o.from) || !isCalendarDate(o.to)) throw new LedgerError("ERR_INVALID_INPUT", "period");
  const r = await call(() => db.query<{ r: Report }>(`select ledger_report($1::date, $2::date, $3) as r`, [o.from, o.to, o.branchId ?? null]));
  return normalizeReport(r.rows[0].r);
}

// What the books still miss up to a day (0626), over all branches: every posting that waits, and of those the ones that failed too often and are never tried
// again (only `pnpm events:retry`, 0463, brings them back). Null when it could not be read: say so, never "nothing waits". Leaves the transaction usable.
export type LedgerBehind = { waiting: number; stuck: number; stuckEvents: string[] };
export async function ledgerBehind(db: pg.ClientBase, through: string | null): Promise<LedgerBehind | null> {
  await db.query("savepoint ledger_behind");
  try {
    const r = (await db.query<{ r: { waiting: number; stuck: number; stuck_events: string[] } }>(`select ledger_behind($1::date) as r`, [through])).rows[0].r;
    await db.query("release savepoint ledger_behind");
    return { waiting: num(r.waiting), stuck: num(r.stuck), stuckEvents: r.stuck_events };
  } catch (e) {
    await db.query("rollback to savepoint ledger_behind");
    logFailure("ledger_behind: reader failed", e);
    return null;
  }
}

// "Selisih penyerahan produk" (T-105 G-Q4 U1–U4, Panel 2 decision; drizzle/0124 ledger_handover_exceptions): handed visit selection
// products with no exact live invoice-line link, hand-over day in the period, link state as of now. Counts only; an exception, not a fix.
export type HandoverExceptions = { from: string; to: string; branch_id: string | null; as_of: string; fractional: number; unlinked: number };
export async function handoverExceptions(db: pg.ClientBase, o: { from: string; to: string; branchId?: string | null }): Promise<HandoverExceptions> {
  if (!isCalendarDate(o.from) || !isCalendarDate(o.to)) throw new LedgerError("ERR_INVALID_INPUT", "period");
  const r = await call(() => db.query<{ r: HandoverExceptions }>(`select ledger_handover_exceptions($1::date, $2::date, $3) as r`, [o.from, o.to, o.branchId ?? null]));
  const x = r.rows[0].r;
  return { ...x, fractional: Number(x.fractional), unlinked: Number(x.unlinked) };
}

// 0256 (rulebook 88): the list behind the count, and finance's one settlement of a product handed over without a bill. No patient name.
export type HandoverCause = (typeof HANDOVER_CAUSES)[number];
export type HandoverList = {
  can_settle: boolean;
  open: { dispensing_id: string; branch_id: string; handed_at: string; name: string; quantity: number; fractional: boolean; cost: number; waiting: boolean; visit_open: boolean;
    lines: { line_id: string; number: string; issued_at: string; quantity: number }[] }[];
  settled: { dispensing_id: string; branch_id: string; handed_at: string; name: string; quantity: number; cost: number; cause: HandoverCause; note: string; settled_at: string; by: string | null; number: string | null }[];
};
export async function handoverList(db: pg.ClientBase, o: { from: string; to: string; branchId?: string | null }): Promise<HandoverList> {
  if (!isCalendarDate(o.from) || !isCalendarDate(o.to)) throw new LedgerError("ERR_INVALID_INPUT", "period");
  const x = (await call(() => db.query<{ r: HandoverList }>(`select ledger_handover_list($1::date, $2::date, $3) as r`, [o.from, o.to, o.branchId ?? null]))).rows[0].r;
  return { ...x, open: x.open.map((h) => ({ ...h, cost: num(h.cost) })), settled: x.settled.map((h) => ({ ...h, cost: num(h.cost) })) };
}
export async function settleHandover(db: pg.ClientBase, key: string, s: { dispensingId: string; cause: HandoverCause; note: string; lineId?: string | null }) {
  await assertProductionGoLive(db);
  const body: Record<string, Json> = { dispensing_id: s.dispensingId, cause: s.cause, note: s.note, line_id: s.lineId ?? null };
  const out = await call(() => runCommand<{ settlement_id: string; approval_id: string | null; state: "posted" | "pending" }>(db, { command: "handover_settle", key, body },
    async (c) => (await c.query(`select handover_settle($1, $2, $3, $4, $5) as r`, [key, s.dispensingId, s.cause, s.note, s.lineId ?? null])).rows[0].r));
  if (!out.ok) throw out.error;
  return { settlementId: out.result.settlement_id, approvalId: out.result.approval_id, state: out.result.state, replayed: out.replayed };
}

const normalizeEntry = (e: Entry): Entry => ({ ...e, lines: e.lines.map((l) => ({ ...l, debit: num(l.debit), credit: num(l.credit) })) });
/** The journal of a period, newest first, one page at a time. manual: only what a person wrote. A page past the end is the last one. */
export async function journal(db: pg.ClientBase, o: { from: string; to: string; branchId?: string | null; manual?: boolean; page?: number; size?: number }): Promise<Journal> {
  if (!isCalendarDate(o.from) || !isCalendarDate(o.to)) throw new LedgerError("ERR_INVALID_INPUT", "period");
  const r = await call(() => db.query<{ r: Journal }>(`select ledger_entries($1::date, $2::date, $3, $4, $5, $6) as r`, [o.from, o.to, o.branchId ?? null, o.manual ?? false, o.page ?? 1, o.size ?? 200]));
  const j = r.rows[0].r;
  return { ...j, entries: j.entries.map(normalizeEntry) };
}
export async function journalEntry(db: pg.ClientBase, id: string): Promise<{ status: LedgerStatus; entry: Entry }> {
  const r = (await call(() => db.query<{ r: { status: LedgerStatus; entry: Entry } }>(`select ledger_entry($1) as r`, [id]))).rows[0].r;
  return { ...r, entry: normalizeEntry(r.entry) };
}

/** One account in a period, oldest first with the balance after each line (debit minus credit, as the trial balance). Its totals are the
 *  account's row of `report` for the same period and branch. */
export async function accountLedger(db: pg.ClientBase, o: { account: string; from: string; to: string; branchId?: string | null; page?: number; size?: number }): Promise<AccountLedger> {
  if (!isCalendarDate(o.from) || !isCalendarDate(o.to)) throw new LedgerError("ERR_INVALID_INPUT", "period");
  const r = (await call(() => db.query<{ r: AccountLedger }>(`select ledger_account_rows($1, $2::date, $3::date, $4, $5, $6) as r`, [o.account, o.from, o.to, o.branchId ?? null, o.page ?? 1, o.size ?? 50]))).rows[0].r;
  return { ...r, opening: num(r.opening), debit: num(r.debit), credit: num(r.credit), closing: num(r.closing),
    rows: r.rows.map((x) => ({ ...x, debit: num(x.debit), credit: num(x.credit), balance: num(x.balance) })) };
}

export type ManualLine = { account: string; branchId?: string | null; debit?: number; credit?: number };
export async function postManual(db: pg.ClientBase, key: string, m: { date: string; memo: string; lines: ManualLine[]; opening?: boolean }) {
  await assertProductionGoLive(db);
  if (!isCalendarDate(m.date)) throw new LedgerError("ERR_INVALID_INPUT", "date");
  const p: Record<string, Json> = {
    date: m.date, memo: m.memo, ...(m.opening ? { opening: true } : {}),
    lines: m.lines.map((l): Json => ({ account: l.account, ...(l.branchId ? { branch_id: l.branchId } : {}), debit: l.debit ?? 0, credit: l.credit ?? 0 })),
  };
  const out = await call(() => runCommand<string>(db, { command: "ledger_manual_post", key, body: p },
    async (c) => (await c.query(`select ledger_manual_post($1, $2::jsonb) as r`, [key, JSON.stringify(p)])).rows[0].r as string));
  if (!out.ok) throw out.error;
  return { entryId: out.result, replayed: out.replayed };
}

// Balik Jurnal (0559): the counter entry of a manual journal; both stay. Finance, once per journal, in an open month.
export async function reverseManual(db: pg.ClientBase, key: string, v: { entryId: string; date: string; memo: string }) {
  await assertProductionGoLive(db);
  if (!isCalendarDate(v.date)) throw new LedgerError("ERR_INVALID_INPUT", "reversal_date");
  const out = await call(() => runCommand<string>(db, { command: "ledger_manual_reverse", key, body: { entry_id: v.entryId, date: v.date, memo: v.memo } },
    async (c) => (await c.query(`select ledger_manual_reverse($1, $2, $3::date, $4) as r`, [key, v.entryId, v.date, v.memo])).rows[0].r as string));
  if (!out.ok) throw out.error;
  return { entryId: out.result, replayed: out.replayed };
}

export async function lockPeriod(db: pg.ClientBase, key: string, period: string) {
  const out = await call(() => runCommand<string>(db, { command: "ledger_period_lock", key, body: { period } },
    async (c) => (await c.query(`select ledger_period_lock($1, $2) as r`, [key, period])).rows[0].r as string));
  if (!out.ok) throw out.error;
  return { periodId: out.result, replayed: out.replayed };
}

// CSV journal export (11 :156: date, branch, account, debit, credit, reference): refused by the database unless signed AND activated. A
// refusal is returned, not thrown, so the caller's transaction commits the denied audit row with it. The date is the booked date, as in
// Jurnal and the reports (a late fact of a locked month: the period it was booked in); the last column is the fact's own date.
// nomor_akun (MF-9): the number of the clinic's bookkeeper, empty while nobody gave one.
export type ExportResult = { ok: true; csv: string; rows: number; debit: number } | { ok: false; refused: "posting_map_unsigned" | "ledger_not_activated" | "posting_incomplete" };
export async function exportJournal(db: pg.ClientBase, o: { from: string; to: string }): Promise<ExportResult> {
  if (!isCalendarDate(o.from) || !isCalendarDate(o.to)) throw new LedgerError("ERR_INVALID_INPUT", "period");
  type Row = { date: string; business_date: string; branch: string | null; account: string; debit: number; credit: number; reference: string };
  const r = await call(() => db.query<{ r: { refused?: "posting_map_unsigned" | "ledger_not_activated" | "posting_incomplete"; rows?: Row[] } }>(
    `select ledger_journal_export($1::date, $2::date) as r`, [o.from, o.to]));
  const out = r.rows[0].r;
  // the database refuses (and audits the refusal) unless the map version is signed AND the books are activated
  if (out.refused) return { ok: false, refused: out.refused };
  const lines = out.rows ?? [];
  const numbers = new Map((await call(() => db.query<{ r: { key: string; number: string | null }[] }>(`select ledger_account_numbers_get($1::date, $2::date) as r`, [o.from, o.to]))).rows[0].r.map((n) => [n.key, n.number]));
  const rows = [["tanggal", "cabang", "akun", "debit", "kredit", "referensi", "tanggal_transaksi", "nomor_akun"], ...lines.map((x) => [x.date, x.branch, x.account, String(x.debit), String(x.credit), x.reference, x.business_date, numbers.get(x.account) ?? ""])];
  return { ok: true, csv: "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n", rows: lines.length, debit: lines.reduce((n, x) => n + Number(x.debit), 0) };
}
