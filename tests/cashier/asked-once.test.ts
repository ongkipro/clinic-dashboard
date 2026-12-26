// p-hang (0546, 0561, 0567, 0571, 0603): what holds the lock of the clinic asks about this patient and this visit, never about every payment, visit or treatment of the clinic.
// `payment_fed_balance` was asked for each pair of a pending correction and a payment (10,425 times, two minutes) while the planner knew nothing of `payments`. So: no statistics here, and
// the calls are counted, not timed. The rows are only shapes (triggers off): the answers are held by refund-rules, method-correction, review-e-money and the commission and interval tests.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assignBranch, assignRole, createMembership } from "../../src/modules/org/identity";
import { createHarness, type Harness } from "../rls/harness";

const T = "00000000-0000-7000-8000-000000000001";
const id = (kind: number, n: string | number) => `('00000000-0000-7000-8${String(kind).padStart(3, "0")}-' || lpad((${n})::text, 12, '0'))::uuid`;
const ROWS = 90; // payments, visits and treatments of the clinic
const PENDING = 12; // corrections that wait, one of them of patient 1

describe("a function in a filter is asked once", () => {
  let h: Harness;
  let db: pg.Client;
  beforeAll(async () => {
    h = await createHarness();
    db = h.admin;
    const tables = ["payments", "payment_method_corrections", "visits", "treatment_executions", "plan_items", "invoices", "invoice_lines", "care_plans", "catalog_items", "catalog_versions", "payment_allocations"];
    for (const t of tables) {
      await db.query(`alter table ${t} disable trigger all; alter table ${t} set (autovacuum_enabled = off)`);
      for (const c of (await db.query(`select conname from pg_constraint where conrelid = $1::regclass and contype = 'c'`, [t])).rows) await db.query(`alter table ${t} drop constraint "${c.conname}"`);
    }
    const s = `${id(9, 1)}`;
    await db.query(`insert into payments (id, tenant_id, branch_id, receipt_id, seq, patient_id, method, amount, environment, received_by, received_as)
      select ${id(1, "g")}, '${T}', ${id(8, 1)}, ${id(2, "g")}, 1, ${id(3, "g")}, 'edc', 1000, 'local', ${s}, 'fo_cashier' from generate_series(1, ${ROWS}) g`);
    await db.query(`insert into payment_method_corrections (tenant_id, branch_id, payment_id, receipt_id, shift_id, method_from, method_to, amount, reason, approval_id, command_key, requested_by, requested_as)
      select '${T}', ${id(8, 1)}, ${id(1, "g")}, ${id(2, "g")}, ${id(7, 1)}, 'edc', 'cash', 1000, 'shape', ${id(6, "g")}, 'shape-' || g, ${s}, 'fo_cashier' from generate_series(1, ${PENDING}) g`);
    await db.query(`insert into visits (id, tenant_id, branch_id, patient_id, kind, checked_in_by) select ${id(4, "g")}, '${T}', ${id(8, 1)}, ${id(3, "g")}, 'walk_in', ${s} from generate_series(1, ${ROWS}) g`);
    await db.query(`insert into plan_items (id, tenant_id, branch_id, plan_id, examination_id, stage, catalog_version_id, qty) select ${id(5, "g")}, '${T}', ${id(8, 1)}, ${id(10, "g")}, ${id(16, "g")}, 1, ${id(11, 1)}, 1 from generate_series(1, ${ROWS}) g`);
    // the last one stands on a visit without a bill
    await db.query(`insert into treatment_executions (id, tenant_id, branch_id, visit_id, plan_item_id, performer_staff_id, identity_confirmed, started_by, started_as, start_command_key, state, outcome, finished_at)
      select ${id(12, "g")}, '${T}', ${id(8, 1)}, ${id(4, "g")}, ${id(5, "g")}, ${s}, true, ${s}, 'doctor', 'shape-' || g, 'finished', 'completed', now() from generate_series(1, ${ROWS + 1}) g`);
    await db.query(`insert into invoices (id, tenant_id, branch_id, sold_branch_id, visit_id, patient_id, state, issued_at, command_key, created_by, created_as)
      select ${id(13, "g")}, '${T}', ${id(8, 1)}, ${id(8, 1)}, ${id(4, "g")}, ${id(3, "g")}, 'issued', now(), 'shape-' || g, ${s}, 'fo_cashier' from generate_series(1, ${ROWS}) g`);
    await db.query(`insert into invoice_lines (id, tenant_id, branch_id, invoice_id, plan_item_id, item_id, catalog_version_id, quantity, unit_price, line_total, tax_category, tax_basis, vat_base, vat_amount)
      select ${id(14, "g")}, '${T}', ${id(8, 1)}, ${id(13, "g")}, ${id(5, "g")}, ${id(15, 1)}, ${id(11, 1)}, 1, 1000, 1000, 'non_object', 'shape', 0, 0 from generate_series(1, ${ROWS}) g`);
    // a real clinic with a doctor and an owner, for the two that ask who reads
    await db.query(`insert into tenants_registry (id, lifecycle_state) values ('${T}', 'live')`);
    await db.query(`insert into tenants (id, legal_name, sak_framework) values ('${T}', 'PT Bentuk Sintetis', 'emkm')`);
    await db.query(`insert into branches (id, tenant_id, code, name, timezone) values (${id(8, 1)}, '${T}', 'B1', 'B1', 'Asia/Jakarta')`);
    const owner = h.poolAs();
    for (const role of ["doctor", "owner"] as const) {
      const accountId = (await db.query(`insert into auth_user (name, email) values ('X', '${role}@klinik-sintetis.test') returning id`)).rows[0].id;
      staff[role] = (await createMembership(owner, { tenantId: T, accountId, displayName: "Staf Sintetis" })).staffId;
      const staffRoleId = await assignRole(db, { tenantId: T, staffId: staff[role], role });
      if (role === "doctor") await assignBranch(db, { tenantId: T, staffRoleId, branchId: (await db.query(`select ${id(8, 1)} as b`)).rows[0].b });
    }
    await owner.end();
    await db.query(`insert into care_plans (id, tenant_id, branch_id, patient_id, created_exam_id, created_by, title, condition) select ${id(10, "g")}, '${T}', ${id(8, 1)}, ${id(3, "g")}, ${id(16, "g")}, ${s}, 'x', 'x' from generate_series(1, ${ROWS}) g`);
    await db.query(`insert into catalog_items (id, tenant_id, created_by, kind, code) values (${id(15, 1)}, '${T}', ${s}, 'treatment', 'X')`);
    await db.query(`insert into catalog_versions (id, tenant_id, item_id, version, normal_price, created_by, created_as, reason, state, name, tax_category, tax_basis) values (${id(11, 1)}, '${T}', ${id(15, 1)}, 1, 1000, ${s}, 'owner', 'x', 'published', 'Laser', 'non_object', 'x')`);
    await db.query(`insert into payment_allocations (tenant_id, branch_id, payment_id, invoice_line_id, amount, is_simulated, environment, method) select '${T}', ${id(8, 1)}, ${id(1, "g")}, ${id(14, "g")}, 400, false, 'production', 'edc' from generate_series(1, ${ROWS}) g`);
    await db.query(`update visits set closed_at = now() - interval '1 day' where id <> ${id(4, 1)}`);
  }, 300_000);
  afterAll(() => h?.close());

  const staff = { doctor: "", owner: "" };
  // what one call adds to a counter of this transaction, asked as that role
  async function counted(counter: string, role: "doctor" | "owner", sql: string, setting = "track_functions = 'all'"): Promise<{ n: number; answer: unknown }> {
    await db.query("begin");
    try {
      await db.query(`select set_config('app.tenant_id', '${T}', true), set_config('app.allowed_branch_ids', case when $2 = 'owner' then '*' else (${id(8, 1)})::text end, true),
        set_config('app.active_branch_id', case when $2 = 'owner' then '' else (${id(8, 1)})::text end, true), set_config('app.staff_id', $1, true), set_config('app.roles', $2, true)`, [staff[role], role]);
      await db.query("set local track_functions = 'all'");
      await db.query(`set local ${setting}`);
      const read = async () => Number((await db.query(`select coalesce((${counter}), 0) as n`)).rows[0].n);
      const before = await read();
      const answer = (await db.query(sql)).rows[0].r;
      return { n: (await read()) - before, answer };
    } finally {
      await db.query("rollback");
    }
  }

  async function calls(sql: string): Promise<Record<string, number>> {
    expect((await db.query(`select count(*)::int as n from pg_statistic where starelid in ('payments'::regclass, 'visits'::regclass, 'treatment_executions'::regclass)`)).rows[0].n, "no statistics").toBe(0);
    await db.query("begin");
    try {
      await db.query("set local track_functions = 'all'");
      const read = async () => Object.fromEntries((await db.query("select funcname, calls::int from pg_stat_xact_user_functions")).rows.map((r) => [r.funcname as string, r.calls as number]));
      const before = await read(); // the view also holds what the session did not hand over yet
      await db.query(sql);
      return Object.fromEntries(Object.entries(await read()).map(([k, v]) => [k, v - (before[k] ?? 0)]));
    } finally {
      await db.query("rollback");
    }
  }

  it("Cairkan Saldo asks only about the corrections of this patient", async () => {
    expect((await calls(`select balance_correction_pending('${T}', ${id(3, 1)})`)).payment_fed_balance).toBe(1);
    expect((await calls(`select balance_correction_pending('${T}', ${id(3, ROWS)})`)).payment_fed_balance ?? 0).toBe(0);
  });
  it("the treatments behind a line are asked per treatment of that visit", async () => {
    expect((await db.query(`select execution_id = ${id(12, 7)} as ok from commission_line_executions('${T}', ${id(14, 7)})`)).rows).toEqual([{ ok: true }]);
    expect((await calls(`select * from commission_line_executions('${T}', ${id(14, 7)})`)).commission_execution_line).toBe(1);
  });
  it("the last treatment of a patient looks up the patient once", async () => {
    const n = await calls(`select interval_last_on('${T}', ${id(3, 5)}, ${id(15, 1)}, null)`);
    expect(n.interval_last_on).toBe(1);
    expect(n.patient_cluster ?? 0).toBeLessThanOrEqual(1);
  });
  it("a finished treatment looks up its line once, not per line of the clinic", async () => {
    expect((await calls(`select commission_execution_sync('${T}', ${id(12, ROWS + 1)}, 'refund', 'execution', ${id(12, ROWS + 1)})`)).commission_execution_line).toBe(1);
  });
  it("the line of a treatment is looked for on the bill of its visit, not among the bill lines of the clinic", async () => {
    const { n, answer } = await counted("select seq_tup_read + coalesce(idx_tup_fetch, 0) from pg_stat_xact_user_tables where relname = 'invoice_lines'", "owner", `select commission_execution_line('${T}', ${id(12, 7)}) = ${id(14, 7)} as r`, "enable_seqscan = off");
    expect(answer).toBe(true);
    expect(n).toBeLessThanOrEqual(ROWS); // rows read: every line once at most; 0600 read them once per bill (8,100)
  });
  it("the receipt after number 9999 of a month is 10000, not one that exists", async () => {
    await db.query("begin");
    try {
      await db.query("alter table receipts disable trigger all");
      await db.query(`insert into receipts (id, tenant_id, branch_id, number, total, body, paper, is_simulated, command_key, issued_by, issued_as)
        select ${id(2, 1)}, '${T}', ${id(8, 1)}, 'KW-B1-' || to_char(tax_local_date('${T}', clock_timestamp(), ${id(8, 1)}), 'YYYYMM') || '-9999', 1000, 'Struk contoh', '80mm', false, 'shape-9999', ${id(9, 1)}, 'fo_cashier'`);
      expect((await db.query(`select right(kasir_next_number('${T}', ${id(8, 1)}, 'KW'), 6) as r`)).rows[0].r).toBe("-10000");
      expect((await db.query(`select right(kasir_next_number('${T}', ${id(8, 1)}, 'INV'), 5) as r`)).rows[0].r).toBe("-0001");
    } finally {
      await db.query("rollback");
    }
  });
  it("the treatment room asks about the plan items of this patient, not of the clinic", async () => {
    const { n, answer } = await counted("select calls from pg_stat_xact_user_functions where funcname = 'treatment_item_listed'", "doctor", `select treatment_get(${id(4, 1)}) as r`);
    expect((answer as { items: { plan_item_id: string }[] }).items).toHaveLength(1);
    expect(n).toBeLessThanOrEqual(2); // the list, and the check of what stands in the way of that one item
  });
  it("the age of what is owed adds the payments of the clinic once, not per bill line", async () => {
    const { n, answer } = await counted("select seq_tup_read + coalesce(idx_tup_fetch, 0) from pg_stat_xact_user_tables where relname = 'payment_allocations'", "owner",
      "select dashboard_kpi('k4', (now() at time zone 'Asia/Jakarta')::date - 30, (now() at time zone 'Asia/Jakarta')::date, null, false) as r");
    expect(JSON.stringify(answer)).toContain(String((ROWS - 1) * 600));
    expect(n).toBe(ROWS); // rows read
  });
});
