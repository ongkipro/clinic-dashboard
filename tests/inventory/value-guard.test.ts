// 0491 (speed): stock_movement_values_guard asks transfer_in_value only for an in leg. The same work under the body of 0247 and under the new one leaves the
// same values and costs, and an in leg with a wrong value is refused by both. Synthetic data (MIG-2).
import type pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { withTenantContext } from "../../src/db/rls/context";
import { transferBetweenDepots } from "../../src/modules/inventory/depots/depots";
import { receiveCosted } from "../../src/modules/inventory/costing/costing";
import { takeOut } from "../../src/modules/inventory/outs";
import { resolveContext } from "../../src/modules/org/identity";
import { day, type GoodsWorld, goodsWorld, type Item, key } from "../support/goods-world";

const NEW = "IF m.leg IS NOT DISTINCT FROM 'in' AND NOT EXISTS";
const OLD = "IF m.leg = 'in' AND NOT EXISTS";
let w: GoodsWorld; let it1: Item; let from: string; let to: string; let live: string;
beforeAll(async () => {
  w = await goodsWorld("Nilai Stok");
  it1 = await w.item("material", "NILAI-1");
  const depots = (await w.h.admin.query(`select id, is_default from depots where branch_id = $1`, [w.b1])).rows;
  from = depots.find((d) => d.is_default).id;
  to = (await w.h.admin.query(`insert into depots (tenant_id, branch_id, name, kind, created_by) values ($1, $2, 'Ruang Nilai', 'ruang', $3) returning id`, [w.tenantId, w.b1, w.PH.staffId])).rows[0].id;
  live = (await w.h.admin.query(`select pg_get_functiondef('stock_movement_values_guard'::regproc) d`)).rows[0].d;
}, 300_000);
afterAll(async () => { await w?.close(); });

// As the owner of the database in the pharmacist's context, and taken back.
async function tried<R>(body: string, fn: (db: pg.PoolClient) => Promise<R>): Promise<R> {
  let out: R | undefined;
  await withTenantContext(w.owner, await resolveContext(w.app, w.PH.acc, { tenantId: w.tenantId, actingRole: "pharmacist", activeBranchId: w.b1 }), async (db) => {
    await db.query(body);
    out = await fn(db);
    throw new Error("taken back");
  }).catch((e: Error) => { if (e.message !== "taken back") throw e; });
  return out!;
}
const receive = (db: pg.PoolClient, batchNo: string, quantity: string, unitCost: number) =>
  receiveCosted(db, key(), null, { itemId: it1.id, batchNo, expiry: day(300), quantity, reason: "stok_awal", unitCost }).then((r) => r.batchId);

it("receipts, a use and a move between depots carry the same values and costs under both bodies", async () => {
  expect(live).toContain(NEW);
  const work = async (db: pg.PoolClient) => {
    const a = await receive(db, "NV-1", "10", 1_000);
    await receive(db, "NV-2", "3", 2_333);
    await takeOut(db, key(), { batchId: a, depotId: from, quantity: "4", reason: "broken", note: null });
    await transferBetweenDepots(db, key(), { fromDepotId: from, toDepotId: to, lines: [{ batchId: a, quantity: "2" }] });
    return {
      values: (await db.query(`select m.kind, m.leg, v.quantity::text, v.value::text, v.uncosted_qty::text, v.unit_cost::text, v.quantity_after::text, v.value_after::text, v.uncosted_after::text
                                 from stock_movement_values v join stock_movements m on m.id = v.movement_id where v.item_id = $1 order by v.seq`, [it1.id])).rows,
      cost: (await db.query(`select quantity::text, value::text, uncosted_quantity::text, last_unit_cost::text from stock_costs where item_id = $1`, [it1.id])).rows,
    };
  };
  const [old, now] = [await tried(live.replace(NEW, OLD), work), await tried(live, work)];
  expect(old.values.map((v) => v.leg)).toEqual([null, null, null, "out", "in"]);
  expect(now).toEqual(old);
});

it("an in leg whose value is not its out leg's is refused by both", async () => {
  for (const body of [live.replace(NEW, OLD), live]) {
    const said = await tried(body, async (db) => {
      const a = await receive(db, "NV-3", "10", 1_000);
      // the first asking (the writer) hears one rupiah too much, the second (the guard) the truth
      await db.query(`alter function transfer_in_value(stock_movements) rename to transfer_in_value_true`);
      await db.query(`create function public.transfer_in_value(m public.stock_movements) returns table (value bigint, uncosted numeric, unit_cost numeric) language plpgsql as $$
        declare n int := coalesce(nullif(current_setting('test.asked', true), ''), '0')::int;
        begin perform set_config('test.asked', (n + 1)::text, true); return query select t.value + case when n = 0 then 1 else 0 end, t.uncosted, t.unit_cost from public.transfer_in_value_true(m) t; end $$`);
      return transferBetweenDepots(db, key(), { fromDepotId: from, toDepotId: to, lines: [{ batchId: a, quantity: "2" }] }).then(() => "ok", (e: Error) => e.message);
    });
    expect(said).toBe("an in leg carries its out leg's value");
  }
});
