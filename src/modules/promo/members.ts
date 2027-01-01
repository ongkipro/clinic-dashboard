// Program Member (MF-5, 0517): levels with a deposit, a percent, days and treatments; Jadi Member is an Isi Saldo that opens a period. The percent is a promo code of the level
// that only its members can use, so Kasir offers it like any other code. Off until the owner makes a level.
import type pg from "pg";
import { type Json, runCommand } from "../../lib/command";
import { call } from "../cashier/kasir/kasir";
import type { TopUp } from "../packages/packages";
import { assertProductionGoLive } from "../vendor/profile/profile";

export type MemberLevel = { id: string; name: string; deposit: number; days: number; percent: number; active: boolean; /** empty: every treatment */ items: string[] };
export type MemberLevelRow = MemberLevel & { created_at: string; members: number; /** end within 14 days without a next period */ ending: number; joined: number; discount: number };
export type MemberPeriod = {
  id: string; level_id: string; name: string; percent: number; deposit: number; starts_on: string; ends_on: string; ended_at: string | null; ended_cause: "cash_out" | "replaced" | null;
  receipt_id: string; branch: string; state: "now" | "next" | "over" | "ended";
};
export type PatientMember = { today: string; levels: MemberLevel[]; /** newest first */ periods: MemberPeriod[] };

export const memberLevels = (db: pg.ClientBase) => call(async () => (await db.query(`select member_levels_list() as r`)).rows[0].r as MemberLevelRow[]);
export const patientMember = (db: pg.ClientBase, patientId: string) => call(async () => (await db.query(`select patient_member($1) as r`, [patientId])).rows[0].r as PatientMember);

async function command<T extends Json>(db: pg.ClientBase, name: string, key: string, body: Json, sql: string, args: unknown[]) {
  const out = await call(() => runCommand<{ r: Json }>(db, { command: name, key, body }, async (c) => ({ r: (await c.query(sql, args)).rows[0].r as T })));
  if (!out.ok) throw out.error;
  return { result: out.result.r as T, replayed: out.replayed };
}
export type NewLevel = { name: string; deposit: number; percent: number; days: number; itemIds: string[] };
export const createLevel = async (db: pg.ClientBase, key: string, l: NewLevel) => {
  const p = { name: l.name, deposit: l.deposit, percent: l.percent, days: l.days, item_ids: l.itemIds };
  return (await command<string>(db, "member_level_create", key, p, `select member_level_create($1, $2::jsonb) as r`, [key, JSON.stringify(p)])).result;
};
export const endLevel = (db: pg.ClientBase, levelId: string) => call(async () => { await db.query(`select member_level_end($1)`, [levelId]); });

export type Joined = { receipt_id: string; number: string; change: number; starts_on: string; ends_on: string };
export async function joinMember(db: pg.ClientBase, key: string, patientId: string, branchId: string | null, levelId: string, t: TopUp) {
  await assertProductionGoLive(db);
  const p: Record<string, Json> = { method: t.method, amount: t.amount, ...(t.cashTendered !== undefined ? { cash_tendered: t.cashTendered } : {}), ...(t.details ? { details: t.details } : {}) };
  const out = await command<Joined>(db, "member_join", key, { patient_id: patientId, branch_id: branchId, level_id: levelId, top_up: p }, `select member_join($1, $2, $3, $4, $5::jsonb) as r`,
    [key, patientId, branchId, levelId, JSON.stringify(p)]);
  return { ...out.result, replayed: out.replayed };
}
