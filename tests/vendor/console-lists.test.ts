// HYG-AUDIT-11 (G-11, 19 §3 Tenant) and HYG-AUDIT-12 (G-35, UX-42), migration 0152: the Tenant list reader answers the monthly fee
// in force, the go-live date, a payment status and a health tone; the Integrasi reader answers the WABA quality and messaging limit
// per tenant and one row per number with its branch, never a phone number or Meta id, and never another tenant's rows.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { VENDOR_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { assignRole, createMembership } from "../../src/modules/org/identity";
import { bootstrapVendor, createVendorStaff, requestVendorAction, type VendorCaller } from "../../src/modules/vendor/staff/staff";
import { call } from "../../src/modules/vendor/tenants/tenants";
import { createHarness, type Harness, testPool } from "../rls/harness";

const IP = "203.0.113.42";
// The page Integrasi is folded away (AU-growth-vendor-31); the reader stays in the database for the image before this one, so its refusals stay tested.
type Integration = { tenantId: string; whatsapp: { quality: string | null; limit: number | null; branches: unknown[]; codes: unknown[] }; payments: { rejected24h: number; codes: unknown[] } };
const readIntegrations = (db: pg.Pool, c: { token: string; ip: string }, tenant: string | null) =>
  call<{ rows: Integration[] }>(db, `select vendor_console_integrations($1, $2, $3::uuid) as r`, [c.token, c.ip, tenant], { tenant });
let h: Harness;
let owner: pg.Pool;
let consoleDb: pg.Pool;
let n = 0;
let poTok: string;
let supTok: string;
let audTok: string;
let SUP: string;
// A fresh vendor request id (server_fee_versions.request_id is unique); its own throwaway tenant avoids the one-pending rule.
async function anyRequest(): Promise<string> {
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  const c = await owner.connect();
  try {
    return await requestVendorAction(c, callerOf(SUP), t, { kind: "exit" }, "Permintaan untuk fixture biaya server");
  } finally {
    c.release();
  }
}
const callerOf = (accountId: string): VendorCaller => ({ accountId, ip: IP, mfaAt: new Date() });

async function account(): Promise<string> {
  return (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('V', $1, true) returning id`, [`cl${++n}@vendor-sintetis.test`])).rows[0].id as string;
}
async function session(acc: string): Promise<string> {
  const tok = `cl${++n}${randomBytes(12).toString("hex")}`;
  await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', 'vendor', now())`, [acc, tok]);
  return tok;
}
type Clinic = { tenantId: string; branches: { id: string; code: string }[]; ownerStaff: string };
async function clinic(name: string, state = "live", codes = ["PST"]): Promise<Clinic> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [state])).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const branches = [];
  for (const code of codes) {
    const id = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, 'Asia/Jakarta') returning id`, [tenantId, code, `Cabang ${code}`])).rows[0].id as string;
    branches.push({ id, code });
  }
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('C', $1) returning id`, [`klinik${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId, accountId: acc, displayName: "Pemilik Sintetis" });
  await assignRole(h.admin, { tenantId, staffId, role: "owner" });
  return { tenantId, branches, ownerStaff: staffId };
}
// Fixture rows written directly (history tables are guarded; the guards are switched off only around the insert).
async function guarded(table: string, trigger: string, sql: string, params: unknown[]) {
  await h.admin.query(`alter table ${table} disable trigger ${trigger}`);
  try {
    await h.admin.query(sql, params);
  } finally {
    await h.admin.query(trigger === "user" ? `alter table ${table} enable trigger user` : `alter table ${table} enable always trigger ${trigger}`);
  }
}
const wibMonth = (d: number) => {
  const now = new Date();
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit" }).format(new Date(now.getFullYear(), now.getMonth() + d, 15)).slice(0, 7);
};
let inv = 0;
const invoice = (tenantId: string, due: string, state: "issued" | "paid" | "waived") =>
  guarded("vendor_invoices", "vendor_invoices_guard",
    `insert into vendor_invoices (tenant_id, number, kind, period, service_from, service_to, issue_date, due_date, fee_source, fee_amount, proration,
       amount_rupiah, vat_rupiah, total_rupiah, tax_basis, created_by, state, closed_at)
     values ($1, $2, 'monthly', $3, $4::date, $4::date, $4::date, $4::date, 'default', 1000000, '{}', 1000000, 0, 1000000, '{}', 'uji', $5, case when $5 = 'issued' then null else now() end)`,
    [tenantId, `VND-209901-${String(9000 + ++inv)}`, `20${String(10 + inv).padStart(2, "0")}-01`, due, state]);

type ListRow = { id: string; state: string; name: string | null; branches: number; fee: number | null; fee_source: string | null; go_live: string | null; payment: string | null; health: string };
const list = async (tok: string) => {
  const r = await call<{ rows: ListRow[] }>(consoleDb, `select vendor_console_tenants($1, $2) as r`, [tok, IP]);
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data.rows;
};

beforeAll(async () => {
  h = await createHarness();
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  consoleDb = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 3 }, VENDOR_GROUP_ROLE);
  const c = await owner.connect();
  try {
    const PO = await account();
    await bootstrapVendor(c, PO, "Pemilik Platform", "203.0.113.0/24", "Kantor vendor");
    SUP = await account();
    const AUD = await account();
    await createVendorStaff(c, callerOf(PO), SUP, "Staf Dukungan", ["support"]);
    await createVendorStaff(c, callerOf(PO), AUD, "Auditor Vendor", ["vendor_auditor"]);
    poTok = await session(PO);
    supTok = await session(SUP);
    audTok = await session(AUD);
  } finally {
    c.release();
  }
}, 300_000);

afterAll(async () => {
  await consoleDb?.end();
  await owner?.end();
  await h?.close();
});

describe("HYG-AUDIT-11: Tenant list columns (vendor_console_tenants)", () => {
  it("fee in force, go-live date, payment status and health, per tenant; the money only for the roles of Tagihan Server (0402)", async () => {
    const a = await clinic("PT Kolom Satu");
    const b = await clinic("PT Kolom Dua", "onboarding");
    const d = await clinic("PT Kolom Tiga");
    await guarded("tenant_lifecycle_events", "user",
      `insert into tenant_lifecycle_events (tenant_id, from_state, to_state, reason, actor_kind, actor, at)
       values ($1, 'onboarding', 'live', 'Fixture go-live daftar tenant', 'service', 'list.fixture', '2026-11-02 08:00+07')`, [a.tenantId]);
    // A version in force (this month) and a later one not yet in force; the latest in force wins.
    for (const [amount, month] of [[1_250_000, wibMonth(-1)], [1_400_000, wibMonth(0)], [1_900_000, wibMonth(2)]] as const) {
      await guarded("server_fee_versions", "server_fee_versions_guard",
        `insert into server_fee_versions (tenant_id, amount_rupiah, effective_month, reason, request_id, proposed_by, approved_by)
         values ($1, $2, $3, 'Fixture versi biaya server', $4, gen_random_uuid(), gen_random_uuid())`, [a.tenantId, amount, month, await anyRequest()]);
    }
    await invoice(a.tenantId, "2020-01-10", "paid");
    await invoice(a.tenantId, "2099-01-10", "issued"); // open, not yet due
    await invoice(d.tenantId, "2020-01-10", "issued"); // open, past due
    // d: a payment webhook rejected in the last 24 h → warning.
    await h.admin.query(
      `insert into payment_webhook_events (tenant_id, provider, provider_account, environment, provider_event_id, order_ref, signature_ok, timestamp_ok, outcome, body_sha256, received_at)
       values ($1, 'mock', 'acct-1', 'local', 'evt-l1', 'ORD-1', false, true, 'rejected_signature', repeat('a', 64), clock_timestamp())`, [d.tenantId]);

    for (const tok of [poTok, audTok]) {
      const rows = await list(tok);
      const by = (id: string) => rows.find((r) => r.id === id)!;
      expect(Object.keys(by(a.tenantId)).sort()).toEqual(["branch_code", "branches", "created_at", "fee", "fee_source", "go_live", "health", "health_reasons", "id", "name", "payment", "stage", "state", "used_days_7"]);
      expect(by(a.tenantId)).toMatchObject({ fee: 1_400_000, fee_source: "version", go_live: "2026-11-02", payment: "due", health: "ok", branches: 1 });
      expect(by(b.tenantId)).toMatchObject({ fee: 1_000_000, fee_source: "default", go_live: null, payment: "none", health: "ok", state: "onboarding" });
      expect(by(d.tenantId)).toMatchObject({ payment: "overdue", health: "warning", go_live: null });
    }
    const noMoney = { fee: null, fee_source: null, payment: null };
    for (const r of await list(supTok)) expect(r).toMatchObject(noMoney);
    // Paid when no invoice is open.
    const e = await clinic("PT Kolom Empat");
    await invoice(e.tenantId, "2020-01-10", "paid");
    expect((await list(poTok)).find((r) => r.id === e.tenantId)).toMatchObject({ payment: "paid" });
    // Review W4 F5: only waived (or credited) invoices is not "Lunas".
    const f = await clinic("PT Kolom Enam");
    await invoice(f.tenantId, "2020-01-10", "waived");
    expect((await list(poTok)).find((r) => r.id === f.tenantId)).toMatchObject({ payment: "closed" });
  });

  // The connection of SATUSEHAT itself is in clinic-follow-up.test.ts: without it a queue is a neutral line (0402).
  it("a backlog older than 15 minutes reads as alert once SATUSEHAT is connected", async () => {
    const t = await clinic("PT Kolom Lima");
    await h.admin.query(`create or replace function public.vendor_service_connected(p_tenant uuid, p_service text) returns boolean language sql stable set search_path = pg_catalog, pg_temp as $$ select true $$`);
    // A queued SATUSEHAT item 10 minutes old is not yet an alert; 20 minutes old is (OBS-4 backlog > 15 minutes).
    // Synthetic outbox rows without their visit (foreign keys off for this insert only, as tests/vendor/health.test.ts does).
    const queued = async (age: string) => {
      await h.admin.query("begin");
      try {
        await h.admin.query("set local session_replication_role = replica");
        await h.admin.query(`insert into satusehat_outbox (tenant_id, branch_id, visit_id, revision, exam_version_id, created_at)
          values ($1, $2, gen_random_uuid(), 1, gen_random_uuid(), now() - $3::interval)`, [t.tenantId, t.branches[0].id, age]);
        await h.admin.query("commit");
      } catch (e) {
        await h.admin.query("rollback");
        throw e;
      }
    };
    await queued("10 minutes");
    expect((await list(poTok)).find((r) => r.id === t.tenantId)).toMatchObject({ health: "ok" });
    await queued("20 minutes");
    expect((await list(poTok)).find((r) => r.id === t.tenantId)).toMatchObject({ health: "alert" });
  });
});

describe("HYG-AUDIT-12: WABA quality and limit per tenant and branch (vendor_console_integrations)", () => {
  it("one yellow number reports yellow for the tenant and names its branch; no phone digits; another tenant's numbers never appear", async () => {
    const t = await clinic("PT WABA Satu", "live", ["PST", "KMG"]);
    const other = await clinic("PT WABA Dua");
    let seq = 0;
    const waba = async (c: Clinic, limit: number) =>
      (await h.admin.query(`insert into waba_accounts (tenant_id, state, onboarding_channel, meta_waba_id, started_by, started_as, command_key, portfolio_messaging_limit, quality_rating)
         values ($1, 'active', 'cloud_api', $2, $3, 'owner', $4, $5, 'green') returning id`,
        [c.tenantId, `${7700000 + ++seq + n * 100}`, c.ownerStaff, `waba-cl-${randomBytes(6).toString("hex")}`, limit])).rows[0].id as string;
    const number = async (c: Clinic, wabaId: string, branchId: string | null, quality: string, phone: string) =>
      h.admin.query(`insert into wa_numbers (tenant_id, waba_id, branch_id, phone_number, phone_number_id, display_name, state, quality_rating, registration_pin_enc, pin_dek_ref, added_by, added_as, registered_at, command_key)
         values ($1, $2, $3, $4, $5, 'Klinik WA Sintetis', 'active', $6, 'v1.1.aaaa.bbbb.cccc', 'dek:v1', $7, 'owner', now(), $8)`,
        [c.tenantId, wabaId, branchId, phone, `${8800000 + ++seq + n * 100}`, quality, c.ownerStaff, `wanum-cl-${randomBytes(6).toString("hex")}`]);
    const w = await waba(t, 1000);
    await number(t, w, t.branches[0].id, "green", "+6281299911101");
    await number(t, w, t.branches[1].id, "yellow", "+6281299911102");
    const w2 = await waba(other, 250);
    await number(other, w2, other.branches[0].id, "red", "+6281299911103");

    const r = await readIntegrations(consoleDb, { token: supTok, ip: IP }, t.tenantId);
    if (!r.ok) throw new Error(JSON.stringify(r));
    expect(r.data.rows).toHaveLength(1);
    const wa = r.data.rows[0].whatsapp;
    expect(wa).toMatchObject({ quality: "yellow", limit: 1000, accountsCount: 1, activeAccounts: 1 });
    expect(wa.branches).toEqual([
      { branchId: t.branches[1].id, code: "KMG", name: "Cabang KMG", state: "active", quality: "yellow" },
      { branchId: t.branches[0].id, code: "PST", name: "Cabang PST", state: "active", quality: "green" },
    ]);
    const text = JSON.stringify(r.data);
    expect(text).not.toMatch(/6281299911/);
    expect(text).not.toContain(other.tenantId);
    expect(text).not.toContain("Klinik WA Sintetis");

    // The full list: the other tenant reports red; a tenant without a WABA reports no quality, no limit and no branch rows.
    const none = await clinic("PT WABA Tiga");
    const all = await readIntegrations(consoleDb, { token: supTok, ip: IP }, null);
    if (!all.ok) throw new Error(JSON.stringify(all));
    expect(all.data.rows.find((x) => x.tenantId === other.tenantId)!.whatsapp).toMatchObject({ quality: "red", limit: 250 });
    expect(all.data.rows.find((x) => x.tenantId === none.tenantId)!.whatsapp).toMatchObject({ quality: null, limit: null, branches: [] });
    // Still support only.
    expect(await readIntegrations(consoleDb, { token: poTok, ip: IP }, t.tenantId)).toMatchObject({ ok: false, reason: "role_not_held" });
  });

  it("HYG-AUDIT-118: a WhatsApp send without an answer for 15 minutes counts as failed in 24 hours; a fresh claim and another tenant's do not", async () => {
    const t = await clinic("PT WABA Tanpa Jawaban");
    const other = await clinic("PT WABA Tenang");
    const sending = async (c: Clinic, minutes: number) => {
      await h.admin.query("begin");
      try {
        await h.admin.query("set local session_replication_role = replica"); // no foreign rows; the guard would refuse a row born claimed
        await h.admin.query("alter table outbound_messages disable trigger outbound_messages_guard");
        await h.admin.query(`insert into outbound_messages (tenant_id, branch_id, purpose, category, template_id, patient_id, waba_id, wa_number_id, conversation_id, contact_wa_id,
             source_kind, source_id, planned_for, command_key, state, attempt_count, claimed_at)
           values ($1, $2, 'care_reminder', 'utility', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), '6281200000000',
             'appointment', gen_random_uuid(), current_date, $3, 'sending', 1, now() - make_interval(mins => $4))`, [c.tenantId, c.branches[0].id, `na-${randomBytes(6).toString("hex")}`, minutes]);
        await h.admin.query("alter table outbound_messages enable always trigger outbound_messages_guard");
      } finally {
        await h.admin.query("commit");
      }
    };
    for (const m of [16, 120, 5, 25 * 60]) await sending(t, m);
    await sending(other, 5);
    const read = async (c: Clinic) => {
      const r = await readIntegrations(consoleDb, { token: supTok, ip: IP }, c.tenantId);
      if (!r.ok) throw new Error(JSON.stringify(r));
      return r.data.rows[0].whatsapp;
    };
    expect(await read(t)).toMatchObject({ failed24h: 2, codes: [{ code: "lainnya", count: 2 }] });
    expect(await read(other)).toMatchObject({ failed24h: 0, codes: [] });
  });
});
