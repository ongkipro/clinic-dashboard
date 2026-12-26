// Tutup Bulan (0286, 0287, GAPS N10 point 4): what is still open for a month that is over, before finance locks it. The database gathers the figures from the readers of
// the pages behind them (finance and the owner); the lock itself is lockPeriod in ../ledger/ledger.ts. Integer rupiah; no patient in it.
import type pg from "pg";
import type { BatchState } from "../../commission/commission";
import { call, LedgerError, type LedgerStatus } from "../ledger/ledger";
import type { SettlementMethod } from "../subledgers/subledgers";

export type CloseCheck = {
  role: string; period: string; today: string; running: boolean; // running: the month is not over, so it can be looked at and not locked (0585)
  status: LedgerStatus; blockers: ("open_shifts" | "postings_waiting")[];
  before_start: boolean; // before the official books began: closed already
  locked: { at: string; by: string | null } | null;
  waiting: number; import_waiting: boolean;
  stuck?: number; // of `waiting`: never tried again (ledger_behind, read beside it)
  shifts: { id: string; branch: string; cashier: string; state: "open" | "pending_approval" | "recount"; day: string }[];
  petty: { branch_id: string; branch: string; day: string }[];
  payouts: { branch: string; method: SettlementMethod; amount: number; listed: number }[]; // listed: what Mutasi Pembayaran shows, payments after the month included
  receipts: { branch_id: string; branch: string; count: number; amount: number; listed: number }[]; // listed: all of them on Utang Pemasok
  batches: { id: string; period: string; state: Exclude<BatchState, "paid">; net_payable: number; pay_on: string | null }[];
  unbatched: number; unbatched_listed: number; // commission in no batch while the month has none, and what Rekap Komisi shows, later months included
  handovers: number;
  bank: { accounts: number; missing: number; difference: number | null };
};
const num = (v: unknown) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new RangeError("unsafe integer money amount");
  return n;
};
export const isPeriod = (s: string) => /^2\d{3}-(0[1-9]|1[0-2])$/.test(s);

export async function closeCheck(db: pg.ClientBase, period: string): Promise<CloseCheck> {
  if (!isPeriod(period)) throw new LedgerError("ERR_INVALID_INPUT", "period");
  const x = (await call(() => db.query<{ r: CloseCheck }>(`select ledger_close_check($1) as r`, [period]))).rows[0].r;
  return {
    ...x, waiting: num(x.waiting), unbatched: num(x.unbatched), unbatched_listed: num(x.unbatched_listed), handovers: num(x.handovers),
    payouts: x.payouts.map((p) => ({ ...p, amount: num(p.amount), listed: num(p.listed) })),
    receipts: x.receipts.map((r) => ({ ...r, count: num(r.count), amount: num(r.amount), listed: num(r.listed) })),
    batches: x.batches.map((b) => ({ ...b, net_payable: num(b.net_payable) })),
    bank: { accounts: num(x.bank.accounts), missing: num(x.bank.missing), difference: x.bank.difference === null ? null : num(x.bank.difference) },
  };
}
