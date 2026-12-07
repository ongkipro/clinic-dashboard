// DEL-2 cross-tenant negative case for job:workers/runner (DEL-4, TEN-2, TEN-5).
// Proves:
// - Negative control (actor tenant A != victim tenant B): invoking runWorkerCycle on a
//   tenant-A-bound connection is refused (fastOk=false) and never consumes tenant B's
//   pending outbox event or reveals tenant B's marker.
// - Positive control (unbound worker pool for victim tenant B): runWorkerCycle executes all
//   fast/maintenance/daily jobs cleanly and marks victim's outbox event done under ledger.posting.
// HYG-AUDIT-4 (W4 vendor lane, review F6): the lifecycle executor job. Each run seeds an approved suspension of B.
// - Negative: the tenant-A-bound clinic_app pool passed as the executor is refused (vendor.lifecycle 42501); B stays live and
//   the request stays unconsumed.
// - Positive: with a clinic_executor pool B becomes suspended by that request, with exactly one tenant_lifecycle owner notice
//   for it; B is set live again afterwards (seeding access) for the cases and runs that follow.
import type pg from "pg";
import { withTenantContext } from "../../../src/db/rls/context";
import { emit } from "../../../src/modules/events/events";
import { decideVendorRequest, requestVendorAction } from "../../../src/modules/vendor/staff/staff";
import { ledgerPostingConsumer } from "../../../src/modules/accounting/ledger/posting";
import { runOutboxBatch } from "../../../src/workers/outbox";
import { parseWorkerConfig, runWorkerCycle } from "../../../src/workers/runner";
import { testPool } from "../../rls/harness";
import { defineCases, type IsolationEnv } from "../case";

let marker = "";

// The isolation env has no executor login: the seeding (superuser) connection acts as clinic_executor through the startup role,
// as pasien-impor.cases.ts does (tests/workers/lifecycle-executor.test.ts covers a real executor login).
let execPool: pg.Pool | undefined;
function executor(env: IsolationEnv): pg.Pool {
  const { connectionString } = (env.owner as unknown as { options: { connectionString: string } }).options;
  // HYG-015: testPool listens for the error the harness's DROP DATABASE at the end of the file raises.
  execPool ??= testPool({ connectionString, options: "-c role=clinic_executor", max: 2, allowExitOnIdle: true, idleTimeoutMillis: 500 });
  return execPool;
}
// A vendor finance maker and a platform owner checker (four eyes), seeded once.
const IP = "203.0.113.57";
let vendor: { fin: string; po: string } | undefined;
async function approvedSuspension(env: IsolationEnv): Promise<string> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [env.victim.tenantId]);
  const c = await env.owner.connect();
  try {
    if (!vendor) {
      await c.query(`insert into vendor_ip_allowlist (cidr, label) values ('203.0.113.0/24', 'ISO') on conflict do nothing`);
      const person = async (tag: string, role: string) => {
        const acc = (await c.query(`insert into auth_user (name, email, two_factor_enabled) values ($1, $2, true) returning id`,
          [tag, `iso.runner.${tag}.${crypto.randomUUID()}@vendor-sintetis.test`])).rows[0].id as string;
        const staff = (await c.query(`insert into vendor_staff (account_id, display_name, state) values ($1, $2, 'active') returning id`, [acc, `ISO Pelaksana ${tag}`])).rows[0].id as string;
        await c.query(`insert into vendor_staff_roles (staff_id, role) values ($1, $2)`, [staff, role]);
        return acc;
      };
      vendor = { fin: await person("fin", "vendor_finance"), po: await person("po", "platform_owner") };
    }
    const caller = (accountId: string) => ({ accountId, ip: IP, mfaAt: new Date() });
    const id = await requestVendorAction(c, caller(vendor.fin), env.victim.tenantId, { kind: "suspension" }, "Penangguhan uji isolasi pelaksana");
    if ((await decideVendorRequest(c, caller(vendor.po), id, true)) !== "approved") throw new Error("isolation case: suspension seed not approved");
    return id;
  } finally {
    c.release();
  }
}
const lifecycleOf = async (env: IsolationEnv, request: string) => (await env.owner.query<{ state: string; consumed: boolean; notices: number }>(
  `select (select lifecycle_state from tenants_registry where id = $1) as state,
          (select consumed_at is not null from vendor_requests where id = $2) as consumed,
          (select count(*)::int from notifications where tenant_id = $1 and type = 'tenant_lifecycle') as notices`,
  [env.victim.tenantId, request])).rows[0];

async function runBoundWorkerCycle(
  app: pg.Pool,
  tenantId: string,
  cfg: ReturnType<typeof parseWorkerConfig>,
) {
  // The same tenant-A-bound clinic_app connection is also passed as the executor (never a clinic_executor login).
  const client = await app.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `SELECT set_config('app.tenant_id', $1, true),
              set_config('app.allowed_branch_ids', '*', true),
              set_config('app.active_branch_id', '', true),
              set_config('app.staff_id', '', true),
              set_config('app.roles', '', true)`,
      [tenantId],
    );
    let spSeq = 0;
    const boundQuery = async (text: unknown, values?: unknown[]) => {
      const sp = `iso_wr_${++spSeq}`;
      await client.query(`SAVEPOINT ${sp}`);
      try {
        const res = await client.query(text as string, values);
        await client.query(`RELEASE SAVEPOINT ${sp}`);
        return res;
      } catch (err) {
        await client.query(`ROLLBACK TO SAVEPOINT ${sp}`).catch(() => {});
        throw err;
      }
    };
    const boundClient = {
      query: boundQuery,
      release: () => {},
      on: () => boundClient,
      removeListener: () => boundClient,
    };
    const boundPool = {
      connect: async () => boundClient,
      query: boundQuery,
    } as unknown as pg.Pool;

    return await runWorkerCycle(boundPool, cfg, {
      tick: 0,
      lastMaintenanceAt: 0,
      lastDailyAt: 0,
      forceAll: true,
    }, boundPool);
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    client.release();
  }
}

export default defineCases({
  kind: "job",
  id: "workers/runner",
  marker: () => marker,
  async run(env) {
    const svc = (tenantId: string) => ({ tenantId, allowedBranchIds: "*" as const, roles: [] });
    const id = crypto.randomUUID();
    marker ||= id;

    const eventId = await withTenantContext(env.app, svc(env.victim.tenantId), (db) =>
      emit(db, {
        type: "InvoiceIssued",
        aggregateKind: "invoice",
        aggregateId: id,
        branchId: env.victim.branchId,
        payload: { invoice_id: id },
      }),
    );
    env.victimSecret(id);

    const cfg = parseWorkerConfig({
      WORKER_ID: "iso-runner",
      WORKER_HEARTBEAT_FILE: "",
      WORKER_OUTBOX_LIMIT: "500",
    });

    const request = await approvedSuspension(env);
    env.victimSecret(request);
    const noticesBefore = (await lifecycleOf(env, request)).notices;

    if (env.actor.tenantId !== env.victim.tenantId) {
      const summary = await runBoundWorkerCycle(env.app, env.actor.tenantId, cfg);
      const life = await lifecycleOf(env, request);
      const lifecycleRefused = summary.errors.some((e) => e.job === "vendor.lifecycle" && e.code === "42501")
        && life.state === "live" && !life.consumed && life.notices === noticesBefore;
      const consumed =
        (
          await env.owner.query<{ ok: boolean }>(
            `SELECT exists(
               SELECT 1 FROM public.event_receipts
                WHERE tenant_id = $1 AND event_id = $2 AND consumer = 'ledger.posting' AND done_at IS NOT NULL
             ) AS ok`,
            [env.victim.tenantId, eventId],
          )
        ).rows[0]?.ok === true;
      const refused = !summary.fastOk && !consumed;
      return {
        attempts: { cycle: refused ? "ERR_FORBIDDEN" : "done", lifecycle: lifecycleRefused ? "ERR_FORBIDDEN" : "done" },
        body: { fastOk: summary.fastOk, consumed, processed: null, errors: summary.errors.map((e) => `${e.job}:${e.code}`), lifecycle: life },
      };
    }

    // The outbox is oldest-first and capped at 500 per cycle: drain what earlier cases left on the shared database first, so
    // B's event is reached by the one cycle under test however many events the other cases emit (HYG-AUDIT-80).
    // lazy: bounded at 50 batches (25 000 events); raise it if the isolation suite ever emits more.
    let drainFailed = 0;
    for (let i = 0; i < 50; i++) {
      const r = await runOutboxBatch(env.app, [ledgerPostingConsumer], { worker: "iso-runner-drain", limit: 500 });
      drainFailed += r.reduce((n, x) => n + x.failed, 0); // a failed consumer stays a failure, as it was inside the cycle
      if (r.every((x) => x.done + x.failed + x.skipped === 0)) break;
    }
    const summary = await runWorkerCycle(env.app, cfg, {
      tick: 0,
      lastMaintenanceAt: 0,
      lastDailyAt: 0,
      forceAll: true,
    }, executor(env));
    const life = await lifecycleOf(env, request);
    const applied = life.state === "suspended" && life.consumed && life.notices === noticesBefore + 1;
    await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1`, [env.victim.tenantId]);
    const consumed =
      (
        await env.owner.query<{ ok: boolean }>(
          `SELECT exists(
             SELECT 1 FROM public.event_receipts
              WHERE tenant_id = $1 AND event_id = $2 AND consumer = 'ledger.posting' AND done_at IS NOT NULL
           ) AS ok`,
          [env.victim.tenantId, eventId],
        )
      ).rows[0]?.ok === true;
    const ok = summary.fastOk && summary.errors.length === 0 && drainFailed === 0 && consumed;
    return {
      attempts: { cycle: ok ? "done" : "ERR_NOT_RUN", lifecycle: applied ? "done" : "ERR_NOT_RUN" },
      body: { fastOk: summary.fastOk, consumed, processed: ok ? id : null, errors: summary.errors.map((e) => `${e.job}:${e.code}`), lifecycle: life },
    };
  },
});
