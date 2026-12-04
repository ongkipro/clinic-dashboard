// HYG-AUDIT-61: in-repo seed for tests/ui/akses-vendor.spec.ts (pnpm ui:run; not part of pnpm test).
// HYG-013 browser check seed (the T-028 seed plus an effective dual identity) (synthetic; run by scripts/ui-run.sh). A clinic with an Owner
// and an Admin Pusat (TOTP enrolled in the browser), a vendor operator, and support sessions seeded as
// platform rows: one active with access windows and three records read (one of them a row that no longer
// exists), one pending approval with a personal-data scope, one ended; plus a dual-identity request that
// the platform owner approved and the clinic has not. Writes $UI_OUT/seed.json.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE } from "../../../src/db/rls/context";
import { createAuth } from "../../../src/auth/server";
import { openAppPool } from "../../../src/db/rls/pool";
import { assignRole, createMembership, roleSource } from "../../../src/modules/org/identity";
import { createHarness, testPool } from "../../rls/harness";

it("seeds the HYG-013 browser check", { timeout: 300_000 }, async () => {
  const out = process.env.UI_OUT!;
  const h = await createHarness();
  const authUrl = h.urlAs(await h.createLoginRole("", [AUTH_GROUP_ROLE]));
  const appUrl = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  const pool = await openAppPool({ connectionString: authUrl, max: 2 }, AUTH_GROUP_ROLE);
  const appPool = await openAppPool({ connectionString: appUrl, max: 2 });
  const auth = createAuth({ pool, baseURL: process.env.UI_BASE!, secret: process.env.UI_SECRET!, roles: roleSource(appPool) });
  const password = "kuda-laut berenang 2026"; // synthetic
  const ownerPool = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Klinik Akses Sintetis', 'emkm')`, [t]);
  await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'KMG', 'Cabang Kemang', 'Asia/Jakarta')`, [t]);
  const people: Record<string, { email: string; staffId: string }> = {};
  for (const [key, role, name] of [["owner", "owner", "Owner Sintetis"], ["ap", "admin_pusat", "Admin Pusat Sintetis"]] as const) {
    const email = `${key}.hyg013@klinik-sintetis.test`;
    const u = await auth.createStaffAccount({ email, name, password });
    const { staffId } = await createMembership(ownerPool, { tenantId: t, accountId: u.id, displayName: name });
    await assignRole(h.admin, { tenantId: t, staffId, role });
    people[key] = { email, staffId };
  }
  // Vendor side (platform rows, seeded directly; the console paths are tested in tests/vendor).
  const opAcc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('Rina', 'rina.support@vendor-sintetis.test', true) returning id`)).rows[0].id as string;
  const op = (await h.admin.query(`insert into vendor_staff (account_id, display_name, state) values ($1, 'Rina Dukungan', 'active') returning id`, [opAcc])).rows[0].id as string;
  const q = (sql: string, v: unknown[]) => h.admin.query(sql, v).then((r) => r.rows[0]?.id as string);
  const active = await q(
    `insert into support_sessions (tenant_id, opened_by, purpose, scope, minutes, state, requested_at, activated_at, ends_at)
     values ($1, $2, 'Memeriksa pengaturan cabang yang tidak tersimpan', array['public.branches','public.setting_versions'], 60, 'active', now() - interval '20 minutes', now() - interval '20 minutes', now() + interval '40 minutes') returning id`, [t, op]);
  const branch = (await h.admin.query(`select id from branches where tenant_id = $1`, [t])).rows[0].id as string;
  const opSession = (await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', 'vendor', now()) returning id`, [opAcc, crypto.randomUUID()])).rows[0].id as string;
  for (let i = 0; i < 2; i++) {
    await h.admin.query(
      `insert into support_bind_tickets (session_id, staff_id, auth_session_id, backend_pid, txid, issued_at, expires_at, used_at)
       values ($1, $2, $3, $4, $5, now() - interval '15 minutes', now() - interval '14 minutes', now() - interval '15 minutes')`,
      [active, op, opSession, 10000 + i, 5000 + i]);
  }
  await h.admin.query(`insert into support_session_reads (session_id, table_name, row_id, first_read_at) values ($1, 'public.branches', $2, now() - interval '14 minutes'), ($1, 'public.setting_versions', $3, now() - interval '13 minutes'), ($1, 'public.setting_versions', $4, now() - interval '12 minutes')`, [active, branch, crypto.randomUUID(), crypto.randomUUID()]);
  const pending = await q(
    `insert into support_sessions (tenant_id, opened_by, purpose, scope, minutes, state, requested_at)
     values ($1, $2, 'Memeriksa data staf yang tidak bisa masuk', array['public.staff','public.staff_roles'], 30, 'pending_approval', now() - interval '5 minutes') returning id`, [t, op]);
  await q(
    `insert into support_sessions (tenant_id, opened_by, purpose, scope, minutes, state, requested_at, activated_at, ends_at, ended_at, end_reason)
     values ($1, $2, 'Membantu impor katalog layanan awal', array['public.branches'], 30, 'ended', now() - interval '3 days', now() - interval '3 days', now() - interval '3 days' + interval '30 minutes', now() - interval '3 days' + interval '25 minutes', 'operator') returning id`, [t, op]);
  // HYG-013: an effective dual identity (platform owner and the clinic Owner approved) whose subject, a
  // vendor support account, is an Admin Pusat member of this clinic with a signed-in session.
  const poAcc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('Pemilik Platform', 'pp.hyg013@vendor-sintetis.test', true) returning id`)).rows[0].id as string;
  const po = (await h.admin.query(`insert into vendor_staff (account_id, display_name, state) values ($1, 'Pemilik Platform', 'active') returning id`, [poAcc])).rows[0].id as string;
  const dualAcc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('Dimas', 'dimas.ganda@vendor-sintetis.test', true) returning id`)).rows[0].id as string;
  await h.admin.query(`insert into vendor_staff (account_id, display_name, state) values ($1, 'Dimas Ganda', 'active')`, [dualAcc]);
  const ownerAcc = (await h.admin.query(`select account_id from memberships m join staff s on s.tenant_id = m.tenant_id and s.membership_id = m.id where s.id = $1`, [people.owner.staffId])).rows[0].account_id as string;
  const dual = await q(
    `insert into vendor_requests (kind, tenant_id, payload, reason, requested_by, requested_as, state, decided_by, decided_at, clinic_approved_by, clinic_approved_account, clinic_approved_at, requested_at)
     values ('dual_identity', $1, jsonb_build_object('account_id', $2::text), 'Petugas vendor membantu admin klinik', $3, 'support', 'approved', $4, now() - interval '2 days', $5, $6, now() - interval '2 days', now() - interval '3 days') returning id`,
    [t, dualAcc, op, po, people.owner.staffId, ownerAcc]);
  const { staffId: dualStaff } = await createMembership(ownerPool, { tenantId: t, accountId: dualAcc, displayName: "Dimas Ganda" });
  await assignRole(h.admin, { tenantId: t, staffId: dualStaff, role: "admin_pusat" });
  await h.admin.query(`insert into auth_session (user_id, token, expires_at) values ($1, $2, now() + interval '8 hours')`, [dualAcc, crypto.randomUUID()]);
  await ownerPool.end();
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password, people, tenantId: t, active, pending, dual, dualAcc, authUrl, appUrl, db: h.dbName }));
  await pool.end();
  await appPool.end();
});
