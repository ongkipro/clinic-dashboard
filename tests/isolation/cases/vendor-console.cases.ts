// T-129 + HYG-024 (PR-87, 19 §3, TEN-17): DEL-2 cross-tenant isolation cases for
// /vendor/integrasi, /vendor/audit, and modules/vendor/console/audit.export.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { VENDOR_GROUP_ROLE } from "../../../src/db/rls/context";
import { openAppPool } from "../../../src/db/rls/pool";
import { exportVendorActionsCsv } from "../../../src/modules/vendor/console/audit.export";
import { listVendorActions, readIntegrations } from "../../../src/modules/vendor/console/console";
import { cancelLifecycle, decideLifecycle, listLifecycle, requestLifecycle } from "../../../src/modules/vendor/lifecycle/lifecycle";
import { defineCases, type IsolationEnv, type Json } from "../case";

const IP = "203.0.113.55";

type VendorCtx = {
  db: pg.Pool;
  supTok: string;
  audTok: string;
  poTok: string;
  finTok: string;
};

async function withVendorCtx<T>(env: IsolationEnv, fn: (vc: VendorCtx) => Promise<T>): Promise<T> {
  const suffix = randomBytes(6).toString("hex");
  const roleName = `iso_vendor_${suffix}`;
  const ownerUrl = new URL(process.env.TEST_DATABASE_URL ?? (env.owner.options.connectionString as string));
  let db: pg.Pool | null = null;
  const c = await env.owner.connect();
  let supTok = "";
  let audTok = "";
  let poTok = "";
  let finTok = "";
  try {
    const dbName = (await c.query(`select current_database() as d`)).rows[0].d as string;
    await c.query(`create role ${roleName} login password 'test' in role ${VENDOR_GROUP_ROLE}`);
    await c.query(`grant connect on database "${dbName}" to ${roleName}`);
    const supAcc = (
      await c.query(`insert into auth_user (name, email, two_factor_enabled) values ('SUP', $1, true) returning id`, [
        `iso.sup.${suffix}@vendor-sintetis.test`,
      ])
    ).rows[0].id as string;
    const audAcc = (
      await c.query(`insert into auth_user (name, email, two_factor_enabled) values ('AUD', $1, true) returning id`, [
        `iso.aud.${suffix}@vendor-sintetis.test`,
      ])
    ).rows[0].id as string;
    // HYG-AUDIT-2 (G-04): a platform owner and a vendor finance account for the lifecycle decide / cancel checks.
    const poAcc = (
      await c.query(`insert into auth_user (name, email, two_factor_enabled) values ('PO', $1, true) returning id`, [`iso.po.${suffix}@vendor-sintetis.test`])
    ).rows[0].id as string;
    const finAcc = (
      await c.query(`insert into auth_user (name, email, two_factor_enabled) values ('FIN', $1, true) returning id`, [`iso.fin.${suffix}@vendor-sintetis.test`])
    ).rows[0].id as string;
    await c.query(`insert into vendor_ip_allowlist (cidr, label) values ('203.0.113.0/24', 'ISO') on conflict do nothing`);
    const supStaff = (
      await c.query(`insert into vendor_staff (account_id, display_name, state) values ($1, 'ISO Dukungan', 'active') returning id`, [supAcc])
    ).rows[0].id as string;
    const audStaff = (
      await c.query(`insert into vendor_staff (account_id, display_name, state) values ($1, 'ISO Auditor', 'active') returning id`, [audAcc])
    ).rows[0].id as string;
    const poStaff = (
      await c.query(`insert into vendor_staff (account_id, display_name, state) values ($1, 'ISO Pemilik Platform', 'active') returning id`, [poAcc])
    ).rows[0].id as string;
    const finStaff = (
      await c.query(`insert into vendor_staff (account_id, display_name, state) values ($1, 'ISO Keuangan', 'active') returning id`, [finAcc])
    ).rows[0].id as string;
    await c.query(
      `insert into vendor_staff_roles (staff_id, role) values ($1, 'support'), ($2, 'vendor_auditor'), ($3, 'platform_owner'), ($4, 'vendor_finance')`,
      [supStaff, audStaff, poStaff, finStaff],
    );
    supTok = `isosup${randomBytes(12).toString("hex")}`;
    audTok = `isoaud${randomBytes(12).toString("hex")}`;
    poTok = `isopo${randomBytes(12).toString("hex")}`;
    finTok = `isofin${randomBytes(12).toString("hex")}`;
    await c.query(
      `insert into auth_session (user_id, token, expires_at, surface, second_factor_at)
       values ($1, $2, now() + interval '8 hours', 'vendor', now()),
              ($3, $4, now() + interval '8 hours', 'vendor', now()),
              ($5, $6, now() + interval '8 hours', 'vendor', now()),
              ($7, $8, now() + interval '8 hours', 'vendor', now())`,
      [supAcc, supTok, audAcc, audTok, poAcc, poTok, finAcc, finTok],
    );
    const u = new URL(ownerUrl.toString());
    u.username = roleName;
    u.password = "test";
    u.pathname = `/${dbName}`;
    db = await openAppPool({ connectionString: u.toString(), max: 1 }, VENDOR_GROUP_ROLE);
  } finally {
    c.release();
  }
  try {
    return await fn({ db, supTok, audTok, poTok, finTok });
  } finally {
    await db.end().catch(() => {});
    const c2 = await env.owner.connect();
    try {
      const dbName = (await c2.query(`select current_database() as d`)).rows[0].d as string;
      await c2.query(`revoke connect on database "${dbName}" from ${roleName}`).catch(() => {});
      await c2.query(`drop role if exists ${roleName}`).catch(() => {});
    } finally {
      c2.release();
    }
  }
}

const seededAudit = new WeakSet<object>();
async function seedVictimAction(env: IsolationEnv): Promise<void> {
  if (seededAudit.has(env.victim)) return;
  seededAudit.add(env.victim);
  await env.owner.query(
    `insert into vendor_actions (acting_role, action, tenant_id, outcome, reason_code, client_ip)
     values ('platform_owner', 'tenant_review', $1, 'success', 'checked', '203.0.113.88')`,
    [env.victim.tenantId],
  );
  await env.owner.query(
    `insert into payment_webhook_events (tenant_id, provider, provider_account, environment, provider_event_id, order_ref, signature_ok, timestamp_ok, outcome, body_sha256, received_at)
     values ($1, 'mock', 'iso-acct', 'local', $2, 'ISO-ORD', false, true, 'rejected_signature', repeat('c', 64), clock_timestamp())`,
    [env.victim.tenantId, `iso-evt-${randomBytes(6).toString("hex")}`],
  );
}

// HYG-AUDIT-2 G-04 (Detail Tenant › Siklus Hidup): a support account asks tenant B's exit once per victim; the request id and
// its reason are B secrets. `/vendor/tenant/[id]` itself is an exempt platform page (surfaces.ts), so the lifecycle reader is
// checked inside the `/vendor/audit` case, whose actor filter is the same tenant id: as A the list is empty and names neither
// B nor the request; as B (positive control) it returns the request. The decide / cancel entry points never touch a billing
// request (server_fee_change) of the caller's own tenant: ERR_NOT_FOUND in both runs.
const lifecycleOf = new Map<string, { id: string; reason: string }>();
async function seedVictimLifecycle(env: IsolationEnv, vc: VendorCtx): Promise<{ id: string; reason: string }> {
  const known = lifecycleOf.get(env.victim.tenantId);
  if (known) return known;
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [env.victim.tenantId]);
  const reason = `Klinik B mengakhiri kontrak ${env.victim.tenantId.slice(0, 8)}`;
  const r = await requestLifecycle(vc.db, { token: vc.supTok, ip: IP }, env.victim.tenantId, "exit", reason);
  if (!r.ok) throw new Error(`isolation case: lifecycle request seed refused ${JSON.stringify(r)}`);
  const seeded = { id: r.data.id, reason };
  lifecycleOf.set(env.victim.tenantId, seeded);
  return seeded;
}
async function lifecycleChecks(env: IsolationEnv, vc: VendorCtx): Promise<Json> {
  const req = await seedVictimLifecycle(env, vc);
  env.victimSecret(req.id);
  env.victimSecret(req.reason);
  const list = await listLifecycle(vc.db, { token: vc.supTok, ip: IP }, env.actor.tenantId);
  if (!list.ok) throw new Error(`lifecycle list refused: ${JSON.stringify(list)}`);
  if (env.actor.tenantId === env.victim.tenantId && !list.data.rows.some((x) => x.id === req.id)) {
    throw new Error("positive control: the lifecycle list of B must return B's request");
  }
  const fee = (
    await env.owner.query(
      `insert into vendor_requests (kind, tenant_id, payload, reason, requested_by, requested_as)
       select 'server_fee_change', $1, '{"amount_rupiah": 100000, "effective_month": "2099-01"}', 'Kenaikan biaya server', v.id, 'vendor_finance'
         from vendor_staff v join auth_session s on s.user_id = v.account_id where s.token = $2 returning id`,
      [env.actor.tenantId, vc.finTok],
    )
  ).rows[0].id as string;
  const decide = await decideLifecycle(vc.db, { token: vc.poTok, ip: IP }, fee, true, "");
  const cancel = await cancelLifecycle(vc.db, { token: vc.finTok, ip: IP }, fee);
  for (const [what, r] of [["decide", decide], ["cancel", cancel]] as const) {
    if (r.ok || r.code !== "ERR_NOT_FOUND") throw new Error(`lifecycle ${what} on a billing request must be ERR_NOT_FOUND: ${JSON.stringify(r)}`);
  }
  return JSON.parse(JSON.stringify(list.data.rows)) as Json;
}

export default defineCases(
  {
    kind: "route",
    id: "/vendor/integrasi",
    expect: "filtered",
    marker: (env) => env.victim.legalName,
    async run(env) {
      await seedVictimAction(env);
      return withVendorCtx(env, async (vc) => {
        // clinic_app must never have EXECUTE on vendor_console_integrations
        await env.app.query(`select vendor_console_integrations($1, $2, $3::uuid)`, [vc.supTok, IP, env.victim.tenantId]).then(
          () => {
            throw new Error("clinic_app unexpectedly executed vendor_console_integrations");
          },
          (e: { code?: string }) => {
            if (e.code !== "42501") throw e;
          },
        );
        const r = await readIntegrations(vc.db, { token: vc.supTok, ip: IP }, env.actor.tenantId);
        if (!r.ok) return { status: 403, body: JSON.parse(JSON.stringify(r)) as Json };
        return { status: 200, body: JSON.parse(JSON.stringify(r.data)) as Json };
      });
    },
  },
  {
    kind: "route",
    id: "/vendor/audit",
    expect: "filtered",
    marker: (env) => env.victim.legalName,
    async run(env) {
      await seedVictimAction(env);
      return withVendorCtx(env, async (vc) => {
        const lifecycle = await lifecycleChecks(env, vc);
        const r = await listVendorActions(vc.db, { token: vc.audTok, ip: IP }, { tenantId: env.actor.tenantId, limit: 50 });
        if (!r.ok) return { status: 403, body: JSON.parse(JSON.stringify(r)) as Json };
        return { status: 200, body: { ...(JSON.parse(JSON.stringify(r.data)) as { [k: string]: Json }), lifecycle } };
      });
    },
  },
  {
    kind: "export",
    id: "modules/vendor/console/audit.export",
    marker: (env) => env.victim.legalName,
    async run(env) {
      await seedVictimAction(env);
      return withVendorCtx(env, async (vc) => {
        // Verify clinic_app cannot invoke vendor_console_actions_export
        await env.app.query(`select vendor_console_actions_export($1, $2, $3::uuid, null, null)`, [vc.audTok, IP, env.victim.tenantId]).then(
          () => {
            throw new Error("clinic_app unexpectedly executed vendor_console_actions_export");
          },
          (e: { code?: string }) => {
            if (e.code !== "42501") throw e;
          },
        );
        const r = await exportVendorActionsCsv(vc.db, { token: vc.audTok, ip: IP }, { tenantId: env.actor.tenantId });
        if (!r.ok) {
          return {
            attempts: { victim_row_in_actor_export: r.reason },
            body: JSON.parse(JSON.stringify(r)) as Json,
          };
        }
        const includesVictim = r.data.rows.some((row) => row.tenantId === env.victim.tenantId);
        return {
          attempts: { victim_row_in_actor_export: includesVictim ? "done" : "not_seen" },
          body: { csv: r.data.csv, count: r.data.count } as Json,
        };
      });
    },
  },
);
