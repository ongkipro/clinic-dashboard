// The six forms a data request goes through after it is written down (PR-50, UX-30), each sent through its own server action against the real
// database: patient, identity, officer, hand-over of the copy, evidence, close. dsr-forms.test.ts covers their fields, requests.test.ts the rules
// in the database. Synthetic data (MIG-2).
import type pg from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { createHarness, type Harness, testPool } from "../rls/harness";

const io = vi.hoisted(() => ({ ctx: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => io.pool, requestContext: async () => ({ kind: "ok", active: { context: io.ctx } }) }));
vi.mock("../../src/modules/org/context/context", async (orig) => ({ ...(await orig<object>()), staleContext: () => false }));

const { APP_GROUP_ROLE, withTenantContext } = await import("../../src/db/rls/context");
const { openAppPool } = await import("../../src/db/rls/pool");
const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const { approveCopyTask, openTaskCopy } = await import("../../src/modules/privacy/copy-tasks");
const a = await import("../../src/app/(app)/privasi/permintaan/actions");

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let tenantId: string;
let branch: string;
const people = new Map<Role, { acc: string; staffId: string }>();
async function person(role: Role, at?: string) {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`${role}.walk@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId, accountId: acc, displayName: `Staf ${role}` });
  const id = await assignRole(h.admin, { tenantId, staffId, role });
  if (at) await assignBranch(h.admin, { tenantId, staffRoleId: id, branchId: at });
  people.set(role, { acc, staffId });
}
const ctx = (role: Role) => resolveContext(app, people.get(role)!.acc, { tenantId, actingRole: role, activeBranchId: role === "owner" ? undefined : branch });
const form = (v: Record<string, string>) => { const f = new FormData(); for (const [k, x] of Object.entries(v)) f.set(k, x); return f; };
const wib = (ms: number) => new Date(Date.now() + 7 * 3_600_000 + ms).toISOString().slice(0, 19);
const row = async (id: string) => (await h.admin.query(`select * from data_subject_requests where id = $1`, [id])).rows[0];

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 3 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 1 });
  tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Enam Formulir', 'emkm')`, [tenantId]);
  branch = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'EF1', 'Kemang', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id;
  await person("owner");
  await person("doctor", branch);
  await person("records_officer", branch);
  io.pool = app;
  io.ctx = await ctx("owner");
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

it("a request walks through its six forms, and each writes what it says", async () => {
  const by = people.get("records_officer")!.staffId;
  const patient = (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-770001', 'Pasien Sintetis', '1990-01-01', 'female', 'newborn_via_guardian', 'Sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`, [tenantId, branch, by])).rows[0].id as string;
  await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4)`, [tenantId, branch, patient, by]);

  const logged = await a.logDsrAction({}, form({ key: crypto.randomUUID(), requester_kind: "patient", right: "access", channel: "whatsapp", received_at: wib(-3_600_000).slice(0, 16), confirm_received_at: "on" }));
  expect(logged.error).toBeUndefined();
  const id = logged.createdId!;
  expect((await row(id)).patient_id).toBeNull();

  // 1. the patient, 2. the identity, 3. the officer: a form without its choice is refused and writes nothing
  const before = await row(id);
  expect((await a.bindSubjectAction({}, form({ id, patient_id: "" }))).error).toContain("pilih pasien");
  expect((await a.verifyIdentityAction({}, form({ id, method: "" }))).error).toBeDefined();
  expect((await a.assignDsrAction({}, form({ id, staff_id: people.get("owner")!.staffId }))).error).toBeDefined(); // the identity comes first
  expect(await row(id)).toEqual(before);
  expect((await a.bindSubjectAction({}, form({ id, patient_id: patient }))).error).toBeUndefined();
  expect((await a.verifyIdentityAction({}, form({ id, method: "ktp_in_person" }))).error).toBeUndefined();
  expect((await a.assignDsrAction({}, form({ id, staff_id: people.get("doctor")!.staffId }))).error).toContain("bukan petugas pelindungan data");
  expect((await row(id)).assigned_to).toBeNull();
  expect((await a.assignDsrAction({}, form({ id, staff_id: people.get("owner")!.staffId }))).error).toBeUndefined();
  expect(await row(id)).toMatchObject({ patient_id: patient, assigned_to: people.get("owner")!.staffId, identity_verified_at: expect.any(Date) });

  // between the forms: the branch makes the copy, its doctor checks it (copy-tasks.test.ts)
  expect((await a.sendCopyTaskAction({}, form({ id, branch, key: crypto.randomUUID() }))).error).toBeUndefined();
  const copy = (await h.admin.query(`insert into record_copy_requests (tenant_id, branch_id, patient_id, record_count, reason, requested_by, requested_as)
     values ($1, $2, $3, 1, 'Salinan sintetis', $4, 'records_officer') returning id`, [tenantId, branch, patient, by])).rows[0].id as string;
  const task = (await h.admin.query(`select id from record_copy_tasks where tenant_id = $1`, [tenantId])).rows[0].id as string;
  const doctor = await ctx("doctor");
  await withTenantContext(app, doctor, (db) => openTaskCopy(db, copy));
  await withTenantContext(app, doctor, (db) => approveCopyTask(db, crypto.randomUUID(), task, copy));
  await new Promise((r) => setTimeout(r, 1_100)); // the form's time has whole seconds and comes after the copy

  // 4. the hand-over, 5. its evidence, 6. the close
  const ref = "SR-2026-0001";
  const given = { id, copy_request_id: copy, artifact_sha256: "", handoff_channel: "in_person", handed_off_at: wib(0), handoff_ref: ref };
  expect((await a.confirmCopyHandoffAction({}, form({ ...given, handoff_ref: "" }))).error).toContain("tanda terima");
  expect((await a.confirmCopyHandoffAction({}, form(given))).error).toBeUndefined();
  expect((await h.admin.query(`select copy_request_id, handoff_ref from record_copy_handoffs where tenant_id = $1`, [tenantId])).rows).toEqual([{ copy_request_id: copy, handoff_ref: ref }]);
  const end = { id, outcome: "fulfilled", outcome_basis_code: "fulfilled_delivered", outcome_note: "", delivery_channel: "in_person", delivery_confirmed_at: wib(0), delivery_ref: ref };
  expect((await a.closeDsrAction({}, form(end))).error).toBeDefined(); // no evidence yet
  expect((await a.linkEvidenceAction({}, form({ id, link_kind: "record_copy", link_id: copy, handoff_ref: ref }))).error).toBeUndefined();
  expect((await a.closeDsrAction({}, form({ ...end, delivery_ref: "" }))).error).toBeDefined();
  expect((await a.closeDsrAction({}, form({ ...end, delivery_confirmed_at: wib(0) }))).error).toBeUndefined();
  expect(await row(id)).toMatchObject({ state: "closed", outcome: "fulfilled", outcome_basis_code: "fulfilled_delivered", delivery_ref: ref });
  expect((await a.bindSubjectAction({}, form({ id, patient_id: patient }))).error).toBeDefined(); // closed stays closed
});
