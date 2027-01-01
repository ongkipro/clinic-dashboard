// EDC machines, QRIS stickers and the providers that pay out later (MF-7, 0538). A machine stands beside the money: it changes no amount, and without one everything works as before.
import type pg from "pg";
import type { Json } from "../../../lib/command";
import { refusals } from "../../refusals";
import { ShiftError } from "../shifts/shifts";
import type { Machine, MachineKind, OpenDay } from "./model";

const { call, command } = refusals(ShiftError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT"]));
export const paymentMachines = (db: pg.ClientBase, branchId: string | null = null) =>
  call(async () => (await db.query(`select payment_machines_list($1) as r`, [branchId])).rows[0].r as Machine[]);
export type MachineTerms = { usualDays: number | null; feePercent: number | null };
const terms = (t: MachineTerms) => ({ usual_days: t.usualDays, fee_percent: t.feePercent });
export async function addMachine(db: pg.ClientBase, key: string, m: { kind: MachineKind; branchId: string | null; name: string; bank: string | null } & MachineTerms) {
  const p: Record<string, Json> = { kind: m.kind, name: m.name, ...(m.branchId ? { branch_id: m.branchId } : {}), ...(m.bank ? { bank: m.bank } : {}), ...terms(m) };
  return (await command<string>(db, "payment_machine_add", key, p, `select payment_machine_add($1, $2::jsonb) as r`, [key, JSON.stringify(p)])).result;
}
export const setMachine = (db: pg.ClientBase, id: string, t: Partial<MachineTerms> & { active?: boolean }) => {
  const p = { ...(t.usualDays !== undefined ? { usual_days: t.usualDays } : {}), ...(t.feePercent !== undefined ? { fee_percent: t.feePercent } : {}), ...(t.active !== undefined ? { active: t.active } : {}) };
  return call(async () => { await db.query(`select payment_machine_set($1, $2::jsonb)`, [id, JSON.stringify(p)]); });
};

/** The machine of each payment of a receipt, in the transaction that made it or later. An empty choice is no choice; the same one again changes nothing. */
export async function chooseMachines(db: pg.ClientBase, receiptId: string, rows: { seq: number; machine: string }[]) {
  const p = rows.filter((r) => r.machine).map((r) => ({ seq: r.seq, machine_id: r.machine }));
  if (p.length) await call(() => db.query(`select payment_machine_choose($1, $2::jsonb)`, [receiptId, JSON.stringify(p)]));
}
/** The machines of a payment that was taken just now, in its transaction. A repeat of the command leaves the first answer as it is, also after the shift is closed; changing a machine is chooseMachines. */
export async function takenOnMachines(db: pg.ClientBase, paid: { receipt_id: string; replayed: boolean }, rows: { seq: number; machine: string }[]) {
  if (!paid.replayed) await chooseMachines(db, paid.receipt_id, rows);
}
export type ShiftMachine = {
  id: string; kind: "edc" | "qris"; name: string; bank: string | null; active: boolean; payments: number; amount: number;
  others: number; // the same machine on the same day in other shifts
  slip: { total: number; expected: number; reason: string | null; at: string; by: string } | null;
};
export type ShiftMachines = {
  can_note: boolean; can_choose: boolean; machines: ShiftMachine[];
  unnamed: { receipt_id: string; seq: number; method: "edc" | "qris_manual"; amount: number; at: string; bank: string | null; number: string }[]; // paid by a machine, but not said which
};
export const shiftMachines = (db: pg.ClientBase, shiftId: string) => call(async () => (await db.query(`select shift_machines($1) as r`, [shiftId])).rows[0].r as ShiftMachines);
export async function saveSlips(db: pg.ClientBase, key: string, shiftId: string, rows: { machineId: string; total: number; reason: string }[]) {
  const p = rows.map((r) => ({ machine_id: r.machineId, slip_total: r.total, ...(r.reason ? { reason: r.reason } : {}) }));
  return (await command<number>(db, "shift_machine_slips_save", key, { shift_id: shiftId, slips: p }, `select shift_machine_slips_save($1, $2, $3::jsonb) as r`, [key, shiftId, JSON.stringify(p)])).result;
}
// missing: shifts that took money on it and noted no slip
export type DayMachine = { name: string; kind: "edc" | "qris"; amount: number; n: number; difference: number | null; missing: number };
export const dayMachines = (db: pg.ClientBase, branchId: string, day: string) => call(async () => (await db.query(`select branch_day_machines($1, $2::date) as r`, [branchId, day])).rows[0].r as DayMachine[]);

export const openDays = (db: pg.ClientBase, branchId: string | null) => call(async () => (await db.query(`select clearing_open_days($1) as r`, [branchId])).rows[0].r as OpenDay[]);
/** The machine of each payout of these. */
export const payoutMachines = async (db: pg.ClientBase, settlementIds: string[]) =>
  new Map((settlementIds.length === 0 ? [] : (await db.query<{ settlement_id: string; machine_id: string }>(`select settlement_id, machine_id from gateway_settlement_machines where settlement_id = any($1::uuid[])`, [settlementIds])).rows)
    .map((r) => [r.settlement_id, r.machine_id]));
