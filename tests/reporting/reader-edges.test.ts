// The rows a figure must leave out, or must take off: the readers of K3, K4, K5, K7, K9, K10, K12, K13, K15, K16, K17, K18, K22, K23, K27 and K28 on one made-up day. The calculator fixture of dashboards.test.ts and
// reports.test.ts never holds such a row next to one that counts, so a filter of the database could go without any test turning red (check-proof 2026-12-25).
// Only shapes: triggers and constraints of the tables used are off, a row holds what its reader looks at. That the commands write these rows is tested where the commands are.
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { kpi } from "../../src/modules/reporting/dashboards/dashboards";
import { read } from "../../src/modules/reporting/reports/readers";
import { createHarness, type Harness, testPool } from "../rls/harness";

const DAY = "2026-10-14";
const at = (hm: string, day = DAY) => `${day}T${hm}:00+07:00`;
const TABLES = ["patients", "catalog_items", "catalog_versions", "invoices", "invoice_lines", "packages", "refunds", "balance_entries", "cash_shifts", "plan_items", "appointments", "leads", "visits",
  "treatment_executions", "examinations", "clinical_requests", "stock_items", "stock_levels", "stock_batches", "receivables",
  "receivable_collections", "patient_merges", "commission_contributions", "commission_entitlements", "payout_batches", "payout_batch_lines", "stock_counts", "stock_count_lines"];
type Row = Record<string, unknown>;
const q = { from: DAY, to: DAY };

let h: Harness; let app: pg.Pool; let tenant: string; let branch: string; let account: string; let staff: string;
const add = async (table: string, row: Row): Promise<string> => {
  const full: Row = { id: randomUUID(), tenant_id: tenant, ...row };
  const k = Object.keys(full);
  await h.admin.query(`insert into ${table} (${k.map((x) => `"${x}"`)}) values (${k.map((_, i) => `$${i + 1}`)})`, Object.values(full));
  return full.id as string;
};
const asOwner = async <R>(fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await resolveContext(app, account, { tenantId: tenant, actingRole: "owner" }), fn);
const dims = async (k: string) => (await asOwner((db) => kpi(db, { kpi: k as never, ...q }))).by_dim as Record<string, unknown>;
const sold = async (o: { amount: number; day?: string; by?: string; patient?: string; visit?: string; item?: string; state?: string }) => {
  const invoice = await add("invoices", { branch_id: branch, sold_branch_id: branch, state: o.state ?? "issued", issued_at: at("10:00", o.day ?? DAY), issued_by: o.by ?? staff, patient_id: o.patient ?? null, visit_id: o.visit ?? null });
  return { invoice, line: await add("invoice_lines", { branch_id: branch, invoice_id: invoice, item_id: o.item ?? randomUUID(), quantity: 1, line_total: o.amount, vat_amount: 0 }) };
};
const person = () => add("patients", { mrn: `RM-${randomUUID().slice(0, 8)}`, full_name: "Pasien Sintetis" });

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  tenant = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Baris Tepi Sintetis', 'emkm')`, [tenant]);
  branch = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'BT1', 'BT1', 'Asia/Jakarta') returning id`, [tenant])).rows[0].id;
  account = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', 'tepi@klinik-sintetis.test', true) returning id`)).rows[0].id;
  const own = testPool({ connectionString: h.ownerUrl(), max: 1 });
  staff = (await createMembership(own, { tenantId: tenant, accountId: account, displayName: "Pemilik Sintetis" })).staffId;
  await own.end();
  await assignRole(h.admin, { tenantId: tenant, staffId: staff, role: "owner" });
  for (const t of TABLES) {
    await h.admin.query(`alter table ${t} disable trigger all`);
    for (const c of (await h.admin.query(`select conname from pg_constraint where conrelid = $1::regclass and contype = 'c'`, [t])).rows) await h.admin.query(`alter table ${t} drop constraint "${c.conname}"`);
    for (const c of (await h.admin.query(`select attname from pg_attribute a where attrelid = $1::regclass and attnum > 0 and attnotnull and attidentity = '' and not attisdropped
        and not exists (select 1 from pg_index i where i.indrelid = a.attrelid and i.indisprimary and a.attnum = any(i.indkey))`, [t])).rows) await h.admin.query(`alter table ${t} alter column "${c.attname}" drop not null`);
  }
}, 300_000);
afterAll(async () => { await app?.end(); await h?.close(); });

it("K3: the part of a package that is never paid any more is taken off on the day it was closed", async () => {
  const { line } = await sold({ amount: 1_000_000, day: "2026-09-10" });
  await add("packages", { sold_branch_id: branch, invoice_line_id: line, remainder_cancelled: 300_000, closed_at: at("12:00") });
  expect(Number((await asOwner((db) => kpi(db, { kpi: "k3" as never, ...q }))).total)).toBe(-300_000);
});

it("K9: a treatment the doctor took out of the plan again was not recommended", async () => {
  const version = await add("catalog_versions", { item_id: randomUUID(), normal_price: 250_000 });
  const item = { branch_id: branch, catalog_version_id: version, qty: 2, created_at: at("09:00") };
  await add("plan_items", item);
  await add("plan_items", { ...item, removed_at: at("09:30") });
  expect(await dims("k9")).toMatchObject({ recommended_count: 1, recommended_value: 500_000 });
});

it("K12: 23 hours before is late, 24 hours before leaves the count, a moved appointment too", async () => {
  const appointment = (state: string, changed: string | null) => add("appointments", { branch_id: branch, state, starts_at: at("10:00"), ends_at: at("11:00"), state_changed_at: changed });
  await appointment("no_show", at("12:00"));
  await appointment("cancelled", at("11:00", "2026-10-13"));
  await appointment("cancelled", at("10:00", "2026-10-13"));
  await appointment("rescheduled", at("09:00"));
  expect(await dims("k12")).toEqual({ booked: 2, no_show: 1, late_cancel: 1 });
});

it("K13: who came and bought nothing is not a sale", async () => {
  const lead = { branch_id: branch, source: "instagram", created_at: at("08:00"), booked_at: at("08:30"), arrived_at: at("13:00") };
  await add("leads", lead);
  await add("leads", { ...lead, converted_at: at("14:00") });
  await add("leads", { branch_id: branch, source: "instagram", created_at: at("08:00") });
  expect(await dims("k13")).toEqual({ lead: 3, booked: 2, arrived: 2, paid: 1 });
});

it("K15 and K16: a treatment that does not count fills no time and makes no treatment visit; a product on a void bill was not bought", async () => {
  const product = await add("catalog_items", { kind: "product" });
  const visit = async (counted: boolean, from: string, until: string) => {
    const v = await add("visits", { branch_id: branch, checked_in_at: at("13:00") });
    await add("treatment_executions", { branch_id: branch, visit_id: v, performer_staff_id: staff, state: "finished", outcome: counted ? "completed" : "clinic_stop", started_at: at(from), finished_at: at(until) });
    return v;
  };
  const [bought, voided, stopped] = [await visit(true, "13:00", "13:30"), await visit(true, "14:00", "14:20"), await visit(false, "15:00", "16:00")];
  await sold({ amount: 100_000, visit: bought, item: product, day: "2026-10-01" });
  await sold({ amount: 100_000, visit: voided, item: product, state: "void", day: "2026-10-01" });
  await sold({ amount: 100_000, visit: stopped, item: product, day: "2026-10-01" });
  expect((await dims("k15")).covered).toBe(50);
  expect(await dims("k16")).toEqual({ treatment_visit: 2, with_product: 1 });
});

it("K18: exactly the minimum is enough; an empty batch does not run out", async () => {
  const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  for (const [min, quantity] of [[5, 5], [5, 4]]) {
    const item = await add("stock_items", { active: true });
    await h.admin.query(`insert into stock_levels (tenant_id, branch_id, item_id, min_qty) values ($1, $2, $3, $4)`, [tenant, branch, item, min]);
    await add("stock_batches", { branch_id: branch, item_id: item, quantity, state: "available", expiry: "2099-12-31" });
    await add("stock_batches", { branch_id: branch, item_id: item, quantity: 0, state: "available", expiry: soon });
  }
  const empty = await add("stock_items", { active: true });
  await add("stock_batches", { branch_id: branch, item_id: empty, quantity: 1, state: "available", expiry: soon });
  expect(await dims("k18")).toEqual({ below_min: 1, expiring: 1 });
});

it("K22: money given back is not part of what a patient spent", async () => {
  const [loyal, back] = [await person(), await person()];
  await sold({ amount: 700_000, patient: loyal, day: "2026-10-02" });
  const { line } = await sold({ amount: 1_000_000, patient: back, day: "2026-10-02" });
  await add("refunds", { branch_id: branch, invoice_line_id: line, state: "paid", amount: 400_000, vat_reversed: 0, paid_at: at("11:00", "2026-10-03") });
  const rows = await asOwner((db) => read.k22(db, { asOf: "2026-10-03" }));
  expect(rows.map((r) => [r.patient, r.ltv])).toEqual([[loyal, 700_000], [back, 600_000]]);
});

it("K23: a bill belongs to the shift of who made it, not to the last one opened; a refund half in cash and half by transfer leaves the drawer for the cash half", async () => {
  const day = "2026-10-05"; const two = randomUUID();
  const open = (cashier: string, hm: string) => add("cash_shifts", { branch_id: branch, cashier_id: cashier, state: "closed", opened_at: at(hm, day), closed_at: at("20:00", day) });
  const [mine, later] = [await open(staff, "08:00"), await open(two, "09:00")];
  await sold({ amount: 900_000, day });
  const entry = await add("balance_entries", { branch_id: branch, amount: -300_000 });
  await add("refunds", { branch_id: branch, state: "paid", paid_method: "split", paid_cash: 100_000, cash_entry_id: entry, shift_id: mine, paid_at: at("12:00", day), amount: 300_000, vat_reversed: 0 });
  const rows = (await asOwner((db) => read.k23(db, { from: day, to: day }))).rows.map((r) => [r.shift, (r.k3 as { rupiah: number }).rupiah, (r.k1 as { rupiah: number }).rupiah]);
  expect(new Map(rows.map((r) => [r[0], r.slice(1)]))).toEqual(new Map([[mine, [900_000, -100_000]], [later, [0, 0]], [null, [0, -200_000]]]));
});

it("K27: a request the doctor decided counts for the doctor, one decided in another role does not", async () => {
  const request = { branch_id: branch, state: "approved", decided_by: staff, decided_at: at("10:00") };
  await add("clinical_requests", { ...request, decided_as: "doctor" });
  await add("clinical_requests", { ...request, decided_as: "facility_head" });
  expect((await asOwner((db) => read.k27(db, q))).rows).toMatchObject([{ doctor: staff, requestsDecided: { value: 1 } }]);
});

it("K28: without an examination the treatment is when somebody was cared for", async () => {
  const day = "2026-10-06";
  const v = await add("visits", { branch_id: branch, checked_in_at: at("09:00", day) });
  await add("treatment_executions", { branch_id: branch, visit_id: v, state: "started", started_at: at("09:15", day) });
  expect(await asOwner((db) => read.k28(db, { from: day, to: day }))).toMatchObject({ cared: 1, visits: 1, wait: { seconds: 900 } });
});

it("K4 and K5: what came in after the day does not change what was owed on that day", async () => {
  const day = "2026-08-10"; const later = "2026-08-12"; const total = async (k: string) => (await asOwner((db) => kpi(db, { kpi: k as never, from: day, to: day }))).total;
  const before = Number((await asOwner((db) => kpi(db, { kpi: "k5" as never, from: day, to: day }))).total ?? 0);
  const receivable = await add("receivables", { branch_id: branch, amount: 500_000, created_at: at("09:00", day), state: "open" });
  await add("receivable_collections", { branch_id: branch, receivable_id: receivable, amount: 200_000, received_at: at("09:00", later) });
  await add("balance_entries", { branch_id: branch, account_id: randomUUID(), kind: "top_up", amount: 70_000, created_at: at("09:00", later) });
  await add("balance_entries", { branch_id: branch, account_id: randomUUID(), kind: "top_up", amount: 30_000, created_at: at("09:00", day) });
  expect(Number(await total("k4"))).toBe(500_000);
  expect(Number(await total("k5")) - before).toBe(30_000);
});

it("K7 and K17: only the commission of who treated is a cost of the treatment; a payout that was not paid leaves the commission owed", async () => {
  const day = "2026-08-20"; const commission = async (type: string, amount: number) => {
    const contribution = await add("commission_contributions", { branch_id: branch, staff_id: staff, contribution_type: type });
    await add("commission_entitlements", { branch_id: branch, staff_id: staff, contribution_id: contribution, amount, accrued_at: at("10:00", day) });
  };
  await commission("performer", 50_000);
  await commission("closing", 20_000);
  const batch = await add("payout_batches", { state: "approved", paid_at: at("15:00", day) });
  await add("payout_batch_lines", { batch_id: batch, staff_id: staff, net_payable: 70_000 });
  const p = { from: day, to: day };
  expect((await asOwner((db) => kpi(db, { kpi: "k7" as never, ...p }))).by_dim).toMatchObject({ performer_commission: -50_000 });
  expect(Number((await asOwner((db) => kpi(db, { kpi: "k17" as never, ...p }))).total)).toBe(70_000);
});

it("K10: two people whose merge was undone are two new patients", async () => {
  const p = { from: "2026-08-25", to: "2026-08-26" }; const [one, two] = [await person(), await person()];
  await add("patient_merges", { survivor_id: one, merged_id: two, merged_at: at("10:00", p.from), undone_at: at("11:00", p.from) });
  await add("visits", { branch_id: branch, patient_id: one, checked_in_at: at("09:00", p.from) });
  await add("visits", { branch_id: branch, patient_id: two, checked_in_at: at("09:00", p.to) });
  expect((await asOwner((db) => kpi(db, { kpi: "k10" as never, ...p }))).by_dim).toEqual({ new: 2 });
});

it("K18: a difference counts once the count is applied", async () => {
  const p = { from: "2026-08-27", to: "2026-08-27" };
  for (const state of ["applied", "rejected"]) {
    const count = await add("stock_counts", { branch_id: branch, state, closed_at: at("18:00", p.from) });
    await add("stock_count_lines", { branch_id: branch, count_id: count, system_qty: 10, counted_qty: 8 });
  }
  expect((await asOwner((db) => kpi(db, { kpi: "k18" as never, ...p }))).by_dim).toMatchObject({ variance: 1 });
});
