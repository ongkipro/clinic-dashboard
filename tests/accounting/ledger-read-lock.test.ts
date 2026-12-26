// 0616 and 0619: Ringkasan Keuangan reads the sub-ledger and the reconciliation without the lock of the clinic. What the lock gave besides (the movements, the checks against today's
// balances and the lists of the page all tell of the same moment) comes from the snapshot: one for the roll-forward, one for the whole page.
// A payment lands in the middle of the read here, on real writers. And the read does not grow with the square of the clinic while PostgreSQL has no
// statistics: rows are counted, not time. Synthetic data (MIG-2).
import { AsyncLocalStorage } from "node:async_hooks";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTenantContext } from "../../src/db/rls/context";
import { financeIn } from "../../src/app/(app)/keuangan/ringkasan/load";
import { readRecon } from "../../src/modules/accounting/recon/report";
import { rollforward, type Rollforward } from "../../src/modules/accounting/subledgers/subledgers";
import { balanceAge } from "../../src/modules/balance/age";
import { paymentMachines } from "../../src/modules/cashier/machines/machines";
import { receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { resolveContext } from "../../src/modules/org/identity";
import { dayAt, key, type P, type PackageWorld, packageWorld } from "../packages/package-world";

const GATE = 616_616;
const elsewhere = AsyncLocalStorage.snapshot(); // the cashier is another request, also while the page is open
let w: PackageWorld;
let bill: string;
let program: string;
const period = { from: dayAt(-1), to: dayAt(1) };
const figures = (r: Rollforward) => JSON.stringify(r.ledgers);
const mismatches = (r: Rollforward) => Object.entries(r.checks).filter(([, c]) => "mismatches" in c && (c.mismatches ?? 0) > 0);
const pay = (amount: number) => elsewhere(() => w.as(w.FO, (db) => receivePayment(db, key(), bill, [{ method: "cash", amount, cashTendered: amount }])));
const asked = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>, o?: { oneSnapshot: boolean }) =>
  withTenantContext(w.app, await resolveContext(w.app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn, o);

/** The read as finance; it stops at subledger_performance until `during` is over. */
async function readWhile<R>(what: (db: pg.PoolClient) => Promise<R>, during: () => Promise<unknown>): Promise<R> {
  const gate = await w.owner.connect();
  try {
    await gate.query("select pg_advisory_lock($1)", [GATE]);
    const read = asked(w.FIN, async (db) => {
      await db.query("select set_config('test.gate', 'on', true)");
      return what(db);
    });
    read.catch(() => undefined);
    try {
      await expect.poll(async () => (await w.h.admin.query("select count(*)::int as n from pg_locks where locktype = 'advisory' and objid = $1 and not granted", [GATE])).rows[0].n, { timeout: 20_000, interval: 20 }).toBe(1);
      await during();
    } finally {
      await gate.query("select pg_advisory_unlock($1)", [GATE]);
    }
    return await read;
  } finally {
    gate.release();
  }
}

beforeAll(async () => {
  w = await packageWorld();
  program = await w.packageItem("LCK", 6_000_000, [{ serviceItemId: w.facial, count: 10 }]);
  bill = (await w.sell(w.FO, await w.patient(w.A, w.A.b1), program, 3_000_000)).invoiceId;
  // subledger_performance is read for the movements; the checks against the stored balances come after it. There the read waits at the gate
  await w.owner.query("alter function subledger_performance(uuid, timestamptz, timestamptz) rename to performance_real");
  await w.owner.query(`create function subledger_performance(t uuid, f timestamptz default '-infinity', u timestamptz default 'infinity')
    returns table (at timestamptz, branch_id uuid, amount bigint, source_kind text, source_id uuid, line_id uuid) language plpgsql stable set search_path = pg_catalog, pg_temp as $$
    begin if current_setting('test.gate', true) = 'on' then perform pg_advisory_xact_lock_shared(${GATE}); end if; return query select * from public.performance_real(t, f, u); end $$`);
  await w.owner.query("revoke all on function subledger_performance(uuid, timestamptz, timestamptz) from public");
}, 300_000);
afterAll(() => w?.close());

describe("the sub-ledger read without the lock of the clinic", () => {
  it("a payment lands during the read: nobody waits, and the answer is the one of before the payment, without a mismatch", async () => {
    const before = await asked(w.FIN, (db) => rollforward(db, period));
    const during = await readWhile((db) => rollforward(db, period), () => pay(500_000));
    const after = await asked(w.FIN, (db) => rollforward(db, period));
    expect(during).toEqual(before);
    expect(figures(after)).not.toBe(figures(before)); // the payment is real, and the next read has it
    expect(mismatches(before)).toEqual([]);
    expect(mismatches(after)).toEqual([]);
  });

  it("a payment lands during the reconciliation: nobody waits, and the answer is the one of before the payment", async () => {
    const recon = (db: pg.PoolClient) => readRecon(db, period);
    const before = await asked(w.FIN, recon);
    expect(await readWhile(recon, () => pay(200_000))).toEqual(before);
    expect(await asked(w.FIN, recon)).not.toEqual(before);
  });

  it("the reads hold no advisory lock", async () => {
    const held = await asked(w.FIN, async (db) => {
      await rollforward(db, period);
      await readRecon(db, period);
      return (await db.query("select count(*)::int as n from pg_locks where locktype = 'advisory' and pid = pg_backend_pid()")).rows[0].n;
    });
    expect(held).toBe(0);
  });

  it("every function of ours that they ask is STABLE or IMMUTABLE: a volatile one would look with a newer snapshot", async () => {
    const { rows } = await w.h.admin.query<{ f: string; v: string }>(`with recursive reach as (
        select p.oid, p.proname, p.prosrc, p.provolatile from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('subledger_rollforward', 'recon_report')
        union select q.oid, q.proname, q.prosrc, q.provolatile from reach r join pg_proc q on q.pronamespace = 'public'::regnamespace and q.prokind = 'f' and r.prosrc ~ ('public\\.' || q.proname || '\\('))
      select proname as f, provolatile as v from reach`);
    expect(rows.length).toBeGreaterThan(8);
    expect(rows.filter((r) => r.v === "v")).toEqual([]);
  });

  it("the readers of one page tell of the same moment", async () => {
    const [first, second] = await asked(w.FIN, async (db) => {
      const a = await rollforward(db, period);
      await pay(100_000);
      return [a, await rollforward(db, period)];
    }, { oneSnapshot: true });
    expect(figures(second)).toBe(figures(first));
    expect(figures(await asked(w.FIN, (db) => rollforward(db, period)))).not.toBe(figures(first));
  });

  it("both finance pages work in one snapshot: none of their readers writes", async () => {
    const finance = await asked(w.FIN, (db) => financeIn(db, {}, undefined, "finance"), { oneSnapshot: true });
    if (finance.kind !== "ok") throw new Error(finance.kind);
    expect(finance.props.state?.kind).toBe("ready"); // a reader that fails is shown as an error state
    await asked(w.FIN, async (db) => [await rollforward(db, period), await balanceAge(db), await paymentMachines(db)], { oneSnapshot: true });
  });

  it("who may not read is refused as before", async () => {
    for (const p of [w.FO, w.DOC, w.BC]) await expect(asked(p, (db) => rollforward(db, period)), p.role).rejects.toMatchObject({ code: "ERR_FORBIDDEN" });
    await expect(asked(w.FIN, (db) => rollforward(db, { ...period, branchId: w.B.b1 }))).rejects.toMatchObject({ code: "ERR_NOT_FOUND" });
    for (const p of [w.FO, w.DOC, w.BC]) await expect(asked(p, (db) => readRecon(db, period)), p.role).rejects.toMatchObject({ code: "ERR_FORBIDDEN" });
    await expect(asked(w.FIN, (db) => readRecon(db, { ...period, branchId: w.B.b1 }))).rejects.toMatchObject({ code: "ERR_NOT_FOUND" });
  });
});

// Shapes, triggers off, all rolled back: one patient's package (sold, partly paid, one session done, one changed) and one product handed over on the bill
// of its visit, copied `k` times. The answers are held by subledgers.test.ts and by the old bodies in reader-rewrite.ts; here only how much is read.
describe("the read does not grow with the square of the clinic while there are no statistics", () => {
  const TABLES = ["patients", "visits", "plan_items", "invoices", "invoice_lines", "receipts", "payments", "payment_allocations", "packages", "package_sessions", "package_substitutions", "treatment_executions", "dispensings"];
  const KEPT = /tenant|branch|staff|_by$|^item_id$|service|version|stock_item_id|catalog/; // people, branches and the catalog stay; every other id gets a copy
  let db: pg.PoolClient;
  const copy = async (from: number, to: number) => {
    for (const t of TABLES) {
      const cols = (await db.query<{ c: string; ty: string; uq: boolean }>(`select a.attname as c, format_type(a.atttypid, null) as ty,
          exists (select 1 from pg_index i where i.indrelid = a.attrelid and i.indisunique and a.attnum = any(i.indkey::int2[])) as uq
          from pg_attribute a where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''`, [t])).rows;
      const value = ({ c, ty, uq }: (typeof cols)[number]) => ty === "uuid" && !KEPT.test(c) ? `md5(g || x.${c}::text)::uuid`
        : ty === "uuid[]" ? `(select coalesce(array_agg(md5(g || u::text)::uuid), '{}') from unnest(x.${c}) u)`
        : uq && ty === "text" && /key|mrn|number|bidx|code/.test(c) ? `x.${c} || '~' || g` : `x.${c}`;
      await db.query(`insert into ${t} (${cols.map((x) => x.c).join(", ")}) select ${cols.map(value).join(", ")} from shape_${t} x, generate_series(${from}, ${to}) g`);
    }
  };
  const rowsRead = async () => Number((await db.query("select sum(coalesce(seq_tup_read, 0) + coalesce(idx_tup_fetch, 0)) as n from pg_stat_xact_user_tables where schemaname = 'public'")).rows[0].n);
  const cost = async () => {
    const before = await rowsRead();
    await db.query("select subledger_rollforward($1, $2, null)", [period.from, period.to]);
    return (await rowsRead()) - before;
  };

  beforeAll(async () => {
    const patient = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, patient, program, 3_000_000);
    const done = await w.perform(patient, pkg);
    db = await w.h.poolAs().connect();
    await db.query("begin");
    for (const t of TABLES) {
      await db.query(`alter table ${t} disable trigger all`);
      for (const { c } of (await db.query("select conname as c from pg_constraint where conrelid = $1::regclass and contype in ('c', 'x')", [t])).rows) await db.query(`alter table ${t} drop constraint "${c}"`);
    }
    const one = async (sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows[0]?.id as string;
    const by = w.FO.staffId;
    const { invoice_id: sale } = (await db.query("select invoice_id from packages where id = $1", [pkg])).rows[0];
    const line = `insert into invoice_lines (tenant_id, branch_id, invoice_id, item_id, catalog_version_id, quantity, unit_price, line_total, tax_category, tax_basis, vat_base, vat_amount, substitution_id)
      values ('${w.A.tenantId}', '${w.A.b1}', $1, $2, '${w.facialV}', 1, 50000, 50000, 'non_object', 'shape', 0, 0, $3)`;
    const session = await one("select id from package_sessions where package_id = $1 and state = 'available' order by seq limit 1", [pkg]);
    const change = await one(`insert into package_substitutions (tenant_id, branch_id, package_id, session_id, old_service_item_id, new_service_item_id, old_value, new_price, difference, reason, requested_by, requested_as, command_key)
      values ('${w.A.tenantId}', '${w.A.b1}', $1, $2, '${w.facial}', '${w.laser}', 600000, 650000, 50000, 'shape', '${by}', 'fo_cashier', 'shape') returning id`, [pkg, session]);
    await db.query(line, [sale, w.laser, change]);
    const bill2 = await one(`insert into invoices (tenant_id, branch_id, sold_branch_id, visit_id, patient_id, state, issued_at, command_key, created_by, created_as)
      values ('${w.A.tenantId}', '${w.A.b1}', '${w.A.b1}', $1, $2, 'issued', now(), 'shape', '${by}', 'fo_cashier') returning id`, [done.visit, patient]);
    await db.query(line, [bill2, w.laser, null]);
    const stock = await one(`insert into stock_items (tenant_id, catalog_item_id, unit, created_by, updated_by) values ('${w.A.tenantId}', '${w.laser}', 'pcs', '${by}', '${by}') returning id`);
    await db.query(`insert into dispensings (tenant_id, branch_id, visit_id, stock_item_id, quantity, state, handed_at) values ('${w.A.tenantId}', '${w.A.b1}', $1, $2, 1, 'handed', now())`, [done.visit, stock]);
    const mine: Record<string, string> = { patients: "x.id = $1", visits: "x.patient_id = $1", plan_items: "x.id in (select plan_item_id from treatment_executions e join visits v on v.id = e.visit_id where v.patient_id = $1)", invoices: "x.patient_id = $1",
      invoice_lines: "x.invoice_id in (select id from invoices where patient_id = $1)", receipts: "x.id in (select receipt_id from payments where patient_id = $1)", payments: "x.patient_id = $1",
      payment_allocations: "x.payment_id in (select id from payments where patient_id = $1)", packages: "x.patient_id = $1", package_sessions: "x.package_id in (select id from packages where patient_id = $1)",
      package_substitutions: "x.package_id in (select id from packages where patient_id = $1)", treatment_executions: "x.visit_id in (select id from visits where patient_id = $1)", dispensings: "x.visit_id in (select id from visits where patient_id = $1)" };
    for (const t of TABLES) {
      await db.query(`create temp table shape_${t} on commit drop as select * from ${t} x where ${mine[t]}`, [patient]);
      expect((await db.query(`select count(*)::int as n from shape_${t}`)).rows[0].n, t).toBeGreaterThan(0);
    }
    await db.query(`select set_config('app.tenant_id', $1, true), set_config('app.allowed_branch_ids', '*', true), set_config('app.active_branch_id', '', true), set_config('app.staff_id', $2, true), set_config('app.roles', 'finance', true)`, [w.A.tenantId, w.FIN.staffId]);
  }, 120_000);
  afterAll(async () => {
    await db?.query("rollback");
    db?.release();
  });

  it("two hundred and fifty of them: a few thousand rows each at most", async () => {
    expect((await db.query("select count(*)::int as n from pg_statistic where starelid = any(array['invoice_lines', 'payments', 'packages', 'dispensings']::regclass[])")).rows[0].n, "no statistics").toBe(0);
    await copy(1, 250);
    const n = await cost();
    expect(n).toBeGreaterThan(250);
    expect(n).toBeLessThan(250 * 10_000); // 0616: 1.1 million, tables of a few pages read whole; 0600 and 0478: 33 million, and minutes for a thousand
  }, 120_000);

  it("a product handed over is looked up on its own bill, not among the bills of the clinic", async () => {
    await db.query("update dispensings set selection_item_id = id where state = 'handed'"); // a product somebody chose, on no bill
    const before = await rowsRead();
    const { n, open } = (await db.query<{ n: number; open: number }>("select count(*)::int as n, count(*) filter (where handover_open(tenant_id, id))::int as open from dispensings")).rows[0];
    expect(n).toBeGreaterThan(250);
    expect(open).toBe(n);
    const read = (await rowsRead()) - before;
    expect(read).toBeLessThan(n * 500); // 0619: 127 each (small tables read whole); 0256: 1,384 each, every issued bill
  }, 60_000);
});
