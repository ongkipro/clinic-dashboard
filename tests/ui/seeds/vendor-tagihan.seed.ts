// HYG-AUDIT-61: in-repo seed for tests/ui/vendor-tagihan.spec.ts and tagihan-server.spec.ts (pnpm ui:run; not part of pnpm test).
// T-103 browser check seed (synthetic; run by scripts/ui-run.sh). Auth, app and vendor logins; a complete vendor profile with an
// evidenced non-PKP status and a test tax-treatment reference (fixture standing in for BILL-33); the fee bearer opened as "vendor" (fixture
// standing in for Q-16); the settlement rule stays UNCONFIRMED (Q-13). Vendor: platform owner, a second platform owner, vendor finance, a
// vendor auditor (accounts without TOTP: the browser enrols). Clinic A (live from 21 Nov of the previous month) with an owner, finance,
// Admin Pusat, auditor and a manager; live from the 21st three months back: the first invoice (prorated), two monthly ones and the current
// month's; one monthly one left issued for the QRIS browser case; the other PAID through the mock (a test-confirmed settlement rule flagged pending_q13 — a fixture, dropped right after, so the gate stays
// unconfirmed) for the UX-49 receipt; an unknown attempt on the first (provider timeout) so the console shows its two reviews (unknown; still open
// after its hourly reads, 0661) and the note form; the reminder worker run (UX-43 "Pengingat terkirim"). Clinic B (no invoices). Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, VENDOR_GROUP_ROLE } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { assignRole, createMembership, resolveContext, roleSource } from "../../../src/modules/org/identity";
import { bayar, runAdvice } from "../../../src/modules/vendor/billing/billing";
import { adviceSettled, SETTLED_STATUS } from "../../../src/modules/vendor/billing/fixtures";
import { mockAutolarisPort } from "../../../src/modules/vendor/billing/mock";
import { bootstrapVendor, createVendorStaff } from "../../../src/modules/vendor/staff/staff";
import { createHarness, testPool } from "../../rls/harness";
import { completeVendorProfile } from "../../vendor/go-live-ready";
import { issue, reminders } from "../../vendor/billing/issue";

it("seeds the T-103 browser check", { timeout: 300_000 }, async () => {
  process.env.DEPLOY_ENV = "local";
  const out = process.env.UI_OUT!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appLogin = await h.createLoginRole("", [APP_GROUP_ROLE]);
  const appUrl = h.urlAs(appLogin);
  const vendorUrl = h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE]));
  const exec = testPool({ connectionString: h.urlAs(await h.createLoginRole("", ["clinic_executor"])), max: 2 });
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 3 });
  const unbound = await openAppPool({ connectionString: appUrl, max: 1 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const op = await ownerPool.connect();
  await completeVendorProfile(h.admin);
  await h.admin.query(`alter table vendor_profile disable trigger user`);
  await h.admin.query(`update vendor_profile set is_pkp = false, pkp_effective_from = null, tax_evidence_ref = 'SURAT-NON-PKP-UJI' where id = 1`);
  await h.admin.query(`alter table vendor_profile enable trigger user`);
  await h.admin.query(`alter table vendor_billing_policy disable trigger vendor_billing_policy_guard`);
  await h.admin.query(`update vendor_billing_policy set channel_fee_bearer = 'vendor', fee_bearer_ref = 'UJI-Q16', tax_treatment_ref = 'SURAT-KONSULTAN-PAJAK-UJI'`);
  await h.admin.query(`alter table vendor_billing_policy enable always trigger vendor_billing_policy_guard`);
  // vendor staff
  const mk = async (email: string, name: string) => (await auth.createStaffAccount({ email, name, password })).id;
  const po = await mk("po.t103@vendor-sintetis.test", "Pemilik Platform");
  await bootstrapVendor(op, po, "Pemilik Platform", "203.0.113.0/24", "Kantor vendor");
  await h.admin.query(`update auth_user set two_factor_enabled = true where id = $1`, [po]);
  const caller = { accountId: po, ip: "203.0.113.10", mfaAt: new Date() };
  await createVendorStaff(op, caller, await mk("po2.t103@vendor-sintetis.test", "Pemilik Platform Kedua"), "Pemilik Platform Kedua", ["platform_owner"]);
  await createVendorStaff(op, caller, await mk("fin.t103@vendor-sintetis.test", "Keuangan Vendor"), "Keuangan Vendor", ["vendor_finance"]);
  await createVendorStaff(op, caller, await mk("aud.t103@vendor-sintetis.test", "Auditor Vendor"), "Auditor Vendor", ["vendor_auditor"]);
  await h.admin.query(`update auth_user set two_factor_enabled = false where id = $1`, [po]);
  // clinics
  const now = new Date();
  const wib = new Date(now.getTime() + 7 * 3_600_000); // the bills follow the month in Jakarta: on the 1st before 07.00 UTC still has the month before
  const prev = new Date(Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth() - 3, 21, 2));
  const clinic = async (name: string, live: boolean) => {
    const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ($1) returning id`, [live ? "live" : "onboarding"])).rows[0].id as string;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [t, name]);
    await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta')`, [t]);
    if (live) {
      await h.admin.query(`alter table tenant_lifecycle_events disable trigger user`);
      await h.admin.query(`insert into tenant_lifecycle_events (tenant_id, from_state, to_state, reason, actor_kind, actor, at)
        values ($1, 'onboarding', 'live', 'Seed uji tagihan server', 'service', 'seed.t103', $2)`, [t, prev]);
      await h.admin.query(`alter table tenant_lifecycle_events enable trigger user`);
    }
    return t;
  };
  const a = await clinic("PT Klinik Tagihan Sintetis", true);
  // clinic B: live, but its go-live date is ahead (no invoice yet: the empty state)
  const b = await clinic("PT Klinik Baru Sintetis", true);
  await h.admin.query(`alter table tenant_lifecycle_events disable trigger user`);
  await h.admin.query(`update tenant_lifecycle_events set at = now() + interval '20 days' where tenant_id = $1`, [b]);
  await h.admin.query(`alter table tenant_lifecycle_events enable trigger user`);
  const people: Record<string, { email: string; acc: string; role: string }> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["fin", "finance", "Rina Keuangan"], ["ap", "admin_pusat", "Andi Admin Pusat"],
    ["au", "auditor", "Auditor Internal"], ["mgr", "manager", "Maya Manajer"]] as const) {
    const email = `${key}.t103@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: a, accountId: u.id, displayName: name });
    const rid = await assignRole(h.admin, { tenantId: a, staffId, role });
    if (role === "manager") {
      const b = (await h.admin.query(`select id from branches where tenant_id = $1`, [a])).rows[0].id;
      await h.admin.query(`insert into staff_branches (tenant_id, staff_role_id, staff_id, role, branch_id) select tenant_id, id, staff_id, role, $2 from staff_roles where id = $1`, [rid, b]);
    }
    people[key] = { email, acc: u.id, role };
  }
  {
    const u = await auth.createStaffAccount({ email: "ownb.t103@klinik-sintetis.test", name: "Pemilik Klinik Baru", password });
    const { staffId } = await createMembership(ownerPool, { tenantId: b, accountId: u.id, displayName: "Pemilik Klinik Baru" });
    await assignRole(h.admin, { tenantId: b, staffId, role: "owner" });
    people.ownb = { email: "ownb.t103@klinik-sintetis.test", acc: u.id, role: "owner" };
  }
  // invoices: the first (prorated), last month's, the current month's
  await issue(h.admin, now);
  const all = (await h.admin.query(`select id, number from vendor_invoices where tenant_id = $1 order by period`, [a])).rows;
  if (all.length !== 4) throw new Error(`expected 4 invoices, got ${all.length}`);
  const inv = [all[0], all[3]];
  const paid = all[1];
  const qris = all[2]; // left issued: the browser pays it by QRIS (review r1 P1)
  await h.admin.query(`update auth_user set two_factor_enabled = true where id = $1`, [people.own.acc]);
  const port = mockAutolarisPort();
  const ctx0 = await resolveContext(appPool, people.own.acc, { tenantId: a, actingRole: "owner" });
  // last month's paid: Bayar, then a settled Advice under a test-confirmed rule (fixture; Q-13 stays open: the rule is dropped after)
  await bayar(appPool, unbound, ctx0, port, { key: crypto.randomUUID(), invoiceId: paid.id, channel: "VABNI", payer: { id: "SEED", name: "PT Klinik Tagihan Sintetis", phone: "", email: "" } });
  const amt = (await h.admin.query(`select amount_rupiah from vendor_payment_attempts where invoice_id = $1`, [paid.id])).rows[0].amount_rupiah as number;
  await h.admin.query(`insert into autolaris_settlement_rules (meaning, status, confirmed, flag, evidence_ref) values ('settled', $1, true, 'pending_q13', 'FIXTURE-Q13')`, [SETTLED_STATUS]);
  port.next("advice", adviceSettled(amt));
  const adv = await runAdvice(exec, port, { now: new Date(Date.now() + 30 * 60_000) });
  await h.admin.query(`alter table autolaris_settlement_rules disable trigger autolaris_settlement_rules_guard`);
  await h.admin.query(`delete from autolaris_settlement_rules where confirmed`);
  await h.admin.query(`alter table autolaris_settlement_rules enable always trigger autolaris_settlement_rules_guard`);
  if (adv.settled !== 1) throw new Error(`seed: the paid invoice did not settle (${JSON.stringify(adv)})`);
  // 0331: the bills made today are due in 10 days, never in the past; the reminder run of that day
  await reminders(exec, new Date(now.getTime() + 10 * 86_400_000));
  port.next("create", { http: 504, body: null });
  const ctx = await resolveContext(appPool, people.own.acc, { tenantId: a, actingRole: "owner" });
  await bayar(appPool, unbound, ctx, port, { key: crypto.randomUUID(), invoiceId: inv[0].id, channel: "VABNI", payer: { id: "SEED", name: "PT Klinik Tagihan Sintetis", phone: "", email: "" } });
  await h.admin.query(`update auth_user set two_factor_enabled = false where id = $1`, [people.own.acc]);
  // 0660: a month that was held for the tax decision and has its bill now, so its review can be closed (the unknown attempt above still holds its bill)
  await h.admin.query(`select vendor_billing_review($1, 'tax_status_unknown', null, (select period from vendor_invoices where id = $2))`, [a, paid.id]);
  // 0661: the hourly reads of that attempt have ended and it is still open, as the daily job finds it ten days later: the review of a late payment
  await h.admin.query(`select vendor_billing_recover($1, 'seed.t103')`, [new Date(now.getTime() + 10 * 86_400_000)]);
  const overdue = (await h.admin.query(`select count(*)::int as n from vendor_billing_reviews where tenant_id = $1 and kind = 'attempt_overdue'`, [a])).rows[0].n as number;
  if (overdue !== 1) throw new Error(`seed: expected one attempt_overdue review, got ${overdue}`);
  // tagihan-server PHASE=B (HYG-AUDIT-70): the fee bearer undecided again once the invoices exist, so the page says "Pembayaran belum
  // tersedia". scripts/ui-run.sh passes the header's VAR=value arguments (PHASE=B) to the seed as well as to the server and the spec.
  if (process.env.PHASE === "B") {
    await h.admin.query(`alter table vendor_billing_policy disable trigger vendor_billing_policy_guard`);
    await h.admin.query(`update vendor_billing_policy set channel_fee_bearer = null, fee_bearer_ref = null`);
    await h.admin.query(`alter table vendor_billing_policy enable always trigger vendor_billing_policy_guard`);
  }
  op.release();
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({
    password, vendor: { po: "po.t103@vendor-sintetis.test", po2: "po2.t103@vendor-sintetis.test", fin: "fin.t103@vendor-sintetis.test", aud: "aud.t103@vendor-sintetis.test" },
    people, tenantId: a, invoices: inv, paid, qris, authUrl, appUrl, vendorUrl, db: h.dbName,
  }));
  await exec.end();
  await unbound.end();
  await pool.end();
  await appPool.end();
});
