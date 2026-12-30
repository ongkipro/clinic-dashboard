// Requests that keep a patient or the cashier waiting (0675): which kinds, the order of the list of Persetujuan, the words, and what waits on one bill.
import type pg from "pg";

export const DESK_TYPES: readonly string[] = ["manual_discount", "invoice_void", "payment_method_correction", "payment_cancel", "refund_exception", "cash_shift_variance"];

const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" });
/** Somebody stands there now: a desk request of today (WIB, as the times of Persetujuan). An older one is work, not a person at the desk. */
export const atDesk = (type: string | undefined, requestedAt: Date, now: Date) => type !== undefined && DESK_TYPES.includes(type) && DAY.format(requestedAt) === DAY.format(now);

/** "Ditunggu di kasir, 6 menit"; null for another kind or an earlier day. */
export function waitingText(type: string, requestedAt: Date, now: Date): string | null {
  if (!atDesk(type, requestedAt, now)) return null;
  const minutes = Math.floor((+now - +requestedAt) / 60_000);
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  const since = minutes < 1 ? "baru saja" : [hours > 0 && `${hours} jam`, rest > 0 && `${rest} menit`].filter(Boolean).join(" ");
  return `${type === "cash_shift_variance" ? "Kasir menunggu untuk menutup shift" : "Ditunggu di kasir"}, ${since}`;
}

type Queued = { id: string; type?: string; requestedAt: Date };
/** The order of listInbox: who waits at the desk today first, then the longest wait. */
export const queueOrder = (a: Queued, b: Queued, now: Date) =>
  Number(atDesk(b.type, b.requestedAt, now)) - Number(atDesk(a.type, a.requestedAt, now)) || +a.requestedAt - +b.requestedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** One request that waits on a bill. `line` null: the bill itself (a cancellation). Id and time are null when the reader may not see the request of a colleague. */
export type Waiting = { approvalId: string | null; line: string | null; mine: boolean; requestedAt: Date | null; managerDecides: boolean };
export async function waitingOnBill(db: pg.ClientBase, invoiceId: string): Promise<Waiting[]> {
  const { rows } = await db.query<{ r: { approval_id: string | null; line: string | null; mine: boolean; requested_at: string | null; manager_decides: boolean }[] }>(`select kasir_waiting($1) as r`, [invoiceId]);
  return (rows[0]?.r ?? []).map((w) => ({ approvalId: w.approval_id, line: w.line, mine: w.mine, requestedAt: w.requested_at ? new Date(w.requested_at) : null, managerDecides: w.manager_decides }));
}
