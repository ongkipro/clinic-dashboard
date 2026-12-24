// The official start of the books (0261, P12; rulebook 77): finance prepares one opening entry from the detailed lists, the accountant approves the
// posting map and that entry, and only then the owner starts the books from the first day of a month, once. The database decides every step; nothing
// starts by itself. Amounts are integer rupiah, debit positive.
import type pg from "pg";
import { type Json, runCommand } from "../../../lib/command";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import { type AccountClass, call, isCalendarDate, LedgerError, type LedgerStatus } from "../ledger/ledger";

export const START_BLOCKS = ["start_date", "period_locked", "old_map", "postings_waiting", "lists_differ", "map_unsigned", "no_opening", "opening_changed", "opening_unsigned"] as const;
export type StartBlock = (typeof START_BLOCKS)[number];
export type LedgerStart = {
  role: string; status: LedgerStatus; starts_on: string; block: StartBlock | null; map_signed: boolean; opening_signed: boolean; waiting: number;
  differences: { account: string; label: string; journal: number; detail: number }[];
  lines: { account: string; label: string; class: AccountClass; branch_id: string | null; amount: number; own: boolean }[];
  accounts: { key: string; label: string; class: AccountClass }[];
  draft: { id: string; starts_on: string; source_note: string; prepared_at: string; by: string | null } | null;
  activated: { at: string; by: string | null } | null;
};
const num = (v: unknown) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new RangeError("unsafe integer money amount");
  return n;
};

export async function ledgerStart(db: pg.ClientBase, startsOn?: string | null): Promise<LedgerStart> {
  if (startsOn && !isCalendarDate(startsOn)) throw new LedgerError("ERR_INVALID_INPUT", "start_date");
  const x = (await call(() => db.query<{ r: LedgerStart }>(`select ledger_start_get($1::date) as r`, [startsOn ?? null]))).rows[0].r;
  return {
    ...x, waiting: num(x.waiting), accounts: x.accounts ?? [],
    differences: x.differences.map((d) => ({ ...d, journal: num(d.journal), detail: num(d.detail) })),
    lines: x.lines.map((l) => ({ ...l, amount: num(l.amount) })),
  };
}

export async function saveOpening(db: pg.ClientBase, key: string, o: { startsOn: string; source: string; lines: { account: string; branchId?: string | null; amount: number }[] }) {
  if (!isCalendarDate(o.startsOn)) throw new LedgerError("ERR_INVALID_INPUT", "start_date");
  const p: Record<string, Json> = { starts_on: o.startsOn, source: o.source, lines: o.lines.map((l): Json => ({ account: l.account, branch_id: l.branchId ?? null, amount: l.amount })) };
  const out = await call(() => runCommand<string>(db, { command: "ledger_opening_save", key, body: p },
    async (c) => (await c.query(`select ledger_opening_save($1, $2::jsonb) as r`, [key, JSON.stringify(p)])).rows[0].r as string));
  if (!out.ok) throw out.error;
  return { draftId: out.result, replayed: out.replayed };
}

export async function activateLedger(db: pg.ClientBase, key: string, draftId: string) {
  await assertProductionGoLive(db);
  const out = await call(() => runCommand<string>(db, { command: "ledger_activate", key, body: { draft_id: draftId } },
    async (c) => (await c.query(`select ledger_activate($1, $2) as r`, [key, draftId])).rows[0].r as string));
  if (!out.ok) throw out.error;
  return { activationId: out.result, replayed: out.replayed };
}
