// Kartu Alat (0367: /logbook/alat, its card, the report form) and Biaya Rutin (0372: /keuangan/biaya-rutin) with both action modules. Each run seeds in B a device with
// an open report and a routine cost with an open month; then runs as A's own manager: B's rows are absent or not found and every write on them is refused, on A's
// branch and on B's. Synthetic data (MIG-2).
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { saveExpenseCategory } from "../../../src/modules/expenses/expenses";
import { cashOut, confirmRoutine, routineCosts, saveRoutine, skipRoutine } from "../../../src/modules/expenses/routine";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { closeDeviceReports, deviceCard, deviceCards, reportDevice, saveDeviceCard } from "../../../src/modules/safety/devices";
import { defineCases, expectLive, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";
type CaseRole = "manager" | "owner";
const accOf = new Map<string, string>();
async function as<T>(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole, fn: (db: never) => Promise<T>): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const k = `${tenantId}:${branchId}:${role}`;
  let acc = accOf.get(k);
  if (!acc) {
    acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('Staf', $1, true) returning id`, [`${role}.xbm.${tenantId}.${branchId.slice(0, 8)}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `Staf Alat ${role}` });
    const c = await env.owner.connect();
    try {
      const rid = await assignRole(c, { tenantId, staffId, role });
      if (role === "manager") await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
    } finally {
      c.release();
    }
    accOf.set(k, acc);
  }
  const ctx = await resolveContext(env.app, acc, { tenantId, actingRole: role, activeBranchId: role === "manager" ? branchId : undefined });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
const asMine = <T>(env: IsolationEnv, fn: (db: never) => Promise<T>, role: CaseRole = "manager") => as(env, env.actor.tenantId, env.actor.branchId, role, fn);
const day = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
const k = () => crypto.randomUUID();

let runs = 0;
type Seed = { label: string; device: string; report: string; cost: string; cost2: string; cost3: string; category: string; costName: string; month: string };
const latest = new Map<string, Seed>();
async function victim(env: IsolationEnv): Promise<Seed> {
  const { tenantId: t, branchId: b } = env.victim;
  const n = ++runs; const tag = `${t.slice(0, 8)} ${n}`;
  const label = `Alat Rahasia ${tag}`; const costName = `Sewa Rahasia ${tag}`; const month = day().slice(0, 7);
  const device = (await env.owner.query(`insert into branch_devices (tenant_id, branch_id, device_type, label) values ($1, $2, 'laser', $3) returning id`, [t, b, label])).rows[0].id as string;
  const { reportId: report } = await as(env, t, b, "manager", (db) => reportDevice(db, k(), b, { deviceId: device, usable: false, problem: `Rusak ${tag}` }));
  const { categoryId } = await as(env, t, b, "owner", (db) => saveExpenseCategory(db, k(), null, { name: `Kategori ${tag}` }));
  const save = () => as(env, t, b, "manager", (db) => saveRoutine(db, k(), b, { categoryId, name: costName, amount: 1_000_000, day: 1, firstMonth: month })).then((x) => x.costId);
  const [cost, cost2, cost3] = [await save(), await save(), await save()];
  for (const x of [label, device, report, cost, cost2, cost3, categoryId, costName]) env.victimSecret(x);
  const r = { label, device, report, cost, cost2, cost3, category: categoryId, costName, month };
  latest.set(t, r);
  return r;
}
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const notFound = (e: unknown) => (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN") ? { status: 404, body: null } : Promise.reject(e));
const idMarker = (key: keyof Seed) => (env: IsolationEnv) => String(latest.get(env.victim.tenantId)?.[key] ?? "");
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });
const route = (id: string, expect: "filtered" | "not-found", m: (env: IsolationEnv) => string, run: (env: IsolationEnv, v: Seed) => Promise<{ status: number; body: unknown }>) =>
  ({ kind: "route" as const, id, expect, marker: m, async run(env: IsolationEnv) { const v = await victim(env); return run(env, v) as never; } });

export default defineCases(
  ...["/logbook/alat", "/logbook/alat/lapor"].map((id) => route(id, "filtered", idMarker("label"), (env) => asMine(env, (db) => deviceCards(db, env.actor.branchId).then(ok)))),
  route("/logbook/alat/[id]", "not-found", idMarker("label"), (env, v) => asMine(env, (db) => deviceCard(db, v.device).then(ok, notFound))),
  route("/keuangan/biaya-rutin", "filtered", idMarker("costName"), (env) => asMine(env, async (db) => ok([await routineCosts(db, null), await cashOut(db, null)]), "owner")),
  {
    kind: "action",
    id: "app/(app)/logbook/alat/actions",
    marker: idMarker("label"),
    async run(env) {
      const v = await victim(env);
      await expectLive(env, "the open report", `select closed_at is null from device_reports where id = $1`, [v.report]);
      const [mine, theirs] = [env.actor.branchId, env.victim.branchId];
      const attempts = { // the repair first: it closes the report of the seed
        repair: await outcome(asMine(env, (db) => closeDeviceReports(db, k(), mine, { deviceId: v.device, seen: [v.report], repairedBy: "Coba", adjusted: false }))),
        report: await outcome(asMine(env, (db) => reportDevice(db, k(), mine, { deviceId: v.device, usable: true, problem: "Coba lintas" }))),
        reportAtTheirBranch: await outcome(asMine(env, (db) => reportDevice(db, k(), theirs, { deviceId: v.device, usable: true, problem: "Coba lintas" }))),
        card: await outcome(asMine(env, (db) => saveDeviceCard(db, k(), mine, { deviceId: v.device, version: 0, serialNo: "Coba" }))),
      };
      const read = await asMine(env, (db) => deviceCard(db, v.device).then((x) => x.device.label, () => null));
      return { attempts, body: { ...attempts, read } };
    },
  },
  {
    kind: "action",
    id: "app/(app)/keuangan/biaya-rutin/actions",
    marker: idMarker("costName"),
    async run(env) {
      const v = await victim(env);
      await expectLive(env, "the routine cost", `select last_month is null from routine_costs where id = $1`, [v.cost]);
      const [mine, theirs] = [env.actor.branchId, env.victim.branchId];
      const pay = { businessDate: day(), amount: 1, funding: "bank" as const, description: "Coba lintas" };
      const attempts = {
        save: await outcome(asMine(env, (db) => saveRoutine(db, k(), mine, { id: v.cost, version: 1, categoryId: v.category, name: v.costName, amount: 1, day: 1 }), "owner")),
        confirm: await outcome(asMine(env, (db) => confirmRoutine(db, k(), mine, v.cost, v.month, pay), "owner")),
        confirmAtTheirBranch: await outcome(asMine(env, (db) => confirmRoutine(db, k(), theirs, v.cost2, v.month, pay), "owner")),
        skip: await outcome(asMine(env, (db) => skipRoutine(db, k(), mine, v.cost3, v.month, "Coba lintas"), "owner")),
      };
      const read = await asMine(env, (db) => routineCosts(db, null).then((x) => x.costs.find((c) => c.id === v.cost)?.name ?? null), "owner");
      return { attempts, body: { ...attempts, read } };
    },
  },
);
