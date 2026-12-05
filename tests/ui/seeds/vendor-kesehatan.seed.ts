// HYG-AUDIT-61: in-repo seed for tests/ui/vendor-kesehatan.spec.ts (pnpm ui:run; not part of pnpm test).
// T-118 browser check seed (synthetic; run by scripts/ui-run.sh). Vendor: platform owner, support, vendor finance (accounts
// without TOTP: the browser enrols). Tenant A (live) with an outbox backlog: two queued WhatsApp messages (the oldest 30 minutes old, over
// the 15-minute OBS-4 backlog), a failed one with a free-text error, queued SATUSEHAT work and 20 attempts in the hour with 3 failures (15 %,
// over 5 %), a rejected payment webhook. Content sentinels sit in the source rows (contact number, error text, error path, order reference,
// sealed payload); the page must show none of them. Writes $UI_OUT/seed.json.
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, VENDOR_GROUP_ROLE } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { roleSource } from "../../../src/modules/org/identity";
import { bootstrapVendor, createVendorStaff } from "../../../src/modules/vendor/staff/staff";
import { createHarness, testPool } from "../../rls/harness";
import { completeVendorProfile } from "../../vendor/go-live-ready";

it("seeds the T-118 browser check", { timeout: 300_000 }, async () => {
  const out = process.env.UI_OUT!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const vendorUrl = h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 2 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const op = await ownerPool.connect();
  await completeVendorProfile(h.admin);
  const mk = async (email: string, name: string) => (await auth.createStaffAccount({ email, name, password })).id;
  const po = await mk("po.t118@vendor-sintetis.test", "Pemilik Platform");
  await bootstrapVendor(op, po, "Pemilik Platform", "203.0.113.0/24", "Kantor vendor");
  await h.admin.query(`update auth_user set two_factor_enabled = true where id = $1`, [po]);
  const caller = { accountId: po, ip: "203.0.113.10", mfaAt: new Date() };
  await createVendorStaff(op, caller, await mk("sup.t118@vendor-sintetis.test", "Dukungan Vendor"), "Dukungan Vendor", ["support"]);
  await createVendorStaff(op, caller, await mk("fin.t118@vendor-sintetis.test", "Keuangan Vendor"), "Keuangan Vendor", ["vendor_finance"]);
  await h.admin.query(`update auth_user set two_factor_enabled = false where id = $1`, [po]);
  const sentinels = { phone: "6281299990000", error: "Pasien Budi Sentinel HIV Bundle invalid", path: "Condition.code.sentinel", orderRef: "ORD-SENTINEL-77",
    payload: "v1.1.SentinelPayloadAbc.def.ghi" };
  const tenant = async (name: string, state: string) => {
    const id = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [id, name]);
    const branch = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'K1', 'Cabang Satu', 'Asia/Jakarta') returning id`, [id])).rows[0].id as string;
    return { id, branch };
  };
  const A = await tenant("PT Klinik Kesehatan Sintetis", "live");
  const T2 = await tenant("PT Klinik Tenang Sintetis", "live");
  // r2 (review 1d2a370d #2): an outbox receipt exhausted 3 days ago at the quiet clinic → a current dead letter, its 24-hour failures unmeasured
  await h.admin.query(`insert into event_consumers (name, event_types, max_attempts) values ('health.probe', '{HealthProbe}', 3) on conflict do nothing`);
  await h.admin.query(`insert into domain_events (tenant_id, type, aggregate_kind, aggregate_id, occurred_at) values ($1, 'HealthProbe', 'probe', gen_random_uuid(), now() - interval '3 days')`, [T2.id]);
  await h.admin.query(`update event_receipts set attempts = 3, done_at = null where tenant_id = $1`, [T2.id]);
  await h.admin.query("begin");
  await h.admin.query("set local session_replication_role = replica");
  const wa = (k: string, ago: string) => h.admin.query(
    `insert into outbound_messages (tenant_id, branch_id, purpose, category, template_id, patient_id, waba_id, wa_number_id, conversation_id, contact_wa_id,
       source_kind, source_id, planned_for, command_key, created_at)
     values ($1, $2, 'care_reminder', 'utility', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), $3,
       'appointment', gen_random_uuid(), (now() at time zone 'Asia/Jakarta')::date, $4, now() - $5::interval) returning id`,
    [A.id, A.branch, sentinels.phone, `ui-${k}-${randomBytes(4).toString("hex")}`, ago]);
  await wa("q1", "30 minutes");
  await wa("q2", "2 minutes");
  const f = (await wa("f1", "40 minutes")).rows[0].id;
  await h.admin.query(`update outbound_messages set state = 'sending', claimed_at = now() - interval '10 minutes', attempt_count = 1 where id = $1`, [f]);
  await h.admin.query(`update outbound_messages set state = 'failed', decided_at = now() - interval '10 minutes', error_code = $2 where id = $1`, [f, sentinels.error]);
  await h.admin.query(`insert into satusehat_outbox (tenant_id, branch_id, visit_id, revision, exam_version_id, created_at) values ($1, $2, gen_random_uuid(), 1, gen_random_uuid(), now() - interval '10 minutes')`, [A.id, A.branch]);
  await h.admin.query(`insert into satusehat_attempts (tenant_id, link_id, outbox_id, revision, lease_gen, verb, started_at)
                       select $1, gen_random_uuid(), gen_random_uuid(), 1, 1, 'read', now() - make_interval(mins => g) from generate_series(1, 20) g`, [A.id]);
  await h.admin.query(`update satusehat_attempts a set finished_at = a.started_at, outcome = case when x.n <= 3 then 'http_4xx' else 'ok' end,
                         error_code = case when x.n = 1 then $2 when x.n <= 3 then 'invalid_bundle' end, error_path = case when x.n = 1 then $3 end
                         from (select id, row_number() over (order by started_at) n from satusehat_attempts where tenant_id = $1) x where x.id = a.id`, [A.id, sentinels.error, sentinels.path]);
  await h.admin.query("commit");
  await h.admin.query(`insert into payment_webhook_events (tenant_id, provider, provider_account, environment, provider_event_id, order_ref, amount, signature_ok, timestamp_ok, outcome, body_sha256)
                       values ($1, 'mock', 'acct', 'local', 'evt-ui-1', $2, 1234567, false, true, 'rejected_signature', $3)`, [A.id, sentinels.orderRef, "a".repeat(64)]);
  await h.admin.query(`insert into meta_webhook_receipts (provider_event_id, kind, tenant_id, signature_ok, state, body_sha256, raw_payload_enc, payload_dek_ref, error_code)
                       values ('wamid.ui.1', 'status', $1, true, 'held_out_of_order', $2, $3, 'dek:v1', 'status_before_message')`, [A.id, "b".repeat(64), sentinels.payload]);
  // GAP-04: one worker beat and a full backup finished 3 hours ago (the backup job calls ops_record_backup as the owner)
  await h.admin.query(`select ops_worker_beat('ui-worker', 7, true, 0)`);
  await h.admin.query(`select ops_record_backup('full', now() - interval '3 hours')`);
  op.release();
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({
    password, vendor: { po: "po.t118@vendor-sintetis.test", sup: "sup.t118@vendor-sintetis.test", fin: "fin.t118@vendor-sintetis.test" },
    tenantName: "PT Klinik Kesehatan Sintetis", sentinels: Object.values(sentinels), authUrl, appUrl, vendorUrl, db: h.dbName,
  }));
  await pool.end();
  await appPool.end();
});
