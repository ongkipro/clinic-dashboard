// 0677 on a database that is full and in use: every float of before gets its fate once. It goes on in the shift the rows named, or in the next shift that had begun
// before the money was divided (0296 only inferred that one); a float that no shift holds waits. A shift the former app is just opening is not missed. Rows are
// written without their guards, as history. DRAWER_BULK=60000 times it on that many older shifts. Synthetic data (MIG-2).
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import type pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { migrationsUpTo } from "./migrations-up-to";

let h: Harness; let url = ""; let pool: pg.Pool; const dirs: string[] = [];
const T = randomUUID(); const B = randomUUID();
const at = (hour: number) => new Date(Date.UTC(2026, 11, 26, hour)).toISOString();
beforeAll(async () => {
  dirs.push(migrationsUpTo("0676_doctor_in_the_room"), migrationsUpTo("0677_drawer_choice"));
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: dirs[0] }); } });
  pool = testPool({ connectionString: url, max: 3 });
}, 600_000);
afterAll(async () => { await pool?.end(); await h?.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

/** Rows as the former version left them: no trigger and no foreign key asks. */
async function history(fn: (c: pg.PoolClient) => Promise<void>) {
  const c = await pool.connect(); const tables = ["cash_shifts", "cash_shift_counts", "cash_shift_handovers"];
  try {
    await c.query("begin"); await c.query("set local session_replication_role = replica");
    for (const t of tables) await c.query(`alter table ${t} disable trigger user`);
    await fn(c);
    for (const { t, g } of (await c.query(`select tgrelid::regclass::text t, tgname g from pg_trigger where tgrelid = any($1::regclass[]) and not tgisinternal`, [tables])).rows) await c.query(`alter table ${t} enable always trigger ${g}`);
    await c.query("commit");
  } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
}
const shift = (c: pg.PoolClient, who: string, from: number, to: number | null, o: { float?: string; counts?: number[]; recount?: boolean; typed?: number } = {}) => {
  const id = randomUUID();
  return c.query(`insert into cash_shifts (id, tenant_id, branch_id, cashier_id, cashier_role, state, opening_float, auto_opened, open_key, opened_by, opened_as, opened_at, closed_at, settled_at, float_from)
      values ($1, $2, $3, $4, 'fo_cashier', $5, $10, false, $6, $4, 'fo_cashier', $7, $8, case when $5 = 'closed' then $8::timestamptz end, $9)`, [id, T, B, who, to === null ? "open" : o.recount ? "recount" : "closed", randomUUID(), at(from), to === null ? null : at(to), o.float ?? null, o.typed ?? 0])
    .then(async () => { for (const [i, n] of (to === null ? [] : o.counts ?? [100]).entries())
      await c.query(`insert into cash_shift_counts (id, tenant_id, branch_id, shift_id, seq, counted_cash, expected_cash, threshold, command_key, counted_by, counted_as, counted_at) values (gen_random_uuid(), $1, $2, $3, $4, $5, $5, 50000, $6, $7, 'fo_cashier', $8)`, [T, B, id, i + 1, n, randomUUID(), who, at(to!)]); return id; });
};
const divided = async (c: pg.PoolClient, s: string, hour: number, left: number, into: string | null = null, counted = 100) => (await c.query(
  `insert into cash_shift_handovers (tenant_id, branch_id, shift_id, count_id, counted, float_left, to_bank, to_petty, received_by, into_shift_id, command_key, handed_by, handed_as, handed_at)
   select tenant_id, branch_id, shift_id, id, $6::bigint, $2::bigint, $6::bigint - $2::bigint, 0, counted_by, $3, $4, counted_by, 'fo_cashier', $5 from cash_shift_counts where shift_id = $1 order by seq desc limit 1 returning id`, [s, left, into, randomUUID(), at(hour), counted])).rows[0].id as string;

it("each float of before goes on in one shift or waits, once, also with the former app at work", async () => {
  const goes: Record<string, [string, string]> = {}; const waits: Record<string, string> = {}; const none: Record<string, string> = {}; const base: Record<string, [string, number]> = {};
  await history(async (c) => {
    await c.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Laci Sintetis', 'emkm')`, [T]);
    await c.query(`insert into branches (id, tenant_id, code, name, timezone) values ($1, $2, 'LB', 'LB', 'Asia/Jakarta')`, [B, T]);
    const p = () => randomUUID();
    let who = p(); let a = await shift(c, who, 1, 2); let f = await divided(c, a, 3, 100);
    goes["taken at the opening"] = [a, await shift(c, who, 4, 5, { float: f })];
    who = p(); a = await shift(c, who, 1, 2); let b = await shift(c, who, 3, null); await divided(c, a, 4, 100, b);
    goes["divided late into the open next one"] = [a, b];
    who = p(); a = await shift(c, who, 1, 2); b = await shift(c, who, 3, 4); await divided(c, a, 5, 100);
    goes["divided after the next one was counted"] = [a, b];
    who = p(); a = await shift(c, who, 1, 2); goes["not divided yet, the next one is open"] = [a, await shift(c, who, 3, null)];
    who = p(); a = await shift(c, who, 1, 2, { counts: [0], recount: true }); goes["counted as nothing, still to be counted again"] = [a, await shift(c, who, 3, null)];
    who = p(); a = await shift(c, who, 1, 2, { counts: [100, 0] }); goes["counted again as nothing"] = [a, await shift(c, who, 3, null)];
    who = p(); a = await shift(c, who, 1, 2); await divided(c, a, 3, 0); await shift(c, who, 4, null); none["nothing was left"] = a;
    who = p(); const other = await shift(c, p(), 1, 2); f = await divided(c, other, 3, 100);
    a = await shift(c, who, 1, 4); b = await shift(c, who, 5, 6, { float: f }); await divided(c, a, 7, 100);
    goes["taken by a colleague"] = [other, b]; waits["divided while the next one goes on with another float"] = a;
    who = p(); a = await shift(c, who, 1, 2); await divided(c, a, 3, 100); waits["nobody opened since"] = a;
    who = p(); a = await shift(c, who, 1, 2); await divided(c, a, 3, 100); await shift(c, who, 4, 5); waits["passed over by the next one"] = a;
    // counted as nothing and divided after the next one had begun: what was typed there stays its opening money; an emptied drawer that is gone on with is P13
    who = p(); a = await shift(c, who, 1, 2, { counts: [0] }); b = await shift(c, who, 3, null, { typed: 200_000 }); await divided(c, a, 4, 0, b, 0); base["counted as nothing, divided late"] = [b, 200_000];
    who = p(); a = await shift(c, who, 1, 2); b = await shift(c, who, 3, null, { typed: 200_000 }); await divided(c, a, 4, 0, b); base["all of it to the bank, divided late"] = [b, 0];
    who = p(); a = await shift(c, who, 1, 2, { counts: [0] }); f = await divided(c, a, 3, 0, null, 0); base["left empty and gone on with"] = [await shift(c, who, 4, null, { typed: 200_000, float: f }), 0];
    const bulk = Number(process.env.DRAWER_BULK ?? 0);
    if (bulk) {
      await c.query(`insert into cash_shifts (tenant_id, branch_id, cashier_id, cashier_role, state, opening_float, auto_opened, open_key, opened_by, opened_as, opened_at, closed_at, settled_at)
        select $1, $2, w, 'fo_cashier', 'closed', 0, false, 'bulk-' || lpad(i::text, 8, '0'), w, 'fo_cashier', t, t + interval '8 hours', t + interval '8 hours'
          from (select i, ('00000000-0000-4000-8000-' || lpad((i % 40)::text, 12, '0'))::uuid w, timestamptz '2020-01-01' + (i / 40) * interval '1 day' t from generate_series(1, $3::int) i) x`, [T, B, bulk]);
      await c.query(`insert into cash_shift_counts (id, tenant_id, branch_id, shift_id, seq, counted_cash, expected_cash, threshold, command_key, counted_by, counted_as, counted_at)
        select gen_random_uuid(), tenant_id, branch_id, id, 1, 100, 100, 50000, 'bulk-' || id, cashier_id, 'fo_cashier', closed_at from cash_shifts where open_key like 'bulk-%'`);
      await c.query(`insert into cash_shift_handovers (tenant_id, branch_id, shift_id, count_id, counted, float_left, to_bank, to_petty, command_key, handed_by, handed_as, handed_at)
        select c.tenant_id, c.branch_id, c.shift_id, c.id, 100, 100, 0, 0, 'bulk-' || c.id, c.counted_by, 'fo_cashier', c.counted_at + interval '2 days' from cash_shift_counts c where c.command_key like 'bulk-%' and random() < 0.5`);
    }
  });
  if (process.env.DRAWER_BULK) await pool.query("analyze");
  // the former app opens a shift on a waiting float: written and not committed when the migration starts
  await pool.query("alter table cash_shifts disable trigger user"); // before it begins, so that it holds only the lock of an insert
  const busy = await pool.connect(); let done = false;
  await busy.query("begin"); await busy.query("set local session_replication_role = replica");
  const late = { from: waits["nobody opened since"], id: randomUUID(), who: randomUUID() };
  await busy.query(`insert into cash_shifts (id, tenant_id, branch_id, cashier_id, cashier_role, state, opening_float, auto_opened, open_key, opened_by, opened_as, opened_at, float_from)
     select $1, $2, $3, $4, 'fo_cashier', 'open', 100, false, $5, $4, 'fo_cashier', $6, id from cash_shift_handovers where shift_id = $7`, [late.id, T, B, late.who, randomUUID(), at(8), late.from]);
  const t0 = performance.now();
  const migrated = runMigrations(url, { folder: dirs[1] }).then(() => { done = true; });
  await new Promise((r) => setTimeout(r, 1_500));
  expect(done).toBe(false);
  await busy.query("commit"); busy.release();
  await migrated;
  if (process.env.DRAWER_BULK) console.log(`migrated in ${Math.round(performance.now() - t0)} ms, ${(await pool.query("select count(*)::int c from cash_float_links")).rows[0].c} rows`);

  const link = async (s: string) => (await pool.query(`select shift_id from cash_float_links where from_shift_id = $1`, [s])).rows.map((r) => r.shift_id as string);
  for (const [k, [from, to]] of Object.entries(goes)) expect(await link(from), k).toEqual([to]);
  for (const [k, s] of Object.entries(none)) expect(await link(s), k).toEqual([]);
  for (const [k, [s, n]] of Object.entries(base)) expect((await pool.query(`select cash_shift_base($1, $2)::float8 b`, [T, s])).rows[0].b, k).toBe(n);
  expect(await link(late.from), "opened while the migration waited").toEqual([late.id]);
  delete waits["nobody opened since"];
  for (const [k, s] of Object.entries(waits)) {
    expect(await link(s), k).toEqual([]);
    expect((await pool.query(`select 1 from cash_floats_left($1, $2) f join cash_shift_handovers h on h.id = f.handover_id where h.shift_id = $3`, [T, B, s])).rowCount, k).toBe(1);
  }
  expect((await pool.query(`select count(*)::int c from cash_floats_left($1, $2)`, [T, B])).rows[0].c - Object.keys(waits).length).toBeLessThanOrEqual(process.env.DRAWER_BULK ? 60_000 : 0);
}, 300_000);
