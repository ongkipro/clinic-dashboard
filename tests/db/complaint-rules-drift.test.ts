// P21 (0257, 0258): complaints written before the migrations. Resolved, reopened and open ones survive it as they were; one that was ever MERAH is known as
// such afterwards, also when it was already resolved. Synthetic data (MIG-2).
import { rmSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate";
import { createHarness, type Harness } from "../rls/harness";
import { migrationsUpTo } from "./migrations-up-to";

let h: Harness;
let dirs: string[] = [];
const id: Record<string, string> = {};
const old: Record<string, unknown> = {};
const COLUMNS = "state, triage, kind, summary, due_at, resolved_at, resolution_outcome, resolution_note, assigned_to, visit_id, branch_id";
const one = async (sql: string, v: unknown[] = []) => (await h.admin.query(sql, v)).rows[0];

beforeAll(async () => {
  const before = migrationsUpTo("0256_ledger_postings");
  const after = migrationsUpTo("0258_treatment_intervals_calls");
  dirs = [before, after];
  let url = "";
  h = await createHarness({ migrate: async (u) => { url = u; await runMigrations(u, { folder: before }); } });
  const t = (await one(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Lama Sintetis', 'emkm')`, [t]);
  const b = (await one(`insert into branches (tenant_id, code, name, timezone) values ($1, 'L1', 'L1', 'Asia/Jakarta') returning id`, [t])).id as string;
  const acc = (await one(`insert into auth_user (name, email) values ('X', 'lama@klinik-sintetis.test') returning id`)).id as string;
  const m = (await one(`insert into memberships (tenant_id, account_id) values ($1, $2) returning id`, [t, acc])).id as string;
  const s = (await one(`insert into staff (tenant_id, membership_id, display_name) values ($1, $2, 'Staf Lama') returning id`, [t, m])).id as string;
  const x = "a".repeat(32);
  const p = (await one(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-000001', 'Pasien Lama', '1990-01-01', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`,
    [t, b, s, `v1.1.${x}.${x}.${x}`, (x + x).slice(0, 43)])).id as string;
  const complaint = async (name: string, kind: "klinis" | "layanan", triage: string | null, o: { was?: string; resolved?: boolean } = {}) => {
    id[name] = (await one(`insert into complaint_tasks (tenant_id, branch_id, patient_id, kind, source, triage, category, summary, due_at, flagged_by, flagged_as)
                           values ($1, $2, $3, $4, 'staff_flag', $5, $6, 'Keluhan lama', now() + interval '1 hour', $7, 'manager') returning id`.replace("'manager'", kind === "klinis" ? "'fo_cashier'" : "'manager'"),
    [t, b, p, kind, triage, kind === "layanan" ? "tagihan" : null, s])).id as string;
    if (o.was) await h.admin.query(`insert into domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, payload) values ($1, $2, 'ComplaintTriaged', 'complaint_task', $3, $4)`, [t, b, id[name], { task_id: id[name], triage: o.was }]);
    if (o.resolved) await h.admin.query(`update complaint_tasks set state = 'resolved', assigned_to = $2, assigned_as = 'doctor', resolved_at = now(), resolved_by = $2, resolved_as = 'doctor', resolution_outcome = 'edukasi', resolution_note = 'Selesai lama' where id = $1`, [id[name], s]);
    old[name] = await one(`select ${COLUMNS} from complaint_tasks where id = $1`, [id[name]]);
  };
  await complaint("closedRed", "klinis", "merah", { resolved: true });
  await complaint("closedOnceRed", "klinis", "hijau", { was: "merah", resolved: true });
  await complaint("openRed", "klinis", "merah");
  await complaint("openOnceRed", "klinis", "kuning", { was: "merah" });
  await complaint("closedYellow", "klinis", "kuning", { resolved: true });
  await complaint("service", "layanan", null, { resolved: true });
  await runMigrations(url, { folder: after });
}, 600_000);
afterAll(async () => {
  await h?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

it("0257 runs over complaints that are already resolved, changes nothing in them, and knows which were ever MERAH", async () => {
  const red = Object.fromEntries((await h.admin.query(`select id, was_red from complaint_tasks`)).rows.map((r) => [r.id, r.was_red]));
  expect(Object.fromEntries(Object.entries(id).map(([k, v]) => [k, red[v]]))).toEqual({ closedRed: true, closedOnceRed: true, openRed: true, openOnceRed: true, closedYellow: false, service: false });
  for (const [k, v] of Object.entries(id)) expect(await one(`select ${COLUMNS} from complaint_tasks where id = $1`, [v]), k).toEqual(old[k]);
});
it("the guard stands again after the migration: a resolved complaint only reopens", async () => {
  await expect(h.admin.query(`update complaint_tasks set due_at = now() where id = $1`, [id.closedRed])).rejects.toThrow(/only reopens/);
  expect((await one(`select tgenabled from pg_trigger where tgname = 'complaint_tasks_guard'`)).tgenabled).toBe("A");
});
