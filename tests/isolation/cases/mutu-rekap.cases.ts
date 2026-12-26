// Mutu Layanan and Rekap untuk Dinas (0397: /kepatuhan/mutu, its printed pages, /kepatuhan/rekap, its print and CSV file) with the action module. Each run seeds in B a
// result whose totals and the name of whoever wrote them are the marker, and B3 waste with an amount of its own; then it runs as A's own facility head and owner: their own
// pages hold nothing of B, B's branch is not found and a result written on it is refused. Synthetic data (MIG-2).
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { qualityYear, recordQuality } from "../../../src/modules/safety/quality";
import { activityRecap, wasteRecap } from "../../../src/modules/safety/recap";
import { recordEntry } from "../../../src/modules/safety/safety";
import { defineCases, expectLive, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";
type CaseRole = "facility_head" | "manager" | "owner";
const accOf = new Map<string, string>();
const NAME = "Pengamat Mutu Rahasia";
async function as<T>(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole, fn: (db: never) => Promise<T>): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const k = `${tenantId}:${branchId}:${role}`;
  let acc = accOf.get(k);
  if (!acc) {
    acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('Staf', $1, true) returning id`, [`${role}.mutu.${tenantId}.${branchId.slice(0, 8)}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: tenantId === env.victim.tenantId ? `${NAME} ${tenantId.slice(0, 8)}` : `Staf Mutu ${role}` });
    const c = await env.owner.connect();
    try {
      const rid = await assignRole(c, { tenantId, staffId, role });
      if (role !== "owner") await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
    } finally {
      c.release();
    }
    accOf.set(k, acc);
  }
  const ctx = await resolveContext(env.app, acc, { tenantId, actingRole: role, activeBranchId: role === "owner" ? undefined : branchId });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
const asMine = <T>(env: IsolationEnv, fn: (db: never) => Promise<T>, role: CaseRole = "facility_head") => as(env, env.actor.tenantId, env.actor.branchId, role, fn);
const day = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
const month = () => `${day().slice(0, 7)}-01`;
const half = () => `${day().slice(0, 4)}-${Number(day().slice(5, 7)) <= 6 ? "01" : "07"}-01`;
const year = () => Number(day().slice(0, 4));
const k = () => crypto.randomUUID();
const GRAMS = 7_654_321;

const marker = (env: IsolationEnv) => `${NAME} ${env.victim.tenantId.slice(0, 8)}`;
const stored = new Map<string, number>(); // the sharps B has in store, in grams: the marker of the recap, which names nobody
const versions = async (env: IsolationEnv, indicator: string) =>
  Number((await env.owner.query(`select count(*) n from quality_results where branch_id = $1 and indicator = $2 and period_on = $3`, [env.victim.branchId, indicator, month()])).rows[0].n);
async function victim(env: IsolationEnv) {
  const { tenantId: t, branchId: b } = env.victim;
  const seen = await versions(env, "hand_hygiene");
  await as(env, t, b, "facility_head", (db) => recordQuality(db, k(), b, { indicator: "hand_hygiene", period: month(), observed: 98_765, met: 87_654, seen }));
  await as(env, t, b, "manager", (db) => recordEntry(db, k(), b, { kind: "waste_stored", performedOn: day(), wasteCategory: "sharps", quantityGrams: GRAMS, storage: "normal" } as never));
  stored.set(t, (stored.get(t) ?? 0) + GRAMS);
  env.victimSecret(marker(env)); env.victimSecret(String(stored.get(t)));
}
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const notFound = (e: unknown) => (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN") ? { status: 404, body: null } : Promise.reject(e));
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });
type Out = { status: number; body: unknown };
const route = (id: string, expect: "filtered" | "not-found", run: (env: IsolationEnv) => Promise<Out>, mark = marker) =>
  ({ kind: "route" as const, id, expect, marker: mark, async run(env: IsolationEnv) { await victim(env); return run(env) as never; } });
const recap = (branch: "actor" | "victim") => async (env: IsolationEnv): Promise<Out> => {
  const b = env[branch].branchId;
  const waste = await asMine(env, (db) => wasteRecap(db, b, half()).then(ok, notFound), "owner");
  const activity = await asMine(env, (db) => activityRecap(db, b, month()).then(ok, notFound), "owner");
  if (waste.status !== activity.status) throw new Error(`one part answered ${waste.status}, the other ${activity.status}`);
  return activity.status === 404 ? { status: 404, body: null } : ok([waste.body, activity.body]);
};

const grams = (env: IsolationEnv) => String(stored.get(env.victim.tenantId) ?? "");

export default defineCases(
  ...["/kepatuhan/mutu", "/kepatuhan/mutu/cetak", "/kepatuhan/mutu/formulir"].map((id) => route(id, "filtered", (env) => asMine(env, (db) => qualityYear(db, env.actor.branchId, year()).then(ok)))),
  ...["/kepatuhan/rekap", "/kepatuhan/rekap/cetak"].map((id) => route(id, "filtered", recap("actor"), grams)),
  route("/kepatuhan/rekap/unduh#route", "not-found", recap("victim"), grams),
  {
    kind: "action",
    id: "app/(app)/kepatuhan/mutu/actions",
    marker,
    async run(env) {
      await victim(env);
      const theirs = env.victim.branchId;
      await expectLive(env, "the result", `select count(*) > 0 from quality_results where branch_id = $1`, [theirs]);
      const seen = await versions(env, "identification");
      const q = { indicator: "identification" as const, period: month(), observed: 10, met: 10, seen };
      const attempts = {
        facilityHead: await outcome(asMine(env, (db) => recordQuality(db, k(), theirs, q))),
        manager: await outcome(asMine(env, (db) => recordQuality(db, k(), theirs, { ...q, seen: seen + 1 }), "manager")),
      };
      const read = await asMine(env, (db) => qualityYear(db, theirs, year()).then((x) => x.results, () => null), "owner");
      return { attempts, body: { ...attempts, read } };
    },
  },
);
