// HYG-008a (DEC-043, IAM-16): an actor's validity is judged on the wall clock after the tenant's
// staff_access lock. Each case runs real transactions on separate connections and orders them
// with barriers and pg_locks observations; nothing sleeps to "let the other one win".
// Plan: docs/tasks/HYG-008.md (HYG-008a test list 2.0-2.4b, 2.9-2.16).
import { createHash } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { assignBranch, assignRole, createMembership } from "../../src/modules/org/identity";
import { createHarness, type Harness, testClient, testPool } from "./harness";

let h: Harness;
let appUrl: string;
let ownerPool: pg.Pool;
let n = 0;
const opened: pg.Client[] = [];

type T = { tenantId: string; branch: string };
type P = { acc: string; staffId: string; membershipId: string; tenantId: string; role: Role; branch?: string };

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry default values returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, `PT Sintetis ${++n}`]);
  const branch = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'B1', 'Cabang', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, branch };
}

async function person(t: T, roles: Role[], branch?: string): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`a${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId, membershipId } = await createMembership(ownerPool, { tenantId: t.tenantId, accountId: acc, displayName: `Staf ${n}` });
  for (const role of roles) {
    const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
    if (branch && !["owner", "admin_pusat", "finance", "central_cs"].includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  }
  return { acc, staffId, membershipId, tenantId: t.tenantId, role: roles[0], branch };
}

// A connection as clinic_app with an open transaction bound to p's context. Statements run on
// it until the test commits or rolls back. Its backend pid is known for pg_locks observations.
type Tx = { c: pg.Client; pid: number; q: (sql: string, v?: unknown[]) => Promise<pg.QueryResult>; done: () => Promise<void> };
async function bound(p: P, role: Role = p.role): Promise<Tx> {
  const c = testClient({ connectionString: appUrl, application_name: `hyg008a:${p.staffId.slice(0, 8)}` });
  await c.connect();
  opened.push(c);
  const pid = (await c.query("select pg_backend_pid() as pid")).rows[0].pid as number;
  await c.query("begin");
  const branchScoped = !["owner", "admin_pusat", "finance"].includes(role);
  await c.query(
    `select set_config('app.tenant_id', $1, true), set_config('app.allowed_branch_ids', $2, true),
            set_config('app.active_branch_id', $3, true), set_config('app.staff_id', $4, true), set_config('app.roles', $5, true)`,
    [p.tenantId, branchScoped && p.branch ? p.branch : "*", branchScoped && p.branch ? p.branch : "", p.staffId, role],
  );
  // Pin the transaction's snapshot and now() before anything else happens.
  await c.query("select now()");
  const q = async (sql: string, v?: unknown[]) => {
    const r = await c.query(sql, v);
    if (/^\s*(commit|rollback)\s*$/i.test(sql)) await c.end().catch(() => {});
    return r;
  };
  return { c, pid, q, done: async () => { await c.query("rollback").catch(() => {}); await c.end().catch(() => {}); } };
}

// The ending owner's transaction: ends `who` and commits (or stays open when asked).
async function endMembership(by: P, who: P, opts: { commit?: boolean } = {}): Promise<Tx> {
  const t = await bound(by);
  await t.q("select staff_end_membership($1)", [who.staffId]);
  if (opts.commit !== false) await t.q("commit");
  return t;
}

const errOf = (p: Promise<unknown>) => p.then(() => ({ code: "ok", message: "" }), (e: { code?: string; message?: string }) => ({ code: e.code ?? "?", message: e.message ?? "" }));

async function until<V>(what: string, f: () => Promise<V>, pred: (v: V) => boolean): Promise<V> {
  const end = performance.now() + 10_000;
  for (;;) {
    const v = await f();
    if (pred(v)) return v;
    if (performance.now() > end) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(v)}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
// Is the backend `pid` waiting on a lock (any kind)?
const waitingOnLock = (pid: number) =>
  until(`pid ${pid} waiting on a lock`, () => h.admin.query(`select wait_event_type from pg_stat_activity where pid = $1`, [pid]).then((r) => r.rows[0]?.wait_event_type as string | undefined), (w) => w === "Lock");

const TAL = "tenant_actor_lock: bound context is not an active membership";

beforeAll(async () => {
  h = await createHarness();
  appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  ownerPool = testPool({ connectionString: h.ownerUrl(), max: 3 });
  // A pool login, only to prove the role is a plain clinic_app login (openAppPool checks it).
  await (await openAppPool({ connectionString: appUrl, max: 1 })).end();
});

afterAll(async () => {
  for (const c of opened) await c.end().catch(() => {});
  await ownerPool?.end();
  await h?.close();
});

describe("2.0 tenant_actor_lock itself", () => {
  it("is VOLATILE, SECURITY DEFINER and not executable by clinic_app", async () => {
    const r = (await h.admin.query(
      `select p.provolatile, p.prosecdef, has_function_privilege('clinic_app', p.oid, 'EXECUTE') as app_exec
         from pg_proc p where p.proname = 'tenant_actor_lock'`,
    )).rows[0];
    expect(r).toEqual({ provolatile: "v", prosecdef: true, app_exec: false });
  });

  it("refuses with its own message when the actor was ended after the transaction started", async () => {
    const t = await tenant();
    const a = await person(t, ["owner"]);
    const b = await person(t, ["owner"]);
    const tb = await bound(b);
    await endMembership(a, b);
    // Called through a writer (the only path); the message names tenant_actor_lock.
    const e = await errOf(tb.q(`select approval_cancel($1)`, ["00000000-0000-7000-8000-000000000000"]));
    expect(e).toMatchObject({ code: "42501" });
    expect(e.message).toContain(TAL);
    await tb.done();
  });
});

describe("2.1 an actor ended after its transaction started is refused by every clinic writer", () => {
  // Each writer is called with arguments that would otherwise pass the actor check: a refusal
  // must come from tenant_actor_lock (its message), not from a later domain check.
  const cases: [string, (t: T, me: P) => Promise<[string, unknown[]]>, Role[]][] = [
    ["role_assign", async (t) => ["select role_assign($1, 'finance')", [(await person(t, ["fo_cashier"], t.branch)).staffId]], ["owner"]],
    ["role_request_decide", async () => ["select role_request_decide($1, true)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["approval_request", async (t) => ["select approval_request('refund_exception', 'sale', gen_random_uuid(), 'alasan', $1, 1000)", [t.branch]], ["finance"]],
    ["approval_decide", async () => ["select approval_decide($1, true, null)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["approval_owner_self", async (t) => ["select approval_owner_self('refund_exception', 'sale', gen_random_uuid(), 'alasan pemilik', $1, 1000)", [t.branch]], ["owner"]],
    ["approval_cancel", async () => ["select approval_cancel($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["setting_set", async () => ["select setting_set('SET-17', null, '29'::jsonb, now(), 'kembali default', true)", []], ["owner"]],
    ["setting_draft_decide", async () => ["select setting_draft_decide($1, true, null)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["setting_draft_cancel", async () => ["select setting_draft_cancel($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["evidence_decide", async () => ["select evidence_decide($1, $1, 'approved', null, null)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["evidence_upload", async () => ["select evidence_upload('tax_advice', 'a.pdf', 'application/pdf', '\\x25504446'::bytea, encode(sha256('\\x25504446'::bytea), 'hex'), 'Ahli', current_date)", []], ["finance"]],
    ["role_owner_confirm", async () => ["select role_owner_confirm($1, true)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["role_owner_grant_withdraw", async () => ["select role_owner_grant_withdraw($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["vendor_dual_identity_clinic_decide", async () => ["select vendor_dual_identity_clinic_decide($1, true)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["vendor_dual_identity_clinic_revoke", async () => ["select vendor_dual_identity_clinic_revoke($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["catalog_publish", async () => ["select catalog_publish(null, 'product', 'TAL-1', '{}'::jsonb, 'alasan uji')", []], ["owner"]],
    ["patient_register", async () => ["select patient_register('{}'::jsonb, null, null, null)", []], ["fo_cashier"]],
    ["branch_create", async () => ["select branch_create('TAL-1', 'Cabang Uji', 'Asia/Jakarta')", []], ["owner"]],
    ["branch_update_profile", async (t) => ["select branch_update_profile($1, '{}'::jsonb)", [t.branch]], ["owner"]],
    ["branch_set_code", async (t) => ["select branch_set_code($1, 'TAL-2')", [t.branch]], ["owner"]],
    ["branch_close_plan", async (t) => ["select branch_close_plan($1, current_date + 2)", [t.branch]], ["owner"]],
    ["branch_close", async (t) => ["select branch_close($1)", [t.branch]], ["owner"]],
    ["branch_reopen", async (t) => ["select branch_reopen($1)", [t.branch]], ["owner"]],
    ["branch_set_hours", async (t) => ["select branch_set_hours($1, '[]'::jsonb)", [t.branch]], ["owner"]],
    ["branch_closure_add", async (t) => ["select branch_closure_add($1, current_date + 1, null, null, 'alasan uji')", [t.branch]], ["owner"]],
    ["branch_closure_add/6", async (t) => ["select branch_closure_add($1, current_date + 1, null, null, 'alasan uji', true)", [t.branch]], ["owner"]],
    ["branch_closure_remove", async () => ["select branch_closure_remove($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["room_upsert", async (t) => ["select room_upsert($1, null, 'Ruang Uji', 'treatment', null)", [t.branch]], ["owner"]],
    ["room_set_active", async () => ["select room_set_active($1, false)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["device_upsert", async (t) => ["select device_upsert($1, null, 'ipl', 'Alat Uji')", [t.branch]], ["owner"]],
    ["device_set_active", async () => ["select device_set_active($1, false)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["branch_set_services", async (t) => ["select branch_set_services($1, '{}'::uuid[])", [t.branch]], ["owner"]],
    ["tenant_data_key_ensure", async () => ["select * from tenant_data_key_ensure('k1.1.AAAA.BBBB.CCCC')", []], ["fo_cashier"]],
    ["patient_get", async () => ["select patient_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["branch_price_set", async (t) => ["select branch_price_set(gen_random_uuid(), $1, 1000, null, 'alasan uji')", [t.branch]], ["owner"]],
    ["branch_price_cancel", async () => ["select branch_price_cancel($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["consent_text_publish", async () => ["select consent_text_publish('marketing_wa', 'Teks uji', null)", []], ["owner"]],
    ["consent_grant", async () => ["select consent_grant(gen_random_uuid(), 'marketing_wa', gen_random_uuid(), 'in_person')", []], ["fo_cashier"]],
    ["consent_withdraw", async () => ["select consent_withdraw($1, 'in_person', 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["roster_set_week", async (t) => ["select roster_set_week($1, date_trunc('week', current_date + 14)::date, '{}'::uuid[], '[]'::jsonb)", [t.branch]], ["owner"]],
    ["leave_add", async (t, me) => ["select leave_add($1, $2, 'leave', current_date + 14, current_date + 14, 'alasan uji')", [t.branch, me.staffId]], ["owner"]],
    ["leave_add/7", async (t, me) => ["select leave_add($1, $2, 'sick', current_date + 14, current_date + 14, 'alasan uji', true)", [t.branch, me.staffId]], ["owner"]],
    ["leave_cancel", async () => ["select leave_cancel($1, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["booking_create", async (t) => ["select booking_create($1, gen_random_uuid(), gen_random_uuid(), now() + interval '1 day', null, 'phone', null, null, null, false)", [t.branch]], ["fo_cashier"]],
    ["booking_confirm", async () => ["select booking_confirm($1)", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["appointment_confirm", async () => ["select appointment_confirm($1)", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["appointment_call_note", async () => ["select appointment_call_note($1, 0)", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]], // 0385
    ["appointment_cancel", async () => ["select appointment_cancel($1, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["appointment_no_show", async () => ["select appointment_no_show($1)", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["appointment_reschedule", async () => ["select appointment_reschedule($1, now() + interval '1 day', null)", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["appointment_cancel_shown", async () => ["select appointment_cancel_shown($1, 'alasan uji', 'none')", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["appointment_cancel_clinic_shown", async () => ["select appointment_cancel_clinic_shown($1, 'alasan uji', 'none')", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["appointment_cancel_clinic_cause", async () => ["select appointment_cancel_clinic_cause($1, 'alasan uji', 'none', 'doctor')", ["00000000-0000-7000-8000-000000000000"]], ["manager"]], // 0235
    ["appointment_reschedule_shown", async () => ["select appointment_reschedule_shown($1, now() + interval '1 day', null, 'none')", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["visit_check_in", async () => ["select visit_check_in($1)", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["visit_close", async () => ["select visit_close($1)", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["visit_arrival_cancel", async () => ["select visit_arrival_cancel($1, 'other')", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["visit_walk_in", async () => ["select visit_walk_in(gen_random_uuid(), null)", []], ["fo_cashier"]],
    ["visit_walk_in/3", async () => ["select visit_walk_in(gen_random_uuid(), null, true)", []], ["fo_cashier"]],
    ["visit_walk_in/4", async () => ["select visit_walk_in(gen_random_uuid(), null, true, 'kontrol')", []], ["fo_cashier"]],
    ["queue_call", async () => ["select queue_call($1, gen_random_uuid())", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["queue_call_seen", async () => ["select queue_call_seen($1, gen_random_uuid(), null, null, false)", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]], // 0673
    ["visit_doctor_set", async () => ["select visit_doctor_set($1, null, null, null)", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["queue_skip", async () => ["select queue_skip($1)", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["queue_display_pair", async (t) => ["select queue_display_pair($1, 'TV uji', repeat('a', 64))", [t.branch]], ["manager"]],
    ["queue_display_revoke", async () => ["select queue_display_revoke($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["patient_identity_correct", async () => ["select patient_identity_correct($1, 'v1.1.AAAA.BBBB.CCCC', repeat('a', 43), 'alasan uji', 'correct')", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["patient_guardian_write", async () => ["select patient_guardian_write($1, null, '{\"name\":\"Ibu Uji\",\"relation\":\"ibu\"}'::jsonb, null)", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["patient_merge", async () => ["select patient_merge(gen_random_uuid(), gen_random_uuid(), 'alasan uji gabung')", []], ["records_officer"]],
    ["patient_unmerge", async () => ["select patient_unmerge($1, 'alasan uji batal')", ["00000000-0000-7000-8000-000000000000"]], ["records_officer"]],
    ["patient_unmerge_money", async () => ["select patient_unmerge_money($1, 'alasan uji batal', '[]'::jsonb, repeat('a', 32))", ["00000000-0000-7000-8000-000000000000"]], ["records_officer"]],
    ["patient_unmerge_view", async () => ["select patient_unmerge_view($1, '[]'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["records_officer"]],
    ["patient_merge_check", async () => ["select patient_merge_check(gen_random_uuid(), gen_random_uuid())", []], ["records_officer"]],
    ["patient_search", async () => ["select patient_search('Rina', '{}'::jsonb, null)", []], ["fo_cashier"]],
    ["segment_save", async () => ["select segment_save('Segmen uji', '{\"visiting_now\": true}'::jsonb)", []], ["fo_cashier"]],
    ["segment_delete", async () => ["select segment_delete($1)", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["processor_upsert", async () => ["select processor_upsert(null, '{}'::jsonb)", []], ["owner"]],
    ["processor_set_active", async () => ["select processor_set_active($1, false)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["breach_record", async () => ["select breach_record(now(), 'Uji pengguna berakhir', 1, 'Nama')", []], ["owner"]],
    ["breach_assess/2", async () => ["select breach_assess($1, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["breach_assess", async () => ["select breach_assess($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["breach_conclude", async () => ["select breach_conclude($1, false, 'alasan uji yang cukup')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["breach_close", async () => ["select breach_close($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["breach_notice_add", async () => ["select breach_notice_add($1, '{}'::jsonb, 'a.pdf', 'application/pdf', '\\x25504446'::bytea, repeat('a', 64))", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["breach_notice_file", async () => ["select * from breach_notice_file($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["dsr_log", async () => ["select dsr_log('key-auth-clock-dsr', null, 'patient', 'access', 'in_person', now(), null, null)", []], ["owner"]],
    ["dsr_confirm_copy_handoff", async () => ["select dsr_confirm_copy_handoff($1, $1, repeat('a', 64), 'in_person', now(), 'SR-AUTH-01')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["dsr_bind_subject", async () => ["select dsr_bind_subject($1, $1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["dsr_verify", async () => ["select dsr_verify($1, 'ktp_in_person')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["dsr_assign", async () => ["select dsr_assign($1, null)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["dsr_link", async () => ["select dsr_link($1, 'record_copy', $1, 'ref-123', false)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["dsr_close", async () => ["select dsr_close($1, 'withdrawn', 'withdrawn_by_requester', null, null, null, null, 'in_person', 'dibatalkan pemohon')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["dsr_list", async () => ["select dsr_list('open', null)", []], ["owner"]],
    ["dsr_get", async () => ["select dsr_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["dsr_link_options", async () => ["select dsr_link_options($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["export_request", async () => ["select export_request('key-auth-clock-exp')", []], ["owner"]],
    ["export_list", async () => ["select export_list()", []], ["owner"]],
    ["export_release_load", async () => ["select * from export_release_load($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["export_release_commit", async () => ["select export_release_commit($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["export_audit_denial", async () => ["select export_audit_denial($1, 'export_step_up_denied')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["site_look_view", async () => ["select site_look_view()", []], ["owner"]],
    ["site_save_look", async () => ["select site_save_look('tenang', 'foto', array['perawatan','dokter','cabang','cara'], true, false, null, 1)", []], ["owner"]],
    ["site_preview_facts", async () => ["select site_preview_facts()", []], ["owner"]],
    ["site_media_own_get", async () => ["select * from site_media_own_get(repeat('0', 64) || '.png')", []], ["owner"]],
    ["site_media_remove", async () => ["select site_media_remove('hero', null)", []], ["owner"]],
    ["site_admin_view", async () => ["select site_admin_view()", []], ["owner"]],
    ["site_save_settings", async () => ["select site_save_settings('klinik-clock', 'Klinik Clock', '#007AFF', null, null, true, true, false, false, false)", []], ["owner"]],
    ["site_save_web_field", async () => ["select site_save_web_field($1, 'facial-clock', true, false, 'Tujuan klinis', 'Dokter', null, null, null, null, null, null, null)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["site_web_review_source", async () => ["select site_web_review_source($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["site_approve_web_review", async () => ["select site_approve_web_review($1, 1, repeat('a', 64))", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["site_publish_facts", async () => ["select site_publish_facts()", []], ["owner"]],
    ["site_commit_publish", async () => ["select site_commit_publish('{}'::jsonb, repeat('a', 64))", []], ["owner"]],
    ["site_unpublish", async () => ["select site_unpublish()", []], ["owner"]],
    ["site_media_put", async () => ["select site_media_put('hero', repeat('0', 64), 'image/png', 1, null)", []], ["owner"]], // HYG-AUDIT-10 (0173)
    ["photo_set", async () => ["select photo_set('staff', gen_random_uuid(), repeat('0', 64), 'image/png', 1, null)", []], ["owner"]], // 0636
    ["photo_remove", async () => ["select photo_remove('staff', gen_random_uuid())", []], ["owner"]],
    ["gateway_settlement_record", async (t) => ["select gateway_settlement_record('k-0000000174', jsonb_build_object('branch_id', $1::text, 'method', 'edc', 'settled_on', current_date::text, 'gross', 10, 'received', 9, 'reference', 'STL-CLOCK'))", [t.branch]], ["finance"]], // HYG-AUDIT-37 (0174)
    ["gateway_settlement_reverse", async () => ["select gateway_settlement_reverse('k-0000000449', gen_random_uuid(), 'Salah ketik')", []], ["finance"]], // MW-1 (0449)
    ["credential_record", async () => ["select credential_record(gen_random_uuid(), '{}'::jsonb)", []], ["owner"]],
    ["intake_open", async () => ["select intake_open($1)", ["00000000-0000-7000-8000-000000000000"]], ["bc"]],
    ["intake_save", async () => ["select intake_save($1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["bc"]],
    ["intake_save (0662)", async () => ["select intake_save($1, '{}'::jsonb, '{}'::jsonb, now())", ["00000000-0000-7000-8000-000000000000"]], ["bc"]],
    ["intake_send", async () => ["select intake_send($1)", ["00000000-0000-7000-8000-000000000000"]], ["bc"]],
    ["exam_open", async () => ["select exam_open($1)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["exam_start", async () => ["select exam_start($1, null, false)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]], // 0673
    ["room_call", async () => ["select room_call($1, gen_random_uuid(), null, null, false)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["exam_save", async () => ["select exam_save($1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["exam_save (0662)", async () => ["select exam_save($1, '{}'::jsonb, now())", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["allergy_add", async () => ["select allergy_add($1, 'Penisilin')", ["00000000-0000-7000-8000-000000000000"]], ["nurse"]],
    ["allergy_decide", async () => ["select allergy_decide($1, gen_random_uuid(), 'confirmed', null, null, now())", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["exam_hand_over", async () => ["select exam_hand_over($1, $1, $1, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["exam_take_over", async () => ["select exam_take_over($1, $1, 'alasan uji', 'ditelepon')", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["exam_close_unfinished", async () => ["select exam_close_unfinished($1, $1, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["facility_head"]],
    ["exam_answers_save", async () => ["select exam_answers_save($1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["exam_answers_save (0391)", async () => ["select exam_answers_save($1, '{}'::jsonb, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["intake_verify", async () => ["select intake_verify($1, gen_random_uuid(), 'confirmed', null)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["intake_verify (0206)", async () => ["select intake_verify($1, gen_random_uuid(), 'confirmed', null, now())", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["mark_set", async () => ["select mark_set($1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["mark_remove", async () => ["select mark_remove($1, gen_random_uuid())", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["plan_create", async () => ["select plan_create($1, 'Program', 'Kondisi')", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["plan_item_add", async () => ["select plan_item_add($1, gen_random_uuid(), '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["plan_item_remove", async () => ["select plan_item_remove($1, gen_random_uuid())", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["plan_close", async () => ["select plan_close($1, gen_random_uuid(), 'completed')", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["record_sign", async () => ["select record_sign($1)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["record_sign (0191)", async () => ["select record_sign($1, now())", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["record_correct", async () => ["select record_correct($1, '{}'::jsonb, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["record_addendum_add", async () => ["select record_addendum_add($1, 'isi adendum uji', 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]], // HYG-AUDIT-55 (0169)
    ["record_copy_request", async () => ["select record_copy_request(gen_random_uuid(), 'alasan uji')", []], ["fo_cashier"]],
    ["media_blob_put", async () => ["select media_blob_put(repeat('0', 64), 'application/pdf', '\\x255044462d'::bytea)", []], ["doctor"]],
    ["media_object_put", async () => ["select media_object_put(repeat('0', 64), 'application/pdf', 5)", []], ["doctor"]], // HYG-AUDIT-53 (0168)
    ["media_add", async () => ["select media_add($1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["media_remove", async () => ["select media_remove($1, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["media_token_issue", async () => ["select media_token_issue($1, 'view', repeat('a', 64), 300)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["media_token_redeem", async () => ["select media_token_redeem(repeat('a', 64))", []], ["doctor"]],
    ["procedure_consent_text", async () => ["select procedure_consent_text($1, gen_random_uuid())", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["procedure_consent_capture", async () => ["select procedure_consent_capture($1, gen_random_uuid(), '{}'::jsonb, '\\x00'::bytea)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["procedure_consent_withdraw", async () => ["select procedure_consent_withdraw($1, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["nurse"]],
    ["procedure_refusal_text (0248)", async () => ["select procedure_refusal_text($1, gen_random_uuid())", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["procedure_refusal_capture (0248)", async () => ["select procedure_refusal_capture($1, gen_random_uuid(), '{}'::jsonb, '\\x00'::bytea)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["procedure_refusal_end (0248)", async () => ["select procedure_refusal_end($1, gen_random_uuid(), 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["nurse"]],
    ["consent_rule_set (0271)", async (t) => ["select consent_rule_set($1, '{}'::jsonb)", [t.branch]], ["facility_head"]],
    ["procedure_explanation_confirm (0271)", async () => ["select procedure_explanation_confirm($1, gen_random_uuid(), '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["consent_withdrawal_text (0271)", async () => ["select consent_withdrawal_text($1)", ["00000000-0000-7000-8000-000000000000"]], ["nurse"]],
    ["consent_withdrawal_sign (0271)", async () => ["select consent_withdrawal_sign($1, '{}'::jsonb, null)", ["00000000-0000-7000-8000-000000000000"]], ["nurse"]],
    ["media_area_set (0271)", async () => ["select media_area_set($1, 'face')", ["00000000-0000-7000-8000-000000000000"]], ["nurse"]],
    ["record_copy_request (0248)", async () => ["select record_copy_request(gen_random_uuid(), 'alasan uji', null::date)", []], ["fo_cashier"]],
    ["contraindication_review", async () => ["select contraindication_review($1, gen_random_uuid(), 'cleared', null)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["complaint_flag", async () => ["select complaint_flag($1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["complaint_take", async () => ["select complaint_take($1)", ["00000000-0000-7000-8000-000000000000"]], ["nurse"]],
    ["complaint_triage", async () => ["select complaint_triage($1, 'merah')", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["complaint_note", async () => ["select complaint_note($1, 'catatan uji')", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["complaint_resolve", async () => ["select complaint_resolve($1, 'edukasi', 'catatan uji')", ["00000000-0000-7000-8000-000000000000"]], ["facility_head"]],
    ["complaint_reopen", async () => ["select complaint_reopen($1, 'catatan uji')", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["complaint_list", async () => ["select complaint_list(null, $1)", ["klinis"]], ["doctor"]],
    ["complaint_get", async () => ["select complaint_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["template_save", async () => ["select template_save(null, '{}'::jsonb)", []], ["admin_pusat"]],
    ["template_retire", async () => ["select template_retire($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["letter_create", async () => ["select letter_create($1, gen_random_uuid())", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["letter_save", async () => ["select letter_save($1, 'isi surat uji')", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["letter_sign", async () => ["select letter_sign($1)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["letter_sign (0191)", async () => ["select letter_sign($1, now())", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["letter_correct", async () => ["select letter_correct($1, 'isi surat uji', 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["letter_get", async () => ["select letter_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["records_officer"]],
    ["clinical_request_create", async () => ["select clinical_request_create($1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["nurse"]],
    ["clinical_request_decide", async () => ["select clinical_request_decide($1, true, null)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["clinical_request_cancel", async () => ["select clinical_request_cancel($1)", ["00000000-0000-7000-8000-000000000000"]], ["bc"]],
    ["clinical_request_list", async () => ["select clinical_request_list(null)", []], ["therapist"]],
    ["clinical_request_get", async () => ["select clinical_request_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["facility_head"]],
    ["credential_decide", async () => ["select credential_decide($1, true, null)", ["00000000-0000-7000-8000-000000000000"]], ["facility_head"]],
    ["credential_end", async () => ["select credential_end($1, 'suspended', 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["facility_head"]],
    // T-060 (PR-17): stock writers and readers take the actor lock first.
    ["stock_item_save", async () => ["select stock_item_save(null, '{}'::jsonb)", []], ["pharmacist"]],
    ["stock_receive", async () => ["select stock_receive(null, '{}'::jsonb)", []], ["pharmacist"]],
    ["stock_batch_hold", async () => ["select stock_batch_hold($1, 'quarantined', 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["stock_vial_open", async () => ["select stock_vial_open($1)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["stock_level_set", async () => ["select stock_level_set(null, $1, 1, 2)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["stock_count_start", async () => ["select stock_count_start(false, null)", []], ["manager"]],
    ["stock_count_record", async () => ["select stock_count_record($1, $1, 1)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["stock_count_submit", async () => ["select stock_count_submit($1, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["stock_count_cancel", async () => ["select stock_count_cancel($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    // T-061 (PR-89): depot and transfer writers and readers take the actor lock first.
    ["depot_save", async () => ["select depot_save(null, '{}'::jsonb)", []], ["pharmacist"]],
    ["depot_transfer", async () => ["select depot_transfer('k-0000000001', '{}'::jsonb)", []], ["pharmacist"]],
    ["branch_transfer_send", async () => ["select branch_transfer_send('k-0000000002', '{}'::jsonb)", []], ["pharmacist"]],
    ["branch_transfer_receive", async () => ["select branch_transfer_receive($1, null)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["branch_transfer_cancel", async () => ["select branch_transfer_cancel($1)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    // P15 (0247): differences of a transfer and the release of a held batch take the actor lock first.
    ["branch_transfer_receive_checked", async () => ["select branch_transfer_receive_checked('k-0000000020', $1, '{}'::jsonb, null)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["transfer_difference_decide", async () => ["select transfer_difference_decide('k-0000000021', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["transfer_damage_release", async () => ["select transfer_damage_release('k-0000000022', $1, '{}'::jsonb, null)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["transfer_damage_dispose", async () => ["select transfer_damage_dispose('k-0000000023', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["transfer_loss_move", async () => ["select transfer_loss_move('k-0000000024', $1, 'to', 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["transfer_request_note", async () => ["select transfer_request_note('k-0000000025', $1, '{}'::jsonb, null)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["stock_batch_release", async () => ["select stock_batch_release('k-0000000026', $1, 'alasan uji', null, null)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["stock_vial_open_in", async () => ["select stock_vial_open_in($1, $1)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    // HYG-AUDIT-45 (0165): Buang Sisa Vial takes the actor lock first.
    ["stock_vial_dispose", async () => ["select stock_vial_dispose('vial-dispose-1', $1, $1, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["stock_count_start_in", async () => ["select stock_count_start_in(false, null, $1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    // T-062 (PR-16, CLIN-008): material writers and readers take the actor lock first.
    ["stock_item_class_set", async () => ["select stock_item_class_set($1, 'bulk')", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["material_request_create", async () => ["select material_request_create('k-0000000003', '{}'::jsonb)", []], ["nurse"]],
    ["material_request_cancel", async () => ["select material_request_cancel($1)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["material_issue", async () => ["select material_issue('k-0000000004', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["material_consume", async () => ["select material_consume('k-0000000005', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["nurse"]],
    ["material_return_propose", async () => ["select material_return_propose('k-0000000006', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["therapist"]],
    ["material_return_decide", async () => ["select material_return_decide($1, 'waste', null)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["material_waste", async () => ["select material_waste('k-0000000007', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["nurse"]],
    // 0199: the leftover and stock alert readers take the actor lock first.
    ["material_return_split", async () => ["select material_return_split('k-0000000008', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["nurse"]],
    // T-063 (PR-46): the costed receipt and the value readers take the actor lock first.
    ["stock_receive_costed", async () => ["select stock_receive_costed(null, '{}'::jsonb)", []], ["pharmacist"]],
    // GAP-07 (0177): the opening-stock import and its dry-run reader take the actor lock first (stock_actor).
    ["stock_opening_open", async () => ["select stock_opening_open(null)", []], ["pharmacist"]],
    ["stock_opening_import", async () => ["select stock_opening_import(null, '[]'::jsonb)", []], ["pharmacist"]],
    // T-064 (PR-14): treatment room writers and readers take the actor lock first.
    ["treatment_start", async () => ["select treatment_start('k-0000000008', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["nurse"]],
    ["treatment_timer", async () => ["select treatment_timer('k-0000000009', $1, 'pause', null)", ["00000000-0000-7000-8000-000000000000"]], ["therapist"]],
    ["treatment_finish", async () => ["select treatment_finish('k-0000000010', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["treatment_room_list", async () => ["select treatment_room_list()", []], ["nurse"]],
    ["treatment_take", async () => ["select treatment_take($1, null, 'take', null)", ["00000000-0000-7000-8000-000000000000"]], ["nurse"]],
    ["treatment_get", async () => ["select treatment_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    // T-065 (PR-18): pharmacy writers and readers take the actor lock first.
    ["selection_confirm", async () => ["select selection_confirm('k-0000000011', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["bc"]],
    ["selection_item_withdraw", async () => ["select selection_item_withdraw('k-0000000016', $1, $1)", ["00000000-0000-7000-8000-000000000000"]], ["bc"]],
    ["selection_item_choose_again", async () => ["select selection_item_choose_again($1, $1)", ["00000000-0000-7000-8000-000000000000"]], ["bc"]],
    ["visit_choice_get", async () => ["select visit_choice_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["bc"]],
    ["recipe_map_set", async () => ["select recipe_map_set($1, 0, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["special_item_add", async () => ["select special_item_add($1, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["special_item_retire", async () => ["select special_item_retire($1, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["selection_prepare_materials", async () => ["select selection_prepare_materials('k-0000000012', $1, null)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["prescription_create", async () => ["select prescription_create('k-0000000013', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["prescription_item_add", async () => ["select prescription_item_add('k-0000000014', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["prescription_item_remove", async () => ["select prescription_item_remove($1, $1)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["prescription_sign", async () => ["select prescription_sign($1)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["dispense_prepare", async () => ["select dispense_prepare('k-0000000015', $1, null)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["dispense_hand_over", async () => ["select dispense_hand_over('k-0000000016', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["dispense_cancel", async () => ["select dispense_cancel($1, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["dispensing_use_set", async () => ["select dispensing_use_set($1, true)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["prescription_item_use_set", async () => ["select prescription_item_use_set($1, $1, true)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["rx_uses", async () => ["select rx_uses()", []], ["doctor"]],
    ["label_print", async () => ["select label_print($1)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["pharmacy_prep_list", async () => ["select pharmacy_prep_list()", []], ["pharmacist"]],
    ["pharmacy_handover_list", async () => ["select pharmacy_handover_list()", []], ["pharmacist"]],
    ["pharmacy_dispensing_get", async () => ["select pharmacy_dispensing_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["records_officer"]],
    ["prescription_get", async () => ["select prescription_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["facility_head"]],
    ["pharmacy_recall_trace", async () => ["select pharmacy_recall_trace($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    // T-066 (PR-75): supplier writers and readers take the actor lock first.
    ["supplier_save", async () => ["select supplier_save(null, '{}'::jsonb)", []], ["manager"]], // the lock comes before the role check
    ["supplier_receive", async () => ["select supplier_receive('k-0000000017', null, '{}'::jsonb)", []], ["pharmacist"]],
    ["supplier_return_record", async () => ["select supplier_return_record('k-0000000018', null, '{}'::jsonb)", []], ["manager"]],
    // T-071 (PR-24): tax and invoice writers and readers take the actor lock first (Level 3 roles).
    ["tax_profile_set", async () => ["select tax_profile_set('k-0000000028', '{}'::jsonb)", []], ["manager"]],
    ["invoice_open", async () => ["select invoice_open('k-0000000029', null, '{}'::jsonb)", []], ["manager"]],
    ["invoice_issue", async () => ["select invoice_issue('k-0000000030', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    // T-076 (PR-20): the package writers and readers take the actor lock first (Level 3 roles; the scan is unbound).
    ["package_reserve", async () => ["select package_reserve('k-0000000035', $1, $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["package_release", async () => ["select package_release($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["package_cancel", async () => ["select package_cancel($1, 'Alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    // P18 (0220, 0222)
    ["package_extend", async () => ["select package_extend('k-0000000101', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["package_restore", async () => ["select package_restore('k-0000000102', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["package_expiring", async () => ["select package_expiring()", []], ["manager"]],
    ["package_session_reversal_request", async () => ["select package_session_reversal_request('k-0000000103', $1, 'Alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["package_session_reversal_answer", async () => ["select package_session_reversal_answer($1, true, 'Alasan uji', '[]'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["package_session_reversal_decide", async () => ["select package_session_reversal_decide($1, true, null)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["package_session_reversal_get", async () => ["select package_session_reversal_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["package_session_reversal_list", async () => ["select package_session_reversal_list()", []], ["manager"]],
    ["interrupted_to_balance", async () => ["select interrupted_to_balance('k-0000000036', $1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["package_substitution_request", async () => ["select package_substitution_request('k-0000000037', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["package_substitution_decide", async () => ["select package_substitution_decide($1, true, null)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["balance_top_up", async () => ["select balance_top_up('k-0000000038', $1, null, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["package_contents_set", async () => ["select package_contents_set($1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    // T-077 (PR-22): the booking deposit writers take the actor lock first.
    ["deposit_receive", async () => ["select deposit_receive('k-0000000039', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["deposit_apply", async () => ["select deposit_apply($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["appointment_cancel_clinic", async () => ["select appointment_cancel_clinic($1, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["deposit_refund_clinic", async () => ["select deposit_refund_clinic('k-0000000040', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    // T-080: the manual-discount report takes the actor lock first.
    // T-085: the shift writers and readers take the actor lock first.
    ["cash_shift_open", async () => ["select cash_shift_open('k-0000000095', null, '{}'::jsonb)", []], ["manager"]],
    ["cash_shift_submit", async () => ["select cash_shift_submit('k-0000000096', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    // T-100: the campaign writers and readers take the actor lock first.
    ["campaign_actor_check", async () => ["select campaign_actor_check('configuration')", []], ["owner"]],
    ["campaign_segment_save", async () => ["select campaign_segment_save('k-0000000115', '{}'::jsonb)", []], ["owner"]],
    ["campaign_schedule", async () => ["select campaign_schedule($1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["campaign_unschedule", async () => ["select campaign_unschedule($1, 'draft')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["campaign_send", async () => ["select campaign_send($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["campaign_segment_preview", async () => ["select campaign_segment_preview('{}'::jsonb)", []], ["owner"]],
    // T-102: the SATUSEHAT commands and readers take the actor lock first.
    ["satusehat_credential_set", async () => ["select satusehat_credential_set('k-0000000116', '{}'::jsonb)", []], ["owner"]],
    ["satusehat_credential_revoke", async () => ["select satusehat_credential_revoke($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["satusehat_credential_status", async () => ["select satusehat_credential_status()", []], ["owner"]],
    ["satusehat_practitioner_link_set", async () => ["select satusehat_practitioner_link_set('k-0000000117', $1, 'N1', 'manual')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    // T-102 increment 4 (TD-31): the NIK lookup request and status take the actor lock first.
    ["satusehat_practitioner_lookup_request", async () => ["select satusehat_practitioner_lookup_request($1, 'k-0000000126', $1, $1, 'v1.1.a.b.c')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["satusehat_practitioner_lookup_status", async () => ["select satusehat_practitioner_lookup_status($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["satusehat_identity_resolve", async () => ["select satusehat_identity_resolve($1, null, 'bukti')", ["00000000-0000-7000-8000-000000000000"]], ["facility_head"]],
    ["satusehat_context_room_set", async () => ["select satusehat_context_room_set($1, $1)", ["00000000-0000-7000-8000-000000000000"]], ["facility_head"]],
    ["satusehat_resend", async () => ["select satusehat_resend($1, 'remote_checked')", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["satusehat_monitor", async () => ["select satusehat_monitor($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["satusehat_code_map_set", async () => ["select satusehat_code_map_set('k-0000000118', $1, '99.29', 'Uji')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["satusehat_page", async () => ["select satusehat_page($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["satusehat_error_body", async () => ["select satusehat_error_body($1)", ["00000000-0000-7000-8000-000000000000"]], ["facility_head"]],
    ["satusehat_error_detail", async () => ["select satusehat_error_detail($1)", ["00000000-0000-7000-8000-000000000000"]], ["facility_head"]],
    // T-103: the clinic's Bayar and the server-fee reader take the actor lock first.
    ["vendor_billing_bayar_begin", async () => ["select vendor_billing_bayar_begin('k-0000000119', $1, 'VABNI', array['VABNI'], now())", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["vendor_billing_tenant_view", async () => ["select vendor_billing_tenant_view()", []], ["owner"]],
    // T-099: the waitlist writers and reader take the actor lock first.
    ["waitlist_add", async () => ["select waitlist_add('k-0000000114', '{}'::jsonb)", []], ["manager"]],
    ["waitlist_remove", async () => ["select waitlist_remove($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["waitlist_offer_outcome", async () => ["select waitlist_offer_outcome($1, $1, null)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["waitlist_entry_authorized", async () => ["select waitlist_entry_authorized($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["waitlist_list", async () => ["select waitlist_list($1, null)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    // T-098: the survey writer and readers take the actor lock first.
    ["survey_record", async () => ["select survey_record('k-0000000113', '{}'::jsonb)", []], ["manager"]],
    // T-097: the automation draft writers and the log / draft readers take the actor lock first.
    ["automation_draft_propose", async () => ["select automation_draft_propose('k-0000000111', '{}'::jsonb, 'alasan')", []], ["manager"]],
    ["automation_draft_decide", async () => ["select automation_draft_decide($1, true, null)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["automation_draft_cancel", async () => ["select automation_draft_cancel($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["automation_draft_get", async () => ["select automation_draft_get()", []], ["manager"]],
    // T-094: the outbound writers and reader take the actor lock first.
    ["outbound_enqueue", async () => ["select outbound_enqueue('k-0000000109', '{}'::jsonb)", []], ["manager"]],
    ["outbound_bill", async () => ["select outbound_bill('k-0000000110', $1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["outbound_backlog", async () => ["select outbound_backlog(null)", []], ["manager"]],
    // T-093: the follow-up writer and readers take the actor lock first.
    ["followup_update", async () => ["select followup_update($1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    // T-092: the lead and campaign writers and readers take the actor lock first.
    ["lead_create", async () => ["select lead_create('k-0000000107', '{}'::jsonb)", []], ["bc"]],
    ["lead_update", async () => ["select lead_update($1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["bc"]],
    ["lead_stage_set", async () => ["select lead_stage_set($1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["campaign_save", async () => ["select campaign_save('k-0000000108', '{}'::jsonb)", []], ["owner"]],
    // T-091: the inbox complaint flag takes the actor lock first.
    ["complaint_flag_from_message", async () => ["select complaint_flag_from_message($1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    // T-090: the inbox and template writers and readers take the actor lock first.
    ["inbox_data_key_ensure", async () => ["select * from inbox_data_key_ensure('x')", []], ["fo_cashier"]],
    ["inbox_sealed_token", async () => ["select * from inbox_sealed_token($1)", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["inbox_send_queue", async () => ["select inbox_send_queue('k-0000000105', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["inbox_send_record", async () => ["select inbox_send_record($1, 'wamid.x')", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["inbox_conversation_update", async () => ["select inbox_conversation_update($1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["wa_template_save", async () => ["select wa_template_save('k-0000000106', '{}'::jsonb)", []], ["owner"]],
    ["wa_template_sync", async () => ["select wa_template_sync('{}'::jsonb)", []], ["owner"]],
    // T-089: the WABA writers and readers take the actor lock first.
    ["waba_data_key_ensure", async () => ["select * from waba_data_key_ensure('x')", []], ["owner"]],
    ["waba_signup_start", async () => ["select waba_signup_start('k-0000000103', '{}'::jsonb)", []], ["owner"]],
    ["waba_complete_signup", async () => ["select waba_complete_signup($1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["admin_pusat"]],
    ["waba_add_number", async () => ["select waba_add_number('k-0000000104', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["waba_register_number", async () => ["select waba_register_number($1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["waba_sync_status", async () => ["select waba_sync_status($1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["waba_migrate_to_cloud_api", async () => ["select waba_migrate_to_cloud_api($1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["waba_revoke", async () => ["select waba_revoke($1, 'manual')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["waba_status", async () => ["select waba_status()", []], ["manager"]],
    ["waba_sealed_token", async () => ["select * from waba_sealed_token($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["waba_sealed_pin", async () => ["select * from waba_sealed_pin($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    // T-106 (PR-98): the Coretax status reader and export take the actor lock first (ledger_actor → tenant_actor_lock).
    ["coretax_status", async () => ["select coretax_status('2026-01')", []], ["owner"]],
    ["coretax_export", async () => ["select coretax_export('2026-01', 'retail')", []], ["finance"]],
    // T-088: the target writer and readers take the actor lock first.
    ["staff_target_set", async () => ["select staff_target_set('k-0000000102', $1, '2026-01', '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    // T-107 / T-116 dashboard and report readers: 2.17 (HYG-AUDIT-108, 0186: wall clock, no staff_access lock).
    // T-087: the commission writers and readers take the actor lock first.
    ["commission_rule_create", async () => ["select commission_rule_create('k-0000000097', '{}'::jsonb)", []], ["finance"]],
    ["commission_rule_version", async () => ["select commission_rule_version('k-0000000098', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["finance"]],
    ["commission_rule_decide", async () => ["select commission_rule_decide($1, 'activate')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["commission_attribute_sale", async () => ["select commission_attribute_sale('k-0000000099', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["guiding_bc_assign", async () => ["select guiding_bc_assign('k-0000000100', $1, $1, null)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["commission_batch_open", async () => ["select commission_batch_open('k-0000000101', '2026-01')", []], ["finance"]],
    ["commission_batch_submit", async () => ["select commission_batch_submit($1)", ["00000000-0000-7000-8000-000000000000"]], ["finance"]],
    ["commission_batch_mark_paid", async () => ["select commission_batch_mark_paid($1, 'transfer')", ["00000000-0000-7000-8000-000000000000"]], ["finance"]],
    ["staff_commission_receivable_decide", async () => ["select staff_commission_receivable_decide($1, 'waived', 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["staff_debt_get", async () => ["select staff_debt_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["finance"]],
    ["staff_debt_decide", async () => ["select staff_debt_decide('k-0000000269', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    // P30 (0278)
    ["commission_batch_send", async () => ["select commission_batch_send($1, null, '')", ["00000000-0000-7000-8000-000000000000"]], ["finance"]],
    ["commission_batch_pay", async () => ["select commission_batch_pay($1, 'transfer', null)", ["00000000-0000-7000-8000-000000000000"]], ["finance"]],
    ["commission_slip", async () => ["select commission_slip($1, null)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["commission_batch_file", async () => ["select commission_batch_file($1)", ["00000000-0000-7000-8000-000000000000"]], ["finance"]],
    ["staff_employment_set", async () => ["select staff_employment_set('k-0000000278', $1, 'permanent', '2026-01-01')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    // q-tax (0326, 0339, 0349, 0352)
    ["evidence_adopt", async () => ["select evidence_adopt('vat_on_invoices', 1, 'Nama Uji', 'Finance', true)", []], ["owner"]],
    ["balance_vat_decide", async () => ["select balance_vat_decide($1, 'cost', 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["finance"]],
    ["balance_vat_summary", async () => ["select balance_vat_summary()", []], ["finance"]],
    ["commission_tax_sheet", async () => ["select commission_tax_sheet($1)", ["00000000-0000-7000-8000-000000000000"]], ["finance"]],
    ["commission_tax_correct", async () => ["select commission_tax_correct('k-0000000349', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["finance"]],
    ["commission_tax_due", async () => ["select commission_tax_due()", []], ["finance"]],
    ["tax_free_list", async () => ["select tax_free_list('2026-01')", []], ["finance"]],
    ["bad_debt_list", async () => ["select bad_debt_list(2026)", []], ["finance"]],
    ["balance_age", async () => ["select balance_age()", []], ["finance"]],
    ["staff_deduction_agreement_set", async () => ["select staff_deduction_agreement_set('k-0000000352', $1, 'agreed', '2026-01-01')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["commission_batches_list", async () => ["select commission_batches_list()", []], ["finance"]],
    ["commission_batch_get", async () => ["select commission_batch_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["finance"]],
    ["commission_batch_items", async () => ["select commission_batch_items($1, $1, 1)", ["00000000-0000-7000-8000-000000000000"]], ["finance"]],
    ["commission_batch_export", async () => ["select * from commission_batch_export($1)", ["00000000-0000-7000-8000-000000000000"]], ["finance"]],
    ["commission_mine", async () => ["select commission_mine('2026-01')", []], ["manager"]],
    ["commission_rules_list", async () => ["select commission_rules_list()", []], ["manager"]],
    ["commission_rule_simulate", async () => ["select commission_rule_simulate('{}'::jsonb)", []], ["manager"]],
    // P13 (0273): the cash definers take the actor lock first.
    ["cash_shift_hand_over", async () => ["select * from cash_shift_hand_over('k-0000000273', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["cash_move_record", async () => ["select * from cash_move_record('k-0000000274', null, '{}'::jsonb)", []], ["manager"]],
    ["cash_move_reverse", async () => ["select * from cash_move_reverse('k-0000000275', $1, 'Alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["petty_cash_count", async () => ["select * from petty_cash_count('k-0000000276', null, '{}'::jsonb)", []], ["manager"]],
    ["bank_account_save", async () => ["select * from bank_account_save('k-0000000277', 'Bank Uji', '1234')", []], ["finance"]],
    ["bank_account_close", async () => ["select * from bank_account_close($1)", ["00000000-0000-7000-8000-000000000000"]], ["finance"]],
    ["bank_balance_record", async () => ["select * from bank_balance_record('k-0000000278', $1, '2026-01', 1, null)", ["00000000-0000-7000-8000-000000000000"]], ["finance"]],
    ["ledger_close_check", async () => ["select ledger_close_check('2026-01')", []], ["finance"]], // 0286
    ["bank_compare", async () => ["select * from bank_compare('2026-01')", []], ["finance"]],
    ["gateway_settlement_desk", async () => ["select * from gateway_settlement_desk(current_date, current_date, null)", []], ["finance"]],
    ["stock_journal_export", async () => ["select * from stock_journal_export(current_date, current_date, null)", []], ["finance"]],
    // T-084: the expense writers and readers take the actor lock first.
    ["expense_category_save", async () => ["select expense_category_save(null, '{}'::jsonb)", []], ["owner"]],
    ["expense_record", async () => ["select expense_record('k-0000000094', null, '{}'::jsonb, null)", []], ["owner"]],
    ["expense_reverse", async () => ["select expense_reverse($1, 'Alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["expenses_unposted", async () => ["select expenses_unposted(null, current_date, current_date)", []], ["owner"]], // MW-4 (0464)
    ["expenses_list", async () => ["select expenses_list(null, current_date, current_date)", []], ["owner"]],
    ["expense_receipt", async () => ["select * from expense_receipt($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["expense_branch_totals", async () => ["select expense_branch_totals(current_date, current_date)", []], ["owner"]],
    // T-083: the schedule writers and reader take the actor lock first.
    ["instalment_schedule_set", async () => ["select instalment_schedule_set('k-0000000093', '{}'::jsonb)", []], ["fo_cashier"]],
    ["instalment_schedule_cancel", async () => ["select instalment_schedule_cancel($1)", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    // T-082: the sharing switch, its reader and the beneficiary writers take the actor lock first.
    ["package_sharing_set", async () => ["select package_sharing_set($1, true, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["package_sale_set", async () => ["select package_sale_set($1, false, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["package_beneficiary_add", async () => ["select package_beneficiary_add('k-0000000091', $1, $1, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["package_beneficiary_remove", async () => ["select package_beneficiary_remove($1, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    // T-081: the promo writers and readers take the actor lock first.
    ["promo_code_create", async () => ["select promo_code_create('k-0000000081', '{}'::jsonb)", []], ["admin_pusat"]],
    ["promo_code_version", async () => ["select promo_code_version('k-0000000082', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["admin_pusat"]],
    ["promo_code_set", async () => ["select promo_code_set($1, false, null)", ["00000000-0000-7000-8000-000000000000"]], ["admin_pusat"]],
    // T-079: the consultation fee and control writers and readers take the actor lock first.
    ["consultation_fee_charge", async () => ["select consultation_fee_charge('k-0000000046', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["consultation_fee_exempt", async () => ["select consultation_fee_exempt('k-0000000047', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["control_schedule", async () => ["select control_schedule('k-0000000048', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    // T-078: the refund, receivable and write-off writers and readers take the actor lock first.
    ["refund_request", async () => ["select refund_request('k-0000000041', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["refund_pay", async () => ["select refund_pay('k-0000000042', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["receivable_convert", async () => ["select receivable_convert('k-0000000043', $1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["receivable_collect", async () => ["select receivable_collect('k-0000000044', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["receivable_write_off_request", async () => ["select receivable_write_off_request($1, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["receivable_write_off_owner", async () => ["select receivable_write_off_owner('k-0000000045', $1, 'alasan uji panjang')", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    // 0249 (P02, P05): take off, payout, withdraw and their readers take the actor lock first (Level 3 roles).
    ["invoice_line_take_off", async () => ["select invoice_line_take_off('k-0000000249', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["balance_payout_request", async () => ["select balance_payout_request('k-0000000250', $1, null, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["refund_withdraw", async () => ["select refund_withdraw($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    // T-075 (PR-21): the balance reader takes the actor lock first (Level 3 roles).
    // T-074 (PR-15): the release writer and the additions reader take the actor lock first (Level 3 roles).
    ["addition_release", async () => ["select addition_release('k-0000000034', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    // T-073 (PR-68): the port writers and readers take the actor lock first (Level 3 roles; the webhook ingest is
    // unbound and has no actor).
    ["payment_port_enable", async () => ["select payment_port_enable(1)", []], ["manager"]],
    ["payment_charge_create", async () => ["select payment_charge_create('k-0000000032', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["payment_charge_poll", async () => ["select payment_charge_poll($1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["payment_charge_cancel", async () => ["select payment_charge_cancel($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["payment_refund", async () => ["select payment_refund('k-0000000033', $1, 1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["simulasi_set", async () => ["select simulasi_set($1, 'paid')", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    // N01 (0215): the BC's choices at Diskusi Pilihan take the actor lock first.
    ["visit_package_choose", async () => ["select visit_package_choose('k-0000000215', $1, $1)", ["00000000-0000-7000-8000-000000000000"]], ["bc"]],
    ["visit_package_unchoose", async () => ["select visit_package_unchoose($1, $1)", ["00000000-0000-7000-8000-000000000000"]], ["bc"]],
    ["visit_no_purchase_record", async () => ["select visit_no_purchase_record('k-0000000216', $1, 'price')", ["00000000-0000-7000-8000-000000000000"]], ["bc"]],
    ["visit_no_purchase_withdraw", async () => ["select visit_no_purchase_withdraw($1)", ["00000000-0000-7000-8000-000000000000"]], ["bc"]],
    ["visit_choices_get", async () => ["select visit_choices_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["bc"]],
    // T-072 (PR-19): the Kasir writers and readers take the actor lock first (Level 3 roles).
    ["payment_receive", async () => ["select payment_receive('k-0000000031', $1, '{}'::jsonb)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["invoice_void_request", async () => ["select invoice_void_request($1, 'Salah')", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    // T-068 (PR-82): safety writers and readers take the actor lock first (Level 3 roles).
    ["device_schedule_set", async () => ["select device_schedule_set(null, '{}'::jsonb)", []], ["manager"]],
    ["logbook_record", async () => ["select logbook_record('k-0000000026', null, '{}'::jsonb)", []], ["manager"]],
    ["incident_report", async () => ["select incident_report('k-0000000027', null, '{}'::jsonb)", []], ["manager"]],
    ["incident_handle", async () => ["select incident_handle($1, 'take', null)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["logbook_overview", async () => ["select logbook_overview(null, null)", []], ["manager"]],
    ["incident_list", async () => ["select incident_list(null)", []], ["manager"]],
    ["incident_get", async () => ["select incident_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["incident_patient_options", async () => ["select incident_patient_options(null)", []], ["pharmacist"]],
    // T-067 (PR-90): payables writers and readers take the actor lock first (Level 3 roles: the harness gives every role a branch).
    ["po_save", async () => ["select po_save('k-0000000019', null, '{}'::jsonb)", []], ["manager"]],
    ["po_transition", async () => ["select po_transition($1, 'send', null)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["goods_receipt_record", async () => ["select goods_receipt_record('k-0000000020', null, '{}'::jsonb)", []], ["pharmacist"]],
    ["supplier_invoice_record", async () => ["select supplier_invoice_record('k-0000000021', null, '{}'::jsonb)", []], ["manager"]],
    ["supplier_payment_record", async () => ["select supplier_payment_record('k-0000000022', null, '{}'::jsonb)", []], ["manager"]],
    ["supplier_payment_allocate", async () => ["select supplier_payment_allocate('k-0000000023', $1, null)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["supplier_credit_note_record", async () => ["select supplier_credit_note_record('k-0000000024', null, '{}'::jsonb)", []], ["pharmacist"]],
    ["supplier_credit_apply", async () => ["select supplier_credit_apply('k-0000000025', $1, $1, null)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["supplier_credit_expectation_write_off", async () => ["select supplier_credit_expectation_write_off($1, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["supplier_payable_reverse", async () => ["select supplier_payable_reverse('payment', $1, 'alasan uji')", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["po_request_approval", async () => ["select po_request_approval('k-0000000196', $1, null)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
  ];
  for (const [name, call, roles] of cases) {
    it(name, async () => {
      const t = await tenant();
      const ender = await person(t, ["owner"]);
      const me = await person(t, roles, t.branch);
      const [sql, args] = await call(t, me);
      const tx = await bound(me);
      await endMembership(ender, me);
      const e = await errOf(tx.q(sql, args));
      await tx.done();
      if (name === "setting_draft_decide" || name === "setting_draft_cancel") {
        // These take staff_access then the approval row; the actor check is in approval_decide /
        // approval_cancel (tenant_actor_lock), reached only when the draft exists. With no draft
        // they answer not-found; the lock order is tested in 2.12.
        expect(e.code).toMatch(/^(42501|P0002)$/);
        return;
      }
      expect(e).toMatchObject({ code: "42501" });
      expect(e.message).toContain(TAL);
    });
  }

  it("a data-protection duty ended after the transaction started no longer lets Admin Pusat publish consent texts (T-038)", async () => {
    const t = await tenant();
    const own = await person(t, ["owner"]);
    const me = await person(t, ["admin_pusat"]);
    const by0 = await bound(own);
    await by0.q("select staff_duty_set($1, 'data_protection', true)", [me.staffId]);
    await by0.q("commit");
    const tx = await bound(me);
    const by = await bound(own);
    await by.q("select staff_duty_set($1, 'data_protection', false)", [me.staffId]);
    await by.q("commit");
    const e = await errOf(tx.q("select consent_text_publish('marketing_wa', 'Teks uji', null)"));
    expect(e).toMatchObject({ code: "42501" });
    expect(e.message).toContain("may not publish consent texts");
    await tx.done();
  });

  it("a data-protection duty ended after the transaction started no longer lets Admin Pusat record a breach (T-039)", async () => {
    const t = await tenant();
    const own = await person(t, ["owner"]);
    const me = await person(t, ["admin_pusat"]);
    const by0 = await bound(own);
    await by0.q("select staff_duty_set($1, 'data_protection', true)", [me.staffId]);
    await by0.q("commit");
    const tx = await bound(me);
    const by = await bound(own);
    await by.q("select staff_duty_set($1, 'data_protection', false)", [me.staffId]);
    await by.q("commit");
    const e = await errOf(tx.q("select breach_record(now(), 'Uji tugas berakhir', 1, 'Nama')"));
    expect(e).toMatchObject({ code: "42501" });
    expect(e.message).toContain("only the privacy officers");
    await tx.done();
  });

  it("the acting role removed (not the membership) also refuses approval_decide and setting_set", async () => {
    const t = await tenant();
    const own = await person(t, ["owner"]);
    const me = await person(t, ["owner", "admin_pusat"]);
    const tx = await bound(me, "admin_pusat");
    const by = await bound(own);
    await by.q("select staff_role_remove($1, 'admin_pusat')", [me.staffId]);
    await by.q("commit");
    const e = await errOf(tx.q("select setting_set('SET-17', null, '29'::jsonb, now(), 'kembali default', true)"));
    expect(e).toMatchObject({ code: "42501" });
    expect(e.message).toContain(TAL);
    await tx.done();
  });
});

describe("2.17 the dashboard and report readers judge the actor on the wall clock without the staff_access lock (HYG-AUDIT-108)", () => {
  // drizzle/0186: dashboard_actor takes approval_actor (0048, "no lock (readers call it)") instead of tenant_actor_lock, so a page of readers
  // no longer holds the lock every clinic writer of the tenant needs, and no reader waits behind a writer. An actor ended before the call
  // is still refused: approval_actor reads the memberships on the wall clock, with its own message (no "tenant_actor_lock:" prefix).
  const cases: [string, (t: T, me: P) => Promise<[string, unknown[]]>, Role[]][] = [
    ["dashboard_kpi", async () => ["select dashboard_kpi('k1', current_date, current_date, null, false)", []], ["owner"]],
    ["dashboard_kpi_weeks", async () => ["select dashboard_kpi_weeks('k1', current_date - 7, current_date)", []], ["owner"]],
    ["dashboard_home", async () => ["select dashboard_home(null)", []], ["facility_head"]], // a branch role: person() assigns the branch
    ["report_k20", async () => ["select report_k20(current_date, current_date, null)", []], ["owner"]],
    ["report_k21", async () => ["select report_k21(current_date, null)", []], ["finance"]],
    ["report_k22", async () => ["select report_k22(current_date, null, 10)", []], ["owner"]],
    ["report_k23", async () => ["select report_k23(current_date, current_date, null)", []], ["manager"]],
    ["report_k24", async () => ["select report_k24(current_date, current_date, null)", []], ["pharmacist"]],
    ["report_k25", async () => ["select report_k25(current_date, current_date, null)", []], ["manager"]],
    ["report_k26", async () => ["select report_k26(current_date, current_date, null)", []], ["finance"]],
    ["branch_home_today", async () => ["select branch_home_today(null)", []], ["manager"]], // 0200
    ["own_overdue_complaints", async () => ["select own_overdue_complaints()", []], ["central_cs"]], // 0200 (approval_actor directly)
    ["own_requests", async () => ["select * from own_requests()", []], ["nurse"]], // 0200 (approval_actor directly)
    ["photo_files", async () => ["select * from photo_files(null)", []], ["nurse"]], // 0636 (approval_actor directly)
    ["photo_open", async () => ["select * from photo_open(repeat('0', 64) || '.png')", []], ["nurse"]],
    ["sign_in_look_view", async () => ["select sign_in_look_view()", []], ["owner"]], // 0647 (approval_actor directly)
    ["sign_in_key_for", async () => ["select sign_in_key_for(null)", []], ["nurse"]],
    ["catalog_off_here", async () => ["select catalog_off_here()", []], ["doctor"]], // 0662 (12): approval_actor directly
    ["doctor_listing_hours", async (_t, me) => ["select doctor_listing_hours($1)", [me.staffId]], ["owner"]], // 0671: approval_actor directly
    ["report_k27", async () => ["select report_k27(current_date, current_date, null)", []], ["manager"]],
    ["report_treatments", async () => ["select report_treatments(current_date, current_date, null)", []], ["manager"]], // 0236, with the four below
    ["report_treatment_stops", async () => ["select report_treatment_stops(current_date, current_date, null)", []], ["manager"]],
    ["report_clinic_cancellations", async () => ["select report_clinic_cancellations(current_date, current_date, null)", []], ["manager"]],
    ["report_lead_assignees", async () => ["select report_lead_assignees(current_date, current_date, null)", []], ["owner"]],
    ["audit_unusual", async () => ["select audit_unusual(current_date, current_date, null, null, 10)", []], ["owner"]],
  ];
  for (const [name, call, roles] of cases) {
    it(`${name}: an actor ended after the transaction started is refused without the lock`, async () => {
      const t = await tenant();
      const ender = await person(t, ["owner"]);
      const me = await person(t, roles, t.branch);
      const [sql, args] = await call(t, me);
      const tx = await bound(me);
      await endMembership(ender, me);
      const e = await errOf(tx.q(sql, args));
      await tx.done();
      expect(e).toMatchObject({ code: "42501" });
      expect(e.message).toContain("ERR_FORBIDDEN: bound context is not an active membership with that role and branch");
      expect(e.message).not.toContain("tenant_actor_lock");
    });
    it(`${name}: answers while a writer holds staff_access`, async () => {
      const t = await tenant();
      const ender = await person(t, ["owner"]);
      const other = await person(t, ["nurse"], t.branch);
      const me = await person(t, roles, t.branch);
      const [sql, args] = await call(t, me);
      // staff_end_membership takes the tenant's staff_access lock (tenant_actor_lock) and keeps it until its transaction ends
      const holder = await endMembership(ender, other, { commit: false });
      const tx = await bound(me);
      await tx.q("set local lock_timeout = '2s'");
      const e = await errOf(tx.q(sql, args));
      await tx.done();
      await holder.done();
      expect(e).toEqual({ code: "ok", message: "" });
    });
  }
});

describe("2.18 the lists and sheets that only read judge the actor on the wall clock without the staff_access lock (0365)", () => {
  // As 2.17, for kasir_reader, stock_reader, stock_cost_reader, lead_reader, material_reader, template_reader and the lists 0365 names. An actor ended
  // before the call is refused as before; an ending that has not committed yet orders the read before itself. An unknown id is answered "not found",
  // which is an answer too: what may not happen is the wait (55P03) or a refusal of an actor who is still there.
  const cases: [string, (t: T, me: P) => Promise<[string, unknown[]]>, Role[]][] = [
    ["addition_visit_list", async () => ["select addition_visit_list($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["automation_log_list", async () => ["select automation_log_list(null, 'all')", []], ["manager"]],
    ["balance_get", async () => ["select balance_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["balance_payout_options", async () => ["select balance_payout_options($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["campaigns_list", async () => ["select campaigns_list()", []], ["manager"]],
    ["campaign_workspace_list", async () => ["select campaign_workspace_list()", []], ["owner"]],
    ["cash_move_receipt", async () => ["select * from cash_move_receipt($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["cash_shift_cash", async () => ["select * from cash_shift_cash($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["cash_floats", async () => ["select cash_floats(null)", []], ["manager"]],
    ["cash_drawer_options", async () => ["select cash_drawer_options('branch', null)", []], ["manager"]],
    ["cash_drawer_of", async () => ["select cash_drawer_of($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["cash_shift_float", async () => ["select * from cash_shift_float(null)", []], ["manager"]],
    ["cash_shift_get", async () => ["select cash_shift_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["cash_shift_list", async () => ["select cash_shift_list(null, null)", []], ["manager"]],
    ["cash_shift_mine", async () => ["select cash_shift_mine(null)", []], ["manager"]],
    ["cash_shift_unbilled", async () => ["select cash_shift_unbilled($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["cash_shift_undivided", async () => ["select * from cash_shift_undivided(null)", []], ["manager"]],
    ["consultation_fee_get", async () => ["select consultation_fee_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["control_list", async () => ["select control_list($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["depot_get", async () => ["select depot_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["depot_list", async () => ["select depot_list(null)", []], ["pharmacist"]],
    ["discount_manual_list", async () => ["select discount_manual_list(null)", []], ["owner"]],
    ["followup_get", async () => ["select followup_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["followup_list", async () => ["select followup_list(null, null, null)", []], ["manager"]],
    ["goods_receipt_list", async () => ["select goods_receipt_list(null, 10)", []], ["pharmacist"]],
    ["inbox_list", async () => ["select inbox_list(null, null)", []], ["fo_cashier"]],
    ["inbox_thread_get", async () => ["select inbox_thread_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["instalment_schedule_get", async () => ["select instalment_schedule_get($1, null)", ["00000000-0000-7000-8000-000000000000"]], ["fo_cashier"]],
    ["invoice_get", async () => ["select invoice_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["kasir_counter_items", async () => ["select kasir_counter_items(null, null)", []], ["manager"]],
    ["kasir_former_prices", async () => ["select kasir_former_prices(null, '{}'::uuid[])", []], ["manager"]],
    ["kasir_invoice_get", async () => ["select kasir_invoice_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["kasir_waiting", async () => ["select kasir_waiting($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]], // 0675
    ["kasir_queue", async () => ["select kasir_queue(null)", []], ["manager"]],
    ["kasir_open_bills", async () => ["select kasir_open_bills(null, 1)", []], ["manager"]],
    ["kasir_visit_lines", async () => ["select kasir_visit_lines($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["lead_get", async () => ["select lead_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["lead_list", async () => ["select lead_list(null, null)", []], ["bc"]],
    ["material_issue_queue", async () => ["select material_issue_queue()", []], ["pharmacist"]],
    ["material_leftover_get", async () => ["select material_leftover_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["material_leftover_list", async () => ["select material_leftover_list()", []], ["nurse"]],
    ["material_request_get", async () => ["select material_request_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["material_requests_for_visit", async () => ["select material_requests_for_visit($1)", ["00000000-0000-7000-8000-000000000000"]], ["doctor"]],
    ["material_return_list", async () => ["select material_return_list()", []], ["pharmacist"]],
    ["package_contents_get", async () => ["select package_contents_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["package_extension_get", async () => ["select package_extension_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["package_patient_get", async () => ["select package_patient_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["package_patient_search", async () => ["select package_patient_search('ab')", []], ["manager"]],
    ["package_sharing_get", async () => ["select package_sharing_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["owner"]],
    ["catalog_stopped", async () => ["select catalog_stopped()", []], ["fo_cashier"]],
    ["payable_overview", async () => ["select payable_overview(null)", []], ["manager"]],
    ["payment_mock_status", async () => ["select payment_mock_status($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["petty_cash_get", async () => ["select * from petty_cash_get(null, current_date, current_date)", []], ["manager"]],
    ["piutang_get", async () => ["select piutang_get(null)", []], ["manager"]],
    ["receivable_source", async () => ["select receivable_source($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["po_approval_get", async () => ["select po_approval_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["po_get", async () => ["select po_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["po_last_prices", async () => ["select * from po_last_prices(null)", []], ["manager"]],
    ["po_list", async () => ["select po_list(null, null)", []], ["manager"]],
    ["promo_code_check", async (t) => ["select promo_code_check('KODE-1', gen_random_uuid(), $1)", [t.branch]], ["fo_cashier"]],
    ["promo_codes_list", async () => ["select promo_codes_list()", []], ["admin_pusat"]],
    ["purchasing_context", async () => ["select purchasing_context()", []], ["pharmacist"]],
    ["receipt_get", async () => ["select receipt_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["refund_get", async () => ["select refund_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["refund_list", async () => ["select * from refund_list(null, null, null, 0)", []], ["manager"]],
    ["refund_invoice_picks", async () => ["select refund_invoice_picks()", []], ["manager"]],
    ["kasir_invoice_search", async () => ["select kasir_invoice_search('Uji')", []], ["manager"]],
    ["cash_drawer_holds", async (t) => ["select cash_drawer_holds($1, 1)", [t.branch]], ["manager"]],
    ["refund_invoice_search", async () => ["select refund_invoice_search(null)", []], ["manager"]],
    ["refund_line_options", async () => ["select refund_line_options($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["simulasi_list", async () => ["select simulasi_list(null)", []], ["manager"]],
    ["stock_alert_list", async () => ["select stock_alert_list(null)", []], ["pharmacist"]],
    ["stock_branch_overview", async () => ["select stock_branch_overview()", []], ["manager"]],
    ["stock_card", async () => ["select stock_card($1, null, 10)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["stock_context", async () => ["select stock_context()", []], ["pharmacist"]],
    ["stock_cost_list", async () => ["select stock_cost_list(null)", []], ["manager"]],
    ["stock_count_get", async () => ["select stock_count_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["stock_item_list", async () => ["select stock_item_list(null)", []], ["manager"]],
    ["stock_movement_value_list", async () => ["select stock_movement_value_list($1, null, 10)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["stock_release_list", async () => ["select stock_release_list($1, null)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["supplier_batches", async () => ["select supplier_batches($1, null)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["supplier_get", async () => ["select supplier_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["pharmacist"]],
    ["supplier_list", async () => ["select supplier_list()", []], ["manager"]],
    ["supplier_return_list", async () => ["select supplier_return_list(null)", []], ["pharmacist"]],
    ["survey_list", async () => ["select survey_list(null, null, null)", []], ["manager"]],
    ["survey_summary", async () => ["select survey_summary(null, null, null)", []], ["manager"]],
    ["target_list", async () => ["select target_list(null, null)", []], ["owner"]],
    ["target_mine", async () => ["select target_mine(null)", []], ["bc"]],
    ["tax_profile_get", async () => ["select tax_profile_get()", []], ["manager"]],
    ["template_list", async () => ["select template_list(null)", []], ["facility_head"]],
    ["transfer_case", async () => ["select transfer_case($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["transfer_difference_list", async () => ["select transfer_difference_list(null)", []], ["pharmacist"]],
    ["transfer_file", async () => ["select transfer_file('transfer', $1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["transfer_get", async () => ["select transfer_get($1)", ["00000000-0000-7000-8000-000000000000"]], ["manager"]],
    ["transfer_list", async () => ["select transfer_list(null, null)", []], ["pharmacist"]],
    ["wa_templates_list", async () => ["select wa_templates_list()", []], ["manager"]],
  ];
  for (const [name, call, roles] of cases) {
    it(`${name}: an actor ended after the transaction started is refused without the lock`, async () => {
      const t = await tenant();
      const ender = await person(t, ["owner"]);
      const me = await person(t, roles, t.branch);
      const [sql, args] = await call(t, me);
      const tx = await bound(me);
      await endMembership(ender, me);
      const e = await errOf(tx.q(sql, args));
      await tx.done();
      expect(e).toMatchObject({ code: "42501" });
      expect(e.message).toContain("ERR_FORBIDDEN: bound context is not an active membership with that role and branch");
    });
    it(`${name}: does not wait while a writer holds staff_access`, async () => {
      const t = await tenant();
      const ender = await person(t, ["owner"]);
      const other = await person(t, ["nurse"], t.branch);
      const me = await person(t, roles, t.branch);
      const [sql, args] = await call(t, me);
      const holder = await endMembership(ender, other, { commit: false });
      const tx = await bound(me);
      await tx.q("set local lock_timeout = '2s'");
      const e = await errOf(tx.q(sql, args));
      await tx.done();
      await holder.done();
      expect(["ok", "P0002", "22023", "42501"]).toContain(e.code); // 42501 only as a role's own refusal (six cases use a role that may not read)
      expect(e.message).not.toMatch(/bound context is not an active membership/);
    });
  }
});

describe("2.2 a writer that waited on staff_access while the actor was ended is refused", () => {
  it("role_assign: waits, then 42501 from tenant_actor_lock, no role row", async () => {
    const t = await tenant();
    const ender = await person(t, ["owner"]);
    const me = await person(t, ["owner"]);
    const target = await person(t, ["fo_cashier"], t.branch);
    const holder = await endMembership(ender, me, { commit: false }); // holds staff_access, end uncommitted
    const tx = await bound(me);
    const p = errOf(tx.q("select role_assign($1, 'finance')", [target.staffId]));
    await waitingOnLock(tx.pid);
    await holder.q("commit");
    const e = await p;
    expect(e).toMatchObject({ code: "42501" });
    expect(e.message).toContain(TAL);
    await tx.done();
    expect((await h.admin.query(`select count(*)::int n from staff_roles where staff_id = $1 and role = 'finance'`, [target.staffId])).rows[0].n).toBe(0);
  });

  it("approval_decide: waits, then 42501 from tenant_actor_lock", async () => {
    const t = await tenant();
    const ender = await person(t, ["owner"]);
    const me = await person(t, ["owner"]);
    const fin = await person(t, ["finance"]);
    const rq = await bound(fin);
    const id = (await rq.q("select approval_request('refund_exception', 'sale', gen_random_uuid(), 'alasan', $1, 1000) as id", [t.branch])).rows[0].id as string;
    await rq.q("commit");
    const holder = await endMembership(ender, me, { commit: false });
    const tx = await bound(me);
    const p = errOf(tx.q("select approval_decide($1, true, null)", [id]));
    await waitingOnLock(tx.pid);
    await holder.q("commit");
    const e = await p;
    expect(e).toMatchObject({ code: "42501" });
    expect(e.message).toContain(TAL);
    await tx.done();
    expect((await h.admin.query(`select state from approvals where id = $1`, [id])).rows[0].state).toBe("pending");
  });
});

describe("2.3 a target ended while role_assign waits is not found", () => {
  it("P0002, no role row", async () => {
    const t = await tenant();
    const ender = await person(t, ["owner"]);
    const me = await person(t, ["owner"]);
    const target = await person(t, ["fo_cashier"], t.branch);
    // The assigner's transaction starts (its now() is pinned) BEFORE the end is written, so a
    // target check on now() would still see the membership as active after the end commits.
    const tx = await bound(me);
    const holder = await endMembership(ender, target, { commit: false });
    const p = errOf(tx.q("select role_assign($1, 'finance')", [target.staffId]));
    await waitingOnLock(tx.pid);
    await holder.q("commit");
    expect((await p).code).toBe("P0002");
    await tx.done();
  });
});

describe("2.4 audit_append and notification_ack judge the actor on the wall clock", () => {
  it("audit_append in a transaction bound before the end, called after it commits: refused", async () => {
    const t = await tenant();
    const ender = await person(t, ["owner"]);
    const me = await person(t, ["owner"]);
    const tx = await bound(me);
    await endMembership(ender, me);
    // Refused by the FIRST check (no wait involved), so its message is the first check's, not the
    // post-lock re-check's: a first check on now() would pass and leave only the re-check.
    const e = await errOf(tx.q("select audit_append('settings_change', 'staff', $1, 'success', 'x')", [me.staffId]));
    expect(e.code).toBe("42501");
    expect(e.message).toBe("bound context is not an active membership with that role and branch");
    await tx.done();
  });

  it("notification_ack: refused after the end", async () => {
    const t = await tenant();
    const ender = await person(t, ["owner"]);
    const me = await person(t, ["fo_cashier"], t.branch);
    // A notification addressed to me (raised in a committed service transaction), so the ack
    // reaches its actor check instead of not-found.
    const svc = await bound(ender);
    const id = (await svc.q("select notification_raise('test_staff_alert', null, $1, $2, 'visit', gen_random_uuid(), null) as id", [me.staffId, t.branch])).rows[0].id as string;
    await svc.q("commit");
    const tx = await bound(me);
    await endMembership(ender, me);
    const e = await errOf(tx.q("select notification_ack($1)", [id]));
    expect(e.code, e.message).toBe("42501");
    await tx.done();
  });

  it("4b. a caller that waited on the audit lock while its membership was ended is refused", async () => {
    const t = await tenant();
    const ender = await person(t, ["owner"]);
    const me = await person(t, ["owner"]);
    const holder = await endMembership(ender, me, { commit: false }); // holds staff_access and the audit lock
    const tx = await bound(me);
    // The membership is still active in me's snapshot and on the wall clock (uncommitted end):
    // the first check passes, then audit_append waits on the audit lock.
    const p = errOf(tx.q("select audit_append('settings_change', 'staff', $1, 'success', 'x')", [me.staffId]));
    await waitingOnLock(tx.pid);
    await holder.q("commit");
    const e = await p;
    expect(e.code).toBe("42501");
    expect(e.message).toBe("bound context ended while waiting for the audit lock");
    await tx.done();
  });

  for (const what of ["role", "branch"] as const) {
    it(`4c. the acting ${what} removed while audit_append waits on the audit lock: refused (review r1)`, async () => {
      const t = await tenant();
      const own = await person(t, ["owner"]);
      const me = await person(t, ["manager"], t.branch);
      const other = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'B2', 'Cabang 2', 'Asia/Jakarta') returning id`, [t.tenantId])).rows[0].id as string;
      const chg = await bound(own); // holds staff_access, then the audit lock through its own audit
      if (what === "role") await chg.q("select staff_role_remove($1, 'manager')", [me.staffId]);
      else {
        await chg.q("select staff_branch_set($1, 'manager', $2, true)", [me.staffId, other]);
        await chg.q("select staff_branch_set($1, 'manager', $2, false)", [me.staffId, t.branch]);
      }
      const tx = await bound(me);
      const p = errOf(tx.q("select audit_append('settings_change', 'staff', $1, 'success', 'x')", [me.staffId]));
      await waitingOnLock(tx.pid);
      await chg.q("commit");
      const e = await p;
      expect(e.code).toBe("42501");
      expect(e.message).toBe("bound context ended while waiting for the audit lock");
      await tx.done();
    });
  }
});

describe("2.9 B-02: ending a membership is always allowed by memberships_vendor_guard", () => {
  it("vendor staff without an approved dual identity: the end succeeds, a non-ending change is refused", async () => {
    const t = await tenant();
    const own = await person(t, ["owner"]);
    const vs = await person(t, ["fo_cashier"], t.branch);
    // The clinic member then becomes active vendor staff with no approved dual identity: the
    // guard refuses any membership change of that account except the end.
    await h.admin.query(`insert into vendor_staff (account_id, display_name) values ($1, 'Staf Vendor')`, [vs.acc]);
    const bad = await errOf(h.admin.query(`update memberships set effective_from = effective_from - interval '1 day' where id = $1`, [vs.membershipId]));
    expect(bad.code).toBe("42501");
    const end = await bound(own);
    const e = await errOf(end.q("select staff_end_membership($1)", [vs.staffId]));
    expect(e.code, e.message).toBe("ok");
    await end.q("commit");
    expect((await h.admin.query(`select effective_to is not null as ended from memberships where id = $1`, [vs.membershipId])).rows[0].ended).toBe(true);
  });
});

describe("2.10 B-03: clinic_app cannot read evidence_approvals.seq", () => {
  it("column privilege denied; every other column allowed", async () => {
    const r = (await h.admin.query(
      `select a.attname, has_column_privilege('clinic_app', 'public.evidence_approvals', a.attname, 'SELECT') as ok
         from pg_attribute a where a.attrelid = 'public.evidence_approvals'::regclass and a.attnum > 0 and not a.attisdropped order by a.attnum`,
    )).rows as { attname: string; ok: boolean }[];
    expect(r.filter((x) => !x.ok).map((x) => x.attname)).toEqual(["seq"]);
  });
});

describe("2.11 B-04: membership_revocations refuses TRUNCATE", () => {
  it("as the table owner", async () => {
    expect((await errOf(h.admin.query("truncate public.membership_revocations"))).code).not.toBe("ok");
  });
});

describe("2.12 lock order: staff_access before the approval row", () => {
  // Pair a: setting_draft_decide beside approval_decide (Owner). Pair b: setting_draft_cancel
  // beside approval_cancel (the requesting Admin Pusat). Same shape, the same approval X.
  for (const pair of ["decide", "cancel"] as const) {
    it(`setting_draft_${pair} waits on staff_access without holding the approval row; no deadlock`, async () => {
      const t = await tenant();
      const own = await person(t, ["owner"]);
      const ap = await person(t, ["admin_pusat"]);
      // An Owner-approved draft by Admin Pusat (SET-6, setting_change_owner), then its approval id.
      const dr = await bound(ap);
      const draft = await errOf(dr.q("select setting_set('SET-6', null, '50000'::jsonb, now(), 'usul batas', false) as r"));
      expect(draft.code, draft.message).toBe("ok");
      await dr.q("commit");
      const approval = (await h.admin.query(`select approval_id from setting_versions where tenant_id = $1 and state = 'draft' and approval_id is not null limit 1`, [t.tenantId])).rows[0].approval_id as string;
      const actor = pair === "decide" ? own : ap;
      const plain = pair === "decide" ? "select approval_decide($1, true, null)" : "select approval_cancel($1)";
      const wrapped = pair === "decide" ? "select setting_draft_decide($1, true, null)" : "select setting_draft_cancel($1)";

      const holder = await bound(own); // T0 holds staff_access
      await holder.q("select pg_advisory_xact_lock(hashtextextended('staff_access:' || $1::text, 0))", [t.tenantId]);
      const t2 = await bound(actor);
      // Each transaction commits as soon as its call returns: T2 holds staff_access until then, and
      // T1 waits behind it (the order under test), so awaiting both before committing would hang.
      const p2 = errOf(t2.q(plain, [approval])).then(async (e) => (await t2.q(e.code === "ok" ? "commit" : "rollback"), e));
      await waitingOnLock(t2.pid);
      const t1 = await bound(actor);
      const p1 = errOf(t1.q(wrapped, [approval])).then(async (e) => (await t1.q(e.code === "ok" ? "commit" : "rollback"), e));
      await waitingOnLock(t1.pid);
      // T1 waits on staff_access and does not hold the approval row.
      expect((await h.admin.query(`select count(*)::int n from pg_locks l where l.pid = $1 and l.relation = 'public.approvals'::regclass`, [t1.pid])).rows[0].n).toBe(0);
      const probe = await h.admin.query("begin").then(() => errOf(h.admin.query(`select 1 from approvals where id = $1 for update nowait`, [approval])));
      await h.admin.query("rollback");
      expect(probe.code).toBe("ok");
      await holder.q("commit");
      const [e1, e2] = await Promise.all([p1, p2]);
      for (const e of [e1, e2]) expect(e.code).not.toBe("40P01");
      // One succeeds; the other sees it already decided or cancelled (a domain error), never a deadlock.
      expect([e1.code, e2.code].filter((c) => c === "ok")).toHaveLength(1);
    });
  }
});

describe("2.13 R1-M3: staff_invite_accept waits on staff_access and sees the inviter ended", () => {
  it("the inviter is ended while the accept waits: refused, no membership created", async () => {
    const t = await tenant();
    const ender = await person(t, ["owner"]);
    const inviter = await person(t, ["admin_pusat"]);
    const email = `undangan${++n}@klinik-sintetis.test`;
    const hash = createHash("sha256").update(`hyg008a-${n}-${t.tenantId}`).digest("hex"); // the column holds a sha256 hex
    const iv = await bound(inviter);
    const inv = await errOf(iv.q("select staff_invite($1, 'Calon', array['fo_cashier'], array[$2::uuid], $3, 7)", [email, t.branch, hash]));
    expect(inv.code, inv.message).toBe("ok");
    await iv.q("commit");
    const acc = (await h.admin.query(`insert into auth_user (name, email) values ('Calon', $1) returning id`, [email])).rows[0].id as string;
    const holder = await endMembership(ender, inviter, { commit: false }); // holds staff_access
    const ac = testClient({ connectionString: appUrl, application_name: "hyg008a:accept" });
    await ac.connect();
    opened.push(ac);
    const pid = (await ac.query("select pg_backend_pid() as pid")).rows[0].pid as number;
    const p = errOf(ac.query("select * from staff_invite_accept($1, $2)", [hash, acc]));
    await waitingOnLock(pid);
    // It waits on staff_access (advisory), holding no invitation row: the order is
    // staff_access -> invitation, as staff_end_membership -> staff_invitations_recheck.
    const held = (await h.admin.query(`select l.locktype, l.granted from pg_locks l where l.pid = $1`, [pid])).rows as { locktype: string; granted: boolean }[];
    expect(held.find((l) => !l.granted)?.locktype).toBe("advisory");
    // Resolving the tenant from the token reads the table (AccessShareLock); a FOR UPDATE row lock
    // would also take RowShareLock on it. That one must not be held while it waits.
    const modes = (await h.admin.query(`select mode from pg_locks where pid = $1 and relation = 'public.staff_invitations'::regclass and granted`, [pid])).rows.map((x) => x.mode as string);
    expect(modes).not.toContain("RowShareLock");
    await holder.q("commit");
    const e = await p;
    expect(e.code).toBe("P0002");
    expect((await h.admin.query(`select count(*)::int n from memberships where account_id = $1`, [acc])).rows[0].n).toBe(0);
  });
});

describe("2.16 R1-L1: an owner invitation that expires while its accept waits on staff_access", () => {
  it("is refused (the expiry is judged again after the wait, on the wall clock)", async () => {
    const t = await tenant();
    const blockerOwner = await person(t, ["admin_pusat"]); // only to hold staff_access; no Owner yet
    const acc = (await h.admin.query(`insert into auth_user (name, email) values ('Pemilik', $1) returning id`, [`pemilik${++n}@klinik-sintetis.test`])).rows[0];
    const email = (await h.admin.query(`select email from auth_user where id = $1`, [acc.id])).rows[0].email as string;
    const vs1 = (await h.admin.query(`insert into auth_user (name, email) values ('V1', $1) returning id`, [`v1.${n}@vendor-sintetis.test`])).rows[0].id as string;
    const vs2 = (await h.admin.query(`insert into auth_user (name, email) values ('V2', $1) returning id`, [`v2.${n}@vendor-sintetis.test`])).rows[0].id as string;
    const req = (await h.admin.query(`insert into vendor_staff (account_id, display_name) values ($1, 'Onboarding') returning id`, [vs1])).rows[0].id as string;
    const appr = (await h.admin.query(`insert into vendor_staff (account_id, display_name) values ($1, 'Pemilik Platform') returning id`, [vs2])).rows[0].id as string;
    const hash = createHash("sha256").update(`owner-${n}-${t.tenantId}`).digest("hex");
    // The accepter starts first: its now() (T_start) is pinned before the invitation exists.
    const ac = testClient({ connectionString: appUrl, application_name: "hyg008a:owner-accept" });
    await ac.connect();
    opened.push(ac);
    const pid = (await ac.query("select pg_backend_pid() as pid")).rows[0].pid as number;
    await ac.query("begin");
    const tStart = (await ac.query("select now() as t")).rows[0].t as Date;
    // Fixture (table owner, a direct insert, guard not involved): issued, expiring 300 ms after T_start.
    await h.admin.query(
      `insert into tenant_owner_invitations (tenant_id, email, display_name, requested_by, state, approved_by, approved_at, token_hash, expires_at)
       values ($1, $2, 'Pemilik Sintetis', $3, 'issued', $4, now(), $5, $6::timestamptz + interval '300 milliseconds')`,
      [t.tenantId, email, req, appr, hash, tStart]);
    const blocker = await bound(blockerOwner);
    await blocker.q("select pg_advisory_xact_lock(hashtextextended('staff_access:' || $1::text, 0))", [t.tenantId]);
    const p = errOf(ac.query("select * from tenant_owner_invite_accept($1, $2)", [hash, acc.id]));
    await waitingOnLock(pid);
    // Release only after the wall clock is past the expiry (bounded; failure only).
    await until("wall clock past the expiry", () => h.admin.query(`select clock_timestamp() > $1::timestamptz + interval '300 milliseconds' as past`, [tStart]).then((r) => r.rows[0].past as boolean), (x) => x);
    await blocker.q("commit");
    const e = await p;
    expect(e).toMatchObject({ code: "P0002", message: "ERR_NOT_FOUND: invitation not valid" });
    await ac.query("rollback");
    expect((await h.admin.query(`select count(*)::int n from memberships where account_id = $1`, [acc.id])).rows[0].n).toBe(0);
  });
});

describe("2.13b staff_invite_accept with an unknown token (review r1)", () => {
  it("is refused at once with the generic not-found and takes no staff_access", async () => {
    const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`tak${++n}@klinik-sintetis.test`])).rows[0].id as string;
    const c = testClient({ connectionString: appUrl });
    await c.connect();
    opened.push(c);
    await c.query("begin");
    const e = await errOf(c.query("select * from staff_invite_accept($1, $2)", ["0".repeat(64), acc]));
    expect(e).toMatchObject({ code: "P0002", message: "ERR_NOT_FOUND: invitation not valid" });
    await c.query("rollback");
    const body = (await h.admin.query(`select pg_get_functiondef('public.staff_invite_accept(text, uuid)'::regprocedure) as d`)).rows[0].d as string;
    expect(body).toContain("WHERE i.token_hash = p_token_hash AND i.tenant_id = v_role_id FOR UPDATE");
  });
});

describe("2.14 read-only approval_actor callers judge on the wall clock", () => {
  it("role_owner_grants_mine after the end commits: refused", async () => {
    const t = await tenant();
    const ender = await person(t, ["owner"]);
    const me = await person(t, ["owner"]);
    const tx = await bound(me);
    await endMembership(ender, me);
    expect((await errOf(tx.q("select * from role_owner_grants_mine()"))).code).toBe("42501");
    await tx.done();
  });
  it("approval_subject (0196) after the end commits: refused", async () => {
    const t = await tenant();
    const ender = await person(t, ["owner"]);
    const me = await person(t, ["owner"]);
    const tx = await bound(me);
    await endMembership(ender, me);
    const e = await errOf(tx.q("select approval_subject('00000000-0000-7000-8000-000000000000')"));
    expect(e).toMatchObject({ code: "42501" });
    expect(e.message).toContain("bound context is not an active membership with that role and branch");
    await tx.done();
  });
  it("exam_earlier (0662) after the end commits: refused", async () => {
    const t = await tenant();
    const ender = await person(t, ["owner"]);
    const me = await person(t, ["doctor"], t.branch);
    const tx = await bound(me);
    await endMembership(ender, me);
    const e = await errOf(tx.q("select exam_earlier('00000000-0000-7000-8000-000000000000', null)"));
    expect(e).toMatchObject({ code: "42501" });
    expect(e.message).toContain("bound context is not an active membership with that role and branch");
    await tx.done();
  });
});

describe("2.15 evidence_decisions: the app's read of decisions", () => {
  it("is executable by clinic_app only and returns no seq", async () => {
    const r = (await h.admin.query(
      `select has_function_privilege('clinic_app', 'public.evidence_decisions(uuid)', 'EXECUTE') as app,
              has_function_privilege('clinic_operator', 'public.evidence_decisions(uuid)', 'EXECUTE') as op`,
    )).rows[0];
    expect(r).toEqual({ app: true, op: false });
    const cols = (await h.admin.query(`select unnest(proargnames) a from pg_proc where proname = 'evidence_decisions'`)).rows.map((x) => x.a as string);
    expect(cols).not.toContain("seq");
  });

  it("returns another tenant's decisions to nobody; its own tenant reads them newest first", async () => {
    // Tenant B has a real decision (written by the table owner: the fixture, not the path under
    // test). A's owner asks for B's item: nothing. B's owner gets it.
    const tb = await tenant();
    const ownB = await person(tb, ["owner"]);
    const item = (await h.admin.query(`select id from evidence_items where tenant_id = $1 and obligation_key = 'tax_advice'`, [tb.tenantId])).rows[0]?.id as string | undefined
      ?? (await h.admin.query(`insert into evidence_items (tenant_id, obligation_key, state) values ($1, 'tax_advice', 'submitted') returning id`, [tb.tenantId])).rows[0].id as string;
    const file = (await h.admin.query(
      `insert into evidence_files (tenant_id, item_id, version, file_name, media_type, size_bytes, sha256, content, expert_name, document_date, uploaded_by, uploaded_name, uploaded_as)
       values ($1, $2, 1, 'b.pdf', 'application/pdf', 4, encode(sha256('\\x25504446'::bytea), 'hex'), '\\x25504446', 'Ahli B', current_date, $3, 'Pemilik B', 'owner') returning id`,
      [tb.tenantId, item, ownB.staffId])).rows[0].id as string;
    await h.admin.query(
      `insert into evidence_approvals (item_id, tenant_id, file_id, decision, reason, decided_by, decided_as, decided_name)
       values ($1, $2, $3, 'rejected', 'alasan rahasia B', $4, 'owner', 'Pemilik B')`, [item, tb.tenantId, file, ownB.staffId]);
    const ta = await tenant();
    const ownA = await person(ta, ["owner"]);
    const tx = await bound(ownA);
    expect((await tx.q("select * from evidence_decisions($1)", [item])).rows).toEqual([]);
    await tx.done();
    const txb = await bound(ownB);
    expect((await txb.q("select reason from evidence_decisions($1)", [item])).rows.map((x) => x.reason)).toEqual(["alasan rahasia B"]);
    await txb.done();
  });
});

describe("2.15b evidence_decisions: order and area (review r2)", () => {
  // A finance upload of tax_advice in tenant T (fixture by the table owner), decided by two owners.
  async function evidence(t: T, uploader: P) {
    const item = (await h.admin.query(`select id from evidence_items where tenant_id = $1 and obligation_key = 'tax_advice'`, [t.tenantId])).rows[0]?.id as string | undefined
      ?? (await h.admin.query(`insert into evidence_items (tenant_id, obligation_key, state) values ($1, 'tax_advice', 'submitted') returning id`, [t.tenantId])).rows[0].id as string;
    const file = (await h.admin.query(
      `insert into evidence_files (tenant_id, item_id, version, file_name, media_type, size_bytes, sha256, content, expert_name, document_date, uploaded_by, uploaded_name, uploaded_as)
       values ($1, $2, 1, 't.pdf', 'application/pdf', 4, encode(sha256('\\x25504446'::bytea), 'hex'), '\\x25504446', 'Ahli', current_date, $3, 'Keuangan', 'finance') returning id`,
      [t.tenantId, item, uploader.staffId])).rows[0].id as string;
    await h.admin.query(`update evidence_items set state = 'submitted' where id = $1`, [item]);
    return { item, file };
  }

  it("a decider that started first but waited on staff_access is listed as the latest; the list agrees with the gate", async () => {
    const t = await tenant();
    const fin = await person(t, ["finance"]);
    const o1 = await person(t, ["owner"]);
    const o2 = await person(t, ["owner"]);
    const { item, file } = await evidence(t, fin);
    // D2 starts first (its now() is earlier), then waits behind D1 on staff_access.
    const d2 = await bound(o2);
    const d1 = await bound(o1);
    await d1.q("select evidence_decide($1, $2, 'approved', null, null)", [item, file]); // D1 holds staff_access
    const p2 = errOf(d2.q("select evidence_decide($1, $2, 'revoked', 'dicabut', null)", [item, file]));
    await waitingOnLock(d2.pid);
    // D2 waits on staff_access (advisory), not on the item row.
    const waits = (await h.admin.query(`select locktype from pg_locks where pid = $1 and not granted`, [d2.pid])).rows.map((x) => x.locktype as string);
    expect(waits).toEqual(["advisory"]);
    await d1.q("commit");
    const e2 = await p2;
    expect(e2.code, e2.message).toBe("ok");
    await d2.q("commit");
    const r = await bound(o1);
    const rows = (await r.q("select decision, decided_at from evidence_decisions($1)", [item])).rows as { decision: string; decided_at: Date }[];
    expect(rows.map((x) => x.decision)).toEqual(["revoked", "approved"]); // newest first: the waited decider
    expect(rows[0].decided_at.getTime()).toBeGreaterThan(rows[1].decided_at.getTime()); // its time is after the wait
    // The gate (evidence_item_open) reads the newest by seq too: revoked, so closed.
    await r.done();
    // evidence_item_open is internal (not granted to clinic_app): read as the table owner.
    expect((await h.admin.query("select evidence_item_open($1) as open", [item])).rows[0].open).toBe(false);
  });

  it("a same-tenant role that cannot read the area gets nothing", async () => {
    const t = await tenant();
    const fin = await person(t, ["finance"]);
    const own = await person(t, ["owner"]);
    const fh = await person(t, ["facility_head"], t.branch); // clinical area only, not tax
    const { item, file } = await evidence(t, fin);
    const d = await bound(own);
    await d.q("select evidence_decide($1, $2, 'rejected', 'kurang', null)", [item, file]);
    await d.q("commit");
    const r = await bound(fh);
    expect((await r.q("select * from evidence_decisions($1)", [item])).rows).toEqual([]);
    await r.done();
    const ok = await bound(own);
    expect((await ok.q("select decision from evidence_decisions($1)", [item])).rows.map((x) => x.decision)).toEqual(["rejected"]);
    await ok.done();
  });
});

describe("2.16b the 14-day Owner-grant lapse is judged after the staff_access wait", () => {
  it("a grant that crosses 14 days while role_owner_confirm waits on staff_access lapses instead of confirming", async () => {
    const t = await tenant();
    const own = await person(t, ["owner"]);
    const subject = await person(t, ["admin_pusat"]);
    // The subject's transaction starts first (T_start pinned).
    const tx = await bound(subject);
    const tStart = (await tx.q("select now() as t")).rows[0].t as Date;
    // Fixture (table owner; role_requests has no guard trigger): an Owner grant decided so that
    // its 14-day limit falls 300 ms after T_start.
    const g = await ownerPool.connect();
    try {
      await g.query("begin");
      const req = (await g.query(
        `insert into role_requests (tenant_id, staff_id, role, change, requested_by, requested_as, state, decided_by, decided_at)
         values ($1, $2, 'owner', 'grant', $3, 'owner', 'awaiting_confirmation', $3, $4::timestamptz - interval '14 days' + interval '300 milliseconds') returning id`,
        [t.tenantId, subject.staffId, own.staffId, tStart])).rows[0].id as string;
      await g.query("commit");
      const blocker = await bound(own);
      await blocker.q("select pg_advisory_xact_lock(hashtextextended('staff_access:' || $1::text, 0))", [t.tenantId]);
      const p = tx.q("select role_owner_confirm($1, true) as r", [req]);
      await waitingOnLock(tx.pid);
      await until("wall clock past the 14-day limit", () => h.admin.query(`select clock_timestamp() > $1::timestamptz + interval '300 milliseconds' as past`, [tStart]).then((r) => r.rows[0].past as boolean), (x) => x);
      await blocker.q("commit");
      // A lapse is recorded (not raised): the grant becomes rejected and no Owner role is created.
      expect((await p).rows[0].r).toEqual({ state: "lapsed" });
      await tx.q("commit");
      expect((await h.admin.query(`select state from role_requests where id = $1`, [req])).rows[0].state).toBe("rejected");
      expect((await h.admin.query(`select count(*)::int n from staff_roles where staff_id = $1 and role = 'owner'`, [subject.staffId])).rows[0].n).toBe(0);
    } finally {
      g.release();
    }
  });
});

